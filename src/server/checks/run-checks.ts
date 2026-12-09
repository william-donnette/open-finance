import 'server-only';
import type {TransactionType} from '@core/interfaces/finance';
import {valueHolding} from '@core/metrics/market';
import {pairInternalTransfers} from '@core/metrics/transfers';
import type {Db} from '@server/db/client';
import {accounts, categories, dataAlerts, documents, instruments, transactions} from '@server/db/schema';
import {latestHoldings, latestRates} from '@server/market/refresh';
import {loadFinanceData} from '@server/services/finance-data';
import {eq, inArray} from 'drizzle-orm';
import {DateTime} from 'luxon';
import {
	checkBalanceConsistency,
	checkCurrencies,
	checkDocumentIssues,
	checkMissingDocumentMonths,
	checkOutliers,
	checkStaleBalances,
	checkStaleManualValuations,
	checkSuspectQuotes,
	checkUntrackedExternalSources,
	type DocumentCheckRow,
	type Finding,
	type HoldingQuoteCheckRow,
} from './data-checks';

/**
 * Virements internes : sortie d'un compte = entrée sur un autre compte du titulaire, même montant, à ± 4 jours.
 * Marqués `virement_interne` (sans catégorie) pour ne fausser ni le budget, ni l'épargne, ni les rapports ;
 * une correction manuelle (`categoryOrigin = 'utilisateur'`) n'est jamais modifiée.
 */
export const markInternalTransfers = (db: Db): number => {
	const fallback = db.select({id: categories.id}).from(categories).where(eq(categories.name, 'Autres revenus')).get()?.id ?? -1;
	const savingsCategoryIds = new Set(
		db.select({id: categories.id}).from(categories).where(eq(categories.group, 'epargne')).all().map((c) => c.id)
	);
	const rows = db
		.select({
			id: transactions.id,
			accountId: transactions.accountId,
			date: transactions.date,
			amountCents: transactions.amountCents,
			type: transactions.type,
			categoryId: transactions.categoryId,
			categoryOrigin: transactions.categoryOrigin,
		})
		.from(transactions)
		.where(eq(transactions.quarantined, false))
		.all();
	const candidates = rows.filter((row) => {
		if (['virement_interne', 'versement', 'retrait'].includes(row.type)) {
			return true;
		}
		if (row.categoryId !== null && savingsCategoryIds.has(row.categoryId)) {
			return true;
		}
		return row.categoryOrigin === 'auto' && (row.categoryId === null || row.categoryId === fallback);
	});
	const byId = new Map(candidates.map((row) => [row.id, row]));
	const ids = pairInternalTransfers(candidates.map((row) => ({...row, type: row.type as TransactionType})))
		.flat()
		.filter((id) => {
			const row = byId.get(id);
			return row && row.categoryOrigin === 'auto' && (row.type !== 'virement_interne' || row.categoryId !== null);
		});
	for (let start = 0; start < ids.length; start += 500) {
		db.update(transactions)
			.set({type: 'virement_interne', categoryId: null})
			.where(inArray(transactions.id, ids.slice(start, start + 500)))
			.run();
	}
	return ids.length;
};

const normalizeLabel = (label: string): string => label.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Doublons (même compte, date, montant, libellé proche, sources différentes) : mis en quarantaine, à valider. */
export const quarantineDuplicates = (db: Db): Array<Finding> => {
	const ignoredIds = new Set(
		db
			.select({key: dataAlerts.key, status: dataAlerts.status})
			.from(dataAlerts)
			.where(eq(dataAlerts.check, 'suspect_tx'))
			.all()
			.filter((alert) => alert.status === 'ignoree')
			.map((alert) => Number(alert.key.replace('suspect_tx:', '')))
			.filter(Number.isFinite)
	);
	const rows = db.select().from(transactions).where(eq(transactions.quarantined, false)).all();
	const seen = new Map<string, (typeof rows)[number]>();
	const findings: Array<Finding> = [];
	for (const row of rows.sort((a, b) => a.sourceRank - b.sourceRank)) {
		if (ignoredIds.has(row.id)) {
			continue;
		}
		const key = `${row.accountId}|${row.date}|${row.amountCents}|${normalizeLabel(row.label)}`;
		const original = seen.get(key);
		if (original && original.source !== row.source) {
			db.update(transactions)
				.set({quarantined: true})
				.where(eq(transactions.id, row.id))
				.run();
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

/**
 * Lance tous les contrôles documentaires et de cohérence : met à jour les alertes ouvertes
 * et résout automatiquement celles qui ne sont plus constatées.
 */
export const runChecks = (
	db: Db,
	today: DateTime = DateTime.now()
): {open: number; resolved: number} => {
	markInternalTransfers(db);
	const duplicateFindings = quarantineDuplicates(db);
	const data = loadFinanceData(db);
	const docs: Array<DocumentCheckRow> = db
		.select({
			id: documents.id,
			fileName: documents.fileName,
			status: documents.status,
			controlStatus: documents.controlStatus,
			accountId: documents.accountId,
			periodStart: documents.periodStart,
			periodEnd: documents.periodEnd,
			error: documents.error,
		})
		.from(documents)
		.all();
	const instrumentRows = new Map(db.select().from(instruments).all().map((row) => [row.id, row]));
	const accountNames = new Map(db.select({id: accounts.id, name: accounts.name}).from(accounts).all().map((row) => [row.id, row.name]));
	const rates = latestRates(db);
	const quoteRows: Array<HoldingQuoteCheckRow> = latestHoldings(db).flatMap((holding) => {
		const instrument = instrumentRows.get(holding.instrumentId);
		if (!instrument || instrument.lastPrice === null || instrument.currency === null) {
			return [];
		}
		const valuation = valueHolding(
			{
				quantity: holding.quantity,
				documentValueCents: holding.valueCents,
				unitCost: holding.unitCost,
				price: instrument.lastPrice,
				priceCurrency: instrument.currency,
			},
			rates
		);
		return [
			{
				instrumentId: instrument.id,
				instrumentName: instrument.name,
				quoteSymbol: instrument.quoteSymbol,
				accountId: holding.accountId,
				accountName: accountNames.get(holding.accountId) ?? '',
				quantity: holding.quantity,
				documentDate: holding.date,
				documentValueCents: holding.valueCents,
				marketValueCents: valuation.marketValueCents,
			},
		];
	});
	const findings: Array<Finding> = [
		...duplicateFindings,
		...checkDocumentIssues(docs),
		...checkMissingDocumentMonths(data, docs, today),
		...checkStaleManualValuations(data, today),
		...checkStaleBalances(data, today),
		...checkOutliers(data, today),
		...checkBalanceConsistency(data),
		...checkCurrencies(data),
		...checkSuspectQuotes(quoteRows),
		...checkUntrackedExternalSources(data),
	];
	for (const finding of findings) {
		upsertFinding(db, finding);
	}
	const keys = new Set(findings.map((f) => f.key));
	const stale = db
		.select()
		.from(dataAlerts)
		.where(eq(dataAlerts.status, 'ouverte'))
		.all()
		.filter((alert) => !alert.key.startsWith('manual_suspect:') && !keys.has(alert.key));
	for (const alert of stale) {
		db.update(dataAlerts)
			.set({status: 'resolue', updatedAt: new Date().toISOString()})
			.where(eq(dataAlerts.id, alert.id))
			.run();
	}
	const open = db
		.select({id: dataAlerts.id})
		.from(dataAlerts)
		.where(eq(dataAlerts.status, 'ouverte'))
		.all().length;
	return {open, resolved: stale.length};
};
