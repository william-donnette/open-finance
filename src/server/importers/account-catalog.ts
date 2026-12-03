import type {AssetClassCode, AverageWindow, CategoryGroup, Envelope} from '@core/interfaces/finance';

/**
 * Référentiels génériques de l'application (communs à tout utilisateur) :
 * classes d'actifs par défaut et table de correspondance des catégories de budget.
 * Les comptes et crédits personnels ne vivent plus ici (voir `src/server/migrations/personal-catalog.ts`).
 */

/** Paramètres génériques par classe d'actifs, ajustables ensuite dans les Paramètres. */
export interface AssetClassDefaults {
	readonly code: AssetClassCode;
	readonly label: string;
	readonly defaultEnvelope: Envelope;
	readonly excelSheet?: string;
	readonly gainColumn?: string;
	readonly recordedTotalColumn?: string;
	readonly taxRate: number;
	readonly risk: number;
	readonly expectedNetReturn: number;
	readonly valueAverageWindow: AverageWindow;
	readonly gainAverageWindow: AverageWindow;
}

const RECORDED = 'Total Enregistré';

export const ASSET_CLASS_DEFAULTS: ReadonlyArray<AssetClassDefaults> = [
	{code: 'comptes_courants', label: 'Comptes courants', defaultEnvelope: 'courant', excelSheet: 'Comptes Courants', gainColumn: 'Intérêts + CashBack', recordedTotalColumn: RECORDED, taxRate: 0.3, risk: 0, expectedNetReturn: 0.01, valueAverageWindow: 'depuis_salaire_similaire', gainAverageWindow: 'douze_derniers_mois'},
	{code: 'livrets', label: 'Livrets', defaultEnvelope: 'livret', excelSheet: 'Livrets', gainColumn: 'Intérêts', recordedTotalColumn: RECORDED, taxRate: 0, risk: 1, expectedNetReturn: 0.03, valueAverageWindow: 'depuis_investissement_serieux', gainAverageWindow: 'tout'},
	{code: 'assurances_vie', label: 'Assurances vie', defaultEnvelope: 'assurance_vie', excelSheet: 'Assurances Vie', gainColumn: 'Intérêts', recordedTotalColumn: RECORDED, taxRate: 0.24, risk: 1, expectedNetReturn: 0.01, valueAverageWindow: 'depuis_investissement_serieux', gainAverageWindow: 'tout'},
	{code: 'actions', label: 'Actions', defaultEnvelope: 'cto', excelSheet: 'Actions', gainColumn: 'Intérêts + Dividendes', recordedTotalColumn: RECORDED, taxRate: 0.27, risk: 4, expectedNetReturn: 0.09, valueAverageWindow: 'depuis_investissement_serieux', gainAverageWindow: 'depuis_investissement_serieux'},
	{code: 'cryptomonnaies', label: 'Cryptomonnaies', defaultEnvelope: 'crypto', excelSheet: 'Cryptomonnaies', gainColumn: 'Intérêts', recordedTotalColumn: RECORDED, taxRate: 0.3, risk: 5, expectedNetReturn: 0.14, valueAverageWindow: 'depuis_investissement_serieux', gainAverageWindow: 'depuis_investissement_serieux'},
	{code: 'etfs', label: 'ETF', defaultEnvelope: 'pea', excelSheet: 'ETFs', gainColumn: 'Intérêts + Dividendes', recordedTotalColumn: RECORDED, taxRate: 0.27, risk: 3, expectedNetReturn: 0.05, valueAverageWindow: 'depuis_investissement_serieux', gainAverageWindow: 'depuis_investissement_serieux'},
	{code: 'crowdlending', label: 'Crowdlending', defaultEnvelope: 'crowdlending', excelSheet: 'Crowdlending', gainColumn: 'Intérêts', recordedTotalColumn: RECORDED, taxRate: 0.3, risk: 5, expectedNetReturn: 0.075, valueAverageWindow: 'depuis_investissement_serieux', gainAverageWindow: 'depuis_investissement_serieux'},
	{code: 'crowdfunding', label: 'Crowdfunding', defaultEnvelope: 'crowdfunding', excelSheet: 'Crowdfunding', gainColumn: 'Intérêts', recordedTotalColumn: RECORDED, taxRate: 0.3, risk: 4, expectedNetReturn: 0.084, valueAverageWindow: 'depuis_investissement_serieux', gainAverageWindow: 'depuis_investissement_serieux'},
	{code: 'bien', label: 'Biens (voiture, logement)', defaultEnvelope: 'bien', taxRate: 0, risk: 0, expectedNetReturn: 0, valueAverageWindow: 'tout', gainAverageWindow: 'tout'},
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
];

/**
 * Correspondance des libellés anglais (Budget annuel, catégories Maybe / Open Banking) vers les catégories françaises.
 * Une catégorie absente garde son nom d'origine dans le groupe de repli.
 */
