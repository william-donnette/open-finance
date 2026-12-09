import 'server-only';
import {categorizeGroups, isTooGenericPattern, recategorizeTransactions, uncategorizedGroups} from '@server/services/categorization';
import {normalizeLabel} from '@core/documents/categorize';
import {CATEGORY_GROUPS, DOCUMENT_STATUSES, DOCUMENT_TYPES, GOAL_LINKABLE_TRANSACTION_TYPES, PATRIMONY_INCOME_CATEGORY, PATRIMONY_INCOME_TYPES, TRANSACTION_TYPES, type TransactionType} from '@core/interfaces/finance';
import {isMonthKey} from '@core/metrics/months';
import {toCents} from '@core/metrics/money';
import {FINANCE_TOOLS, forLlm, type FinanceToolContext} from './finance-tools';
import type {Db} from '@server/db/client';
import {accounts, categories, documents, goals, plannedExpenses, transactions} from '@server/db/schema';
import {integrateDocument} from '@server/documents/integrate';
import {enqueueRead} from '@server/documents/queue';
import type {StoredExtraction} from '@server/documents/reader';
import {storeDocument} from '@server/documents/store';
import {autoCategoryIdForType, ensureCategory} from '@server/importers/writer';
import {linkTransactionsToAsset} from '@server/services/assets';
import {
	applyMonthBudgetLines,
	applyTemplateLines,
	getBudgetTemplateView,
	resetMonthBudgetToDefault,
	saveMonthAsDefaultBudget,
} from '@server/services/budget-templates';
import type {ApiKeyScope} from './keys';
import {and, desc, eq, gte, inArray, lte} from 'drizzle-orm';
import {DateTime} from 'luxon';
import {z} from 'zod';

export interface McpContext {
	readonly db: Db;
	readonly today: DateTime;
	/** Nom de la clé d'API, pour la provenance des propositions et le journal */
	readonly actor: string;
}

interface McpTool<S extends z.ZodType> {
	readonly name: string;
	readonly description: string;
	readonly scope: ApiKeyScope;
	readonly schema: S;
	readonly run: (args: z.output<S>, context: McpContext) => unknown | Promise<unknown>;
}

const tool = <S extends z.ZodType>(definition: McpTool<S>): McpTool<S> => definition;

/**
 * Outils financiers de l'application (chiffres calculés par `src/core/metrics/`). Les outils `propose_*` exigent
 * une clé d'écriture et ne font que soumettre une proposition, que l'utilisateur accepte ou refuse dans l'application.
 */
const financeTools = FINANCE_TOOLS.map((definition) =>
	tool({
		name: definition.name,
		description: definition.description,
		scope: definition.name.startsWith('propose_') ? 'ecriture' : 'lecture',
		schema: definition.schema as z.ZodType,
		run: (args, {db, today, actor}) =>
			(definition.run as (args: unknown, context: FinanceToolContext) => unknown)(args, {db, today, actor}),
	})
);

const MAX_LISTED = 500;

