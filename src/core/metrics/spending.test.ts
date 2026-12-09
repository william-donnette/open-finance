import {
	categoryMonthTotals,
	categoryTrends,
	detectRecurring,
	provisionPlan,
	seasonalOutlook,
	suggestBudget,
	UNCATEGORIZED,
	upcomingMonthRecurring,
	type SpendingTransaction,
} from './spending';

const t = (date: string, amountCents: number, categoryId: number | null, type: SpendingTransaction['type'] = 'depense'): SpendingTransaction => ({
	date,
	amountCents,
	type,
	categoryId,
});

const months12 = ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'];

describe('categoryMonthTotals', () => {
	it('additionne dépenses (en positif) et revenus par mois et catégorie, sans virements internes', () => {
		const totals = categoryMonthTotals([
			t('2026-11-02', -4000, 1),
			t('2026-11-20', -1000, 1),
			t('2026-11-21', -700, null),
			t('2026-11-26', 199187, 9, 'revenu'),
			t('2026-11-27', -30000, null, 'virement_interne'),
			t('2026-11-28', 30000, null, 'revenu'),
		]);
		expect(totals.get('2026-11')?.get(1)).toBe(5000);
		expect(totals.get('2026-11')?.get(UNCATEGORIZED)).toBe(700);
		expect(totals.get('2026-11')?.get(9)).toBe(199187);
		expect(totals.get('2026-11')?.size).toBe(3);
	});
});

describe('suggestBudget', () => {
	it('propose un poste mensuel sans le mois le plus élevé, une provision pour une dépense annuelle et un revenu prudent', () => {
		const transactions: Array<SpendingTransaction> = [];
		months12.forEach((month, index) => {
			// Courses : 300 € par mois, 700 € en décembre
			transactions.push(t(`${month}-05`, month === '2026-12' ? -70000 : -30000, 1));
			// Salaire : 1 991,87 € puis 2 092,67 € les 4 derniers mois
			transactions.push(t(`${month}-26`, index >= 8 ? 209267 : 199187, 9, 'revenu'));
		});
		// Assurance auto annuelle de 420 €
		transactions.push(t('2026-03-10', -42000, 2));
		const lines = suggestBudget({
			totals: categoryMonthTotals(transactions),
			categories: [
				{id: 1, group: 'besoins'},
				{id: 2, group: 'besoins'},
				{id: 9, group: 'revenus'},
			],
			months: months12,
		});
		// Courses : moyenne sans décembre = 300 € ; assurance : 420 / 12 = 35 € ; salaire : médiane 1 991,87 → 1 990 €
		expect(lines.map((l) => [l.categoryId, l.method, l.suggestedCents])).toEqual([
			[1, 'mensuel', 30000],
			[2, 'provision', 3500],
			[9, 'mensuel', 199000],
		]);
		expect(lines[0]?.averageCents).toBe(33333);
	});

	it('part des dépenses récurrentes actives et y ajoute les dépenses variables de la catégorie', () => {
		const transactions: Array<SpendingTransaction> = [];
		const recurringOnly: Array<SpendingTransaction> = [];
		months12.forEach((month, index) => {
			// Abonnement passé récemment de 100 € à 120 € (récurrent actif = 120 €)
			const sub = index >= 9 ? -12000 : -10000;
			transactions.push(t(`${month}-05`, sub, 1));
			recurringOnly.push(t(`${month}-05`, sub, 1));
			// Achats variables de 110 € / mois
			transactions.push(t(`${month}-15`, -11000, 1));
		});
		const totalTotals = categoryMonthTotals(transactions);
		const recurringTotals = categoryMonthTotals(recurringOnly);
		const variableTotals = new Map<string, Map<number, number>>();
		for (const month of months12) {
			const val = (totalTotals.get(month)?.get(1) ?? 0) - (recurringTotals.get(month)?.get(1) ?? 0);
			variableTotals.set(month, new Map([[1, val]]));
		}
		const [line] = suggestBudget({
			totals: totalTotals,
			categories: [{id: 1, group: 'besoins'}],
			months: months12,
			recurringByCategory: new Map([[1, 12000]]),
			variableTotals,
		});
		expect(line).toMatchObject({categoryId: 1, method: 'mensuel', recurringCents: 12000, suggestedCents: 23000});
	});
});

describe('categoryTrends', () => {
	it('signale hausse, baisse et dépense nouvelle à partir de 30 € et 25 % d’écart', () => {
		const transactions = [
			...['2026-08', '2026-09', '2026-10'].flatMap((m) => [t(`${m}-03`, -10000, 1), t(`${m}-03`, -20000, 2), t(`${m}-04`, -5000, 3)]),
			t('2026-11-03', -16000, 1),
			t('2026-11-03', -12000, 2),
			t('2026-11-04', -5500, 3),
			t('2026-11-05', -8000, 4),
		];
		const trends = categoryTrends({
			totals: categoryMonthTotals(transactions),
			categoryIds: [1, 2, 3, 4],
			month: '2026-11',
			referenceMonths: ['2026-08', '2026-09', '2026-10'],
		});
		// 1 : +60 € (+60 %) ; 2 : −80 € (−40 %) ; 3 : +5 € ignoré ; 4 : 80 € sans précédent
		expect(trends.map((x) => [x.categoryId, x.kind, x.gapCents])).toEqual([
			[2, 'baisse', -8000],
			[4, 'nouveau', 8000],
			[1, 'hausse', 6000],
		]);
	});
});

