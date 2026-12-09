import {PATRIMONY_INCOME_CATEGORY, PATRIMONY_INCOME_TYPES, type CategoryGroup, type TransactionType} from '@core/interfaces/finance';

export interface CategoryTarget {
	readonly name: string;
	readonly group: CategoryGroup;
}

export interface Categorization {
	readonly type: TransactionType;
	/** `null` : à catégoriser (par l'utilisateur ou l'assistant) */
	readonly category: CategoryTarget | null;
	/** Origine de la décision, affichée à l'utilisateur */
	readonly origin: 'regle_apprise' | 'virement_interne' | 'regle_standard' | 'aucune';
}

/** Règle apprise (correction de l'utilisateur ou proposition acceptée de l'assistant). */
export interface LearnedRule {
	readonly pattern: string;
	readonly type: TransactionType | null;
	readonly category: CategoryTarget | null;
}

/** Libellé normalisé : majuscules, sans accents ni ponctuation, espaces simples. */
export const normalizeLabel = (text: string): string =>
	text
		.normalize('NFD')
		.replace(/[̀-ͯ]/g, '')
		.toUpperCase()
		.replace(/[^A-Z0-9]+/g, ' ')
		.trim();

const YIELD_RULES: ReadonlyArray<{
	pattern: RegExp;
	type: TransactionType;
	category: CategoryTarget;
	sign?: 'debit' | 'credit';
}> = [
	{
		// Intérêts de livrets et comptes rémunérés (libellés complets ou abrégés, capitalisation, rémunération de livret)
		pattern:
			/\bINTERETS?\d*\b|\bINT (CRED|CREDITEURS?|NETS?|BRUTS?|ANNUELS?|ACQUIS|LIVRET|CAP|CAPITALISES?)\b|\bCAPITALISATION\b|\bREMUNERATION (?:DU |DE |D )?(?:LIVRET|EPARGNE|COMPTE)\b|\bPRIME D ETAT\b|\bINTEREST\b/,
		type: 'interet',
		category: {name: 'Revenus du patrimoine', group: 'revenus'},
		sign: 'credit',
	},
	{
		pattern: /\bDIVIDENDE|\bDIVIDEND\b|\bPAI AMOCPN\b/,
		type: 'dividende',
		category: {name: 'Revenus du patrimoine', group: 'revenus'},
		sign: 'credit',
	},
	{
		// Bonus reçus sans contrepartie : saveback, cashback (dont « cash reward »), parrainage, prime de bienvenue,
		// bonus d'un courtier sur un placement (« Bonus Private Markets »)
		pattern:
			/\bSAVEBACK\b|\bCASH ?BACK\b|\bCASH REWARD\b|\bPARRAINAGE\b|\bREFERRAL\b|\b(?:PRIME|OFFRE|BONUS) DE BIENVENUE\b|\bWELCOME BONUS\b|\bBONUS PRIVATE MARKETS?\b/,
		type: 'saveback',
		category: {name: 'Revenus du patrimoine', group: 'revenus'},
		sign: 'credit',
	},
];

