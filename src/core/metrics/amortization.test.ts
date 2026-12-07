import {checkSchedule} from './amortization';

describe('checkSchedule', () => {
	it('vérifie un échéancier dont chaque ligne se recoupe au centime', () => {
		// Échéance 106,40 € = capital + intérêts + assurance 2,00 € ; restant dû en dernière colonne
		const check = checkSchedule([
			{date: '2026-11-05', amountsCents: [10640, 10155, 285, 200, 82752]},
			{date: '2026-12-05', amountsCents: [10640, 10184, 256, 200, 72568]},
			{date: '2027-01-05', amountsCents: [10640, 10214, 226, 200, 62354]},
		]);
		// 827,52 − 725,68 = 101,84 € et 725,68 − 623,54 = 102,14 € : présents sur leur ligne
		expect(check.verified).toBe(true);
		expect(check.monthlyPaymentCents).toBe(10640);
		expect(check.rows.map((r) => [r.capitalCents, r.outstandingCents])).toEqual([
			[0, 82752],
			[10184, 72568],
			[10214, 62354],
		]);
	});

	it('refuse un échéancier dont un restant dû ne correspond pas au capital remboursé', () => {
		const check = checkSchedule([
			{date: '2026-11-05', amountsCents: [10640, 10155, 285, 200, 82752]},
			{date: '2026-12-05', amountsCents: [10640, 10184, 256, 200, 72000]},
			{date: '2027-01-05', amountsCents: [10640, 10214, 226, 200, 61786]},
		]);
		expect(check.verified).toBe(false);
		expect(check.mismatches).toBe(1);
	});
});
