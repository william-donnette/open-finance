import type {TransactionType} from '@core/interfaces/finance';
import {average, ratio} from './money';
import {monthOf, type MonthKey} from './months';

/** Types d'opérations qui ne font que déplacer du capital ou changer sa forme sans sortir du patrimoine. */
const NON_CASHFLOW_TYPES: ReadonlyArray<TransactionType> = ['virement_interne', 'achat_titre', 'vente_titre'];

export interface MonthlyWealthPoint {
	readonly month: MonthKey;
	readonly totalCents: number;
}

export interface GoalSavingTransaction {
	readonly date: string;
	readonly amountCents: number;
	readonly type: TransactionType;
	readonly goalId: number | null;
	readonly categoryId: number | null;
}

export interface MonthlySavingBreakdown {
	/** Variation mensuelle moyenne du patrimoine investi (ce qui aide réellement à faire monter le patrimoine) */
	readonly wealthMonthlySavingCents: number | null;
	/** Capacité d'épargne mensuelle en réintégrant les opérations liées aux objectifs (voyages, achats, cadeaux…) */
	readonly withoutGoalsMonthlySavingCents: number | null;
}

/**
 * Calcule l'épargne mensuelle moyenne selon deux lectures complémentaires à partir de `startDate` :
 * - `wealthMonthlySavingCents` : variation nette moyenne du patrimoine investi (impactée par les grosses dépenses) ;
 * - `withoutGoalsMonthlySavingCents` : même variation mensuelle en réintégrant les dépenses et remboursements liés
 *   à un objectif (`goalId` renseigné), pour mesurer la capacité réelle à financer les objectifs.
 */
export const computeMonthlySavingBreakdown = ({
	wealthMonths,
	startDate,
	transactions,
}: {
	wealthMonths: ReadonlyArray<MonthlyWealthPoint>;
	startDate: string;
	transactions: ReadonlyArray<GoalSavingTransaction>;
}): MonthlySavingBreakdown => {
	const sorted = [...wealthMonths].sort((a, b) => a.month.localeCompare(b.month));
	const start = monthOf(startDate);

	const goalNetByMonth = new Map<MonthKey, number>();
	for (const tx of transactions) {
		if (NON_CASHFLOW_TYPES.includes(tx.type) || tx.goalId === null) {
			continue;
		}
		const month = monthOf(tx.date);
		goalNetByMonth.set(month, (goalNetByMonth.get(month) ?? 0) + tx.amountCents);
	}

	const wealthVariations: Array<number> = [];
	const withoutGoalsVariations: Array<number> = [];
	for (let index = 1; index < sorted.length; index++) {
		const current = sorted[index];
		const previous = sorted[index - 1];
		if (!current || !previous || current.month < start) {
			continue;
		}
		const variation = current.totalCents - previous.totalCents;
		wealthVariations.push(variation);
		// Une sortie liée à un objectif (`amountCents < 0`) a diminué le solde du mois : on la réintègre (− négatif = +)
		withoutGoalsVariations.push(variation - (goalNetByMonth.get(current.month) ?? 0));
	}

	return {
		wealthMonthlySavingCents: average(wealthVariations),
		withoutGoalsMonthlySavingCents: average(withoutGoalsVariations),
	};
};

/** Épargne de précaution exprimée en mois de dépenses. `null` sans dépenses connues. */
export const emergencyFundMonths = ({
	availableCashCents,
	averageMonthlyExpensesCents,
}: {
	availableCashCents: number;
	averageMonthlyExpensesCents: number;
}): number | null => (averageMonthlyExpensesCents <= 0 ? null : ratio(availableCashCents, averageMonthlyExpensesCents));

export type EmergencyFundLevel = 'insuffisante' | 'correcte' | 'confortable';

const DEFAULT_EMERGENCY_TARGET = {min: 3, max: 6} as const;

/** Situe l'épargne de précaution par rapport à la cible (3 à 6 mois par défaut). */
export const emergencyFundLevel = (
	months: number,
	target: Readonly<{min: number; max: number}> = DEFAULT_EMERGENCY_TARGET
): EmergencyFundLevel => {
	if (months < target.min) {
		return 'insuffisante';
	}
	return months > target.max ? 'confortable' : 'correcte';
};

export interface IdleCash {
	/** Solde des comptes courants au-delà d'un coussin de dépenses */
	readonly excessCents: number;
	/** Ce que l'excédent rapporterait en un an au taux du livret */
	readonly annualGainCents: number;
}

/**
 * Argent qui dort : solde des comptes courants au-dessus de `cushionMonths` mois de dépenses,
 * et ce qu'il rapporterait placé sur un livret.
 */
export const computeIdleCash = ({
	currentAccountsCents,
	averageMonthlyExpensesCents,
	savingsRate,
	cushionMonths = 1,
}: {
	currentAccountsCents: number;
	averageMonthlyExpensesCents: number;
	savingsRate: number;
	cushionMonths?: number;
}): IdleCash => {
	const excessCents = Math.max(0, currentAccountsCents - averageMonthlyExpensesCents * cushionMonths);
	return {excessCents: Math.round(excessCents), annualGainCents: Math.round(excessCents * savingsRate)};
};