const STANDARD_RULES: ReadonlyArray<{
	pattern: RegExp;
	type: TransactionType;
	category: CategoryTarget | null;
	sign?: 'debit' | 'credit';
}> = [
	...YIELD_RULES,
	{
		// Achat de titres ou de cryptomonnaies : l'argent passe du compte espèces au portefeuille, ce n'est pas une dépense
		pattern: /\bSAVINGS PLAN\b|\bACHAT DIRECT\b|\bORDRE D ACHAT\b|\bEXECUTION (TRANSACTION )?ACHAT\b|\bPLAN D INVESTISSEMENT\b|\bACHAT \d+ |\bBUY (TRADE|ORDER)\b/,
		type: 'achat_titre',
		category: {name: 'Achats de titres', group: 'epargne'},
		sign: 'debit',
	},
	{
		// Vente de titres : l'argent revient du portefeuille, ce n'est pas un revenu (seule la plus-value en est un)
		pattern: /\bORDRE DE VENTE\b|\bVENTE DIRECTE\b|\bEXECUTION (TRANSACTION )?VENTE\b|\bVENTE \d+ |\bSELL (TRADE|ORDER)\b/,
		type: 'vente_titre',
		category: {name: 'Ventes de titres', group: 'epargne'},
		sign: 'credit',
	},
	{
		// Investissement dans un prêt participatif (crowdlending / crowdfunding) : transfert interne vers le portefeuille investi
		pattern: /\bINVESTISSEMENT (?:DANS UN )?PROJET\b|\bINVESTISSEMENT\b.*\bPROJET\b|\bSOUSCRIPTION\b/,
		type: 'achat_titre',
		category: {name: 'Investissements', group: 'epargne'},
		sign: 'debit',
	},
	{
		// Dépôt vers une plateforme de financement ou de courtage (« JE RÉSERVE » = chargement du portefeuille)
		pattern: /\bJE RESERVE\b/,
		type: 'versement',
		category: null,
		sign: 'credit',
	},
	{
		// Remboursement de capital d'un prêt : retour d'investissement, jamais compté en intérêt ni en revenu
		pattern: /\bREMBOURSEMENT (?:DE )?(?:CAPITAL|PRINCIPAL)\b/,
		type: 'vente_titre',
		category: {name: 'Investissements', group: 'epargne'},
		sign: 'credit',
	},
	{
		// Ventes entre particuliers : un revenu ponctuel, distinct du salaire
		pattern: /\bLEBONCOIN\b|\bLBC\b|\bVINTED\b|\bEBAY\b|\bBACKMARKET\b/,
		type: 'revenu',
		category: {name: 'Vente de biens', group: 'revenus'},
		sign: 'credit',
	},
	{
		pattern: /\bREMBOURSEMENT\b|\bREMBT?\b|\bREFUND\b/,
		type: 'revenu',
		category: {name: 'Remboursements', group: 'revenus'},
		sign: 'credit',
	},
	{
		pattern: /\bCAF DE L?\b|\bACTION LOGEMENT\b|\bFRANCE TRAVAIL\b|\bPOLE EMPLOI\b|\bCROUS\b|\bBOURSE \d{2}[-/ ]\d{4}\b/,
		type: 'revenu',
		category: {name: 'Aide sociale', group: 'revenus'},
		sign: 'credit',
	},
	{
		pattern: /\bSALAIRE\b|\bREMUNERATION\b|\bPAIE\b/,
		type: 'revenu',
		category: {name: 'Salaire', group: 'revenus'},
		sign: 'credit',
	},
	{
		pattern: /\bECHEANCE PRET\b|\bPRET PERSONNEL\b|\bCREDIT AUTO\b|\bREMBT PRET\b/,
		type: 'depense',
		category: {name: 'Crédits', group: 'remboursements'},
		sign: 'debit',
	},
	{
		pattern: /\bLOYER\b|\bIMMOBILIA\b|\bFONCIA\b|\bNEXITY\b/,
		type: 'depense',
		category: {name: 'Logement', group: 'besoins'},
		sign: 'debit',
	},
	{
		pattern: /\bEDF\b|\bENGIE\b|\bTOTAL ?DIRECT ENERGIE\b|\bTOTALENERGIES\b|\bELECTRICITE\b|\bENERCOOP\b/,
		type: 'depense',
		category: {name: 'Électricité', group: 'besoins'},
		sign: 'debit',
	},
	{
		pattern: /\bFREE MOBILE\b|\bSOSH\b|\bRED BY SFR\b|\bB AND YOU\b/,
		type: 'depense',
		category: {name: 'Téléphonie', group: 'besoins'},
		sign: 'debit',
	},
	{
		// « FREE » seul est trop large (« LISBON DUTY FREE ») : le fournisseur est toujours suivi de son offre
		pattern: /\bFREE (?:TELECOM|HAUT ?DEBIT|HAUTDEBIT|FIBRE)\b|\bFREEBOX\b|\bORANGE\b|\bSFR\b|\bBOUYGUES\b/,
		type: 'depense',
		category: {name: 'Internet', group: 'besoins'},
		sign: 'debit',
	},
	{
		pattern: /ASSURANCE HABITATION|\bPACIFICA\b/,
		type: 'depense',
		category: {name: 'Assurance habitation', group: 'besoins'},
		sign: 'debit',
	},
	{
		pattern: /\bMACIF\b|\bMAAF\b|\bMATMUT\b|\bGMF\b|\bDIRECT ASSURANCE\b/,
		type: 'depense',
		category: {name: 'Assurance auto', group: 'besoins'},
		sign: 'debit',
	},
	{
		pattern: /\bMUTUELLE\b|\bHARMONIE\b|\bMGEN\b|\bALAN\b/,
		type: 'depense',
		category: {name: 'Mutuelle', group: 'besoins'},
		sign: 'debit',
	},
	{
		pattern: /\bASSURANCE\b|\bAXA\b|\bALLIANZ\b|\bGENERALI\b/,
		type: 'depense',
		category: {name: 'Assurances', group: 'besoins'},
		sign: 'debit',
	},
	{
		pattern: /\bDGFIP\b|\bIMPOTS?\b|\bTRESOR PUBLIC\b/,
		type: 'depense',
		category: {name: 'Impôts', group: 'besoins'},
		sign: 'debit',
	},
	{
		// Frais et incidents bancaires (avant les transports : « Total Incidents Fonctionnement » n'est pas une station Total)
		pattern: /\bINCIDENTS? (?:DE )?FONCTIONNEMENT\b|\bCOMMISSIONS? D INTERVENTION\b|\bFRAIS (?:DE )?(?:TENUE|INCIDENT|REJET)|\bAGIOS\b/,
		type: 'depense',
		category: {name: 'Charges et factures', group: 'besoins'},
		sign: 'debit',
	},
	{
		pattern:
			/\bSTATION LECLERC\b|\bAUCHAN CARBURANT\b|\bSNCF\b|\bTOTAL(?:ENERGIES)?\b(?! (?:DIRECT ENERGIE|INCIDENTS?|DES|FRAIS|COMMISSIONS?)\b)|\bESSO\b|\bBP\b|\bSHELL\b|\bPEAGE\b|\bVINCI\b|\bAPRR\b|\bUBER\b(?! ?EATS\b)|\bTAM\b|\bRATP\b|\bNAVIGO\b|\bBLABLACAR\b/,
		type: 'depense',
		category: {name: 'Transports', group: 'besoins'},
		sign: 'debit',
	},
	{
		pattern:
			/\bCARREFOUR\b(?! BANQUE\b)|\bLECLERC\b|\bAUCHAN\b|\bINTERMARCHE\b|\bLIDL\b|\bALDI\b|\bMONOPRIX\b|\bFRANPRIX\b|\bCASINO\b|\bSUPER U\b|\bHYPER U\b|\bMARCHE U\b|\bGEANT\b|\bGRAND FRAIS\b|\bNATURALIA\b|\bBIOCOOP\b|\bPICARD\b|\bBOULANGERI|\bMARIE BLACHERE\b|\bBOUCHERIE\b|\bCHARCUTERIE\b|\bPATISSERIE\b|\bFROMAGERIE\b|\bPOISSONNERIE\b|\bPRIMEURS?\b|\bEPICERIE\b|\bFOURNIL\b|\bROTISSERIE\b|\bVIVAL\b|\bNETTO\b|\bMERCADONA\b|\bALCAMPO\b/,
		type: 'depense',
		category: {name: 'Alimentation', group: 'besoins'},
		sign: 'debit',
	},
	{
		// Pertes en capital et défauts sur prêts (crowdlending, crowdfunding) : réduisent la performance, hors dépenses courantes
		pattern: /\bDEFAUT\b|\bPERTE SUR PRET\b|\bPERTE EN CAPITAL\b|\bWRITE ?OFF\b/,
		type: 'frais',
		category: {name: 'Pertes en capital', group: 'epargne'},
		sign: 'debit',
	},
	{
		pattern: /\bPHARMACIE\b|\bDOCTOLIB\b|\bMEDECIN\b|\bDENTISTE\b|\bLABO\b|\bCPAM\b/,
		type: 'depense',
		category: {name: 'Santé', group: 'besoins'},
		sign: 'debit',
	},
	{
		pattern: /\bBASIC FIT\b|\bFITNESS\b|\bDECATHLON\b|\bSALLE DE SPORT\b/,
		type: 'depense',
		category: {name: 'Sport', group: 'envies'},
		sign: 'debit',
	},
	{
		pattern:
			/\bNETFLIX\b|\bSPOTIFY\b|\bDISNEY\b|\bDEEZER\b|\bCANAL\b|\bAMAZON PRIME\b|\bAPPLE COM\b|\bGOOGLE STORAGE\b|\bYOUTUBE\b/,
		type: 'depense',
		category: {name: 'Abonnements', group: 'envies'},
		sign: 'debit',
	},
	{
		pattern:
			/\bRESTAU|\bBRASSERIE\b|\bBISTROT\b|\bAUBERGE\b|\bTAVERNE?\b|\bPUB\b|\bBAR\b|\bBREWPUB\b|\bGUINGUETTE\b|\bCAFES?\b|\bCAFFE\b|\bGLACIER\b|\bGELATO\b|\bMCDONALD|\bMAC ?DONALD|\bMC ?DO\b|\bBURGER|\bBK\b|\bUBER ?EATS\b|\bDELIVEROO\b|\bKFC\b|\bSUSHI\b|\bPIZZ|\bWOK\b|\bRAMEN\b|\bTACOS\b|\bKEBAB\b|\bSTARBUCKS\b|\bLES GRANDS BUFFETS?\b|\bBUFFALO\b|\b3 BRASSEURS\b|\bNINKASI\b|\bLES BERTHOM\b|\bOCAROLANS\b/,
		type: 'depense',
		category: {name: 'Restaurants/Bar', group: 'envies'},
		sign: 'debit',
	},
	{
		pattern: /\bAMAZON\b|\bFNAC\b|\bDARTY\b|\bBOULANGER\b|\bLDLC\b/,
		type: 'depense',
		category: {name: 'Shopping', group: 'envies'},
		sign: 'debit',
	},
	{
		pattern: /\bZARA\b|\bH M\b|\bKIABI\b|\bUNIQLO\b|\bCELIO\b|\bJULES\b/,
		type: 'depense',
		category: {name: 'Vêtements', group: 'envies'},
		sign: 'debit',
	},
	{
		pattern: /\bCOIFFEUR\b|\bCOIFFURE\b|\bBARBER\b/,
		type: 'depense',
		category: {name: 'Soins personnels', group: 'envies'},
		sign: 'debit',
	},
];

