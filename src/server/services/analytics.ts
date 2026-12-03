import 'server-only';
import type {
	AccountsYieldDto,
	BudgetDto,
	BudgetForecastMonthDto,
	BudgetHistoryPointDto,
	BudgetPlanMode,
	FiStatusDto,
	GoalsDto,
	OverviewDto,
	PatrimonyDto,
} from '@core/interfaces/api';
import {YIELD_TRANSACTION_TYPES, type AssetClassCode, type HealthLevel, type SpendingGroup} from '@core/interfaces/finance';
import {
	comparePlanToActual,
	computeGroupSplit,
	computeMonthlyBudget,
	computeSavingsCapacity,
	rollingAverage,
	type CategoryAmount,
} from '@core/metrics/budget';
import {
	computeAllocationScores,
	computeAllocationScoresExcel,
	computeClassPerformance,
	computePortfolioReturns,
	type ClassMonth,
	type ClassPerformance,
} from '@core/metrics/class-performance';
import {yearlyProjection} from '@core/metrics/compounding';
import {computeFiStatus} from '@core/metrics/fire';
import {computeForecastHistory, forecastNextMonth, type WealthMonth} from '@core/metrics/forecast';
import {planGoals} from '@core/metrics/goals';
import {average, sumCents} from '@core/metrics/money';
import {addMonths, currentMonth, lastMonths, monthOf, monthRange, type MonthKey} from '@core/metrics/months';
import {classTotalsByMonth, computeNetWorth, netWorthEvolution} from '@core/metrics/net-worth';
import {buildRecommendations} from '@core/metrics/recommendations';
import {computeIdleCash, emergencyFundLevel, emergencyFundMonths} from '@core/metrics/savings';
import {gapToReferenceRate, simpleAnnualizedYield, xirr} from '@core/metrics/yields';
import {DateTime} from 'luxon';
import type {FinanceData} from './finance-data';

/**
 * Assemble les indicateurs à partir des données de base. Aucune formule ici : uniquement de la sélection
 * de données et des appels à `src/core/metrics`.
 */

const EXPENSE_GROUPS = ['besoins', 'envies', 'remboursements'] as const;

/** Mois couverts par le réel du budget annuel (pas de transactions détaillées). */
const actualMonths = (data: FinanceData): Array<MonthKey> =>
	[...new Set(data.actuals.map((a) => a.month))].sort((a, b) => a.localeCompare(b));

const groupOf = (data: FinanceData, categoryId: number) => data.categories.find((c) => c.id === categoryId)?.group;

/** Dépenses (besoins, envies, crédits) et revenus d'un mois du budget annuel. */
const budgetAnnuelMonth = (data: FinanceData, month: MonthKey): {incomeCents: number; expensesCents: number; savedCents: number} => {
	const ofMonth = data.actuals.filter((a) => a.month === month);
	const total = (groups: ReadonlyArray<string>): number =>
		sumCents(ofMonth.filter((a) => groups.includes(groupOf(data, a.categoryId) ?? '')).map((a) => a.actualCents));
	return {incomeCents: total(['revenus']), expensesCents: total(EXPENSE_GROUPS), savedCents: total(['epargne'])};
};

/** Mois des transactions détaillées. */
const transactionMonths = (data: FinanceData): Array<MonthKey> =>
	[...new Set(data.transactions.map((t) => monthOf(t.date)))].sort((a, b) => a.localeCompare(b));

/** Série mensuelle des dépenses, de la meilleure source disponible pour chaque mois. */
export const monthlyExpensesSeries = (data: FinanceData): Array<{month: MonthKey; valueCents: number; incomeCents: number}> => {
	const series = new Map<MonthKey, {month: MonthKey; valueCents: number; incomeCents: number}>();
	for (const month of actualMonths(data)) {
		const budget = budgetAnnuelMonth(data, month);
		series.set(month, {month, valueCents: budget.expensesCents, incomeCents: budget.incomeCents});
	}
	// Les transactions détaillées priment sur l'agrégat de l'Excel quand elles existent
	for (const month of transactionMonths(data)) {
		const budget = computeMonthlyBudget(data.transactions, month);
		if (budget.expensesCents > 0 && budget.incomeCents > 0) {
			series.set(month, {month, valueCents: budget.expensesCents, incomeCents: budget.incomeCents});
		}
	}
	return [...series.values()].sort((a, b) => a.month.localeCompare(b.month));
};

