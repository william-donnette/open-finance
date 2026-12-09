/**
 * Vocabulaire métier partagé entre le serveur (base, imports, assistant) et les pages.
 * Listes `as const` plutôt qu'enums TypeScript (rule `shared-typescript`).
 */

/**
 * Classes d'actifs : liquidités, épargne, placements financiers, actifs alternatifs et biens physiques.
 * Les codes historiques (`comptes_courants` … `bien`) sont conservés tels quels.
 */
export const ASSET_CLASS_CODES = [
	// Liquidités et épargne
	'comptes_courants',
	'livrets',
	'epargne_logement',
	'comptes_a_terme',
	// Placements financiers
	'assurances_vie',
	'epargne_retraite',
	'epargne_salariale',
	'actions',
	'etfs',
	'fonds',
	'obligations',
	'produits_structures',
	'private_equity',
	// Immobilier papier et financement participatif
	'scpi',
	'crowdlending',
	'crowdfunding',
	// Actifs numériques
	'cryptomonnaies',
	// Biens physiques (valeurs estimées)
	'metaux_precieux',
	'immobilier_residence',
	'immobilier_locatif',
	'vehicules',
	'objets_valeur',
	'bien',
] as const;
export type AssetClassCode = (typeof ASSET_CLASS_CODES)[number];

/** Classes qui composent le patrimoine disponible (mobilisable immédiatement). */
export const AVAILABLE_ASSET_CLASSES: ReadonlyArray<AssetClassCode> = ['comptes_courants', 'livrets'];

/** Classes exclues du patrimoine investi, base de l'indépendance financière (résidence principale, véhicules, objets). */
export const NON_INVESTED_ASSET_CLASSES: ReadonlyArray<AssetClassCode> = ['immobilier_residence', 'vehicules', 'objets_valeur', 'bien'];

/**
 * Biens dont la valeur est saisie à la main : une estimation du prix de vente possible, jamais une valeur
 * certaine tant que le bien n'est pas vendu. Aucun document ne la met à jour automatiquement.
 */
export const ESTIMATED_ASSET_CLASSES: ReadonlyArray<AssetClassCode> = ['metaux_precieux', 'immobilier_residence', 'immobilier_locatif', 'vehicules', 'objets_valeur', 'bien'];

export const isEstimatedAssetClass = (code: string): boolean => (ESTIMATED_ASSET_CLASSES as ReadonlyArray<string>).includes(code);

/** Enveloppes (cadre juridique et fiscal de détention). */
export const ENVELOPES = [
	'courant',
	'livret',
	'pel_cel',
	'compte_a_terme',
	'pea',
	'pea_pme',
	'cto',
	'assurance_vie',
	'contrat_capitalisation',
	'per',
	'epargne_salariale',
	'crypto',
	'wallet',
	'crowdfunding',
	'crowdlending',
	'scpi',
	'detention_directe',
	'bien',
] as const;
export type Envelope = (typeof ENVELOPES)[number];

/** Enveloppe proposée par défaut à la création d'un compte de chaque classe. */
export const DEFAULT_ENVELOPE: Readonly<Record<AssetClassCode, Envelope>> = {
	comptes_courants: 'courant',
	livrets: 'livret',
	epargne_logement: 'pel_cel',
	comptes_a_terme: 'compte_a_terme',
	assurances_vie: 'assurance_vie',
	epargne_retraite: 'per',
	epargne_salariale: 'epargne_salariale',
	actions: 'cto',
	etfs: 'pea',
	fonds: 'assurance_vie',
	obligations: 'cto',
	produits_structures: 'assurance_vie',
	private_equity: 'detention_directe',
	scpi: 'scpi',
	crowdlending: 'crowdlending',
	crowdfunding: 'crowdfunding',
	cryptomonnaies: 'crypto',
	metaux_precieux: 'detention_directe',
	immobilier_residence: 'bien',
	immobilier_locatif: 'bien',
	vehicules: 'bien',
	objets_valeur: 'bien',
	bien: 'bien',
};

export const TRANSACTION_TYPES = [
	'depense',
	'revenu',
	'virement_interne',
	'interet',
	'dividende',
	'saveback',
	'achat_titre',
	'vente_titre',
	'frais',
	'versement',
	'retrait',
	'projet',
] as const;
export type TransactionType = (typeof TRANSACTION_TYPES)[number];

/** Types de transaction pouvant être rattachés à un projet (`goalId`). */
export const GOAL_LINKABLE_TRANSACTION_TYPES: ReadonlyArray<TransactionType> = ['depense', 'frais', 'projet'];

