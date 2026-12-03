import {sql} from 'drizzle-orm';
import {index, integer, real, sqliteTable, text, uniqueIndex} from 'drizzle-orm/sqlite-core';

/**
 * Schéma SQLite. Montants en centimes (`*_cents`), dates en ISO (`YYYY-MM-DD`), mois en `YYYY-MM`.
 * Aucun total n'est stocké : ils sont recalculés par `src/core/metrics`.
 * Toute donnée importée porte `source` (ex. `excel:Banque.xlsx`, `api:maybe`, `saisie`), `source_rank`
 * (1 = meilleure source) et `source_id` (clé d'idempotence).
 */

const timestamps = {
	createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
};

const provenance = {
	source: text('source').notNull(),
	sourceRank: integer('source_rank').notNull(),
	sourceId: text('source_id').notNull(),
	importedAt: text('imported_at').notNull().default(sql`(datetime('now'))`),
};

export const institutions = sqliteTable('institutions', {
	id: integer('id').primaryKey({autoIncrement: true}),
	name: text('name').notNull().unique(),
});

export const assetClasses = sqliteTable('asset_classes', {
	id: integer('id').primaryKey({autoIncrement: true}),
	code: text('code').notNull().unique(),
	label: text('label').notNull(),
	taxRate: real('tax_rate').notNull().default(0),
	risk: integer('risk').notNull().default(0),
	expectedNetReturn: real('expected_net_return').notNull().default(0),
	valueAverageWindow: text('value_average_window').notNull().default('depuis_investissement_serieux'),
	gainAverageWindow: text('gain_average_window').notNull().default('depuis_investissement_serieux'),
});

export const accounts = sqliteTable('accounts', {
	id: integer('id').primaryKey({autoIncrement: true}),
	/** Clé stable du compte (`courant-principal`, `pea-etf`…) */
	key: text('key').notNull().unique(),
	name: text('name').notNull(),
	institutionId: integer('institution_id').notNull().references(() => institutions.id),
	assetClassId: integer('asset_class_id').notNull().references(() => assetClasses.id),
	envelope: text('envelope').notNull(),
	annualRate: real('annual_rate'),
	currency: text('currency').notNull().default('EUR'),
	active: integer('active', {mode: 'boolean'}).notNull().default(true),
	/** Compte valorisé à la main (assurance-vie, crowdfunding, véhicule, logement…) */
	manual: integer('manual', {mode: 'boolean'}).notNull().default(false),
	maybeId: text('maybe_id').unique(),
	...timestamps,
});

export const loans = sqliteTable('loans', {
	id: integer('id').primaryKey({autoIncrement: true}),
	key: text('key').notNull().unique(),
	name: text('name').notNull(),
	monthlyPaymentCents: integer('monthly_payment_cents'),
	maybeId: text('maybe_id').unique(),
	...timestamps,
});

export const loanSnapshots = sqliteTable(
	'loan_snapshots',
	{
		id: integer('id').primaryKey({autoIncrement: true}),
		loanId: integer('loan_id').notNull().references(() => loans.id),
		date: text('date').notNull(),
		outstandingCents: integer('outstanding_cents').notNull(),
		/** Mois futurs de l'Excel Crédits : projection, exclue du patrimoine du jour */
		projection: integer('projection', {mode: 'boolean'}).notNull().default(false),
		...provenance,
	},
	(table) => [uniqueIndex('loan_snapshots_loan_date').on(table.loanId, table.date), uniqueIndex('loan_snapshots_source_id').on(table.sourceId)]
);

export const balanceSnapshots = sqliteTable(
	'balance_snapshots',
	{
		id: integer('id').primaryKey({autoIncrement: true}),
		accountId: integer('account_id').notNull().references(() => accounts.id),
		date: text('date').notNull(),
		valueCents: integer('value_cents').notNull(),
		...provenance,
	},
	(table) => [
		uniqueIndex('balance_snapshots_account_date').on(table.accountId, table.date),
		uniqueIndex('balance_snapshots_source_id').on(table.sourceId),
	]
);

export const performanceSnapshots = sqliteTable(
	'performance_snapshots',
	{
		id: integer('id').primaryKey({autoIncrement: true}),
		assetClassId: integer('asset_class_id').notNull().references(() => assetClasses.id),
		accountId: integer('account_id').references(() => accounts.id),
		month: text('month').notNull(),
		/** Gain du mois hors versements (intérêts, dividendes, cashback, variation de cours), peut être négatif */
		gainCents: integer('gain_cents').notNull(),
		...provenance,
	},
	(table) => [uniqueIndex('performance_snapshots_source_id').on(table.sourceId), index('performance_snapshots_month').on(table.month)]
);