/** Total du patrimoine brut par mois et gains du mois (feuille Bilan recalculée). */
export const wealthMonths = (data: FinanceData): Array<WealthMonth> => {
	const totals = classTotalsByMonth({accounts: data.accounts, balances: data.balances});
	const byMonth = new Map<MonthKey, WealthMonth>();
	for (const [, months] of totals) {
		for (const [month, value] of months) {
			const current = byMonth.get(month) ?? {month, totalCents: 0, gainCents: 0};
			byMonth.set(month, {...current, totalCents: current.totalCents + value});
		}
	}
	for (const gain of data.gains) {
		const current = byMonth.get(gain.month);
		if (current) {
			byMonth.set(gain.month, {...current, gainCents: current.gainCents + gain.gainCents});
		}
	}
	return [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month));
};

/** Épargne mensuelle moyenne : variation moyenne du patrimoine depuis le début d'année (« Epargne Moy » de l'Excel). */
export const averageMonthlySaving = (data: FinanceData): number | null => {
	const months = wealthMonths(data);
	const start = monthOf(data.profile.yearStart);
	const variations = months
		.map((point, index) => ({month: point.month, variation: index === 0 ? null : point.totalCents - (months[index - 1]?.totalCents ?? 0)}))
		.filter((point): point is {month: string; variation: number} => point.variation !== null && point.month >= start);
	return average(variations.map((point) => point.variation));
};

/** Salaire mensuel : profil, sinon moyenne de la feuille Budget depuis le « salaire similaire », sinon revenus du budget. */
export const monthlySalary = (data: FinanceData): number | null => {
	if (data.profile.netMonthlyIncomeCents) {
		return data.profile.netMonthlyIncomeCents;
	}
	const since = monthOf(data.profile.similarSalaryStart);
	const salaries = data.summaries.filter((s) => s.month >= since && s.salaryCents > 0).map((s) => s.salaryCents);
	return average(salaries) ?? average(monthlyExpensesSeries(data).map((m) => m.incomeCents));
};

/** Performances par classe sur l'historique complet. */
export const classPerformances = (data: FinanceData, today: DateTime): Array<ClassPerformance & {label: string}> => {
	const totals = classTotalsByMonth({accounts: data.accounts, balances: data.balances});
	const worth = computeNetWorth({accounts: data.accounts, balances: data.balances, debts: [], at: today.toISODate() ?? ''});
	return data.classes
		.filter((params) => params.code !== 'bien')
		.map((params) => {
			const values = totals.get(params.code) ?? new Map<MonthKey, number>();
			const gains = new Map(data.gains.filter((g) => g.assetClass === params.code).map((g) => [g.month, g.gainCents]));
			const months: Array<ClassMonth> = [...new Set([...values.keys(), ...gains.keys()])].map((month) => ({
				month,
				valueCents: values.get(month) ?? null,
				gainCents: gains.get(month) ?? null,
			}));
			const performance = computeClassPerformance({
				params,
				months,
				dates: {seriousInvestmentStart: data.profile.seriousInvestmentStart, similarSalaryStart: data.profile.similarSalaryStart},
				grossTotalCents: worth.grossCents - (worth.byAssetClass.bien ?? 0),
				today,
			});
			// La valeur actuelle est le solde du jour, pas le dernier mois de l'historique
			const valueCents = worth.byAssetClass[params.code] ?? 0;
			const grossInvested = worth.grossCents - (worth.byAssetClass.bien ?? 0);
			return {...performance, valueCents, share: grossInvested === 0 ? 0 : valueCents / grossInvested, label: params.label};
		});
};