/** Types d'opérations comptabilisées comme dépenses budgétaires (hors épargne et virements). */
export const EXPENSE_TRANSACTION_TYPES: ReadonlyArray<TransactionType> = ['depense', 'frais', 'projet'];

/** Types de transaction qui constituent un revenu du placement (rendement). */
export const YIELD_TRANSACTION_TYPES: ReadonlyArray<TransactionType> = ['interet', 'dividende', 'saveback'];

/** Types d'opérations liés automatiquement à la catégorie « Revenus du patrimoine ». */
export const PATRIMONY_INCOME_TYPES: ReadonlyArray<TransactionType> = ['interet', 'dividende'];

/** Catégorie associée automatiquement aux intérêts et dividendes. */
export const PATRIMONY_INCOME_CATEGORY = {name: 'Revenus du patrimoine', group: 'revenus'} as const;

export const CATEGORY_GROUPS = ['besoins', 'envies', 'epargne', 'revenus', 'remboursements'] as const;
export type CategoryGroup = (typeof CATEGORY_GROUPS)[number];

/** Catégories système nécessaires aux règles automatiques et calculs : non supprimables ni renommables. */
export const PROTECTED_CATEGORIES: ReadonlyArray<{readonly name: string; readonly group: CategoryGroup}> = [
	{name: 'Revenus du patrimoine', group: 'revenus'},
	{name: 'Autres revenus', group: 'revenus'},
	{name: 'Épargne', group: 'epargne'},
	{name: 'Salaire', group: 'revenus'},
	{name: 'Achats de titres', group: 'epargne'},
	{name: 'Ventes de titres', group: 'epargne'},
	{name: 'Alimentation', group: 'besoins'},
	{name: 'Assurances', group: 'besoins'},
	{name: 'Charges et factures', group: 'besoins'},
	{name: 'Internet', group: 'besoins'},
	{name: 'Logement', group: 'besoins'},
	{name: 'Retrait', group: 'besoins'},
	{name: 'Santé', group: 'besoins'},
	{name: 'Transports', group: 'besoins'},
	{name: 'Énergies', group: 'besoins'},
	{name: 'Animaux', group: 'besoins'},
	{name: 'Abonnements', group: 'envies'},
	{name: 'Cadeaux et dons', group: 'envies'},
	{name: 'Loisirs', group: 'envies'},
	{name: 'Restaurants/Bar', group: 'envies'},
	{name: 'Shopping', group: 'envies'},
	{name: 'Sport', group: 'envies'},
	{name: 'Voyages', group: 'envies'},
	{name: 'Véhicule', group: 'envies'},
	{name: 'Investissements', group: 'epargne'},
	{name: 'Pertes en capital', group: 'epargne'},
	{name: 'Crédits', group: 'remboursements'},
	{name: 'Aides', group: 'revenus'},
	{name: 'Remboursements', group: 'revenus'},
	{name: 'Vente de biens', group: 'revenus'},
];

/** Noms des catégories système verrouillées contre la suppression, le renommage et la fusion. */
export const PROTECTED_CATEGORY_NAMES: ReadonlyArray<string> = PROTECTED_CATEGORIES.map((category) => category.name);

/** Indique si une catégorie système est protégée contre la suppression et le renommage. */
export const isProtectedCategoryName = (name: string): boolean => PROTECTED_CATEGORY_NAMES.includes(name);

/** Types d'opérations sans choix de catégorie budgétaire (virements internes et ordres sur titres). */
export const TRANSACTION_TYPES_WITHOUT_CATEGORY: ReadonlyArray<TransactionType> = [
	'virement_interne',
	'achat_titre',
	'vente_titre',
];

/** Façon dont une opération est comptée dans le budget (page Transactions). */
export const BUDGET_ROLES = ['revenu', 'gain', 'depense', 'epargne', 'virement'] as const;
export type BudgetRole = (typeof BUDGET_ROLES)[number];

/** Segments de répartition globale des transactions (sans double comptage). */
export const TRANSACTION_BREAKDOWN_KEYS = ['depense', 'recurrente', 'projet', 'epargne', 'revenu', 'gain', 'virement'] as const;
export type TransactionBreakdownKey = (typeof TRANSACTION_BREAKDOWN_KEYS)[number];

/**
 * Natures des gains réellement reçus (argent versé sans l'avoir demandé) : intérêts, dividendes, saveback, cashback,
 * parrainage et autres primes. Les plus-values latentes n'en font pas partie.
 */
export const GAIN_KINDS = ['interets', 'dividendes', 'saveback', 'cashback', 'parrainage', 'primes'] as const;
export type GainKind = (typeof GAIN_KINDS)[number];

