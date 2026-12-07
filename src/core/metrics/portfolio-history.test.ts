import {
	inferredSnapshotTrades,
	buildPortfolioHistory,
	isFreshValue,
	lastDayOfMonth,
	periodGainCents,
	portfolioTotals,
	positionAt,
	priceOn,
	sampleWeeklyDates,
} from './portfolio-history';

const noFx = [] as const;

describe('priceOn', () => {
	it('prend le dernier cours connu à la date', () => {
		const points = [
			{date: '2026-01-02', price: 10, currency: 'EUR'},
			{date: '2026-01-05', price: 12, currency: 'EUR'},
			{date: '2026-01-09', price: 11, currency: 'EUR'},
		];
		expect(priceOn(points, '2026-01-07')?.price).toBe(12);
		expect(priceOn(points, '2026-01-09')?.price).toBe(11);
		expect(priceOn(points, '2026-01-01')).toBeNull();
	});
});

describe('positionAt', () => {
	it('renvoie null avant toute information', () => {
		expect(positionAt({snapshots: [], trades: [{date: '2026-02-01', quantity: 1, cashCents: -1000}], prices: [], fx: noFx}, '2026-01-31')).toBeNull();
	});

	it('reconstitue le prix de revient moyen pondéré et la plus-value réalisée', () => {
		// Achat 10 × 10 € = 100 €, achat 10 × 20 € = 200 € : 20 titres pour 300 € (15 € l'unité)
		// Vente de 5 titres pour 125 € : coût retiré 5 × 15 = 75 €, plus-value réalisée 50 €, reste 15 titres pour 225 €
		// Cours de 30 € : valeur 450 €, plus-value latente 450 − 225 = 225 €
		const position = positionAt(
			{
				snapshots: [],
				trades: [
					{date: '2026-01-10', quantity: 10, cashCents: -10_000},
					{date: '2026-02-10', quantity: 10, cashCents: -20_000},
					{id: 42, date: '2026-03-10', quantity: 5, cashCents: 12_500},
				],
				prices: [{date: '2026-03-31', price: 30, currency: 'EUR'}],
				fx: noFx,
			},
			'2026-04-02'
		);
		expect(position).toMatchObject({
			quantity: 15,
			costCents: 22_500,
			costSource: 'ordres',
			valueCents: 45_000,
			valueSource: 'cours',
			valueDate: '2026-03-31',
			gainCents: 22_500,
			realizedGainCents: 5_000,
			estimated: false,
			saleGains: [{id: 42, gainCents: 5_000}],
		});
	});

	it('prend la quantité et la valeur du relevé du jour, le coût restant celui des ordres', () => {
		// Ordres : 2 titres pour 50 € ; relevé du jour : 2 titres valant 64,20 € → plus-value 14,20 €
		const position = positionAt(
			{
				snapshots: [{date: '2026-05-01', quantity: 2, valueCents: 6_420, unitCost: null}],
				trades: [{date: '2026-04-15', quantity: null, cashCents: -5_000}],
				prices: [],
				fx: noFx,
			},
			'2026-05-01'
		);
		expect(position).toMatchObject({quantity: 2, costCents: 5_000, valueCents: 6_420, valueSource: 'document', gainCents: 1_420, estimated: false});
	});

	it('estime la quantité d’un ordre sans quantité au cours du jour, converti en euros', () => {
		// Cours 50 USD, 1 € = 1,25 USD → 40 € le titre ; ordre de 100 € → 2,5 titres
		// Le 10/06 : cours 60 USD → 48 € ; valeur 2,5 × 48 = 120 €, plus-value 20 €
		const position = positionAt(
			{
				snapshots: [],
				trades: [{date: '2026-06-03', quantity: null, cashCents: -10_000}],
				prices: [
					{date: '2026-06-02', price: 50, currency: 'USD'},
					{date: '2026-06-10', price: 60, currency: 'USD'},
				],
				fx: [{currency: 'USD', date: '2026-06-01', perEur: 1.25}],
			},
			'2026-06-10'
		);
		expect(position?.quantity).toBeCloseTo(2.5, 9);
		expect(position).toMatchObject({costCents: 10_000, valueCents: 12_000, gainCents: 2_000, estimated: true});
	});

	it('utilise le prix de revient imprimé tant qu’aucun ordre ne l’a rendu caduc', () => {
		// Relevé : 4 titres, PRU 25,50 € → coût 102 € ; sans cours, valeur du relevé 120 € (document_ancien)
		const position = positionAt(
			{snapshots: [{date: '2026-03-31', quantity: 4, valueCents: 12_000, unitCost: 25.5}], trades: [], prices: [], fx: noFx},
			'2026-04-20'
		);
		expect(position).toMatchObject({costCents: 10_200, costSource: 'document', valueCents: 12_000, valueSource: 'document_ancien', valueDate: '2026-03-31', gainCents: 1_800});
	});

	it('ne donne pas de coût si des titres étaient détenus avant tout ordre connu', () => {
		const position = positionAt(
			{
				snapshots: [{date: '2026-01-01', quantity: 3, valueCents: 3_000, unitCost: null}],
				trades: [{date: '2026-01-15', quantity: 1, cashCents: -1_000}],
				prices: [{date: '2026-01-20', price: 11, currency: 'EUR'}],
				fx: noFx,
			},
			'2026-01-20'
		);
		expect(position).toMatchObject({quantity: 4, costCents: null, valueCents: 4_400, gainCents: null});
	});

	it('ramène le dernier relevé à la quantité détenue quand le cours manque', () => {
		// Relevé : 2 titres = 100 € (50 € l'unité) ; achat d'un titre ensuite : 3 × 50 = 150 €
		const position = positionAt(
			{
				snapshots: [{date: '2026-01-01', quantity: 2, valueCents: 10_000, unitCost: 40}],
				trades: [{date: '2026-01-10', quantity: 1, cashCents: -5_500}],
				prices: [],
				fx: noFx,
			},
			'2026-01-20'
		);
		expect(position).toMatchObject({quantity: 3, valueCents: 15_000, valueSource: 'document_ancien'});
	});

	it('vaut zéro une fois la position soldée, la plus-value étant réalisée', () => {
		// Achat 2 titres 40 €, vente des 2 pour 52 € → réalisé 12 €
		const position = positionAt(
			{
				snapshots: [],
				trades: [
					{date: '2026-01-10', quantity: 2, cashCents: -4_000},
					{date: '2026-02-10', quantity: 2, cashCents: 5_200},
				],
				prices: [],
				fx: noFx,
			},
			'2026-03-01'
		);
		expect(position).toMatchObject({quantity: 0, costCents: 0, valueCents: 0, gainCents: 0, realizedGainCents: 1_200});
	});
});

