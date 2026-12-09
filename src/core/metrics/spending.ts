import {EXPENSE_TRANSACTION_TYPES, YIELD_TRANSACTION_TYPES, type CategoryGroup, type TransactionType} from '@core/interfaces/finance';
import {average, sumCents} from './money';
import {monthOf, monthsBetween, type MonthKey} from './months';

/**
 * Analyse des dépenses passées : totaux par catégorie et par mois, suggestion de budget type, tendances du mois,
 * dépenses saisonnières à prévoir, prélèvements récurrents et provisions pour les dépenses prévues.
 * Montants en centimes ; une dépense est comptée en positif.
 */

export interface SpendingTransaction {
	readonly date: string;
	/** Signé : négatif = sortie */
	readonly amountCents: number;
	readonly type: TransactionType;
	readonly categoryId: number | null;
}

export interface SpendingCategory {
	readonly id: number;
	readonly group: CategoryGroup;
}

/** Clé des dépenses sans catégorie dans les totaux. */
export const UNCATEGORIZED = 0;

const EXPENSE_TYPES: ReadonlyArray<TransactionType> = EXPENSE_TRANSACTION_TYPES;
const EXPENSE_GROUPS: ReadonlyArray<CategoryGroup> = ['besoins', 'envies', 'remboursements'];

export type CategoryMonthTotals = ReadonlyMap<MonthKey, ReadonlyMap<number, number>>;

/**
 * Totaux par mois et par catégorie : dépenses (types `depense` et `frais`, en positif) et revenus (type `revenu` et
 * gains reçus : intérêts, dividendes, saveback).
 * Les dépenses sans catégorie sont regroupées sous `UNCATEGORIZED` ; virements internes et achats de titres sont ignorés.
 */
export const categoryMonthTotals = (transactions: ReadonlyArray<SpendingTransaction>): CategoryMonthTotals => {
	const totals = new Map<MonthKey, Map<number, number>>();
	for (const t of transactions) {
		const isExpense = EXPENSE_TYPES.includes(t.type);
		const isIncome = t.type === 'revenu' || YIELD_TRANSACTION_TYPES.includes(t.type);
		if (!isExpense && !isIncome) {
			continue;
		}
		if (isIncome && t.categoryId === null) {
			continue;
		}
		const key = t.categoryId ?? UNCATEGORIZED;
		const month = monthOf(t.date);
		const byCategory = totals.get(month) ?? new Map<number, number>();
		byCategory.set(key, (byCategory.get(key) ?? 0) + (isExpense ? -t.amountCents : t.amountCents));
		totals.set(month, byCategory);
	}
	return totals;
};

const valuesOf = (totals: CategoryMonthTotals, categoryId: number, months: ReadonlyArray<MonthKey>): Array<number> =>
	months.map((month) => Math.max(0, totals.get(month)?.get(categoryId) ?? 0));

const median = (values: ReadonlyArray<number>): number => {
	const sorted = [...values].sort((a, b) => a - b);
	const middle = Math.floor(sorted.length / 2);
	if (sorted.length === 0) {
		return 0;
	}
	return sorted.length % 2 === 1 ? (sorted[middle] ?? 0) : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
};

const STEP_CENTS = 500;

export type SuggestionMethod = 'mensuel' | 'provision';

export interface BudgetSuggestionLine {
	readonly categoryId: number;
	readonly group: CategoryGroup;
	readonly method: SuggestionMethod;
	/** Part des prélèvements récurrents actifs rattachés à cette catégorie (ramenée au mois) */
	readonly recurringCents: number;
	readonly suggestedCents: number;
	/** Moyenne simple sur la période analysée (mois sans opération comptés à 0) */
	readonly averageCents: number;
	readonly maxCents: number;
	readonly monthsWithAmount: number;
	readonly months: number;
}

const suggestExpenseRawCents = (values: ReadonlyArray<number>, monthsCount: number): {raw: number; regular: boolean} => {
	const seen = values.filter((v) => v > 0).length;
	if (seen === 0) {
		return {raw: 0, regular: false};
	}
	const regular = seen >= Math.ceil(monthsCount / 2);
	const trimmed = regular && monthsCount >= 6 ? [...values].sort((a, b) => a - b).slice(0, -1) : values;
	const raw = regular ? sumCents(trimmed) / trimmed.length : sumCents(values) / monthsCount;
	return {raw, regular};
};

