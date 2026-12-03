import 'server-only';
import {toCents} from '@core/metrics/money';
import type {Db} from '@server/db/client';
import {budgetActuals, budgetPlans, controlValues} from '@server/db/schema';
import type {Worksheet} from 'exceljs';
import {and, eq} from 'drizzle-orm';
import {DateTime} from 'luxon';
import {FALLBACK_EXPENSE_CATEGORY, FALLBACK_INCOME_CATEGORY, mapCategory, type CategoryMapping} from './account-catalog';
import {cellNumber, cellText, loadWorkbook, normalizeHeader} from './excel-cells';
import {runImport, type Tx} from './run-import';
import {ensureCategory, ensureReferenceData, type ImportReport} from './writer';

const MONTH_SHEETS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'] as const;

/** Un bloc d'une feuille mensuelle (annexe B) : plage de lignes et colonnes description / estimé / réel. */
interface BlockLayout {
	readonly block: 'income' | 'bills' | 'expenses' | 'debts' | 'savings';
	readonly firstRow: number;
	readonly lastRow: number;
	readonly description: string;
	readonly estimated: string;
	readonly actual: string;
	readonly fallback: CategoryMapping;
}

const BLOCKS: ReadonlyArray<BlockLayout> = [
	{block: 'income', firstRow: 21, lastRow: 45, description: 'C', estimated: 'G', actual: 'H', fallback: FALLBACK_INCOME_CATEGORY},
	{block: 'bills', firstRow: 13, lastRow: 45, description: 'K', estimated: 'O', actual: 'P', fallback: FALLBACK_EXPENSE_CATEGORY},
	{block: 'expenses', firstRow: 13, lastRow: 45, description: 'S', estimated: 'V', actual: 'W', fallback: FALLBACK_EXPENSE_CATEGORY},
	{block: 'debts', firstRow: 13, lastRow: 25, description: 'Z', estimated: 'AD', actual: 'AE', fallback: {name: 'Crédits', group: 'remboursements'}},
	{block: 'savings', firstRow: 30, lastRow: 45, description: 'Z', estimated: 'AD', actual: 'AE', fallback: {name: 'Épargne', group: 'epargne'}},
];

/** Totaux par bloc de la feuille ANNUAL TOTALS (lignes 4 à 9), gardés comme contrôle. */
const ANNUAL_TOTAL_ROWS: ReadonlyArray<{row: number; key: string}> = [
	{row: 4, key: 'income'},
	{row: 5, key: 'bills'},
	{row: 6, key: 'expenses'},
	{row: 7, key: 'debts'},
	{row: 8, key: 'savings'},
	{row: 9, key: 'balance'},
];

export interface BudgetLine {
	readonly month: string;
	readonly block: BlockLayout['block'];
	readonly label: string;
	readonly category: CategoryMapping;
	readonly estimatedCents: number;
	readonly actualCents: number;
}

export interface ParsedBudgetAnnuel {
	readonly lines: Array<BudgetLine>;
	/** Mois dont le réel n'est pas encore connu : estimé seul, importé en prévision */
	readonly forecastMonths: Array<string>;
	readonly controls: Array<{kind: string; key: string; month: string; valueCents: number}>;
	readonly warnings: Array<string>;
}

const readBlock = (sheet: Worksheet, layout: BlockLayout, month: string): Array<BudgetLine> => {
	const lines: Array<BudgetLine> = [];
	for (let row = layout.firstRow; row <= layout.lastRow; row++) {
		const label = cellText(sheet.getCell(`${layout.description}${row}`).value);
		if (!label || ['total', 'description', 'savings'].includes(normalizeHeader(label))) {
			continue;
		}
		const estimated = cellNumber(sheet.getCell(`${layout.estimated}${row}`).value) ?? 0;
		const actual = cellNumber(sheet.getCell(`${layout.actual}${row}`).value) ?? 0;
		if (estimated === 0 && actual === 0) {
			continue;
		}
		lines.push({
			month,
			block: layout.block,
			label,
			category: mapCategory(label, layout.fallback),
			estimatedCents: toCents(estimated),
			actualCents: toCents(actual),
		});
	}
	return lines;
};

/**
 * Lit `Budget_Annuel_<année>.xlsx`. Un mois est une prévision s'il n'est pas encore terminé, ou si toutes ses lignes
 * ont un réel égal à l'estimé (mois futur pré-rempli, comme NOV et DEC).
 */
