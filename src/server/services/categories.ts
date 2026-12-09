import 'server-only';
import {isProtectedCategoryName} from '@core/interfaces/finance';
import type {Db} from '@server/db/client';
import {
	budgetActuals,
	budgetPlans,
	budgetTemplates,
	categories,
	categoryRules,
	goals,
	plannedExpenses,
	transactions,
} from '@server/db/schema';
import {BadRequestError} from '@server/http/responses';
import {and, eq} from 'drizzle-orm';
import {z} from 'zod';

export const mergeCategorySchema = z.object({
	fromId: z.number().int().positive(),
	toId: z.number().int().positive(),
});

/**
 * Fusionne une catégorie dans une autre puis la supprime : opérations (leur origine est conservée), règles apprises et
 * dépenses prévues passent dans la catégorie cible ; les montants du budget type, des budgets mensuels et des réalisés
 * importés s'ajoutent à ceux de la cible. Rien n'est perdu ; tout se fait en une transaction.
 */
export const mergeCategory = (db: Db, payload: unknown): {moved: number} => {
	const {fromId, toId} = mergeCategorySchema.parse(payload);
	if (fromId === toId) {
		throw new BadRequestError('Choisissez une autre catégorie que celle à supprimer.');
	}
	const fromRow = db.select().from(categories).where(eq(categories.id, fromId)).get();
	const toRow = db.select().from(categories).where(eq(categories.id, toId)).get();
	if (!fromRow || !toRow) {
		throw new BadRequestError('Catégorie introuvable.');
	}
	if (isProtectedCategoryName(fromRow.name)) {
		throw new BadRequestError('Cette catégorie système ne peut pas être fusionnée ni supprimée.');
	}
	return db.transaction((tx) => {
		const moved = tx
			.update(transactions)
			.set({categoryId: toId})
			.where(eq(transactions.categoryId, fromId))
			.run().changes;
		tx.update(categoryRules)
			.set({categoryId: toId})
			.where(eq(categoryRules.categoryId, fromId))
			.run();
		tx.update(plannedExpenses)
			.set({categoryId: toId})
			.where(eq(plannedExpenses.categoryId, fromId))
			.run();
		tx.update(goals)
			.set({categoryId: toId})
			.where(eq(goals.categoryId, fromId))
			.run();

		const template = tx
			.select()
			.from(budgetTemplates)
			.where(eq(budgetTemplates.categoryId, fromId))
			.get();
		if (template) {
			const target = tx
				.select()
				.from(budgetTemplates)
				.where(eq(budgetTemplates.categoryId, toId))
				.get();
			if (target) {
				tx.update(budgetTemplates)
					.set({plannedCents: target.plannedCents + template.plannedCents})
					.where(eq(budgetTemplates.id, target.id))
					.run();
			} else {
				tx.insert(budgetTemplates)
					.values({categoryId: toId, plannedCents: template.plannedCents})
					.run();
			}
			tx.delete(budgetTemplates).where(eq(budgetTemplates.id, template.id)).run();
		}

		for (const plan of tx
			.select()
			.from(budgetPlans)
			.where(eq(budgetPlans.categoryId, fromId))
			.all()) {
			const target = tx
				.select()
				.from(budgetPlans)
				.where(and(eq(budgetPlans.month, plan.month), eq(budgetPlans.categoryId, toId)))
				.get();
			if (target) {
				tx.update(budgetPlans)
					.set({plannedCents: target.plannedCents + plan.plannedCents})
					.where(eq(budgetPlans.id, target.id))
					.run();
			} else {
				tx.insert(budgetPlans)
					.values({...plan, id: undefined, categoryId: toId})
					.run();
			}
			tx.delete(budgetPlans).where(eq(budgetPlans.id, plan.id)).run();
		}

		for (const actual of tx
			.select()
			.from(budgetActuals)
			.where(eq(budgetActuals.categoryId, fromId))
			.all()) {
			const target = tx
				.select()
				.from(budgetActuals)
				.where(
					and(eq(budgetActuals.month, actual.month), eq(budgetActuals.categoryId, toId))
				)
				.get();
			if (target) {
				tx.update(budgetActuals)
					.set({actualCents: target.actualCents + actual.actualCents})
					.where(eq(budgetActuals.id, target.id))
					.run();
			} else {
				tx.insert(budgetActuals)
					.values({...actual, id: undefined, categoryId: toId})
					.run();
			}
			tx.delete(budgetActuals).where(eq(budgetActuals.id, actual.id)).run();
		}

		tx.delete(categories).where(eq(categories.id, fromId)).run();
		return {moved};
	});
};
