import type {GoalSavingsSource, GoalType, RiskTolerance, TransactionType} from '@core/interfaces/finance';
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
	readonly assumedReturn: number;
	readonly savingsSource?: GoalSavingsSource;
}

export const GOAL_PROGRESS_STATUSES = ['passe', 'en_cours', 'futur'] as const;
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
	readonly savingsSource: GoalSavingsSource;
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

/** Marge d'arrondi des durées calculées par Luxon (une durée exacte de 12 mois ne doit pas devenir 13). */
const MONTH_EPSILON = 1e-9;

/**
 * Nombre de versements mensuels encore possibles avant l'échéance (0 si dépassée) : tout mois entamé compte,
 * puisqu'on peut encore épargner ce mois-ci. Du 05/12 au 01/02, il reste 2 versements (décembre et janvier), pas 1.
 */
export const monthsUntil = (targetDate: string, today: DateTime): number =>
	Math.max(0, Math.ceil(DateTime.fromISO(targetDate).diff(today.startOf('day'), 'months').months - MONTH_EPSILON));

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

/**
 * Statut temporel d'un objectif : mois échu → `passe` ; mois en cours ou dépenses déjà rattachées → `en_cours` ;
 * échéance future sans dépense liée → `futur`.
 */
const goalStatus = ({
	targetDate,
	linkedTransactionCount,
	today,
}: {
	targetDate: string;
	linkedTransactionCount: number;
	today: DateTime;
}): GoalProgressStatus => {
	const targetMonth = targetDate.slice(0, 7);
	const currentMonth = today.toFormat('yyyy-MM');
	if (targetMonth < currentMonth) {
		return 'passe';
	}
	if (targetMonth === currentMonth || linkedTransactionCount > 0) {
		return 'en_cours';
	}
	return 'futur';
};

/**
 * Somme déjà mise de côté pour un objectif : solde positif cumulé des comptes rattachés (sans doublon)
 * augmenté de l'éventuel montant manuel complémentaire.
 */
export const resolveGoalAllocatedCents = ({
	manualAllocatedCents,
	accountIds,
	balanceByAccount,
}: {
	manualAllocatedCents: number;
	accountIds: ReadonlyArray<number>;
	balanceByAccount: ReadonlyMap<number, number>;
}): {linkedAccountsCents: number; totalAllocatedCents: number} => {
	let linkedAccountsCents = 0;
	for (const accountId of new Set(accountIds)) {
		const balance = balanceByAccount.get(accountId);
		if (balance !== undefined && balance > 0) {
			linkedAccountsCents += balance;
		}
	}
	const manual = Math.max(0, manualAllocatedCents);
	return {linkedAccountsCents, totalAllocatedCents: linkedAccountsCents + manual};
};

export interface GoalTransactionSummary {
	/** Montant net dépensé via les opérations rattachées (positif = sorties nettes, négatif = remboursement net) */
	readonly spentCents: number;
	readonly linkedTransactionCount: number;
}

const NON_SPENDING_GOAL_TYPES: ReadonlyArray<TransactionType> = ['virement_interne', 'achat_titre', 'vente_titre'];

/**
 * Agrège par objectif le montant net dépensé et le nombre d'opérations rattachées (`goalId`).
 * Les virements internes et ordres de titres sont exclus du total dépensé.
 */
export const summarizeGoalTransactions = (
	transactions: ReadonlyArray<{readonly goalId: number | null; readonly amountCents: number; readonly type: TransactionType}>
): Map<number, GoalTransactionSummary> => {
	const byGoal = new Map<number, {spentCents: number; linkedTransactionCount: number}>();
	for (const tx of transactions) {
		if (tx.goalId === null) {
			continue;
		}
		const current = byGoal.get(tx.goalId) ?? {spentCents: 0, linkedTransactionCount: 0};
		const deltaSpent = NON_SPENDING_GOAL_TYPES.includes(tx.type) ? 0 : -tx.amountCents;
		byGoal.set(tx.goalId, {
			spentCents: current.spentCents + deltaSpent,
			linkedTransactionCount: current.linkedTransactionCount + 1,
		});
	}
	return byGoal;
};

/**
 * Plan des objectifs par ordre chronologique d'échéance : un objectif `futur` calcule le versement mensuel
 * prévisionnel financé par l'épargne disponible, tandis qu'un objectif `passe` ou `en_cours` suit les dépenses liées.
 */
export const planGoals = ({
	goals,
	availableMonthlySavingsCents,
	availableMonthlySavingsBySource,
	spentByGoal,
	fiNumberCents,
	riskTolerance,
	today,
	horizonRules = DEFAULT_HORIZON_RULES,
}: {
	goals: ReadonlyArray<GoalInput>;
	availableMonthlySavingsCents: number;
	availableMonthlySavingsBySource?: Readonly<Record<GoalSavingsSource, number>>;
	spentByGoal?: ReadonlyMap<number, GoalTransactionSummary>;
	fiNumberCents: number | null;
	riskTolerance: RiskTolerance;
	today: DateTime;
	horizonRules?: HorizonRules;
}): Array<GoalPlan> => {
	const ordered = [...goals].sort((a, b) => a.targetDate.localeCompare(b.targetDate) || a.id - b.id);
	const remaining: Record<GoalSavingsSource, number> = {
		projets: Math.max(0, availableMonthlySavingsBySource?.projets ?? availableMonthlySavingsCents),
		patrimoine: Math.max(0, availableMonthlySavingsBySource?.patrimoine ?? availableMonthlySavingsCents),
	};

	return ordered.map((goal) => {
		const savingsSource: GoalSavingsSource = goal.savingsSource ?? 'projets';
		const targetCents = goal.targetCents ?? (goal.type === 'retraite' ? fiNumberCents : null);
		const monthsLeft = monthsUntil(goal.targetDate, today);
		const spentSummary = spentByGoal?.get(goal.id);
		const spent = spentSummary?.spentCents ?? 0;
		const linkedTransactionCount = spentSummary?.linkedTransactionCount ?? 0;
		const status = goalStatus({targetDate: goal.targetDate, linkedTransactionCount, today});
		const isFuture = status === 'futur';
		const required =
			!isFuture || targetCents === null
				? null
				: Math.round(
						requiredMonthlyPayment({
							targetCents,
							presentValueCents: goal.allocatedCents,
							annualRate: goal.assumedReturn,
							months: monthsLeft,
						})
					);
		const funded = isFuture && required !== null ? Math.min(required, remaining[savingsSource]) : 0;
		remaining[savingsSource] -= funded;
		const coverage = required === null ? null : required === 0 ? 1 : funded / required;
		const realizedBasis = isFuture ? goal.allocatedCents : spent;

		return {
			id: goal.id,
			savingsSource,
			targetCents,
			monthsLeft,
			progress: targetCents ? Math.min(1, Math.max(0, realizedBasis) / targetCents) : null,
			requiredMonthlyCents: required,
			fundedMonthlyCents: funded,
			coverage,
			status,
			recommendedVehicle: recommendVehicle(monthsLeft, riskTolerance, horizonRules),
		};
	});
};
