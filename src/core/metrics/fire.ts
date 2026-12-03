import type {FiDefinition} from '@core/interfaces/finance';
import {monthsToReach} from './compounding';

/** Nombre FI selon la règle des 4 % : dépenses annuelles ÷ taux de retrait (× 25 à 4 %). */
export const fiNumberWithdrawalRule = ({
	annualExpensesCents,
	withdrawalRate,
}: {
	annualExpensesCents: number;
	withdrawalRate: number;
}): number | null => (withdrawalRate <= 0 ? null : annualExpensesCents / withdrawalRate);

/**
 * Nombre FI de l'Excel : capital dont le rendement net mensuel égale le salaire,
 * `salaire mensuel ÷ (rendement net annuel ÷ 12)`. `null` si le rendement est nul ou négatif (« IMPOSSIBLE »).
 */
export const fiNumberFromSalary = ({
	monthlySalaryCents,
	netAnnualReturn,
}: {
	monthlySalaryCents: number;
	netAnnualReturn: number;
}): number | null => (netAnnualReturn <= 0 ? null : monthlySalaryCents / (netAnnualReturn / 12));

export interface FiStatus {
	readonly definition: FiDefinition;
	readonly fiNumberCents: number | null;
	/** Patrimoine investi ÷ nombre FI */
	readonly progress: number | null;
	readonly monthsToFi: number | null;
	readonly yearsToFi: number | null;
}

/**
 * Indépendance financière : nombre FI selon la définition choisie dans le profil, progression,
 * et durée pour l'atteindre au rythme d'épargne actuel avec le rendement d'hypothèse.
 */
export const computeFiStatus = ({
	definition,
	annualExpensesCents,
	withdrawalRate,
	monthlySalaryCents,
	netAnnualReturn,
	investedCents,
	monthlySavingCents,
	assumedAnnualReturn,
}: {
	definition: FiDefinition;
	annualExpensesCents: number;
	withdrawalRate: number;
	monthlySalaryCents: number;
	netAnnualReturn: number;
	investedCents: number;
	monthlySavingCents: number;
	assumedAnnualReturn: number;
}): FiStatus => {
	const fiNumberCents =
		definition === 'regle_4_pourcent'
			? fiNumberWithdrawalRule({annualExpensesCents, withdrawalRate})
			: fiNumberFromSalary({monthlySalaryCents, netAnnualReturn});
	if (fiNumberCents === null) {
		return {definition, fiNumberCents, progress: null, monthsToFi: null, yearsToFi: null};
	}
	const monthsToFi = monthsToReach({
		targetCents: fiNumberCents,
		presentValueCents: investedCents,
		monthlyPaymentCents: monthlySavingCents,
		annualRate: assumedAnnualReturn,
	});
	return {
		definition,
		fiNumberCents,
		progress: investedCents / fiNumberCents,
		monthsToFi,
		yearsToFi: monthsToFi === null ? null : Math.ceil(monthsToFi / 12),
	};
};
