import {matchInstrument, matchInstrumentByLabel, parseTradeLabel} from './trades';

describe('parseTradeLabel', () => {
	it('lit code, nom et quantité d’un ordre de plan d’épargne', () => {
		expect(parseTradeLabel("Savings plan execution KYG9830T1067 XIAOMI CORP. CL.B, quantity: 0.209998 · Exécution · d'ordre", 'achat_titre')).toEqual({
			code: 'KYG9830T1067',
			name: 'XIAOMI CORP. CL.B',
			quantity: 0.209998,
		});
	});

	it('trouve la quantité rejetée après le dernier marqueur', () => {
		const label =
			"Exécution Savings plan execution US8740391003 TAIWAN SEMICON.MANU.ADR/5, quantity: · Exécution Savings plan execution US8740391003 TAIWAN SEMICON.MANU.ADR/5, quantity: · d'ordre 0.003937";
		expect(parseTradeLabel(label, 'achat_titre')?.quantity).toBe(0.003937);
	});

	it('accepte une vente mal typée tant que la quantité est imprimée', () => {
		expect(parseTradeLabel("Sell trade US88160R1014 TESLA INC. DL -,001, quantity: 0.265368 1 · Exécution · d'ordre", 'revenu')).toMatchObject({
			code: 'US88160R1014',
			quantity: 0.265368,
		});
	});

	it('garde un achat sans quantité, et ignore dividendes et virements', () => {
		expect(parseTradeLabel("Exécution Achat direct XF000BTC0017 N1118209646 · Exécution · d'ordre", 'achat_titre')).toEqual({
			code: 'XF000BTC0017',
			name: 'N1118209646',
			quantity: null,
		});
		expect(parseTradeLabel('Rendement Cash Dividend for ISIN IE00BK5BQT80', 'dividende')).toBeNull();
		expect(parseTradeLabel('Virement · Paiement accepté: FR5930002006070000692434C57 à', 'virement_interne')).toBeNull();
	});
});

describe('matchInstrument', () => {
	const instruments = [
		{id: 1, isin: 'US0378331005', symbol: null, kind: 'action', name: 'Apple Inc.'},
		{id: 2, isin: null, symbol: 'BTC', kind: 'crypto', name: 'Bitcoin'},
		{id: 3, isin: null, symbol: null, kind: 'action', name: 'SPOTIFY TECHNOLOGY S.A.'},
	];

	it('rapproche par ISIN, symbole de cryptomonnaie puis nom', () => {
		expect(matchInstrument({code: 'US0378331005', name: 'APPLE INC.', quantity: 1}, instruments)?.id).toBe(1);
		expect(matchInstrument({code: 'XF000BTC0017', name: 'N1118209646', quantity: null}, instruments)?.id).toBe(2);
		expect(matchInstrument({code: 'LU1778762911', name: 'SPOTIFY TECHNOLOGY S.A.', quantity: 1}, instruments)?.id).toBe(3);
		expect(matchInstrument({code: 'FR0000120073', name: 'AIR', quantity: 1}, instruments)).toBeNull();
	});
});

describe('matchInstrumentByLabel', () => {
	const held = [
		{id: 1, isin: 'LU3176111881', symbol: null, kind: 'fund', name: 'Private Equity'},
		{id: 2, isin: 'IE00B4L5Y983', symbol: 'IWDA', kind: 'etf', name: 'Core MSCI World USD (Acc)'},
	];
	it('rapproche un ordre sans ISIN par un mot significatif du nom du titre', () => {
		expect(matchInstrumentByLabel("Ordre d'achat Private Markets · Exécution · d'ordre", held)?.id).toBe(1);
	});
	it('refuse un libellé sans mot commun ou ambigu', () => {
		expect(matchInstrumentByLabel("Ordre d'achat · Exécution", held)).toBeNull();
		expect(matchInstrumentByLabel('Ordre Private World', [...held, {id: 3, isin: null, symbol: null, kind: 'fund', name: 'Private Credit'}])).toBeNull();
	});
	it("ignore les mots génériques de portefeuille et les noms d'établissement ou de compte", () => {
		const etoroHeld = [{id: 4, isin: 'VGG320891077', symbol: null, kind: 'action', name: 'eToro Group LTD € €'}];
		expect(matchInstrumentByLabel('Ordre d achat titres portefeuille eToro (net inv', etoroHeld, ['eToro Espèces', 'eToro Compte-Titres'])).toBeNull();
	});
	it('rapproche un libellé abrégé par préfixes multiples si un seul titre correspond', () => {
		const peaHeld = [
			{id: 10, isin: 'FR0010755611', symbol: null, kind: 'etf', name: 'AMUNDI ETF L.MSCI USA DAYL.ETF'},
			{id: 11, isin: 'FR0011871128', symbol: null, kind: 'etf', name: 'AMUNDI PEA SP 500 UC.ETF ACC'},
		];
		expect(matchInstrumentByLabel('ACHAT 2 AMU.ETF LEV.MS.USA', peaHeld, ['Fortuneo PEA'])?.id).toBe(10);
	});
});
