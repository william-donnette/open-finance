import {DateTime} from 'luxon';
import {monthsUntil, planGoals, recommendVehicle, resolveGoalAllocatedCents, summarizeGoalTransactions, type GoalInput} from './goals';

const today = DateTime.fromISO('2026-12-03');

const goal = (overrides: Partial<GoalInput>): GoalInput => ({
	id: 1,
	name: 'Voiture',
	type: 'achat',
	targetCents: 1_500_000,
	targetDate: '2027-12-03',
	allocatedCents: 0,
	assumedReturn: 0,
	...overrides,
});

describe('planGoals', () => {
	it("calcule l'effort mensuel d'un objectif futur et le finance si l'épargne suffit", () => {
		const [plan] = planGoals({goals: [goal({})], availableMonthlySavingsCents: 200_000, fiNumberCents: null, riskTolerance: 'prudent', today});
		// 15 000 € en 12 mois sans rendement = 1 250 €/mois
		expect(plan?.status).toBe('futur');
		expect(plan?.monthsLeft).toBe(12);
		expect(plan?.requiredMonthlyCents).toBe(125_000);
		expect(plan?.coverage).toBe(1);
		expect(plan?.recommendedVehicle).toBe('livrets_fonds_euro');
	});

	it("répartit l'épargne par ordre chronologique d'échéance (sans priorité)", () => {
		const plans = planGoals({
			goals: [
				goal({id: 2, name: 'Apport', targetDate: '2027-12-03', targetCents: 1_200_000}),
				goal({id: 1, name: 'Proche', targetDate: '2027-06-03', targetCents: 600_000}),
			],
			availableMonthlySavingsCents: 150_000,
			fiNumberCents: null,
			riskTolerance: 'prudent',
			today,
		});
		expect(plans.map((p) => p.id)).toEqual([1, 2]);
		expect(plans[0]?.fundedMonthlyCents).toBe(100_000);
		expect(plans[1]?.fundedMonthlyCents).toBe(50_000);
		expect(plans[1]?.coverage).toBeCloseTo(0.5);
	});

	it('prend le nombre FI comme cible d’une retraite sans montant', () => {
		const [plan] = planGoals({
			goals: [goal({type: 'retraite', targetCents: null, targetDate: '2058-06-01'})],
			availableMonthlySavingsCents: 0,
			fiNumberCents: 50_000_000,
			riskTolerance: 'dynamique',
			today,
		});
		expect(plan?.status).toBe('futur');
		expect(plan?.targetCents).toBe(50_000_000);
		expect(plan?.recommendedVehicle).toBe('actions_long_terme');
	});

	it('laisse la progression à null quand la cible est inconnue', () => {
		const [plan] = planGoals({
			goals: [goal({id: 1, type: 'autre', targetCents: null})],
			availableMonthlySavingsCents: 0,
			fiNumberCents: null,
			riskTolerance: 'prudent',
			today,
		});
		expect(plan?.status).toBe('futur');
		expect(plan?.targetCents).toBeNull();
		expect(plan?.progress).toBeNull();
	});
});

describe('recommendVehicle et monthsUntil', () => {
	it('suit les seuils de 2 et 5 ans', () => {
		expect(recommendVehicle(23, 'dynamique')).toBe('livrets_fonds_euro');
		expect(recommendVehicle(36, 'dynamique')).toBe('mix_prudent');
		expect(recommendVehicle(120, 'equilibre')).toBe('part_actions');
		expect(recommendVehicle(120, 'prudent')).toBe('mix_prudent');
	});

	it('compte 0 mois pour une échéance dépassée et chaque mois entamé comme un versement possible', () => {
		expect(monthsUntil('2026-01-01', today)).toBe(0);
		expect(monthsUntil('2026-12-03', today)).toBe(0);
		// Du 03/12/2026 au 01/06/2027 : versements de décembre à mai = 6
		expect(monthsUntil('2027-06-01', today)).toBe(6);
		expect(monthsUntil('2027-12-03', today)).toBe(12);
	});

	it("apport de 4 000 € au 01/02/2027 avec 1 900 € de côté : 1 050 €/mois sur décembre et janvier, pas 2 100 €", () => {
		const [plan] = planGoals({
			goals: [goal({targetCents: 400_000, allocatedCents: 190_000, targetDate: '2027-02-01'})],
			availableMonthlySavingsCents: 0,
			fiNumberCents: null,
			riskTolerance: 'prudent',
			today: DateTime.fromISO('2026-12-05'),
		});
		expect(plan?.monthsLeft).toBe(2);
		expect(plan?.requiredMonthlyCents).toBe(105_000);
	});
});