/**
 * Suggestion de budget type à partir des `months` analysés (mois complets) et des dépenses récurrentes actives :
 * - quand `recurringByCategory` (et idéalement `variableTotals` hors prélèvements récurrents) est fourni, la suggestion
 *   part des mensualités récurrentes actives actuelles auxquelles s'ajoute la part variable habituelle (jamais en dessous du récurrent) ;
 * - dépense régulière (au moins un mois sur deux) → poste **mensuel** sans le mois le plus élevé à partir de 6 mois, arrondi aux 5 € supérieurs ;
 * - dépense plus rare → **provision** : total ÷ nombre de mois, arrondi aux 5 € supérieurs ;
 * - revenu présent au moins 3 mois sur 4 → médiane des mois perçus, arrondie aux 5 € inférieurs.
 * Les postes de moins de 5 € par mois sont omis.
 */
export const suggestBudget = ({
	totals,
	categories,
	months,
	recurringByCategory,
	variableTotals,
}: {
	totals: CategoryMonthTotals;
	categories: ReadonlyArray<SpendingCategory>;
	months: ReadonlyArray<MonthKey>;
	/** Mensualité des prélèvements récurrents actifs par catégorie */
	recurringByCategory?: ReadonlyMap<number, number>;
	/** Totaux mensuels hors opérations des marchands récurrents actifs (évite le double compte avec `recurringByCategory`) */
	variableTotals?: CategoryMonthTotals;
}): Array<BudgetSuggestionLine> => {
	const n = months.length;
	if (n === 0) {
		return [];
	}
	const lines: Array<BudgetSuggestionLine> = [];
	for (const category of categories) {
		const values = valuesOf(totals, category.id, months);
		const seen = values.filter((v) => v > 0).length;
		const totalCents = sumCents(values);
		const recurringCents = EXPENSE_GROUPS.includes(category.group) ? Math.max(0, recurringByCategory?.get(category.id) ?? 0) : 0;
		if (seen === 0 && recurringCents === 0) {
			continue;
		}
		const base = {
			categoryId: category.id,
			group: category.group,
			recurringCents,
			averageCents: Math.round(totalCents / n),
			maxCents: seen > 0 ? Math.max(...values) : recurringCents,
			monthsWithAmount: seen,
			months: n,
		};
		if (category.group === 'revenus') {
			if (seen >= Math.ceil(n * 0.75)) {
				const suggestedCents = Math.floor(median(values.filter((v) => v > 0)) / STEP_CENTS) * STEP_CENTS;
				if (suggestedCents >= STEP_CENTS) {
					lines.push({...base, method: 'mensuel', suggestedCents});
				}
			}
			continue;
		}
		if (!EXPENSE_GROUPS.includes(category.group)) {
			continue;
		}
		let raw: number;
		let regular: boolean;
		if (variableTotals) {
			const variable = suggestExpenseRawCents(valuesOf(variableTotals, category.id, months), n);
			raw = recurringCents + variable.raw;
			regular = recurringCents > 0 || variable.regular;
		} else {
			const historical = suggestExpenseRawCents(values, n);
			raw = Math.max(recurringCents, historical.raw);
			regular = recurringCents > 0 || historical.regular;
		}
		const suggestedCents = Math.ceil(raw / STEP_CENTS) * STEP_CENTS;
		if (suggestedCents >= STEP_CENTS) {
			lines.push({...base, method: regular ? 'mensuel' : 'provision', suggestedCents});
		}
	}
	return lines.sort((a, b) => a.group.localeCompare(b.group) || b.suggestedCents - a.suggestedCents);
};

export type TrendKind = 'hausse' | 'baisse' | 'nouveau';

export interface CategoryTrend {
	/** `UNCATEGORIZED` (0) pour les dépenses à catégoriser */
	readonly categoryId: number;
	readonly kind: TrendKind;
	readonly currentCents: number;
	/** Moyenne mensuelle sur les mois de référence (mois sans dépense comptés à 0) */
	readonly averageCents: number;
	readonly gapCents: number;
	/** Écart ÷ moyenne, `null` si la moyenne est nulle */
	readonly gapRatio: number | null;
}

