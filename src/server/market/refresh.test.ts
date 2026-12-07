import {openDatabase} from '@server/db/client';
import {accounts, balanceSnapshots, fxRates, holdings, instrumentPrices, instruments, profile} from '@server/db/schema';
import {assetClassIdOf, ensureInstitution, ensureReferenceData} from '@server/importers/writer';
import {eq} from 'drizzle-orm';
import {DateTime} from 'luxon';
import {pickOpenFigiTicker, type QuoteProvider} from './quotes';
import {missingHistoryFrom, refreshMarket} from './refresh';

const provider: QuoteProvider = {
	name: 'test',
	resolve: async ({isin, symbol}) => (isin === 'US0378331005' ? 'AAPL' : symbol ? `${symbol}-EUR` : null),
	quote: async (symbol) => (symbol === 'AAPL' ? {price: 200, currency: 'USD', at: '2027-12-03T15:00:00Z'} : {price: 50_000, currency: 'EUR', at: '2027-12-03T15:00:00Z'}),
	fxPerEur: async (currency) => (currency === 'USD' ? 1.25 : null),
};

const setup = () => {
	const {db} = openDatabase(':memory:');
	ensureReferenceData(db);
	const accountId = db
		.insert(accounts)
		.values({key: 'cto', name: 'CTO', institutionId: ensureInstitution(db, 'Courtier'), assetClassId: assetClassIdOf(db, 'actions'), envelope: 'cto'})
		.returning({id: accounts.id})
		.get().id;
	const add = (key: string, isin: string | null, symbol: string | null, kind: string, quantity: number, valueCents: number): void => {
		const instrumentId = db.insert(instruments).values({key, isin, symbol, name: key, kind}).returning({id: instruments.id}).get().id;
		db.insert(holdings).values({accountId, date: '2027-12-01', instrumentId, quantity, valueCents, source: 'document:releve_titres', sourceRank: 0, sourceId: key}).run();
	};
	add('isin:US0378331005', 'US0378331005', null, 'action', 2, 30_000);
	add('crypto:BTC', null, 'BTC', 'crypto', 0.01, 48_000);
	return {db, accountId};
};

describe('refreshMarket', () => {
	it('est actif par défaut et refusé une fois le suivi des cours désactivé', async () => {
		const {db} = setup();
		expect(db.select().from(profile).get()?.marketDataEnabled).toBe(true);
		db.update(profile).set({marketDataEnabled: false}).run();
		await expect(refreshMarket(db, {provider})).rejects.toThrow(/désactivé/);
	});

	it('valorise les dernières positions au cours du jour converti en euros', async () => {
		const {db, accountId} = setup();
		db.update(profile).set({marketDataEnabled: true}).where(eq(profile.id, 1)).run();
		const result = await refreshMarket(db, {provider, now: DateTime.fromISO('2027-12-03T16:00:00')});
		expect(result).toMatchObject({instruments: 2, priced: 2, accounts: 1, rates: 1});
		// 2 × 200 $ / 1,25 = 320,00 € ; 0,01 × 50 000 € = 500,00 € ; total 820,00 €
		expect(db.select().from(balanceSnapshots).where(eq(balanceSnapshots.accountId, accountId)).all()).toMatchObject([
			{date: '2027-12-03', valueCents: 82_000, sourceRank: 1, documentId: null},
		]);
		expect(db.select({symbol: instruments.quoteSymbol}).from(instruments).all().map((row) => row.symbol).sort()).toEqual(['AAPL', 'BTC-EUR']);
	});

	it('valorise un compte dès qu’une position a un cours et réessaie les titres cotés sans symbole', async () => {
		const {db, accountId} = setup();
		// Position précédemment marquée indisponible (ex. avant le repli OpenFIGI) + position non cotée ignorée
		const tsmId = db
			.insert(instruments)
			.values({key: 'isin:US8740391003', isin: 'US8740391003', name: 'TSMC', kind: 'action', quoteUnavailable: true})
			.returning({id: instruments.id})
			.get().id;
		const peId = db
			.insert(instruments)
			.values({key: 'isin:LU3176111881', isin: 'LU3176111881', name: 'Private Equity', kind: 'non_cote'})
			.returning({id: instruments.id})
			.get().id;
		db.insert(holdings)
			.values([
				{accountId, date: '2027-12-01', instrumentId: tsmId, quantity: 1, valueCents: 10_000, source: 'document:releve_titres', sourceRank: 0, sourceId: 'tsm'},
				{accountId, date: '2027-12-01', instrumentId: peId, quantity: 1, valueCents: 5_000, source: 'document:releve_titres', sourceRank: 0, sourceId: 'pe'},
			])
			.run();
		const resolvedIsins: Array<string | null> = [];
		const retryProvider: QuoteProvider = {
			...provider,
			resolve: async ({isin, symbol}) => {
				resolvedIsins.push(isin);
				if (isin === 'US8740391003') {
					return 'TSM';
				}
				return provider.resolve({isin, symbol, kind: 'action'});
			},
			quote: async (symbol) =>
				symbol === 'TSM' ? {price: 125, currency: 'USD', at: '2027-12-03T15:00:00Z'} : provider.quote(symbol),
		};
		const result = await refreshMarket(db, {provider: retryProvider, now: DateTime.fromISO('2027-12-03T16:00:00')});
		// Le non coté n'est jamais interrogé ; TSMC est réessayé et résolu
		expect(resolvedIsins).toContain('US8740391003');
		expect(resolvedIsins).not.toContain('LU3176111881');
		expect(result).toMatchObject({priced: 3, unavailable: 1, accounts: 1});
		// AAPL 320 € + BTC 500 € + TSM (125 / 1,25 = 100 €) + Private Equity repris du relevé (50 €) = 970 €
		const snap = db.select().from(balanceSnapshots).where(eq(balanceSnapshots.accountId, accountId)).get();
		expect(snap?.valueCents).toBe(97_000);
		expect(db.select().from(instruments).where(eq(instruments.id, tsmId)).get()).toMatchObject({
			quoteSymbol: 'TSM',
			quoteUnavailable: false,
		});
	});
});

