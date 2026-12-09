import 'server-only';
import type {
	AccountsYieldDto,
	BudgetDto,
	BudgetForecastMonthDto,
	BudgetHistoryPointDto,
	BudgetPlanMode,
	DebtsDto,
	FiStatusDto,
	GoalsDto,
	LoanDto,
	OverviewDto,
	PatrimonyDto,
} from '@core/interfaces/api';
import {EXPENSE_TRANSACTION_TYPES, NON_INVESTED_ASSET_CLASSES, YIELD_TRANSACTION_TYPES, type AssetClassCode, type CategoryGroup, type SpendingGroup} from '@core/interfaces/finance';
import {accountIncomeCents, bestAccountByClass, calendarYearIncome, classMonthlyGains, type BestAccount} from '@core/metrics/account-interest';
import {
	applyAutoSavingsPlan,
	comparePlanToActual,
	computeGroupSplit,
	computeMonthlyBudget,
	computeSavingsCapacity,
	rollingAverage,
	type CategoryAmount,
} from '@core/metrics/budget';
import {
	computeAllocationScores,
	computeClassPerformance,
	computePortfolioReturns,
	computeRebalancingAdvices,
	computeWealthAdvices,
	type ClassMonth,
	type ClassPerformance,
} from '@core/metrics/class-performance';
import {yearlyProjection} from '@core/metrics/compounding';
import {computeFiStatus} from '@core/metrics/fire';
import {computeForecastHistory, forecastNextMonth, type WealthMonth} from '@core/metrics/forecast';
import {planGoals, resolveGoalAllocatedCents, summarizeGoalTransactions} from '@core/metrics/goals';
import {average, sumCents} from '@core/metrics/money';
import {addMonths, currentMonth, lastMonths, monthOf, monthRange, type MonthKey} from '@core/metrics/months';
import {classTotalsByMonth, computeNetWorth, dailyNetWorth, latestAccountBalances, netWorthEvolution} from '@core/metrics/net-worth';

/** Profondeur de la courbe quotidienne du patrimoine net (tableau de bord). */
const DAILY_EVOLUTION_DAYS = 365;
import {impliedAnnualRate, prepaymentAdvice, projectLoan} from '@core/metrics/debts';
import {buildRecommendations} from '@core/metrics/recommendations';
import {computeIdleCash, computeMonthlySavingBreakdown, emergencyFundLevel, emergencyFundMonths} from '@core/metrics/savings';
import {accountXirrFlows, gapToReferenceRate, simpleAnnualizedYield, xirr} from '@core/metrics/yields';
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

/** Identifiants des catégories du groupe « épargne », exclues des dépenses de consommation. */
const savingsCategoryIdsOf = (data: FinanceData): Set<number> =>
	new Set(data.categories.filter((c) => c.group === 'epargne').map((c) => c.id));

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
	const savingsIds = savingsCategoryIdsOf(data);
	for (const month of transactionMonths(data)) {
		const budget = computeMonthlyBudget(data.transactions, month, savingsIds);
		if (budget.expensesCents > 0 && budget.incomeCents > 0) {
			series.set(month, {month, valueCents: budget.expensesCents, incomeCents: budget.incomeCents});
		}
	}
	return [...series.values()].sort((a, b) => a.month.localeCompare(b.month));
};

/** Total du patrimoine brut par mois et gains du mois (feuille Bilan recalculée). */
export const wealthMonths = (data: FinanceData, today: DateTime = DateTime.now()): Array<WealthMonth> => {
	const totals = classTotalsByMonth({accounts: data.accounts, balances: data.balances, upTo: currentMonth(today)});
	const byMonth = new Map<MonthKey, WealthMonth>();
	for (const [code, months] of totals) {
		if (NON_INVESTED_ASSET_CLASSES.includes(code)) {
			continue;
		}
		for (const [month, value] of months) {
			const current = byMonth.get(month) ?? {month, totalCents: 0, gainCents: 0};
			byMonth.set(month, {...current, totalCents: current.totalCents + value});
		}
	}
	for (const gain of classMonthlyGains(data.gains)) {
		if (NON_INVESTED_ASSET_CLASSES.includes(gain.assetClass)) {
			continue;
		}
		const current = byMonth.get(gain.month);
		if (current) {
			byMonth.set(gain.month, {...current, gainCents: current.gainCents + gain.gainCents});
		}
	}
	return [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month));
};

/** Épargne mensuelle moyenne (patrimoine net et capacité hors dépenses liées aux objectifs). */
export const savingBreakdown = (data: FinanceData) =>
	computeMonthlySavingBreakdown({
		wealthMonths: wealthMonths(data),
		startDate: data.profile.yearStart,
		transactions: data.transactions,
	});

/** Épargne mensuelle moyenne : variation moyenne du patrimoine depuis le début d'année (« Epargne Moy » de l'Excel). */
export const averageMonthlySaving = (data: FinanceData): number | null => savingBreakdown(data).wealthMonthlySavingCents;