/** Mots du titulaire assez distinctifs pour reconnaître un virement entre ses propres comptes (civilité exclue). */
const holderTokens = (holder: string | null): Array<string> =>
	normalizeLabel(holder ?? '')
		.split(' ')
		.filter(
			(token) =>
				token.length >= 3 &&
				!['MME', 'MLLE', 'MR', 'MONSIEUR', 'MADAME', 'OU'].includes(token)
		);

/**
 * Le libellé nomme le titulaire : au moins deux mots de son nom, ou un mot entier précédé ou suivi de l'initiale d'un
 * autre (libellés abrégés : « VIR SEPA J DUPONT », « Incoming transfer from M JEAN D »).
 */
const holderNamed = (tokens: ReadonlyArray<string>, labelText: string, allowTruncatedEnd = false): boolean => {
	const words = labelText.split(' ').filter(Boolean);
	const full = tokens.filter((token) => words.includes(token));
	if (full.length >= 2) {
		return true;
	}
	const [named] = full;
	if (!named) {
		return false;
	}
	const index = words.indexOf(named);
	const isInitialOfOther = (word: string | undefined): boolean =>
		word?.length === 1 && tokens.some((token) => token !== named && token.startsWith(word));
	// Avant le nom, « M » est la civilité (« M DUPONT ») : jamais lu comme une initiale
	const previous = words[index - 1];
	if (isInitialOfOther(words[index + 1]) || (previous !== 'M' && isInitialOfOther(previous))) {
		return true;
	}
	if (allowTruncatedEnd && words.length > 0) {
		const lastWord = words[words.length - 1]!;
		return lastWord.length >= 5 && tokens.some((token) => token !== named && token.startsWith(lastWord));
	}
	return false;
};

