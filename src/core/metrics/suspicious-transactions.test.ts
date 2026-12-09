import {detectSuspiciousTransactions, type SuspiciousInputTransaction} from './suspicious-transactions';

const base = (overrides: Partial<SuspiciousInputTransaction>): SuspiciousInputTransaction => ({
	id: 1,
	accountId: 10,
	date: '2026-12-01',
	amountCents: -2_000,
	label: 'CARREFOUR',
	categoryId: 1,
	type: 'depense',
	quarantined: false,
	...overrides,
});

describe('detectSuspiciousTransactions', () => {
	it('repère doublons, quarantaine, dates futures, montants inhabituels, virements non appariés et frais élevés', () => {
		const rows: Array<SuspiciousInputTransaction> = [
			// 4 dépenses normales de ~30 € en catégorie 1 pour établir la moyenne
			base({id: 1, date: '2026-09-01', amountCents: -3_000}),
			base({id: 2, date: '2026-10-01', amountCents: -3_000}),
			base({id: 3, date: '2026-11-01', amountCents: -3_000}),
			base({id: 4, date: '2026-11-15', amountCents: -3_000}),
			// Dépense inhabituelle sur la même catégorie (350 € >= 3x 30 € et >= 200 €)
			base({id: 5, date: '2026-12-02', amountCents: -35_000}),
			// Doublon proche (≤ 2 jours, même montant, même compte, même marchand)
			base({id: 6, date: '2026-12-03', amountCents: -4_500, label: 'BOULANGERIE PAUL'}),
			base({id: 7, date: '2026-12-04', amountCents: -4_500, label: 'CB BOULANGERIE PAUL 04/12'}),
			// Quarantaine
			base({id: 8, date: '2026-12-01', amountCents: -1_999, quarantined: true}),
			// Virement sans catégorie >= 100 €
			base({id: 9, date: '2026-12-05', amountCents: -25_000, categoryId: null, label: 'VIR INST INCONNU'}),
			// Frais >= 5 €
			base({id: 10, date: '2026-12-05', amountCents: -1_200, type: 'frais', label: 'FRAIS TENUE COMPTE'}),
			// Date future
			base({id: 11, date: '2026-12-28', amountCents: -1_000}),
			// Achats de titres le même jour ignorés comme doublons
			base({id: 12, date: '2026-12-05', amountCents: -100, type: 'achat_titre', label: 'Savings plan'}),
			base({id: 13, date: '2026-12-05', amountCents: -100, type: 'achat_titre', label: 'Savings plan'}),
		];

		const findings = detectSuspiciousTransactions(rows, '2026-12-08');
		const byId = new Map(findings.map((f) => [f.transactionId, f.reason]));

		expect(byId.get(5)).toBe('montant_inhabituel');
		expect(byId.get(7)).toBe('doublon');
		expect(byId.get(8)).toBe('doublon');
		expect(byId.get(9)).toBe('virement_non_apparie');
		expect(byId.get(10)).toBe('frais_eleves');
		expect(byId.get(11)).toBe('date_future');
		expect(byId.has(12)).toBe(false);
		expect(byId.has(13)).toBe(false);
	});
});
