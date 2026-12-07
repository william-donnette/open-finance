import 'server-only';
import type {ExtractedTransaction, StatementExtraction} from '@core/documents/extraction';
import type {AssetClassCode, Envelope} from '@core/interfaces/finance';
import type {PdfLine, PdfPage} from '@server/documents/pdf-text';
import {accountNumberOf, holderOf, institutionOf} from './identity';
import {dateMatches, ibanOf, moneyOf, normalize, type NumberToken} from './tokens';

/**
 * Lecteur générique de relevés présentés en fil d'activité chronologique (exports web imprimés en PDF,
 * portefeuilles de prêts participatifs sans colonnes tabulaires). Chaque bloc daté est lu entre deux dates
 * consécutives en traversant les sauts de page, puis rapproché des totaux récapitulatifs s'ils figurent en tête.
 */

const TIME_RE = /^\d{2}:\d{2}$/;
const PAGE_COUNTER_RE = /\b\d+\s*\/\s*\d+\b|\bPAGE\s+\d+(?:\s+(?:SUR|OF|DE)\s+\d+)?\b/g;
const LEGAL_START_RE = /^(?:REGULATORY INFORMATION|INFORMATIONS? REGLEMENTAIRES?|MENTIONS LEGALES|POUR LES INVESTISSEURS)\b/;
const HEADER_SKIP_RE = /^(?:RETOUR AU |ACTIVITES? RECENTES?|DE LA DATE\b|A CE JOUR\b|TOUTES LES |EFFACER\b|FILTRER\b)/;

/** Signature comparable d'une ligne d'en-tête ou de pied de page (sans horodatage ni numéro de page). */
const marginSignature = (text: string): string =>
	normalize(text)
		.replace(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g, ' ')
		.replace(/\b\d{2}:\d{2}\b/g, ' ')
		.replace(PAGE_COUNTER_RE, ' ')
		.replace(/\s+/g, ' ')
		.trim();

/** Textes d'en-tête ou de pied répétés dans les marges externes (haut / bas) sur au moins deux pages. */
const repeatingMarginSignatures = (pages: ReadonlyArray<PdfPage>): Set<string> => {
	const counts = new Map<string, Set<number>>();
	for (const page of pages) {
		const edges = [page.lines[0], page.lines.at(-1)].filter(
			(line): line is PdfLine => Boolean(line && (line.y >= 798 || line.y <= 28))
		);
		for (const edge of edges) {
			const sig = marginSignature(edge.text);
			if (sig.length < 4 || /^\d{1,2}\s+[A-Z]+\.?\s+\d{4}$/.test(sig)) {
				continue;
			}
			const seen = counts.get(sig) ?? new Set<number>();
			seen.add(page.number);
			counts.set(sig, seen);
		}
	}
	return new Set([...counts.entries()].filter(([, seen]) => seen.size >= 2).map(([sig]) => sig));
};

/** Date isolée en début de bloc (« 25 nov. 2026 », « 16/09/2026 »), hors colonne de droite. */
const standaloneDateOf = (line: PdfLine): string | null => {
	const leftX = line.items[0]?.x ?? 0;
	if (leftX > 240) {
		return null;
	}
	const matches = dateMatches(line.text);
	if (matches.length !== 1) {
		return null;
	}
	const match = matches[0];
	if (!match) {
		return null;
	}
	const rest = `${line.text.slice(0, match.index)} ${line.text.slice(match.index + match.length)}`.trim();
	return rest === '' || TIME_RE.test(rest) ? match.iso : null;
};

interface FeedKpis {
	readonly availableCents: number | null;
	readonly investedCents: number | null;
	readonly totalValueCents: number | null;
}

/**
 * Lit les indicateurs récapitulatifs placés au-dessus du fil d'activité (valeur du compte, investi, disponible)
 * en appariant chaque montant avec le libellé situé juste en dessous (ou juste au-dessus) à abscisse voisine.
 */
