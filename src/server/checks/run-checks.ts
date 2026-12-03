import 'server-only';
import type {Db} from '@server/db/client';
import {accounts, controlValues, dataAlerts, syncRuns, transactions} from '@server/db/schema';
import type {ImportConflict} from '@server/importers/writer';
import {loadFinanceData} from '@server/services/finance-data';
import {and, desc, eq, inArray, notInArray} from 'drizzle-orm';
import {DateTime} from 'luxon';
import {
	checkBalanceConsistency,
	checkBudgetCrossCheck,
	checkCurrencies,
	checkExcelTotals,
	checkMissingMonths,
	checkOutliers,
	checkStaleManualValuations,
	type Finding,
} from './data-checks';

/** Contrôles dont les alertes ne se résolvent pas seules (constat ponctuel d'un import). */
const MANUAL_CHECKS = ['source_conflict'];

/**
 * Virements internes : sortie d'un compte = entrée sur un autre de mes comptes, même montant, à ± 3 jours.
 * Marqués `virement_interne` pour ne fausser ni le budget ni l'épargne.
 */
export const markInternalTransfers = (db: Db): number => {
	const candidates = db
		.select()
		.from(transactions)
		.where(notInArray(transactions.type, ['virement_interne', 'achat_titre', 'vente_titre']))
		.all();
	const marked = new Set<number>();
	for (const out of candidates.filter((t) => t.amountCents < 0)) {
		const match = candidates.find(
			(t) =>
				!marked.has(t.id) &&
				t.accountId !== out.accountId &&
				t.amountCents === -out.amountCents &&
				Math.abs(DateTime.fromISO(t.date).diff(DateTime.fromISO(out.date), 'days').days) <= 3
		);
		if (match && !marked.has(out.id)) {
			marked.add(out.id);
			marked.add(match.id);
		}
	}
	if (marked.size > 0) {
		db.update(transactions).set({type: 'virement_interne'}).where(inArray(transactions.id, [...marked])).run();
	}
	return marked.size;
};

const normalizeLabel = (label: string): string => label.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Doublons (même compte, date, montant, libellé proche, sources différentes) : mis en quarantaine, à valider. */
export const quarantineDuplicates = (db: Db): Array<Finding> => {
	const rows = db.select().from(transactions).where(eq(transactions.quarantined, false)).all();
	const seen = new Map<string, (typeof rows)[number]>();
	const findings: Array<Finding> = [];
	for (const row of rows.sort((a, b) => a.sourceRank - b.sourceRank)) {
		const key = `${row.accountId}|${row.date}|${row.amountCents}|${normalizeLabel(row.label)}`;
		const original = seen.get(key);
		if (original && original.source !== row.source) {
			db.update(transactions).set({quarantined: true}).where(eq(transactions.id, row.id)).run();
			findings.push({
				key: `duplicate:${row.id}`,
				check: 'duplicate',
				severity: 'warning',
				accountId: row.accountId,
				message: `Doublon probable mis en quarantaine : « ${row.label} » du ${row.date} (${row.amountCents / 100} €), déjà présent via ${original.source}.`,
			});
		} else {
			seen.set(key, row);
		}
	}
	return findings;
};

/** Enregistre les conflits de sources d'un import comme alertes. */
export const recordConflicts = (db: Db, conflicts: ReadonlyArray<ImportConflict>): void => {
	for (const conflict of conflicts) {
		const name = db.select({name: accounts.name}).from(accounts).where(eq(accounts.id, conflict.accountId)).get()?.name ?? '';
		upsertFinding(db, {
			key: `source_conflict:${conflict.accountId}:${conflict.date}:${conflict.ignoredSource}`,
			check: 'source_conflict',
			severity: 'info',
			accountId: conflict.accountId,
			message: `${name} au ${conflict.date} : ${conflict.keptCents / 100} € (${conflict.keptSource}) conservé, ${conflict.ignoredCents / 100} € (${conflict.ignoredSource}) écarté car moins fiable.`,
		});
	}
};

const upsertFinding = (db: Db, finding: Finding): void => {
	const existing = db.select().from(dataAlerts).where(eq(dataAlerts.key, finding.key)).get();
	if (existing) {
		// Une alerte ignorée le reste ; une alerte résolue qui réapparaît est rouverte
		db.update(dataAlerts)
			.set({
				message: finding.message,
				severity: finding.severity,
				status: existing.status === 'ignoree' ? 'ignoree' : 'ouverte',
				updatedAt: new Date().toISOString(),
			})
			.where(eq(dataAlerts.id, existing.id))
			.run();
		return;
	}
	db.insert(dataAlerts)
		.values({
			key: finding.key,
			check: finding.check,
			severity: finding.severity,
			message: finding.message,
			accountId: finding.accountId ?? null,
			month: finding.month ?? null,
		})
		.run();
};

/** Dernière synchronisation réussie (tous connecteurs confondus, ou pour un connecteur précis). */
export const lastSuccessfulSync = (db: Db, connector?: string): string | null =>
	db
		.select({finishedAt: syncRuns.finishedAt})
		.from(syncRuns)
		.where(connector ? and(eq(syncRuns.connector, connector), eq(syncRuns.status, 'succes')) : eq(syncRuns.status, 'succes'))
		.orderBy(desc(syncRuns.finishedAt))
		.get()?.finishedAt ?? null;

/**
 * Lance tous les contrôles (après chaque import ou synchro) : met à jour les alertes ouvertes
 * et résout celles qui ne sont plus constatées.
 */
export const runChecks = (db: Db, today: DateTime = DateTime.now()): {open: number; resolved: number} => {
	markInternalTransfers(db);
	const duplicateFindings = quarantineDuplicates(db);
	const data = loadFinanceData(db);
	const controls = db.select().from(controlValues).all();
	const findings: Array<Finding> = [
		...duplicateFindings,
		...checkExcelTotals(data, controls),
		...checkMissingMonths(data),
		...checkStaleManualValuations(data, today),
		...checkOutliers(data, today),
		...checkBalanceConsistency(data),
		...checkBudgetCrossCheck(data, controls),
		...checkCurrencies(data),
	];
	for (const finding of findings) {
		upsertFinding(db, finding);
	}
	const keys = findings.map((f) => f.key);
	const stale = db
		.select()
		.from(dataAlerts)
		.where(and(eq(dataAlerts.status, 'ouverte'), notInArray(dataAlerts.check, MANUAL_CHECKS)))
		.all()
		.filter((alert) => !keys.includes(alert.key));
	for (const alert of stale) {
		db.update(dataAlerts).set({status: 'resolue', updatedAt: new Date().toISOString()}).where(eq(dataAlerts.id, alert.id)).run();
	}
	const open = db.select({id: dataAlerts.id}).from(dataAlerts).where(eq(dataAlerts.status, 'ouverte')).all().length;
	return {open, resolved: stale.length};
};
