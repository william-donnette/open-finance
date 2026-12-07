import type {CategoryGroup} from '@core/interfaces/finance';
import type {MonthKey} from './months';

/** Ligne prévu / réalisé d'une catégorie pour un mois (montants positifs en centimes). */
export interface ReviewLine {
	readonly categoryId: number;
	readonly categoryName: string;
	readonly group: CategoryGroup;
	readonly plannedCents: number;
	readonly actualCents: number;
}

export const BUDGET_VERDICTS = ['economies', 'dans_le_budget', 'depassement'] as const;
export type BudgetVerdict = (typeof BUDGET_VERDICTS)[number];

export interface CategoryGap {
	readonly categoryId: number;
	readonly categoryName: string;
	readonly plannedCents: number;
	readonly actualCents: number;
	/** Réalisé − prévu : positif = dépassement, négatif = économie */
	readonly gapCents: number;
	/** Dépense sans aucun montant prévu */
	readonly unplanned: boolean;
}

export interface BudgetReview {
	readonly verdict: BudgetVerdict;
	readonly plannedSpendingCents: number;
	readonly actualSpendingCents: number;
	/** Réalisé − prévu des dépenses (besoins + envies) */
	readonly spendingGapCents: number;
	readonly plannedSavingsCents: number;
	readonly actualSavingsCents: number;
	/** Plus gros dépassements, du plus fort au plus faible */
	readonly overruns: ReadonlyArray<CategoryGap>;
	/** Plus grosses économies (catégories sous le prévu), de la plus forte à la plus faible */
	readonly underruns: ReadonlyArray<CategoryGap>;
	/** Précision de la prévision des dépenses : 1 − Σ|réalisé − prévu| ÷ Σ prévu, bornée à [0, 1] ; `null` sans prévu */
	readonly forecastAccuracy: number | null;
}

/** Tolérance du verdict : un écart total de moins de 3 % du prévu reste « dans le budget ». */
const VERDICT_TOLERANCE = 0.03;
const MAX_GAPS = 5;

const isSpending = (line: ReviewLine): boolean => line.group === 'besoins' || line.group === 'envies';

const gapOf = (line: ReviewLine): CategoryGap => ({
	categoryId: line.categoryId,
	categoryName: line.categoryName,
	plannedCents: line.plannedCents,
	actualCents: line.actualCents,
	gapCents: line.actualCents - line.plannedCents,
	unplanned: line.plannedCents === 0 && line.actualCents > 0,
});

/**
 * Bilan d'un mois sur les dépenses (besoins + envies) : verdict selon l'écart total au prévu (tolérance 3 %),
 * dépassements et économies par catégorie, et précision de la prévision `1 − Σ|écart| ÷ Σ prévu`
 * (un dépassement compensé par une économie ailleurs reste une erreur de prévision).
 */
export const reviewBudget = (lines: ReadonlyArray<ReviewLine>): BudgetReview => {
	const spending = lines.filter(isSpending);
	const savings = lines.filter((line) => line.group === 'epargne');
	const plannedSpendingCents = spending.reduce((sum, line) => sum + line.plannedCents, 0);
	const actualSpendingCents = spending.reduce((sum, line) => sum + line.actualCents, 0);
	const spendingGapCents = actualSpendingCents - plannedSpendingCents;
	const tolerance = plannedSpendingCents * VERDICT_TOLERANCE;
	const verdict: BudgetVerdict = spendingGapCents > tolerance ? 'depassement' : spendingGapCents < -tolerance ? 'economies' : 'dans_le_budget';
	const gaps = spending.map(gapOf);
	const absoluteError = gaps.reduce((sum, gap) => sum + Math.abs(gap.gapCents), 0);

	return {
		verdict,
		plannedSpendingCents,
		actualSpendingCents,
		spendingGapCents,
		plannedSavingsCents: savings.reduce((sum, line) => sum + line.plannedCents, 0),
		actualSavingsCents: savings.reduce((sum, line) => sum + line.actualCents, 0),
		overruns: gaps
			.filter((gap) => gap.gapCents > 0)
			.sort((a, b) => b.gapCents - a.gapCents)
			.slice(0, MAX_GAPS),
		underruns: gaps
			.filter((gap) => gap.gapCents < 0)
			.sort((a, b) => a.gapCents - b.gapCents)
			.slice(0, MAX_GAPS),
		forecastAccuracy: plannedSpendingCents > 0 ? Math.min(1, Math.max(0, 1 - absoluteError / plannedSpendingCents)) : null,
	};
};