export const getFiStatus = (data: FinanceData, today: DateTime): FiStatusDto => {
	const portfolio = computePortfolioReturns(classPerformances(data, today));
	const worth = computeNetWorth({accounts: data.accounts, balances: data.balances, debts: data.debts, at: today.toISODate() ?? ''});
	const expenses = rollingAverage(monthlyExpensesSeries(data), currentMonth(today), 12);
	const salary = monthlySalary(data);
	const saving = averageMonthlySaving(data);
	const status = computeFiStatus({
		definition: data.profile.fiDefinition,
		annualExpensesCents: (expenses ?? 0) * 12,
		withdrawalRate: data.profile.fiWithdrawalRate,
		monthlySalaryCents: salary ?? 0,
		netAnnualReturn: portfolio.netAnnualReturn ?? 0,
		investedCents: worth.investedCents,
		monthlySavingCents: saving ?? 0,
		assumedAnnualReturn: data.profile.fiAssumedReturn,
	});
	return {
		...status,
		monthlySalaryCents: salary,
		netAnnualReturn: portfolio.netAnnualReturn,
		investedCents: worth.investedCents,
		monthlySavingCents: saving,
		annualExpensesCents: expenses === null ? null : expenses * 12,
		assumedAnnualReturn: data.profile.fiAssumedReturn,
	};
};

export const getGoals = (data: FinanceData, today: DateTime): GoalsDto => {
	const fi = getFiStatus(data, today);
	const available = Math.max(0, Math.round(averageMonthlySaving(data) ?? 0));
	const plans = planGoals({
		goals: data.goals,
		availableMonthlySavingsCents: available,
		fiNumberCents: fi.fiNumberCents,
		riskTolerance: data.profile.riskTolerance,
		today,
		horizonRules: {shortTermMonths: data.profile.shortTermMonths, mediumTermMonths: data.profile.mediumTermMonths},
	});
	return {
		availableMonthlySavingsCents: available,
		goals: plans.map((plan) => {
			const goal = data.goals.find((g) => g.id === plan.id);
			if (!goal) {
				throw new Error(`Objectif ${plan.id} introuvable`);
			}
			return {...goal, ...plan, goalStatus: goal.status, description: goal.description};
		}),
	};
};

/** Taux du meilleur livret (taux saisi sur un compte, sinon le taux de référence). */
const bestSavingsRate = (data: FinanceData): number =>
	Math.max(data.profile.referenceRate, ...data.accounts.filter((a) => a.assetClass === 'livrets').map((a) => a.annualRate ?? 0));

const healthLevel = (openErrors: number, openWarnings: number): HealthLevel => {
	if (openErrors > 0) {
		return 'rouge';
	}
	return openWarnings > 0 ? 'orange' : 'vert';
};

export const getOverview = (
	data: FinanceData,
	today: DateTime,
	health: {openErrors: number; openWarnings: number; lastSyncAt: string | null}
): OverviewDto => {
	const at = today.toISODate() ?? '';
	const worth = computeNetWorth({accounts: data.accounts, balances: data.balances, debts: data.debts, at});
	const month = currentMonth(today);
	const expensesSeries = monthlyExpensesSeries(data);
	const expenses12 = rollingAverage(expensesSeries, month, 12);
	const last12 = expensesSeries.filter((point) => point.month <= month).slice(-12);
	const income12 = sumCents(last12.map((p) => p.incomeCents));
	const savingsRate12m = income12 === 0 ? null : (income12 - sumCents(last12.map((p) => p.valueCents))) / income12;
	const emergencyMonths = emergencyFundMonths({availableCashCents: worth.availableCents, averageMonthlyExpensesCents: expenses12 ?? 0});
	const idleCash = computeIdleCash({
		currentAccountsCents: worth.byAssetClass.comptes_courants ?? 0,
		averageMonthlyExpensesCents: expenses12 ?? 0,
		savingsRate: bestSavingsRate(data),
	});
	const performances = classPerformances(data, today);
	const goalsDto = getGoals(data, today);
	const labels = new Map(data.classes.map((c) => [c.code, c.label]));

	return {
		asOf: at,
		lastDataDate: data.balances.map((b) => b.date).filter((d) => d <= at).sort((a, b) => a.localeCompare(b)).at(-1) ?? null,
		netWorth: {
			grossCents: worth.grossCents,
			debtsCents: worth.debtsCents,
			netCents: worth.netCents,
			availableCents: worth.availableCents,
			investedCents: worth.investedCents,
		},
		byAssetClass: Object.entries(worth.byAssetClass)
			.map(([code, valueCents]) => ({
				code: code as AssetClassCode, // clés de `byAssetClass`, typées AssetClassCode à la construction
				label: labels.get(code as AssetClassCode) ?? code,
				valueCents: valueCents ?? 0,
				share: worth.grossCents === 0 ? 0 : (valueCents ?? 0) / worth.grossCents,
			}))
			.sort((a, b) => b.valueCents - a.valueCents),
		byInstitution: Object.entries(worth.byInstitution)
			.map(([name, valueCents]) => ({name, valueCents}))
			.sort((a, b) => b.valueCents - a.valueCents),
		evolution: netWorthEvolution({accounts: data.accounts, balances: data.balances, debts: data.debts, months: lastMonths(month, 12)}),
		savingsRate12m,
		averageMonthlySavingCents: averageMonthlySaving(data),
		averageMonthlyExpensesCents: expenses12,
		emergency: {
			months: emergencyMonths,
			level: emergencyMonths === null ? null : emergencyFundLevel(emergencyMonths, {min: data.profile.emergencyTargetMonths, max: 6}),
			targetMonths: data.profile.emergencyTargetMonths,
		},
		idleCash,
		fi: getFiStatus(data, today),
		health: {
			level: healthLevel(health.openErrors, health.openWarnings),
			openAlerts: health.openErrors + health.openWarnings,
			lastSyncAt: health.lastSyncAt,
		},
		recommendations: buildRecommendations({
			idleCash,
			savingsAccountRate: bestSavingsRate(data),
			emergencyMonths,
			averageMonthlyExpensesCents: expenses12 ?? 0,
			emergencyTargetMonths: data.profile.emergencyTargetMonths,
			goalPlans: goalsDto.goals,
			goalNames: new Map(data.goals.map((g) => [g.id, g.name])),
			goalDates: new Map(data.goals.map((g) => [g.id, g.targetDate])),
			allocationScores: computeAllocationScores(performances),
		}),
	};
};