describe('periodGainCents', () => {
	it('retire les apports de la période de la variation de valeur', () => {
		// 1 000 € → 1 150 € avec 120 € d'achats et 20 € de ventes : gain = 150 − 120 + 20 = 50 €
		expect(
			periodGainCents({
				startValueCents: 100_000,
				endValueCents: 115_000,
				start: '2026-01-31',
				end: '2026-02-28',
				trades: [
					{date: '2026-01-31', quantity: 1, cashCents: -99_999},
					{date: '2026-02-05', quantity: 1, cashCents: -12_000},
					{date: '2026-02-20', quantity: 1, cashCents: 2_000},
					{date: '2026-03-01', quantity: 1, cashCents: -99_999},
				],
			})
		).toBe(5_000);
	});
});

describe('isFreshValue / lastDayOfMonth', () => {
	it('accepte une valeur de moins de 5 jours', () => {
		expect(isFreshValue({valueDate: '2026-02-27'}, '2026-02-28')).toBe(true);
		expect(isFreshValue({valueDate: '2026-02-01'}, '2026-02-28')).toBe(false);
		expect(isFreshValue({valueDate: null}, '2026-02-28')).toBe(false);
	});

	it('donne le dernier jour du mois, années bissextiles comprises', () => {
		expect(lastDayOfMonth('2028-02')).toBe('2028-02-29');
		expect(lastDayOfMonth('2026-02')).toBe('2026-02-28');
		expect(lastDayOfMonth('2026-12')).toBe('2026-12-31');
	});
});

describe('portfolioTotals', () => {
	it('rapporte la plus-value aux seules positions au coût connu', () => {
		// A : valeur 150, coût 100 → +50 ; B : valeur 80, coût inconnu ; C : soldée, réalisé 12
		// Valeur 230, coût 100, plus-value 50 soit 50 %, réalisé 12
		expect(
			portfolioTotals([
				{quantity: 1, valueCents: 15_000, costCents: 10_000, gainCents: 5_000, realizedGainCents: 0},
				{quantity: 2, valueCents: 8_000, costCents: null, gainCents: null, realizedGainCents: 0},
				{quantity: 0, valueCents: 0, costCents: 0, gainCents: 0, realizedGainCents: 1_200},
			])
		).toEqual({valueCents: 23_000, costCents: 10_000, gainCents: 5_000, gainRate: 0.5, realizedGainCents: 1_200, withGainCount: 1, heldCount: 2});
	});
});