/** Noms du titulaire réunis (document, profil) : chaque source peut abréger différemment (« M WILLIAM D », « W DUPONT »). */
export const joinHolderNames = (...names: ReadonlyArray<string | null | undefined>): string | null =>
	names
		.map((name) => name?.trim())
		.filter((name): name is string => Boolean(name))
		.join(' ') || null;

/** Libellé de frais (frais de virement, cotisation…) : une dépense, même s'il cite le titulaire. */
const FEE_LABEL_RE = /^(?:FRAIS|COTISATION|COMMISSIONS?|AGIOS)\b/;
/** En-tête de virement BoursoBank où la 1re ligne nomme l'émetteur (« VIR Virement de … ») et la 2e le destinataire. */
const SENDER_HEADER_RE = /^(?:VIR(?:EMENT)?\s+)?VIREMENT\s+DE\s+/;
const ACCOUNT_OPENING_TRANSFER_RE = /^VIR(?:EMENT)?\s+(?:VIREMENT\s+)?CREATION\s+COMPTE\b/;
/** Pied de page légal parfois capturé dans les détails de relevés (« A défaut d'observation… »). */
const STATEMENT_FOOTER_RE = /\bA DEFAUT D OBSERVATION DANS CE DELAI\b.*|\bBOURSORAMA\s+SA AU CAPITAL\b.*/g;