export const getPatrimony = (data: FinanceData, today: DateTime): PatrimonyDto => {
	const performances = classPerformances(data, today);
	const scores = computeAllocationScores(performances);
	const scoresExcel = computeAllocationScoresExcel(performances);
	const portfolio = computePortfolioReturns(performances);
	const months = wealthMonths(data);
	const saving = Math.max(0, Math.round(averageMonthlySaving(data) ?? 0));
	const worth = computeNetWorth({accounts: data.accounts, balances: data.balances, debts: [], at: today.toISODate() ?? ''});
	const present = worth.grossCents - (worth.byAssetClass.bien ?? 0);
	const project = (rate: number | null) =>
		rate === null ? [] : yearlyProjection({presentValueCents: present, monthlySavingCents: saving, annualRate: rate, years: 20});

	return {
		classes: performances.map((performance) => ({
			...performance,
			allocation: scores.find((s) => s.code === performance.code) ?? {code: performance.code, riskAdjustedReturn: 0, targetShare: 0, score: 0},
			allocationExcel: scoresExcel.find((s) => s.code === performance.code) ?? {code: performance.code, riskAdjustedReturn: 0, targetShare: 0, score: 0},
		})),
		portfolio,
		forecastHistory: computeForecastHistory(months),
		nextMonthForecastCents: forecastNextMonth(months),
		projection: {
			monthlySavingCents: saving,
			observedReturn: portfolio.netAnnualReturn,
			expectedReturn: portfolio.expectedNetReturn,
			observed: project(portfolio.netAnnualReturn),
			expected: project(portfolio.expectedNetReturn),
		},
	};
};

/**
 * Résout le budget prévu d'un mois :
 * - mois courant ou futur (`month >= currentMonth`) : applique le budget type par défaut (`budget_templates`)
 *   et le surcharge par toute ligne personnalisée de ce mois (`budget_plans`) ;
 * - mois passé (`month < currentMonth`) : uniquement les lignes enregistrées pour ce mois.
 */
