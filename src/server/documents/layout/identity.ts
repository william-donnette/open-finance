import 'server-only';
import type {DocumentType} from '@core/interfaces/finance';
import type {PdfPage} from '@server/documents/pdf-text';
import {isinOf, moneyOf, normalize} from './tokens';

/** Établissements reconnus par leur nom ou leur code BIC (liste ouverte : un nom inconnu reste « Établissement »). */
const INSTITUTIONS: ReadonlyArray<{name: string; pattern: RegExp; bic?: string}> = [
	{name: 'LCL', pattern: /\bLCL\b|CREDIT LYONNAIS/, bic: 'CRLY'},
	{name: 'Fortuneo', pattern: /FORTUNEO/, bic: 'FTNO'},
	{name: 'Trade Republic', pattern: /TRADE REPUBLIC/, bic: 'TRBK'},
	{name: 'BoursoBank', pattern: /BOURSORAMA|BOURSOBANK/, bic: 'BOUS'},
	{name: 'BNP Paribas', pattern: /BNP PARIBAS/, bic: 'BNPA'},
	{name: 'Société Générale', pattern: /SOCIETE GENERALE/, bic: 'SOGE'},
	{name: 'Crédit Agricole', pattern: /CREDIT AGRICOLE/, bic: 'AGRI'},
	{name: "Caisse d'Épargne", pattern: /CAISSE D'EPARGNE/, bic: 'CEPA'},
	{name: 'Banque Populaire', pattern: /BANQUE POPULAIRE/, bic: 'CCBP'},
	{name: 'La Banque Postale', pattern: /BANQUE POSTALE/, bic: 'PSST'},
	{name: 'Crédit Mutuel', pattern: /CREDIT MUTUEL/},
	{name: 'CIC', pattern: /\bCIC\b/},
	{name: 'Hello bank!', pattern: /HELLO BANK/},
	{name: 'ING', pattern: /\bING (BANK|DIRECT)\b/, bic: 'INGB'},
	{name: 'BforBank', pattern: /BFORBANK/, bic: 'BFBK'},
	{name: 'Monabanq', pattern: /MONABANQ/},
	{name: 'N26', pattern: /\bN26\b/, bic: 'NTSB'},
	{name: 'Revolut', pattern: /REVOLUT/, bic: 'REVO'},
	{name: 'Qonto', pattern: /QONTO/, bic: 'QNTO'},
	{name: 'Wise', pattern: /\bWISE\b/, bic: 'TRWI'},
	{name: 'Bourse Direct', pattern: /BOURSE DIRECT/},
	{name: 'Degiro', pattern: /DEGIRO/},
	{name: 'Interactive Brokers', pattern: /INTERACTIVE BROKERS/},
	{name: 'Saxo', pattern: /SAXO BANK/},
	{name: 'Linxea', pattern: /LINXEA/},
	{name: 'Yomoni', pattern: /YOMONI/},
	{name: 'Nalo', pattern: /\bNALO\b/},
	{name: 'Ramify', pattern: /RAMIFY/},
	{name: 'Binance', pattern: /BINANCE/},
	{name: 'Coinbase', pattern: /COINBASE/},
	{name: 'Kraken', pattern: /KRAKEN/},
	{name: 'Bitpanda', pattern: /BITPANDA/},
	{name: 'eToro', pattern: /\bETORO\b/},
	{name: 'La Première Brique', pattern: /LA PREMIERE BRIQUE/},
	{name: 'October', pattern: /\bOCTOBER\b/},
	{name: 'Mutavie', pattern: /\bMUTAVIE\b/},
	{name: 'HSBC', pattern: /\bHSBC\b/, bic: 'CCFR'},
];

/** Établissement correspondant à un texte brut (ex. feuille Excel ou nom de fichier), « Établissement » sinon. */
export const institutionFromText = (text: string): string => {
	const clean = normalize(text);
	return INSTITUTIONS.find((institution) => institution.pattern.test(clean))?.name ?? 'Établissement';
};

/**
 * Établissement émetteur : d'abord le code BIC imprimé, sinon le nom le plus cité hors lignes chiffrées
 * (un titre « CREDIT AGRICOLE » dans un portefeuille ou un paiement ne désigne pas la banque).
 */
export const institutionOf = (pages: ReadonlyArray<PdfPage>): string => {
	const lines = pages.flatMap((page) => page.lines);
	const all = normalize(lines.map((line) => line.text).join('\n'));
	const bic = /\bBIC\b\W{0,5}([A-Z]{4})[A-Z]{2}[A-Z0-9]{2}/.exec(all)?.[1];
	const byBic = INSTITUTIONS.find((institution) => institution.bic && institution.bic === bic);
	if (byBic) {
		return byBic.name;
	}
	const plain = lines
		.filter((line) => moneyOf(line).length === 0 && !isinOf(line.text))
		.map((line) => normalize(line.text));
	let best: {name: string; count: number} | null = null;
	for (const institution of INSTITUTIONS) {
		const count = plain.filter((text) => institution.pattern.test(text)).length;
		if (count > 0 && (!best || count > best.count)) {
			best = {name: institution.name, count};
		}
	}
	return best?.name ?? 'Établissement';
};

/** Titulaire : texte après « Titulaire(s) du compte : », ou première cellule de la ligne suivante. */
export const holderOf = (pages: ReadonlyArray<PdfPage>): string | null => {
	const lines = pages[0]?.lines ?? [];
	const index = lines.findIndex((line) => /Titulaire/i.test(line.text));
	const line = lines[index];
	if (!line) {
		return null;
	}
	const after = /Titulaire[^:|]*[:|][ \t|]*([A-Z][^|]{3,60})/i.exec(line.text)?.[1]?.trim();
	if (after && !/^-+$/.test(after)) {
		return after;
	}
	return lines[index + 1]?.items[0]?.text.trim() ?? null;
};

/** Numéro de compte imprimé (« N° de compte », « Compte : », « Compte n° »), sans espaces. */
export const accountNumberOf = (text: string): string | null => {
	const match =
		/(?:NUMERO DE COMPTE|N° DE COMPTE|COMPTE[ \t]*(?:N°|:)|COMPTE [A-Z-]+ N°|COMPTE-TITRES)[ \t|]*(\d[^\n|]{4,35})/.exec(
			normalize(text)
		);
	const raw = (match?.[1] ?? '').replace(/[A-Z]{2,}.*$/, '');
	const number = raw.replace(/\s/g, '');
	return number && /\d{5,}/.test(number) ? number : null;
};

/**
 * Documents conservés sans exploitation de leur contenu (rangés et retrouvables dans « Mes documents ») :
 * avis d'impôt, fiches de paie, offres et tableaux de prêt, imprimés fiscaux annuels.
 */
const ARCHIVED: ReadonlyArray<[RegExp, DocumentType]> = [
	[/AVIS D'IMPOT|AVIS D'IMPOSITION|AVIS DE SITUATION DECLARATIVE|IMPOT SUR LES? REVENUS?|FINANCES PUBLIQUES/, 'avis_impot'],
	[/BULLETIN DE (PAIE|SALAIRE)|NET A PAYER AVANT IMPOT/, 'fiche_paie'],
	// « Durée du contrat de crédit » : mention normalisée des contrats de crédit à la consommation, absente des relevés
	[/TABLEAU D'AMORTISSEMENT|OFFRE DE (PRET|CREDIT)|CONTRAT DE (PRET|CREDIT)|DUREE DU CONTRAT DE CREDIT/, 'pret'],
	[/IMPRIME FISCAL UNIQUE|\bIFU\b/, 'bilan_annuel'],
];

export const archivedTypeOf = (pages: ReadonlyArray<PdfPage>): DocumentType | null => {
	const firstPage = normalize(pages[0]?.lines.map((line) => line.text).join('\n') ?? '');
	return ARCHIVED.find(([pattern]) => pattern.test(firstPage))?.[1] ?? null;
};
