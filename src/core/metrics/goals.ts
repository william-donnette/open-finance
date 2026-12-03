import type {GoalStatus, GoalType, RiskTolerance} from '@core/interfaces/finance';
import {DateTime} from 'luxon';
import {requiredMonthlyPayment} from './compounding';

export interface GoalInput {
	readonly id: number;
	readonly name: string;
	readonly type: GoalType;
	/** `null` pour une retraite sans montant : la cible devient le nombre FI */
	readonly targetCents: number | null;
	/** Date ISO */
	readonly targetDate: string;
	readonly allocatedCents: number;
	/** 1 = priorité la plus haute, 5 = la plus basse */
	readonly priority: number;
	readonly assumedReturn: number;
	readonly status: GoalStatus;
}

export const GOAL_PROGRESS_STATUSES = ['atteint', 'a_l_heure', 'en_retard', 'echeance_depassee', 'cible_inconnue', 'inactif'] as const;
export type GoalProgressStatus = (typeof GOAL_PROGRESS_STATUSES)[number];

export const INVESTMENT_VEHICLES = ['livrets_fonds_euro', 'mix_prudent', 'part_actions', 'actions_long_terme'] as const;
export type InvestmentVehicle = (typeof INVESTMENT_VEHICLES)[number];

/** Seuils d'horizon (en mois) du support conseillé ; modifiables dans le profil. */
export interface HorizonRules {
	readonly shortTermMonths: number;
	readonly mediumTermMonths: number;
}
export const DEFAULT_HORIZON_RULES: HorizonRules = {shortTermMonths: 24, mediumTermMonths: 60};

export interface GoalPlan {
	readonly id: number;
	readonly targetCents: number | null;
	readonly monthsLeft: number;
	readonly progress: number | null;
	readonly requiredMonthlyCents: number | null;
	/** Part de l'épargne mensuelle disponible attribuée à l'objectif, par ordre de priorité */
	readonly fundedMonthlyCents: number;
	/** Effort financé ÷ effort nécessaire : probabilité d'atteinte simplifiée */
	readonly coverage: number | null;
	readonly status: GoalProgressStatus;
	readonly recommendedVehicle: InvestmentVehicle;
}

/** Mois pleins restants avant l'échéance (0 si dépassée). */
export const monthsUntil = (targetDate: string, today: DateTime): number =>
	Math.max(0, Math.floor(DateTime.fromISO(targetDate).diff(today.startOf('day'), 'months').months));

/**
 * Support conseillé selon l'horizon : moins de 2 ans → livrets ou fonds euro ; 2 à 5 ans → mix prudent ;
 * au-delà, une part d'actions selon la tolérance au risque.
 */
export const recommendVehicle = (
	monthsLeft: number,
	riskTolerance: RiskTolerance,
	rules: HorizonRules = DEFAULT_HORIZON_RULES
): InvestmentVehicle => {
	if (monthsLeft < rules.shortTermMonths) {
		return 'livrets_fonds_euro';
	}
	if (monthsLeft <= rules.mediumTermMonths) {
		return 'mix_prudent';
	}
	return riskTolerance === 'dynamique' ? 'actions_long_terme' : riskTolerance === 'equilibre' ? 'part_actions' : 'mix_prudent';
};

const goalStatus = ({
	goal,
	targetCents,
	monthsLeft,
	required,
	coverage,
}: {
	goal: GoalInput;
	targetCents: number | null;
	monthsLeft: number;
	required: number | null;
	coverage: number | null;
}): GoalProgressStatus => {
	if (goal.status !== 'actif') {
		return goal.status === 'atteint' ? 'atteint' : 'inactif';
	}
	if (targetCents === null || required === null) {
		return 'cible_inconnue';
	}
	if (goal.allocatedCents >= targetCents) {
		return 'atteint';
	}
	if (monthsLeft === 0) {
		return 'echeance_depassee';
	}
	return coverage !== null && coverage >= 0.999 ? 'a_l_heure' : 'en_retard';
};

/**
 * Plan des objectifs : effort mensuel nécessaire de chacun, puis répartition de l'épargne mensuelle disponible
 * par ordre de priorité (puis d'échéance). Un objectif est « à l'heure » si son effort est entièrement financé.
 */
export const planGoals = ({
	goals,
	availableMonthlySavingsCents,
	fiNumberCents,
	riskTolerance,
	today,
	horizonRules = DEFAULT_HORIZON_RULES,
}: {
	goals: ReadonlyArray<GoalInput>;
	availableMonthlySavingsCents: number;
	fiNumberCents: number | null;
	riskTolerance: RiskTolerance;
	today: DateTime;
	horizonRules?: HorizonRules;
}): Array<GoalPlan> => {
	const ordered = [...goals].sort((a, b) => a.priority - b.priority || a.targetDate.localeCompare(b.targetDate));
	let remaining = Math.max(0, availableMonthlySavingsCents);

	return ordered.map((goal) => {
		const targetCents = goal.targetCents ?? (goal.type === 'retraite' ? fiNumberCents : null);
		const monthsLeft = monthsUntil(goal.targetDate, today);
		const required =
			targetCents === null
				? null
				: Math.round(
						requiredMonthlyPayment({
							targetCents,
							presentValueCents: goal.allocatedCents,
							annualRate: goal.assumedReturn,
							months: monthsLeft,
						})
					);
		const active = goal.status === 'actif';
		const funded = active && required !== null ? Math.min(required, remaining) : 0;
		remaining -= funded;
		const coverage = required === null ? null : required === 0 ? 1 : funded / required;

		return {
			id: goal.id,
			targetCents,
			monthsLeft,
			progress: targetCents ? Math.min(1, goal.allocatedCents / targetCents) : null,
			requiredMonthlyCents: required,
			fundedMonthlyCents: funded,
			coverage,
			status: goalStatus({goal, targetCents, monthsLeft, required, coverage}),
			recommendedVehicle: recommendVehicle(monthsLeft, riskTolerance, horizonRules),
		};
	});
};
