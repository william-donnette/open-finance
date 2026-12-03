import 'server-only';
import {SOURCE_RANK, type AssetClassCode} from '@core/interfaces/finance';
import {toCents} from '@core/metrics/money';
import {monthOf} from '@core/metrics/months';
import type {Db} from '@server/db/client';
import {accounts, assetClasses, controlValues, goals, loans, monthlySummaries, performanceSnapshots, profile} from '@server/db/schema';
import {loadPersonalCatalog, type PersonalCatalogLoan} from '@server/migrations/personal-catalog';
import type {Worksheet} from 'exceljs';
import {eq} from 'drizzle-orm';
import {DateTime} from 'luxon';
import {ASSET_CLASS_DEFAULTS} from './account-catalog';
import {cellDate, cellNumber, cellText, datedRows, headerIndex, loadWorkbook, normalizeHeader} from './excel-cells';
import {runImport, type Tx} from './run-import';
import {
	accountIdByKey,
	assetClassIdOf,
	ensureInstitution,
	ensureReferenceData,
	loanIdByKey,
	sourceIdOf,
	upsertBalance,
	upsertLoanSnapshot,
	type ImportReport,
	type SourceInfo,
} from './writer';

/** Contenu utile de `Banque.xlsx`, extrait avant toute écriture. */
export interface ParsedBanqueAccountMeta {
	readonly key: string;
	readonly name: string;
	readonly institution: string;
	readonly assetClass: AssetClassCode;
	readonly envelope: string;
	readonly manual: boolean;
}

export interface ParsedBanque {
	readonly accountsMeta: Array<ParsedBanqueAccountMeta>;
	readonly loansMeta: Array<{key: string; name: string; monthlyPaymentCents?: number}>;
	readonly balances: Array<{accountKey: string; date: string; valueCents: number}>;
	readonly gains: Array<{assetClass: AssetClassCode; month: string; gainCents: number}>;
	readonly controls: Array<{kind: string; key: string; month: string; valueCents: number}>;
	readonly loans: Array<{loanKey: string; date: string; outstandingCents: number}>;
	readonly summaries: Array<{month: string; salaryCents: number; outflowsCents: number; inflowsCents: number; savedCents: number; repaidCents: number}>;
	readonly classParams: Array<{code: AssetClassCode; taxRate: number; risk: number; expectedNetReturn: number}>;
	readonly referenceDates: {seriousInvestmentStart?: string; similarSalaryStart?: string; yearStart?: string};
	wealthGoal: {targetCents: number; years: number; presentCents: number} | null;
	readonly warnings: Array<string>;
}

const BUDGET_COLUMNS = ['date', 'salaire', 'sorties', 'entrees', 'encours', 'epargne', 'rembourse'] as const;

const findSheet = (workbook: Awaited<ReturnType<typeof loadWorkbook>>, name: string): Worksheet | undefined =>
	workbook.worksheets.find((sheet) => normalizeHeader(sheet.name) === normalizeHeader(name));

/** Normalise un nom en clé slug stable (`Trade Non Coté` → `trade-non-cote`). */
const slugify = (value: string): string =>
	value
		.normalize('NFD')
		.replace(/\p{Diacritic}/gu, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-|-$/g, '');

