import 'server-only';
import {PATRIMONY_INCOME_CATEGORY, PATRIMONY_INCOME_TYPES, SOURCE_RANK, type SourceKind, type TransactionType} from '@core/interfaces/finance';
import type {Db, Tx} from '@server/db/client';
import {
	accounts,
	assetClasses,
	balanceSnapshots,
	categories,
	institutions,
	loans,
	loanSnapshots,
	profile,
	transactions,
} from '@server/db/schema';
import {and, eq, inArray, isNotNull} from 'drizzle-orm';
import {createHash} from 'node:crypto';
import {ASSET_CLASS_DEFAULTS, DEFAULT_CATEGORIES, type CategoryMapping} from './account-catalog';

/** Bilan d'un import, affiché en fin de commande et sur la page Import. */
export interface ImportReport {
	created: number;
	updated: number;
	skipped: number;
	conflicts: Array<ImportConflict>;
	warnings: Array<string>;
}

/** Deux sources donnent des valeurs différentes pour le même compte à la même date. */
export interface ImportConflict {
	readonly accountId: number;
	readonly date: string;
	readonly keptCents: number;
	readonly keptSource: string;
	readonly ignoredCents: number;
	readonly ignoredSource: string;
}

export const emptyReport = (): ImportReport => ({created: 0, updated: 0, skipped: 0, conflicts: [], warnings: []});

export const mergeReports = (a: ImportReport, b: ImportReport): ImportReport => ({
	created: a.created + b.created,
	updated: a.updated + b.updated,
	skipped: a.skipped + b.skipped,
	conflicts: [...a.conflicts, ...b.conflicts],
	warnings: [...a.warnings, ...b.warnings],
});

/** Clé d'idempotence : hash des champs qui identifient une donnée dans sa source. */
export const sourceIdOf = (...parts: ReadonlyArray<string | number | null>): string =>
	createHash('sha256').update(parts.map((part) => String(part ?? '')).join('|')).digest('hex').slice(0, 32);

/** Associe automatiquement « Revenus du patrimoine » aux types `interet` et `dividende` (obligatoire et non surchargeable). */
export const autoCategoryIdForType = (
	db: Db | Tx,
	type: string,
	categoryId?: number | null
): number | null | undefined =>
	PATRIMONY_INCOME_TYPES.includes(type as TransactionType)
		? ensureCategory(db, PATRIMONY_INCOME_CATEGORY)
		: categoryId;

/** Écart toléré entre deux sources avant de signaler un conflit : 1 €. */
const CONFLICT_TOLERANCE_CENTS = 100;

/**
 * Crée uniquement le référentiel générique minimal d'une base vierge : les 23 classes d'actifs
 * et la ligne de profil par défaut (`id = 1`). Aucun compte ni crédit personnel n'est injecté ici
 * afin que l'application puisse démarrer vierge pour n'importe quel utilisateur.
 */
export const ensureReferenceData = (db: Db | Tx): void => {
	db.transaction((tx) => {
		for (const assetClass of ASSET_CLASS_DEFAULTS) {
			tx.insert(assetClasses)
				.values({
					code: assetClass.code,
					label: assetClass.label,
					taxRate: assetClass.taxRate,
					risk: assetClass.risk,
					expectedNetReturn: assetClass.expectedNetReturn,
					valueAverageWindow: assetClass.valueAverageWindow,
					gainAverageWindow: assetClass.gainAverageWindow,
				})
				.onConflictDoNothing()
				.run();
		}
		for (const category of DEFAULT_CATEGORIES) {
			tx.insert(categories).values({name: category.name, group: category.group}).onConflictDoNothing().run();
		}
		// Suivi des cours actif dès le départ (identifiants publics seulement) ; désactivable dans les paramètres
		tx.insert(profile).values({id: 1, marketDataEnabled: true}).onConflictDoNothing().run();
		// Renomme « Restaurants » en « Restaurants/Bar » si la catégorie existe déjà sous l'ancien nom
		const oldRestaurantCat = tx.select({id: categories.id}).from(categories).where(eq(categories.name, 'Restaurants')).get();
		const newRestaurantCat = tx.select({id: categories.id}).from(categories).where(eq(categories.name, 'Restaurants/Bar')).get();
		if (oldRestaurantCat && !newRestaurantCat) {
			tx.update(categories).set({name: 'Restaurants/Bar'}).where(eq(categories.id, oldRestaurantCat.id)).run();
		}
		// Les opérations rattachées à un projet passent automatiquement en type « projet »
		tx.update(transactions)
			.set({type: 'projet'})
			.where(and(isNotNull(transactions.goalId), inArray(transactions.type, ['depense', 'frais'])))
			.run();
		// Les intérêts et dividendes sont obligatoirement liés à « Revenus du patrimoine »
		const hasPatrimonyIncome = tx
			.select({id: transactions.id})
			.from(transactions)
			.where(inArray(transactions.type, [...PATRIMONY_INCOME_TYPES]))
			.limit(1)
			.get();
		if (hasPatrimonyIncome) {
			const patrimonyId = ensureCategory(tx, PATRIMONY_INCOME_CATEGORY);
			tx.update(transactions)
				.set({categoryId: patrimonyId})
				.where(inArray(transactions.type, [...PATRIMONY_INCOME_TYPES]))
				.run();
		}
	});
};


