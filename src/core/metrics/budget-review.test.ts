import {reviewBudget, suggestPlanAdjustments, type ReviewLine} from './budget-review';

const line = (categoryId: number, group: ReviewLine['group'], plannedCents: number, actualCents: number): ReviewLine => ({
	categoryId,
	categoryName: `Catégorie ${categoryId}`,
	group,
	plannedCents,
	actualCents,
});

describe('reviewBudget', () => {
	it('signale un dépassement et liste les catégories en cause, sans compter les revenus ni l’épargne', () => {
		const review = reviewBudget([
			line(1, 'besoins', 80000, 80000),
			line(2, 'envies', 20000, 32000),
			line(3, 'envies', 0, 4500),
			line(4, 'besoins', 10000, 7000),
			line(5, 'epargne', 30000, 25000),
			line(6, 'revenus', 200000, 210000),
		]);
		// Prévu 1 100 €, réalisé 1 235 € : +135 € > 3 % de 1 100 € (33 €)
		expect(review.verdict).toBe('depassement');
		expect(review.plannedSpendingCents).toBe(110000);
		expect(review.actualSpendingCents).toBe(123500);
		expect(review.spendingGapCents).toBe(13500);
		expect(review.overruns.map((gap) => [gap.categoryId, gap.gapCents, gap.unplanned])).toEqual([
			[2, 12000, false],
			[3, 4500, true],
		]);
		expect(review.underruns.map((gap) => gap.categoryId)).toEqual([4]);
		expect(review.actualSavingsCents).toBe(25000);
		// Σ|écart| = 120 + 45 + 30 = 195 € sur 1 100 € prévus → 1 − 0,1773 = 0,8227
		expect(review.forecastAccuracy).toBeCloseTo(0.8227, 4);
	});

	it('distingue économies et budget tenu avec une tolérance de 3 %', () => {
		expect(reviewBudget([line(1, 'besoins', 100000, 98000)]).verdict).toBe('dans_le_budget');
		expect(reviewBudget([line(1, 'besoins', 100000, 90000)]).verdict).toBe('economies');
		expect(reviewBudget([line(1, 'besoins', 0, 0)]).forecastAccuracy).toBeNull();
	});
});

describe('suggestPlanAdjustments', () => {
	it('propose la moyenne réelle arrondie à 5 € pour une catégorie régulièrement mal prévue', () => {
		const adjustments = suggestPlanAdjustments({
			history: [
				{month: '2026-09', lines: [line(1, 'envies', 20000, 31000), line(2, 'besoins', 50000, 52000), line(3, 'envies', 10000, 2000)]},
				{month: '2026-10', lines: [line(1, 'envies', 20000, 28700), line(2, 'besoins', 50000, 49000), line(3, 'envies', 10000, 25000)]},
				{month: '2026-11', lines: [line(1, 'envies', 20000, 33000), line(2, 'besoins', 50000, 51000)]},
			],
			currentPlan: new Map([
				[1, 20000],
				[2, 50000],
				[3, 10000],
			]),
		});
		// Catégorie 1 : moyenne (310 + 287 + 330) ÷ 3 = 309 € → 310 €, au-dessus du prévu 3 mois sur 3.
		// Catégorie 2 : écart de 6,67 € < 20 €. Catégorie 3 : moyenne 90 € (novembre à 0), écart de 10 € < 20 €.
		expect(adjustments).toEqual([
			{categoryId: 1, categoryName: 'Catégorie 1', currentPlannedCents: 20000, averageActualCents: 30900, suggestedCents: 31000, months: 3, consistentMonths: 3},
		]);
	});

	it("ignore un écart ponctuel et ne conclut pas sur moins de 2 mois", () => {
		const history = [
			{month: '2026-09', lines: [line(1, 'envies', 10000, 60000)]},
			{month: '2026-10', lines: [line(1, 'envies', 10000, 9000)]},
			{month: '2026-11', lines: [line(1, 'envies', 10000, 9500)]},
		];
		// Moyenne 261,67 € mais au-dessus du prévu 1 mois sur 3 seulement
		expect(suggestPlanAdjustments({history, currentPlan: new Map([[1, 10000]])})).toEqual([]);
		expect(suggestPlanAdjustments({history: history.slice(0, 1), currentPlan: new Map([[1, 10000]])})).toEqual([]);
	});
});