/** Retire les mentions légales de fin de page pour éviter de déclencher de fausses règles sur `details`. */
const stripStatementFooter = (text: string): string => text.replace(STATEMENT_FOOTER_RE, ' ').trim();

/**
 * Recolle un nom du titulaire coupé entre la fin du libellé et le début des détails (« WILLIAM DON » + « NETTE »).
 */
const mergeWrappedHolderToken = (
	labelText: string,
	detailSegments: ReadonlyArray<string>,
	tokens: ReadonlyArray<string>
): {labelText: string; detailSegments: Array<string>} => {
	const labelWords = labelText.split(' ').filter(Boolean);
	const firstSegment = detailSegments[0];
	if (labelWords.length === 0 || !firstSegment) {
		return {labelText, detailSegments: [...detailSegments]};
	}
	const detailWords = firstSegment.split(' ').filter(Boolean);
	const lastLabelWord = labelWords[labelWords.length - 1]!;
	const firstDetailWord = detailWords[0];
	if (!firstDetailWord) {
		return {labelText, detailSegments: [...detailSegments]};
	}
	const joined = `${lastLabelWord}${firstDetailWord}`;
	if (!tokens.includes(joined)) {
		return {labelText, detailSegments: [...detailSegments]};
	}
	const restFirst = detailWords.slice(1).join(' ');
	const nextDetails = restFirst ? [restFirst, ...detailSegments.slice(1)] : detailSegments.slice(1);
	return {
		labelText: [...labelWords.slice(0, -1), joined].join(' '),
		detailSegments: nextDetails,
	};
};

/**
 * Virement qui nomme le titulaire (« VIR SEPA J DUPONT ») : un mouvement entre ses propres comptes. Il prime sur une
 * règle apprise : une règle qui rangerait ses propres virements en dépense est une erreur de catégorisation.
 * Gère aussi les libellés « VIR Virement de <titulaire> · <destinataire> » en vérifiant que le destinataire dans
 * `details` est également le titulaire (sinon c'est un virement sortant vers un tiers).
 */