const documentTools = [
	tool({
		name: 'list_documents',
		description: 'Documents de « Mes documents » : type, état de lecture et d’intégration, contrôle par les totaux, établissement, période couverte.',
		scope: 'lecture',
		schema: z.object({type: z.enum(DOCUMENT_TYPES).optional(), status: z.enum(DOCUMENT_STATUSES).optional()}),
		run: (args, {db}) =>
			db
				.select({
					id: documents.id,
					fileName: documents.fileName,
					type: documents.type,
					status: documents.status,
					controlStatus: documents.controlStatus,
					institution: documents.institution,
					periodStart: documents.periodStart,
					periodEnd: documents.periodEnd,
					uploadedAt: documents.uploadedAt,
					error: documents.error,
				})
				.from(documents)
				.where(and(args.type ? eq(documents.type, args.type) : undefined, args.status ? eq(documents.status, args.status) : undefined))
				.orderBy(desc(documents.uploadedAt))
				.limit(MAX_LISTED)
				.all(),
	}),
	tool({
		name: 'get_document',
		description: 'Lecture détaillée d’un document : références du compte, soldes, contrôles et opérations lues.',
		scope: 'lecture',
		schema: z.object({id: z.number().int().positive()}),
		run: (args, {db}) => {
			const document = db.select().from(documents).where(eq(documents.id, args.id)).get();
			if (!document) {
				throw new Error(`Document ${args.id} introuvable`);
			}
			const stored = document.extraction as StoredExtraction | null;
			return {...document, extraction: stored ? {...stored, extraction: {...stored.extraction, transactions: stored.extraction.transactions.slice(0, MAX_LISTED)}} : null};
		},
	}),
	tool({
		name: 'list_transactions',
		description: 'Opérations enregistrées (les plus récentes d’abord), filtrables par compte et par période (dates AAAA-MM-JJ).',
		scope: 'lecture',
		schema: z.object({accountId: z.number().int().optional(), from: z.string().date().optional(), to: z.string().date().optional(), limit: z.number().int().min(1).max(MAX_LISTED).default(100)}),
		run: (args, {db}) =>
			db
				.select({
					id: transactions.id,
					date: transactions.date,
					amountCents: transactions.amountCents,
					label: transactions.label,
					type: transactions.type,
					category: categories.name,
					goalId: transactions.goalId,
					goal: goals.name,
					account: accounts.name,
					documentId: transactions.documentId,
				})
				.from(transactions)
				.leftJoin(categories, eq(categories.id, transactions.categoryId))
				.leftJoin(goals, eq(goals.id, transactions.goalId))
				.leftJoin(accounts, eq(accounts.id, transactions.accountId))
				.where(
					and(
						args.accountId ? eq(transactions.accountId, args.accountId) : undefined,
						args.from ? gte(transactions.date, args.from) : undefined,
						args.to ? lte(transactions.date, args.to) : undefined
					)
				)
				.orderBy(desc(transactions.date))
				.limit(args.limit)
				.all(),
	}),
	tool({
		name: 'upload_document',
		description:
			'Dépose un document (relevé PDF, capture PNG/JPEG, export CSV/XLSX, avis d’impôt…) dans « Mes documents ». Il est lu et contrôlé comme un dépôt manuel ; l’utilisateur garde la décision d’intégration des documents non vérifiés.',
		scope: 'ecriture',
		schema: z.object({
			fileName: z.string().min(1).max(255),
			contentBase64: z.string().min(1).max(36_000_000).describe('Contenu du fichier encodé en base64 (25 Mo maximum)'),
			type: z.enum(DOCUMENT_TYPES).optional(),
		}),
		run: (args, {db}) => {
			const bytes = Buffer.from(args.contentBase64, 'base64');
			const stored = storeDocument(db, {fileName: args.fileName, declaredMime: '', bytes, type: args.type});
			if (!stored.duplicate) {
				enqueueRead([stored.document.id]);
			}
			return {id: stored.document.id, type: stored.document.type, duplicate: stored.duplicate, status: stored.duplicate ? stored.document.status : 'recu'};
		},
	}),
	tool({
		name: 'integrate_document',
		description:
			'Intègre un document lu (« Continuer ») uniquement s’il est vérifié par ses propres totaux (état a_integrer). Un document à vérifier reste soumis à la relecture de l’utilisateur dans l’application.',
		scope: 'ecriture',
		schema: z.object({id: z.number().int().positive()}),
		run: (args, {db}) => {
			const document = db.select({status: documents.status}).from(documents).where(eq(documents.id, args.id)).get();
			if (document?.status !== 'a_integrer') {
				throw new Error('Seul un document lu et vérifié par ses totaux peut être intégré ici ; les autres se vérifient dans « Mes documents ».');
			}
			const report = integrateDocument(db, args.id);
			return {...report, virementsInternesApparies: recategorizeTransactions(db).paired};
		},
	}),
];

/**
 * Catégorisation assistée par un client MCP : seuls les libellés des marchands sans catégorie sortent (ni montant ni
 * compte). Chaque choix devient une règle « utilisateur » appliquée aux opérations révisables et aux relevés suivants ;
 * une correction manuelle n'est jamais écrasée.
 */