/** Lit `Banque.xlsx` (annexe A de la spec) sans rien écrire ; crée les métadonnées des comptes rencontrés. */
export const parseBanque = async (input: string | Buffer): Promise<ParsedBanque> => {
	const workbook = await loadWorkbook(input);
	const parsed: ParsedBanque = {
		accountsMeta: [],
		loansMeta: [],
		balances: [],
		gains: [],
		controls: [],
		loans: [],
		summaries: [],
		classParams: [],
		referenceDates: {},
		wealthGoal: null,
		warnings: [],
	};
	const catalog = loadPersonalCatalog();
	const seenAccountKeys = new Set<string>();

	for (const assetClass of ASSET_CLASS_DEFAULTS) {
		if (!assetClass.excelSheet) {
			continue;
		}
		const sheet = findSheet(workbook, assetClass.excelSheet);
		if (!sheet) {
			parsed.warnings.push(`Feuille absente : ${assetClass.excelSheet}`);
			continue;
		}
		const headers = headerIndex(sheet);
		const rows = datedRows(sheet);
		const gainColumn = assetClass.gainColumn ? headers.get(normalizeHeader(assetClass.gainColumn)) : undefined;
		const recordedColumn = headers.get(normalizeHeader('Total Enregistré'));
		const formulaColumn = headers.get(normalizeHeader('Total'));
		const technicalColumns = new Set([
			headers.get(normalizeHeader('Date')),
			gainColumn,
			recordedColumn,
			formulaColumn,
		]);

		// Détecte toutes les colonnes d'établissement de la feuille (catalogue personnel prioritaire, sinon générique)
		const headerRow = sheet.getRow(1);
		headerRow.eachCell((cell, colNumber) => {
			if (technicalColumns.has(colNumber)) {
				return;
			}
			const rawHeader = cellText(cell.value).trim();
			if (!rawHeader) {
				return;
			}
			const normalized = normalizeHeader(rawHeader);
			if (normalized.startsWith('total') || normalized.startsWith('interet') || normalized === 'date') {
				return;
			}
			const known = catalog.accounts.find(
				(entry) =>
					entry.excel &&
					normalizeHeader(entry.excel.sheet) === normalizeHeader(assetClass.excelSheet ?? '') &&
					normalizeHeader(entry.excel.column) === normalized
			);
			const meta: ParsedBanqueAccountMeta = known
				? {
						key: known.key,
						name: known.name,
						institution: known.institution,
						assetClass: known.assetClass,
						envelope: known.envelope,
						manual: known.manual ?? false,
					}
				: {
						key: `${assetClass.code}-${slugify(rawHeader)}`,
						name: `${rawHeader} (${assetClass.label})`,
						institution: rawHeader,
						assetClass: assetClass.code,
						envelope: assetClass.defaultEnvelope,
						manual: false,
					};
			if (!seenAccountKeys.has(meta.key)) {
				seenAccountKeys.add(meta.key);
				parsed.accountsMeta.push(meta);
			}
			for (const row of rows) {
				const value = row.values(colNumber);
				if (value !== null) {
					parsed.balances.push({accountKey: meta.key, date: row.date, valueCents: toCents(value)});
				}
			}
		});
		if (!gainColumn) {
			parsed.warnings.push(`Colonne de gain « ${assetClass.gainColumn} » absente de ${assetClass.excelSheet}`);
		}
		for (const row of rows) {
			const month = monthOf(row.date);
			const gain = gainColumn ? row.values(gainColumn) : null;
			if (gain !== null) {
				parsed.gains.push({assetClass: assetClass.code, month, gainCents: toCents(gain)});
			}
			const recorded = recordedColumn ? row.values(recordedColumn) : null;
			if (recorded !== null) {
				parsed.controls.push({kind: 'total_enregistre', key: assetClass.code, month, valueCents: toCents(recorded)});
			}
			const formula = formulaColumn ? row.values(formulaColumn) : null;
			if (formula !== null) {
				parsed.controls.push({kind: 'total_formule', key: assetClass.code, month, valueCents: toCents(formula)});
			}
		}
	}

	parseLoans(workbook, parsed, catalog.loans);
	parseBudget(workbook, parsed);
	parseBilanAndPatrimoine(workbook, parsed);
	return parsed;
};

const parseLoans = (workbook: Awaited<ReturnType<typeof loadWorkbook>>, parsed: ParsedBanque, knownLoans: ReadonlyArray<PersonalCatalogLoan>): void => {
	const sheet = findSheet(workbook, 'Crédits');
	if (!sheet) {
		parsed.warnings.push('Feuille absente : Crédits');
		return;
	}
	const headers = headerIndex(sheet);
	const rows = datedRows(sheet);
	const recorded = headers.get(normalizeHeader('Total Enregistré'));
	const technical = new Set([headers.get(normalizeHeader('Date')), recorded, headers.get(normalizeHeader('Total'))]);
	sheet.getRow(1).eachCell((cell, colNumber) => {
		if (technical.has(colNumber)) {
			return;
		}
		const rawHeader = cellText(cell.value).trim();
		if (!rawHeader || normalizeHeader(rawHeader).startsWith('total')) {
			return;
		}
		const known = knownLoans.find((entry) => entry.excelColumn && normalizeHeader(entry.excelColumn) === normalizeHeader(rawHeader));
		const key = known?.key ?? `loan-${slugify(rawHeader)}`;
		parsed.loansMeta.push({key, name: known?.name ?? rawHeader, monthlyPaymentCents: known?.monthlyPaymentCents});
		for (const row of rows) {
			const value = row.values(colNumber);
			if (value !== null) {
				parsed.loans.push({loanKey: key, date: row.date, outstandingCents: toCents(value)});
			}
		}
	});
	for (const row of rows) {
		const value = recorded ? row.values(recorded) : null;
		if (value !== null) {
			parsed.controls.push({kind: 'total_enregistre', key: 'credits', month: monthOf(row.date), valueCents: toCents(value)});
		}
	}
};

