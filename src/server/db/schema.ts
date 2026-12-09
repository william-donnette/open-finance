import {sql} from 'drizzle-orm';
import {index, integer, real, sqliteTable, text, uniqueIndex} from 'drizzle-orm/sqlite-core';

/**
 * Schéma SQLite. Montants en centimes (`*_cents`), dates en ISO (`YYYY-MM-DD`), mois en `YYYY-MM`.
 * Aucun total n'est stocké : ils sont recalculés par `src/core/metrics`.
 * Toute donnée porte `source` (ex. `document:releve_compte`, `saisie`), `source_rank`
 * (0 = document officiel, meilleure source) et `source_id` (clé d'idempotence).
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
	/** Classe active : les classes décochées sont masquées du patrimoine (si vides) et exclues des conseils. */
	enabled: integer('enabled', {mode: 'boolean'}).notNull().default(true),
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
	/** IBAN lu sur un relevé : reconnaissance automatique du compte dans les documents suivants */
	iban: text('iban').unique(),
	/** Numéro de compte (ou de contrat) lu sur un document, sans espaces */
	accountNumber: text('account_number'),
	...timestamps,
});

/**
 * Documents officiels déposés (relevés, captures, exports, avis d'impôt, bilans) : seule source des données.
 * Le fichier est rangé dans `data/documents/<type>/<année>/<sha256>.<ext>` ; l'empreinte évite les doublons.
 */
export const documents = sqliteTable(
	'documents',
	{
		id: integer('id').primaryKey({autoIncrement: true}),
		sha256: text('sha256').notNull().unique(),
		fileName: text('file_name').notNull(),
		mimeType: text('mime_type').notNull(),
		sizeBytes: integer('size_bytes').notNull(),
		/** Chemin relatif à `data/documents/` */
		storedPath: text('stored_path').notNull(),
		type: text('type').notNull().default('autre'),
		status: text('status').notNull().default('recu'),
		controlStatus: text('control_status'),
		institution: text('institution'),
		accountId: integer('account_id').references(() => accounts.id),
		/** Période couverte (ISO), connue après lecture */
		periodStart: text('period_start'),
		periodEnd: text('period_end'),
		/** Date du document (émission), connue après lecture */
		documentDate: text('document_date'),
		/** Résultat brut de la lecture (lignes, soldes, contrôles), conservé pour l'aperçu et l'audit */
		extraction: text('extraction', {mode: 'json'}).$type<Record<string, unknown>>(),
		/** Lecteur utilisé (`lecteur` : lecteur unique par mise en page ; `llm:<modèle>` : assistant local) */
		reader: text('reader'),
		error: text('error'),
		note: text('note'),
		uploadedAt: text('uploaded_at').notNull().default(sql`(datetime('now'))`),
		integratedAt: text('integrated_at'),
	},
	(table) => [index('documents_type').on(table.type), index('documents_period').on(table.periodStart)]
);

