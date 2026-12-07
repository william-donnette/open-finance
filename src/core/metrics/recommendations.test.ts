import {buildRecommendations} from './recommendations';

const base = {
	idleCash: {excessCents: 50000, annualGainCents: 850},
	savingsAccountRate: 0.017,
	emergencyMonths: 4,
	averageMonthlyExpensesCents: 150000,
	goalPlans: [],
	goalNames: new Map<number, string>(),
	goalDates: new Map<number, string>(),
	allocationScores: [],
};

describe('buildRecommendations', () => {
	it("place le remboursement d'un crédit plus cher que le livret avant le placement de l'argent qui dort", () => {
		const recommendations = buildRecommendations({
			...base,
			loanAdvices: [
				{
					name: 'PPE LCL',
					outstandingCents: 72382,
					annualRate: 0.0396,
					advice: {verdict: 'rembourser', rateGap: 0.0226, interestSavedCents: 1300, placementGainCents: 359},
				},
				{
					name: 'Prêt immo',
					outstandingCents: 10_000_000,
					annualRate: 0.01,
					advice: {verdict: 'conserver', rateGap: -0.007, interestSavedCents: 500_000, placementGainCents: 900_000},
				},
			],
		});
		expect(recommendations.map((r) => r.kind)).toEqual(['rembourser_credit', 'placer_argent_qui_dort']);
		expect(recommendations[0]).toEqual({
			kind: 'rembourser_credit',
			loanName: 'PPE LCL',
			outstandingCents: 72382,
			rate: 0.0396,
			safeRate: 0.017,
			interestSavedCents: 1300,
		});
	});
});