const resolvePlansForMonth = (
	data: FinanceData,
	month: MonthKey,
	today: DateTime
): {plans: Array<{categoryId: number; plannedCents: number; isCustom: boolean}>; planMode: BudgetPlanMode} => {
	const custom = data.plans.filter((p) => p.month === month);
	const customByCategory = new Map(custom.map((p) => [p.categoryId, p.plannedCents]));
	const isCurrentOrFuture = month >= currentMonth(today);

	if (!isCurrentOrFuture) {
		return {
			plans: custom.map((p) => ({categoryId: p.categoryId, plannedCents: p.plannedCents, isCustom: true})),
			planMode: custom.length > 0 ? 'custom' : 'none',
		};
	}

	const merged = new Map<number, {categoryId: number; plannedCents: number; isCustom: boolean}>();
	for (const tpl of data.templates) {
		if (tpl.plannedCents > 0) {
			merged.set(tpl.categoryId, {categoryId: tpl.categoryId, plannedCents: tpl.plannedCents, isCustom: false});
		}
	}
	for (const [categoryId, plannedCents] of customByCategory) {
		merged.set(categoryId, {categoryId, plannedCents, isCustom: true});
	}

	const planMode: BudgetPlanMode = custom.length > 0 ? 'custom' : merged.size > 0 ? 'default' : 'none';
	return {plans: [...merged.values()], planMode};
};

export const getBudget = (data: FinanceData, month: MonthKey, today: DateTime): BudgetDto => {
	const fromTransactions = computeMonthlyBudget(data.transactions, month);
	const useTransactions = fromTransactions.incomeCents > 0 || fromTransactions.expensesCents > 0;
	const hasAnnual = data.actuals.some((a) => a.month === month);
	const source = useTransactions ? 'transactions' : hasAnnual ? 'budget_annuel' : 'aucune';

	const actualByCategory: Array<{categoryId: number; amountCents: number}> = useTransactions
		? data.transactions
				.filter((t) => monthOf(t.date) === month && t.categoryId !== null && ['depense', 'frais', 'revenu'].includes(t.type))
				.map((t) => ({categoryId: t.categoryId ?? 0, amountCents: Math.abs(t.amountCents)}))
		: data.actuals.filter((a) => a.month === month).map((a) => ({categoryId: a.categoryId, amountCents: a.actualCents}));
	const {plans, planMode} = resolvePlansForMonth(data, month, today);
	const customFlags = new Map(plans.map((p) => [p.categoryId, p.isCustom]));
	const lines = comparePlanToActual(plans, actualByCategory).map((line) => {
		const category = data.categories.find((c) => c.id === line.categoryId);
		return {...line, isCustom: customFlags.get(line.categoryId) ?? false, categoryName: category?.name ?? '', group: category?.group ?? 'besoins'};
	});

	const annual = budgetAnnuelMonth(data, month);
	const incomeCents = useTransactions ? fromTransactions.incomeCents : annual.incomeCents;
	const expensesCents = useTransactions ? fromTransactions.expensesCents : annual.expensesCents;
	const amounts: Array<CategoryAmount> = lines
		.filter((line) => line.group !== 'revenus')
		.map((line) => ({categoryId: line.categoryId, group: line.group, amountCents: line.actualCents}));
	const reference: Record<SpendingGroup, number> = {besoins: data.profile.splitNeeds, envies: data.profile.splitWants, epargne: data.profile.splitSavings};
	const series = monthlyExpensesSeries(data);

	return {
		month,
		source,
		planMode,
		isForecast: month >= currentMonth(today),
		incomeCents,
		expensesCents,
		savingsCents: incomeCents - expensesCents,
		savingsRate: incomeCents === 0 ? null : (incomeCents - expensesCents) / incomeCents,
		lines: lines.sort((a, b) => a.group.localeCompare(b.group) || b.actualCents - a.actualCents),
		split: computeGroupSplit({amounts, incomeCents, reference}),
		rollingExpenses3mCents: rollingAverage(series, month, 3),
		rollingExpenses12mCents: rollingAverage(series, month, 12),
	};
};

/** Budgets prévus des prochains mois (budget par défaut ou personnalisé) et patrimoine projeté. */
export const getBudgetForecast = (data: FinanceData, monthsAhead: number, today: DateTime): Array<BudgetForecastMonthDto> => {
	const start = currentMonth(today);
	const worth = computeNetWorth({accounts: data.accounts, balances: data.balances, debts: data.debts, at: today.toISODate() ?? ''});
	let wealth = worth.netCents;
	return monthRange(start, addMonths(start, Math.max(0, monthsAhead - 1))).map((month) => {
		const {plans, planMode} = resolvePlansForMonth(data, month, today);
		const total = (groups: ReadonlyArray<string>): number =>
			sumCents(plans.filter((p) => groups.includes(groupOf(data, p.categoryId) ?? '')).map((p) => p.plannedCents));
		const plannedIncomeCents = total(['revenus']);
		const plannedExpensesCents = total(EXPENSE_GROUPS);
		const plannedSavingsCents = total(['epargne']);
		const plannedBalanceCents = plannedIncomeCents - plannedExpensesCents - plannedSavingsCents;
		wealth += plannedIncomeCents - plannedExpensesCents;
		return {month, planMode, plannedIncomeCents, plannedExpensesCents, plannedSavingsCents, plannedBalanceCents, projectedWealthCents: wealth};
	});
};

