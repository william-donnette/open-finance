import 'server-only';
import type {BalanceExtraction, ExtractedPocket, ExtractedPosition} from '@core/documents/extraction';
import type {AssetClassCode, Envelope, InstrumentKind} from '@core/interfaces/finance';
import type {PdfLine, PdfPage} from '@server/documents/pdf-text';
import {accountNumberOf, institutionOf} from './identity';
import {dateMatches, isinOf, moneyOf, normalize, numbersOf, wordsOf, type NumberToken} from './tokens';

/**
 * Lecteur générique de portefeuilles (relevé de titres, état de patrimoine), quel que soit l'établissement.
 * Une position est une ligne où figurent une quantité, un cours et une valeur tels que quantité × cours = valeur
 * (aux arrondis d'impression près) : cette égalité, vérifiée par le code, fait office de reconnaissance.
 */

type Group = 'titres' | 'crypto' | 'non_cote' | 'especes' | 'obligations';

interface PocketKind {
	readonly group: Group;
	readonly assetClass: AssetClassCode;
	readonly envelope: Envelope;
}

/** Nature d'une poche ou d'une section d'après son intitulé. */
const pocketKindOf = (label: string): PocketKind | null => {
	const text = normalize(label);
	if (/CRYPTO/.test(text)) {
		return {group: 'crypto', assetClass: 'cryptomonnaies', envelope: 'crypto'};
	}
	if (/NON COTE|PRIVATE/.test(text)) {
		return {group: 'non_cote', assetClass: 'private_equity', envelope: 'cto'};
	}
	if (/ESPECES|LIQUIDITES|\bCASH\b|COMPTE COURANT/.test(text)) {
		return {group: 'especes', assetClass: 'comptes_courants', envelope: 'courant'};
	}
	if (/OBLIGATION/.test(text)) {
		return {group: 'obligations', assetClass: 'obligations', envelope: 'cto'};
	}
	if (/ASSURANCE[- ]VIE/.test(text)) {
		return {group: 'titres', assetClass: 'assurances_vie', envelope: 'assurance_vie'};
	}
	if (/CROWDLENDING/.test(text)) {
		return {group: 'non_cote', assetClass: 'crowdlending', envelope: 'crowdlending'};
	}
	if (/CROWDFUNDING/.test(text)) {
		return {group: 'non_cote', assetClass: 'crowdfunding', envelope: 'crowdfunding'};
	}
	if (/PEA/.test(text)) {
		return {group: 'titres', assetClass: 'actions', envelope: 'pea'};
	}
	if (/TITRES|ACTIONS|PORTEFEUILLE|BOURSE|ETF|PLAN D'EPARGNE|FONDS/.test(text)) {
		return {group: 'titres', assetClass: 'actions', envelope: 'cto'};
	}
	return null;
};

const ETF_RE = /\bETF\b|UCITS|\bUC\.?\s?(?:ETF|ACC|DIST)\b|\((ACC|DIST)\)|MSCI|S&P|\bINDEX\b|ISHARES|XTRACKERS|AMUNDI|LYXOR|VANGUARD|SPDR|TRACKER|INVESCO|WISDOMTREE|VANECK/;
const FUND_RE = /SICAV|\bFCP\b|OPCVM|\bFONDS\b/;
const UNIT_RE = /(?<!\p{L})(PI[EÈ]CES?|PARTS?|TITRES?|UNITS?|SHARES?|ISIN)(?!\p{L}):?/giu;

const kindOf = (group: Group | null, text: string, isin: string | null, symbol: string | null): InstrumentKind => {
	const normalized = normalize(text);
	if (group === 'crypto' || (symbol && !isin)) {
		return 'crypto';
	}
	if (group === 'non_cote') {
		return 'non_cote';
	}
	if (group === 'obligations') {
		return 'obligation';
	}
	if (ETF_RE.test(normalized)) {
		return 'etf';
	}
	return FUND_RE.test(normalized) ? 'fonds' : 'action';
};

