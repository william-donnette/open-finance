import {receivedGainKind, receivedGainsOfYear, yearAverageBalance} from './gains';

describe('receivedGainKind', () => {
	it('donne la nature du gain reçu', () => {
		expect(receivedGainKind('interet', 'INTERETS AU : 31 12 25')).toBe('interets');
		expect(receivedGainKind('dividende', 'DIVIDENDE 10 COFACE')).toBe('dividendes');
		expect(receivedGainKind('saveback', 'Bonus Your Saveback payment')).toBe('saveback');
		expect(receivedGainKind('saveback', 'Parrainage Remboursement de votre cadeau')).toBe('parrainage');
		expect(receivedGainKind('saveback', 'Bonus Cash reward allocation')).toBe('cashback');
		expect(receivedGainKind('saveback', 'Bonus Private Markets 1%')).toBe('primes');
		expect(receivedGainKind('revenu', 'SALAIRE')).toBeNull();
	});
});

describe('receivedGainsOfYear', () => {
	const gains = [
		{id: 1, accountId: 1, date: '2026-01-31', label: 'INTERETS', kind: 'interets' as const, amountCents: 330},
		{id: 2, accountId: 2, date: '2026-03-05', label: 'Saveback', kind: 'saveback' as const, amountCents: 1_054},
		{id: 3, accountId: 3, date: '2026-03-20', label: 'Dividend', kind: 'dividendes' as const, amountCents: 12},
		{id: 4, accountId: 2, date: '2026-03-01', label: 'Parrainage', kind: 'parrainage' as const, amountCents: 1_000},
		// Autre année, et date postérieure à aujourd'hui : ignorés
		{id: 5, accountId: 1, date: '2025-12-31', label: 'INTERETS', kind: 'interets' as const, amountCents: 999},
		{id: 6, accountId: 1, date: '2026-04-02', label: 'INTERETS', kind: 'interets' as const, amountCents: 999},
	];

	it('regroupe les gains reçus par mois, nature et provenance', () => {
		const result = receivedGainsOfYear({year: 2026, today: '2026-04-01', gains});
		// 3,30 + 10,54 + 0,12 + 10,00 = 23,96 €
		expect(result.totalCents).toBe(2_396);
		expect(result.byKind).toEqual({interets: 330, dividendes: 12, saveback: 1_054, cashback: 0, parrainage: 1_000, primes: 0});
		expect(result.months.map((m) => [m.month, m.totalCents])).toEqual([
			['2026-04', 0],
			['2026-03', 2_066],
			['2026-02', 0],
			['2026-01', 330],
		]);
		expect(result.months[1]?.items.map((item) => item.id)).toEqual([4, 2, 3]);
		expect(result.sources.map((s) => [s.accountId, s.totalCents, s.count])).toEqual([
			[2, 2_054, 2],
			[1, 330, 1],
			[3, 12, 1],
		]);
	});

	it("couvre les douze mois d'une année passée", () => {
		const result = receivedGainsOfYear({year: 2025, today: '2026-04-01', gains});
		expect(result.months).toHaveLength(12);
		expect(result.totalCents).toBe(999);
	});
});

describe('yearAverageBalance', () => {
	it("moyenne les soldes de l'année avec le solde d'ouverture", () => {
		expect(yearAverageBalance([{date: '2024-01-01', valueCents: 1}, {date: '2024-12-31', valueCents: 300}, {date: '2025-05-01', valueCents: 500}], 2025)).toBe(400);
		expect(yearAverageBalance([], 2025)).toBeNull();
	});
});
