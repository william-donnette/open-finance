import {computeFiStatus, fiNumberFromSalary, fiNumberWithdrawalRule} from './fire';

describe('nombre FI', () => {
	it('applique la règle des 4 % (× 25)', () => {
		expect(fiNumberWithdrawalRule({annualExpensesCents: 2_400_000, withdrawalRate: 0.04})).toBe(60_000_000);
	});

	it("reproduit le « Patrimoine Nécessaire » de l'Excel (B36 = 437 312,7576 €)", () => {
		const fi = fiNumberFromSalary({monthlySalaryCents: 211_622.2727, netAnnualReturn: 0.0580698191});
		expect((fi ?? 0) / 100).toBeCloseTo(437312.7576, 2);
	});

	it('est impossible avec un rendement nul ou négatif', () => {
		expect(fiNumberFromSalary({monthlySalaryCents: 200_000, netAnnualReturn: 0})).toBeNull();
	});
});

describe('computeFiStatus', () => {
	it('calcule progression et années restantes', () => {
		const status = computeFiStatus({
			definition: 'regle_4_pourcent',
			annualExpensesCents: 2_400_000,
			withdrawalRate: 0.04,
			monthlySalaryCents: 0,
			netAnnualReturn: 0,
			investedCents: 6_000_000,
			monthlySavingCents: 100_000,
			assumedAnnualReturn: 0,
		});
		expect(status.fiNumberCents).toBe(60_000_000);
		expect(status.progress).toBeCloseTo(0.1);
		// 540 000 € restants à 1 000 €/mois sans rendement = 540 mois = 45 ans
		expect(status.monthsToFi).toBe(540);
		expect(status.yearsToFi).toBe(45);
	});
});
