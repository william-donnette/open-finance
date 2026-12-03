import type {AssetClassCode, AverageWindow} from '@core/interfaces/finance';
import {DateTime} from 'luxon';
import {average, sumCents} from './money';
import {firstDayOf, type MonthKey} from './months';

/** Paramètres d'une classe d'actifs (lignes « Imposition », « Risque », « Rdt/An Net Espéré » de l'Excel). */
export interface AssetClassParams {
	readonly code: AssetClassCode;
	readonly taxRate: number;
	/** 0 (aucun risque) à 5 */
	readonly risk: number;
	readonly expectedNetReturn: number;
	readonly valueAverageWindow: AverageWindow;
	readonly gainAverageWindow: AverageWindow;
}

/** Un mois d'une classe : valeur (somme des comptes) et gain du mois hors versements. */
export interface ClassMonth {
	readonly month: MonthKey;
	readonly valueCents: number | null;
	readonly gainCents: number | null;
}

/** Dates qui bornent les moyennes (feuille Bilan, B1 et B2). */
export interface ReferenceDates {
	readonly seriousInvestmentStart: string;
	readonly similarSalaryStart: string;
}

export interface ClassPerformance {
	readonly code: AssetClassCode;
	readonly valueCents: number;
	readonly averageValueCents: number;
	readonly averageMonthlyGrossGainCents: number;
	readonly averageMonthlyNetGainCents: number;
	readonly totalGainsCents: number;
	/** Gain mensuel moyen ÷ valeur moyenne × 12 ; `null` si la valeur moyenne est nulle */
	readonly grossAnnualReturn: number | null;
	readonly expectedNetReturn: number;
	readonly risk: number;
	/** Part de la classe dans le patrimoine brut */
	readonly share: number;
}

/** Date de début d'une fenêtre de moyenne, `null` pour « tout l'historique ». */
export const windowStart = (window: AverageWindow, dates: ReferenceDates, today: DateTime): string | null => {
	switch (window) {
		case 'tout':
			return null;
		case 'depuis_investissement_serieux':
			return dates.seriousInvestmentStart;
		case 'depuis_salaire_similaire':
			return dates.similarSalaryStart;
		case 'douze_derniers_mois':
			// `TODAY()-365` dans l'Excel
			return today.minus({days: 365}).toISODate() ?? '';
		default: {
			const exhaustive: never = window;
			throw new Error(`Fenêtre inconnue : ${String(exhaustive)}`);
		}
	}
};

const inWindow = (month: MonthKey, start: string | null): boolean => start === null || firstDayOf(month) >= start;

/**
 * Gain net d'impôt : une perte reste une perte, sans « impôt négatif ».
 * L'Excel n'applique cette règle qu'aux comptes courants (formule B7) : l'écart sur les autres classes est voulu.
 */
export const netGain = (grossCents: number, taxRate: number): number =>
	grossCents < 0 ? grossCents : grossCents * (1 - taxRate);

/**
 * Indicateurs d'une classe, reproduisant les lignes 4 à 9 et 11 de la feuille Patrimoine :
 * moyennes sur des fenêtres configurables (`AVERAGEIF` sur la date), mois vides ignorés.
 */
export const computeClassPerformance = ({
	params,
	months,
	dates,
	grossTotalCents,
	today,
}: {
	params: AssetClassParams;
	months: ReadonlyArray<ClassMonth>;
	dates: ReferenceDates;
	grossTotalCents: number;
	today: DateTime;
}): ClassPerformance => {
	const sorted = [...months].sort((a, b) => a.month.localeCompare(b.month));
	const values = sorted.filter((m): m is ClassMonth & {valueCents: number} => m.valueCents !== null);
	const gains = sorted.filter((m): m is ClassMonth & {gainCents: number} => m.gainCents !== null);
	const valueStart = windowStart(params.valueAverageWindow, dates, today);
	const gainStart = windowStart(params.gainAverageWindow, dates, today);

	const valueCents = values.at(-1)?.valueCents ?? 0;
	const averageValueCents = average(values.filter((m) => inWindow(m.month, valueStart)).map((m) => m.valueCents)) ?? 0;
	const averageMonthlyGrossGainCents = average(gains.filter((m) => inWindow(m.month, gainStart)).map((m) => m.gainCents)) ?? 0;

	return {
		code: params.code,
		valueCents,
		averageValueCents,
		averageMonthlyGrossGainCents,
		averageMonthlyNetGainCents: netGain(averageMonthlyGrossGainCents, params.taxRate),
		totalGainsCents: sumCents(gains.map((m) => m.gainCents)),
		grossAnnualReturn: averageValueCents === 0 ? null : (averageMonthlyGrossGainCents / averageValueCents) * 12,
		expectedNetReturn: params.expectedNetReturn,
		risk: params.risk,
		share: grossTotalCents === 0 ? 0 : valueCents / grossTotalCents,
	};
};