/** Valeurs de contrôle lues dans les Excel (« Total Enregistré », totaux annuels) : jamais utilisées comme donnée. */
export const controlValues = sqliteTable(
	'control_values',
	{
		id: integer('id').primaryKey({autoIncrement: true}),
		kind: text('kind').notNull(),
		key: text('key').notNull(),
		month: text('month').notNull(),
		valueCents: integer('value_cents').notNull(),
		source: text('source').notNull(),
	},
	(table) => [uniqueIndex('control_values_kind_key_month').on(table.kind, table.key, table.month)]
);

export const categories = sqliteTable('categories', {
	id: integer('id').primaryKey({autoIncrement: true}),
	name: text('name').notNull().unique(),
	group: text('group').notNull(),
});

export const transactions = sqliteTable(
	'transactions',
	{
		id: integer('id').primaryKey({autoIncrement: true}),
		accountId: integer('account_id').notNull().references(() => accounts.id),
		date: text('date').notNull(),
		/** Signé : négatif = sortie */
		amountCents: integer('amount_cents').notNull(),
		label: text('label').notNull(),
		categoryId: integer('category_id').references(() => categories.id),
		type: text('type').notNull(),
		externalId: text('external_id'),
		/** Doublon probable, à valider sur la page Santé des données */
		quarantined: integer('quarantined', {mode: 'boolean'}).notNull().default(false),
		...provenance,
	},
	(table) => [uniqueIndex('transactions_source_id').on(table.sourceId), index('transactions_date').on(table.date)]
);

export const budgetPlans = sqliteTable(
	'budget_plans',
	{
		id: integer('id').primaryKey({autoIncrement: true}),
		month: text('month').notNull(),
		categoryId: integer('category_id').notNull().references(() => categories.id),
		plannedCents: integer('planned_cents').notNull(),
		source: text('source').notNull().default('saisie'),
	},
	(table) => [uniqueIndex('budget_plans_month_category').on(table.month, table.categoryId)]
);

/** Réalisé par catégorie quand il n'y a pas de transactions détaillées (Budget annuel 2026). */
export const budgetActuals = sqliteTable(
	'budget_actuals',
	{
		id: integer('id').primaryKey({autoIncrement: true}),
		month: text('month').notNull(),
		categoryId: integer('category_id').notNull().references(() => categories.id),
		actualCents: integer('actual_cents').notNull(),
		source: text('source').notNull(),
	},
	(table) => [uniqueIndex('budget_actuals_month_category').on(table.month, table.categoryId)]
);

/** Agrégat mensuel de la feuille Budget de Banque.xlsx (depuis 2022). */
export const monthlySummaries = sqliteTable('monthly_summaries', {
	id: integer('id').primaryKey({autoIncrement: true}),
	month: text('month').notNull().unique(),
	salaryCents: integer('salary_cents').notNull(),
	outflowsCents: integer('outflows_cents').notNull(),
	inflowsCents: integer('inflows_cents').notNull(),
	savedCents: integer('saved_cents').notNull(),
	repaidCents: integer('repaid_cents').notNull(),
	source: text('source').notNull(),
});

export const goals = sqliteTable('goals', {
	id: integer('id').primaryKey({autoIncrement: true}),
	name: text('name').notNull(),
	type: text('type').notNull(),
	description: text('description'),
	/** `null` pour une retraite sans montant : la cible devient le nombre FI */
	targetCents: integer('target_cents'),
	targetDate: text('target_date').notNull(),
	allocatedCents: integer('allocated_cents').notNull().default(0),
	/** Comptes dont le solde est affecté à l'objectif (JSON : liste d'ids) */
	accountIds: text('account_ids', {mode: 'json'}).$type<Array<number>>().notNull().default(sql`'[]'`),
	priority: integer('priority').notNull().default(3),
	assumedReturn: real('assumed_return').notNull().default(0),
	status: text('status').notNull().default('actif'),
	...timestamps,
	updatedAt: text('updated_at').notNull().default(sql`(datetime('now'))`),
});

/** Profil : une seule ligne (id = 1). */
export const profile = sqliteTable('profile', {
	id: integer('id').primaryKey(),
	birthYear: integer('birth_year'),
	situation: text('situation'),
	netMonthlyIncomeCents: integer('net_monthly_income_cents'),
	riskTolerance: text('risk_tolerance').notNull().default('equilibre'),
	retirementAge: integer('retirement_age'),
	fiWithdrawalRate: real('fi_withdrawal_rate').notNull().default(0.04),
	fiDefinition: text('fi_definition').notNull().default('regle_4_pourcent'),
	fiAssumedReturn: real('fi_assumed_return').notNull().default(0.05),
	seriousInvestmentStart: text('serious_investment_start').notNull().default('2025-01-01'),
	similarSalaryStart: text('similar_salary_start').notNull().default('2025-01-01'),
	yearStart: text('year_start').notNull().default('2026-01-01'),
	/** Taux de référence (livret A) pour chiffrer un manque à gagner */
	referenceRate: real('reference_rate').notNull().default(0.017),
	emergencyTargetMonths: integer('emergency_target_months').notNull().default(3),
	shortTermMonths: integer('short_term_months').notNull().default(24),
	mediumTermMonths: integer('medium_term_months').notNull().default(60),
	splitNeeds: real('split_needs').notNull().default(0.5),
	splitWants: real('split_wants').notNull().default(0.3),
	splitSavings: real('split_savings').notNull().default(0.2),
	interviewDone: integer('interview_done', {mode: 'boolean'}).notNull().default(false),
	updatedAt: text('updated_at').notNull().default(sql`(datetime('now'))`),
});

