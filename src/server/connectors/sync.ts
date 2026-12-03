import 'server-only';
import {SOURCE_RANK, type AssetClassCode, type Envelope} from '@core/interfaces/finance';
import type {Db} from '@server/db/client';
import {accountLinks, accounts, loans, syncRuns, transactions} from '@server/db/schema';
import {FALLBACK_EXPENSE_CATEGORY, FALLBACK_INCOME_CATEGORY, mapCategory} from '@server/importers/account-catalog';
import {runImport, type Tx} from '@server/importers/run-import';
import {
	assetClassIdOf,
	ensureCategory,
	ensureInstitution,
	ensureReferenceData,
	sourceIdOf,
	upsertBalance,
	upsertLoanSnapshot,
	type ImportReport,
} from '@server/importers/writer';
import {and, desc, eq} from 'drizzle-orm';
import {DateTime} from 'luxon';
import type {Connector, ConnectorAccount, ConnectorTransaction} from './types';

/** Classe et enveloppe d'un compte découvert par un connecteur de synchronisation. */
const GUESS_BY_TYPE: Readonly<Record<string, {assetClass: AssetClassCode; envelope: Envelope}>> = {
	depository: {assetClass: 'comptes_courants', envelope: 'courant'},
	savings: {assetClass: 'livrets', envelope: 'livret'},
	investment: {assetClass: 'etfs', envelope: 'cto'},
	crypto: {assetClass: 'cryptomonnaies', envelope: 'crypto'},
	vehicle: {assetClass: 'bien', envelope: 'bien'},
	property: {assetClass: 'bien', envelope: 'bien'},
	other_asset: {assetClass: 'crowdfunding', envelope: 'crowdfunding'},
};

/** Recouvrement des synchros : les 7 derniers jours sont relus (transactions comptabilisées en décalé). */
const OVERLAP_DAYS = 7;

/**
 * Résout un compte externe synchronisé via `account_links`.
 * Retourne `null` si le compte est désactivé (`syncEnabled = false`) ou en attente de rattachement manuel.
 */
const resolveAccount = (tx: Tx, report: ImportReport, connector: string, account: ConnectorAccount): number | null => {
	const now = new Date().toISOString();
	const link = tx
		.select()
		.from(accountLinks)
		.where(and(eq(accountLinks.provider, connector), eq(accountLinks.externalId, account.externalId)))
		.get();

	if (link) {
		if (!link.syncEnabled) {
			return null;
		}
		if (link.accountId === null) {
			report.warnings.push(`Compte ${connector} « ${account.name} » non rattaché : associez-le dans Comptes ▸ Connexions.`);
			return null;
		}
		tx.update(accountLinks).set({lastSyncedAt: now, externalName: account.name}).where(eq(accountLinks.id, link.id)).run();
		return link.accountId;
	}

	const guess = GUESS_BY_TYPE[account.accountType] ?? GUESS_BY_TYPE.depository;
	report.warnings.push(`Compte ${connector} « ${account.name} » créé automatiquement en ${guess?.assetClass} : vérifiez-le dans Comptes.`);
	const inserted = tx
		.insert(accounts)
		.values({
			key: `${connector}-${account.externalId.slice(0, 12)}`,
			name: account.name,
			institutionId: ensureInstitution(tx, account.name),
			assetClassId: assetClassIdOf(tx, guess?.assetClass ?? 'comptes_courants'),
			envelope: guess?.envelope ?? 'courant',
			currency: account.currency,
		})
		.returning({id: accounts.id})
		.get();

	tx.insert(accountLinks)
		.values({
			provider: connector,
			externalId: account.externalId,
			externalName: account.name,
			currency: account.currency,
			accountType: account.accountType,
			accountId: inserted.id,
			syncEnabled: true,
			lastSyncedAt: now,
		})
		.onConflictDoNothing()
		.run();

	return inserted.id;
};

const resolveLoan = (tx: Tx, connector: string, account: ConnectorAccount): number => {
	const key = `${connector}-loan-${account.externalId.slice(0, 12)}`;
	tx.insert(loans).values({key, name: account.name}).onConflictDoNothing().run();
	const row = tx.select({id: loans.id}).from(loans).where(eq(loans.key, key)).get();
	if (!row) {
		throw new Error(`Crédit introuvable : ${account.name}`);
	}
	return row.id;
};

