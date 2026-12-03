import {gapToReferenceRate, simpleAnnualizedYield, xirr} from './yields';

describe('xirr', () => {
	it('retrouve 10 % sur trois flux connus', () => {
		// 1 000 € versés deux années de suite, 2 310 € récupérés : 1 000 × 1,1² + 1 000 × 1,1 = 2 310
		const rate = xirr([
			{date: '2023-01-01', amountCents: -100_000},
			{date: '2024-01-01', amountCents: -100_000},
			{date: '2024-12-31', amountCents: 231_000},
		]);
		expect(rate).toBeCloseTo(0.1, 6);
	});

	it('gère une performance négative', () => {
		expect(xirr([
			{date: '2025-01-01', amountCents: -100_000},
			{date: '2026-01-01', amountCents: 80_000},
		])).toBeCloseTo(-0.2, 6);
	});

	it('renvoie null sans changement de signe', () => {
		expect(xirr([{date: '2025-01-01', amountCents: -100}, {date: '2026-01-01', amountCents: -100}])).toBeNull();
	});
});

describe('simpleAnnualizedYield', () => {
	it('annualise les revenus perçus sur la période', () => {
		// 15 € d'intérêts sur 1 000 € en 182,5 jours = 3 %/an
		expect(simpleAnnualizedYield({incomeCents: 1_500, averageBalanceCents: 100_000, days: 182.5})).toBeCloseTo(0.03, 10);
	});

	it('renvoie null pour un solde moyen nul', () => {
		expect(simpleAnnualizedYield({incomeCents: 100, averageBalanceCents: 0, days: 30})).toBeNull();
	});
});

describe('gapToReferenceRate', () => {
	it('chiffre le manque à gagner par rapport au livret A', () => {
		// 1 800 € à 0 % au lieu de 3 % : −54 € sur un an
		expect(gapToReferenceRate({balanceCents: 180_000, annualYield: 0, referenceRate: 0.03})).toBe(-5_400);
	});
});