export const ensureInstitution = (db: Db | Tx, name: string): number => {
	db.insert(institutions).values({name}).onConflictDoNothing().run();
	const row = db.select({id: institutions.id}).from(institutions).where(eq(institutions.name, name)).get();
	if (!row) {
		throw new Error(`Établissement introuvable après insertion : ${name}`);
	}
	return row.id;
};

export const assetClassIdOf = (db: Db | Tx, code: string): number => {
	const row = db.select({id: assetClasses.id}).from(assetClasses).where(eq(assetClasses.code, code)).get();
	if (!row) {
		throw new Error(`Classe d'actifs inconnue : ${code}`);
	}
	return row.id;
};

export const accountIdByKey = (db: Db | Tx, key: string): number | undefined =>
	db.select({id: accounts.id}).from(accounts).where(eq(accounts.key, key)).get()?.id;

export const loanIdByKey = (db: Db | Tx, key: string): number | undefined =>
	db.select({id: loans.id}).from(loans).where(eq(loans.key, key)).get()?.id;

export const ensureCategory = (db: Db | Tx, mapping: CategoryMapping): number => {
	db.insert(categories).values({name: mapping.name, group: mapping.group}).onConflictDoNothing().run();
	const row = db.select({id: categories.id}).from(categories).where(eq(categories.name, mapping.name)).get();
	if (!row) {
		throw new Error(`Catégorie introuvable après insertion : ${mapping.name}`);
	}
	return row.id;
};

export interface SourceInfo {
	/** Libellé de la source : `document:releve_compte`, `saisie`, `demo`… */
	readonly label: string;
	readonly kind: SourceKind;
}

/**
 * Enregistre un solde en respectant la priorité des sources : une source de rang égal ou meilleur remplace
 * la valeur existante ; une source moins fiable est ignorée, et un écart de plus d'1 € est remonté en conflit.
 */
export const upsertBalance = (
	db: Db | Tx,
	report: ImportReport,
	{accountId, date, valueCents, source}: {accountId: number; date: string; valueCents: number; source: SourceInfo}
): void => {
	const rank = SOURCE_RANK[source.kind];
	const sourceId = sourceIdOf('balance', accountId, date, source.label);
	const existing = db
		.select()
		.from(balanceSnapshots)
		.where(and(eq(balanceSnapshots.accountId, accountId), eq(balanceSnapshots.date, date)))
		.get();

	if (!existing) {
		db.insert(balanceSnapshots).values({accountId, date, valueCents, source: source.label, sourceRank: rank, sourceId}).run();
		report.created++;
		return;
	}
	if (existing.valueCents === valueCents && existing.source === source.label) {
		report.skipped++;
		return;
	}
	if (existing.sourceRank < rank) {
		if (Math.abs(existing.valueCents - valueCents) > CONFLICT_TOLERANCE_CENTS) {
			report.conflicts.push({
				accountId,
				date,
				keptCents: existing.valueCents,
				keptSource: existing.source,
				ignoredCents: valueCents,
				ignoredSource: source.label,
			});
		}
		report.skipped++;
		return;
	}
	db.update(balanceSnapshots)
		.set({valueCents, source: source.label, sourceRank: rank, sourceId, importedAt: new Date().toISOString()})
		.where(eq(balanceSnapshots.id, existing.id))
		.run();
	report.updated++;
};

/** Capital restant dû d'un crédit à une date, même règle de priorité que les soldes. */
export const upsertLoanSnapshot = (
	db: Db | Tx,
	report: ImportReport,
	{loanId, date, outstandingCents, projection, source}: {loanId: number; date: string; outstandingCents: number; projection: boolean; source: SourceInfo}
): void => {
	const rank = SOURCE_RANK[source.kind];
	const existing = db
		.select()
		.from(loanSnapshots)
		.where(and(eq(loanSnapshots.loanId, loanId), eq(loanSnapshots.date, date)))
		.get();
	if (existing && (existing.sourceRank < rank || (existing.outstandingCents === outstandingCents && existing.projection === projection))) {
		report.skipped++;
		return;
	}
	const values = {loanId, date, outstandingCents, projection, source: source.label, sourceRank: rank, sourceId: sourceIdOf('loan', loanId, date, source.label)};
	if (existing) {
		db.update(loanSnapshots).set(values).where(eq(loanSnapshots.id, existing.id)).run();
		report.updated++;
	} else {
		db.insert(loanSnapshots).values(values).run();
		report.created++;
	}
};
