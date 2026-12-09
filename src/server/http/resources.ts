import 'server-only';
import {
	ALERT_STATUSES,
	ASSET_CLASS_CODES,
	AVERAGE_WINDOWS,
	CATEGORY_GROUPS,
	DOCUMENT_TYPES,
	ENVELOPES,
	GOAL_LINKABLE_TRANSACTION_TYPES,
	isProtectedCategoryName,
	PATRIMONY_INCOME_CATEGORY,
	PATRIMONY_INCOME_TYPES,
	SOURCE_RANK,
	TRANSACTION_TYPES,
	type TransactionType,
} from '@core/interfaces/finance';
import {isMonthKey} from '@core/metrics/months';
import {
	accounts,
	assetClasses,
	balanceSnapshots,
	budgetPlans,
	budgetTemplates,
	categories,
	dataAlerts,
	documents,
	goals,
	institutions,
	loans,
	monthlyReports,
	plannedExpenses,
	transactions,
} from '@server/db/schema';
import {BadRequestError} from '@server/http/responses';
import {assetClassIdOf, autoCategoryIdForType, emptyReport, ensureCategory, ensureInstitution, ensureReferenceData, sourceIdOf, upsertBalance} from '@server/importers/writer';
import {deleteDocument} from '@server/documents/store';
import {deleteMonthlyReport} from '@server/reports/storage';
import {categoryIdForGoal, createGoal, deleteGoal, updateGoal} from '@server/services/goals-write';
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
	/** Solde ou valeur estimée initiale (en centimes), enregistrée à `initialDate` (aujourd'hui par défaut) */
	initialValueCents: z.number().int().min(0).optional(),
	initialDate: z.string().date().optional(),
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
		enabled: z.boolean(),
	})
	.partial();

/** Modification d'un crédit depuis la page Crédits : nom, mensualité (centimes) et taux annuel (décimal). */
const loanUpdate = z
	.object({
		name: z.string().trim().min(1).max(120),
		monthlyPaymentCents: z.number().int().min(0).nullable(),
		annualRate: z.number().min(0).max(0.5).nullable(),
	})
	.partial();

/** Reclassement manuel d'un document : type, compte, établissement, note (le fichier lui-même est immuable). */
const documentUpdate = z
	.object({
		type: z.enum(DOCUMENT_TYPES),
		accountId: z.number().int().positive().nullable(),
		institution: z.string().trim().max(120).nullable(),
		note: z.string().trim().max(2000).nullable(),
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
	goalId: z.number().int().positive().nullable().optional(),
	type: z.enum(TRANSACTION_TYPES).default('depense'),
});

const transactionUpdate = z
	.object({
		type: z.enum(TRANSACTION_TYPES),
		categoryId: z.number().int().nullable(),
		goalId: z.number().int().positive().nullable(),
		assetAccountId: z.number().int().positive().nullable(),
		quarantined: z.boolean(),
	})
	.partial();

const plannedExpenseInput = z.object({
	name: z.string().trim().min(1).max(120),
	month: z.string().refine(isMonthKey, 'Mois attendu au format AAAA-MM'),
	amountCents: z.number().int().positive().max(100_000_000),
	categoryId: z.number().int().positive().nullable().optional(),
	note: z.string().trim().max(500).nullable().optional(),
});

