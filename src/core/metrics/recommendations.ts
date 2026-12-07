import type {AssetClassCode} from '@core/interfaces/finance';
import type {BestAccount} from './account-interest';
import type {AllocationScore} from './class-performance';
import type {PrepaymentAdvice} from './debts';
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
	| {kind: 'rembourser_credit'; loanName: string; outstandingCents: number; rate: number; safeRate: number; interestSavedCents: number | null}
	| {kind: 'objectif_sous_finance'; goalId: number; goalName: string; missingMonthlyCents: number; targetDate: string}
	| {
			kind: 'renforcer_classe';
			assetClass: AssetClassCode;
			score: number;
			/** Compte de la classe au meilleur rendement mesuré, `null` faute d'intérêts saisis par compte */
			accountName: string | null;
			accountYield: number | null;
	  };

const MIN_IDLE_CASH_CENTS = 10_000;
const MAX_RECOMMENDATIONS = 5;

/**
 * Construit 3 à 5 actions par ordre d'importance : sécurité, objectifs, puis optimisation.
 * La classe à renforcer est accompagnée du compte où verser (meilleur rendement mesuré de la classe).
 * Un crédit plus cher que le meilleur placement sans risque passe avant le placement de l'argent qui dort :
 * le rembourser « rapporte » son taux, sans risque.
 */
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
	bestAccounts = new Map(),
	loanAdvices = [],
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
	/** Compte à privilégier dans chaque classe (meilleur rendement mesuré) */
	bestAccounts?: ReadonlyMap<AssetClassCode, BestAccount>;
	/** Conseil de remboursement anticipé de chaque crédit en cours */
	loanAdvices?: ReadonlyArray<{name: string; outstandingCents: number; annualRate: number | null; advice: PrepaymentAdvice}>;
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
	for (const loan of loanAdvices) {
		if (loan.advice.verdict === 'rembourser' && loan.annualRate !== null) {
			recommendations.push({
				kind: 'rembourser_credit',
				loanName: loan.name,
				outstandingCents: loan.outstandingCents,
				rate: loan.annualRate,
				safeRate: savingsAccountRate,
				interestSavedCents: loan.advice.interestSavedCents,
			});
		}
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
		if (plan.status !== 'futur' || !plan.requiredMonthlyCents) {
			continue;
		}
		const goalName = goalNames.get(plan.id) ?? '';
		const targetDate = goalDates.get(plan.id) ?? '';
		if ((plan.coverage ?? 0) < 0.999) {
			recommendations.push({
				kind: 'objectif_sous_finance',
				goalId: plan.id,
				goalName,
				missingMonthlyCents: plan.requiredMonthlyCents - plan.fundedMonthlyCents,
				targetDate,
			});
		} else {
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
		const account = bestAccounts.get(best.code);
		recommendations.push({
			kind: 'renforcer_classe',
			assetClass: best.code,
			score: best.score,
			accountName: account?.name ?? null,
			accountYield: account?.annualYield ?? null,
		});
	}
	return recommendations.slice(0, MAX_RECOMMENDATIONS);
};
