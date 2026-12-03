import 'server-only';
import {ALERT_STATUSES, ASSET_CLASS_CODES, AVERAGE_WINDOWS, CATEGORY_GROUPS, ENVELOPES, SOURCE_RANK, TRANSACTION_TYPES} from '@core/interfaces/finance';
import {isMonthKey} from '@core/metrics/months';
import {
	accounts,
	assetClasses,
	balanceSnapshots,
	budgetPlans,
	budgetTemplates,
	categories,
	dataAlerts,
	goals,
	institutions,
	monthlyReports,
	syncRuns,
	transactions,
} from '@server/db/schema';
import {assetClassIdOf, ensureInstitution, ensureReferenceData, sourceIdOf} from '@server/importers/writer';
import {createGoal, updateGoal} from '@server/services/goals-write';
import {eq} from 'drizzle-orm';
import {z} from 'zod';
import type {CrudResource} from './crud';

const accountCreate = z.object({
	name: z.string().trim().min(1).max(120),
	institutionName: z.string().trim().min(1).max(120),
	assetClass: z.enum(ASSET_CLASS_CODES),
	envelope: z.enum(ENVELOPES),
	annualRate: z.number().min(0).max(0.5).nullable().optional(),
	currency: z.string().trim().length(3).default('EUR'),
	manual: z.boolean().default(true),
});

const accountUpdate = z
	.object({
		name: z.string().trim().min(1),
		institutionId: z.number().int(),
		assetClassId: z.number().int(),
		envelope: z.enum(ENVELOPES),
		annualRate: z.number().min(0).max(0.5).nullable(),
		active: z.boolean(),
		manual: z.boolean(),
	})
	.partial();

const assetClassUpdate = z
	.object({
		label: z.string().trim().min(1),
		taxRate: z.number().min(0).max(1),
		risk: z.number().int().min(0).max(5),
		expectedNetReturn: z.number().min(-0.5).max(0.5),
		valueAverageWindow: z.enum(AVERAGE_WINDOWS),
		gainAverageWindow: z.enum(AVERAGE_WINDOWS),
	})
	.partial();

const categoryInput = z.object({name: z.string().trim().min(1), group: z.enum(CATEGORY_GROUPS)});

const budgetPlanInput = z.object({
	month: z.string().refine(isMonthKey, 'Mois attendu au format AAAA-MM'),
	categoryId: z.number().int(),
	plannedCents: z.number().int().min(0),
});

const budgetTemplateInput = z.object({
	categoryId: z.number().int(),
	plannedCents: z.number().int().min(0),
});

const transactionCreate = z.object({
	accountId: z.number().int().positive(),
	date: z.string().date(),
	amountCents: z.number().int(),
	label: z.string().trim().min(1).max(200),
	categoryId: z.number().int().nullable().optional(),
	type: z.enum(TRANSACTION_TYPES).default('depense'),
});

const transactionUpdate = z.object({type: z.enum(TRANSACTION_TYPES), categoryId: z.number().int().nullable(), quarantined: z.boolean()}).partial();

/** Ressources Refine exposées en CRUD (`/api/<nom>`), avec les écritures autorisées pour chacune. */
export const CRUD_RESOURCES: Readonly<Record<string, CrudResource>> = {
	goals: {
		table: goals,
		create: (db, body) => createGoal(db, body),
		update: (db, id, body) => updateGoal(db, id, body),
		remove: true,
	},
	accounts: {
		table: accounts,
		create: (db, body) => {
			ensureReferenceData(db);
			const input = accountCreate.parse(body);
			const slug = input.name
				.normalize('NFD')
				.replace(/\p{Diacritic}/gu, '')
				.toLowerCase()
				.replace(/[^a-z0-9]+/g, '-')
				.replace(/^-|-$/g, '');
			return db
				.insert(accounts)
				.values({
					key: `${slug || 'compte'}-${Date.now().toString(36)}`,
					name: input.name,
					institutionId: ensureInstitution(db, input.institutionName),
					assetClassId: assetClassIdOf(db, input.assetClass),
					envelope: input.envelope,
					annualRate: input.annualRate ?? null,
					currency: input.currency.toUpperCase(),
					manual: input.manual,
				})
				.returning()
				.get();
		},
		update: (db, id, body) => db.update(accounts).set(accountUpdate.parse(body)).where(eq(accounts.id, id)).returning().get(),
	},
	'asset-classes': {
		table: assetClasses,
		update: (db, id, body) => db.update(assetClasses).set(assetClassUpdate.parse(body)).where(eq(assetClasses.id, id)).returning().get(),
	},
	institutions: {table: institutions},
	categories: {
		table: categories,
		create: (db, body) => db.insert(categories).values(categoryInput.parse(body)).returning().get(),
		update: (db, id, body) => db.update(categories).set(categoryInput.partial().parse(body)).where(eq(categories.id, id)).returning().get(),
		remove: true,
	},
	'budget-plans': {
		table: budgetPlans,
		// Un budget saisi ici prend la source « saisie » : un nouvel import Excel ne l'écrasera pas
		create: (db, body) =>
			db
				.insert(budgetPlans)
				.values({...budgetPlanInput.parse(body), source: 'saisie'})
				.onConflictDoUpdate({target: [budgetPlans.month, budgetPlans.categoryId], set: {plannedCents: budgetPlanInput.parse(body).plannedCents, source: 'saisie'}})
				.returning()
				.get(),
		update: (db, id, body) =>
			db.update(budgetPlans).set({...budgetPlanInput.partial().parse(body), source: 'saisie'}).where(eq(budgetPlans.id, id)).returning().get(),
		remove: true,
	},
	'budget-templates': {
		table: budgetTemplates,
		create: (db, body) => {
			const input = budgetTemplateInput.parse(body);
			const now = new Date().toISOString();
			return db
				.insert(budgetTemplates)
				.values({categoryId: input.categoryId, plannedCents: input.plannedCents, updatedAt: now})
				.onConflictDoUpdate({target: budgetTemplates.categoryId, set: {plannedCents: input.plannedCents, updatedAt: now}})
				.returning()
				.get();
		},
		update: (db, id, body) =>
			db
				.update(budgetTemplates)
				.set({...budgetTemplateInput.partial().parse(body), updatedAt: new Date().toISOString()})
				.where(eq(budgetTemplates.id, id))
				.returning()
				.get(),
		remove: true,
	},
	transactions: {
		table: transactions,
		create: (db, body) => {
			const input = transactionCreate.parse(body);
			return db
				.insert(transactions)
				.values({
					accountId: input.accountId,
					date: input.date,
					amountCents: input.amountCents,
					label: input.label,
					categoryId: input.categoryId ?? null,
					type: input.type,
					source: 'saisie',
					sourceRank: SOURCE_RANK.saisie,
					sourceId: sourceIdOf('saisie', input.accountId, input.date, input.amountCents, input.label, Date.now()),
				})
				.returning()
				.get();
		},
		update: (db, id, body) => db.update(transactions).set(transactionUpdate.parse(body)).where(eq(transactions.id, id)).returning().get(),
		remove: true,
	},
	'balance-snapshots': {table: balanceSnapshots},
	alerts: {
		table: dataAlerts,
		update: (db, id, body) =>
			db
				.update(dataAlerts)
				.set({...z.object({status: z.enum(ALERT_STATUSES)}).parse(body), updatedAt: new Date().toISOString()})
				.where(eq(dataAlerts.id, id))
				.returning()
				.get(),
	},
	reports: {table: monthlyReports},
	'sync-runs': {table: syncRuns},
};
