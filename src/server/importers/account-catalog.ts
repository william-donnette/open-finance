import {PROTECTED_CATEGORIES, type AssetClassCode, type AverageWindow, type CategoryGroup, type Envelope} from '@core/interfaces/finance';

/**
 * Référentiels génériques de l'application (communs à tout utilisateur) :
 * classes d'actifs par défaut et catégories génériques initiales.
 */

/** Paramètres génériques par classe d'actifs, ajustables ensuite dans les Paramètres. */
export interface AssetClassDefaults {
	readonly code: AssetClassCode;
	readonly label: string;
	readonly defaultEnvelope: Envelope;
	readonly taxRate: number;
	readonly risk: number;
	readonly expectedNetReturn: number;
	readonly valueAverageWindow: AverageWindow;
	readonly gainAverageWindow: AverageWindow;
}

export const ASSET_CLASS_DEFAULTS: ReadonlyArray<AssetClassDefaults> = [
	{code: 'comptes_courants', label: 'Comptes courants', defaultEnvelope: 'courant', taxRate: 0.3, risk: 0, expectedNetReturn: 0.01, valueAverageWindow: 'depuis_salaire_similaire', gainAverageWindow: 'douze_derniers_mois'},
	{code: 'livrets', label: 'Livrets', defaultEnvelope: 'livret', taxRate: 0, risk: 1, expectedNetReturn: 0.03, valueAverageWindow: 'depuis_investissement_serieux', gainAverageWindow: 'tout'},
	{code: 'assurances_vie', label: 'Assurances vie', defaultEnvelope: 'assurance_vie', taxRate: 0.24, risk: 1, expectedNetReturn: 0.01, valueAverageWindow: 'depuis_investissement_serieux', gainAverageWindow: 'tout'},
	{code: 'actions', label: 'Actions & ETF', defaultEnvelope: 'cto', taxRate: 0.27, risk: 4, expectedNetReturn: 0.09, valueAverageWindow: 'depuis_investissement_serieux', gainAverageWindow: 'depuis_investissement_serieux'},
	{code: 'cryptomonnaies', label: 'Cryptomonnaies', defaultEnvelope: 'crypto', taxRate: 0.3, risk: 5, expectedNetReturn: 0.14, valueAverageWindow: 'depuis_investissement_serieux', gainAverageWindow: 'depuis_investissement_serieux'},
	{code: 'etfs', label: 'ETF', defaultEnvelope: 'pea', taxRate: 0.27, risk: 3, expectedNetReturn: 0.05, valueAverageWindow: 'depuis_investissement_serieux', gainAverageWindow: 'depuis_investissement_serieux'},
	{code: 'crowdlending', label: 'Crowdlending', defaultEnvelope: 'crowdlending', taxRate: 0.3, risk: 5, expectedNetReturn: 0.075, valueAverageWindow: 'depuis_investissement_serieux', gainAverageWindow: 'depuis_investissement_serieux'},
	{code: 'crowdfunding', label: 'Crowdfunding', defaultEnvelope: 'crowdfunding', taxRate: 0.3, risk: 4, expectedNetReturn: 0.084, valueAverageWindow: 'depuis_investissement_serieux', gainAverageWindow: 'depuis_investissement_serieux'},
	{code: 'epargne_logement', label: 'Épargne logement (PEL, CEL)', defaultEnvelope: 'pel_cel', taxRate: 0.3, risk: 1, expectedNetReturn: 0.015, valueAverageWindow: 'depuis_investissement_serieux', gainAverageWindow: 'depuis_investissement_serieux'},
	{code: 'comptes_a_terme', label: 'Comptes à terme', defaultEnvelope: 'compte_a_terme', taxRate: 0.3, risk: 1, expectedNetReturn: 0.025, valueAverageWindow: 'depuis_investissement_serieux', gainAverageWindow: 'depuis_investissement_serieux'},
	{code: 'epargne_retraite', label: 'Épargne retraite (PER)', defaultEnvelope: 'per', taxRate: 0.3, risk: 3, expectedNetReturn: 0.05, valueAverageWindow: 'depuis_investissement_serieux', gainAverageWindow: 'depuis_investissement_serieux'},
	{code: 'epargne_salariale', label: 'Épargne salariale (PEE, PERCOL)', defaultEnvelope: 'epargne_salariale', taxRate: 0.172, risk: 3, expectedNetReturn: 0.05, valueAverageWindow: 'depuis_investissement_serieux', gainAverageWindow: 'depuis_investissement_serieux'},
	{code: 'fonds', label: 'Fonds (OPCVM, SICAV, FCP)', defaultEnvelope: 'assurance_vie', taxRate: 0.27, risk: 3, expectedNetReturn: 0.05, valueAverageWindow: 'depuis_investissement_serieux', gainAverageWindow: 'depuis_investissement_serieux'},
	{code: 'obligations', label: 'Obligations', defaultEnvelope: 'cto', taxRate: 0.3, risk: 2, expectedNetReturn: 0.03, valueAverageWindow: 'depuis_investissement_serieux', gainAverageWindow: 'depuis_investissement_serieux'},
	{code: 'produits_structures', label: 'Produits structurés', defaultEnvelope: 'assurance_vie', taxRate: 0.27, risk: 3, expectedNetReturn: 0.04, valueAverageWindow: 'depuis_investissement_serieux', gainAverageWindow: 'depuis_investissement_serieux'},
	{code: 'private_equity', label: 'Capital-investissement (non coté)', defaultEnvelope: 'detention_directe', taxRate: 0.3, risk: 5, expectedNetReturn: 0.08, valueAverageWindow: 'depuis_investissement_serieux', gainAverageWindow: 'depuis_investissement_serieux'},
	{code: 'scpi', label: 'SCPI et immobilier papier', defaultEnvelope: 'scpi', taxRate: 0.47, risk: 3, expectedNetReturn: 0.035, valueAverageWindow: 'depuis_investissement_serieux', gainAverageWindow: 'depuis_investissement_serieux'},
	{code: 'metaux_precieux', label: 'Métaux précieux (or, argent)', defaultEnvelope: 'detention_directe', taxRate: 0.115, risk: 4, expectedNetReturn: 0.03, valueAverageWindow: 'tout', gainAverageWindow: 'tout'},
	{code: 'immobilier_residence', label: 'Résidence principale', defaultEnvelope: 'bien', taxRate: 0, risk: 2, expectedNetReturn: 0, valueAverageWindow: 'tout', gainAverageWindow: 'tout'},
	{code: 'immobilier_locatif', label: 'Immobilier locatif et secondaire', defaultEnvelope: 'bien', taxRate: 0.36, risk: 3, expectedNetReturn: 0.03, valueAverageWindow: 'tout', gainAverageWindow: 'tout'},
	{code: 'vehicules', label: 'Véhicules', defaultEnvelope: 'bien', taxRate: 0, risk: 0, expectedNetReturn: 0, valueAverageWindow: 'tout', gainAverageWindow: 'tout'},
	{code: 'objets_valeur', label: 'Objets de valeur (art, montres, bijoux, collections)', defaultEnvelope: 'bien', taxRate: 0.065, risk: 4, expectedNetReturn: 0, valueAverageWindow: 'tout', gainAverageWindow: 'tout'},
	{code: 'bien', label: 'Autres biens', defaultEnvelope: 'bien', taxRate: 0, risk: 0, expectedNetReturn: 0, valueAverageWindow: 'tout', gainAverageWindow: 'tout'},
];

/** Catégorie de l'application et son groupe 50/30/20. */
export interface CategoryMapping {
	readonly name: string;
	readonly group: CategoryGroup;
}

/** Catégories génériques créées par défaut au démarrage (idempotentes, jamais écrasées). */
export const DEFAULT_CATEGORIES: ReadonlyArray<CategoryMapping> = [
	{name: 'Téléphonie', group: 'besoins'},
	{name: 'Crédit Conso', group: 'remboursements'},
	{name: 'Crédit Immo', group: 'remboursements'},
	...PROTECTED_CATEGORIES,
];