/** Ressources Refine exposées en CRUD (`/api/<nom>`), avec les écritures autorisées pour chacune. */
export const CRUD_RESOURCES: Readonly<Record<string, CrudResource>> = {
	goals: {table: goals, create: createGoal, update: updateGoal, remove: deleteGoal},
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
			return db.transaction((tx) => {
				const created = tx
					.insert(accounts)
					.values({
						key: `${slug || 'compte'}-${Date.now().toString(36)}`,
						name: input.name,
						institutionId: ensureInstitution(tx, input.institutionName),
						assetClassId: assetClassIdOf(tx, input.assetClass),
						envelope: input.envelope,
						annualRate: input.annualRate ?? null,
						currency: input.currency.toUpperCase(),
						manual: input.manual,
					})
					.returning()
					.get();
				if (input.initialValueCents !== undefined) {
					const date = input.initialDate ?? new Date().toISOString().slice(0, 10);
					upsertBalance(tx, emptyReport(), {
						accountId: created.id,
						date,
						valueCents: input.initialValueCents,
						source: {label: 'saisie', kind: 'saisie'},
					});
				}
				return created;
			});
		},
		update: (db, id, body) => db.update(accounts).set(accountUpdate.parse(body)).where(eq(accounts.id, id)).returning().get(),
	},
	'asset-classes': {
		table: assetClasses,
		update: (db, id, body) => db.update(assetClasses).set(assetClassUpdate.parse(body)).where(eq(assetClasses.id, id)).returning().get(),
	},
	institutions: {table: institutions},
	loans: {
		table: loans,
		update: (db, id, body) => db.update(loans).set(loanUpdate.parse(body)).where(eq(loans.id, id)).returning().get(),
	},
	categories: {
		table: categories,
		create: (db, body) => db.insert(categories).values(categoryInput.parse(body)).returning().get(),
		update: (db, id, body) => {
			const input = categoryInput.partial().parse(body);
			const existing = db.select().from(categories).where(eq(categories.id, id)).get();
			if (
				existing &&
				isProtectedCategoryName(existing.name) &&
				((input.name !== undefined && input.name !== existing.name) ||
					(input.group !== undefined && input.group !== existing.group))
			) {
				throw new BadRequestError('Cette catégorie système ne peut pas être modifiée.');
			}
			return db.update(categories).set(input).where(eq(categories.id, id)).returning().get();
		},
		remove: (db, id) => {
			const existing = db.select().from(categories).where(eq(categories.id, id)).get();
			if (existing && isProtectedCategoryName(existing.name)) {
				throw new BadRequestError('Cette catégorie système ne peut pas être supprimée.');
			}
			db.delete(categories).where(eq(categories.id, id)).run();
		},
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
	// Dépenses ponctuelles prévues (voyage, cadeaux, travaux) : prévisionnel, provisions et rapport mensuel
	'planned-expenses': {
		table: plannedExpenses,
		create: (db, body) => db.insert(plannedExpenses).values(plannedExpenseInput.parse(body)).returning().get(),
		update: (db, id, body) => db.update(plannedExpenses).set(plannedExpenseInput.partial().parse(body)).where(eq(plannedExpenses.id, id)).returning().get(),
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
			if (input.goalId != null && !GOAL_LINKABLE_TRANSACTION_TYPES.includes(input.type)) {
				throw new Error('Seules les dépenses peuvent être liées à un objectif');
			}
			const goalCategoryId = categoryIdForGoal(db, input.goalId);
			const resolvedType = input.goalId != null ? 'projet' : input.type;
			const patrimonyCategoryId = PATRIMONY_INCOME_TYPES.includes(resolvedType)
				? ensureCategory(db, PATRIMONY_INCOME_CATEGORY)
				: null;
			if (patrimonyCategoryId !== null && input.categoryId !== undefined && input.categoryId !== null && input.categoryId !== patrimonyCategoryId) {
				throw new BadRequestError('La catégorie d’un intérêt ou d’un dividende est obligatoirement « Revenus du patrimoine ».');
			}
			return db
				.insert(transactions)
				.values({
					accountId: input.accountId,
					date: input.date,
					amountCents: input.amountCents,
					label: input.label,
					categoryId: patrimonyCategoryId ?? goalCategoryId ?? autoCategoryIdForType(db, resolvedType, input.categoryId ?? null) ?? null,
					goalId: input.goalId ?? null,
					type: resolvedType,
					categoryOrigin: 'utilisateur',
					source: 'saisie',
					sourceRank: SOURCE_RANK.saisie,
					sourceId: sourceIdOf('saisie', input.accountId, input.date, input.amountCents, input.label, Date.now()),
				})
				.returning()
				.get();
		},
		update: (db, id, body) => {
			const input = transactionUpdate.parse(body);
			const existing = db
				.select({type: transactions.type, goalId: transactions.goalId})
				.from(transactions)
				.where(eq(transactions.id, id))
				.get();
			const effectiveType = (input.type ?? existing?.type) as TransactionType | undefined;
			if (input.goalId != null && effectiveType && !GOAL_LINKABLE_TRANSACTION_TYPES.includes(effectiveType)) {
				throw new Error('Seules les dépenses peuvent être liées à un objectif');
			}
			const clearGoal = input.type !== undefined && input.type !== 'projet' && input.goalId === undefined;
			const effectiveGoalId = clearGoal ? null : input.goalId !== undefined ? input.goalId : (existing?.goalId ?? null);
			const lockedCategoryId = categoryIdForGoal(db, effectiveGoalId);
			if (lockedCategoryId !== null && input.categoryId !== undefined && input.categoryId !== lockedCategoryId) {
				throw new BadRequestError('La catégorie d’une transaction liée à un projet ayant sa propre catégorie ne peut pas être modifiée.');
			}
			const resolvedType =
				effectiveGoalId !== null
					? 'projet'
					: input.goalId === null && input.type === undefined && existing?.type === 'projet'
						? 'depense'
						: input.type;
			const finalType = (resolvedType ?? existing?.type) as TransactionType | undefined;
			const patrimonyCategoryId =
				finalType && PATRIMONY_INCOME_TYPES.includes(finalType)
					? ensureCategory(db, PATRIMONY_INCOME_CATEGORY)
					: null;
			if (patrimonyCategoryId !== null && input.categoryId !== undefined && input.categoryId !== patrimonyCategoryId) {
				throw new BadRequestError(
					'La catégorie d’une transaction de type intérêt ou dividende ne peut pas être modifiée : elle est obligatoirement « Revenus du patrimoine ».'
				);
			}
			const resolvedCategoryId =
				patrimonyCategoryId !== null
					? patrimonyCategoryId
					: lockedCategoryId !== null
						? lockedCategoryId
						: input.categoryId !== undefined
							? input.categoryId
							: resolvedType !== undefined
								? autoCategoryIdForType(db, resolvedType)
								: undefined;
			// Une catégorie, un type, un objectif ou un bien corrigé à la main n'est plus jamais recalculé automatiquement
			const manual =
				input.categoryId !== undefined ||
				input.type !== undefined ||
				input.goalId !== undefined ||
				input.assetAccountId !== undefined;
			return db
				.update(transactions)
				.set({
					...input,
					...(resolvedType !== undefined ? {type: resolvedType} : {}),
					...(resolvedCategoryId !== undefined ? {categoryId: resolvedCategoryId} : {}),
					...(clearGoal ? {goalId: null} : {}),
					...(manual ? {categoryOrigin: 'utilisateur'} : {}),
				})
				.where(eq(transactions.id, id))
				.returning()
				.get();
		},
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
	reports: {table: monthlyReports, remove: deleteMonthlyReport},
	documents: {
		table: documents,
		update: (db, id, body) =>
			db
				.update(documents)
				.set(documentUpdate.parse(body))
				.where(eq(documents.id, id))
				.returning()
				.get(),
		remove: deleteDocument,
	},
};
