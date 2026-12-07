import type {BalanceExtraction, StatementExtraction} from '@core/documents/extraction';
import {openDatabase, type Db} from '@server/db/client';
import {accounts, balanceSnapshots, categoryRules, documents, holdings, instruments, transactions} from '@server/db/schema';
import {ensureCategory, ensureReferenceData} from '@server/importers/writer';
import {integrateDocument} from './integrate';
import {deleteDocument} from './store';

const statement = (
	periodStart: string,
	periodEnd: string,
	opening: number,
	closing: number,
	lines: Array<[string, number, string]>
): StatementExtraction => ({
	kind: 'releve',
	documentType: 'releve_compte',
	institution: 'Banque Exemple',
	account: {
		iban: 'FR7600000000000000000000001',
		number: '123456A',
		label: 'Compte de dépôt',
		holder: 'M JEAN EXEMPLE',
	},
	currency: 'EUR',
	periodStart,
	periodEnd,
	openingBalanceCents: opening,
	closingBalanceCents: closing,
	printedDebitCents: null,
	printedCreditCents: null,
	transactions: lines.map(([date, amountCents, label], index) => ({
		date,
		valueDate: date,
		label,
		details: null,
		amountCents,
		page: 1,
		line: index + 1,
	})),
});

const addDocument = (db: Db, sha256: string, extraction: StatementExtraction | BalanceExtraction): number =>
	db
		.insert(documents)
		.values({
			sha256,
			fileName: `${sha256}.pdf`,
			mimeType: 'application/pdf',
			sizeBytes: 1,
			storedPath: `releve_compte/2027/${sha256}.pdf`,
			type: 'releve_compte',
			status: 'a_integrer',
			extraction: {extraction, control: null, rejected: 0},
		})
		.returning({id: documents.id})
		.get().id;

describe('integrateDocument', () => {
	it('crée le compte, catégorise, écarte les doublons entre relevés et date les soldes, puis tout disparaît avec le document', () => {
		const {db} = openDatabase(':memory:');
		ensureReferenceData(db);
		const january = addDocument(
			db,
			'a1',
			statement('2027-01-01', '2027-01-31', 10000, 157550, [
				['2027-01-15', 150000, 'VIREMENT EMPLOYEUR SALAIRE'],
				['2027-01-20', -450, 'CB BOULANGERIE DU COIN'],
				['2027-01-31', -2000, 'VIR INST Jean Exemple'],
			])
		);
		const first = integrateDocument(db, january);
		expect(first).toMatchObject({created: 3, duplicates: 0, balances: 2, uncategorized: 1});
		const rows = db.select().from(transactions).all();
		expect(rows.map((row) => row.type)).toEqual(['revenu', 'depense', 'virement_interne']);
		expect(
			db
				.select({date: balanceSnapshots.date, value: balanceSnapshots.valueCents})
				.from(balanceSnapshots)
				.all()
		).toEqual([
			{date: '2027-01-01', value: 10000},
			{date: '2027-02-01', value: 157550},
		]);

		// Le relevé de février reprend l'opération du 31/01 : reconnue comme doublon, même compte reconnu par l'IBAN
		const february = addDocument(
			db,
			'b2',
			statement('2027-02-01', '2027-02-28', 157550, 152550, [
				['2027-01-31', -2000, 'VIR INST Jean Exemple'],
				['2027-02-10', -3000, 'CB BOULANGERIE DU COIN'],
			])
		);
		const bakery = ensureCategory(db, {name: 'Alimentation', group: 'besoins'});
		const second = integrateDocument(db, february, {categoryByLine: {2: bakery}, learn: true});
		expect(second).toMatchObject({
			accountId: first.accountId,
			created: 1,
			duplicates: 1,
			uncategorized: 0,
		});
		expect(db.select({pattern: categoryRules.pattern}).from(categoryRules).all()).toEqual([
			{pattern: 'CB BOULANGERIE DU COIN'},
		]);

		deleteDocument(db, february);
		expect(db.select().from(transactions).all()).toHaveLength(3);
		expect(db.select().from(balanceSnapshots).all()).toHaveLength(2);
	});
});

describe('integrateDocument — état de patrimoine en poches', () => {
	it('crée un compte par poche avec ses positions, réutilise les comptes au document suivant et retire tout avec le document', () => {
		const {db} = openDatabase(':memory:');
		ensureReferenceData(db);
		const netWorth = (date: string, cryptoQuantity: number, cryptoCents: number): BalanceExtraction => ({
			kind: 'solde',
			documentType: 'releve_titres',
			institution: 'Courtier Exemple',
			account: {iban: null, number: '0700000001', label: 'Patrimoine', holder: null},
			currency: 'EUR',
			date,
			balanceCents: 1_966 + cryptoCents + 22_300,
			pockets: [
				{label: 'Compte-Titres', assetClass: 'actions', envelope: 'cto', valueCents: 1_966, positions: [{name: 'Apple Inc.', isin: 'US0378331005', symbol: null, kind: 'action', quantity: 0.06083, unitPrice: 323.15, valueCents: 1_966, unitCost: null}]},
				{label: 'Wallet Crypto', assetClass: 'cryptomonnaies', envelope: 'crypto', valueCents: cryptoCents, positions: [{name: 'Bitcoin', isin: null, symbol: 'BTC', kind: 'crypto', quantity: cryptoQuantity, unitPrice: 54_816.49, valueCents: cryptoCents, unitCost: null}]},
				{label: 'Espèces', assetClass: 'comptes_courants', envelope: 'courant', valueCents: 22_300, positions: []},
			],
			transactions: [],
		});
		const first = addDocument(db, 'a1', netWorth('2027-11-01', 0.006, 32_890));
		integrateDocument(db, first);
		const second = addDocument(db, 'a2', netWorth('2027-12-01', 0.006272, 34_381));
		integrateDocument(db, second);

		expect(db.select({name: accounts.name}).from(accounts).all().map((row) => row.name)).toEqual([
			'Courtier Exemple Compte-Titres',
			'Courtier Exemple Wallet Crypto',
			'Courtier Exemple Espèces',
		]);
		expect(db.select({key: instruments.key}).from(instruments).all().map((row) => row.key).sort()).toEqual(['crypto:BTC', 'isin:US0378331005']);
		expect(db.select().from(holdings).all()).toHaveLength(4);
		// Solde d'une poche daté du lendemain de l'état (début de journée)
		expect(
			db.select({date: balanceSnapshots.date, value: balanceSnapshots.valueCents}).from(balanceSnapshots).all().filter((row) => row.value === 34_381)
		).toEqual([{date: '2027-12-02', value: 34_381}]);

		deleteDocument(db, second);
		expect(db.select().from(holdings).all()).toHaveLength(2);
	});
});