/** Historique de la feuille Budget : capacité d'épargne et taux mois par mois. */
export const getBudgetHistory = (data: FinanceData): Array<BudgetHistoryPointDto> =>
	[...data.summaries]
		.sort((a, b) => a.month.localeCompare(b.month))
		.map((summary) => {
			const capacity = computeSavingsCapacity(summary);
			return {month: summary.month, salaryCents: summary.salaryCents, capacityCents: capacity.capacityCents, rate: capacity.rate};
		});

/** Rentabilité par compte sur les `periodMonths` derniers mois. */
export const getAccountYields = (data: FinanceData, periodMonths: number, today: DateTime): AccountsYieldDto => {
	const at = today.toISODate() ?? '';
	const from = today.minus({months: periodMonths}).toISODate() ?? '';
	const days = periodMonths * 30.4375;
	const performances = classPerformances(data, today);
	const expenses12 = rollingAverage(monthlyExpensesSeries(data), currentMonth(today), 12) ?? 0;
	const worth = computeNetWorth({accounts: data.accounts, balances: data.balances, debts: [], at});

	const accountsDto = data.accounts.map((account) => {
		const points = data.balances.filter((b) => b.accountId === account.id && b.date <= at).sort((a, b) => a.date.localeCompare(b.date));
		const last = points.at(-1);
		const inPeriod = points.filter((p) => p.date >= from);
		const averageBalanceCents = average(inPeriod.map((p) => p.valueCents));
		const flows = data.transactions.filter((t) => t.accountId === account.id && t.date >= from && t.date <= at);
		const incomeCents = sumCents(flows.filter((t) => YIELD_TRANSACTION_TYPES.includes(t.type)).map((t) => t.amountCents));
		const simpleYield = averageBalanceCents === null ? null : simpleAnnualizedYield({incomeCents, averageBalanceCents, days});
		// XIRR : valeur de départ et versements en sorties, retraits et valeur finale en entrées
		const start = inPeriod[0];
		const movements = flows.filter((t) => t.type === 'versement' || t.type === 'retrait');
		const accountXirr =
			start && last && start.date < last.date
				? xirr([
						{date: start.date, amountCents: -start.valueCents},
						...movements.map((t) => ({date: t.date, amountCents: -t.amountCents})),
						{date: last.date, amountCents: last.valueCents},
					])
				: null;
		const classGrossReturn = performances.find((p) => p.code === account.assetClass)?.grossAnnualReturn ?? null;
		const effectiveYield = simpleYield ?? classGrossReturn;
		return {
			id: account.id,
			name: account.name,
			institution: account.institution,
			assetClass: account.assetClass,
			envelope: account.envelope,
			manual: account.manual,
			currency: account.currency,
			connectedProviders: account.connectedProviders,
			balanceCents: last?.valueCents ?? null,
			balanceDate: last?.date ?? null,
			balanceSource: last?.source ?? null,
			averageBalanceCents,
			incomeCents,
			simpleYield,
			xirr: accountXirr,
			classGrossReturn,
			gapToReferenceCents:
				last && effectiveYield !== null
					? gapToReferenceRate({balanceCents: last.valueCents, annualYield: effectiveYield, referenceRate: data.profile.referenceRate})
					: null,
		};
	});

	return {
		periodMonths,
		referenceRate: data.profile.referenceRate,
		accounts: accountsDto,
		idleCash: computeIdleCash({
			currentAccountsCents: worth.byAssetClass.comptes_courants ?? 0,
			averageMonthlyExpensesCents: expenses12,
			savingsRate: bestSavingsRate(data),
		}),
	};
};
