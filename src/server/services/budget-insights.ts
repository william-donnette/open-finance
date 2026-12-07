import 'server-only';
import {merchantKeyOf} from '@core/documents/categorize';
import type {BudgetInsightsDto, BudgetSuggestionDto} from '@core/interfaces/api';
import type {CategoryGroup} from '@core/interfaces/finance';
import {sumCents} from '@core/metrics/money';
import {addMonths, currentMonth, monthOf, monthRange, type MonthKey} from '@core/metrics/months';
import {
	categoryMonthTotals,
	categoryTrends,
	detectRecurring,
	provisionPlan,
	seasonalOutlook,
	suggestBudget,
	UNCATEGORIZED,
} from '@core/metrics/spending';
import type {DateTime} from 'luxon';
import type {FinanceData} from './finance-data';

/**
 * Analyse du budget à partir des opérations : sélection des données puis appel de `src/core/metrics/spending`.
 * Aucune formule ici.
 */

const EXPENSE_GROUPS: ReadonlyArray<CategoryGroup> = ['besoins', 'envies', 'remboursements'];

/** Mois couverts par des opérations, du premier au dernier (mois creux compris : une absence de dépense compte). */
const coveredMonths = (data: FinanceData): Array<MonthKey> => {
	const months = data.transactions.map((t) => monthOf(t.date)).sort((a, b) => a.localeCompare(b));
	const first = months[0];
	const last = months.at(-1);
	return first && last ? monthRange(first, last) : [];
};

/** Les `count` derniers mois complets couverts (le mois en cours, incomplet, est exclu). */
const completeMonths = (data: FinanceData, today: DateTime, count: number): Array<MonthKey> => {
	const current = currentMonth(today);
	return coveredMonths(data)
		.filter((month) => month < current)
		.slice(-count);
};

const expenseCategoryIds = (data: FinanceData): Array<number> => [
	...data.categories.filter((c) => EXPENSE_GROUPS.includes(c.group)).map((c) => c.id),
	UNCATEGORIZED,
];

const categoryName = (data: FinanceData, id: number | null): string | null => (id === null || id === UNCATEGORIZED ? null : (data.categories.find((c) => c.id === id)?.name ?? null));

/** Prélèvements récurrents actifs à la date `today`, avec leur catégorie la plus récente. */
const activeRecurringCharges = (data: FinanceData, today: DateTime) => {
	const at = today.toISODate() ?? '';
	const savingsIds = new Set(data.categories.filter((c) => c.group === 'epargne').map((c) => c.id));
	return detectRecurring(
		data.transactions
			.filter(
				(t) =>
					(t.type === 'depense' || t.type === 'frais') &&
					(t.categoryId === null || !savingsIds.has(t.categoryId)) &&
					t.date <= at
			)
			.map((t) => ({
				key: merchantKeyOf(t.label),
				label: t.label.split(' · ')[0] ?? t.label,
				date: t.date,
				amountCents: t.amountCents,
				categoryId: t.categoryId,
			})),
		at
	).filter((charge) => charge.active);
};

/** Budget type suggéré d'après les prélèvements récurrents actifs et les 12 derniers mois complets, comparé au budget type actuel. */
export const getBudgetSuggestion = (data: FinanceData, today: DateTime): BudgetSuggestionDto => {
	const months = completeMonths(data, today, 12);
	const totals = categoryMonthTotals(data.transactions);
	const recurring = activeRecurringCharges(data, today);
	const recurringByCategory = new Map<number, number>();
	for (const charge of recurring) {
		if (charge.categoryId !== null) {
			recurringByCategory.set(charge.categoryId, (recurringByCategory.get(charge.categoryId) ?? 0) + charge.monthlyCostCents);
		}
	}
	const recurringKeys = new Set(recurring.map((charge) => charge.key));
	const variableTotals = categoryMonthTotals(data.transactions.filter((t) => !recurringKeys.has(merchantKeyOf(t.label))));
	// Les entrées d'argent non reconnues (« Autres revenus ») sont irrégulières par nature : jamais budgétées
	const lines = suggestBudget({
		totals,
		categories: data.categories.filter((c) => c.name !== 'Autres revenus'),
		months,
		recurringByCategory,
		variableTotals,
	});
	const template = new Map(data.templates.map((t) => [t.categoryId, t.plannedCents]));
	const uncategorizedCents = sumCents(months.map((m) => Math.max(0, totals.get(m)?.get(UNCATEGORIZED) ?? 0)));
	const spentCents = sumCents(months.flatMap((m) => expenseCategoryIds(data).map((id) => Math.max(0, totals.get(m)?.get(id) ?? 0))));
	return {
		fromMonth: months[0] ?? null,
		toMonth: months.at(-1) ?? null,
		lines: lines.map((line) => ({
			...line,
			categoryName: categoryName(data, line.categoryId) ?? '',
			currentCents: template.get(line.categoryId) ?? 0,
		})),
		uncategorizedMonthlyCents: months.length ? Math.round(uncategorizedCents / months.length) : 0,
		uncategorizedShare: spentCents === 0 ? null : uncategorizedCents / spentCents,
	};
};

/** Nombre de mois à venir examinés pour les dépenses saisonnières. */
const OUTLOOK_MONTHS = 3;

/**
 * Constats d'un mois : postes en hausse ou en baisse par rapport aux 12 mois complets précédents, dépenses
 * saisonnières des 3 mois suivants, dépenses ponctuelles prévues et leur provision, prélèvements récurrents actifs.
 */
export const getBudgetInsights = (data: FinanceData, month: MonthKey, today: DateTime): BudgetInsightsDto => {
	const totals = categoryMonthTotals(data.transactions);
	const history = coveredMonths(data);
	const reference = history.filter((m) => m < month).slice(-12);
	const ids = expenseCategoryIds(data);
	const trends = categoryTrends({totals, categoryIds: ids, month, referenceMonths: reference}).map((trend) => ({
		...trend,
		categoryId: trend.categoryId === UNCATEGORIZED ? null : trend.categoryId,
		categoryName: categoryName(data, trend.categoryId),
	}));
	const upcoming = monthRange(month, addMonths(month, OUTLOOK_MONTHS));
	const seasonal = seasonalOutlook({
		totals,
		categoryIds: ids,
		upcoming,
		historyMonths: history.filter((m) => m < month),
		referenceMonths: reference,
	}).map((season) => ({
		...season,
		items: season.items.map((item) => ({
			categoryId: item.categoryId === UNCATEGORIZED ? null : item.categoryId,
			categoryName: categoryName(data, item.categoryId),
			expectedCents: item.expectedCents,
			usualCents: item.usualCents,
			extraCents: item.extraCents,
		})),
	}));
	const current = currentMonth(today);
	const planned = provisionPlan(data.plannedExpenses, current).map((line) => {
		const source = data.plannedExpenses.find((p) => p.id === line.id);
		return {...line, categoryId: source?.categoryId ?? null, categoryName: categoryName(data, source?.categoryId ?? null), note: source?.note ?? null};
	});
	const recurring = activeRecurringCharges(data, today);
	return {
		month,
		referenceMonths: reference.length,
		trends,
		seasonal,
		planned,
		provisionMonthlyCents: sumCents(planned.filter((p) => !p.past).map((p) => p.monthlyProvisionCents)),
		recurring,
		recurringMonthlyCents: sumCents(recurring.map((charge) => charge.monthlyCostCents)),
	};
};