/**
 * Quantité, cours et valeur d'une ligne : meilleur triplet `(a < b < c)` où |q × c − v| reste dans l'erreur
 * d'arrondi tout en privilégiant l'écart relatif le plus faible et des colonnes contiguës (pour ignorer un
 * nombre intégré au libellé, comme « S&P 500 »).
 */
const tripleOf = (
	numbers: ReadonlyArray<NumberToken>
): {quantity: NumberToken; price: NumberToken; value: NumberToken; valueIndex: number} | null => {
	let best: {quantity: NumberToken; price: NumberToken; value: NumberToken; valueIndex: number; score: number} | null = null;
	for (let a = 0; a < numbers.length; a++) {
		for (let b = a + 1; b < numbers.length; b++) {
			for (let c = b + 1; c < numbers.length; c++) {
				const [quantity, price, value] = [numbers[a], numbers[b], numbers[c]];
				if (!quantity || !price || !value || value.cents === null) {
					continue;
				}
				if (quantity.value <= 0 || price.value <= 0 || value.value <= 0) {
					continue;
				}
				const diff = Math.abs(quantity.value * price.value - value.value);
				const tolerance = Math.min(quantity.value * 0.005 + 0.006 + value.value * 0.001, value.value * 0.1 + 0.05);
				if (diff > tolerance) {
					continue;
				}
				const score = diff / value.value + (b === a + 1 && c === b + 1 ? 0 : 0.01);
				if (!best || score < best.score - 1e-6) {
					best = {quantity, price, value, valueIndex: c, score};
				}
			}
		}
	}
	return best ? {quantity: best.quantity, price: best.price, value: best.value, valueIndex: best.valueIndex} : null;
};

const isHeading = (line: PdfLine): boolean =>
	moneyOf(line).length === 0 && line.text.length <= 40 && !line.text.includes('.') && pocketKindOf(line.text) !== null;

/** Date de valorisation : « au 30 juin 2024 », « au 01.12.2026 » ; sinon la première date du document. */
const valuationDateOf = (lines: ReadonlyArray<PdfLine>): string | null => {
	for (const line of lines) {
		const at = /\bau\s+/i.exec(line.text);
		if (at) {
			const date = dateMatches(line.text.slice(at.index))[0];
			if (date) {
				return date.iso;
			}
		}
	}
	for (const line of lines) {
		const date = dateMatches(line.text)[0];
		if (date) {
			return date.iso;
		}
	}
	return null;
};

