import {pairInternalTransfers, type TransferCandidate} from './transfers';

const op = (id: number, accountId: number, date: string, amountCents: number, type: TransferCandidate['type'] = 'depense'): TransferCandidate => ({
	id,
	accountId,
	date,
	amountCents,
	type,
});

describe('pairInternalTransfers', () => {
	it('apparie une sortie et une entrée de même montant sur deux comptes, à quelques jours d’écart', () => {
		const pairs = pairInternalTransfers([
			op(1, 10, '2026-11-21', -30000),
			op(2, 20, '2026-11-22', 30000, 'revenu'),
			// Même montant sur le même compte : pas un virement interne
			op(3, 10, '2026-11-23', 30000, 'revenu'),
		]);
		expect(pairs).toEqual([[1, 2]]);
	});

	it('ignore les écarts de plus de 4 jours, les montants différents et les achats de titres', () => {
		const pairs = pairInternalTransfers([
			op(1, 10, '2026-11-01', -5000),
			op(2, 20, '2026-11-06', 5000, 'revenu'),
			op(3, 10, '2026-11-10', -7000),
			op(4, 20, '2026-11-10', 7001, 'revenu'),
			op(5, 10, '2026-11-12', -2000, 'achat_titre'),
			op(6, 20, '2026-11-12', 2000, 'revenu'),
		]);
		expect(pairs).toEqual([]);
	});

	it('n’utilise chaque opération qu’une fois et préfère la paire la plus proche en date', () => {
		// Deux virements de 300 € : 1 → 4 (même jour) et 2 → 3 (1 jour), plutôt que 1 → 3
		const pairs = pairInternalTransfers([
			op(1, 10, '2026-11-26', -30000),
			op(2, 10, '2026-11-21', -30000),
			op(3, 20, '2026-11-22', 30000, 'revenu'),
			op(4, 20, '2026-11-26', 30000, 'revenu'),
		]);
		expect(pairs).toEqual([
			[1, 4],
			[2, 3],
		]);
	});
});