export const loans = sqliteTable('loans', {
	id: integer('id').primaryKey({autoIncrement: true}),
	key: text('key').notNull().unique(),
	name: text('name').notNull(),
	/** Mensualité (assurance comprise), saisie ou lue sur les relevés */
	monthlyPaymentCents: integer('monthly_payment_cents'),
	/** Taux annuel saisi (TAEG, décimal) ; à défaut, estimé depuis l'échéancier et la mensualité */
	annualRate: real('annual_rate'),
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
		/** Document d'où provient l'encours (source `document`) */
		documentId: integer('document_id').references(() => documents.id),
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
		/** Document d'où provient le solde (source `document`) */
		documentId: integer('document_id').references(() => documents.id),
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
		/** Objectif financé ou consommé par cette opération (ex. voyage, cadeaux, achat) */
		goalId: integer('goal_id').references(() => goals.id),
		/** Bien patrimonial existant rattaché à cette opération (ex. achat ou versement sur véhicule / immobilier) */
		assetAccountId: integer('asset_account_id').references(() => accounts.id, {onDelete: 'set null'}),
		type: text('type').notNull(),
		externalId: text('external_id'),
		/** Doublon probable, à valider sur la page Santé des données */
		quarantined: integer('quarantined', {mode: 'boolean'}).notNull().default(false),
		/** Document d'où provient la ligne (source `document`) */
		documentId: integer('document_id').references(() => documents.id),
		/**
		 * Qui a fixé la catégorie et le type : `auto` (règles, recalculables) ou `utilisateur` (correction manuelle,
		 * jamais modifiée par une recatégorisation automatique)
		 */
		categoryOrigin: text('category_origin').notNull().default('auto'),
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
	/** Catégorie budgétaire appliquée automatiquement (et verrouillée) à toute opération rattachée à ce projet */
	categoryId: integer('category_id').references(() => categories.id, {onDelete: 'set null'}),
	description: text('description'),
	/** `null` pour une retraite sans montant : la cible devient le nombre FI */
	targetCents: integer('target_cents'),
	targetDate: text('target_date').notNull(),
	allocatedCents: integer('allocated_cents').notNull().default(0),
	/** Comptes dont le solde est affecté à l'objectif (JSON : liste d'ids) */
	accountIds: text('account_ids', {mode: 'json'}).$type<Array<number>>().notNull().default(sql`'[]'`),
	priority: integer('priority').notNull().default(3),
	assumedReturn: real('assumed_return').notNull().default(0),
	/** Type d'épargne mensuelle utilisé : `projets` (capacité hors dépenses d'objectifs) ou `patrimoine` (croissance nette) */
	savingsSource: text('savings_source').notNull().default('projets'),
	status: text('status').notNull().default('actif'),
	...timestamps,
	updatedAt: text('updated_at').notNull().default(sql`(datetime('now'))`),
});

/** Profil : une seule ligne (id = 1). */
export const profile = sqliteTable('profile', {
	id: integer('id').primaryKey(),
	birthYear: integer('birth_year'),
	/** Prénom et nom du titulaire : reconnaissance des virements vers ses propres comptes */
	holderName: text('holder_name'),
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
	/** Modèle local de l'assistant (conversation, outils) ; `null` : valeur par défaut de l'environnement */
	assistantModel: text('assistant_model'),
	/** Modèle local capable de lire les images (captures, scans) ; `null` : pas de lecture d'image par l'assistant */
	visionModel: text('vision_model'),
	/** Date de la dernière évaluation du profil de risque et des paramètres par l'assistant dédié */
	riskAssessedAt: text('risk_assessed_at'),
	/** Devise d'affichage (les calculs restent en euros) */
	displayCurrency: text('display_currency').notNull().default('EUR'),
	/**
	 * Suivi des cours en ligne : désactivé par défaut. Une fois activé, seuls des identifiants publics
	 * (ISIN, symbole, code devise) sortent vers le fournisseur de cours, jamais un montant ni une quantité.
	 */
	marketDataEnabled: integer('market_data_enabled', {mode: 'boolean'}).notNull().default(false),
	/** Dernière actualisation réussie des cours et des taux de change */
	marketDataAt: text('market_data_at'),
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
		/** Fil de discussion dédié (objectif, profil de risque) ; `null` pour le conseiller général */
		conversationId: integer('conversation_id').references(() => conversations.id),
		...timestamps,
	},
	(table) => [index('chat_messages_mode').on(table.mode), index('chat_messages_conversation').on(table.conversationId)]
);

/**
 * Fils de discussion avec un assistant dédié : un par objectif (création puis modifications) et un pour le profil
 * de risque et les paramètres. L'historique complet reste consultable.
 */
export const conversations = sqliteTable('conversations', {
	id: integer('id').primaryKey({autoIncrement: true}),
	/** `objectif` ou `profil` */
	kind: text('kind').notNull(),
	title: text('title').notNull(),
	goalId: integer('goal_id').references(() => goals.id),
	/** `ouverte` ou `terminee` */
	status: text('status').notNull().default('ouverte'),
	...timestamps,
	updatedAt: text('updated_at').notNull().default(sql`(datetime('now'))`),
});