const ACCOUNT_LABELS: ReadonlyArray<[RegExp, string]> = [
	[/PEA[- ]PME/, 'PEA-PME'],
	[/\bPEA\b/, 'PEA'],
	[/ASSURANCE[- ]VIE/, 'Assurance vie'],
	[/CROWDLENDING/, 'Crowdlending'],
	[/CROWDFUNDING/, 'Crowdfunding'],
	[/\bPER\b|PLAN D'EPARGNE RETRAITE/, 'PER'],
	[/COMPTE[- ]TITRES|\bCTO\b/, 'Compte-titres'],
];

interface DraftPosition extends ExtractedPosition {
	readonly group: Group | null;
}

/** Résumé de poches : lignes « intitulé | montant » consécutives terminées par un TOTAL égal à leur somme. */
const pocketSummaryOf = (lines: ReadonlyArray<PdfLine>): {rows: Array<{label: string; valueCents: number}>; totalCents: number} | null => {
	for (let index = 0; index < lines.length; index++) {
		const line = lines[index];
		const total = line ? moneyOf(line).at(0) : undefined;
		if (!line || !total || total.cents === null || !/^TOTAL\b/.test(normalize(line.text).trim())) {
			continue;
		}
		const rows: Array<{label: string; valueCents: number}> = [];
		for (let back = index - 1; back >= 0; back--) {
			const row = lines[back];
			const amounts = row ? moneyOf(row) : [];
			const label = row ? wordsOf(row.text).replace(/\|/g, '').trim() : '';
			if (!row || amounts.length !== 1 || !label || amounts[0]?.cents === null) {
				break;
			}
			rows.unshift({label, valueCents: amounts[0]?.cents ?? 0});
		}
		// Un état vide (aucune poche, total nul) reste un état de patrimoine valide
		const empty = rows.length === 0 && total.cents === 0;
		if (empty || (rows.length >= 2 && rows.reduce((sum, row) => sum + row.valueCents, 0) === total.cents)) {
			return {rows, totalCents: total.cents};
		}
	}
	return null;
};

/** Lecture d'un portefeuille ; `null` si le document ne contient aucune position ni résumé de poches. */
export const readPortfolioTable = (pages: ReadonlyArray<PdfPage>): BalanceExtraction | null => {
	const lines = pages.flatMap((page) => page.lines);
	const summary = pocketSummaryOf(lines);
	const positions: Array<DraftPosition> = [];
	let group: Group | null = null;
	let costCenter: number | null = null;

	const tripleLines = new Set(
		lines.filter((candidate) => {
			const nums = numbersOf(candidate);
			return nums.length >= 3 && !/^TOTAL\b/.test(normalize(candidate.text).trim()) && tripleOf(nums) !== null;
		})
	);

	lines.forEach((line, index) => {
		const header = line.items.find((item) => /REVIENT/.test(normalize(item.text)));
		if (header && positions.length === 0) {
			costCenter = (header.x + header.endX) / 2;
		}
		const numbers = numbersOf(line);
		const triple = tripleLines.has(line) ? tripleOf(numbers) : null;
		if (!triple) {
			if (isHeading(line)) {
				group = pocketKindOf(line.text)?.group ?? group;
			}
			return;
		}
		const ownIsin = isinOf(line.text);
		// Lignes de description qui suivent (ISIN, code de la cryptomonnaie), sans déborder sur le nom du titre suivant
		const following: Array<PdfLine> = [];
		for (let offset = 1; offset <= 4; offset++) {
			const nextLine = lines[index + offset];
			if (!nextLine || tripleLines.has(nextLine) || isHeading(nextLine)) {
				break;
			}
			const nextIsin = isinOf(nextLine.text);
			if (ownIsin && nextIsin && nextIsin !== ownIsin) {
				break;
			}
			const afterNext = lines[index + offset + 1];
			if (afterNext && tripleLines.has(afterNext) && !wordsOf(afterNext.text.replace(isinOf(afterNext.text) ?? '\u0000', ' ')).trim()) {
				break;
			}
			following.push(nextLine);
		}
		const isin = ownIsin ?? following.map((next) => isinOf(next.text)).find(Boolean) ?? null;
		const symbolText = following[0]?.items[0]?.text.trim() ?? '';
		const symbol = !isin && /^[A-Z0-9]{2,6}$/.test(symbolText) ? symbolText : null;
		const inline = wordsOf(line.text.replace(isin ?? '\u0000', ' '))
			.replace(UNIT_RE, ' ')
			.replace(/[|¾*]/g, ' ')
			.replace(/\s+/g, ' ')
			.trim();
		// Libellé long imprimé autour de la position : début sur la ligne au-dessus, suite sur la ligne en dessous
		const isNameLine = (candidate: PdfLine | undefined): candidate is PdfLine =>
			!!candidate &&
			moneyOf(candidate).length === 0 &&
			!isinOf(candidate.text) &&
			dateMatches(candidate.text).length === 0 &&
			candidate.text.length <= 60;
		const clean = (text: string): string => text.replace(/[|¾*]/g, ' ').replace(/\s+/g, ' ').trim();
		const previous = lines[index - 1];
		const above = !inline && isNameLine(previous) ? clean(previous.text) : '';
		const next = following[0];
		const below = above && !symbol && isNameLine(next) ? clean(next.text) : '';
		const name = inline || [above, below].filter(Boolean).join(' ');
		const center = costCenter;
		const cost =
			center === null
				? null
				: // Colonne du prix de revient : le nombre le plus proche de son en-tête (pas le premier venu : poids en %)
					(numbers
						.slice(triple.valueIndex + 1)
						.filter((token) => Math.abs(token.center - center) <= 40)
						.sort((a, b) => Math.abs(a.center - center) - Math.abs(b.center - center))[0] ?? null);
		const description = [line.text, ...following.map((next) => next.text)].join(' ');
		positions.push({
			name: name || isin || symbol || 'Titre',
			isin,
			symbol,
			kind: kindOf(group, `${name} ${description}`, isin, symbol),
			quantity: triple.quantity.value,
			unitPrice: triple.price.value,
			valueCents: triple.value.cents ?? 0,
			unitCost: cost && cost.value > 0 ? cost.value : null,
			group,
		});
	});

	if (positions.length === 0 && !summary) {
		return null;
	}
	const date = valuationDateOf(lines);
	if (!date) {
		return null;
	}
	const strip = (draft: DraftPosition): ExtractedPosition => ({
		name: draft.name,
		isin: draft.isin,
		symbol: draft.symbol,
		kind: draft.kind,
		quantity: draft.quantity,
		unitPrice: draft.unitPrice,
		valueCents: draft.valueCents,
		unitCost: draft.unitCost,
	});
	// Intitulé du compte : d'abord les lignes qui le nomment (« Votre compte PEA N° … »), pas les mentions légales
	const firstLines = (pages[0]?.lines ?? []).map((line) => normalize(line.text));
	const accountLabel = (
		ACCOUNT_LABELS.find(([pattern]) =>
			firstLines.some((text) => /COMPTE|CONTRAT/.test(text) && pattern.test(text))
		) ?? ACCOUNT_LABELS.find(([pattern]) => firstLines.some((text) => pattern.test(text)))
	)?.[1];
	const allText = lines.map((line) => line.text).join('\n');
	let pockets: Array<ExtractedPocket> | undefined;
	let balanceCents: number;
	const hasEmptySummary = summary !== null && summary.rows.length === 0 && summary.totalCents === 0 && positions.length === 0;
	if (summary && !hasEmptySummary) {
		pockets = summary.rows.map((row) => {
			const kind = pocketKindOf(row.label) ?? {group: 'titres', assetClass: 'actions', envelope: 'cto'};
			return {
				label: row.label,
				assetClass: kind.assetClass,
				envelope: kind.envelope,
				valueCents: row.valueCents,
				positions: positions.filter((position) => position.group === kind.group).map(strip),
			};
		});
		balanceCents = summary.totalCents;
	} else {
		const totalLine = lines.find((line) => /^TOTAL\b/.test(normalize(line.text).trim()) && moneyOf(line).length > 0);
		balanceCents = totalLine
			? (moneyOf(totalLine)[0]?.cents ?? 0)
			: positions.reduce((sum, position) => sum + position.valueCents, 0);
	}
	const components = pockets
		? pockets.map((pocket) => ({label: pocket.label, valueCents: pocket.valueCents}))
		: hasEmptySummary
			? [{label: 'Portefeuille', valueCents: 0}]
			: positions.map((position) => ({label: position.name, valueCents: position.valueCents}));
	return {
		kind: 'solde',
		documentType: 'releve_titres',
		institution: institutionOf(pages),
		account: {
			iban: null,
			number: accountNumberOf(allText),
			label: pockets ? 'Patrimoine' : (accountLabel ?? 'Portefeuille'),
			holder: null,
		},
		currency: 'EUR',
		date,
		balanceCents,
		components,
		...(pockets ? {pockets} : {positions: positions.map(strip)}),
		transactions: [],
	};
};