describe('resolveGoalAllocatedCents', () => {
	it('cumule les soldes positifs des comptes rattachés (sans doublon) et le montant manuel', () => {
		const balanceByAccount = new Map<number, number>([
			[10, 150_000],
			[11, 200_000],
			[12, -50_000],
		]);
		const resolved = resolveGoalAllocatedCents({
			manualAllocatedCents: 25_000,
			accountIds: [10, 11, 10, 12, 99],
			balanceByAccount,
		});
		expect(resolved.linkedAccountsCents).toBe(350_000);
		expect(resolved.totalAllocatedCents).toBe(375_000);
	});

	it('retourne uniquement le montant manuel quand aucun compte n’est rattaché', () => {
		const resolved = resolveGoalAllocatedCents({
			manualAllocatedCents: 100_000,
			accountIds: [],
			balanceByAccount: new Map([[10, 500_000]]),
		});
		expect(resolved.linkedAccountsCents).toBe(0);
		expect(resolved.totalAllocatedCents).toBe(100_000);
	});
});

describe('summarizeGoalTransactions', () => {
	it('calcule le net dépensé et le nombre d’opérations liées par objectif', () => {
		const summary = summarizeGoalTransactions([
			{goalId: 1, amountCents: -80_000, type: 'depense'},
			{goalId: 1, amountCents: 15_000, type: 'revenu'},
			{goalId: 1, amountCents: -20_000, type: 'virement_interne'},
			{goalId: 2, amountCents: -40_000, type: 'depense'},
			{goalId: null, amountCents: -10_000, type: 'depense'},
		]);

		expect(summary.get(1)).toEqual({spentCents: 65_000, linkedTransactionCount: 3});
		expect(summary.get(2)).toEqual({spentCents: 40_000, linkedTransactionCount: 1});
		expect(summary.get(3)).toBeUndefined();
	});

	it('passe les objectifs du mois échu en passé et ceux du mois courant ou avec dépenses en cours sur les dépenses liées', () => {
		const plans = planGoals({
			goals: [
				goal({id: 1, targetCents: 100_000, targetDate: '2026-08-31', allocatedCents: 50_000}),
				goal({id: 2, targetCents: 60_000, targetDate: '2026-12-01', allocatedCents: 107_000}),
				goal({id: 3, targetCents: 100_000, targetDate: '2027-06-01', allocatedCents: 50_000}),
				goal({id: 4, targetCents: 100_000, targetDate: '2027-10-01', allocatedCents: 20_000}),
			],
			availableMonthlySavingsCents: 0,
			spentByGoal: new Map([
				[1, {spentCents: 120_000, linkedTransactionCount: 4}],
				[2, {spentCents: 8_600, linkedTransactionCount: 2}],
				[3, {spentCents: 30_000, linkedTransactionCount: 1}],
			]),
			fiNumberCents: null,
			riskTolerance: 'prudent',
			today,
		});
		expect(plans.find((p) => p.id === 1)).toMatchObject({status: 'passe', progress: 1, requiredMonthlyCents: null});
		expect(plans.find((p) => p.id === 2)).toMatchObject({status: 'en_cours', progress: 8_600 / 60_000, requiredMonthlyCents: null});
		expect(plans.find((p) => p.id === 3)).toMatchObject({status: 'en_cours', progress: 0.3, requiredMonthlyCents: null});
		expect(plans.find((p) => p.id === 4)).toMatchObject({status: 'futur', progress: 0.2});
	});

	it('répartit chaque objectif futur sur son type d’épargne (projets vs patrimoine)', () => {
		const plans = planGoals({
			goals: [
				goal({id: 1, name: 'Voyage', targetDate: '2027-12-03', targetCents: 600_000, savingsSource: 'projets'}),
				goal({id: 2, name: 'Apport', targetDate: '2027-12-03', targetCents: 600_000, savingsSource: 'patrimoine'}),
			],
			availableMonthlySavingsCents: 0,
			availableMonthlySavingsBySource: {projets: 70_000, patrimoine: 15_000},
			fiNumberCents: null,
			riskTolerance: 'prudent',
			today,
		});
		expect(plans.find((p) => p.id === 1)?.fundedMonthlyCents).toBe(50_000);
		expect(plans.find((p) => p.id === 1)?.coverage).toBe(1);
		expect(plans.find((p) => p.id === 2)?.fundedMonthlyCents).toBe(15_000);
		expect(plans.find((p) => p.id === 2)?.coverage).toBeCloseTo(0.3);
	});
});
