import type {AssetClassCode} from '@core/interfaces/finance';
import {DateTime} from 'luxon';
import {
	computeAllocationScores,
	computeClassPerformance,
	computePortfolioReturns,
	computeRebalancingAdvices,
	computeWealthAdvices,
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
	it('exclut les comptes courants (risque 0) et répartit 100 % de la cible selon le rendement ajusté du risque', () => {
		const scores = computeAllocationScores(excelClasses);
		const sumTargets = scores.reduce((total, s) => total + s.targetShare, 0);
		expect(sumTargets).toBeCloseTo(1, 10);
		// Comptes courants (risque 0) : jamais dans la part cible ni à renforcer
		expect(scores.find((s) => s.code === 'comptes_courants')).toMatchObject({targetShare: 0, score: 0});
		// Les ETFs ont le meilleur rendement ajusté du risque parmi les placements : cible supérieure à leur part actuelle
		const etfs = scores.find((s) => s.code === 'etfs');
		expect(etfs?.targetShare).toBeGreaterThan(0.2);
		expect(etfs?.score).toBeGreaterThan(0);
		expect(scores.every((s) => s.score >= 0)).toBe(true);
	});

	it('conseille d’alléger une classe bénéficiaire surpondérée vers la classe prioritaire, sans jamais faire vendre à perte', () => {
		const sample: Array<ClassPerformance> = [
			{
				code: 'crowdlending',
				valueCents: 10_000,
				averageValueCents: 10_000,
				averageMonthlyGrossGainCents: -100,
				averageMonthlyNetGainCents: -100,
				totalGainsCents: -1_200,
				grossAnnualReturn: -0.1,
				expectedNetReturn: 0.075,
				risk: 5,
				share: 0.1,
			},
			{
				code: 'livrets',
				valueCents: 70_000,
				averageValueCents: 70_000,
				averageMonthlyGrossGainCents: 175,
				averageMonthlyNetGainCents: 175,
				totalGainsCents: 2_100,
				grossAnnualReturn: 0.03,
				expectedNetReturn: 0.03,
				risk: 1,
				share: 0.7,
			},
			{
				code: 'actions',
				valueCents: 20_000,
				averageValueCents: 20_000,
				averageMonthlyGrossGainCents: 200,
				averageMonthlyNetGainCents: 146,
				totalGainsCents: 2_400,
				grossAnnualReturn: 0.12,
				expectedNetReturn: 0.09,
				risk: 4,
				share: 0.2,
			},
		];
		const scores = computeAllocationScores(sample);
		const advices = computeRebalancingAdvices({
			classes: sample,
			scores,
			taxByClass: new Map([
				['crowdlending', 0.3],
				['livrets', 0],
				['actions', 0.27],
			]),
			bestAccountByClass: new Map([['actions', {name: 'Fortuneo PEA', netAnnualYield: 0.0876}]]),
		});
		expect(advices.map((a) => [a.kind, a.fromClass, a.toClass, a.toAccountName])).toEqual([
			['arbitrer', 'livrets', 'actions', 'Fortuneo PEA'],
		]);
		expect(advices[0]?.amountCents).toBeGreaterThan(20_000);

		const blockedByPrecaution = computeRebalancingAdvices({
			classes: sample,
			scores,
			taxByClass: new Map([
				['crowdlending', 0.3],
				['livrets', 0],
				['actions', 0.27],
			]),
			bestAccountByClass: new Map([['actions', {name: 'Fortuneo PEA', netAnnualYield: 0.0876}]]),
			emergencyMonths: 1.4,
			emergencyTargetMonths: 3,
		});
		expect(blockedByPrecaution).toEqual([]);
	});

	it('plafonne les actifs risqués, exclut le crowdlending et produit des conseils anti-FOMO cohérents avec le profil', () => {
		const realistic: Array<ClassPerformance> = [
			{code: 'comptes_courants', valueCents: 100_000, averageValueCents: 100_000, averageMonthlyGrossGainCents: 0, averageMonthlyNetGainCents: 0, totalGainsCents: 0, grossAnnualReturn: null, expectedNetReturn: 0, risk: 0, share: 0.16},
			{code: 'livrets', valueCents: 200_000, averageValueCents: 200_000, averageMonthlyGrossGainCents: 280, averageMonthlyNetGainCents: 280, totalGainsCents: 3_360, grossAnnualReturn: 0.0168, expectedNetReturn: 0.03, risk: 1, share: 0.32},
			{code: 'assurances_vie', valueCents: 3_000, averageValueCents: 3_000, averageMonthlyGrossGainCents: 3, averageMonthlyNetGainCents: 2, totalGainsCents: 24, grossAnnualReturn: 0.013, expectedNetReturn: 0.01, risk: 1, share: 0.005},
			{code: 'actions', valueCents: 220_000, averageValueCents: 220_000, averageMonthlyGrossGainCents: 1_200, averageMonthlyNetGainCents: 876, totalGainsCents: 14_400, grossAnnualReturn: 0.065, expectedNetReturn: 0.09, risk: 4, share: 0.35},
			{code: 'crowdlending', valueCents: 7_000, averageValueCents: 7_000, averageMonthlyGrossGainCents: 30, averageMonthlyNetGainCents: 21, totalGainsCents: 360, grossAnnualReturn: 0.05, expectedNetReturn: 0.075, risk: 5, share: 0.011},
			{code: 'crowdfunding', valueCents: 40_000, averageValueCents: 40_000, averageMonthlyGrossGainCents: 130, averageMonthlyNetGainCents: 91, totalGainsCents: 1_560, grossAnnualReturn: 0.04, expectedNetReturn: 0.084, risk: 4, share: 0.065},
			{code: 'cryptomonnaies', valueCents: 45_000, averageValueCents: 45_000, averageMonthlyGrossGainCents: 900, averageMonthlyNetGainCents: 630, totalGainsCents: 10_800, grossAnnualReturn: 0.25, expectedNetReturn: 0.14, risk: 5, share: 0.073},
		];
		const taxByClass = new Map([
			['livrets', 0],
			['assurances_vie', 0.24],
			['actions', 0.27],
			['crowdlending', 0.3],
			['crowdfunding', 0.3],
			['cryptomonnaies', 0.3],
		] as const);
		const scores = computeAllocationScores(realistic, {
			riskTolerance: 'dynamique',
			referenceRate: 0.017,
			horizonYears: 40,
			taxByClass,
		});
		expect(scores.find((s) => s.code === 'crowdlending')).toMatchObject({targetShare: 0, score: 0});
		expect(scores.find((s) => s.code === 'assurances_vie')).toMatchObject({targetShare: 0, score: 0});
		expect(scores.find((s) => s.code === 'cryptomonnaies')?.targetShare).toBeLessThanOrEqual(0.05);
		expect(scores.find((s) => s.code === 'cryptomonnaies')?.score).toBe(0);
		expect(scores.find((s) => s.code === 'actions')?.targetShare).toBeGreaterThan(0.5);
		expect(scores.find((s) => s.code === 'actions')?.score).toBeGreaterThan(0);

		const withEmpty = computeAllocationScores(
			[
				...realistic,
				{code: 'etfs', valueCents: 0, averageValueCents: 0, averageMonthlyGrossGainCents: 0, averageMonthlyNetGainCents: 0, totalGainsCents: 0, grossAnnualReturn: null, expectedNetReturn: 0.05, risk: 3, share: 0},
				{code: 'obligations', valueCents: 0, averageValueCents: 0, averageMonthlyGrossGainCents: 0, averageMonthlyNetGainCents: 0, totalGainsCents: 0, grossAnnualReturn: null, expectedNetReturn: 0.03, risk: 2, share: 0},
			],
			{riskTolerance: 'dynamique', referenceRate: 0.017, horizonYears: 40, taxByClass}
		);
		expect(withEmpty.find((s) => s.code === 'etfs')).toMatchObject({targetShare: 0, score: 0});
		expect(withEmpty.find((s) => s.code === 'obligations')?.targetShare).toBeGreaterThan(0);

		const advices = computeWealthAdvices({
			classes: realistic,
			scores,
			taxByClass,
			riskTolerance: 'dynamique',
			referenceRate: 0.017,
			horizonYears: 40,
			emergencyMonths: 1.4,
			emergencyTargetMonths: 3,
		});
		expect(advices.map((a) => a.kind)).toEqual(
			expect.arrayContaining([
				'epargne_precaution',
				'alerte_crowdlending',
				'risque_speculatif',
				'rendement_sous_livret',
				'diversification_coeur',
				'anti_fomo',
			])
		);

		const disabledClasses = realistic.map((c) =>
			c.code === 'cryptomonnaies' || c.code === 'crowdlending' ? {...c, enabled: false} : c
		);
		const scoresDisabled = computeAllocationScores(disabledClasses, {
			riskTolerance: 'dynamique',
			referenceRate: 0.017,
			horizonYears: 40,
			taxByClass,
		});
		expect(scoresDisabled.find((s) => s.code === 'cryptomonnaies')).toMatchObject({targetShare: 0, score: 0});
		const advicesDisabled = computeWealthAdvices({
			classes: disabledClasses,
			scores: scoresDisabled,
			taxByClass,
			riskTolerance: 'dynamique',
			referenceRate: 0.017,
			horizonYears: 40,
			emergencyMonths: 3,
			emergencyTargetMonths: 3,
		});
		expect(advicesDisabled.some((a) => a.kind === 'alerte_crowdlending')).toBe(false);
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