export interface PlanAdjustment {
	readonly categoryId: number;
	readonly categoryName: string;
	readonly currentPlannedCents: number;
	/** Dépense moyenne réelle sur les mois analysés */
	readonly averageActualCents: number;
	/** Nouveau montant prévu conseillé (moyenne réelle arrondie à 5 €) */
	readonly suggestedCents: number;
	/** Nombre de mois analysés et nombre de mois où le réalisé est du même côté que l'écart moyen */
	readonly months: number;
	readonly consistentMonths: number;
}

/** Écart minimal pour proposer un ajustement : 20 € et 15 % du prévu. */
const ADJUSTMENT_MIN_CENTS = 2000;
const ADJUSTMENT_MIN_RATE = 0.15;
/** Part minimale des mois où l'écart va dans le même sens (sinon l'écart est ponctuel, pas une erreur de prévision). */
const ADJUSTMENT_CONSISTENCY = 2 / 3;
const ROUNDING_CENTS = 500;
const MIN_MONTHS = 2;

/**
 * Prévoir mieux : sur les derniers mois réalisés, une catégorie de dépense dont la moyenne réelle s'écarte du prévu
 * actuel d'au moins 20 € et 15 %, dans le même sens au moins 2 mois sur 3, mérite un nouveau prévu égal à sa moyenne
 * réelle arrondie à 5 €. Les catégories sont classées par écart absolu décroissant.
 */
export const suggestPlanAdjustments = ({
	history,
	currentPlan,
	limit = MAX_GAPS,
}: {
	/** Lignes prévu / réalisé des derniers mois écoulés (au moins 2 mois) */
	history: ReadonlyArray<{month: MonthKey; lines: ReadonlyArray<ReviewLine>}>;
	/** Montant prévu actuel par catégorie (budget type ou mois à venir) */
	currentPlan: ReadonlyMap<number, number>;
	limit?: number;
}): Array<PlanAdjustment> => {
	const months = history.length;
	if (months < MIN_MONTHS) {
		return [];
	}
	const byCategory = new Map<number, {name: string; actuals: Array<number>}>();
	for (const {lines} of history) {
		for (const line of lines.filter(isSpending)) {
			const entry = byCategory.get(line.categoryId) ?? {name: line.categoryName, actuals: []};
			entry.actuals.push(line.actualCents);
			byCategory.set(line.categoryId, entry);
		}
	}
	const adjustments: Array<PlanAdjustment> = [];
	for (const [categoryId, {name, actuals}] of byCategory) {
		// Un mois sans ligne pour la catégorie compte comme 0 dépensé
		const total = actuals.reduce((sum, value) => sum + value, 0);
		const averageActualCents = Math.round(total / months);
		const currentPlannedCents = currentPlan.get(categoryId) ?? 0;
		const diff = averageActualCents - currentPlannedCents;
		if (Math.abs(diff) < ADJUSTMENT_MIN_CENTS || Math.abs(diff) < currentPlannedCents * ADJUSTMENT_MIN_RATE) {
			continue;
		}
		const padded = [...actuals, ...Array<number>(months - actuals.length).fill(0)];
		const consistentMonths = padded.filter((value) => Math.sign(value - currentPlannedCents) === Math.sign(diff)).length;
		if (consistentMonths / months < ADJUSTMENT_CONSISTENCY) {
			continue;
		}
		adjustments.push({
			categoryId,
			categoryName: name,
			currentPlannedCents,
			averageActualCents,
			suggestedCents: Math.round(averageActualCents / ROUNDING_CENTS) * ROUNDING_CENTS,
			months,
			consistentMonths,
		});
	}
	return adjustments
		.sort((a, b) => Math.abs(b.averageActualCents - b.currentPlannedCents) - Math.abs(a.averageActualCents - a.currentPlannedCents))
		.slice(0, limit);
};
