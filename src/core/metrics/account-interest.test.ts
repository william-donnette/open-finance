import {accountIncomeCents, bestAccountByClass, calendarYearIncome, classMonthlyGains} from './account-interest';

describe('classMonthlyGains', () => {
	it('garde la valeur Excel de la classe quand elle existe, sans y ajouter les saisies par compte', () => {
		const result = classMonthlyGains([
			{assetClass: 'etfs', accountId: null, month: '2026-09', gainCents: 875},
			{assetClass: 'etfs', accountId: 12, month: '2026-09', gainCents: 500},
			{assetClass: 'etfs', accountId: 13, month: '2026-09', gainCents: 375},
		]);
		expect(result).toEqual([{assetClass: 'etfs', month: '2026-09', gainCents: 875}]);
	});

	it('additionne les saisies par compte pour un mois sans valeur Excel', () => {
		const result = classMonthlyGains([
			{assetClass: 'etfs', accountId: null, month: '2026-10', gainCents: 1260},
			{assetClass: 'etfs', accountId: 12, month: '2026-11', gainCents: 500},
			{assetClass: 'etfs', accountId: 13, month: '2026-11', gainCents: -120},
			{assetClass: 'livrets', accountId: 4, month: '2026-11', gainCents: 300},
		]);
		expect(result).toEqual([
			{assetClass: 'etfs', month: '2026-10', gainCents: 1260},
			{assetClass: 'etfs', month: '2026-11', gainCents: 380},
			{assetClass: 'livrets', month: '2026-11', gainCents: 300},
		]);
	});
});

describe('accountIncomeCents', () => {
	it('somme les saisies de la période et ne garde les flux de rendement que pour les mois non saisis', () => {
		const income = accountIncomeCents({
			gains: [
				{month: '2026-08', gainCents: 1017},
				{month: '2026-09', gainCents: 864},
				{month: '2025-01', gainCents: 9999},
			],
			yieldFlows: [
				{date: '2026-09-01', amountCents: 800},
				{date: '2026-10-01', amountCents: 1550},
			],
			fromMonth: '2026-01',
			toMonth: '2026-12',
		});
		// 10,17 + 8,64 saisis + 15,50 d'octobre (flux, mois non saisi) ; le flux de septembre est remplacé par la saisie
		expect(income).toBe(3431);
	});
});

describe('bestAccountByClass', () => {
	it("retient par classe le meilleur rendement net de l'imposition et ignore les rendements inconnus", () => {
		const best = bestAccountByClass(
			[
				{id: 4, name: 'LEP', assetClass: 'livrets', annualYield: 0.035},
				{id: 6, name: 'Fortuneo livret', assetClass: 'livrets', annualYield: 0.04},
				{id: 12, name: 'eToro ETF', assetClass: 'etfs', annualYield: 0.08},
				{id: 13, name: 'TR ETF', assetClass: 'etfs', annualYield: null},
			],
			new Map([
				['livrets', 0.3],
				['etfs', 0.3],
			])
		);
		// Fortuneo : 4 % × 0,7 = 2,8 % net, mieux que le LEP : 3,5 % × 0,7 = 2,45 %
		expect(best.get('livrets')).toEqual({accountId: 6, name: 'Fortuneo livret', annualYield: 0.04, netAnnualYield: 0.04 * 0.7});
		expect(best.get('etfs')?.accountId).toBe(12);
		expect(best.has('actions')).toBe(false);
	});

	it("n'applique pas d'impôt à une perte", () => {
		const best = bestAccountByClass([{id: 16, name: 'October', assetClass: 'crowdlending', annualYield: -0.02}], new Map([['crowdlending', 0.3]]));
		expect(best.get('crowdlending')?.netAnnualYield).toBe(-0.02);
	});
});

describe('calendarYearIncome', () => {
	it("rapporte les intérêts crédités au 31 décembre au solde moyen de l'année", () => {
		// Soldes 1 000 € (ouverture), 2 000 €, 3 000 € → moyenne 2 000 € ; 40 € d'intérêts 2025 → 2 %
		const result = calendarYearIncome({
			year: 2025,
			gains: [],
			yieldFlows: [
				{date: '2024-12-31', amountCents: 1_000},
				{date: '2025-12-31', amountCents: 4_000},
			],
			balances: [
				{date: '2024-06-30', valueCents: 50_000},
				{date: '2024-12-31', valueCents: 100_000},
				{date: '2025-06-30', valueCents: 200_000},
				{date: '2025-12-31', valueCents: 300_000},
			],
		});
		expect(result).toEqual({year: 2025, incomeCents: 4_000, averageBalanceCents: 200_000, annualYield: 0.02});
	});

	it('privilégie la saisie mensuelle et rend un rendement nul sans solde', () => {
		const result = calendarYearIncome({year: 2025, gains: [{month: '2025-12', gainCents: 3_500}], yieldFlows: [{date: '2025-12-31', amountCents: 4_000}], balances: []});
		expect(result).toEqual({year: 2025, incomeCents: 3_500, averageBalanceCents: null, annualYield: null});
	});
});