const writeSync = (
	tx: Tx,
	report: ImportReport,
	{connector, fetched, transactionsFetched, today}: {connector: string; fetched: Array<ConnectorAccount>; transactionsFetched: Array<ConnectorTransaction>; today: string}
): void => {
	const source = {label: `api:${connector}`, kind: 'api' as const};
	const accountIds = new Map<string, number>();
	for (const account of fetched) {
		if (account.kind === 'liability') {
			upsertLoanSnapshot(tx, report, {loanId: resolveLoan(tx, connector, account), date: today, outstandingCents: account.balanceCents, projection: false, source});
			continue;
		}
		const accountId = resolveAccount(tx, report, connector, account);
		if (accountId === null) {
			continue;
		}
		accountIds.set(account.externalId, accountId);
		upsertBalance(tx, report, {accountId, date: today, valueCents: account.balanceCents, source});
	}
	for (const item of transactionsFetched) {
		const accountId = accountIds.get(item.accountExternalId);
		if (!accountId) {
			continue;
		}
		const fallback = item.amountCents >= 0 ? FALLBACK_INCOME_CATEGORY : FALLBACK_EXPENSE_CATEGORY;
		const categoryId = item.categoryLabel ? ensureCategory(tx, mapCategory(item.categoryLabel, fallback)) : null;
		const sourceId = sourceIdOf(connector, item.externalId);
		const existing = tx.select({id: transactions.id, categoryId: transactions.categoryId}).from(transactions).where(eq(transactions.sourceId, sourceId)).get();
		if (existing) {
			// Préserve la catégorie choisie manuellement par l'utilisateur si l'API n'en fournit pas
			tx.update(transactions)
				.set({
					accountId,
					date: item.date,
					amountCents: item.amountCents,
					label: item.label,
					categoryId: categoryId ?? existing.categoryId,
					type: item.type,
					externalId: item.externalId,
					source: source.label,
					sourceRank: SOURCE_RANK.api,
				})
				.where(eq(transactions.id, existing.id))
				.run();
			report.updated++;
		} else {
			tx.insert(transactions)
				.values({
					accountId,
					date: item.date,
					amountCents: item.amountCents,
					label: item.label,
					categoryId,
					type: item.type,
					externalId: item.externalId,
					source: source.label,
					sourceRank: SOURCE_RANK.api,
					sourceId,
				})
				.run();
			report.created++;
		}
	}
};

/** Date de reprise : dernière synchro réussie moins le recouvrement, ou tout l'historique la première fois. */
const sinceOf = (db: Db, connector: string): string | null => {
	const last = db
		.select({startedAt: syncRuns.startedAt})
		.from(syncRuns)
		.where(and(eq(syncRuns.connector, connector), eq(syncRuns.status, 'succes')))
		.orderBy(desc(syncRuns.startedAt))
		.get();
	return last ? (DateTime.fromISO(last.startedAt).minus({days: OVERLAP_DAYS}).toISODate() ?? null) : null;
};

/**
 * Synchronise un connecteur bancaire : soldes du jour, crédits et nouvelles transactions.
 * Chaque exécution est tracée dans `sync_runs` (succès, échec, bilan).
 */
export const syncConnector = async (db: Db, connector: Connector, today: DateTime = DateTime.now()): Promise<ImportReport | null> => {
	if (!connector.isConfigured()) {
		return null;
	}
	ensureReferenceData(db);
	const startedAt = new Date().toISOString();
	const run = db.insert(syncRuns).values({connector: connector.name, startedAt, status: 'en_cours'}).returning({id: syncRuns.id}).get();
	try {
		const fetched = await connector.fetchAccounts();
		const transactionsFetched = await connector.fetchTransactions(sinceOf(db, connector.name));
		const report = runImport(db, false, (tx, r) =>
			writeSync(tx, r, {connector: connector.name, fetched, transactionsFetched, today: today.toISODate() ?? ''})
		);
		db.update(syncRuns)
			.set({
				status: 'succes',
				finishedAt: new Date().toISOString(),
				summary: {created: report.created, updated: report.updated, skipped: report.skipped, conflicts: report.conflicts.length},
			})
			.where(eq(syncRuns.id, run.id))
			.run();
		return report;
	} catch (error) {
		db.update(syncRuns)
			.set({status: 'echec', finishedAt: new Date().toISOString(), error: error instanceof Error ? error.message : String(error)})
			.where(eq(syncRuns.id, run.id))
			.run();
		throw error;
	}
};