/**
 * Propositions d'un assistant (ou d'un client MCP) soumises à l'utilisateur : rien n'est écrit sans son accord.
 * `kind` : `creer_objectif`, `modifier_objectif`, `profil`.
 */
export const proposals = sqliteTable('proposals', {
	id: integer('id').primaryKey({autoIncrement: true}),
	conversationId: integer('conversation_id').references(() => conversations.id),
	kind: text('kind').notNull(),
	goalId: integer('goal_id').references(() => goals.id),
	payload: text('payload', {mode: 'json'}).$type<Record<string, unknown>>().notNull(),
	/** Explication de l'assistant, affichée avec la proposition */
	rationale: text('rationale'),
	/** `en_attente`, `acceptee`, `refusee` */
	status: text('status').notNull().default('en_attente'),
	/** `assistant` ou `mcp:<nom de la clé>` */
	origin: text('origin').notNull(),
	...timestamps,
	decidedAt: text('decided_at'),
});

/** Clés d'API du serveur MCP : seule l'empreinte SHA-256 est stockée, la clé n'est montrée qu'à sa création. */
export const apiKeys = sqliteTable('api_keys', {
	id: integer('id').primaryKey({autoIncrement: true}),
	name: text('name').notNull(),
	/** Début de la clé, pour la reconnaître dans la liste */
	prefix: text('prefix').notNull(),
	hash: text('hash').notNull().unique(),
	/** `lecture` ou `ecriture` */
	scope: text('scope').notNull(),
	lastUsedAt: text('last_used_at'),
	revokedAt: text('revoked_at'),
	...timestamps,
});

