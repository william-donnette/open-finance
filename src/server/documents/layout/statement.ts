import 'server-only';
import type {ExtractedTransaction, StatementExtraction} from '@core/documents/extraction';
import type {PdfLine, PdfPage} from '@server/documents/pdf-text';
import {accountNumberOf, holderOf, institutionOf} from './identity';
import {dateMatches, ibanOf, monthOf, moneyOf, normalize, numbersOf, type NumberToken} from './tokens';

/**
 * Lecteur générique de relevés d'opérations, quel que soit l'établissement :
 * 1. repère l'en-tête du tableau (« Date » puis Débit/Crédit, Entrée/Sortie, Montant ou Solde) et la position de ses colonnes ;
 * 2. range chaque montant dans la colonne la plus proche (le sens vient de la colonne, jamais d'une interprétation) ;
 * 3. assemble la date de chaque opération, même éclatée sur plusieurs lignes (jour, mois, année) ;
 * 4. lit soldes initial et final et totaux imprimés, pour le contrôle au centime qui suit.
 */

type ColumnKind = 'debit' | 'credit' | 'balance' | 'amount';

interface Column {
	readonly kind: ColumnKind;
	readonly center: number;
}

interface Table {
	readonly columns: ReadonlyArray<Column>;
	/** Bord droit de la colonne des dates d'opération */
	readonly dateLimit: number;
	/** Fin de la zone du libellé (avant la première colonne de montants) */
	readonly labelEnd: number;
	/** Nature des colonnes : un tableau d'une autre nature (récapitulatif de fonds) n'est pas un tableau d'opérations */
	readonly signature: string;
}

/** Distance maximale entre un montant et le centre de son en-tête de colonne. */
const COLUMN_DISTANCE = 60;

const columnKindOf = (text: string): ColumnKind | null => {
	const word = normalize(text).trim();
	if (/^(DEBITS?|SORTIES?|DEPENSES?|RETRAITS?)\b/.test(word)) {
		return 'debit';
	}
	if (/^(CREDITS?|ENTREES?|RECETTES?|VERSEMENTS?)\b/.test(word)) {
		return 'credit';
	}
	if (/^SOLDE$/.test(word)) {
		return 'balance';
	}
	if (/^MONTANT/.test(word)) {
		return 'amount';
	}
	return null;
};