const categorizationTools = [
	tool({
		name: 'list_categories',
		description: 'Catégories disponibles (identifiant, nom, groupe : besoins, envies, revenus, epargne…).',
		scope: 'lecture',
		schema: z.object({}),
		run: (_, {db}) => db.select({id: categories.id, name: categories.name, group: categories.group}).from(categories).all(),
	}),
	tool({
		name: 'list_uncategorized_groups',
		description:
			'Marchands dont les dépenses n’ont pas de catégorie, regroupés par motif (libellé normalisé), les plus fréquents d’abord : motif, nombre d’opérations, exemples de libellés.',
		scope: 'lecture',
		schema: z.object({limit: z.number().int().min(1).max(MAX_LISTED).default(200)}),
		run: (args, {db}) =>
			uncategorizedGroups(db, MAX_LISTED)
				.filter((group) => !isTooGenericPattern(group.pattern))
				.slice(0, args.limit)
				.map((group) => ({pattern: group.pattern, count: group.count, examples: group.examples.slice(0, 2)})),
	}),
	tool({
		name: 'categorize_groups',
		description:
			'Catégorise des marchands : chaque motif (tel que renvoyé par list_uncategorized_groups) devient une règle vers la catégorie choisie (identifiant de list_categories). Ne proposer que les marchands dont la catégorie est sûre.',
		scope: 'ecriture',
		schema: z.object({items: z.array(z.object({pattern: z.string(), categoryId: z.number().int().positive()})).min(1).max(200)}),
		run: (args, {db}) => {
			const listed = new Set(uncategorizedGroups(db, Number.MAX_SAFE_INTEGER).map((group) => group.pattern));
			const refused = args.items.filter((item) => isTooGenericPattern(item.pattern) || !listed.has(normalizeLabel(item.pattern)));
			if (refused.length) {
				throw new Error(`Motifs refusés (trop génériques ou absents de list_uncategorized_groups) : ${refused.map((item) => item.pattern).join(', ')}`);
			}
			return categorizeGroups(db, args.items);
		},
	}),
	tool({
		name: 'create_category',
		description: 'Crée une catégorie budgétaire si elle n’existe pas déjà (`besoins`, `envies`, `remboursements`, `revenus`, `epargne`) et retourne son identifiant.',
		scope: 'ecriture',
		schema: z.object({
			name: z.string().trim().min(1).max(80),
			group: z.enum(CATEGORY_GROUPS),
		}),
		run: (args, {db}) => {
			const existing = db.select({id: categories.id, name: categories.name, group: categories.group}).from(categories).where(eq(categories.name, args.name)).get();
			if (existing) {
				return existing;
			}
			return db.insert(categories).values({name: args.name, group: args.group}).returning({id: categories.id, name: categories.name, group: categories.group}).get();
		},
	}),
	tool({
		name: 'link_goal_transactions',
		description:
			'Rattache ou détache des dépenses à un objectif (`goalId`, ou null pour détacher). Si le projet a une catégorie associée, celle-ci est appliquée automatiquement aux opérations liées. Seules les dépenses peuvent être liées.',
		scope: 'ecriture',
		schema: z.object({
			transactionIds: z.array(z.number().int().positive()).min(1).max(200),
			goalId: z.number().int().positive().nullable(),
		}),
		run: (args, {db}) => {
			const goal =
				args.goalId !== null
					? db.select({id: goals.id, categoryId: goals.categoryId}).from(goals).where(eq(goals.id, args.goalId)).get()
					: null;
			if (args.goalId !== null && !goal) {
				throw new Error(`Objectif ${args.goalId} introuvable`);
			}
			if (args.goalId !== null) {
				const rows = db
					.select({id: transactions.id, type: transactions.type})
					.from(transactions)
					.where(inArray(transactions.id, args.transactionIds))
					.all();
				const nonExpense = rows.filter((row) => !GOAL_LINKABLE_TRANSACTION_TYPES.includes(row.type as TransactionType));
				if (nonExpense.length > 0) {
					throw new Error(
						`Seules les dépenses peuvent être liées à un objectif (opérations refusées : ${nonExpense.map((r) => r.id).join(', ')})`
					);
				}
				const updated = db
					.update(transactions)
					.set({
						goalId: args.goalId,
						type: 'projet',
						...(goal && goal.categoryId !== null ? {categoryId: goal.categoryId} : {}),
						categoryOrigin: 'utilisateur',
					})
					.where(inArray(transactions.id, args.transactionIds))
					.returning({id: transactions.id})
					.all();
				return {updated: updated.length};
			}
			db.update(transactions)
				.set({type: 'depense'})
				.where(and(inArray(transactions.id, args.transactionIds), eq(transactions.type, 'projet')))
				.run();
			const updated = db
				.update(transactions)
				.set({
					goalId: null,
					categoryOrigin: 'utilisateur',
				})
				.where(inArray(transactions.id, args.transactionIds))
				.returning({id: transactions.id})
				.all();
			return {updated: updated.length};
		},
	}),
	tool({
		name: 'update_transactions',
		description:
			'Modifie le type (ex. virement_interne, depense, versement, retrait, achat_titre, vente_titre…), la catégorie ou la quarantaine d’une ou plusieurs opérations existantes par identifiant.',
		scope: 'ecriture',
		schema: z.object({
			transactionIds: z.array(z.number().int().positive()).min(1).max(200),
			type: z.enum(TRANSACTION_TYPES).optional(),
			categoryId: z.number().int().positive().nullable().optional(),
			quarantined: z.boolean().optional(),
		}),
		run: (args, {db}) => {
			if (args.type === undefined && args.categoryId === undefined && args.quarantined === undefined) {
				throw new Error('Précisez au moins un champ à modifier (`type`, `categoryId` ou `quarantined`).');
			}
			if (args.categoryId !== undefined && args.categoryId !== null) {
				if (!db.select({id: categories.id}).from(categories).where(eq(categories.id, args.categoryId)).get()) {
					throw new Error(`Catégorie ${args.categoryId} introuvable`);
				}
			}
			const targetRows = db
				.select({id: transactions.id, type: transactions.type, goalId: transactions.goalId})
				.from(transactions)
				.where(inArray(transactions.id, args.transactionIds))
				.all();
			const clearGoal = args.type !== undefined && args.type !== 'projet';
			if (!clearGoal && args.categoryId !== undefined) {
				const linkedGoalIds = targetRows
					.map((row) => row.goalId)
					.filter((goalId): goalId is number => goalId !== null);
				if (linkedGoalIds.length > 0) {
					const lockedGoals = db
						.select({id: goals.id, categoryId: goals.categoryId})
						.from(goals)
						.where(inArray(goals.id, linkedGoalIds))
						.all()
						.filter((goal) => goal.categoryId !== null && goal.categoryId !== args.categoryId);
					if (lockedGoals.length > 0) {
						throw new Error(
							'La catégorie d’une opération liée à un projet ayant sa propre catégorie ne peut pas être modifiée.'
						);
					}
				}
			}
			const hasPatrimonyIncome =
				args.type !== undefined
					? PATRIMONY_INCOME_TYPES.includes(args.type)
					: targetRows.some((row) => PATRIMONY_INCOME_TYPES.includes(row.type as TransactionType));
			const patrimonyCategoryId = hasPatrimonyIncome ? ensureCategory(db, PATRIMONY_INCOME_CATEGORY) : null;
			if (patrimonyCategoryId !== null && args.categoryId !== undefined && args.categoryId !== patrimonyCategoryId) {
				throw new Error(
					'La catégorie d’une opération de type intérêt ou dividende ne peut pas être modifiée : elle est obligatoirement « Revenus du patrimoine ».'
				);
			}
			const autoCategoryId =
				patrimonyCategoryId !== null && args.type !== undefined && PATRIMONY_INCOME_TYPES.includes(args.type)
					? patrimonyCategoryId
					: args.categoryId !== undefined
						? args.categoryId
						: args.type !== undefined
							? autoCategoryIdForType(db, args.type)
							: undefined;
			const updated = db
				.update(transactions)
				.set({
					...(args.type !== undefined ? {type: args.type} : {}),
					...(autoCategoryId !== undefined ? {categoryId: autoCategoryId} : {}),
					...(args.quarantined !== undefined ? {quarantined: args.quarantined} : {}),
					...(clearGoal ? {goalId: null} : {}),
					...(args.type !== undefined || args.categoryId !== undefined ? {categoryOrigin: 'utilisateur'} : {}),
				})
				.where(inArray(transactions.id, args.transactionIds))
				.returning({id: transactions.id})
				.all();
			return {updated: updated.length};
		},
	}),
	tool({
		name: 'link_asset_transactions',
		description:
			'Rattache ou détache une ou plusieurs sorties d’argent à un bien patrimonial existant (`assetAccountId` d’un compte d’enveloppe « bien », ou null pour détacher). Passe l’opération en virement interne hors dépenses.',
		scope: 'ecriture',
		schema: z.object({
			transactionIds: z.array(z.number().int().positive()).min(1).max(200),
			assetAccountId: z.number().int().positive().nullable(),
		}),
		run: (args, {db}) => linkTransactionsToAsset(db, args),
	}),
];