/** Salaire mensuel : profil, sinon moyenne de la feuille Budget, sinon salaire versé (12 derniers mois), depuis le « salaire similaire » ; à défaut, revenus du budget. */
export const monthlySalary = (data: FinanceData): number | null => {
	if (data.profile.netMonthlyIncomeCents) {
		return data.profile.netMonthlyIncomeCents;
	}
	const since = monthOf(data.profile.similarSalaryStart);
	const salaries = data.summaries.filter((s) => s.month >= since && s.salaryCents > 0).map((s) => s.salaryCents);
	if (salaries.length) {
		return average(salaries);
	}
	// Salaire moyen des 12 derniers mois où il a été versé (catégorie « Salaire » des opérations)
	const fromTransactions = getBudgetHistory(data).filter((point) => point.salaryCents > 0 && point.month >= since).slice(-12);
	return average(fromTransactions.map((point) => point.salaryCents)) ?? average(monthlyExpensesSeries(data).map((m) => m.incomeCents));
};

/**
 * Flux datés du TRI d'un compte sur une plage donnée (`fromDate` nul pour « Max », depuis l'ouverture du compte).
 * Retourne un tableau vide s'il n'y a pas au moins deux points distincts.
 */
const accountFlowsInRange = (
	data: FinanceData,
	accountId: number,
	fromDate: string | null,
	atDate: string
) => {
	const points = data.balances
		.filter((b) => b.accountId === accountId && b.date <= atDate)
		.sort((a, b) => a.date.localeCompare(b.date));
	const last = points.at(-1);
	const inPeriod = fromDate ? points.filter((p) => p.date >= fromDate) : points;
	const start = inPeriod[0];
	if (!start || !last || start.date >= last.date) {
		return {points, start: null as typeof start | null, last, flows: [], xirrFlows: [] as ReturnType<typeof accountXirrFlows>};
	}
	const effectiveFrom = fromDate ?? start.date;
	const operations = data.transactions.filter((t) => t.accountId === accountId && t.date >= effectiveFrom && t.date <= atDate);
	const xirrFlows = accountXirrFlows({
		start: {
			...start,
			startOfDay:
				start.valueCents === 0 ||
				(!start.source.startsWith('calcul:') && !start.source.startsWith('marche:')),
		},
		end: last,
		operations,
		trades: data.tradeAttributions.filter((trade) => trade.accountId === accountId),
	});
	return {points, start, last, flows: operations, xirrFlows};
};

/** Performances par classe sur l'historique complet : rendement basé sur le TRI max de chaque classe de placement. */
export const classPerformances = (data: FinanceData, today: DateTime): Array<ClassPerformance & {label: string; enabled: boolean}> => {
	const at = today.toISODate() ?? '';
	const totals = classTotalsByMonth({accounts: data.accounts, balances: data.balances, upTo: currentMonth(today)});
	const worth = computeNetWorth({accounts: data.accounts, balances: data.balances, debts: [], at});
	const classGains = classMonthlyGains(data.gains);
	const grossInvested = worth.investedCents;
	return data.classes
		.filter((params) => !NON_INVESTED_ASSET_CLASSES.includes(params.code))
		.map((params) => {
			const values = totals.get(params.code) ?? new Map<MonthKey, number>();
			const gains = new Map(classGains.filter((g) => g.assetClass === params.code).map((g) => [g.month, g.gainCents]));
			const months: Array<ClassMonth> = [...new Set([...values.keys(), ...gains.keys()])].map((month) => ({
				month,
				valueCents: values.get(month) ?? null,
				gainCents: gains.get(month) ?? null,
			}));
			const performance = computeClassPerformance({
				params,
				months,
				dates: {seriousInvestmentStart: data.profile.seriousInvestmentStart, similarSalaryStart: data.profile.similarSalaryStart},
				grossTotalCents: grossInvested,
				today,
			});
			const valueCents = worth.byAssetClass[params.code] ?? 0;
			let grossAnnualReturn = params.code === 'comptes_courants' ? null : performance.grossAnnualReturn;
			if (params.code === 'livrets') {
				const livretYields = data.accounts
					.filter((a) => a.assetClass === 'livrets')
					.map((a) => {
						const points = data.balances.filter((b) => b.accountId === a.id && b.date <= at).sort((x, y) => x.date.localeCompare(y.date));
						const yearly = calendarYearIncome({
							year: today.year - 1,
							gains: data.gains.filter((g) => g.accountId === a.id),
							yieldFlows: data.transactions.filter((t) => t.accountId === a.id && (t.type === 'interet' || t.type === 'dividende' || t.type === 'frais')),
							balances: points,
						});
						const bal = points.at(-1)?.valueCents ?? 0;
						return yearly && yearly.annualYield !== null && bal > 0 ? {bal, yield: yearly.annualYield} : null;
					})
					.filter((item): item is {bal: number; yield: number} => item !== null);
				const totalLivretBal = livretYields.reduce((sum, item) => sum + item.bal, 0);
				if (totalLivretBal > 0) {
					grossAnnualReturn = livretYields.reduce((sum, item) => sum + item.bal * item.yield, 0) / totalLivretBal;
				}
			} else if (params.risk > 0) {
				const classAccounts = data.accounts.filter((a) => a.assetClass === params.code);
				const pooledFlows = classAccounts.flatMap((a) => accountFlowsInRange(data, a.id, null, at).xirrFlows);
				const classTri = xirr(pooledFlows);
				if (classTri !== null) {
					grossAnnualReturn = classTri;
				}
			}
			return {
				...performance,
				grossAnnualReturn,
				valueCents,
				share: grossInvested === 0 ? 0 : valueCents / grossInvested,
				label: params.label,
				enabled: params.enabled ?? true,
			};
		});
};

