import 'server-only';
import type {BudgetTemplateLineDto} from '@core/interfaces/api';
import type {CategoryGroup} from '@core/interfaces/finance';
import {applyAutoSavingsPlan} from '@core/metrics/budget';
import {isMonthKey} from '@core/metrics/months';
import type {Db} from '@server/db/client';
import {budgetPlans, budgetTemplates, categories} from '@server/db/schema';
import {ensureReferenceData} from '@server/importers/writer';
import {loadFinanceData} from '@server/services/finance-data';
import {getBudget} from '@server/services/analytics';
import {eq} from 'drizzle-orm';
import {DateTime} from 'luxon';
import {z} from 'zod';

/** Retourne toutes les catégories existantes avec leur montant prévu dans le budget type par défaut. */
export const getBudgetTemplateView = (db: Db): Array<BudgetTemplateLineDto> => {
	ensureReferenceData(db);
	const cats = db.select().from(categories).all();
	const templates = new Map(db.select().from(budgetTemplates).all().map((row) => [row.categoryId, row]));
	return applyAutoSavingsPlan(
		cats.map((cat) => {
			const tpl = templates.get(cat.id);
			return {
				id: tpl?.id ?? null,
				categoryId: cat.id,
				categoryName: cat.name,
				group: cat.group as CategoryGroup,
				plannedCents: tpl?.plannedCents ?? 0,
			};
		})
	).sort((a, b) => a.group.localeCompare(b.group) || a.categoryName.localeCompare(b.categoryName));
};

const monthSchema = z.string().refine(isMonthKey, 'Mois attendu au format AAAA-MM');

/**
 * Supprime les surcharges personnalisées (`budget_plans`) d'un mois afin qu'il réutilise
 * automatiquement le budget type par défaut (`budget_templates`).
 */
export const resetMonthBudgetToDefault = (db: Db, rawMonth: unknown): {month: string; deleted: number} => {
	const month = monthSchema.parse(rawMonth);
	const existing = db.select({id: budgetPlans.id}).from(budgetPlans).where(eq(budgetPlans.month, month)).all();
	db.delete(budgetPlans).where(eq(budgetPlans.month, month)).run();
	return {month, deleted: existing.length};
};

/**
 * Enregistre le budget prévu d'un mois comme nouveau budget type par défaut pour tous les mois futurs,
 * puis supprime les surcharges de ce mois afin qu'il reflète le budget par défaut.
 */
export const saveMonthAsDefaultBudget = (db: Db, rawMonth: unknown, today: DateTime = DateTime.now()): {month: string; saved: number} => {
	const month = monthSchema.parse(rawMonth);
	const budget = getBudget(loadFinanceData(db), month, today);
	const now = new Date().toISOString();
	let saved = 0;
	db.transaction((tx) => {
		for (const line of budget.lines) {
			if (line.plannedCents > 0) {
				tx.insert(budgetTemplates)
					.values({categoryId: line.categoryId, plannedCents: line.plannedCents, updatedAt: now})
					.onConflictDoUpdate({target: budgetTemplates.categoryId, set: {plannedCents: line.plannedCents, updatedAt: now}})
					.run();
				saved++;
			} else {
				tx.delete(budgetTemplates).where(eq(budgetTemplates.categoryId, line.categoryId)).run();
			}
		}
		tx.delete(budgetPlans).where(eq(budgetPlans.month, month)).run();
	});
	return {month, saved};
};

export const templateLinesSchema = z
	.array(z.object({categoryId: z.number().int().positive(), plannedCents: z.number().int().min(0).max(100_000_000)}))
	.min(1)
	.max(500);

/**
 * Applique en une fois des montants au budget type par défaut (suggestion validée par l'utilisateur) :
 * chaque catégorie reçue est créée ou mise à jour ; un montant nul la retire. Les autres lignes ne changent pas.
 */
export const applyTemplateLines = (db: Db, raw: unknown): {saved: number} => {
	const lines = templateLinesSchema.parse(raw);
	const known = new Set(db.select({id: categories.id}).from(categories).all().map((c) => c.id));
	const now = new Date().toISOString();
	db.transaction((tx) => {
		for (const line of lines.filter((l) => known.has(l.categoryId))) {
			if (line.plannedCents === 0) {
				tx.delete(budgetTemplates).where(eq(budgetTemplates.categoryId, line.categoryId)).run();
				continue;
			}
			tx.insert(budgetTemplates)
				.values({categoryId: line.categoryId, plannedCents: line.plannedCents, updatedAt: now})
				.onConflictDoUpdate({target: budgetTemplates.categoryId, set: {plannedCents: line.plannedCents, updatedAt: now}})
				.run();
		}
	});
	return {saved: lines.length};
};

/**
 * Personnalise le budget prévu d'un mois donné (passé ou futur) dans `budget_plans` pour les catégories fournies :
 * chaque montant est enregistré avec `source = 'saisie'`.
 */
export const applyMonthBudgetLines = (
	db: Db,
	rawMonth: unknown,
	rawLines: unknown
): {month: string; saved: number} => {
	const month = monthSchema.parse(rawMonth);
	const lines = templateLinesSchema.parse(rawLines);
	const known = new Set(db.select({id: categories.id}).from(categories).all().map((c) => c.id));
	let saved = 0;
	db.transaction((tx) => {
		for (const line of lines.filter((l) => known.has(l.categoryId))) {
			tx.insert(budgetPlans)
				.values({month, categoryId: line.categoryId, plannedCents: line.plannedCents, source: 'saisie'})
				.onConflictDoUpdate({
					target: [budgetPlans.month, budgetPlans.categoryId],
					set: {plannedCents: line.plannedCents, source: 'saisie'},
				})
				.run();
			saved++;
		}
	});
	return {month, saved};
};