const monthKeySchema = z.string().refine(isMonthKey, 'Mois attendu au format AAAA-MM');

const plannedExpenseFields = {
	name: z.string().trim().min(1).max(120),
	month: monthKeySchema,
	amountEuros: z.number().positive().max(1_000_000),
	categoryId: z.number().int().positive().nullable(),
	note: z.string().trim().max(500).nullable(),
};

const budgetManagementTools = [
	tool({
		name: 'get_budget_template',
		description: 'Lit le budget type par défaut (montant prévu par catégorie pour tous les mois passés et futurs non personnalisés).',
		scope: 'lecture',
		schema: z.object({}),
		run: (_, {db}) => getBudgetTemplateView(db),
	}),
	tool({
		name: 'set_budget_template',
		description:
			'Modifie le budget type par défaut (applicable à tous les mois passés et futurs sans surcharge). Un montant à 0 retire la catégorie du budget par défaut.',
		scope: 'ecriture',
		schema: z.object({
			items: z
				.array(
					z.object({
						categoryId: z.number().int().positive(),
						plannedEuros: z.number().min(0).max(1_000_000),
					})
				)
				.min(1)
				.max(200),
		}),
		run: (args, {db}) =>
			applyTemplateLines(
				db,
				args.items.map((item) => ({categoryId: item.categoryId, plannedCents: toCents(item.plannedEuros)}))
			),
	}),
	tool({
		name: 'set_budget_month',
		description:
			'Gère le budget prévu d’un mois précis (passé ou futur, format AAAA-MM) : personnalise des montants par catégorie, réinitialise le mois vers le budget par défaut (`resetToDefault: true`) ou promeut ce mois comme budget par défaut (`saveAsDefault: true`).',
		scope: 'ecriture',
		schema: z.object({
			month: monthKeySchema,
			items: z
				.array(
					z.object({
						categoryId: z.number().int().positive(),
						plannedEuros: z.number().min(0).max(1_000_000),
					})
				)
				.max(200)
				.optional(),
			resetToDefault: z.boolean().optional(),
			saveAsDefault: z.boolean().optional(),
		}),
		run: (args, {db, today}) => {
			if (args.resetToDefault) {
				return resetMonthBudgetToDefault(db, args.month);
			}
			if (args.saveAsDefault) {
				return saveMonthAsDefaultBudget(db, args.month, today);
			}
			if (!args.items || args.items.length === 0) {
				throw new Error('Fournissez `items` (montants par catégorie), `resetToDefault: true` ou `saveAsDefault: true`.');
			}
			return applyMonthBudgetLines(
				db,
				args.month,
				args.items.map((item) => ({categoryId: item.categoryId, plannedCents: toCents(item.plannedEuros)}))
			);
		},
	}),
	tool({
		name: 'list_planned_expenses',
		description: 'Liste les dépenses ponctuelles prévues (voyages, cadeaux, travaux…) par mois (passés et futurs).',
		scope: 'lecture',
		schema: z.object({}),
		run: (_, {db}) =>
			db
				.select({
					id: plannedExpenses.id,
					name: plannedExpenses.name,
					month: plannedExpenses.month,
					amountCents: plannedExpenses.amountCents,
					categoryId: plannedExpenses.categoryId,
					note: plannedExpenses.note,
				})
				.from(plannedExpenses)
				.all(),
	}),
	tool({
		name: 'add_planned_expense',
		description:
			'Ajoute une dépense ponctuelle prévue sur un mois donné (passé ou futur, AAAA-MM) afin de la garder en mémoire et d’en calculer la provision mensuelle (voyages, cadeaux, travaux, achats, impôts…).',
		scope: 'ecriture',
		schema: z.object({
			name: plannedExpenseFields.name,
			month: plannedExpenseFields.month,
			amountEuros: plannedExpenseFields.amountEuros,
			categoryId: plannedExpenseFields.categoryId.optional(),
			note: plannedExpenseFields.note.optional(),
		}),
		run: (args, {db}) =>
			db
				.insert(plannedExpenses)
				.values({
					name: args.name,
					month: args.month,
					amountCents: toCents(args.amountEuros),
					categoryId: args.categoryId ?? null,
					note: args.note ?? null,
				})
				.returning()
				.get(),
	}),
	tool({
		name: 'update_planned_expense',
		description: 'Met à jour une dépense ponctuelle prévue existante (nom, mois AAAA-MM, montant, catégorie ou note).',
		scope: 'ecriture',
		schema: z
			.object({
				id: z.number().int().positive(),
				name: plannedExpenseFields.name.optional(),
				month: plannedExpenseFields.month.optional(),
				amountEuros: plannedExpenseFields.amountEuros.optional(),
				categoryId: plannedExpenseFields.categoryId.optional(),
				note: plannedExpenseFields.note.optional(),
			})
			.refine(
				(value) => [value.name, value.month, value.amountEuros, value.categoryId, value.note].some((field) => field !== undefined),
				'Au moins un champ à modifier est requis'
			),
		run: (args, {db}) => {
			const updated = db
				.update(plannedExpenses)
				.set({
					...(args.name !== undefined ? {name: args.name} : {}),
					...(args.month !== undefined ? {month: args.month} : {}),
					...(args.amountEuros !== undefined ? {amountCents: toCents(args.amountEuros)} : {}),
					...(args.categoryId !== undefined ? {categoryId: args.categoryId} : {}),
					...(args.note !== undefined ? {note: args.note} : {}),
				})
				.where(eq(plannedExpenses.id, args.id))
				.returning()
				.get();
			if (!updated) {
				throw new Error(`Dépense prévue ${args.id} introuvable`);
			}
			return updated;
		},
	}),
	tool({
		name: 'delete_planned_expense',
		description: 'Supprime une dépense ponctuelle prévue par son identifiant.',
		scope: 'ecriture',
		schema: z.object({id: z.number().int().positive()}),
		run: (args, {db}) => {
			const deleted = db.delete(plannedExpenses).where(eq(plannedExpenses.id, args.id)).returning({id: plannedExpenses.id}).all();
			if (deleted.length === 0) {
				throw new Error(`Dépense prévue ${args.id} introuvable`);
			}
			return {deleted: deleted.length};
		},
	}),
];