/** Journal des actions des assistants et des clients MCP : qui a lu ou écrit quoi, et quand. */
export const auditLog = sqliteTable(
	'audit_log',
	{
		id: integer('id').primaryKey({autoIncrement: true}),
		/** `assistant`, `mcp:<nom de la clé>`, `utilisateur` */
		actor: text('actor').notNull(),
		action: text('action').notNull(),
		detail: text('detail', {mode: 'json'}).$type<Record<string, unknown>>(),
		ok: integer('ok', {mode: 'boolean'}).notNull().default(true),
		...timestamps,
	},
	(table) => [index('audit_log_created').on(table.createdAt)]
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

export const monthlyReports = sqliteTable('monthly_reports', {
	id: integer('id').primaryKey({autoIncrement: true}),
	month: text('month').notNull().unique(),
	html: text('html').notNull(),
	/** Conseils rédigés par l'assistant à partir des recommandations calculées ; `null` si Ollama indisponible */
	advice: text('advice'),
	/** Bilan des dépenses du mois (`economies`, `dans_le_budget`, `depassement`), `null` sans budget */
	verdict: text('verdict'),
	/** Dépenses réalisées − prévues (besoins + envies) */
	spendingGapCents: integer('spending_gap_cents'),
	...timestamps,
});

/**
 * Règles de catégorisation apprises : un libellé d'opération contenant `pattern` reçoit cette catégorie et ce type.
 * Créées quand l'utilisateur corrige une catégorie (ou proposées par l'assistant puis acceptées).
 */
export const categoryRules = sqliteTable('category_rules', {
	id: integer('id').primaryKey({autoIncrement: true}),
	/** Motif en majuscules, comparé au libellé et aux détails normalisés */
	pattern: text('pattern').notNull().unique(),
	categoryId: integer('category_id').references(() => categories.id),
	type: text('type'),
	/** `utilisateur` ou `assistant` */
	origin: text('origin').notNull().default('utilisateur'),
	...timestamps,
});

/** Budget type par défaut : s'applique automatiquement à tous les mois futurs sans surcharge dans `budget_plans`. */
export const budgetTemplates = sqliteTable('budget_templates', {
	id: integer('id').primaryKey({autoIncrement: true}),
	categoryId: integer('category_id').notNull().unique().references(() => categories.id),
	plannedCents: integer('planned_cents').notNull(),
	updatedAt: text('updated_at').notNull().default(sql`(datetime('now'))`),
});

/**
 * Dépenses ponctuelles prévues (voyage, cadeaux de Noël, travaux) : elles entrent dans le prévisionnel du mois
 * concerné et appellent une provision mensuelle d'ici là.
 */
export const plannedExpenses = sqliteTable('planned_expenses', {
	id: integer('id').primaryKey({autoIncrement: true}),
	name: text('name').notNull(),
	/** Mois de la dépense (`YYYY-MM`) */
	month: text('month').notNull(),
	amountCents: integer('amount_cents').notNull(),
	categoryId: integer('category_id').references(() => categories.id),
	note: text('note'),
	...timestamps,
});

/** Titre ou actif coté (action, ETF, fonds, cryptomonnaie…) reconnu sur un document. */
export const instruments = sqliteTable('instruments', {
	id: integer('id').primaryKey({autoIncrement: true}),
	/** Clé stable : `isin:FR0000120073`, `crypto:BTC` ou `nom:<libellé normalisé>` */
	key: text('key').notNull().unique(),
	isin: text('isin'),
	symbol: text('symbol'),
	name: text('name').notNull(),
	kind: text('kind').notNull(),
	/** Symbole chez le fournisseur de cours (`MSFT`, `AI.PA`, `BTC-EUR`) ; `null` tant qu'il n'est pas résolu */
	quoteSymbol: text('quote_symbol'),
	/** `true` si le fournisseur ne connaît pas ce titre (non coté, fonds maison) */
	quoteUnavailable: integer('quote_unavailable', {mode: 'boolean'}).notNull().default(false),
	/** Devise de cotation */
	currency: text('currency'),
	lastPrice: real('last_price'),
	lastPriceAt: text('last_price_at'),
	...timestamps,
});

/** Cours de clôture (ou dernier cours du jour) d'un instrument, dans sa devise de cotation. */
export const instrumentPrices = sqliteTable(
	'instrument_prices',
	{
		id: integer('id').primaryKey({autoIncrement: true}),
		instrumentId: integer('instrument_id').notNull().references(() => instruments.id),
		date: text('date').notNull(),
		price: real('price').notNull(),
		currency: text('currency').notNull(),
	},
	(table) => [uniqueIndex('instrument_prices_instrument_date').on(table.instrumentId, table.date)]
);

/** Positions d'un compte à une date, telles qu'imprimées sur un document officiel. */
export const holdings = sqliteTable(
	'holdings',
	{
		id: integer('id').primaryKey({autoIncrement: true}),
		accountId: integer('account_id').notNull().references(() => accounts.id),
		/** Date de valorisation du document (fin de journée) */
		date: text('date').notNull(),
		instrumentId: integer('instrument_id').notNull().references(() => instruments.id),
		quantity: real('quantity').notNull(),
		/** Cours imprimé (unités monétaires, plusieurs décimales possibles) */
		unitPrice: real('unit_price'),
		valueCents: integer('value_cents').notNull(),
		/** Prix de revient unitaire imprimé */
		unitCost: real('unit_cost'),
		documentId: integer('document_id').references(() => documents.id),
		...provenance,
	},
	(table) => [
		uniqueIndex('holdings_account_date_instrument').on(table.accountId, table.date, table.instrumentId),
		index('holdings_document').on(table.documentId),
	]
);

/** Taux de change : unités de la devise pour 1 €, un par devise et par jour. */
export const fxRates = sqliteTable(
	'fx_rates',
	{
		id: integer('id').primaryKey({autoIncrement: true}),
		currency: text('currency').notNull(),
		date: text('date').notNull(),
		perEur: real('per_eur').notNull(),
		source: text('source').notNull(),
	},
	(table) => [uniqueIndex('fx_rates_currency_date').on(table.currency, table.date)]
);
