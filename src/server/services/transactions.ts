import 'server-only';
import {merchantKeyOf} from '@core/documents/categorize';
import type {TransactionItemDto, TransactionsViewDto, UpcomingRecurringTransactionDto} from '@core/interfaces/api';
import {
	BUDGET_ROLES,
	TRANSACTION_BREAKDOWN_KEYS,
	TRANSACTION_TYPES,
	type BudgetRole,
	type CategoryGroup,
	type TransactionBreakdownKey,
	type TransactionType,
} from '@core/interfaces/finance';
import {budgetRoleOf} from '@core/metrics/budget';
import {detectRecurring, upcomingMonthRecurring} from '@core/metrics/spending';
import type {Db} from '@server/db/client';
import {accounts, categories, goals, transactions} from '@server/db/schema';
import {ensureReferenceData} from '@server/importers/writer';
import {loadDocumentRefs} from '@server/services/finance-data';
import {saleGainsByOperation} from '@server/services/portfolio';
import {desc} from 'drizzle-orm';

export type TransactionOriginFilter = 'all' | 'document' | 'manual';
export type TransactionSortField = 'date' | 'account' | 'label' | 'category' | 'type' | 'amount';
export type SortOrder = 'asc' | 'desc';

export interface TransactionsQuery {
	readonly origin?: TransactionOriginFilter;
	readonly accountId?: number;
	readonly assetAccountId?: number;
	readonly goalId?: number;
	readonly search?: string;
	readonly types?: ReadonlyArray<TransactionType>;
	readonly budgetRoles?: ReadonlyArray<BudgetRole>;
	readonly sortField?: TransactionSortField;
	readonly sortOrder?: SortOrder;
	readonly limit?: number;
	readonly offset?: number;
	/** Date de référence AAAA-MM-JJ (tests) ; date du jour par défaut */
	readonly today?: string;
}

const VALID_TYPES = new Set<string>(TRANSACTION_TYPES);
const VALID_ROLES = new Set<string>(BUDGET_ROLES);

export const parseTransactionTypes = (raw: string | null): Array<TransactionType> =>
	(raw ?? '')
		.split(',')
		.map((item) => item.trim())
		.filter((item): item is TransactionType => VALID_TYPES.has(item));

export const parseBudgetRoles = (raw: string | null): Array<BudgetRole> =>
	(raw ?? '')
		.split(',')
		.map((item) => item.trim())
		.filter((item): item is BudgetRole => VALID_ROLES.has(item));

const compareText = (a: string, b: string): number => a.localeCompare(b, 'fr', {sensitivity: 'base'});

/**
 * Liste paginée, filtrable et triable côté serveur des transactions enrichies du nom de compte,
 * de la catégorie, du rôle budgétaire et du document source. Les totaux (entrées, sorties, répartition
 * par catégorie) portent sur l'ensemble de la sélection filtrée, indépendamment de la page affichée.
 */
