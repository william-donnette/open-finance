import type {AssetClassCode} from '@core/interfaces/finance';
import type {AllocationScore} from './class-performance';
import type {GoalPlan, InvestmentVehicle} from './goals';
import type {IdleCash} from './savings';

/**
 * Actions concrètes et chiffrées, calculées par le code : l'assistant les reformule sans recalculer.
 * Union discriminée par `kind` ; les textes sont produits par i18n côté page et par l'assistant.
 */
export type Recommendation =
	| {kind: 'placer_argent_qui_dort'; amountCents: number; annualGainCents: number; rate: number}
	| {kind: 'constituer_epargne_precaution'; missingCents: number; currentMonths: number; targetMonths: number}
	| {
			kind: 'financer_objectif';
			goalId: number;
			goalName: string;
			monthlyCents: number;
			vehicle: InvestmentVehicle;
			targetDate: string;
	  }
	| {kind: 'objectif_sous_finance'; goalId: number; goalName: string; missingMonthlyCents: number; targetDate: string}
	| {kind: 'renforcer_classe'; assetClass: AssetClassCode; score: number};

const MIN_IDLE_CASH_CENTS = 10_000;
const MAX_RECOMMENDATIONS = 5;

/** Construit 3 à 5 actions par ordre d'importance : sécurité, objectifs, puis optimisation. */
export const buildRecommendations = ({
	idleCash,
	savingsAccountRate,
	emergencyMonths,
	averageMonthlyExpensesCents,
	emergencyTargetMonths = 3,
	goalPlans,
	goalNames,
	goalDates,
	allocationScores,
}: {
	idleCash: IdleCash;
	savingsAccountRate: number;
	emergencyMonths: number | null;
	averageMonthlyExpensesCents: number;
	emergencyTargetMonths?: number;
	goalPlans: ReadonlyArray<GoalPlan>;
	goalNames: ReadonlyMap<number, string>;
	goalDates: ReadonlyMap<number, string>;
	allocationScores: ReadonlyArray<AllocationScore>;
}): Array<Recommendation> => {
	const recommendations: Array<Recommendation> = [];

	if (emergencyMonths !== null && emergencyMonths < emergencyTargetMonths) {
		recommendations.push({
			kind: 'constituer_epargne_precaution',
			missingCents: Math.round((emergencyTargetMonths - emergencyMonths) * averageMonthlyExpensesCents),
			currentMonths: emergencyMonths,
			targetMonths: emergencyTargetMonths,
		});
	}
	if (idleCash.excessCents >= MIN_IDLE_CASH_CENTS) {
		recommendations.push({
			kind: 'placer_argent_qui_dort',
			amountCents: idleCash.excessCents,
			annualGainCents: idleCash.annualGainCents,
			rate: savingsAccountRate,
		});
	}
	for (const plan of goalPlans) {
		const goalName = goalNames.get(plan.id) ?? '';
		const targetDate = goalDates.get(plan.id) ?? '';
		if (plan.status === 'en_retard' && plan.requiredMonthlyCents !== null) {
			recommendations.push({
				kind: 'objectif_sous_finance',
				goalId: plan.id,
				goalName,
				missingMonthlyCents: plan.requiredMonthlyCents - plan.fundedMonthlyCents,
				targetDate,
			});
		} else if (plan.status === 'a_l_heure' && plan.requiredMonthlyCents) {
			recommendations.push({
				kind: 'financer_objectif',
				goalId: plan.id,
				goalName,
				monthlyCents: plan.requiredMonthlyCents,
				vehicle: plan.recommendedVehicle,
				targetDate,
			});
		}
	}
	const best = [...allocationScores].sort((a, b) => b.score - a.score)[0];
	if (best && best.score > 0) {
		recommendations.push({kind: 'renforcer_classe', assetClass: best.code, score: best.score});
	}
	return recommendations.slice(0, MAX_RECOMMENDATIONS);
};