describe('sampleWeeklyDates / buildPortfolioHistory', () => {
	it('échantillonne une date par semaine et inclut toujours la date finale', () => {
		expect(sampleWeeklyDates('2026-01-01', '2026-01-18')).toEqual([
			'2026-01-01',
			'2026-01-08',
			'2026-01-15',
			'2026-01-18',
		]);
		expect(sampleWeeklyDates('2026-01-01', '2026-01-08')).toEqual(['2026-01-01', '2026-01-08']);
		expect(sampleWeeklyDates('2026-02-01', '2026-01-01')).toEqual([]);
	});

	it('construit la série valeur / investi / plus-value et les soldes valorisés par compte', () => {
		// Compte 1 : achat 2 titres à 50 € le 2026-01-01 (coût 100 €) ; cours 55 € le 08/01 (110 €), 60 € le 15/01 (120 €)
		const result = buildPortfolioHistory({
			positions: [
				{
					accountId: 1,
					snapshots: [],
					trades: [{date: '2026-01-01', quantity: 2, cashCents: -10_000}],
					prices: [
						{date: '2026-01-01', price: 50, currency: 'EUR'},
						{date: '2026-01-08', price: 55, currency: 'EUR'},
						{date: '2026-01-15', price: 60, currency: 'EUR'},
					],
				},
			],
			fx: noFx,
			dates: ['2026-01-01', '2026-01-08', '2026-01-15'],
		});
		expect(result.series).toEqual([
			{date: '2026-01-01', valueCents: 10_000, costCents: 10_000, gainCents: 0, realizedGainCents: 0},
			{date: '2026-01-08', valueCents: 11_000, costCents: 10_000, gainCents: 1_000, realizedGainCents: 0},
			{date: '2026-01-15', valueCents: 12_000, costCents: 10_000, gainCents: 2_000, realizedGainCents: 0},
		]);
		expect(result.accountBalances).toEqual([
			{accountId: 1, date: '2026-01-01', valueCents: 10_000},
			{accountId: 1, date: '2026-01-08', valueCents: 11_000},
			{accountId: 1, date: '2026-01-15', valueCents: 12_000},
		]);
	});

	it('valorise un compte dès qu’une position a un cours frais et ignore un compte 100 % non coté', () => {
		// Compte 1 : 1 titre coté (100 € → 120 €) + 1 titre sans cours repris du relevé (50 €) → 170 € au 15/01
		// Compte 2 : 1 titre non coté uniquement (80 € au 01/01) → émis au jour du relevé, pas au 15/01
		const result = buildPortfolioHistory({
			positions: [
				{
					accountId: 1,
					snapshots: [{date: '2026-01-01', quantity: 2, valueCents: 10_000, unitCost: null}],
					trades: [],
					prices: [{date: '2026-01-15', price: 60, currency: 'EUR'}],
				},
				{
					accountId: 1,
					snapshots: [{date: '2026-01-01', quantity: 1, valueCents: 5_000, unitCost: null}],
					trades: [],
					prices: [],
				},
				{
					accountId: 2,
					snapshots: [{date: '2026-01-01', quantity: 1, valueCents: 8_000, unitCost: null}],
					trades: [],
					prices: [],
				},
			],
			fx: noFx,
			dates: ['2026-01-01', '2026-01-15'],
		});
		expect(result.accountBalances).toEqual([
			{accountId: 1, date: '2026-01-01', valueCents: 15_000},
			{accountId: 2, date: '2026-01-01', valueCents: 8_000},
			{accountId: 1, date: '2026-01-15', valueCents: 17_000},
		]);
	});
});

describe('inferredSnapshotTrades', () => {
	it('déduit achats et ventes des écarts de quantité entre relevés, hors situation de départ', () => {
		const dates = ['2026-03-31', '2026-06-30', '2026-09-30', '2026-12-31'];
		// 1 titre au départ (pas un apport), +1 à 52 € le 30/09, soldé le 31/12 au dernier prix connu (2 × 104 € ÷ 2 = 52 €)
		const snapshots = [
			{date: '2026-03-31', quantity: 1, valueCents: 5_000, unitCost: null},
			{date: '2026-06-30', quantity: 1, valueCents: 5_100, unitCost: null},
			{date: '2026-09-30', quantity: 2, valueCents: 10_400, unitCost: null},
		];
		expect(inferredSnapshotTrades(dates, snapshots)).toEqual([
			{date: '2026-09-30', quantity: 1, cashCents: -5_200},
			{date: '2026-12-31', quantity: 2, cashCents: 10_400},
		]);
		// Titre apparu après le premier relevé du compte : achat
		expect(inferredSnapshotTrades(dates, [{date: '2026-06-30', quantity: 3, valueCents: 900, unitCost: null}])).toEqual([
			{date: '2026-06-30', quantity: 3, cashCents: -900},
			{date: '2026-09-30', quantity: 3, cashCents: 900},
		]);
	});
});