const parseBudget = (workbook: Awaited<ReturnType<typeof loadWorkbook>>, parsed: ParsedBanque): void => {
	const sheet = findSheet(workbook, 'Budget');
	if (!sheet) {
		parsed.warnings.push('Feuille absente : Budget');
		return;
	}
	const headers = headerIndex(sheet);
	const columns = Object.fromEntries(BUDGET_COLUMNS.map((name) => [name, headers.get(name)]));
	for (const row of datedRows(sheet)) {
		const value = (name: (typeof BUDGET_COLUMNS)[number]): number | null => {
			const column = columns[name];
			return column ? row.values(column) : null;
		};
		const outflows = value('sorties');
		const inflows = value('entrees');
		// Mois en cours de saisie (salaire seul) : pas encore un agrégat exploitable
		if (outflows === null && inflows === null) {
			continue;
		}
		parsed.summaries.push({
			month: monthOf(row.date),
			salaryCents: toCents(value('salaire') ?? 0),
			outflowsCents: toCents(outflows ?? 0),
			inflowsCents: toCents(inflows ?? 0),
			savedCents: toCents(value('epargne') ?? 0),
			repaidCents: toCents(value('rembourse') ?? 0),
		});
	}
};

const parseBilanAndPatrimoine = (workbook: Awaited<ReturnType<typeof loadWorkbook>>, parsed: ParsedBanque): void => {
	const bilan = findSheet(workbook, 'Bilan');
	if (bilan) {
		parsed.referenceDates.seriousInvestmentStart = cellDate(bilan.getCell('B1').value) ?? undefined;
		parsed.referenceDates.similarSalaryStart = cellDate(bilan.getCell('B2').value) ?? undefined;
		parsed.referenceDates.yearStart = cellDate(bilan.getCell('B3').value) ?? undefined;
	} else {
		parsed.warnings.push('Feuille absente : Bilan');
	}

	const patrimoine = findSheet(workbook, 'Patrimoine');
	if (!patrimoine) {
		parsed.warnings.push('Feuille absente : Patrimoine');
		return;
	}
	const headers = headerIndex(patrimoine);
	for (const assetClass of ASSET_CLASS_DEFAULTS) {
		const column = assetClass.excelSheet ? headers.get(normalizeHeader(assetClass.excelSheet)) : undefined;
		if (!column) {
			continue;
		}
		const taxRate = cellNumber(patrimoine.getRow(2).getCell(column).value);
		const risk = cellNumber(patrimoine.getRow(3).getCell(column).value);
		const expected = cellNumber(patrimoine.getRow(10).getCell(column).value);
		if (taxRate !== null && risk !== null && expected !== null) {
			parsed.classParams.push({code: assetClass.code, taxRate, risk, expectedNetReturn: expected});
		}
	}
	const labelled = (label: string): number | null => {
		for (let row = 14; row <= 50; row++) {
			if (normalizeHeader(cellText(patrimoine.getCell(`A${row}`).value)) === normalizeHeader(label)) {
				return cellNumber(patrimoine.getCell(`B${row}`).value);
			}
		}
		return null;
	};
	const gross = labelled('Patrimoine Brut');
	const debts = labelled('Dettes');
	const lastMonth =
		parsed.controls
			.filter((c) => c.kind === 'total_enregistre')
			.map((c) => c.month)
			.sort((a, b) => a.localeCompare(b))
			.at(-1) ?? '';
	if (gross !== null) {
		parsed.controls.push({kind: 'patrimoine_brut', key: 'patrimoine', month: lastMonth, valueCents: toCents(gross)});
	}
	if (debts !== null) {
		parsed.controls.push({kind: 'dettes', key: 'patrimoine', month: lastMonth, valueCents: toCents(debts)});
	}
	const target = labelled('Objectif Patrimoine');
	const years = labelled('Objectif Années');
	if (target !== null && years !== null) {
		parsed.wealthGoal = {targetCents: toCents(target), years, presentCents: toCents(gross ?? 0)};
	}
};

const EXCEL_SOURCE = (fileName: string): SourceInfo => ({label: `excel:${fileName}`, kind: 'excel'});

