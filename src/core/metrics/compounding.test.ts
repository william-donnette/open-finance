import {futureValue, monthlyRateOf, monthsToReach, requiredMonthlyPayment, yearlyProjection} from './compounding';

describe('requiredMonthlyPayment', () => {
	it("reproduit l'« Epargne Nécessaire » de la feuille Patrimoine (B44 = 1 331,996823 €)", () => {
		const payment = requiredMonthlyPayment({
			targetCents: 10_000_000,
			presentValueCents: 594_151,
			annualRate: 0.0580698191,
			months: 60,
		});
		expect(payment / 100).toBeCloseTo(1331.996823, 4);
	});

	it('divise simplement le reste à financer quand le rendement est nul', () => {
		expect(requiredMonthlyPayment({targetCents: 1_500_000, presentValueCents: 300_000, annualRate: 0, months: 12})).toBe(100_000);
	});

	it('demande tout le reste quand il ne reste aucun mois', () => {
		expect(requiredMonthlyPayment({targetCents: 100_000, presentValueCents: 40_000, annualRate: 0.03, months: 0})).toBe(60_000);
	});

	it("ne propose jamais d'effort négatif pour un objectif déjà couvert", () => {
		expect(requiredMonthlyPayment({targetCents: 100_000, presentValueCents: 200_000, annualRate: 0.03, months: 12})).toBe(0);
	});
});

describe('futureValue et monthsToReach', () => {
	it('capitalise mensuellement au taux équivalent', () => {
		// 1 000 € à 12 %/an pendant 12 mois = 1 120 € (taux mensuel équivalent)
		expect(futureValue({presentValueCents: 100_000, monthlyPaymentCents: 0, annualRate: 0.12, months: 12})).toBeCloseTo(112_000, 6);
		expect(monthlyRateOf(0.12)).toBeCloseTo(0.0094888, 6);
	});

	it('compte les mois nécessaires sans rendement', () => {
		expect(monthsToReach({targetCents: 100_000, presentValueCents: 10_000, monthlyPaymentCents: 10_000, annualRate: 0})).toBe(9);
	});

	it('est cohérent avec futureValue avec rendement', () => {
		const months = monthsToReach({targetCents: 1_000_000, presentValueCents: 100_000, monthlyPaymentCents: 20_000, annualRate: 0.05});
		expect(months).not.toBeNull();
		const reached = futureValue({presentValueCents: 100_000, monthlyPaymentCents: 20_000, annualRate: 0.05, months: months ?? 0});
		const before = futureValue({presentValueCents: 100_000, monthlyPaymentCents: 20_000, annualRate: 0.05, months: (months ?? 0) - 1});
		expect(reached).toBeGreaterThanOrEqual(1_000_000);
		expect(before).toBeLessThan(1_000_000);
	});

	it("renvoie null quand la cible n'est jamais atteinte", () => {
		expect(monthsToReach({targetCents: 100_000, presentValueCents: 0, monthlyPaymentCents: 0, annualRate: 0})).toBeNull();
	});
});

describe('yearlyProjection', () => {
	it('reproduit la ligne 51 de la simulation de la feuille Patrimoine', () => {
		const [, year1] = yearlyProjection({presentValueCents: 594_151, monthlySavingCents: 17_452.2, annualRate: 0.0580698191, years: 1});
		expect((year1?.compoundedCents ?? 0) / 100).toBeCloseTo(8380.796411, 3);
		expect((year1?.savingsOnlyCents ?? 0) / 100).toBeCloseTo(8035.774, 3);
	});
});
