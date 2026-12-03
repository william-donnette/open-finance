import {ratio} from './money';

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
