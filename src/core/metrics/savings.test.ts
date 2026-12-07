import {computeMonthlySavingBreakdown} from './savings';

describe('computeMonthlySavingBreakdown', () => {
	it('distingue la variation nette du patrimoine et la capacité hors dépenses liées aux objectifs', () => {
		const breakdown = computeMonthlySavingBreakdown({
			wealthMonths: [
				{month: '2025-12', totalCents: 1_000_000},
				// Janvier : +600 € hors objectif
				{month: '2026-01', totalCents: 1_060_000},
				// Février : +600 € de capacité, mais -800 € dépensés au ski => patrimoine -200 €
				{month: '2026-02', totalCents: 1_040_000},
				// Mars : +700 € hors objectif, mais -100 € remboursé = +100 € reçu sur objectif
				{month: '2026-03', totalCents: 1_120_000},
			],
			startDate: '2026-01-01',
			transactions: [
				{date: '2026-02-10', amountCents: -80_000, type: 'depense', goalId: 1, categoryId: 10},
				{date: '2026-02-11', amountCents: -50_000, type: 'virement_interne', goalId: 1, categoryId: null},
				{date: '2026-03-05', amountCents: 10_000, type: 'revenu', goalId: 1, categoryId: 10},
				// Dépense normale non liée à un objectif : ne doit pas être réintégrée
				{date: '2026-03-12', amountCents: -25_000, type: 'depense', goalId: null, categoryId: 10},
			],
		});

		// Variations patrimoine : +600, -200, +800 => moyenne = +400 €/mois
		expect(breakdown.wealthMonthlySavingCents).toBe(40_000);
		// Hors objectifs : +600, (-200 + 800 = +600), (+800 - 100 = +700) => moyenne = 1900 / 3
		expect(breakdown.withoutGoalsMonthlySavingCents).toBeCloseTo(190_000 / 3, 4);
	});

	it('retourne null sans au moins deux mois exploitables', () => {
		const breakdown = computeMonthlySavingBreakdown({
			wealthMonths: [{month: '2026-01', totalCents: 500_000}],
			startDate: '2026-01-01',
			transactions: [],
		});
		expect(breakdown.wealthMonthlySavingCents).toBeNull();
		expect(breakdown.withoutGoalsMonthlySavingCents).toBeNull();
	});
});
