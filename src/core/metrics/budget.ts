import type {CategoryGroup, SpendingGroup, TransactionType} from '@core/interfaces/finance';
import {average, ratio, sumCents} from './money';
import {monthOf, type MonthKey} from './months';

export interface BudgetTransaction {
	readonly date: string;
	/** Signé : négatif = sortie */
	readonly amountCents: number;
	readonly type: TransactionType;
	readonly categoryId: number | null;
}

export interface MonthlyBudget {
	readonly month: MonthKey;
	readonly incomeCents: number;
	/** Valeur positive */
	readonly expensesCents: number;
	readonly savingsCents: number;
	readonly savingsRate: number | null;
}

const EXPENSE_TYPES: ReadonlyArray<TransactionType> = ['depense', 'frais'];

/**
 * Revenus, dépenses et épargne d'un mois depuis les transactions.
 * Les virements internes et les achats de titres sont exclus : ils déplacent de l'argent sans en créer ni en consommer.
 */
export const computeMonthlyBudget = (transactions: ReadonlyArray<BudgetTransaction>, month: MonthKey): MonthlyBudget => {
	const ofMonth = transactions.filter((t) => monthOf(t.date) === month);
	const incomeCents = sumCents(ofMonth.filter((t) => t.type === 'revenu').map((t) => t.amountCents));
	const expensesCents = -sumCents(ofMonth.filter((t) => EXPENSE_TYPES.includes(t.type)).map((t) => t.amountCents)) || 0;
	const savingsCents = incomeCents - expensesCents || 0;
	return {month, incomeCents, expensesCents, savingsCents, savingsRate: ratio(savingsCents, incomeCents)};
};

/** Agrégat mensuel de la feuille Budget de `Banque.xlsx`. */
export interface MonthlySummary {
	readonly month: MonthKey;
	readonly salaryCents: number;
	/** Négatif */
	readonly outflowsCents: number;
	readonly inflowsCents: number;
	/** Versements vers l'épargne (négatif = retrait) */
	readonly savedCents: number;
	/** Mensualités de crédit remboursées */
	readonly repaidCents: number;
}

export interface SavingsCapacity {
	readonly month: MonthKey;
	/** Encours = entrées + sorties */
	readonly balanceCents: number;
	readonly capacityCents: number;
	/** Capacité ÷ salaire */
	readonly rate: number | null;
}

/** Capacité d'épargne du mois (feuille Budget) : encours + épargné + remboursé ; taux = capacité ÷ salaire. */
export const computeSavingsCapacity = (summary: MonthlySummary): SavingsCapacity => {
	const balanceCents = summary.outflowsCents + summary.inflowsCents;
	const capacityCents = balanceCents + summary.savedCents + summary.repaidCents;
	return {month: summary.month, balanceCents, capacityCents, rate: ratio(capacityCents, summary.salaryCents)};
};

export interface CategoryAmount {
	readonly categoryId: number;
	readonly group: CategoryGroup;
	/** Valeur positive */
	readonly amountCents: number;
}

export type GroupSplit = Readonly<Record<SpendingGroup, {amountCents: number; share: number | null; reference: number}>>;

export const DEFAULT_SPLIT_REFERENCE: Readonly<Record<SpendingGroup, number>> = {besoins: 0.5, envies: 0.3, epargne: 0.2};

/**
 * Répartition besoins / envies / épargne rapportée aux revenus, comparée à une référence (50/30/20 par défaut).
 * Les remboursements de crédit sont comptés en besoins.
 */
export const computeGroupSplit = ({
	amounts,
	incomeCents,
	reference = DEFAULT_SPLIT_REFERENCE,
}: {
	amounts: ReadonlyArray<CategoryAmount>;
	incomeCents: number;
	reference?: Readonly<Record<SpendingGroup, number>>;
}): GroupSplit => {
	const totalOf = (groups: ReadonlyArray<CategoryGroup>): number =>
		sumCents(amounts.filter((a) => groups.includes(a.group)).map((a) => a.amountCents));
	const build = (amountCents: number, group: SpendingGroup) => ({
		amountCents,
		share: ratio(amountCents, incomeCents),
		reference: reference[group],
	});
	return {
		besoins: build(totalOf(['besoins', 'remboursements']), 'besoins'),
		envies: build(totalOf(['envies']), 'envies'),
		epargne: build(totalOf(['epargne']), 'epargne'),
	};
};

export interface PlanLine {
	readonly categoryId: number;
	readonly plannedCents: number;
}

export interface PlanVsActualLine {
	readonly categoryId: number;
	readonly plannedCents: number;
	readonly actualCents: number;
	/** Réalisé − prévu : positif = dépassement */
	readonly gapCents: number;
	/** Réalisé ÷ prévu */
	readonly consumption: number | null;
}

/** Réalisé vs prévu par catégorie, y compris les catégories dépensées sans budget prévu. */
export const comparePlanToActual = (
	plans: ReadonlyArray<PlanLine>,
	actuals: ReadonlyArray<{categoryId: number; amountCents: number}>
): Array<PlanVsActualLine> => {
	const ids = new Set([...plans.map((p) => p.categoryId), ...actuals.map((a) => a.categoryId)]);
	return [...ids].map((categoryId) => {
		const plannedCents = sumCents(plans.filter((p) => p.categoryId === categoryId).map((p) => p.plannedCents));
		const actualCents = sumCents(actuals.filter((a) => a.categoryId === categoryId).map((a) => a.amountCents));
		return {categoryId, plannedCents, actualCents, gapCents: actualCents - plannedCents, consumption: ratio(actualCents, plannedCents)};
	});
};

/** Moyenne glissante des `window` dernières valeurs disponibles (3 ou 12 mois). `null` si aucune valeur. */
export const rollingAverage = (
	series: ReadonlyArray<{month: MonthKey; valueCents: number}>,
	end: MonthKey,
	window: number
): number | null => {
	const values = [...series]
		.filter((point) => point.month <= end)
		.sort((a, b) => a.month.localeCompare(b.month))
		.slice(-window)
		.map((point) => point.valueCents);
	return average(values);
};
