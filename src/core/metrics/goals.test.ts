import {DateTime} from 'luxon';
import {monthsUntil, planGoals, recommendVehicle, type GoalInput} from './goals';

const today = DateTime.fromISO('2026-12-03');

const goal = (overrides: Partial<GoalInput>): GoalInput => ({
	id: 1,
	name: 'Voiture',
	type: 'achat',
	targetCents: 1_500_000,
	targetDate: '2027-12-03',
	allocatedCents: 0,
	priority: 1,
	assumedReturn: 0,
	status: 'actif',
	...overrides,
});

describe('planGoals', () => {
	it("calcule l'effort mensuel et le déclare à l'heure quand l'épargne suffit", () => {
		const [plan] = planGoals({goals: [goal({})], availableMonthlySavingsCents: 200_000, fiNumberCents: null, riskTolerance: 'prudent', today});
		// 15 000 € en 12 mois sans rendement = 1 250 €/mois
		expect(plan?.monthsLeft).toBe(12);
		expect(plan?.requiredMonthlyCents).toBe(125_000);
		expect(plan?.status).toBe('a_l_heure');
		expect(plan?.recommendedVehicle).toBe('livrets_fonds_euro');
	});

	it("répartit l'épargne par priorité : le second objectif est en retard", () => {
		const plans = planGoals({
			goals: [
				goal({id: 2, name: 'Apport', priority: 2, targetCents: 1_200_000}),
				goal({id: 1, priority: 1}),
			],
			availableMonthlySavingsCents: 150_000,
			fiNumberCents: null,
			riskTolerance: 'prudent',
			today,
		});
		expect(plans.map((p) => p.id)).toEqual([1, 2]);
		expect(plans[0]?.fundedMonthlyCents).toBe(125_000);
		expect(plans[1]?.fundedMonthlyCents).toBe(25_000);
		expect(plans[1]?.coverage).toBeCloseTo(0.25);
		expect(plans[1]?.status).toBe('en_retard');
	});

	it('prend le nombre FI comme cible d’une retraite sans montant', () => {
		const [plan] = planGoals({
			goals: [goal({type: 'retraite', targetCents: null, targetDate: '2058-06-01'})],
			availableMonthlySavingsCents: 0,
			fiNumberCents: 50_000_000,
			riskTolerance: 'dynamique',
			today,
		});
		expect(plan?.targetCents).toBe(50_000_000);
		expect(plan?.recommendedVehicle).toBe('actions_long_terme');
	});

	it('signale une cible inconnue et un objectif déjà atteint', () => {
		const plans = planGoals({
			goals: [goal({id: 1, type: 'autre', targetCents: null}), goal({id: 2, allocatedCents: 2_000_000})],
			availableMonthlySavingsCents: 0,
			fiNumberCents: null,
			riskTolerance: 'prudent',
			today,
		});
		expect(plans.find((p) => p.id === 1)?.status).toBe('cible_inconnue');
		expect(plans.find((p) => p.id === 2)?.status).toBe('atteint');
	});
});

describe('recommendVehicle et monthsUntil', () => {
	it('suit les seuils de 2 et 5 ans', () => {
		expect(recommendVehicle(23, 'dynamique')).toBe('livrets_fonds_euro');
		expect(recommendVehicle(36, 'dynamique')).toBe('mix_prudent');
		expect(recommendVehicle(120, 'equilibre')).toBe('part_actions');
		expect(recommendVehicle(120, 'prudent')).toBe('mix_prudent');
	});

	it('compte 0 mois pour une échéance dépassée', () => {
		expect(monthsUntil('2026-01-01', today)).toBe(0);
		expect(monthsUntil('2027-06-01', today)).toBe(5);
	});
});