/** Synthèse des rendements du portefeuille de placements (`risk > 0`) à partir du TRI max. */
const portfolioTriSummary = (
	data: FinanceData,
	performances: ReadonlyArray<ClassPerformance>,
	today: DateTime
) => {
	const base = computePortfolioReturns(performances);
	const at = today.toISODate() ?? '';
	const paramsByCode = new Map(data.classes.map((c) => [c.code, c]));
	const placements = performances.filter((c) => c.risk > 0);
	const placementAccounts = data.accounts.filter((a) => (paramsByCode.get(a.assetClass)?.risk ?? 0) > 0);
	const pooledTri = xirr(placementAccounts.flatMap((a) => accountFlowsInRange(data, a.id, null, at).xirrFlows));

	const valuedPlacements = placements.filter((c) => c.valueCents > 0);
	const totalPlacementValue = valuedPlacements.reduce((sum, c) => sum + c.valueCents, 0);
	const expectedNetReturn =
		totalPlacementValue > 0
			? valuedPlacements.reduce((sum, c) => sum + c.valueCents * c.expectedNetReturn, 0) / totalPlacementValue
			: base.expectedNetReturn;

	const measured = valuedPlacements.filter((c) => c.grossAnnualReturn !== null);
	const measuredValue = measured.reduce((sum, c) => sum + c.valueCents, 0);
	const weightedGross =
		measuredValue > 0
			? measured.reduce((sum, c) => sum + c.valueCents * (c.grossAnnualReturn ?? 0), 0) / measuredValue
			: null;
	const weightedNet =
		measuredValue > 0
			? measured.reduce((sum, c) => {
					const r = c.grossAnnualReturn ?? 0;
					const tax = paramsByCode.get(c.code)?.taxRate ?? 0;
					return sum + c.valueCents * (r < 0 ? r : r * (1 - tax));
				}, 0) / measuredValue
			: null;

	const grossAnnualReturn = pooledTri ?? weightedGross ?? base.grossAnnualReturn;
	const avgTaxRate =
		totalPlacementValue > 0
			? valuedPlacements.reduce((sum, c) => sum + c.valueCents * (paramsByCode.get(c.code)?.taxRate ?? 0), 0) /
				totalPlacementValue
			: 0;
	const netAnnualReturn =
		pooledTri !== null
			? pooledTri < 0
				? pooledTri
				: pooledTri * (1 - avgTaxRate)
			: (weightedNet ?? base.netAnnualReturn);

	return {
		...base,
		grossAnnualReturn,
		netAnnualReturn,
		expectedNetReturn,
	};
};

export const getFiStatus = (data: FinanceData, today: DateTime): FiStatusDto => {
	const portfolio = portfolioTriSummary(data, classPerformances(data, today), today);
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
	const at = today.toISODate() ?? '';
	const fi = getFiStatus(data, today);
	const breakdown = savingBreakdown(data);
	const availableProjects = Math.max(0, Math.round((breakdown.withoutGoalsMonthlySavingCents ?? breakdown.wealthMonthlySavingCents) ?? 0));
	const availableWealth = Math.max(0, Math.round(breakdown.wealthMonthlySavingCents ?? 0));
	const latest = latestAccountBalances(data.balances, at);
	const activeAccountById = new Map(data.accounts.filter((a) => a.active).map((a) => [a.id, a]));
	const balanceByAccount = new Map<number, number>(
		[...activeAccountById.keys()].flatMap((id) => {
			const balance = latest.get(id);
			return balance === undefined ? [] : [[id, balance]];
		})
	);
	const resolvedByGoal = new Map(
		data.goals.map((goal) => [
			goal.id,
			resolveGoalAllocatedCents({
				manualAllocatedCents: goal.allocatedCents,
				accountIds: goal.accountIds,
				balanceByAccount,
			}),
		])
	);
	const spentByGoal = summarizeGoalTransactions(data.transactions);
	const categoryNameById = new Map(data.categories.map((category) => [category.id, category.name]));
	const plans = planGoals({
		goals: data.goals.map((goal) => ({
			...goal,
			allocatedCents: resolvedByGoal.get(goal.id)?.totalAllocatedCents ?? goal.allocatedCents,
		})),
		availableMonthlySavingsCents: availableProjects,
		availableMonthlySavingsBySource: {projets: availableProjects, patrimoine: availableWealth},
		spentByGoal,
		fiNumberCents: fi.fiNumberCents,
		riskTolerance: data.profile.riskTolerance,
		today,
		horizonRules: {shortTermMonths: data.profile.shortTermMonths, mediumTermMonths: data.profile.mediumTermMonths},
	});
	return {
		availableMonthlySavingsCents: availableProjects,
		availableWealthMonthlySavingsCents: availableWealth,
		goals: plans.map((plan) => {
			const goal = data.goals.find((g) => g.id === plan.id);
			if (!goal) {
				throw new Error(`Objectif ${plan.id} introuvable`);
			}
			const resolved = resolvedByGoal.get(goal.id) ?? {linkedAccountsCents: 0, totalAllocatedCents: goal.allocatedCents};
			const spentSummary = spentByGoal.get(goal.id) ?? {spentCents: 0, linkedTransactionCount: 0};
			return {
				...goal,
				...plan,
				allocatedCents: resolved.totalAllocatedCents,
				manualAllocatedCents: goal.allocatedCents,
				linkedAccountsCents: resolved.linkedAccountsCents,
				accountIds: goal.accountIds,
				linkedAccountNames: goal.accountIds
					.map((id) => activeAccountById.get(id)?.name)
					.filter((name): name is string => Boolean(name)),
				description: goal.description,
				spentCents: spentSummary.spentCents,
				linkedTransactionCount: spentSummary.linkedTransactionCount,
				categoryId: goal.categoryId,
				categoryName: goal.categoryId !== null ? (categoryNameById.get(goal.categoryId) ?? null) : null,
			};
		}),
		accounts: [...activeAccountById.values()]
			.filter((a) => a.envelope !== 'bien')
			.sort((a, b) => a.name.localeCompare(b.name, 'fr'))
			.map((a) => ({
				id: a.id,
				name: a.name,
				institution: a.institution,
				balanceCents: latest.get(a.id) ?? null,
			})),
	};
};