/**
 * Ce qui change ce mois-ci : dépenses du mois comparées à leur moyenne sur les mois de référence.
 * Une hausse (ou une baisse) est retenue à partir de 30 € **et** 25 % d'écart ; une dépense sans précédent est « nouveau ».
 * Triées par écart décroissant en valeur absolue.
 */
export const categoryTrends = ({
	totals,
	categoryIds,
	month,
	referenceMonths,
	minGapCents = 3000,
	minRatio = 0.25,
}: {
	totals: CategoryMonthTotals;
	/** Catégories de dépenses analysées (y compris `UNCATEGORIZED`) */
	categoryIds: ReadonlyArray<number>;
	month: MonthKey;
	referenceMonths: ReadonlyArray<MonthKey>;
	minGapCents?: number;
	minRatio?: number;
}): Array<CategoryTrend> => {
	if (referenceMonths.length === 0) {
		return [];
	}
	const trends: Array<CategoryTrend> = [];
	for (const categoryId of categoryIds) {
		const currentCents = Math.max(0, totals.get(month)?.get(categoryId) ?? 0);
		const averageCents = Math.round(average(valuesOf(totals, categoryId, referenceMonths)) ?? 0);
		const gapCents = currentCents - averageCents;
		const gapRatio = averageCents === 0 ? null : gapCents / averageCents;
		if (Math.abs(gapCents) < minGapCents) {
			continue;
		}
		if (gapRatio === null) {
			trends.push({categoryId, kind: 'nouveau', currentCents, averageCents, gapCents, gapRatio});
		} else if (Math.abs(gapRatio) >= minRatio) {
			trends.push({categoryId, kind: gapCents > 0 ? 'hausse' : 'baisse', currentCents, averageCents, gapCents, gapRatio});
		}
	}
	return trends.sort((a, b) => Math.abs(b.gapCents) - Math.abs(a.gapCents));
};

export interface SeasonalItem {
	readonly month: MonthKey;
	readonly categoryId: number;
	/** Moyenne du même mois calendaire les années précédentes */
	readonly expectedCents: number;
	/** Moyenne mensuelle habituelle (mois de référence) */
	readonly usualCents: number;
	readonly extraCents: number;
	/** Nombre d'années observées pour ce mois */
	readonly years: number;
}

export interface SeasonalMonth {
	readonly month: MonthKey;
	readonly expectedCents: number;
	readonly usualCents: number;
	readonly extraCents: number;
	readonly years: number;
	readonly items: ReadonlyArray<SeasonalItem>;
}

/**
 * Dépenses saisonnières à prévoir : pour chaque mois à venir, moyenne du même mois calendaire les années passées
 * (au moins 2 et au plus `maxYears` années, les plus récentes) comparée à la moyenne mensuelle habituelle. Un poste est signalé à partir de 50 €
 * **et** 30 % de plus que d'habitude (cadeaux de décembre, vacances d'été, assurance annuelle…).
 */
export const seasonalOutlook = ({
	totals,
	categoryIds,
	upcoming,
	historyMonths,
	referenceMonths,
	minExtraCents = 5000,
	minRatio = 0.3,
	maxYears = 3,
}: {
	totals: CategoryMonthTotals;
	categoryIds: ReadonlyArray<number>;
	upcoming: ReadonlyArray<MonthKey>;
	/** Mois passés couverts par des opérations */
	historyMonths: ReadonlyArray<MonthKey>;
	referenceMonths: ReadonlyArray<MonthKey>;
	minExtraCents?: number;
	minRatio?: number;
	/** Années les plus récentes retenues : les habitudes anciennes comptent moins que les récentes */
	maxYears?: number;
}): Array<SeasonalMonth> =>
	upcoming.map((month) => {
		const same = historyMonths
			.filter((h) => h.slice(5) === month.slice(5) && h < month)
			.sort((a, b) => a.localeCompare(b))
			.slice(-maxYears);
		const sumOf = (months: ReadonlyArray<MonthKey>) => months.map((m) => sumCents(categoryIds.map((id) => Math.max(0, totals.get(m)?.get(id) ?? 0))));
		const usualCents = Math.round(average(sumOf(referenceMonths)) ?? 0);
		if (same.length < 2) {
			return {month, expectedCents: usualCents, usualCents, extraCents: 0, years: same.length, items: []};
		}
		const expectedCents = Math.round(average(sumOf(same)) ?? 0);
		// Le détail ne porte que sur des postes identifiés : les dépenses à catégoriser restent dans le total
		const items = categoryIds
			.filter((categoryId) => categoryId !== UNCATEGORIZED)
			.map((categoryId): SeasonalItem => {
				const expected = Math.round(average(valuesOf(totals, categoryId, same)) ?? 0);
				const usual = Math.round(average(valuesOf(totals, categoryId, referenceMonths)) ?? 0);
				return {month, categoryId, expectedCents: expected, usualCents: usual, extraCents: expected - usual, years: same.length};
			})
			.filter((item) => item.extraCents >= minExtraCents && (item.usualCents === 0 || item.extraCents / item.usualCents >= minRatio))
			.sort((a, b) => b.extraCents - a.extraCents);
		return {month, expectedCents, usualCents, extraCents: expectedCents - usualCents, years: same.length, items};
	});

