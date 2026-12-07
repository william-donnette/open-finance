import {DateTime} from 'luxon';
import type {FinanceData} from '@server/services/finance-data';
import {
	checkStaleManualValuations,
	checkSuspectQuotes,
	checkUntrackedExternalSources,
	missingDocumentMonthsForAccount,
	usualInterval,
} from './data-checks';

const doc = (periodStart: string, periodEnd = periodStart) => ({
	periodStart,
	periodEnd,
	status: 'integre',
});
const today = DateTime.fromISO('2026-12-05');

describe('mois sans document', () => {
	it('relevés mensuels : trous et dernier mois écoulé', () => {
		const docs = [doc('2026-08-01', '2026-08-31'), doc('2026-10-01', '2026-10-31')];
		expect(missingDocumentMonthsForAccount(docs, today)).toEqual(['2026-09', '2026-11']);
	});

	it('relevés semestriels : un relevé n’est attendu qu’une fois sa période écoulée', () => {
		const docs = [doc('2025-02-01', '2025-07-31'), doc('2025-08-01', '2026-01-30')];
		// Décembre 2026 : le relevé février-juillet manque, celui d'août-janvier n'est pas encore dû
		expect(missingDocumentMonthsForAccount(docs, today)).toEqual(['2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07']);
	});

	it("un relevé qui déborde d'un jour sur le mois précédent ne le couvre pas", () => {
		// Relevé de décembre, puis relevé du 31/01 au 27/02 : celui de janvier manque
		const docs = [doc('2025-11-29', '2025-12-31'), doc('2026-01-31', '2026-02-27'), doc('2026-02-28', '2026-03-31')];
		expect(missingDocumentMonthsForAccount(docs, DateTime.fromISO('2026-04-10'))).toEqual(['2026-01']);
	});

	it('relevés trimestriels : seuls les trimestres attendus manquent', () => {
		const docs = [doc('2025-12-31'), doc('2026-03-31'), doc('2026-09-30')];
		expect(usualInterval(['2025-12', '2026-03', '2026-09'])).toBe(3);
		expect(missingDocumentMonthsForAccount(docs, today)).toEqual(['2026-06']);
		expect(
			missingDocumentMonthsForAccount(
				[...docs, doc('2026-06-30')],
				DateTime.fromISO('2027-01-10')
			)
		).toEqual(['2026-12']);
	});
});

describe('checkSuspectQuotes', () => {
	it('signale un titre dont le cours diverge fortement du dernier relevé et ignore les cours cohérents', () => {
		const findings = checkSuspectQuotes([
			{
				instrumentId: 7,
				instrumentName: 'Stellantis NV',
				quoteSymbol: 'STLA.BAD',
				accountId: 2,
				accountName: 'PEA Fortuneo',
				quantity: 10,
				documentDate: '2026-11-30',
				documentValueCents: 21_980,
				marketValueCents: 3_170,
			},
			{
				instrumentId: 8,
				instrumentName: 'MSCI World ETF',
				quoteSymbol: 'CW8.PA',
				accountId: 2,
				accountName: 'PEA Fortuneo',
				quantity: 5,
				documentDate: '2026-11-30',
				documentValueCents: 250_000,
				marketValueCents: 262_000,
			},
		]);
		expect(findings).toHaveLength(1);
		expect(findings[0]).toMatchObject({
			key: 'suspect_quote:7',
			check: 'suspect_quote',
			severity: 'warning',
			accountId: 2,
			month: '2026-11',
		});
		expect(findings[0]?.message).toContain('Stellantis NV (STLA.BAD)');
	});
});

describe('checkStaleManualValuations', () => {
	it('rappelle de mettre à jour un véhicule au bout de 6 mois et un autre bien au bout de 12 mois', () => {
		const data = {
			accounts: [
				{id: 1, key: 'v1', name: 'Voiture principale', assetClass: 'vehicules', envelope: 'bien', institution: 'Voiture', institutionId: 1, active: true, manual: true, currency: 'EUR', annualRate: null},
				{id: 2, key: 'v2', name: 'Moto', assetClass: 'vehicules', envelope: 'bien', institution: 'Moto', institutionId: 2, active: true, manual: true, currency: 'EUR', annualRate: null},
				{id: 3, key: 'b1', name: 'Appartement', assetClass: 'immobilier_residence', envelope: 'bien', institution: 'Immo', institutionId: 3, active: true, manual: true, currency: 'EUR', annualRate: null},
			],
			balances: [
				{accountId: 1, date: '2026-05-01', valueCents: 370_000, source: 'saisie', documentId: null},
				{accountId: 2, date: '2026-09-01', valueCents: 250_000, source: 'saisie', documentId: null},
				{accountId: 3, date: '2026-02-01', valueCents: 20_000_000, source: 'saisie', documentId: null},
			],
		} as unknown as FinanceData;

		const findings = checkStaleManualValuations(data, DateTime.fromISO('2026-12-06'));
		expect(findings.map((f) => f.accountId)).toEqual([1]);
		expect(findings[0]?.message).toContain('plus de 6 mois');
	});
});

describe('checkUntrackedExternalSources', () => {
	it('signale les plateformes externes et OST hors portefeuille sans compte rattaché', () => {
		const data = {
			accounts: [
				{id: 1, key: 'cc', name: 'LCL Compte de dépôt', assetClass: 'comptes_courants', envelope: 'courant', institution: 'LCL', institutionId: 1, active: true, manual: false, currency: 'EUR', annualRate: null},
			],
			transactions: [
				{id: 1, accountId: 1, date: '2026-02-10', amountCents: -13_000, label: 'Avoir eToro EU LTD', categoryId: 1, goalId: null, type: 'depense'},
				{id: 2, accountId: 1, date: '2024-05-30', amountCents: -10_000, label: 'CB MGP*La Premiere 29/05/24', categoryId: 1, goalId: null, type: 'depense'},
				{id: 3, accountId: 1, date: '2024-12-17', amountCents: 1_645, label: 'PAI.AMOCPN 7 VIVENDI', categoryId: 1, goalId: null, type: 'dividende'},
			],
		} as unknown as FinanceData;

		const findings = checkUntrackedExternalSources(data);
		expect(findings.map((f) => f.key)).toEqual([
			'missing_source:platform:etoro',
			'missing_source:platform:la_premiere_brique',
			'missing_source:securities:1',
		]);
		expect(findings[0]?.message).toContain('eToro');
		expect(findings[2]?.message).toContain('VIVENDI');
	});

	it("ne signale plus une plateforme dès qu'un compte correspondant est suivi", () => {
		const data = {
			accounts: [
				{id: 1, key: 'cc', name: 'Compte courant', assetClass: 'comptes_courants', envelope: 'courant', institution: 'LCL', institutionId: 1, active: true, manual: false, currency: 'EUR', annualRate: null},
				{id: 2, key: 'etoro', name: 'eToro Portefeuille', assetClass: 'actions', envelope: 'cto', institution: 'eToro', institutionId: 2, active: true, manual: false, currency: 'EUR', annualRate: null},
			],
			transactions: [
				{id: 1, accountId: 1, date: '2026-02-10', amountCents: -13_000, label: 'Avoir eToro EU LTD', categoryId: 1, goalId: null, type: 'depense'},
			],
		} as unknown as FinanceData;

		expect(checkUntrackedExternalSources(data)).toEqual([]);
	});
});