export const CATEGORY_MAPPING: Readonly<Record<string, CategoryMapping>> = {
	// Revenus
	'Employment Income': {name: 'Salaire', group: 'revenus'},
	Income: {name: 'Salaire', group: 'revenus'},
	Investments: {name: 'Revenus du patrimoine', group: 'revenus'},
	'Business Ownership': {name: 'Revenus d’activité', group: 'revenus'},
	'Real Estate': {name: 'Revenus immobiliers', group: 'revenus'},
	'Side Hustles': {name: 'Revenus d’activité', group: 'revenus'},
	'Government Assistance': {name: 'Aides', group: 'revenus'},
	'Insurance Benefits': {name: 'Remboursements', group: 'revenus'},
	Refunds: {name: 'Remboursements', group: 'revenus'},
	Gains: {name: 'Autres revenus', group: 'revenus'},
	Debts: {name: 'Autres revenus', group: 'revenus'},
	// Factures et dépenses : besoins
	Electricity: {name: 'Électricité', group: 'besoins'},
	Gas: {name: 'Gaz', group: 'besoins'},
	Water: {name: 'Eau', group: 'besoins'},
	Utilities: {name: 'Charges courantes', group: 'besoins'},
	'Home insurance': {name: 'Assurance habitation', group: 'besoins'},
	'Auto insurance': {name: 'Assurance auto', group: 'besoins'},
	'Auto Insurance': {name: 'Assurance auto', group: 'besoins'},
	'Health insurance': {name: 'Mutuelle', group: 'besoins'},
	Insurance: {name: 'Assurances', group: 'besoins'},
	Mobile: {name: 'Téléphone', group: 'besoins'},
	Internet: {name: 'Internet', group: 'besoins'},
	'Housing Costs': {name: 'Logement', group: 'besoins'},
	Housing: {name: 'Logement', group: 'besoins'},
	Groceries: {name: 'Courses', group: 'besoins'},
	'Food & Drink': {name: 'Alimentation', group: 'besoins'},
	Transportation: {name: 'Transports', group: 'besoins'},
	Healthcare: {name: 'Santé', group: 'besoins'},
	'Unexpected Costs': {name: 'Imprévus', group: 'besoins'},
	Communication: {name: 'Téléphone', group: 'besoins'},
	Support: {name: 'Aide à la famille', group: 'besoins'},
	// Envies
	'Gym memberships': {name: 'Sport', group: 'envies'},
	Sport: {name: 'Sport', group: 'envies'},
	'Streaming services': {name: 'Abonnements', group: 'envies'},
	Subscriptions: {name: 'Abonnements', group: 'envies'},
	Clothing: {name: 'Vêtements', group: 'envies'},
	Entertainment: {name: 'Loisirs', group: 'envies'},
	'Personal Allowances': {name: 'Dépenses personnelles', group: 'envies'},
	'Personal Care': {name: 'Soins personnels', group: 'envies'},
	'Dining Out/Takeout': {name: 'Restaurants', group: 'envies'},
	Electronics: {name: 'High-tech', group: 'envies'},
	'Gifts and Celebrations': {name: 'Cadeaux', group: 'envies'},
	'Gifts & Donations': {name: 'Cadeaux', group: 'envies'},
	// Crédits
	'Auto Loan': {name: 'Crédit auto', group: 'remboursements'},
	'Personal Loans': {name: 'Crédit personnel', group: 'remboursements'},
	'Student Loans': {name: 'Prêt étudiant', group: 'remboursements'},
	'Mortgage Loan': {name: 'Crédit immobilier', group: 'remboursements'},
	Loan: {name: 'Crédits', group: 'remboursements'},
	// Épargne
	'Emergency Fund': {name: 'Épargne de précaution', group: 'epargne'},
	'Short-term Savings': {name: 'Épargne court terme', group: 'epargne'},
	'Long-term Savings': {name: 'Épargne long terme', group: 'epargne'},
	'Retirement Savings': {name: 'Épargne retraite', group: 'epargne'},
	'Vacation Fund': {name: 'Épargne vacances', group: 'epargne'},
	'Home Purchase Fund': {name: 'Épargne achat immobilier', group: 'epargne'},
	'Vehicle Purchase Fund': {name: 'Épargne véhicule', group: 'epargne'},
	'Investment Portfolio': {name: 'Investissements', group: 'epargne'},
	Savings: {name: 'Épargne', group: 'epargne'},
};

export const FALLBACK_EXPENSE_CATEGORY: CategoryMapping = {name: 'Autres dépenses', group: 'besoins'};
export const FALLBACK_INCOME_CATEGORY: CategoryMapping = {name: 'Autres revenus', group: 'revenus'};

/** Traduit un libellé source ; un libellé inconnu garde son nom d'origine dans le groupe de repli. */
export const mapCategory = (label: string, fallback: CategoryMapping): CategoryMapping =>
	CATEGORY_MAPPING[label.trim()] ?? {name: label.trim() || fallback.name, group: fallback.group};
