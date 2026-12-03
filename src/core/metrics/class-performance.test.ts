import type {AssetClassCode} from '@core/interfaces/finance';
import {DateTime} from 'luxon';
import {
	computeAllocationScores,
	computeAllocationScoresExcel,
	computeClassPerformance,
	computePortfolioReturns,
	netGain,
	type ClassPerformance,
} from './class-performance';

const dates = {seriousInvestmentStart: '2024-05-01', similarSalaryStart: '2024-12-01'};

/** Lignes 3 à 10 de la feuille Patrimoine au 2026-10 (valeurs mises en cache par Excel). */
const EXCEL: ReadonlyArray<{code: AssetClassCode; risk: number; tax: number; value: number; avg: number; gain: number; expected: number}> = [
	{code: 'comptes_courants', risk: 0, tax: 0.3, value: 2109.3, avg: 1874.293043, gain: 10.979, expected: 0.01},
	{code: 'livrets', risk: 1, tax: 0, value: 389.57, avg: 363.817, gain: 0.8089130435, expected: 0.03},
	{code: 'assurances_vie', risk: 1, tax: 0.24, value: 28.44, avg: 27.89466667, gain: 0.031, expected: 0.01},
	{code: 'actions', risk: 4, tax: 0.27, value: 1343.33, avg: 1359.722, gain: 7.327666667, expected: 0.09},
	{code: 'cryptomonnaies', risk: 5, tax: 0.3, value: 491.29, avg: 184.3523333, gain: 3.823666667, expected: 0.14},
	{code: 'etfs', risk: 3, tax: 0.27, value: 1184.95, avg: 746.7173333, gain: 10.54233333, expected: 0.05},
	{code: 'crowdlending', risk: 5, tax: 0.3, value: 0, avg: 100.939, gain: -1.119, expected: 0.075},
	{code: 'crowdfunding', risk: 4, tax: 0.3, value: 394.63, avg: 361.3206667, gain: 1.188333333, expected: 0.084},
];
const GROSS_TOTAL = 594_151;

const excelClasses: Array<ClassPerformance> = EXCEL.map((row) => ({
	code: row.code,
	valueCents: row.value * 100,
	averageValueCents: row.avg * 100,
	averageMonthlyGrossGainCents: row.gain * 100,
	averageMonthlyNetGainCents: netGain(row.gain * 100, row.tax),
	totalGainsCents: 0,
	grossAnnualReturn: (row.gain / row.avg) * 12,
	expectedNetReturn: row.expected,
	risk: row.risk,
	share: (row.value * 100) / GROSS_TOTAL,
}));

describe('netGain', () => {
	it("applique l'imposition sur un gain", () => {
		expect(netGain(1_000, 0.3)).toBe(700);
	});
	it("laisse une perte telle quelle (pas d'impôt négatif)", () => {
		expect(netGain(-1_000, 0.3)).toBe(-1_000);
	});
});

describe('computePortfolioReturns', () => {
	const portfolio = computePortfolioReturns(excelClasses);

	it('retrouve le rendement brut moyen de la feuille Patrimoine (8,03 %)', () => {
		expect(portfolio.grossAnnualReturn).toBeCloseTo(0.08029058712, 6);
	});

	it('retrouve le rendement net espéré pondéré (5,05 %)', () => {
		expect(portfolio.expectedNetReturn).toBeCloseTo(0.05048318234, 6);
	});

	it("calcule le net sans impôt négatif : 5,73 % contre 5,81 % dans l'Excel (perte du crowdlending)", () => {
		// L'Excel applique l'imposition à la perte du crowdlending (H7 = −0,7833 au lieu de −1,119)
		expect(portfolio.netAnnualReturn).toBeCloseTo(0.057267, 5);
	});
});

describe('allocation', () => {
	it("reproduit la formule actuelle de l'Excel (ETFs = 4,260, cryptos = 1,568)", () => {
		const scores = computeAllocationScoresExcel(excelClasses);
		expect(scores.find((s) => s.code === 'etfs')?.score).toBeCloseTo(4.260099685, 3);
		expect(scores.find((s) => s.code === 'cryptomonnaies')?.score).toBeCloseTo(1.567817083, 3);
		expect(scores.find((s) => s.code === 'comptes_courants')?.score).toBe(0);
	});

	it('applique la formule de la spec : cible = part du rendement ajusté du risque', () => {
		const scores = computeAllocationScores(excelClasses);
		const sumTargets = scores.reduce((total, s) => total + s.targetShare, 0);
		expect(sumTargets).toBeCloseTo(1, 10);
		// Les ETFs pèsent déjà 19,9 % pour une cible de 16,1 % : rien à renforcer
		expect(scores.find((s) => s.code === 'etfs')?.score).toBe(0);
		expect(scores.every((s) => s.score >= 0)).toBe(true);
	});
});

describe('computeClassPerformance', () => {
	it('moyenne la valeur et les gains sur leurs fenêtres respectives', () => {
		const perf = computeClassPerformance({
			params: {
				code: 'livrets',
				taxRate: 0,
				risk: 1,
				expectedNetReturn: 0.03,
				valueAverageWindow: 'depuis_investissement_serieux',
				gainAverageWindow: 'tout',
			},
			months: [
				{month: '2024-04', valueCents: 1_000, gainCents: 10},
				{month: '2024-05', valueCents: 2_000, gainCents: 20},
				{month: '2024-06', valueCents: 4_000, gainCents: null},
			],
			dates,
			grossTotalCents: 8_000,
			today: DateTime.fromISO('2026-12-03'),
		});
		expect(perf.valueCents).toBe(4_000);
		expect(perf.averageValueCents).toBe(3_000);
		expect(perf.averageMonthlyGrossGainCents).toBe(15);
		expect(perf.totalGainsCents).toBe(30);
		expect(perf.grossAnnualReturn).toBeCloseTo((15 / 3_000) * 12);
		expect(perf.share).toBe(0.5);
	});

	it("prend les 365 derniers jours pour la fenêtre glissante (TODAY()-365)", () => {
		const perf = computeClassPerformance({
			params: {
				code: 'comptes_courants',
				taxRate: 0.3,
				risk: 0,
				expectedNetReturn: 0.01,
				valueAverageWindow: 'tout',
				gainAverageWindow: 'douze_derniers_mois',
			},
			months: [
				{month: '2025-12', valueCents: 100, gainCents: 1_000},
				{month: '2026-01', valueCents: 100, gainCents: 10},
				{month: '2026-02', valueCents: 100, gainCents: 20},
			],
			dates,
			grossTotalCents: 100,
			today: DateTime.fromISO('2026-12-03'),
		});
		expect(perf.averageMonthlyGrossGainCents).toBe(15);
	});
});
