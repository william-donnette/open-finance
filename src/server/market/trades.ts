import 'server-only';

/**
 * Lecture des ordres de bourse dans les libellés des relevés d'espèces, sans format de banque codé en dur :
 * un ordre est une opération dont le libellé porte un code ISIN (ou pseudo-ISIN de cryptomonnaie) et, s'il est
 * imprimé, une quantité introduite par « quantity », « quantité » ou « qté ». Le sens vient du signe du montant.
 */

export interface ParsedTrade {
	/** ISIN ou pseudo-ISIN tel qu'imprimé */
	readonly code: string;
	/** Libellé du titre suivant le code (jusqu'à la virgule ou au séparateur) */
	readonly name: string;
	readonly quantity: number | null;
}

const CODE_PATTERN = /(?:^|[^A-Z0-9])([A-Z]{2}[A-Z0-9]{9}\d)(?![A-Z0-9])/;
const QUANTITY_MARKER = /(?:quantity|quantit[ée]|qt[ée])\s*:?/gi;
const NUMBER_PATTERN = /(\d+(?:[.,]\d+)?)/;
/** Types d'opération qui désignent un ordre, même sans quantité imprimée. */
const TRADE_TYPES = new Set(['achat_titre', 'vente_titre']);

/** Quantité imprimée après le dernier marqueur ; certains relevés la rejettent plus loin dans le libellé. */
const quantityOf = (label: string): number | null => {
	let last = -1;
	for (const match of label.matchAll(QUANTITY_MARKER)) {
		last = match.index + match[0].length;
	}
	if (last < 0) {
		return null;
	}
	const number = label.slice(last).match(NUMBER_PATTERN);
	const value = number?.[1] ? Number(number[1].replace(',', '.')) : Number.NaN;
	return Number.isFinite(value) && value > 0 ? value : null;
};

/** Ordre décrit par une opération ; `null` si ce n'en est pas un (dividende, virement…). */
export const parseTradeLabel = (label: string, type: string): ParsedTrade | null => {
	const code = label.match(CODE_PATTERN);
	if (!code?.[1]) {
		return null;
	}
	const quantity = quantityOf(label);
	if (quantity === null && !TRADE_TYPES.has(type)) {
		return null;
	}
	const rest = label.slice((code.index ?? 0) + code[0].length);
	const name = (rest.split(/,|·/)[0] ?? '').trim();
	return {code: code[1], name, quantity};
};

/** Titre connu, candidat au rapprochement. */
export interface TradeInstrument {
	readonly id: number;
	readonly isin: string | null;
	readonly symbol: string | null;
	readonly kind: string;
	readonly name: string;
}

const normalized = (text: string): string => text.toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * Titre visé par un ordre : même ISIN ; sinon cryptomonnaie dont le symbole figure dans le pseudo-ISIN ;
 * sinon nom identique ou commençant de la même façon (au moins 6 caractères significatifs).
 */
export const matchInstrument = <T extends TradeInstrument>(trade: ParsedTrade, candidates: ReadonlyArray<T>): T | null => {
	const byIsin = candidates.find((instrument) => instrument.isin === trade.code);
	if (byIsin) {
		return byIsin;
	}
	const crypto = candidates.find(
		(instrument) => instrument.kind === 'crypto' && instrument.symbol && instrument.symbol.length >= 3 && trade.code.slice(2).includes(instrument.symbol.toUpperCase())
	);
	if (crypto) {
		return crypto;
	}
	const name = normalized(trade.name);
	if (name.length < 6) {
		return null;
	}
	return (
		candidates.find((instrument) => {
			const other = normalized(instrument.name);
			return other.length >= 6 && (other === name || other.startsWith(name) || name.startsWith(other));
		}) ?? null
	);
};

