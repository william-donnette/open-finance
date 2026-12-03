import 'server-only';
import {SOURCE_RANK, type AssetClassCode, type Envelope} from '@core/interfaces/finance';
import {recordConflicts, runChecks} from '@server/checks/run-checks';
import {createMaybeConnector} from '@server/connectors/maybe';
import type {ConnectorAccount} from '@server/connectors/types';
import type {Db} from '@server/db/client';
import {accounts, loans, transactions} from '@server/db/schema';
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
import {loadPersonalCatalog, type PersonalCatalogAccount, type PersonalCatalogLoan} from '@server/migrations/personal-catalog';
import {eq} from 'drizzle-orm';
import {DateTime} from 'luxon';

/**
 * Import ponctuel depuis une instance Maybe Finance (même statut qu'un import Excel : reprise
 * de données historiques, jamais une synchronisation bancaire automatique).
 * Les données importées portent la provenance `import:maybe` (rang `export` = 2) afin que toute
 * synchronisation Open Banking (`api:enable_banking`, rang 1) conserve toujours la priorité.
 */

const GUESS_BY_TYPE: Readonly<Record<string, {assetClass: AssetClassCode; envelope: Envelope}>> = {
	depository: {assetClass: 'comptes_courants', envelope: 'courant'},
	investment: {assetClass: 'etfs', envelope: 'cto'},
	crypto: {assetClass: 'cryptomonnaies', envelope: 'crypto'},
	vehicle: {assetClass: 'bien', envelope: 'bien'},
	property: {assetClass: 'bien', envelope: 'bien'},
	other_asset: {assetClass: 'crowdfunding', envelope: 'crowdfunding'},
};

const resolveMaybeAccount = (
	tx: Tx,
	report: ImportReport,
	account: ConnectorAccount,
	knownAccounts: ReadonlyArray<PersonalCatalogAccount>
): number => {
	const linked = tx.select({id: accounts.id}).from(accounts).where(eq(accounts.maybeId, account.externalId)).get();
	if (linked) {
		return linked.id;
	}
	const catalog = knownAccounts.find((entry) => entry.maybeName === account.name);
	if (catalog) {
		const existing = tx.select({id: accounts.id}).from(accounts).where(eq(accounts.key, catalog.key)).get();
		if (existing) {
			tx.update(accounts).set({maybeId: account.externalId, currency: account.currency}).where(eq(accounts.id, existing.id)).run();
			return existing.id;
		}
	}
	const guess = GUESS_BY_TYPE[account.accountType] ?? GUESS_BY_TYPE.depository;
	report.warnings.push(`Compte Maybe « ${account.name} » créé en ${guess?.assetClass} : vérifiez-le dans Comptes.`);
	const inserted = tx
		.insert(accounts)
		.values({
			key: `maybe-${account.externalId.slice(0, 12)}`,
			name: account.name,
			institutionId: ensureInstitution(tx, account.name),
			assetClassId: assetClassIdOf(tx, guess?.assetClass ?? 'comptes_courants'),
			envelope: guess?.envelope ?? 'courant',
			currency: account.currency,
			maybeId: account.externalId,
		})
		.returning({id: accounts.id})
		.get();
	return inserted.id;
};

const resolveMaybeLoan = (tx: Tx, account: ConnectorAccount, knownLoans: ReadonlyArray<PersonalCatalogLoan>): number => {
	const linked = tx.select({id: loans.id}).from(loans).where(eq(loans.maybeId, account.externalId)).get();
	if (linked) {
		return linked.id;
	}
	const catalog = knownLoans.find((entry) => entry.maybeName === account.name);
	const existing = catalog ? tx.select({id: loans.id}).from(loans).where(eq(loans.key, catalog.key)).get() : undefined;
	const key = existing && catalog ? catalog.key : `maybe-loan-${account.externalId.slice(0, 12)}`;
	tx.insert(loans).values({key, name: existing && catalog ? catalog.name : account.name}).onConflictDoNothing().run();
	tx.update(loans).set({maybeId: account.externalId}).where(eq(loans.key, key)).run();
	const row = tx.select({id: loans.id}).from(loans).where(eq(loans.key, key)).get();
	if (!row) {
		throw new Error(`Crédit introuvable : ${account.name}`);
	}
	return row.id;
};

/**
 * Importe ponctuellement comptes, soldes du jour, crédits et transactions depuis Maybe Finance.
 * Retourne `null` si `MAYBE_API_URL` / `MAYBE_API_KEY` ne sont pas configurés dans `data/.env`.
 */
export const importFromMaybe = async (
	db: Db,
	{dryRun = false, today = DateTime.now()}: {dryRun?: boolean; today?: DateTime} = {}
): Promise<ImportReport | null> => {
	const maybe = createMaybeConnector();
	if (!maybe.isConfigured()) {
		return null;
	}
	ensureReferenceData(db);
	const fetched = await maybe.fetchAccounts();
	const fetchedTx = await maybe.fetchTransactions(null);
	const todayIso = today.toISODate() ?? '';
	const source = {label: 'import:maybe', kind: 'export' as const};

	const catalog = loadPersonalCatalog();
	const report = runImport(db, dryRun, (tx, r) => {
		const accountIds = new Map<string, number>();
		for (const account of fetched) {
			if (account.kind === 'liability') {
				upsertLoanSnapshot(tx, r, {loanId: resolveMaybeLoan(tx, account, catalog.loans), date: todayIso, outstandingCents: account.balanceCents, projection: false, source});
				continue;
			}
			const accountId = resolveMaybeAccount(tx, r, account, catalog.accounts);
			accountIds.set(account.externalId, accountId);
			upsertBalance(tx, r, {accountId, date: todayIso, valueCents: account.balanceCents, source});
		}
		for (const item of fetchedTx) {
			const accountId = accountIds.get(item.accountExternalId);
			if (!accountId) {
				continue;
			}
			const fallback = item.amountCents >= 0 ? FALLBACK_INCOME_CATEGORY : FALLBACK_EXPENSE_CATEGORY;
			const categoryId = item.categoryLabel ? ensureCategory(tx, mapCategory(item.categoryLabel, fallback)) : null;
			const sourceId = sourceIdOf('maybe', item.externalId);
			const existing = tx.select({id: transactions.id, categoryId: transactions.categoryId, sourceRank: transactions.sourceRank}).from(transactions).where(eq(transactions.sourceId, sourceId)).get();
			if (existing) {
				// N'écrase jamais une transaction de rang meilleur (ex. synchro Open Banking)
				if (existing.sourceRank < SOURCE_RANK.export) {
					r.skipped++;
					continue;
				}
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
						sourceRank: SOURCE_RANK.export,
					})
					.where(eq(transactions.id, existing.id))
					.run();
				r.updated++;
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
						sourceRank: SOURCE_RANK.export,
						sourceId,
					})
					.run();
				r.created++;
			}
		}
	});

	if (!dryRun) {
		recordConflicts(db, report.conflicts);
		runChecks(db, today);
	}
	return report;
};