/** Taux du meilleur livret (taux saisi sur un compte, sinon le taux de référence). */
export const bestSavingsRate = (data: FinanceData): number =>
	Math.max(data.profile.referenceRate, ...data.accounts.filter((a) => a.assetClass === 'livrets').map((a) => a.annualRate ?? 0));

/** Paramètres de profil utilisés pour l'allocation cible et les conseils patrimoniaux. */
const allocationProfileOf = (data: FinanceData, today: DateTime) => ({
	riskTolerance: data.profile.riskTolerance,
	referenceRate: data.profile.referenceRate,
	horizonYears:
		data.profile.birthYear !== null && data.profile.retirementAge !== null
			? Math.max(1, data.profile.retirementAge - (today.year - data.profile.birthYear))
			: null,
	taxByClass: new Map(data.classes.map((c) => [c.code, c.taxRate])),
});

export const getOverview = (
	data: FinanceData,
	today: DateTime,
	health: OverviewDto['health']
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
	const allocationProfile = allocationProfileOf(data, today);
	const goalsDto = getGoals(data, today);
	const breakdown = savingBreakdown(data);
	const labels = new Map(data.classes.map((c) => [c.code, c.label]));

	return {
		asOf: at,
		lastDataDate:
			data.balances
				.filter((b) => b.source !== 'calcul:portefeuille')
				.map((b) => b.date)
				.filter((d) => d <= at)
				.sort((a, b) => a.localeCompare(b))
				.at(-1) ?? null,
		netWorth: {
			grossCents: worth.grossCents,
			debtsCents: worth.debtsCents,
			netCents: worth.netCents,
			availableCents: worth.availableCents,
			investedCents: worth.investedCents,
			placedCents: worth.placedCents,
			estimatedCents: worth.estimatedCents,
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
		dailyEvolution: dailyNetWorth({
			accounts: data.accounts,
			balances: data.balances,
			debts: data.debts,
			transactions: data.transactions,
			from: today.minus({days: DAILY_EVOLUTION_DAYS}).toISODate() ?? at,
			to: at,
		}).map((point) => ({date: point.date, grossCents: point.grossCents, netCents: point.netCents})),
		savingsRate12m,
		averageMonthlySavingCents: breakdown.wealthMonthlySavingCents,
		averageMonthlySavingWithoutGoalsCents: breakdown.withoutGoalsMonthlySavingCents,
		averageMonthlyExpensesCents: expenses12,
		emergency: {
			months: emergencyMonths,
			level: emergencyMonths === null ? null : emergencyFundLevel(emergencyMonths, {min: data.profile.emergencyTargetMonths, max: 6}),
			targetMonths: data.profile.emergencyTargetMonths,
		},
		idleCash,
		fi: getFiStatus(data, today),
		health,
		recommendations: buildRecommendations({
			idleCash,
			savingsAccountRate: bestSavingsRate(data),
			emergencyMonths,
			averageMonthlyExpensesCents: expenses12 ?? 0,
			emergencyTargetMonths: data.profile.emergencyTargetMonths,
			goalPlans: goalsDto.goals,
			goalNames: new Map(data.goals.map((g) => [g.id, g.name])),
			goalDates: new Map(data.goals.map((g) => [g.id, g.targetDate])),
			allocationScores: computeAllocationScores(performances, allocationProfile),
			bestAccounts: bestAccounts(data, today),
			loanAdvices: getDebts(data, today).loans,
		}),
	};
};

export const getPatrimony = (data: FinanceData, today: DateTime): PatrimonyDto => {
	const performances = classPerformances(data, today);
	const allocationProfile = allocationProfileOf(data, today);
	const scores = computeAllocationScores(performances, allocationProfile);
	const best = bestAccounts(data, today);
	const portfolio = portfolioTriSummary(data, performances, today);
	const months = wealthMonths(data, today);
	const saving = Math.max(0, Math.round(averageMonthlySaving(data) ?? 0));
	const worth = computeNetWorth({accounts: data.accounts, balances: data.balances, debts: [], at: today.toISODate() ?? ''});
	const expenses12 = rollingAverage(monthlyExpensesSeries(data), currentMonth(today), 12);
	const emergencyMonths =
		expenses12 === null
			? null
			: emergencyFundMonths({availableCashCents: worth.availableCents, averageMonthlyExpensesCents: expenses12});
	const present = worth.investedCents;
	const project = (rate: number | null) =>
		rate === null ? [] : yearlyProjection({presentValueCents: present, monthlySavingCents: saving, annualRate: rate, years: 20});

	const rebalancingAdvices = computeRebalancingAdvices({
		classes: performances,
		scores,
		taxByClass: allocationProfile.taxByClass,
		bestAccountByClass: best,
		referenceRate: data.profile.referenceRate,
		emergencyMonths,
		emergencyTargetMonths: data.profile.emergencyTargetMonths,
	});
	const wealthAdvices = computeWealthAdvices({
		classes: performances,
		scores,
		taxByClass: allocationProfile.taxByClass,
		riskTolerance: allocationProfile.riskTolerance,
		referenceRate: allocationProfile.referenceRate,
		horizonYears: allocationProfile.horizonYears,
		emergencyMonths,
		emergencyTargetMonths: data.profile.emergencyTargetMonths,
	});

	return {
		classes: performances.map((performance) => ({
			...performance,
			bestAccount: best.get(performance.code) ?? null,
			allocation: scores.find((s) => s.code === performance.code) ?? {code: performance.code, riskAdjustedReturn: 0, targetShare: 0, score: 0},
		})),
		portfolio,
		forecastHistory: computeForecastHistory(months),
		nextMonthForecastCents: forecastNextMonth(months),
		rebalancingAdvices,
		wealthAdvices,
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
 * Résout le budget prévu d'un mois, passé ou futur : le budget type par défaut (`budget_templates`), surchargé par
 * toute ligne personnalisée de ce mois (`budget_plans`). Un mois passé sans budget saisi n'est donc pas à zéro : il
 * reprend le budget par défaut, comme les mois futurs.
 */
const resolvePlansForMonth = (
	data: FinanceData,
	month: MonthKey,
	extraExpensesCents = 0
): {plans: Array<{categoryId: number; plannedCents: number; isCustom: boolean}>; planMode: BudgetPlanMode} => {
	const custom = data.plans.filter((p) => p.month === month);
	const customByCategory = new Map(custom.map((p) => [p.categoryId, p.plannedCents]));

	const byCategory = new Map<number, {categoryId: number; group: CategoryGroup; categoryName: string; plannedCents: number; isCustom: boolean}>();
	for (const cat of data.categories) {
		byCategory.set(cat.id, {categoryId: cat.id, group: cat.group, categoryName: cat.name, plannedCents: 0, isCustom: false});
	}
	for (const tpl of data.templates) {
		if (tpl.plannedCents > 0) {
			const entry = byCategory.get(tpl.categoryId);
			if (entry) {
				entry.plannedCents = tpl.plannedCents;
			}
		}
	}
	for (const [categoryId, plannedCents] of customByCategory) {
		const entry = byCategory.get(categoryId);
		if (entry) {
			entry.plannedCents = plannedCents;
			entry.isCustom = true;
		}
	}

	const withAutoSavings = applyAutoSavingsPlan([...byCategory.values()], extraExpensesCents).filter(
		(entry) => entry.plannedCents > 0 || entry.isCustom
	);
	const planMode: BudgetPlanMode = custom.length > 0 ? 'custom' : data.templates.some((t) => t.plannedCents > 0) ? 'default' : 'none';
	return {
		plans: withAutoSavings.map(({categoryId, plannedCents, isCustom}) => ({categoryId, plannedCents, isCustom})),
		planMode,
	};
};

export const getBudget = (data: FinanceData, month: MonthKey, today: DateTime): BudgetDto => {
	const fromTransactions = computeMonthlyBudget(data.transactions, month, savingsCategoryIdsOf(data));
	const useTransactions = fromTransactions.incomeCents > 0 || fromTransactions.expensesCents > 0;
	const hasAnnual = data.actuals.some((a) => a.month === month);
	const source = useTransactions ? 'transactions' : hasAnnual ? 'budget_annuel' : 'aucune';

	const savingsIds = savingsCategoryIdsOf(data);
	const actualByCategory: Array<{categoryId: number; amountCents: number}> = useTransactions
		? data.transactions
				.filter(
					(t) =>
						monthOf(t.date) === month &&
						t.categoryId !== null &&
						([...EXPENSE_TRANSACTION_TYPES, 'revenu', ...YIELD_TRANSACTION_TYPES].includes(t.type) ||
							(['achat_titre', 'vente_titre', 'versement', 'retrait'].includes(t.type) && savingsIds.has(t.categoryId)))
				)
				.map((t) => {
					const categoryId = t.categoryId ?? 0;
					// Achat de titre et versement comptent positivement en épargne ; vente de titre et retrait en retrait d'épargne (négatif)
					if (t.type === 'achat_titre' || t.type === 'versement') {
						return {categoryId, amountCents: Math.abs(t.amountCents)};
					}
					if (t.type === 'vente_titre' || t.type === 'retrait') {
						return {categoryId, amountCents: -Math.abs(t.amountCents)};
					}
					if (savingsIds.has(categoryId) && EXPENSE_TRANSACTION_TYPES.includes(t.type)) {
						return {categoryId, amountCents: -t.amountCents};
					}
					return {categoryId, amountCents: Math.abs(t.amountCents)};
				})
		: data.actuals.filter((a) => a.month === month).map((a) => ({categoryId: a.categoryId, amountCents: a.actualCents}));
	const {plans, planMode} = resolvePlansForMonth(data, month);
	const customFlags = new Map(plans.map((p) => [p.categoryId, p.isCustom]));
	const lines = comparePlanToActual(
		plans,
		actualByCategory,
		data.categories.map((category) => category.id)
	).map((line) => {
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

/** Budgets prévus des prochains mois (budget par défaut ou personnalisé, plus les dépenses ponctuelles prévues) et patrimoine projeté. */
export const getBudgetForecast = (data: FinanceData, monthsAhead: number, today: DateTime): Array<BudgetForecastMonthDto> => {
	const start = currentMonth(today);
	const worth = computeNetWorth({accounts: data.accounts, balances: data.balances, debts: data.debts, at: today.toISODate() ?? ''});
	let wealth = worth.netCents;
	return monthRange(start, addMonths(start, Math.max(0, monthsAhead - 1))).map((month) => {
		const plannedOneOffCents = sumCents(data.plannedExpenses.filter((p) => p.month === month).map((p) => p.amountCents));
		const {plans, planMode} = resolvePlansForMonth(data, month, plannedOneOffCents);
		const total = (groups: ReadonlyArray<string>): number =>
			sumCents(plans.filter((p) => groups.includes(groupOf(data, p.categoryId) ?? '')).map((p) => p.plannedCents));
		const plannedIncomeCents = total(['revenus']);
		const plannedExpensesCents = total(EXPENSE_GROUPS) + plannedOneOffCents;
		const plannedSavingsCents = total(['epargne']);
		const plannedBalanceCents = plannedIncomeCents - plannedExpensesCents - plannedSavingsCents;
		wealth += plannedIncomeCents - plannedExpensesCents;
		return {month, planMode, plannedIncomeCents, plannedExpensesCents, plannedOneOffCents, plannedSavingsCents, plannedBalanceCents, projectedWealthCents: wealth};
	});
};

/**
 * Historique du budget mois par mois : revenus, dépenses, salaire et capacité d'épargne recalculés depuis les
 * opérations ; à défaut d'opérations un mois donné, l'agrégat de l'ancienne feuille Budget s'il existe.
 */
export const getBudgetHistory = (data: FinanceData): Array<BudgetHistoryPointDto> => {
	const salaryIds = new Set(data.categories.filter((c) => c.name === 'Salaire').map((c) => c.id));
	const points = new Map<MonthKey, BudgetHistoryPointDto>();
	for (const summary of data.summaries) {
		const capacity = computeSavingsCapacity(summary);
		points.set(summary.month, {
			month: summary.month,
			salaryCents: summary.salaryCents,
			incomeCents: summary.inflowsCents,
			expensesCents: -summary.outflowsCents,
			capacityCents: capacity.capacityCents,
			rate: capacity.rate,
		});
	}
	const savingsIds = savingsCategoryIdsOf(data);
	for (const month of transactionMonths(data)) {
		const budget = computeMonthlyBudget(data.transactions, month, savingsIds);
		if (budget.incomeCents === 0 && budget.expensesCents === 0) {
			continue;
		}
		const salaryCents = sumCents(
			data.transactions.filter((t) => t.type === 'revenu' && t.categoryId !== null && salaryIds.has(t.categoryId) && monthOf(t.date) === month).map((t) => t.amountCents)
		);
		points.set(month, {month, salaryCents, incomeCents: budget.incomeCents, expensesCents: budget.expensesCents, capacityCents: budget.savingsCents, rate: budget.savingsRate});
	}
	return [...points.values()].sort((a, b) => a.month.localeCompare(b.month));
};

/** Solde moyen mensuel d'un compte sur `[fromMonth, toMonth]`, avec report du dernier solde connu entre relevés. */
const periodMonthlyAverageBalance = (
	points: ReadonlyArray<{date: string; valueCents: number}>,
	fromMonth: MonthKey,
	toMonth: MonthKey,
	active: boolean
): number | null => {
	if (points.length === 0) {
		return null;
	}
	const lastPoint = points.at(-1);
	if (!lastPoint) {
		return null;
	}
	const ceiling = active ? toMonth : monthOf(lastPoint.date) < toMonth ? monthOf(lastPoint.date) : toMonth;
	const monthlyValues: Array<number> = [];
	let pointer = 0;
	let carried: number | null = null;
	for (const month of monthRange(fromMonth, ceiling)) {
		const monthEnd = `${month}-31`;
		while (pointer < points.length && (points[pointer]?.date ?? '') <= monthEnd) {
			carried = points[pointer]?.valueCents ?? carried;
			pointer++;
		}
		if (carried !== null) {
			monthlyValues.push(carried);
		}
	}
	return average(monthlyValues);
};

/**
 * Rentabilité de chaque compte sur les `periodMonths` derniers mois. Les revenus sont les intérêts saisis par compte
 * (page Intérêts), complétés par les flux de rendement des transactions pour les mois non saisis.
 */
const accountYieldRows = (data: FinanceData, periodMonths: number, today: DateTime) => {
	const at = today.toISODate() ?? '';
	const isMax = periodMonths <= 0;
	const toMonth = currentMonth(today);
	const performances = classPerformances(data, today);

	return data.accounts.map((account) => {
		const points = data.balances.filter((b) => b.accountId === account.id && b.date <= at).sort((a, b) => a.date.localeCompare(b.date));
		const firstDate = points[0]?.date ?? at;
		const from = isMax ? firstDate : (today.minus({months: periodMonths}).toISODate() ?? '');
		const effectiveMonths = isMax
			? Math.max(1, Math.round(today.diff(DateTime.fromISO(firstDate), 'months').months))
			: periodMonths;
		const fromMonth = isMax ? monthOf(firstDate) : addMonths(toMonth, -(periodMonths - 1));
		const days = isMax
			? Math.max(1, Math.round(today.diff(DateTime.fromISO(firstDate), 'days').days))
			: effectiveMonths * 30.4375;
		const last = points.at(-1);
		const averageBalanceCents = periodMonthlyAverageBalance(points, fromMonth, toMonth, account.active);
		const accountGains = data.gains.filter((g) => g.accountId === account.id && g.month >= fromMonth && g.month <= toMonth);
		const ownerOfYield = (t: {id: number; accountId: number; type: string}): number =>
			t.type === 'dividende' || t.type === 'interet' ? (data.dividendOwners?.get(t.id) ?? t.accountId) : t.accountId;
		const isYieldOrInvestmentLoss = (t: {type: string}): boolean =>
			t.type === 'interet' ||
			t.type === 'dividende' ||
			(account.assetClass !== 'comptes_courants' && t.type === 'frais');
		// Intérêts, dividendes et pertes/frais sur placements (hors bonus saveback/cashback issus des dépenses)
		const yieldFlows = data.transactions.filter(
			(t) =>
				ownerOfYield(t) === account.id &&
				t.date >= from &&
				t.date <= at &&
				isYieldOrInvestmentLoss(t) &&
				monthOf(t.date) >= fromMonth
		);
		// Livrets : intérêts crédités une fois l'an, rendement mesuré sur la dernière année civile complète
		const yearly =
			account.assetClass === 'livrets'
				? calendarYearIncome({
						year: today.year - 1,
						gains: data.gains.filter((g) => g.accountId === account.id),
						yieldFlows: data.transactions.filter(
							(t) => ownerOfYield(t) === account.id && isYieldOrInvestmentLoss(t)
						),
						balances: points,
					})
				: null;
		const incomeCents = yearly?.incomeCents ?? accountIncomeCents({gains: accountGains, yieldFlows, fromMonth, toMonth});
		const simpleYield = yearly
			? yearly.annualYield
			: averageBalanceCents === null
				? null
				: simpleAnnualizedYield({incomeCents, averageBalanceCents, days});
		// TRI : apports et retraits du compte, y compris les ordres payés depuis un compte espèces. Sans objet pour un
		// compte courant (dépenses) ni un livret réglementé (mesuré sur la dernière année civile complète).
		const range = accountFlowsInRange(data, account.id, isMax ? null : from, at);
		const accountXirr =
			account.assetClass !== 'comptes_courants' && account.assetClass !== 'livrets' && range.xirrFlows.length >= 2
				? xirr(range.xirrFlows)
				: null;
		const classGrossReturn = performances.find((p) => p.code === account.assetClass)?.grossAnnualReturn ?? null;
		const effectiveYield = accountXirr ?? simpleYield ?? classGrossReturn;
		return {
			id: account.id,
			name: account.name,
			institution: account.institution,
			assetClass: account.assetClass,
			envelope: account.envelope,
			manual: account.manual,
			currency: account.currency,
			balanceCents: last?.valueCents ?? null,
			balanceDate: last?.date ?? null,
			balanceSource: last?.source ?? null,
			balanceDocument: last?.documentId ? (data.documents.get(last.documentId) ?? null) : null,
			averageBalanceCents: yearly ? yearly.averageBalanceCents : averageBalanceCents,
			incomeCents,
			yieldYear: yearly?.year ?? null,
			/** Le compte a des intérêts saisis ou des flux de rendement sur la période : son rendement est mesuré, pas supposé */
			hasIncomeData: yearly ? yearly.incomeCents !== 0 : accountGains.length > 0 || yieldFlows.length > 0,
			simpleYield,
			xirr: accountXirr,
			classGrossReturn,
			gapToReferenceCents:
				last && effectiveYield !== null
					? gapToReferenceRate({balanceCents: last.valueCents, annualYield: effectiveYield, referenceRate: data.profile.referenceRate})
					: null,
		};
	});
};

/** Période (en mois, `0` = depuis l'origine) sur laquelle on compare les comptes d'une même classe. */
const BEST_ACCOUNT_PERIOD_MONTHS = 0;

/** Meilleur compte de chaque classe, d'après le TRI max (repli sur le rendement simple mesuré). */
export const bestAccounts = (data: FinanceData, today: DateTime, rows = accountYieldRows(data, BEST_ACCOUNT_PERIOD_MONTHS, today)): Map<AssetClassCode, BestAccount> =>
	bestAccountByClass(
		rows.map((row) => ({id: row.id, name: row.name, assetClass: row.assetClass, annualYield: row.xirr ?? (row.hasIncomeData ? row.simpleYield : null)})),
		new Map(data.classes.map((c) => [c.code, c.taxRate]))
	);

/** Rentabilité par compte sur les `periodMonths` derniers mois, avec le compte conseillé de chaque classe. */
export const getAccountYields = (data: FinanceData, periodMonths: number, today: DateTime): AccountsYieldDto => {
	const at = today.toISODate() ?? '';
	const expenses12 = rollingAverage(monthlyExpensesSeries(data), currentMonth(today), 12) ?? 0;
	const worth = computeNetWorth({accounts: data.accounts, balances: data.balances, debts: [], at});
	const rows = accountYieldRows(data, periodMonths, today);
	const best = bestAccounts(data, today, periodMonths === BEST_ACCOUNT_PERIOD_MONTHS ? rows : undefined);
	const accountsDto = rows.map((row) => ({...row, bestOfClass: best.get(row.assetClass)?.accountId === row.id}));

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

/** Horizon maximal de la courbe prévisionnelle de la dette totale. */
const TIMELINE_MAX_MONTHS = 120;

/**
 * Crédits : encours du jour (relevé ou échéancier prévu), taux saisi ou estimé, fin prévue, intérêts restants,
 * conseil de remboursement anticipé, et courbe prévisionnelle de la dette totale.
 */
export const getDebts = (data: FinanceData, today: DateTime = DateTime.now()): DebtsDto => {
	const at = today.toISODate() ?? '';
	const month = currentMonth(today);
	const worth = computeNetWorth({accounts: data.accounts, balances: data.balances, debts: data.debts, at});
	const expenses12 = rollingAverage(monthlyExpensesSeries(data), month, 12);
	const emergencyMonths = expenses12 === null ? null : emergencyFundMonths({availableCashCents: worth.availableCents, averageMonthlyExpensesCents: expenses12});
	const safeRate = bestSavingsRate(data);

	const timelines: Array<Map<MonthKey, number>> = [];
	const loans: Array<LoanDto> = data.loans.map((loan) => {
		const points = data.debts.filter((d) => d.loanId === loan.id).sort((a, b) => a.date.localeCompare(b.date));
		const current = points.filter((p) => p.date <= at).at(-1);
		const outstandingCents = current?.outstandingCents ?? 0;
		const estimatedRate = impliedAnnualRate(points, loan.monthlyPaymentCents);
		const annualRate = loan.annualRate ?? estimatedRate;
		const projection =
			annualRate !== null && loan.monthlyPaymentCents
				? projectLoan({outstandingCents, monthlyPaymentCents: loan.monthlyPaymentCents, annualRate, fromMonth: month})
				: null;
		// Un échéancier prévu complet (jusqu'à un restant dû nul, lu sur un tableau d'amortissement) fait foi ; sinon la
		// projection au taux connu, à défaut les points prévus disponibles
		const plannedFuture = points.filter((p) => p.date > at).map((p) => ({month: monthOf(p.date), outstandingCents: p.outstandingCents}));
		const plannedEnd = plannedFuture.find((p) => p.outstandingCents <= 0)?.month ?? null;
		const planned = outstandingCents > 0 ? [{month, outstandingCents}, ...plannedFuture] : [];
		const trajectory = plannedEnd !== null ? planned : (projection?.schedule ?? planned);
		timelines.push(new Map(trajectory.map((p) => [p.month, p.outstandingCents])));
		const remainingMonths = projection?.months ?? null;

		return {
			id: loan.id,
			name: loan.name,
			outstandingCents,
			asOf: current?.date ?? null,
			scheduled: current?.projection ?? false,
			asOfDocument: current?.documentId ? (data.documents.get(current.documentId) ?? null) : null,
			monthlyPaymentCents: loan.monthlyPaymentCents,
			annualRate,
			rateSource: loan.annualRate !== null ? 'saisi' : estimatedRate !== null ? 'estime' : null,
			endMonth: outstandingCents <= 0 ? null : (plannedEnd ?? projection?.endMonth ?? null),
			remainingMonths,
			remainingInterestCents: projection?.remainingInterestCents ?? null,
			advice: prepaymentAdvice({
				outstandingCents,
				annualRate,
				remainingInterestCents: projection?.remainingInterestCents ?? null,
				remainingMonths,
				safeRate,
				emergencyMonths,
				emergencyTargetMonths: data.profile.emergencyTargetMonths,
			}),
		};
	});

	// Dette totale prévue au 1er de chaque mois : un crédit garde sa dernière valeur connue entre deux points de trajectoire
	const timeline: Array<{month: MonthKey; outstandingCents: number}> = [];
	for (let offset = 0; offset <= TIMELINE_MAX_MONTHS; offset++) {
		const key = addMonths(month, offset);
		const total = timelines.reduce((sum, points) => {
			const known = [...points.entries()].filter(([m]) => m <= key).sort(([a], [b]) => a.localeCompare(b)).at(-1);
			return sum + (known?.[1] ?? 0);
		}, 0);
		timeline.push({month: key, outstandingCents: total});
		if (total <= 0) {
			break;
		}
	}

	const active = loans.filter((loan) => loan.outstandingCents > 0);
	return {
		totalCents: active.reduce((sum, loan) => sum + loan.outstandingCents, 0),
		monthlyPaymentsCents: active.reduce((sum, loan) => sum + (loan.monthlyPaymentCents ?? 0), 0),
		safeRate,
		emergencyMonths,
		emergencyTargetMonths: data.profile.emergencyTargetMonths,
		debtFreeMonth: timeline.find((point) => point.outstandingCents <= 0)?.month ?? null,
		loans,
		timeline,
	};
};