export interface RecurringInput {
	/** Marchand normalisé (même clé pour toutes les échéances) */
	readonly key: string;
	readonly label: string;
	readonly date: string;
	/** Signé : seules les sorties sont analysées */
	readonly amountCents: number;
	readonly categoryId?: number | null;
	readonly accountId?: number | null;
	readonly type?: string;
}

export type RecurringCadence = 'mensuel' | 'annuel';

export interface RecurringCharge {
	readonly key: string;
	readonly label: string;
	readonly categoryId: number | null;
	readonly accountId: number | null;
	readonly lastType: string;
	readonly cadence: RecurringCadence;
	readonly occurrences: number;
	readonly lastDate: string;
	/** Dernier montant prélevé (positif) */
	readonly lastAmountCents: number;
	readonly previousAmountCents: number;
	/** Variation du dernier montant par rapport au précédent ; `null` sans changement */
	readonly changeRatio: number | null;
	/** Coût ramené au mois */
	readonly monthlyCostCents: number;
	readonly gapDays: number;
	readonly nextDate: string;
	/** Encore prélevé : dernière échéance il y a moins d'une fois et demie la périodicité */
	readonly active: boolean;
}

const DAY_MS = 86_400_000;
const dayNumber = (iso: string): number => Math.floor(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / DAY_MS);
const isoOfDay = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10);

/**
 * Prélèvements récurrents (abonnements, assurances, forfaits) : même marchand, sorties régulières.
 * - **mensuel** : au moins 3 échéances dans 3 mois distincts, écart médian de 25 à 35 jours ;
 * - **annuel** : au moins 2 échéances, écart médian de 330 à 400 jours.
 * Au moins 70 % des montants à ±20 % (mensuel) ou ±30 % (annuel ; ±10 % avec seulement deux échéances) du montant
 * médian, ce qui tolère une hausse de prix.
 * Un changement de prix est signalé dès 2 % et 0,50 € d'écart entre les deux dernières échéances.
 */
