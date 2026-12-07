import 'server-only';
import {parseAmountText} from '@core/documents/amounts';
import type {PdfLine, PdfTextItem} from '@server/documents/pdf-text';

/**
 * Jetons positionnés d'une ligne de PDF, communs à tous les formats : le lecteur unique ne connaît aucune banque,
 * il reconnaît des dates, des montants et des mots-clés, puis les range par colonne d'après leur position.
 */

/** Texte comparable : majuscules sans accents ni apostrophes typographiques. */
export const normalize = (text: string): string =>
	text
		.normalize('NFD')
		.replace(/[̀-ͯ]/g, '')
		.replace(/[’‘]/g, "'")
		.toUpperCase();

const MONTHS: ReadonlyArray<[RegExp, number]> = [
	[/^JANV?/, 1],
	[/^FEVR?|^FEB/, 2],
	[/^MARS?|^MAR/, 3],
	[/^AVR|^APR/, 4],
	[/^MAI|^MAY/, 5],
	[/^JUIN|^JUNE?/, 6],
	[/^JUIL|^JULY?/, 7],
	[/^AOUT|^AUG/, 8],
	[/^SEPT?/, 9],
	[/^OCT/, 10],
	[/^NOV/, 11],
	[/^DEC/, 12],
];

/** Numéro de mois d'un nom de mois (« févr. », « JUIN », « Sept »), `null` sinon. */
export const monthOf = (word: string): number | null => {
	const clean = normalize(word).replace(/\.$/, '');
	if (clean.length < 3 || clean.length > 9 || !/^[A-Z]+$/.test(clean)) {
		return null;
	}
	return MONTHS.find(([pattern]) => pattern.test(clean))?.[1] ?? null;
};

const pad = (value: number | string): string => String(value).padStart(2, '0');

const MONTH_WORD = String.raw`[A-Za-zÀ-ÿ]{3,9}\.?`;
const TEXT_DATE_RE = new RegExp(String.raw`(\d{1,2})(?:er)?\s+(${MONTH_WORD})\s+(\d{4})`, 'g');
const NUMERIC_DATE_RE = /(?<![\d,])(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?![\d,])/g;

/** Date complète lue dans un texte (`30/06/2024`, `01.12.2026`, `28/06/24`, `30 juin 2024`), `null` sinon. */
export const parseAnyDate = (text: string): string | null => dateMatches(text)[0]?.iso ?? null;

/** Toutes les dates complètes d'un texte, dans l'ordre, avec leur position dans le texte. */
export const dateMatches = (
	text: string
): Array<{iso: string; index: number; length: number}> => {
	const found: Array<{iso: string; index: number; length: number}> = [];
	for (const match of text.matchAll(NUMERIC_DATE_RE)) {
		const [raw, day = '', month = '', year = ''] = match;
		const fullYear = year.length === 2 ? `20${year}` : year;
		if (Number(month) >= 1 && Number(month) <= 12 && Number(day) >= 1 && Number(day) <= 31) {
			found.push({iso: `${fullYear}-${pad(month)}-${pad(day)}`, index: match.index, length: raw.length});
		}
	}
	for (const match of text.matchAll(TEXT_DATE_RE)) {
		const [raw, day = '', word = '', year = ''] = match;
		const month = monthOf(word);
		if (month && Number(day) >= 1 && Number(day) <= 31) {
			found.push({iso: `${year}-${pad(month)}-${pad(day)}`, index: match.index, length: raw.length});
		}
	}
	return found.sort((a, b) => a.index - b.index);
};

/** Montant monétaire imprimé (deux décimales) : `1 025,69`, `1.333,91`, `-1,08`, `34,00 €`. */
const MONEY_RE = /(?<![\w,.])[-+]?\d{1,3}(?:[  .]\d{3})*,\d{2}(?![\d\w])|(?<![\w,.])[-+]?\d+,\d{2}(?![\d\w])/g;
/** Nombre quelconque (quantité, cours à plusieurs décimales, entier) isolé dans le texte. */
const NUMBER_RE = /(?<![\w,.\-/])[-+]?\d{1,3}(?:[  .]\d{3})+(?:,\d+)?(?![\w,./])|(?<![\w,.\-/])[-+]?\d+(?:,\d+)?(?![\w,./])/g;

export interface Token {
	readonly text: string;
	readonly x: number;
	readonly endX: number;
	/** Centre horizontal : compare un montant aligné à gauche, à droite ou centré à son en-tête de colonne */
	readonly center: number;
}

