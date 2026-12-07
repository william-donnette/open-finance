import {depreciatedValue, depreciationPoints, summarizeAsset} from './depreciation';

describe('décote des véhicules', () => {
	it('applique le taux annuel au prorata du temps écoulé', () => {
		// 365 jours = 1 an : 3 700 € × 0,85 = 3 145 €
		expect(depreciatedValue({valueCents: 370_000, from: '2025-11-07', at: '2026-11-07', annualRate: 0.15})).toBe(314_500);
		expect(depreciatedValue({valueCents: 370_000, from: '2025-11-07', at: '2025-11-07', annualRate: 0.15})).toBe(370_000);
	});

	it('donne un point le 1er de chaque mois puis aujourd’hui', () => {
		const points = depreciationPoints({last: {date: '2025-11-07', valueCents: 370_000}, today: '2026-01-15', annualRate: 0.15});
		expect(points.map((p) => p.date)).toEqual(['2025-12-01', '2026-01-01', '2026-01-15']);
		expect(points[0]?.valueCents).toBeLessThan(370_000);
		expect(points[2]?.valueCents).toBeLessThan(points[1]?.valueCents ?? 0);
	});
});

describe('summarizeAsset', () => {
	it('calcule coût d’acquisition, cession et plus ou moins-value d’un bien', () => {
		expect(
			summarizeAsset({
				currentValueCents: 0,
				active: false,
				linkedTransactions: [{amountCents: -470_000}, {amountCents: -33_500}, {amountCents: 283_000}],
			})
		).toEqual({
			acquisitionCents: 503_500,
			proceedsCents: 283_000,
			gainCents: -220_500,
			sold: true,
		});

		expect(
			summarizeAsset({
				currentValueCents: 653_000,
				active: true,
				linkedTransactions: [{amountCents: -370_000}, {amountCents: -283_000}],
			})
		).toEqual({
			acquisitionCents: 653_000,
			proceedsCents: 0,
			gainCents: 0,
			sold: false,
		});
	});
});
