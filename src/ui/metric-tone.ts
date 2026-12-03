import {normalizeZero} from '@core/metrics/money';
import {STATUS_COLORS} from '@theme';

export type MetricTone = 'good' | 'warning' | 'critical' | 'neutral';
export type TrendDirection = 'up' | 'down' | 'none';

export interface VisualMetricState {
	readonly tone: MetricTone;
	readonly trend: TrendDirection;
}

/** Retourne la couleur hexadécimale associée à un état sémantique (vert / orange / rouge). */
export const toneColor = (tone: MetricTone): string | undefined => {
	switch (tone) {
		case 'good':
			return STATUS_COLORS.good;
		case 'warning':
			return STATUS_COLORS.warning;
		case 'critical':
			return STATUS_COLORS.critical;
		case 'neutral':
			return undefined;
	}
};

/**
 * Associe un montant ou écart signé à sa couleur et à sa courbe montante/descendante.
 * `invert = true` inverse vert/rouge (utile pour un dépassement de dépense où un écart positif est défavorable).
 */
export const signVisual = (
	value: number | null | undefined,
	{invert = false, zeroTone = 'neutral', decimals = 4}: {invert?: boolean; zeroTone?: MetricTone; decimals?: number} = {}
): VisualMetricState => {
	if (value === null || value === undefined || Number.isNaN(value)) {
		return {tone: 'neutral', trend: 'none'};
	}
	const clean = normalizeZero(value, decimals);
	if (clean === 0) {
		return {tone: zeroTone, trend: 'none'};
	}
	if (clean > 0) {
		return {tone: invert ? 'critical' : 'good', trend: 'up'};
	}
	return {tone: invert ? 'good' : 'critical', trend: 'down'};
};

/**
 * Classe un taux (taux d'épargne, rendement, progression) en vert / orange / rouge
 * avec une courbe montante s'il est positif ou descendante s'il est négatif.
 */
export const thresholdVisual = (
	value: number | null | undefined,
	{goodMin, warningMin = 0}: {goodMin: number; warningMin?: number}
): VisualMetricState => {
	if (value === null || value === undefined || Number.isNaN(value)) {
		return {tone: 'neutral', trend: 'none'};
	}
	const clean = normalizeZero(value, 4);
	const trend: TrendDirection = clean > 0 ? 'up' : clean < 0 ? 'down' : 'none';
	if (clean >= goodMin) {
		return {tone: 'good', trend};
	}
	if (clean >= warningMin) {
		return {tone: 'warning', trend};
	}
	return {tone: 'critical', trend};
};

/**
 * Couleur d'une jauge de consommation budgétaire (`réel ÷ prévu`) :
 * - dépenses : vert ≤ 85 %, orange entre 85 % et 100 %, rouge > 100 % ;
 * - revenus / épargne : vert ≥ 100 %, orange entre 70 % et 100 %, rouge < 70 %.
 */
export const consumptionTone = (consumption: number | null | undefined, higherIsBetter = false): MetricTone => {
	if (consumption === null || consumption === undefined || Number.isNaN(consumption)) {
		return 'neutral';
	}
	if (higherIsBetter) {
		if (consumption >= 1) {
			return 'good';
		}
		return consumption >= 0.7 ? 'warning' : 'critical';
	}
	if (consumption > 1) {
		return 'critical';
	}
	return consumption > 0.85 ? 'warning' : 'good';
};