export const detectRecurring = (items: ReadonlyArray<RecurringInput>, today: string): Array<RecurringCharge> => {
	const byKey = new Map<string, Array<RecurringInput>>();
	for (const item of items) {
		if (item.amountCents < 0 && item.key) {
			const list = byKey.get(item.key) ?? [];
			list.push(item);
			byKey.set(item.key, list);
		}
	}
	const todayNumber = dayNumber(today);
	const charges: Array<RecurringCharge> = [];
	for (const [key, list] of byKey) {
		const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date));
		if (sorted.length < 2) {
			continue;
		}
		const gaps = sorted.slice(1).map((item, index) => dayNumber(item.date) - dayNumber(sorted[index]?.date ?? item.date));
		const gap = median(gaps);
		const amounts = sorted.map((item) => -item.amountCents);
		const typical = median(amounts);
		const months = new Set(sorted.map((item) => monthOf(item.date))).size;
		const cadence: RecurringCadence | null =
			gap >= 25 && gap <= 35 && sorted.length >= 3 && months >= 3 ? 'mensuel' : gap >= 330 && gap <= 400 ? 'annuel' : null;
		if (!cadence) {
			continue;
		}
		// Deux échéances seulement : il faut des montants très proches pour écarter une coïncidence
		const tolerance = cadence === 'mensuel' ? 0.2 : sorted.length === 2 ? 0.1 : 0.3;
		const stable = amounts.filter((a) => Math.abs(a - typical) <= typical * tolerance).length;
		if (stable < amounts.length * 0.7) {
			continue;
		}
		const last = sorted.at(-1);
		const lastAmountCents = amounts.at(-1) ?? 0;
		const previousAmountCents = amounts.at(-2) ?? lastAmountCents;
		const change = lastAmountCents - previousAmountCents;
		const lastDay = dayNumber(last?.date ?? today);
		const categoryId = [...sorted].reverse().find((item) => item.categoryId != null)?.categoryId ?? null;
		const accountId = [...sorted].reverse().find((item) => item.accountId != null)?.accountId ?? null;
		const gapDays = Math.round(gap);
		charges.push({
			key,
			label: last?.label ?? key,
			categoryId,
			accountId,
			lastType: last?.type ?? 'depense',
			cadence,
			occurrences: sorted.length,
			lastDate: last?.date ?? today,
			lastAmountCents,
			previousAmountCents,
			changeRatio: Math.abs(change) >= 50 && previousAmountCents > 0 && Math.abs(change) / previousAmountCents >= 0.02 ? change / previousAmountCents : null,
			monthlyCostCents: cadence === 'mensuel' ? lastAmountCents : Math.round(lastAmountCents / 12),
			gapDays,
			nextDate: isoOfDay(lastDay + gapDays),
			active: todayNumber - lastDay <= gap * 1.5,
		});
	}
	return charges.sort((a, b) => b.monthlyCostCents - a.monthlyCostCents);
};

export interface UpcomingRecurring {
	readonly charge: RecurringCharge;
	/** Date prévue au format YYYY-MM-DD (mois courant, à partir d'`today`) */
	readonly date: string;
	/** Montant signé prévu (négatif pour une sortie) */
	readonly amountCents: number;
}

/**
 * Échéances récurrentes encore à venir dans le mois en cours à partir de `today` :
 * ignore les prélèvements déjà enregistrés ce mois-ci (`lastDate` déjà dans le mois courant),
 * avance d'une période si la dernière trace remonte au mois précédent (relevé intermédiaire absent)
 * et ne conserve que les dates comprises entre `today` et la fin du mois en cours.
 */
export const upcomingMonthRecurring = (
	charges: ReadonlyArray<RecurringCharge>,
	today: string
): Array<UpcomingRecurring> => {
	const current = monthOf(today);
	const upcoming: Array<UpcomingRecurring> = [];
	for (const charge of charges) {
		if (!charge.active || monthOf(charge.lastDate) >= current) {
			continue;
		}
		let day = dayNumber(charge.nextDate);
		const step = Math.max(1, charge.gapDays);
		while (monthOf(isoOfDay(day)) < current) {
			day += step;
		}
		const date = isoOfDay(day);
		if (monthOf(date) === current && date >= today) {
			upcoming.push({charge, date, amountCents: -charge.lastAmountCents});
		}
	}
	return upcoming.sort((a, b) => b.date.localeCompare(a.date) || a.amountCents - b.amountCents);
};

export interface PlannedExpenseInput {
	readonly id: number;
	readonly name: string;
	readonly month: MonthKey;
	readonly amountCents: number;
}

export interface ProvisionLine extends PlannedExpenseInput {
	/** Mois restants pour mettre la somme de côté, mois courant et mois de la dépense compris */
	readonly monthsLeft: number;
	readonly monthlyProvisionCents: number;
	readonly past: boolean;
}

/**
 * Provision pour chaque dépense prévue (voyage, cadeaux, travaux) : montant ÷ mois restants, mois courant et mois
 * de la dépense compris, arrondi au centime supérieur. Une dépense de ce mois-ci demande la somme entière ;
 * une dépense passée n'appelle plus de provision.
 */
export const provisionPlan = (items: ReadonlyArray<PlannedExpenseInput>, current: MonthKey): Array<ProvisionLine> =>
	[...items]
		.sort((a, b) => a.month.localeCompare(b.month) || a.id - b.id)
		.map((item) => {
			const past = item.month < current;
			const monthsLeft = past ? 0 : monthsBetween(current, item.month) + 1;
			return {...item, monthsLeft, past, monthlyProvisionCents: past ? 0 : Math.ceil(item.amountCents / monthsLeft)};
		});