export const MCP_TOOLS: ReadonlyArray<McpTool<z.ZodType>> = [
	...financeTools,
	...documentTools,
	...categorizationTools,
	...budgetManagementTools,
] as ReadonlyArray<McpTool<z.ZodType>>;

/** Outils visibles pour une portée : une clé de lecture ne voit pas les outils d’écriture. */
export const toolsForScope = (scope: ApiKeyScope): ReadonlyArray<McpTool<z.ZodType>> =>
	MCP_TOOLS.filter((definition) => scope === 'ecriture' || definition.scope === 'lecture');

/** Exécute un outil MCP après contrôle de portée et validation des arguments ; montants rendus en euros. */
export const runMcpTool = async (name: string, rawArgs: unknown, scope: ApiKeyScope, context: McpContext): Promise<{ok: boolean; result: unknown}> => {
	const definition = toolsForScope(scope).find((candidate) => candidate.name === name);
	if (!definition) {
		return {ok: false, result: {erreur: `Outil inconnu ou non autorisé pour cette clé : ${name}`}};
	}
	const parsed = definition.schema.safeParse(rawArgs ?? {});
	if (!parsed.success) {
		return {ok: false, result: {erreur: 'Arguments invalides', details: z.prettifyError(parsed.error)}};
	}
	try {
		return {ok: true, result: forLlm(await definition.run(parsed.data, context))};
	} catch (error) {
		return {ok: false, result: {erreur: error instanceof Error ? error.message : String(error)}};
	}
};