export interface NumberToken extends Token {
	/** Valeur décimale (`64.57`, `0.034473`, `2`) */
	readonly value: number;
	/** Centimes si le nombre est un montant à deux décimales, `null` sinon */
	readonly cents: number | null;
}

/** Position approchée d'un morceau de texte dans son élément (largeur proportionnelle au nombre de caractères). */
const slice = (item: PdfTextItem, index: number, length: number, text: string): Token => {
	const width = item.endX - item.x;
	const size = Math.max(item.text.length, 1);
	const x = item.x + (width * index) / size;
	const endX = item.x + (width * (index + length)) / size;
	return {text, x, endX, center: (x + endX) / 2};
};

/** Décimal d'un nombre imprimé à la française (virgule décimale, espaces ou points de milliers). */
export const decimalOf = (text: string): number => {
	const clean = text.replace(/[  ]/g, '');
	if (clean.includes(',')) {
		return Number(clean.replace(/\./g, '').replace(',', '.'));
	}
	return /^[-+]?\d{1,3}(\.\d{3})+$/.test(clean) ? Number(clean.replace(/\./g, '')) : Number(clean);
};

/** Nombres d'une ligne (dates et identifiants exclus), de gauche à droite. */
export const numbersOf = (line: PdfLine): Array<NumberToken> =>
	line.items.flatMap((item) => {
		const masked = maskDates(item.text);
		return [...masked.matchAll(NUMBER_RE)].map((match) => {
			const token = slice(item, match.index, match[0].length, match[0]);
			const isMoney = /,\d{2}$/.test(match[0]);
			return {
				...token,
				value: decimalOf(match[0]),
				cents: isMoney ? parseAmountText(match[0]) : null,
			};
		});
	});

/** Montants monétaires (deux décimales) d'une ligne, de gauche à droite. */
export const moneyOf = (line: PdfLine): Array<NumberToken> =>
	line.items.flatMap((item) => {
		const masked = maskDates(item.text);
		return [...masked.matchAll(MONEY_RE)].map((match) => ({
			...slice(item, match.index, match[0].length, match[0]),
			value: decimalOf(match[0]),
			cents: parseAmountText(match[0]),
		}));
	});

/** Remplace les dates par des espaces (même longueur) pour qu'elles ne soient pas lues comme des nombres. */
const maskDates = (text: string): string => {
	let masked = text;
	for (const match of dateMatches(text)) {
		masked =
			masked.slice(0, match.index) + ' '.repeat(match.length) + masked.slice(match.index + match.length);
	}
	return masked.replace(/(?<!\d)\d{1,2}[./]\d{1,2}(?![\d,./])/g, (found) => ' '.repeat(found.length));
};

/** Texte d'une ligne sans ses nombres ni ses dates. */
export const wordsOf = (text: string): string =>
	maskDates(text)
		.replace(NUMBER_RE, ' ')
		.replace(/\s+/g, ' ')
		.trim();

/** Validation d'un code ISIN par sa clé de contrôle (algorithme de Luhn sur les chiffres convertis). */
export const isValidIsin = (isin: string): boolean => {
	if (!/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(isin)) {
		return false;
	}
	const digits = [...isin]
		.map((char) => (/\d/.test(char) ? char : String(char.charCodeAt(0) - 55)))
		.join('');
	let sum = 0;
	for (let i = 0; i < digits.length; i++) {
		let digit = Number(digits[digits.length - 1 - i]);
		if (i % 2 === 1) {
			digit *= 2;
			if (digit > 9) {
				digit -= 9;
			}
		}
		sum += digit;
	}
	return sum % 10 === 0;
};

/** Premier ISIN valide d'un texte. */
export const isinOf = (text: string): string | null =>
	[...text.matchAll(/\b[A-Z]{2}[A-Z0-9]{9}\d\b/g)].map((match) => match[0]).find(isValidIsin) ?? null;

/** Validation d'un IBAN par sa clé (modulo 97). */
export const isValidIban = (iban: string): boolean => {
	if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) {
		return false;
	}
	const rearranged = `${iban.slice(4)}${iban.slice(0, 4)}`.replace(/[A-Z]/g, (char) =>
		String(char.charCodeAt(0) - 55)
	);
	let remainder = 0;
	for (const digit of rearranged) {
		remainder = (remainder * 10 + Number(digit)) % 97;
	}
	return remainder === 1;
};

/** Premier IBAN valide d'un texte (espaces tolérés). */
export const ibanOf = (text: string): string | null => {
	for (const match of text.matchAll(/\b([A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?)\b/g)) {
		const candidate = (match[1] ?? '').replace(/ /g, '');
		if (isValidIban(candidate)) {
			return candidate;
		}
	}
	return null;
};
