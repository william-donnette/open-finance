import {computeForecastHistory} from './forecast';
import {classTotalsByMonth, computeNetWorth, netWorthEvolution, type NetWorthAccount} from './net-worth';
import {computeIdleCash, emergencyFundLevel, emergencyFundMonths} from './savings';

const accounts: Array<NetWorthAccount> = [
	{id: 1, assetClass: 'comptes_courants', envelope: 'courant', institution: 'LCL', active: true},
	{id: 2, assetClass: 'livrets', envelope: 'livret', institution: 'LCL', active: true},
	{id: 3, assetClass: 'etfs', envelope: 'pea', institution: 'Fortuneo', active: true},
	{id: 4, assetClass: 'bien', envelope: 'bien', institution: 'Voiture', active: true},
	{id: 5, assetClass: 'etfs', envelope: 'cto', institution: 'eToro', active: false},
];

const balances = [
	{accountId: 1, date: '2026-09-01', valueCents: 100_000},
	{accountId: 1, date: '2026-10-01', valueCents: 150_000},
	{accountId: 1, date: '2026-12-01', valueCents: 999_999},
	{accountId: 2, date: '2026-10-01', valueCents: 50_000},
	{accountId: 3, date: '2026-10-01', valueCents: 200_000},
	{accountId: 4, date: '2026-06-01', valueCents: 650_000},
	{accountId: 5, date: '2026-10-01', valueCents: 10_000},
];

describe('computeNetWorth', () => {
	const worth = computeNetWorth({
		accounts,
		balances,
		debts: [
			{loanId: 1, date: '2026-10-01', outstandingCents: 103_402},
			{loanId: 1, date: '2027-01-01', outstandingCents: 50_000},
		],
		at: '2026-10-31',
	});

	it('somme les derniers soldes des comptes actifs, sans soldes futurs', () => {
		expect(worth.grossCents).toBe(150_000 + 50_000 + 200_000 + 650_000);
		expect(worth.byInstitution.LCL).toBe(200_000);
	});

	it('déduit le dernier capital restant dû, hors projection future', () => {
		expect(worth.debtsCents).toBe(103_402);
		expect(worth.netCents).toBe(worth.grossCents - 103_402);
	});

	it('distingue patrimoine disponible et investi', () => {
		expect(worth.availableCents).toBe(200_000);
		expect(worth.investedCents).toBe(worth.grossCents - 650_000);
	});

	it('trace une évolution mensuelle', () => {
		const evolution = netWorthEvolution({accounts, balances, debts: [], months: ['2026-09', '2026-10']});
		expect(evolution[0]?.grossCents).toBe(100_000 + 650_000);
		expect(evolution[1]?.grossCents).toBe(1_050_000);
	});

	it('somme par classe le dernier solde du mois de chaque compte', () => {
		const totals = classTotalsByMonth({
			accounts,
			balances: [...balances, {accountId: 3, date: '2026-10-15', valueCents: 210_000}],
		});
		expect(totals.get('etfs')?.get('2026-10')).toBe(210_000 + 10_000);
	});
});

describe('épargne de précaution et argent qui dort', () => {
	it('exprime la précaution en mois de dépenses', () => {
		expect(emergencyFundMonths({availableCashCents: 600_000, averageMonthlyExpensesCents: 200_000})).toBe(3);
		expect(emergencyFundLevel(2)).toBe('insuffisante');
		expect(emergencyFundLevel(4)).toBe('correcte');
		expect(emergencyFundLevel(7)).toBe('confortable');
	});

	it('chiffre ce que rapporterait le surplus du compte courant', () => {
		// 3 800 € sur le compte courant, 2 000 € de dépenses : 1 800 € à 3 % = 54 €/an
		expect(computeIdleCash({currentAccountsCents: 380_000, averageMonthlyExpensesCents: 200_000, savingsRate: 0.03})).toEqual({
			excessCents: 180_000,
			annualGainCents: 5_400,
		});
	});
});

describe('computeForecastHistory', () => {
	it('reproduit la prévision de mars 2023 de la feuille Bilan (755,395 €, qualité 0,2962)', () => {
		const history = computeForecastHistory([
			{month: '2023-01', totalCents: 82_599, gainCents: 32},
			{month: '2023-02', totalCents: 77_882, gainCents: 0},
			{month: '2023-03', totalCents: 58_277, gainCents: 0},
		]);
		expect((history[2]?.forecastCents ?? 0) / 100).toBeCloseTo(755.395, 3);
		expect(history[2]?.predictionError).toBeCloseTo(0.2962146301, 6);
		expect(history[1]?.variationCents).toBe(-4_717);
	});
});