export const getTransactionsView = (db: Db, query: TransactionsQuery = {}): TransactionsViewDto => {
	ensureReferenceData(db);
	const accountMap = new Map(
		db
			.select({id: accounts.id, name: accounts.name})
			.from(accounts)
			.all()
			.map((row) => [row.id, row.name])
	);
	const documentRefs = loadDocumentRefs(db);
	const categoryMap = new Map(db.select().from(categories).all().map((row) => [row.id, row]));
	const goalMap = new Map(
		db.select({id: goals.id, name: goals.name, categoryId: goals.categoryId}).from(goals).all().map((row) => [row.id, row])
	);

	const allRows = db
		.select()
		.from(transactions)
		.orderBy(desc(transactions.date), desc(transactions.id))
		.all();
	const needle = query.search?.trim().toLowerCase() ?? '';
	const typeFilter = query.types && query.types.length > 0 ? new Set(query.types) : null;
	const roleFilter = query.budgetRoles && query.budgetRoles.length > 0 ? new Set(query.budgetRoles) : null;

	const enriched = allRows.map((row) => {
		const category = row.categoryId ? categoryMap.get(row.categoryId) : undefined;
		const categoryGroup = (category?.group as CategoryGroup | undefined) ?? null;
		const type = row.type as TransactionType;
		const budgetRole = budgetRoleOf(type, categoryGroup);
		const goal = row.goalId ? goalMap.get(row.goalId) : undefined;
		return {
			row,
			accountName: accountMap.get(row.accountId) ?? '',
			categoryName: category?.name ?? null,
			categoryGroup,
			goalName: goal?.name ?? null,
			goalCategoryLocked: goal ? goal.categoryId !== null : false,
			assetAccountName: row.assetAccountId ? (accountMap.get(row.assetAccountId) ?? null) : null,
			type,
			budgetRole,
		};
	});

	const scoped = enriched.filter((entry) => {
		if (query.accountId && entry.row.accountId !== query.accountId) {
			return false;
		}
		if (query.assetAccountId && entry.row.assetAccountId !== query.assetAccountId) {
			return false;
		}
		if (query.goalId && entry.row.goalId !== query.goalId) {
			return false;
		}
		if (needle && !entry.row.label.toLowerCase().includes(needle)) {
			return false;
		}
		if (typeFilter && !typeFilter.has(entry.type)) {
			return false;
		}
		if (roleFilter && !roleFilter.has(entry.budgetRole)) {
			return false;
		}
		return true;
	});

	let documentCount = 0;
	let manualCount = 0;
	for (const entry of scoped) {
		if (entry.row.documentId !== null) {
			documentCount++;
		} else {
			manualCount++;
		}
	}

	const filtered = scoped.filter((entry) => {
		if (query.origin === 'document') {
			return entry.row.documentId !== null;
		}
		if (query.origin === 'manual') {
			return entry.row.documentId === null;
		}
		return true;
	});

	const today = query.today ?? new Date().toISOString().slice(0, 10);
	const recurringCharges = detectRecurring(
		allRows
			.filter((row) => !row.quarantined && (row.type === 'depense' || row.type === 'frais') && row.date <= today)
			.map((row) => ({
				key: merchantKeyOf(row.label),
				label: row.label.split(' · ')[0] ?? row.label,
				date: row.date,
				amountCents: row.amountCents,
				accountId: row.accountId,
				categoryId: row.categoryId,
				type: row.type,
			})),
		today
	);
	const recurringKeys = new Set(recurringCharges.filter((charge) => charge.active).map((charge) => charge.key));

	// Totaux et répartition calculés sur toute la sélection filtrée (hors doublons en quarantaine)
	let inflowsCents = 0;
	let outflowsCents = 0;
	const expenseByCategory = new Map<string | null, number>();
	const breakdownMap = new Map<TransactionBreakdownKey, {count: number; amountCents: number}>(
		TRANSACTION_BREAKDOWN_KEYS.map((key) => [key, {count: 0, amountCents: 0}])
	);
	for (const entry of filtered) {
		if (entry.row.quarantined) {
			continue;
		}
		if (entry.budgetRole === 'revenu' || entry.budgetRole === 'gain') {
			inflowsCents += entry.row.amountCents;
		} else if (entry.budgetRole === 'depense') {
			outflowsCents += -entry.row.amountCents;
			if (entry.row.amountCents < 0) {
				expenseByCategory.set(
					entry.categoryName,
					(expenseByCategory.get(entry.categoryName) ?? 0) - entry.row.amountCents
				);
			}
		}
		const breakdownKey: TransactionBreakdownKey =
			entry.row.goalId !== null || entry.type === 'projet'
				? 'projet'
				: (entry.type === 'depense' || entry.type === 'frais') && recurringKeys.has(merchantKeyOf(entry.row.label))
					? 'recurrente'
					: entry.budgetRole;
		const bucket = breakdownMap.get(breakdownKey)!;
		bucket.count += 1;
		bucket.amountCents += Math.abs(entry.row.amountCents);
	}

	const sortField = query.sortField ?? 'date';
	const sortSign = query.sortOrder === 'asc' ? 1 : -1;
	const sorted = [...filtered].sort((a, b) => {
		let diff = 0;
		switch (sortField) {
			case 'account':
				diff = compareText(a.accountName, b.accountName);
				break;
			case 'label':
				diff = compareText(a.row.label, b.row.label);
				break;
			case 'category':
				diff = compareText(a.categoryName ?? '', b.categoryName ?? '');
				break;
			case 'type':
				diff = compareText(a.type, b.type);
				break;
			case 'amount':
				diff = a.row.amountCents - b.row.amountCents;
				break;
			case 'date':
			default:
				diff = a.row.date.localeCompare(b.row.date);
				break;
		}
		return diff !== 0 ? diff * sortSign : (a.row.id - b.row.id) * sortSign;
	});

	const offset = Math.max(0, query.offset ?? 0);
	const limit = Math.min(200, Math.max(1, query.limit ?? 50));
	const pageRows = sorted.slice(offset, offset + limit);

	// Ne charge l'historique des titres que si la page courante comporte au moins une vente
	const saleGains = pageRows.some((entry) => entry.type === 'vente_titre') ? saleGainsByOperation(db) : null;
	const allowUpcoming = (!query.origin || query.origin === 'all') && !query.goalId && !query.assetAccountId;
	const upcomingRecurring: Array<UpcomingRecurringTransactionDto> = allowUpcoming
		? upcomingMonthRecurring(recurringCharges, today)
				.map((entry): UpcomingRecurringTransactionDto => {
					const category = entry.charge.categoryId ? categoryMap.get(entry.charge.categoryId) : undefined;
					const categoryGroup = (category?.group as CategoryGroup | undefined) ?? null;
					const type: TransactionType = VALID_TYPES.has(entry.charge.lastType)
						? (entry.charge.lastType as TransactionType)
						: 'depense';
					return {
						key: entry.charge.key,
						accountId: entry.charge.accountId,
						accountName: entry.charge.accountId !== null ? (accountMap.get(entry.charge.accountId) ?? '') : '',
						date: entry.date,
						amountCents: entry.amountCents,
						label: entry.charge.label,
						categoryId: entry.charge.categoryId,
						categoryName: category?.name ?? null,
						type,
						budgetRole: budgetRoleOf(type, categoryGroup),
						cadence: entry.charge.cadence,
					};
				})
				.filter((item) => {
					if (query.accountId && item.accountId !== query.accountId) {
						return false;
					}
					if (needle && !item.label.toLowerCase().includes(needle)) {
						return false;
					}
					if (typeFilter && !typeFilter.has(item.type)) {
						return false;
					}
					if (roleFilter && !roleFilter.has(item.budgetRole)) {
						return false;
					}
					return true;
				})
		: [];

	const items: Array<TransactionItemDto> = pageRows.map((entry) => ({
		id: entry.row.id,
		accountId: entry.row.accountId,
		accountName: entry.accountName,
		date: entry.row.date,
		amountCents: entry.row.amountCents,
		label: entry.row.label,
		categoryId: entry.row.categoryId,
		categoryName: entry.categoryName,
		categoryGroup: entry.categoryGroup,
		goalId: entry.row.goalId,
		goalName: entry.goalName,
		goalCategoryLocked: entry.goalCategoryLocked,
		assetAccountId: entry.row.assetAccountId,
		assetAccountName: entry.assetAccountName,
		categoryOrigin: entry.row.categoryOrigin === 'utilisateur' ? 'utilisateur' : 'auto',
		type: entry.type,
		budgetRole: entry.budgetRole,
		recurring:
			(entry.type === 'depense' || entry.type === 'frais') &&
			recurringKeys.has(merchantKeyOf(entry.row.label)),
		source: entry.row.source,
		importedAt: entry.row.importedAt,
		quarantined: entry.row.quarantined,
		realizedGainCents: entry.type === 'vente_titre' ? (saleGains?.get(entry.row.id) ?? null) : null,
		document: entry.row.documentId ? (documentRefs.get(entry.row.documentId) ?? null) : null,
	}));

	return {
		items,
		upcomingRecurring,
		total: filtered.length,
		documentCount,
		manualCount,
		inflowsCents,
		outflowsCents,
		expensesByCategory: [...expenseByCategory.entries()]
			.map(([name, amountCents]) => ({name, amountCents}))
			.sort((a, b) => b.amountCents - a.amountCents),
		breakdown: TRANSACTION_BREAKDOWN_KEYS.map((key) => ({
			key,
			count: breakdownMap.get(key)!.count,
			amountCents: breakdownMap.get(key)!.amountCents,
		})),
	};
};