describe('pickOpenFigiTicker', () => {
	it('choisit le ticker sur les places américaines pour un ISIN US et européennes sinon', () => {
		expect(
			pickOpenFigiTicker(
				[
					{ticker: '2330', exchCode: 'TT', securityType2: 'Common Stock'},
					{ticker: 'TSM', exchCode: 'UN', securityType2: 'Depositary Receipt'},
				],
				'US8740391003'
			)
		).toBe('TSM');
		expect(
			pickOpenFigiTicker(
				[
					{ticker: 'ABEA', exchCode: 'GY', securityType2: 'Common Stock'},
					{ticker: 'GOOGL', exchCode: 'UW', securityType2: 'Common Stock'},
				],
				'US02079K3059'
			)
		).toBe('GOOGL');
		expect(
			pickOpenFigiTicker(
				[
					{ticker: 'AIR', exchCode: 'FP', securityType2: 'Common Stock'},
					{ticker: 'EADSY', exchCode: 'US', securityType2: 'Depositary Receipt'},
				],
				'NL0000235190'
			)
		).toBe('AIR');
		expect(pickOpenFigiTicker([])).toBeNull();
	});
});

describe('historique des cours', () => {
	it('demande la période manquante seulement', () => {
		expect(missingHistoryFrom([], '2027-10-31', '2027-12-03')).toBe('2027-10-31');
		expect(missingHistoryFrom(['2027-12-03'], '2027-10-31', '2027-12-03')).toBe('2027-10-31');
		expect(missingHistoryFrom(['2027-11-01', '2027-11-20'], '2027-10-31', '2027-12-03')).toBe('2027-11-20');
		expect(missingHistoryFrom(['2027-11-01', '2027-12-01'], '2027-10-31', '2027-12-03')).toBeNull();
	});

	it('complète cours et taux depuis la première position, sans écraser le cours du jour', async () => {
		const {db} = setup();
		db.update(profile).set({marketDataEnabled: true}).where(eq(profile.id, 1)).run();
		const requested: Array<string> = [];
		const withHistory: QuoteProvider = {
			...provider,
			history: async (symbol, from, to) => {
				requested.push(`${symbol} ${from} ${to}`);
				return symbol === 'AAPL'
					? {currency: 'USD', points: [{date: '2027-11-02', close: 180}, {date: '2027-12-02', close: 198}, {date: '2027-12-03', close: 1}]}
					: symbol === 'EURUSD=X'
						? {currency: 'USD', points: [{date: '2027-11-02', close: 1.1}, {date: '2027-12-02', close: 1.2}]}
						: {currency: 'EUR', points: [{date: '2027-11-02', close: 45_000}, {date: '2027-12-02', close: 49_000}]};
			},
		};
		const result = await refreshMarket(db, {provider: withHistory, now: DateTime.fromISO('2027-12-03T16:00:00')});
		// Positions du 01/12 : historique depuis le 31/10 pour les deux titres et le dollar
		expect(requested.sort()).toEqual(['AAPL 2027-10-31 2027-12-03', 'BTC-EUR 2027-10-31 2027-12-03', 'EURUSD=X 2027-10-31 2027-12-03']);
		// Apple, Bitcoin et dollar aux 02/11 et 02/12 ; le point du 03/12 d'Apple ne remplace pas le cours du jour
		expect(result.historyPoints).toBe(6);
		const apple = db.select().from(instrumentPrices).all().filter((row) => row.currency === 'USD').map((row) => [row.date, row.price]);
		expect(apple.sort()).toEqual([
			['2027-11-02', 180],
			['2027-12-02', 198],
			['2027-12-03', 200],
		]);
		expect(db.select().from(fxRates).all().map((row) => [row.date, row.perEur]).sort()).toEqual([
			['2027-11-02', 1.1],
			['2027-12-02', 1.2],
			['2027-12-03', 1.25],
		]);
		// Seconde actualisation le même jour : rien à redemander
		requested.length = 0;
		await refreshMarket(db, {provider: withHistory, now: DateTime.fromISO('2027-12-03T17:00:00')});
		expect(requested).toEqual([]);
	});
});
