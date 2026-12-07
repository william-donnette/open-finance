import type {AssetClassCode, DocumentType} from '@core/interfaces/finance';
import {addMonths, type MonthKey} from '@core/metrics/months';

/** Conseil concret : quel document déposer pour compléter ou fiabiliser les données. */
export interface DocumentAdvice {
	readonly kind:
		| 'releves_manquants'
		| 'aucun_releve'
		| 'avis_impot'
		| 'bilan_annuel'
		| 'fiche_paie'
		| 'pret'
		| 'releves_epargne_titres';
	readonly documentType: DocumentType;
	readonly priority: 'haute' | 'moyenne' | 'basse';
	readonly accountId: number | null;
	/** Compte ou crédit concerné */
	readonly subject: string | null;
	/** Mois manquants (relevés), du plus ancien au plus récent */
	readonly months: ReadonlyArray<MonthKey>;
	/** Année attendue du document (avis d'impôt, bilan annuel) */
	readonly year: number | null;
}

export interface DocumentAdviceInput {
	/** Comptes actifs avec leur couverture documentaire */
	readonly accounts: ReadonlyArray<{
		readonly id: number;
		readonly name: string;
		readonly assetClass: AssetClassCode;
		readonly manual: boolean;
		readonly estimated: boolean;
		readonly documentCount: number;
		readonly missingMonths: ReadonlyArray<MonthKey>;
	}>;
	/** Documents déposés (hors erreur) : type et date de référence `YYYY-MM-DD` (date du document, fin de période ou dépôt) */
	readonly documents: ReadonlyArray<{readonly type: DocumentType; readonly date: string}>;
	/** Crédits en cours et présence d'un document justificatif (encours ou échéancier issu d'un document) */
	readonly loans: ReadonlyArray<{
		readonly id: number;
		readonly name: string;
		readonly documented: boolean;
	}>;
	readonly netMonthlyIncomeKnown: boolean;
	/** Mois courant `YYYY-MM` */
	readonly today: MonthKey;
}

/** Classes suivies par relevés d'épargne ou de titres (hors comptes courants et biens estimés). */
const SAVINGS_CLASSES: ReadonlyArray<AssetClassCode> = [
	'livrets',
	'epargne_logement',
	'comptes_a_terme',
];
const INVESTMENT_CLASSES: ReadonlyArray<AssetClassCode> = [
	'assurances_vie',
	'epargne_retraite',
	'epargne_salariale',
	'actions',
	'etfs',
	'fonds',
	'obligations',
	'produits_structures',
	'private_equity',
	'scpi',
	'crowdlending',
	'crowdfunding',
	'cryptomonnaies',
];

/** Dernier mois (`YYYY-MM`) des documents d'un type, `null` s'il n'y en a aucun. */
const latestMonth = (
	documents: DocumentAdviceInput['documents'],
	type: DocumentType
): MonthKey | null =>
	documents
		.filter((doc) => doc.type === type)
		.map((doc) => doc.date.slice(0, 7))
		.sort((a, b) => a.localeCompare(b))
		.at(-1) ?? null;

/** Vrai si le dernier document du type date de moins de `months` mois (mois courant inclus). */
const isRecent = (
	documents: DocumentAdviceInput['documents'],
	type: DocumentType,
	today: MonthKey,
	months: number
): boolean => {
	const last = latestMonth(documents, type);
	return last !== null && last > addMonths(today, -months);
};

const PRIORITY_ORDER = {haute: 0, moyenne: 1, basse: 2} as const;

/**
 * Documents à déposer pour compléter les données, du plus utile au moins utile :
 * - relevés des mois manquants de chaque compte suivi (trous et dernier mois écoulé), ou premier relevé d'un compte sans document ;
 * - offre de prêt ou tableau d'amortissement pour chaque crédit sans justificatif ;
 * - fiche de paie de moins de 3 mois si le revenu n'est pas connu ;
 * - avis d'impôt de moins de 15 mois (l'avis de l'année N porte sur les revenus N-1) ;
 * - bilan annuel ou IFU de moins de 15 mois dès qu'il existe des placements ;
 * - relevés d'épargne ou de titres si seuls des comptes courants sont documentés.
 * Les comptes manuels et les biens estimés n'appellent aucun relevé.
 */
export const adviseDocuments = (input: DocumentAdviceInput): Array<DocumentAdvice> => {
	const advices: Array<DocumentAdvice> = [];
	const base = {accountId: null, subject: null, months: [], year: null} as const;
	const tracked = input.accounts.filter((account) => !account.manual && !account.estimated);
	const statementType = (assetClass: AssetClassCode): DocumentType =>
		INVESTMENT_CLASSES.includes(assetClass)
			? 'releve_titres'
			: SAVINGS_CLASSES.includes(assetClass)
				? 'releve_epargne'
				: 'releve_compte';

	for (const account of tracked) {
		if (account.documentCount === 0) {
			advices.push({
				...base,
				kind: 'aucun_releve',
				documentType: statementType(account.assetClass),
				priority: 'haute',
				accountId: account.id,
				subject: account.name,
			});
		} else if (account.missingMonths.length > 0) {
			const lastElapsed = addMonths(input.today, -1);
			advices.push({
				...base,
				kind: 'releves_manquants',
				documentType: statementType(account.assetClass),
				priority:
					account.missingMonths.includes(lastElapsed) || account.missingMonths.length > 2
						? 'haute'
						: 'moyenne',
				accountId: account.id,
				subject: account.name,
				months: account.missingMonths,
			});
		}
	}

	for (const loan of input.loans.filter((candidate) => !candidate.documented)) {
		advices.push({
			...base,
			kind: 'pret',
			documentType: 'pret',
			priority: 'moyenne',
			subject: loan.name,
		});
	}

	if (!input.netMonthlyIncomeKnown || !isRecent(input.documents, 'fiche_paie', input.today, 3)) {
		advices.push({
			...base,
			kind: 'fiche_paie',
			documentType: 'fiche_paie',
			priority: input.netMonthlyIncomeKnown ? 'basse' : 'moyenne',
		});
	}

	const year = Number(input.today.slice(0, 4));
	if (!isRecent(input.documents, 'avis_impot', input.today, 15)) {
		advices.push({
			...base,
			kind: 'avis_impot',
			documentType: 'avis_impot',
			priority: 'moyenne',
			year,
		});
	}

	const hasInvestments = input.accounts.some((account) =>
		INVESTMENT_CLASSES.includes(account.assetClass)
	);
	if (hasInvestments && !isRecent(input.documents, 'bilan_annuel', input.today, 15)) {
		advices.push({
			...base,
			kind: 'bilan_annuel',
			documentType: 'bilan_annuel',
			priority: 'basse',
			year: year - 1,
		});
	}

	const documented = input.accounts.filter((account) => account.documentCount > 0);
	const onlyCurrentAccounts =
		documented.length > 0 &&
		documented.every((account) => account.assetClass === 'comptes_courants');
	const hasSavingsStatements = input.documents.some(
		(doc) => doc.type === 'releve_epargne' || doc.type === 'releve_titres'
	);
	// Un compte d'épargne déjà connu mais sans relevé fait déjà l'objet d'un conseil dédié
	const savingsAlreadyAdvised = tracked.some(
		(account) => account.assetClass !== 'comptes_courants' && account.documentCount === 0
	);
	if (onlyCurrentAccounts && !hasSavingsStatements && !savingsAlreadyAdvised) {
		advices.push({
			...base,
			kind: 'releves_epargne_titres',
			documentType: 'releve_epargne',
			priority: 'basse',
		});
	}

	return advices.sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority]);
};