export interface PortfolioReturns {
	readonly averageGrossValueCents: number;
	readonly averageMonthlyNetGainCents: number;
	readonly totalGainsCents: number;
	readonly grossAnnualReturn: number | null;
	readonly netAnnualReturn: number | null;
	/** Rendements espérés pondérés par la valeur moyenne de chaque classe */
	readonly expectedNetReturn: number | null;
}

/** Synthèse du portefeuille (lignes 19 et 22 à 26 de la feuille Patrimoine). */
export const computePortfolioReturns = (classes: ReadonlyArray<ClassPerformance>): PortfolioReturns => {
	const averageGrossValueCents = sumCents(classes.map((c) => c.averageValueCents));
	const grossGain = sumCents(classes.map((c) => c.averageMonthlyGrossGainCents));
	const netGainCents = sumCents(classes.map((c) => c.averageMonthlyNetGainCents));
	const hasValue = averageGrossValueCents !== 0;
	return {
		averageGrossValueCents,
		averageMonthlyNetGainCents: netGainCents,
		totalGainsCents: sumCents(classes.map((c) => c.totalGainsCents)),
		grossAnnualReturn: hasValue ? (grossGain / averageGrossValueCents) * 12 : null,
		netAnnualReturn: hasValue ? (netGainCents / averageGrossValueCents) * 12 : null,
		expectedNetReturn: hasValue
			? sumCents(classes.map((c) => (c.averageValueCents / averageGrossValueCents) * c.expectedNetReturn))
			: null,
	};
};

export interface AllocationScore {
	readonly code: AssetClassCode;
	readonly riskAdjustedReturn: number;
	readonly targetShare: number;
	readonly score: number;
}

const ALLOCATION_ALPHA = 1.5;

const riskAdjusted = (c: ClassPerformance): number =>
	Math.max(0, (c.grossAnnualReturn ?? 0) / Math.pow(1 + c.risk, ALLOCATION_ALPHA));

/**
 * Score d'allocation (« où placer le prochain euro ») selon la spec :
 * `riskAdj = max(0, rdt / (1+risque)^1,5)`, `cible = riskAdj / Σ riskAdj`,
 * `score = max(0, cible − part actuelle) × riskAdj × (1 − valeur/total) × 1000`, 0 si risque nul.
 * Le plus haut score désigne la classe à renforcer.
 */
export const computeAllocationScores = (classes: ReadonlyArray<ClassPerformance>): Array<AllocationScore> => {
	const total = sumCents(classes.map(riskAdjusted));
	return classes.map((c) => {
		const adj = riskAdjusted(c);
		const targetShare = total === 0 ? 0 : adj / total;
		const score = c.risk === 0 ? 0 : Math.max(0, targetShare - c.share) * adj * (1 - c.share) * 1000;
		return {code: c.code, riskAdjustedReturn: adj, targetShare, score};
	});
};

/**
 * Variante qui reproduit la formule actuelle de l'Excel (ligne 12), affichable pour comparaison.
 * Elle diffère de la spec sur deux points, signalés comme anomalies de l'Excel :
 * `SUMPRODUCT(MAX(…))` prend le maximum au lieu de la somme, et la part actuelle lue est le rendement espéré (ligne 10).
 */
export const computeAllocationScoresExcel = (classes: ReadonlyArray<ClassPerformance>): Array<AllocationScore> => {
	const max = Math.max(0, ...classes.map(riskAdjusted));
	return classes.map((c) => {
		const adj = riskAdjusted(c);
		const targetShare = max === 0 ? 0 : adj / max;
		const score =
			c.risk === 0 ? 0 : Math.max(0, targetShare - c.expectedNetReturn) * adj * (1 - c.share) * 1000;
		return {code: c.code, riskAdjustedReturn: adj, targetShare, score};
	});
};