export const isHolderTransferLabel = (label: string, holder: string | null, details: string | null = null): boolean => {
	const rawLabel = normalizeLabel(label);
	const tokens = holderTokens(holder);
	if (tokens.length < 2 || FEE_LABEL_RE.test(rawLabel) || !INTERNAL_TRANSFER_RE.test(rawLabel)) {
		return false;
	}
	const rawDetails = (details ?? '')
		.split(' · ')
		.map((part) => stripStatementFooter(normalizeLabel(part)))
		.filter(Boolean);
	const {labelText, detailSegments} = mergeWrappedHolderToken(rawLabel, rawDetails, tokens);
	const recipientSegment = detailSegments.find((seg) => !/^(?:REF|LIBELLE)\b/.test(seg));
	if (SENDER_HEADER_RE.test(labelText)) {
		return Boolean(recipientSegment) && holderNamed(tokens, labelText, true) && holderNamed(tokens, recipientSegment!);
	}
	if (ACCOUNT_OPENING_TRANSFER_RE.test(labelText)) {
		return Boolean(recipientSegment) && holderNamed(tokens, recipientSegment!);
	}
	return holderNamed(tokens, labelText);
};

const INTERNAL_TRANSFER_RE = /\bVIR\b|\bVIREMENT\b|\bVRT\b|\bTRANSFER\b|\bTRANSFERT\b|\bVERSEMENT\b|\bRETRAIT\b|\bALIMENTATION\b/;
const TRANSFER_OR_FUNDING_RE = /\bVIR\b|\bVIREMENT\b|\bVRT\b|\bTRANSFER\b|\bTRANSFERT\b|\bVERSEMENT\b|\bRETRAIT\b|\bALIMENTATION\b|\bDEPOT\b|\bTOP ?UP\b|\bPRLV\b|\bPRELEVEMENT\b|\bCB\b|\bAPPLE PAY\b/;
const EXPLICIT_INTERNAL_RE =
	/\b(?:VIR|VIREMENT|VRT|TRANSFER|TRANSFERT)\s+INTERNE\b|\bDE COMPTE A COMPTE\b|\bCOMPTE A COMPTE\b|\bENTRE COMPTES\b|\b(?:SELF|INTERNAL) TRANSFER\b/;
const SAVINGS_PRODUCT_RE =
	/\b(?:LIVRET A|LIVRET JEUNE|LIVRET|LDDS?|LEP|PEL|CEL|CSL|PEA PME|PEA|CTO|COMPTE TITRES?|ASSURANCE VIE|PLAN EPARGNE|COMPTE EPARGNE|PERCOL|PEE)\b/;
const INVESTMENT_PLATFORM_RE =
	/\b(?:TRADE REPUBLIC|LINXEA|YOMONI|NALO|RAMIFY|DEGIRO|BOURSE DIRECT|INTERACTIVE BROKERS|SAXO BANK|BINANCE|COINBASE|KRAKEN|BITPANDA)\b/;
/** Plateformes de financement participatif (prêt, immobilier) et leurs prestataires de paiement : de l'argent placé. */
const CROWDFUNDING_PLATFORM_RE =
	/\bLA PREMIERE BRIQUE\b|\bMGP LA PREMIERE|\bLW OCTOBER|\bLENDIX\b|\bENERFIP\b|\bHOMUNITY\b|\bANAXAGO\b|\bWISEED\b|\bCLUBFUNDING\b|\bLENDOSPHERE\b|\bTUDIGO\b|\bBIENPRETER\b/;
const BANK_FEE_RE = /\b(?:FRAIS|COTISATION|COMMISSION|AGIOS|CARTE)\b/;
const GENERIC_INSTITUTIONS = new Set(['ETABLISSEMENT', 'BANQUE', 'COURTIER']);

