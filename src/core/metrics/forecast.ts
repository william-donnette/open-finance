import {average} from './money';
import type {MonthKey} from './months';

export interface WealthMonth {
	readonly month: MonthKey;
	/** Patrimoine total du mois */
	readonly totalCents: number;
	/** Gains du mois hors versements, toutes classes */
	readonly gainCents: number;
}

export interface ForecastPoint {
	readonly month: MonthKey;
	readonly actualCents: number;
	/** Variation par rapport au mois précédent (« Encours » de la feuille Bilan) */
	readonly variationCents: number | null;
	readonly forecastCents: number | null;
	/** (prévision − réel) ÷ réel */
	readonly predictionError: number | null;
}

/**
 * Reproduit les colonnes Encours, Prévision et Qualité de prédiction de la feuille Bilan :
 * prévision(m) = total(m−1) + moyenne des variations passées + moyenne des gains passés.
 */
export const computeForecastHistory = (months: ReadonlyArray<WealthMonth>): Array<ForecastPoint> => {
	const sorted = [...months].sort((a, b) => a.month.localeCompare(b.month));
	// Comme la colonne Encours de l'Excel, la variation du premier mois vaut 0
	const variations = sorted.map((point, index) => (index === 0 ? 0 : point.totalCents - (sorted[index - 1]?.totalCents ?? 0)));
	return sorted.map((point, index) => {
		const previous = sorted[index - 1];
		const variationCents = previous ? (variations[index] ?? 0) : null;
		// Il faut deux mois d'historique pour une première prévision
		const forecastCents =
			previous && index >= 2
				? previous.totalCents +
					(average(variations.slice(0, index)) ?? 0) +
					(average(sorted.slice(0, index).map((p) => p.gainCents)) ?? 0)
				: null;
		return {
			month: point.month,
			actualCents: point.totalCents,
			variationCents,
			forecastCents,
			predictionError:
				forecastCents === null || point.totalCents === 0 ? null : (forecastCents - point.totalCents) / point.totalCents,
		};
	});
};

/** Prévision du mois suivant le dernier mois connu. */
export const forecastNextMonth = (months: ReadonlyArray<WealthMonth>): number | null => {
	if (months.length === 0) {
		return null;
	}
	const sorted = [...months].sort((a, b) => a.month.localeCompare(b.month));
	const variations = [0, ...sorted.slice(1).map((point, index) => point.totalCents - (sorted[index]?.totalCents ?? 0))];
	const last = sorted.at(-1);
	return (last?.totalCents ?? 0) + (average(variations) ?? 0) + (average(sorted.map((p) => p.gainCents)) ?? 0);
};