export const chatMessages = sqliteTable(
	'chat_messages',
	{
		id: integer('id').primaryKey({autoIncrement: true}),
		mode: text('mode').notNull(),
		role: text('role').notNull(),
		content: text('content').notNull(),
		toolCalls: text('tool_calls', {mode: 'json'}).$type<Array<{name: string; arguments: Record<string, unknown>}>>(),
		toolName: text('tool_name'),
		...timestamps,
	},
	(table) => [index('chat_messages_mode').on(table.mode)]
);

export const dataAlerts = sqliteTable('data_alerts', {
	id: integer('id').primaryKey({autoIncrement: true}),
	/** Identifiant stable du constat (contrôle + compte + mois) : un contrôle relancé ne duplique pas l'alerte */
	key: text('key').notNull().unique(),
	check: text('check').notNull(),
	severity: text('severity').notNull(),
	message: text('message').notNull(),
	accountId: integer('account_id').references(() => accounts.id),
	month: text('month'),
	status: text('status').notNull().default('ouverte'),
	...timestamps,
	updatedAt: text('updated_at').notNull().default(sql`(datetime('now'))`),
});

export const syncRuns = sqliteTable('sync_runs', {
	id: integer('id').primaryKey({autoIncrement: true}),
	connector: text('connector').notNull(),
	startedAt: text('started_at').notNull(),
	finishedAt: text('finished_at'),
	status: text('status').notNull(),
	summary: text('summary', {mode: 'json'}).$type<Record<string, number>>(),
	error: text('error'),
});

export const monthlyReports = sqliteTable('monthly_reports', {
	id: integer('id').primaryKey({autoIncrement: true}),
	month: text('month').notNull().unique(),
	html: text('html').notNull(),
	/** Conseils rédigés par l'assistant à partir des recommandations calculées ; `null` si Ollama indisponible */
	advice: text('advice'),
	...timestamps,
});

/** Budget type par défaut : s'applique automatiquement à tous les mois futurs sans surcharge dans `budget_plans`. */
export const budgetTemplates = sqliteTable('budget_templates', {
	id: integer('id').primaryKey({autoIncrement: true}),
	categoryId: integer('category_id').notNull().unique().references(() => categories.id),
	plannedCents: integer('planned_cents').notNull(),
	updatedAt: text('updated_at').notNull().default(sql`(datetime('now'))`),
});

/** Connexions bancaires API (Enable Banking DSP2, etc.) avec session et validité du consentement. */
export const bankConnections = sqliteTable('bank_connections', {
	id: integer('id').primaryKey({autoIncrement: true}),
	provider: text('provider').notNull(),
	sessionId: text('session_id').notNull().unique(),
	institutionName: text('institution_name').notNull(),
	country: text('country'),
	status: text('status').notNull().default('active'),
	validUntil: text('valid_until'),
	lastSyncedAt: text('last_synced_at'),
	lastError: text('last_error'),
	...timestamps,
	updatedAt: text('updated_at').notNull().default(sql`(datetime('now'))`),
});

/** Lien entre un compte externe exposé par une API (Enable Banking, Maybe…) et un compte local de l'application. */
export const accountLinks = sqliteTable(
	'account_links',
	{
		id: integer('id').primaryKey({autoIncrement: true}),
		provider: text('provider').notNull(),
		connectionId: integer('connection_id').references(() => bankConnections.id, {onDelete: 'cascade'}),
		externalId: text('external_id').notNull(),
		externalName: text('external_name').notNull(),
		iban: text('iban'),
		currency: text('currency').notNull().default('EUR'),
		accountType: text('account_type'),
		accountId: integer('account_id').references(() => accounts.id, {onDelete: 'set null'}),
		syncEnabled: integer('sync_enabled', {mode: 'boolean'}).notNull().default(true),
		lastSyncedAt: text('last_synced_at'),
		...timestamps,
	},
	(table) => [uniqueIndex('account_links_provider_external').on(table.provider, table.externalId)]
);