/**
 * Indique si le libellé désigne un mouvement entre comptes du titulaire ou vers une enveloppe d'épargne /
 * d'investissement (livret, PEA, CTO, assurance vie, plateforme d'investissement ou établissement déjà détenu) :
 * cet argent n'est pas dépensé mais déplacé ou investi.
 */
export const isInternalTransferLabel = ({
	label,
	details,
	holder,
	ownInstitutions = [],
}: {
	label: string;
	details: string | null;
	holder: string | null;
	ownInstitutions?: ReadonlyArray<string>;
}): boolean => {
	const labelText = normalizeLabel(label);
	const fullText = normalizeLabel(`${label} ${details ?? ''}`);
	if (EXPLICIT_INTERNAL_RE.test(fullText)) {
		return true;
	}
	if (isHolderTransferLabel(label, holder, details)) {
		return true;
	}
	if (BANK_FEE_RE.test(fullText)) {
		return false;
	}
	if (CROWDFUNDING_PLATFORM_RE.test(fullText)) {
		return true;
	}
	if (TRANSFER_OR_FUNDING_RE.test(fullText) && (SAVINGS_PRODUCT_RE.test(fullText) || INVESTMENT_PLATFORM_RE.test(fullText))) {
		return true;
	}
	// Virement ou prélèvement vers l'un des établissements où le titulaire détient déjà un compte
	if (INTERNAL_TRANSFER_RE.test(labelText) || /\bPRLV\b|\bPRELEVEMENT\b/.test(labelText)) {
		for (const institution of ownInstitutions) {
			const normalized = normalizeLabel(institution);
			if (normalized.length < 3 || GENERIC_INSTITUTIONS.has(normalized)) {
				continue;
			}
			const words = normalized.split(' ').filter(Boolean);
			const matched =
				words.length === 1
					? fullText.split(' ').includes(normalized)
					: fullText.includes(normalized);
			if (matched) {
				return true;
			}
		}
	}
	return false;
};

const CARD_PAYMENT_RE = /^(?:CB|CARTE|PAIEMENT (?:CB|PAR CARTE)|AVOIR|CARD TRANSACTION|CARD PAYMENT|APPLE PAY|GOOGLE PAY)\b/;

/**
 * Paiement ou remboursement par carte (« CB … », « Avoir … » des cartes de courtier) : jamais un virement entre deux
 * comptes du titulaire, même s'il a le montant exact d'une entrée d'argent sur un autre compte.
 */
export const isCardPaymentLabel = (label: string): boolean => CARD_PAYMENT_RE.test(normalizeLabel(label));

/** Indique si le libellé correspond à un rendement (intérêts de livret, dividende, saveback) selon le sens du flux. */
export const isYieldOperation = (label: string, details: string | null, amountCents: number): boolean => {
	const text = stripStatementFooter(normalizeLabel(`${label} ${details ?? ''}`));
	const sign = amountCents >= 0 ? 'credit' : 'debit';
	return YIELD_RULES.some((rule) => rule.pattern.test(text) && (!rule.sign || rule.sign === sign));
};

/**
 * Motifs sans marchand (« VIR SEPA », « AVOIR », « CHQ »…) : en faire une règle catégoriserait d'un coup toutes les
 * opérations de ce type. Ils ne sont jamais mémorisés ni appliqués comme règle apprise.
 */
const TOO_GENERIC = /^(CB|CB RETRAIT|CB RETRAIT DU|PRLV|PRLV SEPA|PAYPAL|CB PAYPAL|VIR|VIR SEPA|VIR INST|VIREMENT|VRT|CHQ|CHEQUE|REMISE CHQ|RETRAIT|DAB|AVOIR)$/;

/** Longueur minimale d'un motif de règle : plus court, il apparaîtrait dans des libellés sans rapport. */
export const MIN_RULE_LENGTH = 3;

export const isTooGenericPattern = (pattern: string): boolean => TOO_GENERIC.test(normalizeLabel(pattern));

/** Règle apprise utilisable : motif assez long et désignant un marchand. */
export const isUsableRulePattern = (pattern: string): boolean => normalizeLabel(pattern).length >= MIN_RULE_LENGTH && !isTooGenericPattern(pattern);