/** Écrit le contenu lu dans la base (idempotent). */
const writeBanque = (tx: Tx, report: ImportReport, parsed: ParsedBanque, fileName: string, today: DateTime): void => {
	const source = EXCEL_SOURCE(fileName);
	report.warnings.push(...parsed.warnings);

	// Crée dynamiquement les comptes et crédits découverts dans le classeur s'ils n'existent pas encore
	for (const meta of parsed.accountsMeta) {
		if (!accountIdByKey(tx, meta.key)) {
			tx.insert(accounts)
				.values({
					key: meta.key,
					name: meta.name,
					institutionId: ensureInstitution(tx, meta.institution),
					assetClassId: assetClassIdOf(tx, meta.assetClass),
					envelope: meta.envelope,
					manual: meta.manual,
				})
				.onConflictDoNothing()
				.run();
		}
	}
	for (const loanMeta of parsed.loansMeta) {
		if (!loanIdByKey(tx, loanMeta.key)) {
			tx.insert(loans)
				.values({key: loanMeta.key, name: loanMeta.name, monthlyPaymentCents: loanMeta.monthlyPaymentCents ?? null})
				.onConflictDoNothing()
				.run();
		}
	}

	for (const balance of parsed.balances) {
		const accountId = accountIdByKey(tx, balance.accountKey);
		if (accountId) {
			upsertBalance(tx, report, {accountId, date: balance.date, valueCents: balance.valueCents, source});
		}
	}
	for (const gain of parsed.gains) {
		const assetClassId = assetClassIdOf(tx, gain.assetClass);
		const sourceId = sourceIdOf('gain', gain.assetClass, gain.month, source.label);
		tx.insert(performanceSnapshots)
			.values({assetClassId, month: gain.month, gainCents: gain.gainCents, source: source.label, sourceRank: SOURCE_RANK.excel, sourceId})
			.onConflictDoUpdate({target: performanceSnapshots.sourceId, set: {gainCents: gain.gainCents}})
			.run();
	}
	for (const control of parsed.controls) {
		tx.insert(controlValues)
			.values({...control, source: source.label})
			.onConflictDoUpdate({target: [controlValues.kind, controlValues.key, controlValues.month], set: {valueCents: control.valueCents, source: source.label}})
			.run();
	}
	const todayIso = today.toISODate() ?? '';
	// Après le dernier « Total Enregistré » des crédits, la feuille ne contient que l'amortissement prévu
	const lastRecordedCredit = parsed.controls
		.filter((c) => c.kind === 'total_enregistre' && c.key === 'credits' && c.valueCents > 0)
		.map((c) => c.month)
		.sort((a, b) => a.localeCompare(b))
		.at(-1);
	const isProjection = (date: string): boolean => date > todayIso || (lastRecordedCredit !== undefined && monthOf(date) > lastRecordedCredit);
	for (const loan of parsed.loans) {
		const loanId = loanIdByKey(tx, loan.loanKey);
		if (loanId) {
			upsertLoanSnapshot(tx, report, {loanId, date: loan.date, outstandingCents: loan.outstandingCents, projection: isProjection(loan.date), source});
		}
	}
	for (const summary of parsed.summaries) {
		tx.insert(monthlySummaries)
			.values({...summary, source: source.label})
			.onConflictDoUpdate({target: monthlySummaries.month, set: {...summary, source: source.label}})
			.run();
	}
	for (const params of parsed.classParams) {
		tx.update(assetClasses)
			.set({taxRate: params.taxRate, risk: params.risk, expectedNetReturn: params.expectedNetReturn})
			.where(eq(assetClasses.code, params.code))
			.run();
	}
	const dates = parsed.referenceDates;
	if (dates.seriousInvestmentStart && dates.similarSalaryStart && dates.yearStart) {
		tx.update(profile)
			.set({seriousInvestmentStart: dates.seriousInvestmentStart, similarSalaryStart: dates.similarSalaryStart, yearStart: dates.yearStart})
			.where(eq(profile.id, 1))
			.run();
	}
	// L'objectif « patrimoine » de la feuille Patrimoine devient le premier objectif, une seule fois
	const goal = parsed.wealthGoal;
	const goalName = 'Patrimoine de 100 000 €';
	if (goal && !tx.select({id: goals.id}).from(goals).where(eq(goals.name, goalName)).get()) {
		tx.insert(goals)
			.values({
				name: goalName,
				type: 'autre',
				description: `Objectif repris de Banque.xlsx : ${goal.targetCents / 100} € en ${goal.years} ans`,
				targetCents: goal.targetCents,
				targetDate: today.plus({years: goal.years}).startOf('month').toISODate() ?? '',
				allocatedCents: goal.presentCents,
				priority: 3,
				assumedReturn: 0.05,
			})
			.run();
		report.created++;
	}
};

/** Importe `Banque.xlsx` : soldes par compte, gains mensuels, crédits, budget mensuel, paramètres et objectif. */
export const importBanque = async ({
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
	const parsed = await parseBanque(input);
	return runImport(db, dryRun, (tx, report) => writeBanque(tx, report, parsed, fileName, today));
};