export const parseBudgetAnnuel = async ({
	input,
	year,
	today,
}: {
	input: string | Buffer;
	year: number;
	today: DateTime;
}): Promise<ParsedBudgetAnnuel> => {
	const workbook = await loadWorkbook(input);
	const parsed: ParsedBudgetAnnuel = {lines: [], forecastMonths: [], controls: [], warnings: []};
	const currentMonth = today.toFormat('yyyy-MM');

	MONTH_SHEETS.forEach((sheetName, index) => {
		const sheet = workbook.getWorksheet(sheetName);
		const month = `${year}-${String(index + 1).padStart(2, '0')}`;
		if (!sheet) {
			parsed.warnings.push(`Feuille absente : ${sheetName}`);
			return;
		}
		const lines = BLOCKS.flatMap((layout) => readBlock(sheet, layout, month));
		const prefilled = lines.length > 0 && lines.every((line) => line.actualCents === line.estimatedCents);
		if (month >= currentMonth || prefilled) {
			parsed.forecastMonths.push(month);
		}
		parsed.lines.push(...lines);
	});

	const totals = workbook.getWorksheet('ANNUAL TOTALS');
	if (totals) {
		for (const {row, key} of ANNUAL_TOTAL_ROWS) {
			MONTH_SHEETS.forEach((_, index) => {
				// Colonnes E (JAN) à P (DEC)
				const value = cellNumber(totals.getRow(row).getCell(5 + index).value);
				if (value !== null) {
					parsed.controls.push({kind: 'budget_annuel', key, month: `${year}-${String(index + 1).padStart(2, '0')}`, valueCents: toCents(value)});
				}
			});
		}
	} else {
		parsed.warnings.push('Feuille absente : ANNUAL TOTALS');
	}
	return parsed;
};

const sumByCategory = (lines: ReadonlyArray<BudgetLine>, pick: (line: BudgetLine) => number): Map<string, {mapping: CategoryMapping; cents: number}> => {
	const totals = new Map<string, {mapping: CategoryMapping; cents: number}>();
	for (const line of lines) {
		const key = `${line.month}|${line.category.name}`;
		const current = totals.get(key) ?? {mapping: line.category, cents: 0};
		current.cents += pick(line);
		totals.set(key, current);
	}
	return totals;
};

const writeBudgetAnnuel = (tx: Tx, report: ImportReport, parsed: ParsedBudgetAnnuel, fileName: string): void => {
	const source = `excel:${fileName}`;
	report.warnings.push(...parsed.warnings);

	for (const [key, {mapping, cents}] of sumByCategory(parsed.lines, (line) => line.estimatedCents)) {
		const month = key.split('|')[0] ?? '';
		const categoryId = ensureCategory(tx, mapping);
		const existing = tx
			.select()
			.from(budgetPlans)
			.where(and(eq(budgetPlans.month, month), eq(budgetPlans.categoryId, categoryId)))
			.get();
		// Un budget saisi dans l'application n'est jamais écrasé par l'Excel
		if (existing && (existing.source === 'saisie' || existing.plannedCents === cents)) {
			report.skipped++;
			continue;
		}
		tx.insert(budgetPlans)
			.values({month, categoryId, plannedCents: cents, source})
			.onConflictDoUpdate({
				target: [budgetPlans.month, budgetPlans.categoryId],
				set: {plannedCents: cents, source},
			})
			.run();
		if (existing) {
			report.updated++;
		} else {
			report.created++;
		}
	}

	const realLines = parsed.lines.filter((line) => !parsed.forecastMonths.includes(line.month));
	for (const [key, {mapping, cents}] of sumByCategory(realLines, (line) => line.actualCents)) {
		const month = key.split('|')[0] ?? '';
		const categoryId = ensureCategory(tx, mapping);
		const existing = tx
			.select({actualCents: budgetActuals.actualCents})
			.from(budgetActuals)
			.where(and(eq(budgetActuals.month, month), eq(budgetActuals.categoryId, categoryId)))
			.get();
		if (existing?.actualCents === cents) {
			report.skipped++;
			continue;
		}
		tx.insert(budgetActuals)
			.values({month, categoryId, actualCents: cents, source})
			.onConflictDoUpdate({target: [budgetActuals.month, budgetActuals.categoryId], set: {actualCents: cents, source}})
			.run();
		if (existing) {
			report.updated++;
		} else {
			report.created++;
		}
	}
	// Un mois devenu prévision (réel effacé dans l'Excel) ne garde pas d'ancien réel
	for (const month of parsed.forecastMonths) {
		tx.delete(budgetActuals).where(and(eq(budgetActuals.month, month), eq(budgetActuals.source, source))).run();
	}
	for (const control of parsed.controls) {
		tx.insert(controlValues)
			.values({...control, source})
			.onConflictDoUpdate({target: [controlValues.kind, controlValues.key, controlValues.month], set: {valueCents: control.valueCents, source}})
			.run();
	}
};

/** Année du budget lue dans le nom du fichier (`Budget Annuel 2026.xlsx`), année en cours sinon. */
export const yearFromFileName = (fileName: string, today: DateTime): number => {
	const match = /(20\d{2})/.exec(fileName);
	return match?.[1] ? Number(match[1]) : today.year;
};

/** Importe le budget annuel : budgets prévus de tous les mois, réalisé par catégorie des mois passés. */
export const importBudgetAnnuel = async ({
	db,
	input,
	fileName,
	dryRun = false,
	today = DateTime.now(),
}: {
	db: Db;
	input: string | Buffer;
	fileName: string;
	dryRun?: boolean;
	today?: DateTime;
}): Promise<ImportReport> => {
	ensureReferenceData(db);
	const parsed = await parseBudgetAnnuel({input, year: yearFromFileName(fileName, today), today});
	return runImport(db, dryRun, (tx, report) => writeBudgetAnnuel(tx, report, parsed, fileName));
};