const readFeedKpis = (introLines: ReadonlyArray<PdfLine>): FeedKpis => {
	let availableCents: number | null = null;
	let investedCents: number | null = null;
	let totalValueCents: number | null = null;

	const assign = (label: string, cents: number): void => {
		const norm = normalize(label);
		if (/\b(DISPONIBLE|SOLDE DISPONIBLE|LIQUIDITES|AVAILABLE|SOLDE)\b/.test(norm)) {
			availableCents = cents;
		} else if (/\b(INVESTI|INVESTED)\b/.test(norm)) {
			investedCents = cents;
		} else if (/\b(VALEUR DU COMPTE|VALEUR TOTALE|ACCOUNT VALUE)\b/.test(norm)) {
			totalValueCents = cents;
		}
	};

	for (let i = 0; i < introLines.length; i++) {
		const valueLine = introLines[i];
		if (!valueLine) {
			continue;
		}
		const values: ReadonlyArray<NumberToken> = moneyOf(valueLine);
		if (values.length === 0) {
			continue;
		}
		const neighborLines = [introLines[i + 1], introLines[i - 1]].filter((l): l is PdfLine =>
			Boolean(l && moneyOf(l).length === 0 && Math.abs(l.y - valueLine.y) <= 45)
		);
		for (const token of values) {
			if (token.cents === null) {
				continue;
			}
			let matchedLabel: string | null = null;
			let bestScore = 150;
			for (const candidateLine of neighborLines) {
				const dy = Math.abs(candidateLine.y - valueLine.y);
				for (const item of candidateLine.items) {
					const itemCenter = (item.x + item.endX) / 2;
					const dx = Math.abs(itemCenter - token.center);
					if (dx > 90) {
						continue;
					}
					const score = dy * 2 + dx;
					if (score < bestScore) {
						bestScore = score;
						matchedLabel = item.text;
					}
				}
			}
			if (matchedLabel) {
				assign(matchedLabel, token.cents);
			}
		}
	}

	return {availableCents, investedCents, totalValueCents};
};

interface RawFeedEntry {
	readonly date: string;
	readonly page: number;
	readonly lines: Array<PdfLine>;
}

const cleanSubject = (raw: string): string =>
	raw
		.replace(/^[:\s|·-]+/, '')
		.replace(/\s+/g, ' ')
		.trim();

const BREAKDOWN_START_RE = /\b(?:PRINCIPAL|CAPITAL|INTERETS?|INTEREST|TAXES?|PRELEVEMENTS?)\b/i;

/**
 * Découpe un bloc d'activité en une ou plusieurs opérations comptables :
 * lorsqu'un paiement détaille capital remboursé (« Principal ») et intérêts (« Intérêts » / « Taxes »),
 * le capital et le rendement net sont séparés pour que le remboursement de principal ne gonfle jamais les gains.
 */