const isDateHeader = (text: string): boolean =>
	/^DATE( D'OPERATION| OPERATION| OPE\.?)?$/.test(normalize(text).trim());

/** En-tête d'un bloc récapitulatif RIB/TAEG (et non du tableau des opérations). */
const METADATA_HEADER_RE = /\bTAEG\b|\bCL[EÉ] RIB\b|\bMONTANT DA\b|\bGUICHET\b/;

/** En-tête de tableau d'opérations sur la ligne `index` (ses libellés de colonnes peuvent déborder d'une ligne). */
const tableAt = (lines: ReadonlyArray<PdfLine>, index: number): Table | null => {
	const line = lines[index];
	// La colonne des dates ouvre le tableau : « DATE » est le premier intitulé de la ligne
	const dateItem = line?.items[0] && isDateHeader(line.items[0].text) ? line.items[0] : undefined;
	if (!line || !dateItem) {
		return null;
	}
	const rawWindow = [lines[index - 1], line, lines[index + 1]].filter(
		(candidate): candidate is PdfLine => Boolean(candidate)
	);
	if (METADATA_HEADER_RE.test(normalize(rawWindow.map((candidate) => candidate.text).join(' ')))) {
		return null;
	}
	// Les lignes d'en-tête qui débordent au-dessus ou en dessous ne contiennent ni montant ni date (évite d'inclure « SOLDE AU … »)
	const headerLines = rawWindow.filter(
		(candidate) =>
			candidate === line || (moneyOf(candidate).length === 0 && dateMatches(candidate.text).length === 0)
	);
	const columns = headerLines
		.flatMap((candidate) => candidate.items)
		.flatMap((item) => {
			const kind = columnKindOf(item.text);
			return kind ? [{kind, center: (item.x + item.endX) / 2}] : [];
		});
	if (!columns.some((column) => column.kind !== 'balance')) {
		return null;
	}
	const next = line.items.find((item) => item.x > dateItem.x + 1);
	const dateLimit = Math.min(dateItem.x + 28, next ? next.x - 2 : Infinity);
	const firstAmount = Math.min(...columns.map((column) => column.center));
	return {
		columns,
		dateLimit,
		labelEnd: firstAmount - 40,
		signature: [...new Set(columns.map((column) => column.kind))].sort((a, b) => a.localeCompare(b)).join(','),
	};
};

/** En-tête d'un autre tableau (sans date : aperçu de solde, fonds monétaire…) : il clôt le tableau d'opérations. */
const isOtherHeader = (line: PdfLine): boolean =>
	line.items.length >= 2 &&
	numbersOf(line).length === 0 &&
	line.items.every((item) => item.text === item.text.toUpperCase()) &&
	line.items.some((item) => /SOLDE|QUANTITE|VALEUR|PRIX|MONTANT|DEBIT|CREDIT|ISIN/.test(normalize(item.text)));

const nearestColumn = (token: NumberToken, table: Table): Column | null => {
	let best: Column | null = null;
	for (const column of table.columns) {
		const distance = Math.abs(column.center - token.center);
		if (distance <= COLUMN_DISTANCE && (!best || distance < Math.abs(best.center - token.center))) {
			best = column;
		}
	}
	return best;
};

/** Parties de date lues dans la colonne des dates (date complète, `JJ/MM`, jour seul, mois en lettres, année). */
interface DateParts {
	iso?: string;
	day?: number;
	month?: number;
	year?: number;
}

const datePartsOf = (line: PdfLine, table: Table): DateParts => {
	const parts: DateParts = {};
	for (const item of line.items.filter((candidate) => candidate.x < table.dateLimit)) {
		const text = item.text.trim();
		const full = dateMatches(text)[0];
		if (full) {
			parts.iso = full.iso;
			continue;
		}
		// Morceaux d'une date éclatée : « 13 », « févr. », « 2024 », « 01 avr. », « 04/06 »
		for (const word of text.split(/\s+/)) {
			const dayMonth = /^(\d{1,2})[./](\d{1,2})$/.exec(word);
			const month = monthOf(word);
			if (dayMonth) {
				parts.day = Number(dayMonth[1]);
				parts.month = Number(dayMonth[2]);
			} else if (/^\d{1,2}$/.test(word)) {
				parts.day = Number(word);
			} else if (/^\d{4}$/.test(word)) {
				parts.year = Number(word);
			} else if (month) {
				parts.month = month;
			}
		}
	}
	return parts;
};

const startsDate = (parts: DateParts): boolean => parts.iso !== undefined || parts.day !== undefined;

const mergeParts = (base: DateParts, extra: DateParts): DateParts => ({
	iso: base.iso ?? extra.iso,
	day: base.day ?? extra.day,
	month: base.month ?? extra.month,
	year: base.year ?? extra.year,
});

/** Libellé : texte de la zone libellé (et texte suivant une date fusionnée), sans montants en colonne ni dates de valeur isolées. */
const labelOf = (line: PdfLine, table: Table, amounts: ReadonlyArray<NumberToken>): string =>
	line.items
		.filter((item) => item.text !== '.')
		.map((item) => {
			if (item.x < table.dateLimit) {
				// Certains relevés fusionnent date et début de libellé dans le même élément (« 1/10/2020 VIR SEPA… »)
				return item.text.replace(/^\s*(?:\d{1,2}[./-]\d{1,2}(?:[./-]\d{2,4})?(?:\s+|$))+/, '').trim();
			}
			const overlaps = amounts.some((amount) => amount.center >= item.x && amount.center <= item.endX);
			const text = overlaps
				? item.text.replace(/[-+]?\d{1,3}(?:[\s.]\d{3})*,\d{2}|€/g, ' ')
				: item.text;
			return /^\d{1,2}[./]\d{1,2}([./]\d{2,4})?$/.test(text.trim()) ? '' : text.trim();
		})
		.filter(Boolean)
		.join(' ')
		.replace(/\s+/g, ' ')
		.trim();

const OPENING_RE = /ANCIEN SOLDE|SOLDE PRECEDENT|SOLDE INITIAL|SOLDE (AU )?DEBUT|SOLDE D'OUVERTURE|SOLDE REPORTE|REPORT DE SOLDE/;
const CLOSING_RE = /NOUVEAU SOLDE|SOLDE FINAL|SOLDE (AU )?FIN\b|SOLDE EN EUROS|SOLDE DE CLOTURE|SOLDE (CREDITEUR|DEBITEUR)|SOLDE AU[: ]*\d/;
const INTERMEDIATE_RE = /SOLDE INTERMEDIAIRE|SOUS[- ]TOTAL|A REPORTER|TOTAL INTERMEDIAIRE/;
const TOTALS_RE = /(^TOTA(?:L|UX)\b)|TOTAL DES (?:OPERATIONS|MOUVEMENTS)/;
const NOISE_RE = /^PAGE \d|GENERE LE|^\d+ ?\/ ?\d+$/;

/** Montant signé d'un solde : négatif s'il est débiteur (mot « débiteur », colonne débit ou signe moins). */
const balanceValue = (line: PdfLine, table: Table): number | null => {
	const token =
		moneyOf(line).at(-1) ??
		numbersOf(line)
			.filter((candidate) => nearestColumn(candidate, table) !== null)
			.map((candidate) => ({...candidate, cents: Math.round(candidate.value * 100)}))
			.at(-1);
	if (!token || token.cents === null) {
		return null;
	}
	const text = normalize(line.text);
	const column = nearestColumn(token, table);
	const magnitude = Math.abs(token.cents);
	if (/DEBITEUR/.test(text) || column?.kind === 'debit' || token.cents < 0) {
		return -magnitude;
	}
	return magnitude;
};

interface Synthesis {
	readonly page: number;
	readonly label: string;
	readonly opening: number | null;
	readonly credits: number | null;
	readonly debits: number | null;
	readonly closing: number | null;
}

/** Tableau de synthèse (« Solde début de période | Entrée | Sortie | Solde fin de période ») : une ligne par produit. */
const synthesesOf = (pages: ReadonlyArray<PdfPage>): Array<Synthesis> => {
	const rows: Array<Synthesis> = [];
	for (const page of pages) {
		page.lines.forEach((line, index) => {
			const text = normalize(line.text);
			if (!/SOLDE (DE )?DEBUT/.test(text) || !/SOLDE (DE )?FIN/.test(text)) {
				return;
			}
			const headers = line.items.map((item) => ({text: normalize(item.text), center: (item.x + item.endX) / 2}));
			const at = (pattern: RegExp): number | undefined => headers.find((header) => pattern.test(header.text))?.center;
			const columns = {
				opening: at(/SOLDE (DE )?DEBUT/),
				credits: at(/ENTREE|CREDIT/),
				debits: at(/SORTIE|DEBIT/),
				closing: at(/SOLDE (DE )?FIN/),
			};
			for (const row of page.lines.slice(index + 1)) {
				const amounts = moneyOf(row);
				if (amounts.length < 2) {
					break;
				}
				const pick = (center: number | undefined): number | null => {
					if (center === undefined) {
						return null;
					}
					const token = [...amounts].sort((a, b) => Math.abs(a.center - center) - Math.abs(b.center - center))[0];
					return token && Math.abs(token.center - center) <= COLUMN_DISTANCE ? token.cents : null;
				};
				rows.push({
					page: page.number,
					label: row.items[0]?.text.trim() ?? '',
					opening: pick(columns.opening),
					credits: pick(columns.credits),
					debits: pick(columns.debits),
					closing: pick(columns.closing),
				});
			}
		});
	}
	return rows;
};

/** Période imprimée : « du JJ.MM.AAAA au JJ.MM.AAAA », « 01 juil. 2023 - 30 nov. 2026 », ou « arrêté au … ». */
const periodOf = (pages: ReadonlyArray<PdfPage>): {start: string | null; end: string | null} => {
	for (const line of pages.flatMap((page) => page.lines).slice(0, 80)) {
		const dates = dateMatches(line.text);
		for (let i = 0; i < dates.length - 1; i++) {
			const first = dates[i];
			const second = dates[i + 1];
			if (first && second && /(^|\s)(au|-|–|à|to)(\s|$)/i.test(line.text.slice(first.index + first.length, second.index))) {
				return {start: first.iso, end: second.iso};
			}
		}
	}
	const lines = pages.flatMap((page) => page.lines);
	const dated = (pattern: RegExp): string | null => {
		const line = lines.find((candidate) => pattern.test(normalize(candidate.text)));
		return line ? (dateMatches(line.text)[0]?.iso ?? null) : null;
	};
	const end = dated(/ARRETE AU|NOUVEAU SOLDE.* AU|SOLDE (FINAL|DE CLOTURE).* AU/);
	const start = dated(/ANCIEN SOLDE.* AU|SOLDE (INITIAL|PRECEDENT).* AU/);
	if (end || start) {
		return {start, end};
	}
	// À défaut, la date la plus récente imprimée (date d'émission) borne l'année des dates « JJ/MM »
	const latest = lines
		.flatMap((line) => dateMatches(line.text).map((match) => match.iso))
		.sort((a, b) => a.localeCompare(b))
		.at(-1);
	return {start: null, end: latest ?? null};
};

const pad = (value: number): string => String(value).padStart(2, '0');

/** Date ISO d'une opération ; l'année absente est celle de la fin de période (ou la précédente pour un mois postérieur). */
const isoOf = (parts: DateParts, periodEnd: string | null): string | null => {
	if (parts.iso) {
		return parts.iso;
	}
	if (parts.day === undefined || parts.month === undefined) {
		return null;
	}
	let year = parts.year;
	if (year === undefined) {
		if (!periodEnd) {
			return null;
		}
		const endYear = Number(periodEnd.slice(0, 4));
		year = parts.month > Number(periodEnd.slice(5, 7)) ? endYear - 1 : endYear;
	}
	return `${year}-${pad(parts.month)}-${pad(parts.day)}`;
};

const SAVINGS_RE = /LIVRET|\bLDDS?\b|\bLEP\b|\bPEL\b|\bCEL\b|\bCSL\b|EPARGNE|ASSURANCE[- ]VIE|CROWDLENDING|CROWDFUNDING/;
/** Produits reconnus sur la première page et leur intitulé d'affichage. */
const PRODUCTS: ReadonlyArray<[RegExp, string]> = [
	[/LIQUIDITES SUR PEA|ESPECES PEA/, 'Liquidités PEA'],
	[/ASSURANCE[- ]VIE/, 'Assurance vie'],
	[/CROWDLENDING/, 'Crowdlending'],
	[/CROWDFUNDING/, 'Crowdfunding'],
	[/COMPTE[- ]TITRES|\bCTO\b/, 'Compte-titres'],
	[/COMPTE SUR LIVRET|\bCSL\b/, 'Compte sur livret'],
	[/LIVRET A\b/, 'Livret A'],
	[/\bLDDS?\b|DEVELOPPEMENT DURABLE/, 'LDDS'],
	[/\bLEP\b|LIVRET D'EPARGNE POPULAIRE/, 'LEP'],
	[/LIVRET JEUNE/, 'Livret Jeune'],
	[/\bPEL\b|PLAN EPARGNE LOGEMENT/, 'PEL'],
	[/\bCEL\b|COMPTE EPARGNE LOGEMENT/, 'CEL'],
	[/LIVRET/, 'Livret'],
	[/COMPTE DE DEPOTS?/, 'Compte de dépôt'],
	[/COMPTE COURANT/, 'Compte courant'],
];

interface DraftTransaction {
	parts: DateParts;
	label: string;
	details: Array<string>;
	amountCents: number;
	page: number;
	balanceAfterCents: number | null;
}

/** Lecture d'un relevé d'opérations ; `null` si le document ne contient aucun tableau d'opérations reconnaissable. */
export const readStatementTable = (pages: ReadonlyArray<PdfPage>): StatementExtraction | null => {
	let signature: string | null = null;
	let table: Table | null = null;
	let opening: number | null = null;
	let closing: number | null = null;
	let printedDebit: number | null = null;
	let printedCredit: number | null = null;
	const drafts: Array<DraftTransaction> = [];
	const consumed = new Set<PdfLine>();
	let firstOperationPage: number | null = null;
	/** Le nouveau solde clôt le relevé : ce qui suit (frais facturés, mentions) n'est pas lu */
	let closed = false;

	for (const page of pages) {
		const headerIndexes = page.lines.flatMap((_, index) => (tableAt(page.lines, index) ? [index] : []));
		// Sur une page qui répète l'en-tête, rien n'est lu avant lui (adresse, rappel du compte)
		let active = headerIndexes.length === 0 && table !== null && !closed;
		let current: DraftTransaction | null = null;
		let pending: {parts: DateParts; text: Array<string>} | null = null;

		page.lines.forEach((line, index) => {
			const header = headerIndexes.includes(index) ? tableAt(page.lines, index) : null;
			if (header) {
				signature ??= header.signature;
				active = header.signature === signature && !closed;
				if (active) {
					table = header;
				}
				current = null;
				pending = null;
				return;
			}
			if (active && isOtherHeader(line)) {
				active = false;
			}
			if (!active || !table) {
				return;
			}
			const text = normalize(line.text);
			if (NOISE_RE.test(text.trim())) {
				return;
			}
			const amounts = moneyOf(line).filter((token) => nearestColumn(token, table as Table) !== null);
			if (amounts.length > 0 && INTERMEDIATE_RE.test(text)) {
				current = null;
				return;
			}
			if (amounts.length > 0 && TOTALS_RE.test(text.trim())) {
				if (printedDebit === null && printedCredit === null) {
					for (const token of amounts) {
						const kind = nearestColumn(token, table)?.kind;
						if (kind === 'debit') {
							printedDebit = Math.abs(token.cents ?? 0);
						} else if (kind === 'credit') {
							printedCredit = Math.abs(token.cents ?? 0);
						}
					}
					printedDebit ??= 0;
					printedCredit ??= 0;
				}
				current = null;
				consumed.add(line);
				return;
			}
			const isOpening =
				OPENING_RE.test(text) ||
				(/^SOLDE AU\b/.test(text.trim()) && opening === null && drafts.length === 0);
			const isClosing = !isOpening && CLOSING_RE.test(text);
			const balanceNeighbor = (offset: number): number | null => {
				const neighbor = page.lines[index + offset];
				if (
					!neighbor ||
					consumed.has(neighbor) ||
					Math.abs(neighbor.y - line.y) > 10 ||
					startsDate(datePartsOf(neighbor, table as Table)) ||
					labelOf(neighbor, table as Table, moneyOf(neighbor)) !== ''
				) {
					return null;
				}
				return balanceValue(neighbor, table as Table);
			};
			const value =
				isOpening || isClosing
					? (balanceValue(line, table) ?? balanceNeighbor(-1) ?? balanceNeighbor(1))
					: null;
			if (value !== null) {
				if (isOpening && opening === null && drafts.length === 0) {
					opening = value;
				} else {
					closing = value;
					closed = true;
					active = false;
				}
				current = null;
				pending = null;
				consumed.add(line);
				return;
			}
			const parts = datePartsOf(line, table);
			const movements = amounts.filter((token) => nearestColumn(token, table as Table)?.kind !== 'balance');
			// Montant isolé juste au-dessus d'un libellé « Nouveau solde / Total » décalé verticalement (> 2 pt)
			const nextLine = page.lines[index + 1];
			const nextText = nextLine ? normalize(nextLine.text) : '';
			if (
				movements.length > 0 &&
				!startsDate(parts) &&
				labelOf(line, table, amounts) === '' &&
				nextLine &&
				Math.abs(nextLine.y - line.y) <= 10 &&
				(OPENING_RE.test(nextText) || CLOSING_RE.test(nextText) || TOTALS_RE.test(nextText.trim()))
			) {
				return;
			}
			if (movements.length === 0) {
				// Ligne sans mouvement : début de l'opération suivante (date en tête) ou suite de la précédente
				const label = labelOf(line, table, []);
				if (startsDate(parts)) {
					pending = {parts, text: label ? [label] : []};
				} else if (pending) {
					pending.parts = mergeParts(pending.parts, parts);
					if (label) {
						pending.text.push(label);
					}
				} else if (current) {
					current.parts = mergeParts(current.parts, parts);
					const first = line.items.find((item) => item.x >= (table as Table).dateLimit);
					if (label && first && first.x < (table as Table).labelEnd && label.length <= 120 && current.details.length < 6) {
						current.details.push(label);
						consumed.add(line);
					}
				}
				return;
			}
			const movement = movements.at(-1) as NumberToken;
			const kind = nearestColumn(movement, table)?.kind;
			const magnitude = Math.abs(movement.cents ?? 0);
			const amountCents = kind === 'debit' ? -magnitude : kind === 'credit' ? magnitude : (movement.cents ?? 0);
			// Une ligne qui porte sa propre date l'emporte sur une date lue plus haut (mention « Émis le … » en marge)
			const ownDate = startsDate(parts);
			const draft: DraftTransaction = {
				parts: ownDate ? parts : mergeParts(pending?.parts ?? {}, parts),
				label: labelOf(line, table, amounts),
				details: ownDate ? [] : (pending?.text ?? []),
				amountCents,
				page: page.number,
				balanceAfterCents:
					amounts.find((token) => nearestColumn(token, table as Table)?.kind === 'balance')?.cents ?? null,
			};
			drafts.push(draft);
			consumed.add(line);
			firstOperationPage ??= page.number;
			current = draft;
			pending = null;
		});
	}

	if (!signature || (drafts.length === 0 && opening === null && closing === null)) {
		return null;
	}

	const period = periodOf(pages);
	const transactions: Array<ExtractedTransaction> = drafts.map((draft, index) => {
		const date = isoOf(draft.parts, period.end);
		if (!date) {
			throw new Error(`Date illisible pour l'opération « ${draft.label} » (page ${draft.page})`);
		}
		return {
			date,
			valueDate: null,
			label: draft.label || draft.details[0] || 'Opération',
			details: draft.details.length > 0 ? draft.details.join(' · ') : null,
			amountCents: draft.amountCents,
			page: draft.page,
			line: index + 1,
			...(draft.balanceAfterCents === null ? {} : {balanceAfterCents: draft.balanceAfterCents}),
		};
	});

	// Synthèse par produit : celle de la page des premières opérations (ou la dernière avant)
	const syntheses = synthesesOf(pages);
	const synthesis =
		[...syntheses].reverse().find((row) => firstOperationPage !== null && row.page <= firstOperationPage) ??
		syntheses[0];
	if (synthesis) {
		opening ??= synthesis.opening;
		closing ??= synthesis.closing;
		printedCredit ??= synthesis.credits;
		printedDebit ??= synthesis.debits;
	}

	// Certains relevés incluent le solde initial dans la colonne des totaux : on le retire si c'est ce qui fait l'écart
	const debits = transactions.filter((t) => t.amountCents < 0).reduce((sum, t) => sum - t.amountCents, 0);
	const credits = transactions.filter((t) => t.amountCents > 0).reduce((sum, t) => sum + t.amountCents, 0);
	const openingDebit = Math.max(0, -(opening ?? 0));
	const openingCredit = Math.max(0, opening ?? 0);
	if (printedDebit !== null && printedDebit !== debits && printedDebit - openingDebit === debits) {
		printedDebit -= openingDebit;
	}
	if (printedCredit !== null && printedCredit !== credits && printedCredit - openingCredit === credits) {
		printedCredit -= openingCredit;
	}

	const dates = transactions.map((t) => t.date).sort((a, b) => a.localeCompare(b));
	const periodEnd = period.end ?? dates.at(-1) ?? null;
	const periodStart = period.start ?? dates[0] ?? periodEnd;
	if (!periodStart || !periodEnd) {
		return null;
	}
	const context = pages.flatMap((page) => page.lines).filter((line) => !consumed.has(line));
	const contextText = context.map((line) => line.text).join('\n');
	const firstPageLines = new Set(pages[0]?.lines ?? []);
	// Seul l'en-tête non consommé de la page 1 désigne le produit (un libellé « virement depuis livret » ne compte pas)
	const firstPageHeader = normalize(context.filter((line) => firstPageLines.has(line)).map((line) => line.text).join('\n'));
	const label =
		synthesis?.label || PRODUCTS.find(([pattern]) => pattern.test(firstPageHeader))?.[1] || 'Compte courant';
	return {
		kind: 'releve',
		documentType: SAVINGS_RE.test(normalize(label)) ? 'releve_epargne' : 'releve_compte',
		institution: institutionOf(pages),
		account: {
			iban: ibanOf(contextText),
			number: accountNumberOf(contextText),
			label,
			holder: holderOf(pages),
		},
		currency: 'EUR',
		periodStart,
		periodEnd,
		openingBalanceCents: opening,
		closingBalanceCents: closing,
		printedDebitCents: printedDebit,
		printedCreditCents: printedCredit,
		transactions,
	};
};