describe('seasonalOutlook', () => {
	it('prévoit les dépenses de décembre d’après les décembres passés', () => {
		const transactions = [
			...['2024', '2025'].flatMap((year) =>
				['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'].map((m) => t(`${year}-${m}-10`, m === '12' ? -45000 : -5000, 5))
			),
			...['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'].map((m) => t(`${m}-10`, -5000, 5)),
		];
		const history = [...new Set(transactions.map((x) => x.date.slice(0, 7)))];
		const [december, january] = seasonalOutlook({
			totals: categoryMonthTotals(transactions),
			categoryIds: [5],
			upcoming: ['2026-12', '2027-01'],
			historyMonths: history,
			referenceMonths: ['2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'],
		});
		// Habituel : (450 + 11 × 50) / 12 = 83,33 € ; décembre attendu 450 € → +366,67 €
		expect(december?.items.map((i) => [i.categoryId, i.expectedCents, i.usualCents, i.extraCents, i.years])).toEqual([[5, 45000, 8333, 36667, 2]]);
		expect(january?.items).toEqual([]);
		expect(january?.years).toBe(3);
	});
});

describe('detectRecurring', () => {
	it('reconnaît un abonnement mensuel, sa hausse de prix, et une assurance annuelle', () => {
		const charges = detectRecurring(
			[
				{key: 'NETFLIX', label: 'CB NETFLIX', date: '2026-08-12', amountCents: -1349},
				{key: 'NETFLIX', label: 'CB NETFLIX', date: '2026-09-12', amountCents: -1349},
				{key: 'NETFLIX', label: 'CB NETFLIX', date: '2026-10-12', amountCents: -1349},
				{key: 'NETFLIX', label: 'CB NETFLIX', date: '2026-11-12', amountCents: -1499},
				{key: 'MACIF', label: 'PRLV MACIF', date: '2025-03-10', amountCents: -40000},
				{key: 'MACIF', label: 'PRLV MACIF', date: '2026-03-10', amountCents: -42000},
				// Deux repas à un an d'écart, montants trop différents (15,40 € puis 24 €) : coïncidence
				{key: 'BURGER BAR', label: 'CB BURGER BAR', date: '2025-06-14', amountCents: -1540},
				{key: 'BURGER BAR', label: 'CB BURGER BAR', date: '2026-06-20', amountCents: -2400},
				// Achats ponctuels : pas récurrents
				{key: 'FNAC', label: 'CB FNAC', date: '2026-02-01', amountCents: -9000},
				{key: 'FNAC', label: 'CB FNAC', date: '2026-10-20', amountCents: -2500},
			],
			'2026-12-05'
		);
		expect(charges.map((c) => [c.key, c.cadence, c.monthlyCostCents, c.nextDate, c.active])).toEqual([
			['MACIF', 'annuel', 3500, '2027-03-10', true],
			// Écarts de 31, 30 et 31 jours : médiane 31 → 12 novembre + 31 jours
			['NETFLIX', 'mensuel', 1499, '2026-12-13', true],
		]);
		// 13,49 € → 14,99 € : +11,1 %
		expect(charges[1]?.changeRatio).toBeCloseTo(150 / 1349, 6);
		expect(charges[0]?.changeRatio).toBeCloseTo(0.05, 6);

		// Échéances du mois en cours uniquement : Netflix prévue le 13/12, Macif (mars 2027) exclue
		expect(upcomingMonthRecurring(charges, '2026-12-08').map((u) => [u.charge.key, u.date, u.amountCents])).toEqual([
			['NETFLIX', '2026-12-13', -1499],
		]);
		// Passée le 14/12 → plus à venir
		expect(upcomingMonthRecurring(charges, '2026-12-14')).toEqual([]);
	});
});

describe('provisionPlan', () => {
	it('répartit chaque dépense prévue sur les mois restants, mois courant compris', () => {
		const lines = provisionPlan(
			[
				{id: 1, name: 'Voyage', month: '2027-05', amountCents: 200000},
				{id: 2, name: 'Noël', month: '2026-12', amountCents: 40000},
				{id: 3, name: 'Passé', month: '2026-10', amountCents: 10000},
			],
			'2026-12'
		);
		// Voyage : décembre → mai = 6 mois → 333,34 €
		expect(lines.map((l) => [l.id, l.monthsLeft, l.monthlyProvisionCents, l.past])).toEqual([
			[3, 0, 0, true],
			[2, 1, 40000, false],
			[1, 6, 33334, false],
		]);
	});
});