/** Groupes répartis selon la référence 50/30/20. */
export const SPENDING_GROUPS = ['besoins', 'envies', 'epargne'] as const;
export type SpendingGroup = (typeof SPENDING_GROUPS)[number];

export const GOAL_TYPES = ['achat', 'immobilier', 'retraite', 'precaution', 'autre'] as const;
export type GoalType = (typeof GOAL_TYPES)[number];

export const GOAL_STATUSES = ['passe', 'en_cours', 'futur'] as const;
export type GoalStatus = (typeof GOAL_STATUSES)[number];

/** Type d'épargne mensuelle utilisé pour financer un objectif : projets courants (hors dépenses d'objectifs) ou patrimoine net. */
export const GOAL_SAVINGS_SOURCES = ['projets', 'patrimoine'] as const;
export type GoalSavingsSource = (typeof GOAL_SAVINGS_SOURCES)[number];

export const RISK_TOLERANCES = ['prudent', 'equilibre', 'dynamique'] as const;
export type RiskTolerance = (typeof RISK_TOLERANCES)[number];

export const FI_DEFINITIONS = ['regle_4_pourcent', 'salaire_excel'] as const;
export type FiDefinition = (typeof FI_DEFINITIONS)[number];

/** Fenêtre de calcul d'une moyenne, reprise des formules `AVERAGEIF` de la feuille Patrimoine. */
export const AVERAGE_WINDOWS = [
	'tout',
	'depuis_investissement_serieux',
	'depuis_salaire_similaire',
	'douze_derniers_mois',
] as const;
export type AverageWindow = (typeof AVERAGE_WINDOWS)[number];

/** Provenance d'une donnée, par ordre de fiabilité décroissante (rang 0 = document officiel). */
export const SOURCE_KINDS = ['document', 'marche', 'export', 'saisie', 'demo'] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];
export const SOURCE_RANK: Readonly<Record<SourceKind, number>> = {
	/** Document officiel (relevé, avis, bilan) contrôlé par ses propres totaux : la source la plus fiable */
	document: 0,
	/** Valeur de marché : positions du dernier document officiel × cours du jour (jamais au-dessus d'un document) */
	marche: 1,
	export: 1,
	saisie: 2,
	demo: 3,
};

export const ALERT_SEVERITIES = ['info', 'warning', 'error'] as const;
export type AlertSeverity = (typeof ALERT_SEVERITIES)[number];

export const ALERT_STATUSES = ['ouverte', 'resolue', 'ignoree'] as const;
export type AlertStatus = (typeof ALERT_STATUSES)[number];

/** Pastille de santé globale des données. */
export const HEALTH_LEVELS = ['vert', 'orange', 'rouge'] as const;
export type HealthLevel = (typeof HEALTH_LEVELS)[number];

/** Propositions d'un client MCP, appliquées seulement après accord de l'utilisateur. */
export const PROPOSAL_KINDS = ['creer_objectif', 'modifier_objectif', 'profil'] as const;
export type ProposalKind = (typeof PROPOSAL_KINDS)[number];
export const PROPOSAL_STATUSES = ['en_attente', 'acceptee', 'refusee', 'remplacee'] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

/** Types de documents rangés dans « Mes documents ». */
export const DOCUMENT_TYPES = [
	'releve_compte',
	'releve_epargne',
	'releve_titres',
	'capture_ecran',
	'export_donnees',
	'avis_impot',
	'bilan_annuel',
	'pret',
	'fiche_paie',
	'autre',
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

/**
 * Cycle de vie d'un document : reçu → lu (`a_integrer`, en attente de « Continuer » ou « Vérifier ») → intégré ;
 * `a_verifier` si les contrôles du document échouent ou si la lecture est incertaine.
 */
export const DOCUMENT_STATUSES = ['recu', 'en_lecture', 'a_integrer', 'a_verifier', 'integre', 'archive', 'erreur'] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

/** Contrôle d'un document par ses propres totaux (solde initial + mouvements = solde final). */
export const DOCUMENT_CONTROL_STATUSES = ['verifie', 'ecart', 'non_controlable'] as const;
export type DocumentControlStatus = (typeof DOCUMENT_CONTROL_STATUSES)[number];

/** Nature d'une ligne de portefeuille (position) lue sur un relevé de titres ou de patrimoine. */
export const INSTRUMENT_KINDS = ['action', 'etf', 'fonds', 'obligation', 'crypto', 'non_cote', 'autre'] as const;
export type InstrumentKind = (typeof INSTRUMENT_KINDS)[number];

/** Devises d'affichage proposées dans les paramètres (les calculs restent en euros). */
export const DISPLAY_CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF', 'CAD', 'JPY'] as const;
export type DisplayCurrency = (typeof DISPLAY_CURRENCIES)[number];
