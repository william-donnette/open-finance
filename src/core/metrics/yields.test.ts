import {accountXirrFlows, gapToReferenceRate, simpleAnnualizedYield, xirr} from './yields';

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

describe('accountXirrFlows', () => {
	it('compte comme apports les achats payés depuis le compte espèces, pas comme performance', () => {
		// Compte-titres : 1 000 € au départ, 1 000 € d'achats payés depuis les espèces un an après, 2 310 € deux ans après.
		// Mêmes flux que l'exemple à 10 % ; sans l'apport, le TRI serait (2 310 / 1 000)^(1/2) − 1 ≈ 52 %.
		const flows = accountXirrFlows({
			start: {date: '2025-01-01', valueCents: 100_000},
			end: {date: '2027-01-01', valueCents: 231_000},
			operations: [{date: '2026-03-01', amountCents: 500, type: 'dividende'}],
			trades: [
				{date: '2026-01-01', cashCents: -100_000},
				// Hors période : ignoré
				{date: '2024-12-01', cashCents: -50_000},
			],
		});
		expect(flows).toEqual([
			{date: '2025-01-01', amountCents: -100_000},
			{date: '2026-01-01', amountCents: -100_000},
			{date: '2027-01-01', amountCents: 231_000},
		]);
		expect(xirr(flows)).toBeCloseTo(0.1, 6);
	});

	it('traite virements reçus et achats payés depuis un compte espèces comme apports et retraits', () => {
		const flows = accountXirrFlows({
			start: {date: '2026-01-01', valueCents: 10_000},
			end: {date: '2026-12-31', valueCents: 15_000},
			operations: [
				{date: '2026-02-01', amountCents: 20_000, type: 'virement_interne'},
				{date: '2026-03-01', amountCents: -15_000, type: 'achat_titre'},
				{date: '2026-04-01', amountCents: 300, type: 'saveback'},
				{date: '2026-05-01', amountCents: -100, type: 'frais'},
			],
			trades: [],
		});
		expect(flows.map((flow) => flow.amountCents)).toEqual([-10_000, -20_000, 15_000, 15_000]);
	});
});