const parseFeedEntry = (
	entry: RawFeedEntry
): Array<Omit<ExtractedTransaction, 'line'>> | null => {
	// Montant final du bloc : ligne monétaire isolée, alignée à droite ou seule sur sa ligne
	const amountIndex = entry.lines.findLastIndex((candidate) => {
		const amounts = moneyOf(candidate);
		if (amounts.length !== 1) {
			return false;
		}
		const firstX = candidate.items[0]?.x ?? 0;
		const stripped = candidate.text.replace(/[-+\d\s.,€EUR]/gi, '').trim();
		return firstX >= 320 || stripped === '';
	});
	if (amountIndex < 0) {
		return null;
	}
	const amountLine = entry.lines[amountIndex];
	const amountCents = amountLine ? (moneyOf(amountLine)[0]?.cents ?? null) : null;
	if (amountCents === null) {
		return null;
	}

	const bodyText = entry.lines
		.slice(0, amountIndex)
		.map((l) => l.text)
		.join(' ')
		.replace(/\s+/g, ' ')
		.trim();
	if (!bodyText) {
		return null;
	}

	const breakdownPos = normalize(bodyText).search(BREAKDOWN_START_RE);
	const titlePart = (breakdownPos >= 0 ? bodyText.slice(0, breakdownPos) : bodyText).trim();
	const breakdownPart = breakdownPos >= 0 ? bodyText.slice(breakdownPos).trim() : '';

	const normBreakdown = normalize(breakdownPart);
	const principalMatch = /PRINCIPAL[: \t]*([-+]?\d[\d .]*,\d{2})/.exec(normBreakdown);
	const interestMatch = /INTERETS?[: \t]*([-+]?\d[\d .]*,\d{2})/.exec(normBreakdown);
	const taxMatch = /(?:TAXES?|PRELEVEMENTS?)[: \t]*([-+]?\d[\d .]*,\d{2})/.exec(normBreakdown);

	const parseMoney = (raw: string | undefined): number | null => {
		if (!raw) {
			return null;
		}
		const token = moneyOf({y: 0, items: [{x: 0, endX: raw.length * 5, text: raw}], text: raw})[0];
		return token?.cents ?? null;
	};

	const principalCents = parseMoney(principalMatch?.[1]);
	const interestCents = parseMoney(interestMatch?.[1]);
	const taxCents = parseMoney(taxMatch?.[1]);

	const colon = titlePart.indexOf(':');
	const headVerb = colon >= 0 ? titlePart.slice(0, colon).trim() : titlePart;
	const subject = colon >= 0 ? cleanSubject(titlePart.slice(colon + 1)) : '';
	const normVerb = normalize(headVerb);

	// Cas avec ventilation capital / intérêts (paiement de prêt participatif)
	if (principalCents !== null || interestCents !== null) {
		const target = subject || cleanSubject(titlePart);
		const breakdownParts = [
			principalCents !== null ? `Principal ${(principalCents / 100).toFixed(2).replace('.', ',')} €` : null,
			interestCents !== null ? `Intérêts ${(interestCents / 100).toFixed(2).replace('.', ',')} €` : null,
			taxCents !== null ? `Taxes ${(taxCents / 100).toFixed(2).replace('.', ',')} €` : null,
		].filter(Boolean);
		const details = breakdownParts.length > 0 ? breakdownParts.join(' · ') : null;

		if (principalCents !== null) {
			const netInterestCents = amountCents - principalCents;
			const out: Array<Omit<ExtractedTransaction, 'line'>> = [];
			if (principalCents !== 0) {
				out.push({
					date: entry.date,
					valueDate: entry.date,
					label: target ? `Remboursement capital · ${target}` : 'Remboursement capital',
					details: netInterestCents === 0 ? details : null,
					amountCents: netInterestCents === 0 ? amountCents : principalCents,
					page: entry.page,
				});
			}
			if (netInterestCents !== 0 || out.length === 0) {
				out.push({
					date: entry.date,
					valueDate: entry.date,
					label: target ? `Intérêts nets · ${target}` : 'Intérêts nets',
					details,
					amountCents: principalCents === 0 ? amountCents : netInterestCents,
					page: entry.page,
				});
			}
			return out;
		}
		return [
			{
				date: entry.date,
				valueDate: entry.date,
				label: target ? `Intérêts nets · ${target}` : 'Intérêts nets',
				details,
				amountCents,
				page: entry.page,
			},
		];
	}

	if (/INVESTISSEMENT/.test(normVerb) && subject) {
		return [
			{
				date: entry.date,
				valueDate: entry.date,
				label: `Investissement projet · ${subject}`,
				details: null,
				amountCents,
				page: entry.page,
			},
		];
	}

	const label = subject ? `${headVerb} · ${subject}` : headVerb;
	return [
		{
			date: entry.date,
			valueDate: entry.date,
			label,
			details: null,
			amountCents,
			page: entry.page,
		},
	];
};

const companionSpecOf = (
	text: string,
	investedCents: number
): {readonly label: string; readonly assetClass: AssetClassCode; readonly envelope: Envelope; readonly valueCents: number} => {
	const norm = normalize(text);
	if (/\bCROWDLENDING\b|\bOCTOBER\b/.test(norm)) {
		return {label: 'Crowdlending', assetClass: 'crowdlending', envelope: 'crowdlending', valueCents: investedCents};
	}
	if (/\bCROWDFUNDING\b|\bLA PREMIERE BRIQUE\b/.test(norm)) {
		return {label: 'Crowdfunding', assetClass: 'crowdfunding', envelope: 'crowdfunding', valueCents: investedCents};
	}
	return {label: 'Crowdlending', assetClass: 'crowdlending', envelope: 'crowdlending', valueCents: investedCents};
};

