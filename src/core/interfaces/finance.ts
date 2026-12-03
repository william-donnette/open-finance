/**
 * Vocabulaire métier partagé entre le serveur (base, imports, assistant) et les pages.
 * Listes `as const` plutôt qu'enums TypeScript (rule `shared-typescript`).
 */

export const ASSET_CLASS_CODES = [
	'comptes_courants',
	'livrets',
	'assurances_vie',
	'actions',
	'cryptomonnaies',
	'etfs',
	'crowdlending',
	'crowdfunding',
	'bien',
] as const;
export type AssetClassCode = (typeof ASSET_CLASS_CODES)[number];

/** Classes qui composent le « patrimoine disponible » de l'Excel. */
export const AVAILABLE_ASSET_CLASSES: ReadonlyArray<AssetClassCode> = ['comptes_courants', 'livrets'];

/** Classes exclues du patrimoine investi (résidence principale, voiture). */
export const NON_INVESTED_ASSET_CLASSES: ReadonlyArray<AssetClassCode> = ['bien'];

export const ENVELOPES = [
	'courant',
	'livret',
	'pea',
	'cto',
	'assurance_vie',
	'crypto',
	'crowdfunding',
	'crowdlending',
	'bien',
] as const;
export type Envelope = (typeof ENVELOPES)[number];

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
] as const;
export type TransactionType = (typeof TRANSACTION_TYPES)[number];

/** Types de transaction qui constituent un revenu du placement (rendement). */
export const YIELD_TRANSACTION_TYPES: ReadonlyArray<TransactionType> = ['interet', 'dividende', 'saveback'];

export const CATEGORY_GROUPS = ['besoins', 'envies', 'epargne', 'revenus', 'remboursements'] as const;
export type CategoryGroup = (typeof CATEGORY_GROUPS)[number];

/** Groupes répartis selon la référence 50/30/20. */
export const SPENDING_GROUPS = ['besoins', 'envies', 'epargne'] as const;
export type SpendingGroup = (typeof SPENDING_GROUPS)[number];

export const GOAL_TYPES = ['achat', 'immobilier', 'retraite', 'precaution', 'autre'] as const;
export type GoalType = (typeof GOAL_TYPES)[number];

export const GOAL_STATUSES = ['actif', 'atteint', 'abandonne'] as const;
export type GoalStatus = (typeof GOAL_STATUSES)[number];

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

/** Provenance d'une donnée, par ordre de fiabilité décroissante (rang 1 = meilleure source). */
export const SOURCE_KINDS = ['api', 'export', 'connecteur', 'excel', 'saisie', 'demo'] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];
export const SOURCE_RANK: Readonly<Record<SourceKind, number>> = {
	api: 1,
	export: 2,
	connecteur: 3,
	excel: 4,
	saisie: 5,
	demo: 6,
};

export const ALERT_SEVERITIES = ['info', 'warning', 'error'] as const;
export type AlertSeverity = (typeof ALERT_SEVERITIES)[number];

export const ALERT_STATUSES = ['ouverte', 'resolue', 'ignoree'] as const;
export type AlertStatus = (typeof ALERT_STATUSES)[number];

/** Pastille de santé globale des données. */
export const HEALTH_LEVELS = ['vert', 'orange', 'rouge'] as const;
export type HealthLevel = (typeof HEALTH_LEVELS)[number];

export const CHAT_MODES = ['conseiller', 'objectifs'] as const;
export type ChatMode = (typeof CHAT_MODES)[number];

/** Fournisseurs d'API de synchronisation bancaire automatique pris en charge. */
export const CONNECTOR_PROVIDERS = ['enable_banking'] as const;
export type ConnectorProvider = (typeof CONNECTOR_PROVIDERS)[number];

export const CONNECTION_STATUSES = ['active', 'expired', 'revoked', 'error'] as const;
export type ConnectionStatus = (typeof CONNECTION_STATUSES)[number];

/** Indique si une donnée (`source`) provient d'une synchronisation bancaire automatique (hors reprises ponctuelles Maybe/Excel). */
export const isSyncedSource = (source: string): boolean =>
	source !== 'api:maybe' && (source.startsWith('api:') || source.startsWith('connecteur:'));

/** Extrait le nom du connecteur de synchro depuis `source` (`api:enable_banking` → `enable_banking`), ou `null` hors synchro. */
export const providerFromSource = (source: string): string | null => {
	if (!isSyncedSource(source)) {
		return null;
	}
	if (source.startsWith('api:')) {
		return source.slice(4);
	}
	if (source.startsWith('connecteur:')) {
		return source.slice(11);
	}
	return null;
};