/** Mots d'un libellé d'ordre ou de dividende qui ne désignent jamais un titre. */
const ORDER_WORDS = new Set([
	'ORDRE',
	'ACHAT',
	'VENTE',
	'EXECUTION',
	'SAVINGS',
	'TRADE',
	'ORDER',
	'MARKET',
	'MARKETS',
	'TITRE',
	'TITRES',
	'PLAN',
	'DIVIDENDE',
	'DIVIDENDES',
	'DIVIDEND',
	'RENDEMENT',
	'COUPON',
	'PORTEFEUILLE',
	'PORTFOLIO',
	'ACTIONS',
	'ACTION',
	'FONDS',
	'INVEST',
	'GROUPE',
	'GROUP',
	'HOLDING',
	'HOLDINGS',
	'COMPAGNIE',
	'SOCIETE',
]);

const significantWords = (text: string, excluded: ReadonlySet<string> = new Set()): Set<string> =>
	new Set(
		text
			.normalize('NFD')
			.replace(/[̀-ͯ]/g, '')
			.toUpperCase()
			.split(/[^A-Z0-9]+/)
			.filter((word) => word.length >= 5 && !ORDER_WORDS.has(word) && !excluded.has(word))
	);

const excludedSet = (excludedTexts: ReadonlyArray<string>): Set<string> => {
	const excluded = new Set<string>();
	for (const text of excludedTexts) {
		for (const word of significantWords(text)) {
			excluded.add(word);
		}
	}
	return excluded;
};

const SHORT_TOKEN_SKIP = new Set([
	...ORDER_WORDS,
	'ETF',
	'PEA',
	'CTO',
	'EUR',
	'USD',
	'GBP',
	'ACC',
	'DIST',
	'UCITS',
	'INDEX',
	'FUND',
]);

const shortTokens = (text: string, excluded: ReadonlySet<string>): Array<string> =>
	[
		...new Set(
			text
				.normalize('NFD')
				.replace(/[\u0300-\u036f]/g, '')
				.toUpperCase()
				.split(/[^A-Z0-9]+/)
				.filter((word) => word.length >= 3 && !SHORT_TOKEN_SKIP.has(word) && !excluded.has(word))
		),
	];

const tokensMatch = (a: string, b: string): boolean => a === b || a.startsWith(b) || b.startsWith(a);

/**
 * Titre visé par un ordre sans ISIN imprimé (« Ordre d'achat Private Markets », « ACHAT 2 AMU.ETF LEV.MS.USA ») :
 * d'abord le seul titre détenu partageant un mot significatif (≥ 5 lettres) ; sinon repli sur les libellés
 * abrégés (≥ 2 jetons d'au moins 3 caractères correspondant par préfixe à un seul titre détenu). `null` si aucun ou plusieurs.
 */
export const matchInstrumentByLabel = <T extends TradeInstrument>(
	label: string,
	candidates: ReadonlyArray<T>,
	excludedTexts: ReadonlyArray<string> = []
): T | null => {
	const excluded = excludedSet(excludedTexts);
	const words = significantWords(label, excluded);
	const matches = candidates.filter((instrument) => [...significantWords(instrument.name, excluded)].some((word) => words.has(word)));
	if (matches.length === 1) {
		return matches[0] ?? null;
	}
	if (matches.length > 1) {
		return null;
	}
	const labelTokens = shortTokens(label, excluded);
	if (labelTokens.length < 2) {
		return null;
	}
	const prefixMatches = candidates.filter((instrument) => {
		const instTokens = shortTokens(instrument.name, excluded);
		const matchedCount = labelTokens.filter((token) => instTokens.some((other) => tokensMatch(token, other))).length;
		return matchedCount >= 2;
	});
	return prefixMatches.length === 1 ? (prefixMatches[0] ?? null) : null;
};

/** Titre cité par un libellé (dividende, coupon) : par son ISIN imprimé, sinon par un mot de son nom. */
export const instrumentInLabel = <T extends TradeInstrument>(
	label: string,
	candidates: ReadonlyArray<T>,
	excludedTexts: ReadonlyArray<string> = []
): T | null => {
	const code = CODE_PATTERN.exec(label)?.[1];
	if (code) {
		return candidates.find((instrument) => instrument.isin === code) ?? null;
	}
	return matchInstrumentByLabel(label, candidates, excludedTexts);
};