/**
 * Lit un document présenté en fil chronologique d'opérations datées (sans en-tête de tableau) ;
 * `null` si moins de trois blocs datés comportant un montant sont reconnus.
 */
export const readActivityFeed = (pages: ReadonlyArray<PdfPage>): StatementExtraction | null => {
	if (pages.length === 0) {
		return null;
	}
	const marginSigs = repeatingMarginSignatures(pages);
	const bodyLines: Array<{page: number; line: PdfLine}> = [];
	let reachedLegal = false;

	for (const page of pages) {
		if (reachedLegal) {
			break;
		}
		for (const line of page.lines) {
			if (marginSigs.has(marginSignature(line.text))) {
				continue;
			}
			if (LEGAL_START_RE.test(normalize(line.text).trim())) {
				reachedLegal = true;
				break;
			}
			bodyLines.push({page: page.number, line});
		}
	}

	const firstDateIndex = bodyLines.findIndex((item) => standaloneDateOf(item.line) !== null);
	if (firstDateIndex < 0) {
		return null;
	}

	const introLines = bodyLines.slice(0, firstDateIndex).map((item) => item.line);
	const kpis = readFeedKpis(introLines);

	const entries: Array<RawFeedEntry> = [];
	let current: RawFeedEntry | null = null;
	for (const {page, line} of bodyLines.slice(firstDateIndex)) {
		const date = standaloneDateOf(line);
		if (date) {
			if (current) {
				entries.push(current);
			}
			current = {date, page, lines: []};
			continue;
		}
		if (!current) {
			continue;
		}
		const trimmed = line.text.trim();
		if (current.lines.length === 0 && TIME_RE.test(trimmed)) {
			continue;
		}
		if (HEADER_SKIP_RE.test(normalize(trimmed))) {
			continue;
		}
		current.lines.push(line);
	}
	if (current) {
		entries.push(current);
	}

	const parsedGroups = entries.map(parseFeedEntry).filter((group): group is NonNullable<typeof group> => group !== null && group.length > 0);
	if (parsedGroups.length < 3) {
		return null;
	}

	// Le fil d'activité web est souvent imprimé du plus récent au plus ancien : on le remet dans l'ordre chronologique
	const isReverse =
		entries.length >= 2 && (entries[0]?.date ?? '') > (entries[entries.length - 1]?.date ?? '');
	const orderedGroups = isReverse ? [...parsedGroups].reverse() : parsedGroups;
	const transactions: Array<ExtractedTransaction> = orderedGroups
		.flat()
		.map((item, index) => ({...item, line: index + 1}));

	const allText = pages.flatMap((page) => page.lines.map((line) => line.text)).join('\n');
	const dates = transactions.map((t) => t.date).sort((a, b) => a.localeCompare(b));
	const periodStart = dates[0] ?? '';
	const periodEnd = dates[dates.length - 1] ?? periodStart;
	const netFlowCents = transactions.reduce((sum, t) => sum + t.amountCents, 0);

	// Rapprochement exact : si le solde disponible imprimé égale la somme des mouvements depuis l'ouverture à 0 €
	const reconciled = kpis.availableCents !== null && kpis.availableCents === netFlowCents;
	const companionBalance =
		kpis.investedCents !== null && kpis.investedCents > 0
			? companionSpecOf(allText, kpis.investedCents)
			: null;

	return {
		kind: 'releve',
		documentType: 'releve_compte',
		institution: institutionOf(pages),
		account: {
			iban: ibanOf(allText),
			number: accountNumberOf(allText),
			label: companionBalance ? 'Disponible' : null,
			holder: holderOf(pages),
		},
		currency: 'EUR',
		periodStart,
		periodEnd,
		openingBalanceCents: reconciled ? 0 : null,
		closingBalanceCents: reconciled ? kpis.availableCents : null,
		printedDebitCents: null,
		printedCreditCents: null,
		transactions,
		...(companionBalance ? {companionBalance} : {}),
	};
};