/**
 * Catégorise une opération lue sur un document, dans l'ordre :
 * 0. virement qui nomme le titulaire (« VIR SEPA J DUPONT ») → virement interne, avant toute règle apprise ;
 * 1. règle apprise (la plus longue qui correspond, hors motifs génériques) ;
 * 2. intérêts, dividendes et saveback (prioritaires sur l'heuristique de virement interne même si le titulaire est cité) ;
 * 3. virement vers ou depuis un compte du titulaire (son prénom et son nom dans le libellé) → virement interne ;
 * 4. règle standard par mots-clés, si le sens de l'opération correspond ;
 * 5. sinon une entrée d'argent est un revenu « Autres revenus », une sortie reste à catégoriser.
 */
export const categorizeOperation = ({
	label,
	details,
	amountCents,
	holder,
	rules,
	ownInstitutions,
}: {
	label: string;
	details: string | null;
	amountCents: number;
	holder: string | null;
	rules: ReadonlyArray<LearnedRule>;
	/** Établissements déjà détenus par l'utilisateur (pour reconnaître les virements vers ses autres comptes) */
	ownInstitutions?: ReadonlyArray<string>;
}): Categorization => {
	const text = stripStatementFooter(normalizeLabel(`${label} ${details ?? ''}`));
	// Une règle créée depuis un groupe porte la clé de marchand (sans les mots à chiffres) : « CB 1 ET 1 INTERNET »
	// donne « CB ET INTERNET », absent du libellé complet mais présent dans sa clé
	const merchant = merchantKeyOf(label);
	if (isHolderTransferLabel(label, holder, details) && !isYieldOperation(label, details, amountCents)) {
		return {type: 'virement_interne', category: null, origin: 'virement_interne'};
	}
	const learned = [...rules]
		.sort((a, b) => b.pattern.length - a.pattern.length)
		.find((rule) => {
			const pattern = normalizeLabel(rule.pattern);
			return isUsableRulePattern(pattern) && (text.includes(pattern) || merchant.includes(pattern));
		});
	if (learned) {
		const type = learned.type ?? (amountCents >= 0 ? 'revenu' : 'depense');
		return {
			type,
			category:
				learned.category ??
				(PATRIMONY_INCOME_TYPES.includes(type) ? PATRIMONY_INCOME_CATEGORY : null),
			origin: 'regle_apprise',
		};
	}
	const sign = amountCents >= 0 ? 'credit' : 'debit';
	const yieldRule = YIELD_RULES.find(
		(rule) => rule.pattern.test(text) && (!rule.sign || rule.sign === sign)
	);
	if (yieldRule) {
		return {type: yieldRule.type, category: yieldRule.category, origin: 'regle_standard'};
	}
	if (isInternalTransferLabel({label, details, holder, ownInstitutions})) {
		return {type: 'virement_interne', category: null, origin: 'virement_interne'};
	}
	const standard = STANDARD_RULES.find(
		(rule) => rule.pattern.test(text) && (!rule.sign || rule.sign === sign)
	);
	if (standard) {
		return {type: standard.type, category: standard.category, origin: 'regle_standard'};
	}
	return amountCents >= 0
		? {type: 'revenu', category: {name: 'Autres revenus', group: 'revenus'}, origin: 'aucune'}
		: {type: 'depense', category: null, origin: 'aucune'};
};

/**
 * Clé de marchand d'une opération, pour regrouper les échéances d'un même prélèvement ou les opérations à catégoriser
 * ensemble : premier segment du libellé (avant les détails « · »), normalisé, sans les mots contenant un chiffre
 * (dates, références), limité à 5 mots. `CB NETFLIX 12/11` → `CB NETFLIX`.
 */
export const merchantKeyOf = (label: string): string =>
	normalizeLabel(label.split(' · ')[0] ?? label)
		.split(' ')
		.filter((token) => token && !/\d/.test(token))
		.slice(0, 5)
		.join(' ');
