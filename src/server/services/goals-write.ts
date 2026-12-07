import 'server-only';
import {FI_DEFINITIONS, GOAL_SAVINGS_SOURCES, GOAL_TYPES, RISK_TOLERANCES} from '@core/interfaces/finance';
import type {Db, Tx} from '@server/db/client';
import {conversations, goals, profile, proposals, transactions} from '@server/db/schema';
import {ensureReferenceData} from '@server/importers/writer';
import {and, eq} from 'drizzle-orm';
import {z} from 'zod';

/** Date `YYYY-MM-DD` ou mois `YYYY-MM` (ramené au 1er du mois) : « juin 2058 » devient `2058-06-01`. */
export const targetDateSchema = z
	.string()
	.regex(/^\d{4}-(0[1-9]|1[0-2])(-\d{2})?$/, 'Date attendue au format AAAA-MM ou AAAA-MM-JJ')
	.transform((value) => (value.length === 7 ? `${value}-01` : value));

/** Objectif tel que reçu de l'API ou de l'assistant ; montants en centimes. */
export const goalInputSchema = z.object({
	name: z.string().trim().min(1).max(120),
	type: z.enum(GOAL_TYPES),
	description: z.string().max(1000).nullish(),
	targetCents: z.number().int().positive().nullish(),
	targetDate: targetDateSchema,
	allocatedCents: z.number().int().min(0).default(0),
	accountIds: z.array(z.number().int()).default([]),
	assumedReturn: z.number().min(-0.5).max(0.5).default(0),
	savingsSource: z.enum(GOAL_SAVINGS_SOURCES).default('projets'),
});
export type GoalInputPayload = z.input<typeof goalInputSchema>;

export const goalUpdateSchema = goalInputSchema.partial();

/** Une retraite sans montant prend le nombre FI ; tout autre objectif a besoin d'un montant. */
const assertTarget = (type: string | undefined, targetCents: number | null | undefined): void => {
	if (type && type !== 'retraite' && !targetCents) {
		throw new z.ZodError([{code: 'custom', path: ['targetCents'], message: 'Montant cible obligatoire (sauf retraite)', input: targetCents}]);
	}
};

export const createGoal = (db: Db | Tx, payload: unknown): typeof goals.$inferSelect => {
	const values = goalInputSchema.parse(payload);
	assertTarget(values.type, values.targetCents);
	return db
		.insert(goals)
		.values({...values, description: values.description ?? null, targetCents: values.targetCents ?? null})
		.returning()
		.get();
};

export const updateGoal = (db: Db | Tx, id: number, payload: unknown): typeof goals.$inferSelect => {
	const values = goalUpdateSchema.parse(payload);
	const existing = db.select().from(goals).where(eq(goals.id, id)).get();
	if (!existing) {
		throw new NotFoundError(`Objectif ${id} introuvable`);
	}
	assertTarget(values.type ?? existing.type, values.targetCents === undefined ? existing.targetCents : values.targetCents);
	return db
		.update(goals)
		.set({...values, updatedAt: new Date().toISOString()})
		.where(eq(goals.id, id))
		.returning()
		.get();
};

export const profileSchema = z.object({
	birthYear: z.number().int().min(1900).max(2100).nullish(),
	holderName: z.string().trim().max(120).nullish(),
	situation: z.string().max(500).nullish(),
	netMonthlyIncomeCents: z.number().int().min(0).nullish(),
	riskTolerance: z.enum(RISK_TOLERANCES).optional(),
	retirementAge: z.number().int().min(40).max(80).nullish(),
	fiWithdrawalRate: z.number().min(0.01).max(0.1).optional(),
	fiDefinition: z.enum(FI_DEFINITIONS).optional(),
	fiAssumedReturn: z.number().min(-0.2).max(0.3).optional(),
	seriousInvestmentStart: z.string().date().optional(),
	similarSalaryStart: z.string().date().optional(),
	yearStart: z.string().date().optional(),
	referenceRate: z.number().min(0).max(0.2).optional(),
	emergencyTargetMonths: z.number().int().min(1).max(24).optional(),
	shortTermMonths: z.number().int().min(1).max(120).optional(),
	mediumTermMonths: z.number().int().min(1).max(240).optional(),
	splitNeeds: z.number().min(0).max(1).optional(),
	splitWants: z.number().min(0).max(1).optional(),
	splitSavings: z.number().min(0).max(1).optional(),
	interviewDone: z.boolean().optional(),
});

export const saveProfile = (db: Db | Tx, payload: unknown): typeof profile.$inferSelect => {
	ensureReferenceData(db);
	const values = profileSchema.parse(payload);
	return db
		.update(profile)
		.set({...values, updatedAt: new Date().toISOString()})
		.where(eq(profile.id, 1))
		.returning()
		.get();
};

export class NotFoundError extends Error {}

/**
 * Supprime un objectif en gardant l'historique de ses discussions : les fils et propositions sont détachés,
 * les propositions encore en attente sont refusées.
 */
export const deleteGoal = (db: Db, id: number): void => {
	db.transaction((tx) => {
		const now = new Date().toISOString();
		tx.update(proposals).set({status: 'refusee', decidedAt: now}).where(and(eq(proposals.goalId, id), eq(proposals.status, 'en_attente'))).run();
		tx.update(proposals).set({goalId: null}).where(eq(proposals.goalId, id)).run();
		tx.update(transactions).set({goalId: null}).where(eq(transactions.goalId, id)).run();
		tx.update(conversations).set({goalId: null, status: 'terminee', updatedAt: now}).where(eq(conversations.goalId, id)).run();
		tx.delete(goals).where(eq(goals.id, id)).run();
	});
};
