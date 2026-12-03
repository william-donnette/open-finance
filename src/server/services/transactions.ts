import 'server-only';
import type {TransactionItemDto, TransactionsViewDto} from '@core/interfaces/api';
import {isSyncedSource, providerFromSource, type CategoryGroup, type TransactionType} from '@core/interfaces/finance';
import type {Db} from '@server/db/client';
import {accounts, categories, transactions} from '@server/db/schema';
import {ensureReferenceData} from '@server/importers/writer';
import {desc} from 'drizzle-orm';

export type TransactionOriginFilter = 'all' | 'synced' | 'manual';

export interface TransactionsQuery {
	readonly origin?: TransactionOriginFilter;
	readonly accountId?: number;
	readonly search?: string;
	readonly limit?: number;
	readonly offset?: number;
}

/**
 * Liste paginée des transactions enrichies du nom de compte, de la catégorie et de la provenance
 * (`synced: true` pour Enable Banking / Maybe / connecteurs ; `false` pour saisie manuelle / Excel).
 */
export const getTransactionsView = (db: Db, query: TransactionsQuery = {}): TransactionsViewDto => {
	ensureReferenceData(db);
	const accountMap = new Map(db.select({id: accounts.id, name: accounts.name}).from(accounts).all().map((row) => [row.id, row.name]));
	const categoryMap = new Map(db.select().from(categories).all().map((row) => [row.id, row]));

	const allRows = db.select().from(transactions).orderBy(desc(transactions.date), desc(transactions.id)).all();
	const needle = query.search?.trim().toLowerCase() ?? '';

	const scoped = allRows.filter((row) => {
		if (query.accountId && row.accountId !== query.accountId) {
			return false;
		}
		if (needle && !row.label.toLowerCase().includes(needle)) {
			return false;
		}
		return true;
	});

	let syncedCount = 0;
	let manualCount = 0;
	for (const row of scoped) {
		if (isSyncedSource(row.source)) {
			syncedCount++;
		} else {
			manualCount++;
		}
	}

	const filtered = scoped.filter((row) => {
		const synced = isSyncedSource(row.source);
		if (query.origin === 'synced') {
			return synced;
		}
		if (query.origin === 'manual') {
			return !synced;
		}
		return true;
	});

	const offset = Math.max(0, query.offset ?? 0);
	const limit = Math.min(200, Math.max(1, query.limit ?? 100));
	const items: Array<TransactionItemDto> = filtered.slice(offset, offset + limit).map((row) => {
		const category = row.categoryId ? categoryMap.get(row.categoryId) : undefined;
		return {
			id: row.id,
			accountId: row.accountId,
			accountName: accountMap.get(row.accountId) ?? '',
			date: row.date,
			amountCents: row.amountCents,
			label: row.label,
			categoryId: row.categoryId,
			categoryName: category?.name ?? null,
			categoryGroup: (category?.group as CategoryGroup | undefined) ?? null,
			type: row.type as TransactionType,
			source: row.source,
			synced: isSyncedSource(row.source),
			provider: providerFromSource(row.source),
			importedAt: row.importedAt,
			quarantined: row.quarantined,
		};
	});

	return {items, total: filtered.length, syncedCount, manualCount};
};
