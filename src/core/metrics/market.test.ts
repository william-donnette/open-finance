import {convertCents, dailyChangeRate, evaluateQuoteCoherence, ratesAt, valueHolding, valuePortfolio} from './market';

describe('convertCents', () => {
	it('convertit via l’euro et arrondit au centime', () => {
		// 100,00 USD à 1,25 USD/€ = 80,00 € ; 80,00 € à 0,8 GBP/€ = 64,00 £
		expect(convertCents(10_000, 'USD', 'EUR', {USD: 1.25})).toBe(8_000);
		expect(convertCents(10_000, 'USD', 'GBP', {USD: 1.25, GBP: 0.8})).toBe(6_400);
		expect(convertCents(1_000, 'EUR', 'USD', {USD: 1.08})).toBe(1_080);
		expect(convertCents(500, 'EUR', 'EUR', {})).toBe(500);
	});

	it('renvoie null si un taux manque', () => {
		expect(convertCents(100, 'JPY', 'EUR', {})).toBeNull();
	});
});

describe('ratesAt', () => {
	it('prend le dernier taux connu à la date, sinon le plus ancien', () => {
		const history = [
			{currency: 'USD', date: '2026-01-01', perEur: 1.1},
			{currency: 'USD', date: '2026-02-01', perEur: 1.2},
			{currency: 'USD', date: '2026-03-01', perEur: 1.3},
			{currency: 'GBP', date: '2026-06-01', perEur: 0.85},
			{currency: 'GBP', date: '2026-07-01', perEur: 0.9},
		];
		expect(ratesAt(history, '2026-02-15')).toEqual({USD: 1.2, GBP: 0.85});
		expect(ratesAt(history, '2026-12-31')).toEqual({USD: 1.3, GBP: 0.9});
	});
});

describe('valueHolding', () => {
	it('valorise au cours converti et calcule la plus-value face au prix de revient', () => {
		// 2 actions à 64,57 € : 129,14 € ; revient 2 × 65,11 = 130,22 € ; moins-value 1,08 €
		expect(
			valueHolding(
				{quantity: 2, documentValueCents: 12_914, unitCost: 65.11, price: 64.57, priceCurrency: 'EUR'},
				{}
			)
		).toEqual({marketValueCents: 12_914, costCents: 13_022, gainCents: -108});
		// 0,5 action à 100 $ à 1,25 $/€ = 40,00 €
		expect(
			valueHolding(
				{quantity: 0.5, documentValueCents: 3_900, unitCost: null, price: 100, priceCurrency: 'USD'},
				{USD: 1.25}
			)
		).toEqual({marketValueCents: 4_000, costCents: null, gainCents: null});
	});

	it('compare le prix de revient à la valeur du document sans cours', () => {
		expect(
			valueHolding(
				{quantity: 10, documentValueCents: 13_010, unitCost: 13.801, price: null, priceCurrency: null},
				{}
			)
		).toEqual({marketValueCents: null, costCents: 13_801, gainCents: -791});
	});
});

describe('valuePortfolio', () => {
	it('additionne les valeurs, signale une valorisation incomplète et fournit une estimation mixte', () => {
		const priced = {quantity: 1, documentValueCents: 1_000, unitCost: null, price: 11, priceCurrency: 'EUR'};
		const unpriced = {quantity: 1, documentValueCents: 500, unitCost: null, price: null, priceCurrency: null};
		expect(valuePortfolio([priced, priced], {})).toEqual({
			marketValueCents: 2_200,
			estimatedMarketValueCents: 2_200,
			documentValueCents: 2_000,
			pricedCount: 2,
			count: 2,
		});
		// 1 position cotée (11 €) + 1 non cotée reprise au relevé (5 €) = 16 € estimés, mais marketValueCents reste null
		expect(valuePortfolio([priced, unpriced], {})).toEqual({
			marketValueCents: null,
			estimatedMarketValueCents: 1_600,
			documentValueCents: 1_500,
			pricedCount: 1,
			count: 2,
		});
		// Aucune position cotée : aucune estimation de marché
		expect(valuePortfolio([unpriced], {}).estimatedMarketValueCents).toBeNull();
	});
});

describe('evaluateQuoteCoherence', () => {
	it('signale un cours divisé ou multiplié par plus de 3 face au relevé', () => {
		// Exemple Stellantis : 10 titres valant 219,80 € au relevé (21,98 €/u) cotés à 31,70 € (3,17 €/u) → rapport 0,144
		const low = evaluateQuoteCoherence({quantity: 10, documentValueCents: 21_980, marketValueCents: 3_170});
		expect(low?.suspect).toBe(true);
		expect(low?.documentUnitPriceCents).toBe(2_198);
		expect(low?.marketUnitPriceCents).toBe(317);

		// Rapport ×4 : suspect aussi
		expect(evaluateQuoteCoherence({quantity: 2, documentValueCents: 10_000, marketValueCents: 40_000})?.suspect).toBe(true);

		// Rapport ×1,5 : cohérent
		expect(evaluateQuoteCoherence({quantity: 2, documentValueCents: 10_000, marketValueCents: 15_000})?.suspect).toBe(false);

		// Sans cours ou quantité nulle : ignoré
		expect(evaluateQuoteCoherence({quantity: 2, documentValueCents: 10_000, marketValueCents: null})).toBeNull();
		expect(evaluateQuoteCoherence({quantity: 0, documentValueCents: 10_000, marketValueCents: 10_000})).toBeNull();
	});
});

describe('dailyChangeRate', () => {
	it('calcule la variation entre les deux dernières dates connues', () => {
		// 100 → 105 = +5 % (insensible à l'ordre d'entrée)
		expect(
			dailyChangeRate([
				{date: '2026-12-04', price: 105},
				{date: '2026-12-02', price: 98},
				{date: '2026-12-03', price: 100},
			])
		).toBeCloseTo(0.05, 9);
		expect(dailyChangeRate([{date: '2026-12-04', price: 105}])).toBeNull();
	});
});
