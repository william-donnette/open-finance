import 'server-only';
import {parseAmountText} from '@core/documents/amounts';
import type {ExtractedTransaction, StatementExtraction} from '@core/documents/extraction';
import ExcelJS from 'exceljs';
import {institutionFromText} from './identity';
import {dateMatches, ibanOf, normalize} from './tokens';

/**
 * Lecteur générique de relevés tableurs (XLSX et CSV) : détecte l'onglet et la ligne d'en-tête
 * sans format propriétaire codé en dur, lit dates (y compris sérielles Excel), libellés, montants
 * (signés, Débit/Crédit, ou ventilés Capital/Intérêts/Taxes) et soldes éventuels.
 */

type CellText = string;

interface ColumnMap {
	readonly date: number;
	readonly label: number[];
	readonly type: number | null;
	readonly amount: number | null;
	readonly debit: number | null;
	readonly credit: number | null;
	readonly principal: number | null;
	readonly interest: number | null;
	readonly tax: number | null;
	readonly balance: number | null;
	readonly sign: number | null;
}

const DEBIT_KEYWORDS = /\b(RETRAIT|DEBIT|SORTIE|INVESTISSEMENT|SOUSCRIPTION|ACHAT|FRAIS|TAXE|PERTE|DEFAUT|PRELEVEMENT|WITHDRAWAL)\b/;
const HEADER_DATE_RE = /^(?:DATE(?:\s+D[' ]?OPERATION|\s+DE\s+VALEUR|\s+VALEUR)?|CREATED(?:\s+AT)?|JOUR)$/;
const HEADER_LABEL_RE = /^(?:LIBELLE|DESCRIPTION|PROJET|PROJECT|NOM|OPERATION|OBJET|MOTIF|INTITULE|DESIGNATION|TITRE|DETAILS?)$/;
const HEADER_TYPE_RE = /^(?:TYPE|NATURE|CATEGORIE|CATEGORY|MODE)$/;
const HEADER_AMOUNT_RE = /^(?:MONTANT(?:\s+NET|\s+EUR|\s*\(.*\))?|AMOUNT(?:\s+NET)?|NET|SOMME|VALEUR)$/;
const HEADER_DEBIT_RE = /^(?:DEBIT|SORTIE|DEPENSE|DEBITS)$/;
const HEADER_CREDIT_RE = /^(?:CREDIT|ENTREE|RECETTE|CREDITS)$/;
const HEADER_PRINCIPAL_RE = /^(?:PRINCIPAL|CAPITAL(?:\s+REMBOURSE)?)$/;
const HEADER_INTEREST_RE = /^(?:INTERETS?(?:\s+NETS?|\s+BRUTS?)?|INTEREST)$/;
const HEADER_TAX_RE = /^(?:TAXES?|FISCALITE|PRELEVEMENTS?(?:\s+SOCIAUX)?|IMPOTS?|\bCSG\b|\bPFU\b)$/;
const HEADER_BALANCE_RE = /^(?:SOLDE(?:\s+APRES)?|BALANCE)$/;
const HEADER_SIGN_RE = /^(?:SENS|DIRECTION)$/;

/** Date ISO d'une cellule Excel (`Date` en UTC pour éviter tout décalage de fuseau horaire, ou texte). */
const cellDateIso = (value: unknown): string | null => {
	if (value instanceof Date && !Number.isNaN(value.getTime())) {
		const year = value.getUTCFullYear();
		const month = String(value.getUTCMonth() + 1).padStart(2, '0');
		const day = String(value.getUTCDate()).padStart(2, '0');
		return `${year}-${month}-${day}`;
	}
	if (typeof value === 'number' && value > 25000 && value < 80000) {
		// Numéro de série Excel (époque 1899-12-30)
		const utc = new Date(Math.round((value - 25569) * 86_400_000));
		return Number.isNaN(utc.getTime()) ? null : utc.toISOString().slice(0, 10);
	}
	const text = cellString(value).trim();
	const iso = /^\d{4}-\d{2}-\d{2}/.exec(text)?.[0];
	if (iso) {
		return iso;
	}
	return dateMatches(text)[0]?.iso ?? null;
};

/** Représentation textuelle brute d'une cellule ExcelJS (valeurs scalaires, formules évaluées, richText). */
const cellString = (value: unknown): CellText => {
	if (value === null || value === undefined) {
		return '';
	}
	if (value instanceof Date) {
		return cellDateIso(value) ?? '';
	}
	if (typeof value === 'object') {
		const obj = value as {result?: unknown; richText?: ReadonlyArray<{text?: string}>; text?: unknown};
		if ('result' in obj && obj.result !== undefined) {
			return cellString(obj.result);
		}
		if (Array.isArray(obj.richText)) {
			return obj.richText.map((part) => part.text ?? '').join('');
		}
		if ('text' in obj && typeof obj.text === 'string') {
			return obj.text;
		}
	}
	return String(value).trim();
};

/** Montant en centimes d'une cellule numérique ou texte (« 1 234,56 € », « -20.5 », « (15,00) »). */
const cellCents = (value: unknown): number | null => {
	if (value === null || value === undefined || value === '') {
		return null;
	}
	if (typeof value === 'number' && Number.isFinite(value)) {
		return Math.round(value * 100);
	}
	if (typeof value === 'object') {
		const obj = value as {result?: unknown};
		if ('result' in obj && obj.result !== undefined) {
			return cellCents(obj.result);
		}
	}
	const text = cellString(value).trim();
	if (!text || text === '-') {
		return null;
	}
	const parens = /^\((.+)\)$/.exec(text);
	const raw = parens ? `-${parens[1]}` : text;
	const cleaned = raw.replace(/[€$£\s]/g, '');
	if (/^[-+]?\d+(?:\.\d+)?$/.test(cleaned)) {
		return Math.round(Number(cleaned) * 100);
	}
	return parseAmountText(raw);
};

/** Détecte la ligne d'en-tête d'une matrice de cellules et associe chaque colonne connue. */
const detectColumns = (rows: ReadonlyArray<ReadonlyArray<unknown>>): {headerIndex: number; cols: ColumnMap} | null => {
	const limit = Math.min(rows.length, 30);
	for (let r = 0; r < limit; r++) {
		const row = rows[r] ?? [];
		const headers = row.map((cell) => normalize(cellString(cell)).replace(/\s+/g, ' ').trim());
		const date = headers.findIndex((h) => HEADER_DATE_RE.test(h) || (h.includes('DATE') && !h.includes('EXPIR')));
		if (date < 0) {
			continue;
		}
		const amount = headers.findIndex((h) => HEADER_AMOUNT_RE.test(h));
		const debit = headers.findIndex((h) => HEADER_DEBIT_RE.test(h));
		const credit = headers.findIndex((h) => HEADER_CREDIT_RE.test(h));
		const principal = headers.findIndex((h) => HEADER_PRINCIPAL_RE.test(h));
		const interest = headers.findIndex((h) => HEADER_INTEREST_RE.test(h));
		if (amount < 0 && debit < 0 && credit < 0 && principal < 0 && interest < 0) {
			continue;
		}
		const label = headers
			.map((h, i) => (HEADER_LABEL_RE.test(h) ? i : -1))
			.filter((i) => i >= 0);
		return {
			headerIndex: r,
			cols: {
				date,
				label,
				type: headers.findIndex((h) => HEADER_TYPE_RE.test(h)),
				amount: amount >= 0 ? amount : null,
				debit: debit >= 0 ? debit : null,
				credit: credit >= 0 ? credit : null,
				principal: principal >= 0 ? principal : null,
				interest: interest >= 0 ? interest : null,
				tax: headers.findIndex((h) => HEADER_TAX_RE.test(h)),
				balance: headers.findIndex((h) => HEADER_BALANCE_RE.test(h)),
				sign: headers.findIndex((h) => HEADER_SIGN_RE.test(h)),
			},
		};
	}
	return null;
};

/** Parse un CSV UTF-8 / Latin-1 (séparateur « ; », « , » ou tabulation) en matrice de cellules. */
const parseCsvRows = (bytes: Uint8Array): Array<Array<string>> => {
	let text = new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
	if (text.includes('\uFFFD')) {
		text = new TextDecoder('latin1').decode(bytes);
	}
	const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
	const sample = lines[0] ?? '';
	const sep = (sample.match(/;/g)?.length ?? 0) >= (sample.match(/,/g)?.length ?? 0)
		? sample.includes(';') ? ';' : sample.includes('\t') ? '\t' : ','
		: ',';
	return lines.map((line) => {
		const cells: Array<string> = [];
		let current = '';
		let inQuotes = false;
		for (let i = 0; i < line.length; i++) {
			const char = line[i];
			if (char === '"') {
				if (inQuotes && line[i + 1] === '"') {
					current += '"';
					i++;
				} else {
					inQuotes = !inQuotes;
				}
			} else if (char === sep && !inQuotes) {
				cells.push(current.trim());
				current = '';
			} else {
				current += char;
			}
		}
		cells.push(current.trim());
		return cells;
	});
};

const extractRowsFromMatrix = (
	rows: ReadonlyArray<ReadonlyArray<unknown>>,
	sheetTitle: string,
	fileName: string
): StatementExtraction | null => {
	const found = detectColumns(rows);
	if (!found) {
		return null;
	}
	const {headerIndex, cols} = found;
	const dataRows = rows.slice(headerIndex + 1);

	// Vérifie si la colonne montant unique contient des signes négatifs explicites
	const rawAmounts = cols.amount !== null ? dataRows.map((r) => cellCents(r[cols.amount!])).filter((v): v is number => v !== null) : [];
	const allUnsigned = rawAmounts.length > 0 && rawAmounts.every((v) => v >= 0);

	interface DraftRow {
		readonly order: number;
		readonly date: string;
		readonly label: string;
		readonly details: string | null;
		readonly amountCents: number;
		readonly balanceAfterCents: number | null;
	}

	const drafts: Array<DraftRow> = [];
	dataRows.forEach((row, idx) => {
		const date = cellDateIso(row[cols.date]);
		if (!date) {
			return;
		}
		const typeText = cols.type !== null && cols.type >= 0 ? cellString(row[cols.type]) : '';
		const signText = cols.sign !== null && cols.sign >= 0 ? cellString(row[cols.sign]) : '';
		const labelParts = [...new Set([typeText, ...cols.label.map((c) => cellString(row[c]))].map((s) => s.trim()).filter(Boolean))];
		const subjectParts = [...new Set(cols.label.map((c) => cellString(row[c])).map((s) => s.trim()).filter(Boolean))];
		const labelBase = labelParts.join(' · ') || 'Opération';
		const subject = subjectParts.join(' · ') || typeText;
		const balanceAfterCents = cols.balance !== null && cols.balance >= 0 ? cellCents(row[cols.balance]) : null;

		const principalCents = cols.principal !== null && cols.principal >= 0 ? cellCents(row[cols.principal]) : null;
		const interestCents = cols.interest !== null && cols.interest >= 0 ? cellCents(row[cols.interest]) : null;
		const taxCents = cols.tax !== null && cols.tax >= 0 ? cellCents(row[cols.tax]) : null;

		let amountCents: number | null = null;
		if (cols.debit !== null || cols.credit !== null) {
			const debit = cols.debit !== null ? Math.abs(cellCents(row[cols.debit]) ?? 0) : 0;
			const credit = cols.credit !== null ? Math.abs(cellCents(row[cols.credit]) ?? 0) : 0;
			if (debit !== 0 || credit !== 0) {
				amountCents = credit - debit;
			}
		}
		if (amountCents === null && cols.amount !== null) {
			amountCents = cellCents(row[cols.amount]);
			if (amountCents !== null && allUnsigned && amountCents > 0) {
				const hint = normalize(`${signText} ${typeText} ${labelBase}`);
				if (DEBIT_KEYWORDS.test(hint)) {
					amountCents = -amountCents;
				}
			}
		}

		// Cas de ventilation explicite capital / intérêts / taxes sur une ligne de remboursement de prêt
		if ((principalCents ?? 0) !== 0 || (interestCents ?? 0) !== 0) {
			const netInterest =
				amountCents !== null && principalCents !== null
					? amountCents - principalCents
					: (interestCents ?? 0) - Math.abs(taxCents ?? 0);
			const totalCents = amountCents ?? (principalCents ?? 0) + netInterest;
			if (totalCents === 0 && (principalCents ?? 0) === 0 && netInterest === 0) {
				return;
			}
			const detailParts = [
				principalCents ? `Principal ${(principalCents / 100).toFixed(2).replace('.', ',')} €` : null,
				interestCents ? `Intérêts ${(interestCents / 100).toFixed(2).replace('.', ',')} €` : null,
				taxCents ? `Taxes ${(taxCents / 100).toFixed(2).replace('.', ',')} €` : null,
			].filter(Boolean);
			const details = detailParts.length > 0 ? detailParts.join(' · ') : null;

			if ((principalCents ?? 0) !== 0 && netInterest !== 0) {
				drafts.push({
					order: idx * 2,
					date,
					label: subject ? `Remboursement capital · ${subject}` : 'Remboursement capital',
					details: null,
					amountCents: principalCents!,
					balanceAfterCents: null,
				});
				drafts.push({
					order: idx * 2 + 1,
					date,
					label: subject ? `Intérêts nets · ${subject}` : 'Intérêts nets',
					details,
					amountCents: netInterest,
					balanceAfterCents,
				});
				return;
			}
			if ((principalCents ?? 0) !== 0) {
				drafts.push({
					order: idx * 2,
					date,
					label: subject ? `Remboursement capital · ${subject}` : 'Remboursement capital',
					details,
					amountCents: totalCents,
					balanceAfterCents,
				});
				return;
			}
			if (netInterest !== 0) {
				drafts.push({
					order: idx * 2,
					date,
					label: subject ? `Intérêts nets · ${subject}` : 'Intérêts nets',
					details,
					amountCents: totalCents,
					balanceAfterCents,
				});
				return;
			}
		}

		if (amountCents === null || amountCents === 0) {
			return;
		}
		drafts.push({
			order: idx * 2,
			date,
			label: labelBase,
			details: null,
			amountCents,
			balanceAfterCents,
		});
	});

	if (drafts.length === 0) {
		return null;
	}

	const isDescending = drafts.length >= 2 && (drafts[0]?.date ?? '') > (drafts[drafts.length - 1]?.date ?? '');
	const ordered = (isDescending ? [...drafts].reverse() : drafts).map((row, index) => ({
		...row,
		sortOrder: index,
	}));
	ordered.sort((a, b) => a.date.localeCompare(b.date) || a.sortOrder - b.sortOrder);

	const transactions: Array<ExtractedTransaction> = ordered.map((row, index) => ({
		date: row.date,
		valueDate: row.date,
		label: row.label,
		details: row.details,
		amountCents: row.amountCents,
		page: 1,
		line: index + 1,
		...(row.balanceAfterCents !== null ? {balanceAfterCents: row.balanceAfterCents} : {}),
	}));

	const allText = `${fileName}\n${sheetTitle}\n${rows
		.slice(0, headerIndex + 1)
		.map((r) => r.map(cellString).join(' '))
		.join('\n')}`;
	const firstBal = transactions[0]?.balanceAfterCents;
	const lastBal = transactions.at(-1)?.balanceAfterCents;
	const openingBalanceCents = firstBal != null ? firstBal - (transactions[0]?.amountCents ?? 0) : null;
	const closingBalanceCents = lastBal ?? null;

	return {
		kind: 'releve',
		documentType: 'releve_compte',
		institution: institutionFromText(allText),
		account: {
			iban: ibanOf(allText),
			number: null,
			label: sheetTitle || null,
			holder: null,
		},
		currency: 'EUR',
		periodStart: transactions[0]?.date ?? '',
		periodEnd: transactions.at(-1)?.date ?? '',
		openingBalanceCents,
		closingBalanceCents,
		printedDebitCents: null,
		printedCreditCents: null,
		transactions,
	};
};

/**
 * Lit un tableur XLSX ou un fichier CSV d'opérations ; `null` si aucun tableau daté exploitable n'est détecté.
 */
export const readSpreadsheet = async ({
	bytes,
	mimeType,
	fileName,
}: {
	bytes: Buffer | Uint8Array;
	mimeType: string;
	fileName: string;
}): Promise<StatementExtraction | null> => {
	if (mimeType === 'text/csv') {
		const matrix = parseCsvRows(bytes);
		return extractRowsFromMatrix(matrix, '', fileName);
	}
	const workbook = new ExcelJS.Workbook();
	await workbook.xlsx.load(Buffer.from(bytes) as unknown as ArrayBuffer);
	let best: StatementExtraction | null = null;
	for (const worksheet of workbook.worksheets) {
		const matrix: Array<Array<unknown>> = [];
		worksheet.eachRow({includeEmpty: false}, (row) => {
			const values = Array.isArray(row.values) ? row.values.slice(1) : [];
			matrix.push(values);
		});
		const parsed = extractRowsFromMatrix(matrix, worksheet.name, fileName);
		if (parsed && (!best || parsed.transactions.length > best.transactions.length)) {
			best = parsed;
		}
	}
	return best;
};
