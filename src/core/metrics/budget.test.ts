import {
	comparePlanToActual,
	computeGroupSplit,
	computeMonthlyBudget,
	computeSavingsCapacity,
	rollingAverage,
} from './budget';

describe('computeMonthlyBudget', () => {
	it('calcule le taux d’épargne hors virements internes et achats de titres', () => {
		const budget = computeMonthlyBudget(
			[
				{date: '2026-10-01', amountCents: 200_000, type: 'revenu', categoryId: null},
				{date: '2026-10-05', amountCents: -140_000, type: 'depense', categoryId: 1},
				{date: '2026-10-06', amountCents: -10_000, type: 'frais', categoryId: 2},
				{date: '2026-10-07', amountCents: -50_000, type: 'virement_interne', categoryId: null},
				{date: '2026-10-08', amountCents: -30_000, type: 'achat_titre', categoryId: null},
				{date: '2026-11-01', amountCents: 999_999, type: 'revenu', categoryId: null},
			],
			'2026-10'
		);
		expect(budget.incomeCents).toBe(200_000);
		expect(budget.expensesCents).toBe(150_000);
		expect(budget.savingsCents).toBe(50_000);
		expect(budget.savingsRate).toBe(0.25);
	});
});

describe('computeSavingsCapacity', () => {
	it('reproduit la ligne 2022-01 de la feuille Budget (capacité 145,33 €, taux 14,42 %)', () => {
		const capacity = computeSavingsCapacity({
			month: '2022-01',
			salaryCents: 100_763,
			outflowsCents: -223_657,
			inflowsCents: 227_550,
			savedCents: 0,
			repaidCents: 10_640,
		});
		expect(capacity.balanceCents).toBe(3_893);
		expect(capacity.capacityCents).toBe(14_533);
		expect(capacity.rate).toBeCloseTo(0.1442295287, 3);
	});
});

describe('computeGroupSplit', () => {
	it('compare la répartition à la référence 50/30/20', () => {
		const split = computeGroupSplit({
			amounts: [
				{categoryId: 1, group: 'besoins', amountCents: 80_000},
				{categoryId: 2, group: 'remboursements', amountCents: 20_000},
				{categoryId: 3, group: 'envies', amountCents: 50_000},
				{categoryId: 4, group: 'epargne', amountCents: 50_000},
			],
			incomeCents: 200_000,
		});
		expect(split.besoins.share).toBe(0.5);
		expect(split.envies.share).toBe(0.25);
		expect(split.epargne.share).toBe(0.25);
		expect(split.envies.reference).toBe(0.3);
	});
});

describe('comparePlanToActual et rollingAverage', () => {
	it('inclut les catégories dépensées sans budget', () => {
		const lines = comparePlanToActual([{categoryId: 1, plannedCents: 30_000}], [
			{categoryId: 1, amountCents: 41_189},
			{categoryId: 2, amountCents: 1_000},
		]);
		expect(lines.find((l) => l.categoryId === 1)?.gapCents).toBe(11_189);
		expect(lines.find((l) => l.categoryId === 2)?.consumption).toBeNull();
	});

	it('moyenne les n derniers mois disponibles', () => {
		const series = [
			{month: '2026-07', valueCents: 100},
			{month: '2026-08', valueCents: 200},
			{month: '2026-09', valueCents: 300},
			{month: '2026-10', valueCents: 400},
		];
		expect(rollingAverage(series, '2026-10', 3)).toBe(300);
		expect(rollingAverage(series, '2026-08', 12)).toBe(150);
		expect(rollingAverage([], '2026-08', 3)).toBeNull();
	});
});
