import type {StatementExtraction} from '@core/documents/extraction';
import {SOURCE_RANK} from '@core/interfaces/finance';
import {runChecks} from '@server/checks/run-checks';
import {openDatabase} from '@server/db/client';
import {accounts, balanceSnapshots, dataAlerts, documents, holdings, instrumentPrices, instruments, transactions} from '@server/db/schema';
import {integrateDocument} from '@server/documents/integrate';
import {assetClassIdOf, ensureCategory, ensureInstitution, ensureReferenceData} from '@server/importers/writer';
import {recategorizeTransactions} from '@server/services/categorization';
import {getAccountYields, getPatrimony} from '@server/services/analytics';
import {loadFinanceData} from '@server/services/finance-data';
import {getInterestMonth} from '@server/services/interests';
import {getPositions, resetInstrumentQuote} from '@server/services/market';
import {getPortfolioAt, getPortfolioHistory} from '@server/services/portfolio';
import {getTransactionsView} from '@server/services/transactions';
import {eq} from 'drizzle-orm';
import {DateTime} from 'luxon';

const TODAY = DateTime.fromISO('2026-12-06');

describe('intérêts automatiques des livrets', () => {
	it('remonte automatiquement les intérêts de livret sur la page Intérêts et dans loadFinanceData', () => {
		const {db} = openDatabase(':memory:');
		ensureReferenceData(db);

		const extraction: StatementExtraction = {
			kind: 'releve',
			documentType: 'releve_epargne',
			institution: 'Banque Exemple',
			account: {
				iban: 'FR7600000000000000000000099',
				number: '998877',
				label: 'Livret A',
				holder: 'M JEAN EXEMPLE',
			},
			currency: 'EUR',
			periodStart: '2025-12-01',
			periodEnd: '2025-12-31',
			openingBalanceCents: 1_000_000,
			closingBalanceCents: 1_024_500,
			printedDebitCents: 0,
			printedCreditCents: 24_500,
			transactions: [
				{
					date: '2025-12-31',
					valueDate: '2025-12-31',
					label: 'INT. CRED. 2025',
					details: null,
					amountCents: 24_500,
					page: 1,
					line: 1,
				},
			],
		};
		const docId = db
			.insert(documents)
			.values({
				sha256: 'livret-2025-12',
				fileName: 'livret-a-2025-12.pdf',
				mimeType: 'application/pdf',
				sizeBytes: 1,
				storedPath: 'releve_epargne/2025/livret-a.pdf',
				type: 'releve_epargne',
				status: 'a_integrer',
				extraction: {extraction, control: null, rejected: 0},
			})
			.returning({id: documents.id})
			.get().id;

		const report = integrateDocument(db, docId);
		recategorizeTransactions(db);

		// Page Intérêts pour décembre 2025 : calcul automatique + total de classe cohérent
		const interest = getInterestMonth(db, '2025-12', TODAY);
		const livret = interest.accounts.find((a) => a.id === report.accountId);
		expect(livret).toMatchObject({gainCents: null, computedGainCents: 24_500, computedFrom: 'operations'});
		expect(interest.classes.find((c) => c.assetClass === 'livrets')?.enteredCents).toBe(24_500);

		// Patrimoine (loadFinanceData) : le gain du livret est présent dans data.gains sans saisie manuelle
		const finance = loadFinanceData(db);
		expect(finance.gains).toContainEqual({
			assetClass: 'livrets',
			accountId: report.accountId,
			month: '2025-12',
			gainCents: 24_500,
		});
	});

	it('répare une ancienne ligne auto-catégorisée « Salaire » sur un livret lors de recategorizeTransactions', () => {
		const {db} = openDatabase(':memory:');
		ensureReferenceData(db);
		const institutionId = ensureInstitution(db, 'Banque Exemple');
		const accountId = db
			.insert(accounts)
			.values({
				key: 'livret-test',
				name: 'Livret A',
				institutionId,
				assetClassId: assetClassIdOf(db, 'livrets'),
				envelope: 'livret',
			})
			.returning({id: accounts.id})
			.get().id;
		const salaryCat = ensureCategory(db, {name: 'Salaire', group: 'revenus'});
		db.insert(transactions)
			.values({
				accountId,
				date: '2025-12-31',
				amountCents: 15_000,
				label: 'REMUNERATION LIVRET A',
				categoryId: salaryCat,
				type: 'revenu',
				categoryOrigin: 'auto',
				source: 'document:releve_epargne',
				sourceRank: SOURCE_RANK.document,
				sourceId: 'livret-rem-1',
			})
			.run();

		recategorizeTransactions(db);

		const row = db.select().from(transactions).get();
		expect(row?.type).toBe('interet');
		expect(getInterestMonth(db, '2025-12', TODAY).accounts[0]?.computedGainCents).toBe(15_000);
	});
});

describe('plus-value sur ventes, historique portefeuille, cours suspect et variation du jour', () => {
	it('calcule la plus-value réalisée sur vente, l’historique hebdomadaire, la variation du jour et réinitialise un symbole suspect', () => {
		const {db} = openDatabase(':memory:');
		ensureReferenceData(db);
		const institutionId = ensureInstitution(db, 'Courtier Exemple');
		const ctoId = db
			.insert(accounts)
			.values({
				key: 'cto-test',
				name: 'CTO Exemple',
				institutionId,
				assetClassId: assetClassIdOf(db, 'actions'),
				envelope: 'cto',
			})
			.returning({id: accounts.id})
			.get().id;
		const cashId = db
			.insert(accounts)
			.values({
				key: 'especes-test',
				name: 'Espèces Exemple',
				institutionId,
				assetClassId: assetClassIdOf(db, 'comptes_courants'),
				envelope: 'courant',
			})
			.returning({id: accounts.id})
			.get().id;
		const instrumentId = db
			.insert(instruments)
			.values({
				key: 'isin:FR0000120271',
				isin: 'FR0000120271',
				symbol: 'TTE',
				name: 'TotalEnergies',
				kind: 'action',
				quoteSymbol: 'TTE.WRONG',
				currency: 'EUR',
				lastPrice: 10,
				lastPriceAt: '2026-12-06T10:00:00Z',
			})
			.returning({id: instruments.id})
			.get().id;

		// Achat de 10 titres à 50 € (500 €) puis vente de 4 titres à 65 € (260 € → +60 € de plus-value réalisée)
		db.insert(transactions)
			.values([
				{
					accountId: cashId,
					date: '2026-11-01',
					amountCents: -50_000,
					label: 'Buy trade FR0000120271 TotalEnergies, quantity: 10',
					type: 'achat_titre',
					source: 'document:releve_compte',
					sourceRank: SOURCE_RANK.document,
					sourceId: 'buy-1',
				},
				{
					accountId: cashId,
					date: '2026-11-15',
					amountCents: 26_000,
					label: 'Sell trade FR0000120271 TotalEnergies, quantity: 4',
					type: 'vente_titre',
					source: 'document:releve_compte',
					sourceRank: SOURCE_RANK.document,
					sourceId: 'sell-1',
				},
			])
			.run();

		// Relevé au 2026-11-20 : 6 titres valant 360 € (60 € / titre), loin du cours suspect de 10 € (×0,17)
		db.insert(holdings)
			.values({
				accountId: ctoId,
				date: '2026-11-20',
				instrumentId,
				quantity: 6,
				unitPrice: 60,
				valueCents: 36_000,
				unitCost: null,
				source: 'document:releve_titres',
				sourceRank: SOURCE_RANK.document,
				sourceId: 'hold-1',
			})
			.run();
		db.insert(balanceSnapshots)
			.values({
				accountId: ctoId,
				date: '2026-11-21',
				valueCents: 36_000,
				source: 'document:releve_titres',
				sourceRank: SOURCE_RANK.document,
				sourceId: 'bal-1',
			})
			.run();
		db.insert(instrumentPrices)
			.values([
				{instrumentId, date: '2026-11-20', price: 60, currency: 'EUR'},
				{instrumentId, date: '2026-11-27', price: 63, currency: 'EUR'},
				{instrumentId, date: '2026-12-05', price: 10, currency: 'EUR'},
				{instrumentId, date: '2026-12-06', price: 10.5, currency: 'EUR'},
			])
			.run();

		// 1. Plus-value réalisée sur la vente dans getTransactionsView
		const view = getTransactionsView(db);
		const sale = view.items.find((item) => item.type === 'vente_titre');
		const buy = view.items.find((item) => item.type === 'achat_titre');
		expect(sale?.realizedGainCents).toBe(6_000);
		expect(buy?.realizedGainCents).toBeNull();

		// 2. Variation journalière (10 → 10,5 = +5 %) dans getPositions
		const positions = getPositions(db, TODAY);
		expect(positions.items[0]?.dailyChangeRate).toBeCloseTo(0.05, 9);

		// 3. Historique hebdomadaire du portefeuille + continuité dans loadFinanceData (sans écraser le relevé du 21/11)
		const history = getPortfolioHistory(db, TODAY);
		expect(history.points.length).toBeGreaterThanOrEqual(3);
		expect(history.points[0]).toMatchObject({date: '2026-11-20', valueCents: 36_000, costCents: 30_000, gainCents: 6_000});
		const finance = loadFinanceData(db);
		const computedPoints = finance.balances.filter((b) => b.accountId === ctoId && b.source === 'calcul:portefeuille');
		expect(computedPoints.some((b) => b.date === '2026-11-27' && b.valueCents === 37_800)).toBe(true);
		expect(computedPoints.some((b) => b.date === '2026-11-20')).toBe(false);

		// 4. Alerte de cours suspect détectée puis résolue par resetInstrumentQuote
		runChecks(db, TODAY);
		const alertBefore = db.select().from(dataAlerts).where(eq(dataAlerts.key, `suspect_quote:${instrumentId}`)).get();
		expect(alertBefore?.status).toBe('ouverte');

		resetInstrumentQuote(db, instrumentId);
		const updatedInstrument = db.select().from(instruments).where(eq(instruments.id, instrumentId)).get();
		expect(updatedInstrument?.quoteSymbol).toBeNull();
		expect(updatedInstrument?.lastPrice).toBeNull();
		expect(db.select().from(instrumentPrices).all()).toHaveLength(0);
		const alertAfter = db.select().from(dataAlerts).where(eq(dataAlerts.key, `suspect_quote:${instrumentId}`)).get();
		expect(alertAfter?.status).toBe('resolue');
	});

	it('cumule plus-values latentes, réalisées et dividendes sans être bloqué par une ligne ancienne sans cours frais', () => {
		const {db} = openDatabase(':memory:');
		ensureReferenceData(db);
		const institutionId = ensureInstitution(db, 'Courtier Exemple');
		const ctoId = db
			.insert(accounts)
			.values({
				key: 'cto-complet',
				name: 'CTO Complet',
				institutionId,
				assetClassId: assetClassIdOf(db, 'actions'),
				envelope: 'cto',
			})
			.returning({id: accounts.id})
			.get().id;
		const cashId = db
			.insert(accounts)
			.values({
				key: 'especes-complet',
				name: 'Espèces Complet',
				institutionId,
				assetClassId: assetClassIdOf(db, 'comptes_courants'),
				envelope: 'courant',
			})
			.returning({id: accounts.id})
			.get().id;
		const activeInst = db
			.insert(instruments)
			.values({
				key: 'isin:FR0000121014',
				isin: 'FR0000121014',
				name: 'LVMH',
				kind: 'action',
				currency: 'EUR',
			})
			.returning({id: instruments.id})
			.get().id;
		const staleInst = db
			.insert(instruments)
			.values({
				key: 'isin:LU1781541179',
				isin: 'LU1781541179',
				name: 'Ancien ETF',
				kind: 'etf',
				currency: 'EUR',
			})
			.returning({id: instruments.id})
			.get().id;

		// Achat Ancien ETF (2 € en janv. 2025), puis achat 2 LVMH à 100 € en janv. 2026, vente d'1 à 150 € en mars (+50 € réalisé) + dividende 10 € en nov. 2026
		db.insert(transactions)
			.values([
				{
					accountId: cashId,
					date: '2025-01-15',
					amountCents: -200,
					label: 'Buy trade LU1781541179 Ancien ETF, quantity: 1',
					type: 'achat_titre',
					source: 'document:releve_compte',
					sourceRank: SOURCE_RANK.document,
					sourceId: 'stale-buy-1',
				},
				{
					accountId: cashId,
					date: '2026-01-10',
					amountCents: -20_000,
					label: 'Buy trade FR0000121014 LVMH, quantity: 2',
					type: 'achat_titre',
					source: 'document:releve_compte',
					sourceRank: SOURCE_RANK.document,
					sourceId: 'cto-buy-1',
				},
				{
					accountId: cashId,
					date: '2026-03-10',
					amountCents: 15_000,
					label: 'Sell trade FR0000121014 LVMH, quantity: 1',
					type: 'vente_titre',
					source: 'document:releve_compte',
					sourceRank: SOURCE_RANK.document,
					sourceId: 'cto-sell-1',
				},
				{
					accountId: cashId,
					date: '2026-11-15',
					amountCents: 1_000,
					label: 'Dividende FR0000121014 LVMH',
					type: 'dividende',
					source: 'document:releve_compte',
					sourceRank: SOURCE_RANK.document,
					sourceId: 'cto-div-1',
				},
			])
			.run();

		// Une ligne ancienne figée (valeur 2,50 € -> +0,50 € latent) + relevé LVMH (1 titre à 120 € au 06/12 -> +20 € latent)
		db.insert(holdings)
			.values([
				{
					accountId: ctoId,
					date: '2025-02-01',
					instrumentId: staleInst,
					quantity: 1,
					unitPrice: 2.5,
					valueCents: 250,
					unitCost: null,
					source: 'document:releve_titres',
					sourceRank: SOURCE_RANK.document,
					sourceId: 'stale-hold-1',
				},
				{
					accountId: ctoId,
					date: '2026-12-01',
					instrumentId: activeInst,
					quantity: 1,
					unitPrice: 120,
					valueCents: 12_000,
					unitCost: null,
					source: 'document:releve_titres',
					sourceRank: SOURCE_RANK.document,
					sourceId: 'active-hold-1',
				},
			])
			.run();
		db.insert(instrumentPrices)
			.values([
				{instrumentId: activeInst, date: '2026-01-31', price: 100, currency: 'EUR'},
				{instrumentId: activeInst, date: '2026-03-31', price: 120, currency: 'EUR'},
				{instrumentId: activeInst, date: '2026-12-06', price: 120, currency: 'EUR'},
			])
			.run();

		const finance = loadFinanceData(db);
		const totalCtoGains = finance.gains.filter((g) => g.accountId === ctoId).reduce((sum, g) => sum + g.gainCents, 0);
		// +50 € réalisé + 20 € latent LVMH + 0,50 € latent Ancien ETF + 10 € dividende = +80,50 € (8 050 centimes)
		expect(totalCtoGains).toBe(8_050);
	});

	it('reconstitue les soldes mensuels intermédiaires sur un relevé multi-annuel (crowdfunding)', () => {
		const {db} = openDatabase(':memory:');
		ensureReferenceData(db);
		const institutionId = ensureInstitution(db, 'Plateforme');
		const accountId = db
			.insert(accounts)
			.values({
				key: 'crowdfunding-multi',
				name: 'Crowdfunding Exemple',
				institutionId,
				assetClassId: assetClassIdOf(db, 'crowdfunding'),
				envelope: 'crowdfunding',
			})
			.returning({id: accounts.id})
			.get().id;
		db.insert(balanceSnapshots)
			.values([
				{accountId, date: '2025-01-01', valueCents: 0, source: 'document:releve_compte', sourceRank: SOURCE_RANK.document, sourceId: 'cf-open'},
				{accountId, date: '2026-10-02', valueCents: 42_400, source: 'document:releve_compte', sourceRank: SOURCE_RANK.document, sourceId: 'cf-close'},
			])
			.run();
		db.insert(transactions)
			.values([
				{accountId, date: '2025-01-01', amountCents: 40_000, label: 'Versement', type: 'virement_interne', source: 'document:releve_compte', sourceRank: SOURCE_RANK.document, sourceId: 'cf-t1'},
				{accountId, date: '2026-01-01', amountCents: 1_200, label: 'Intérêts nets', type: 'interet', source: 'document:releve_compte', sourceRank: SOURCE_RANK.document, sourceId: 'cf-t2'},
				{accountId, date: '2026-07-01', amountCents: 1_200, label: 'Intérêts nets', type: 'interet', source: 'document:releve_compte', sourceRank: SOURCE_RANK.document, sourceId: 'cf-t3'},
			])
			.run();

		const yields = getAccountYields(loadFinanceData(db), 12, TODAY);
		const row = yields.accounts.find((a) => a.id === accountId);
		// Sans reconstitution, les mois 2026-01..2026-09 seraient restés à 0 € (moyenne ~106 € et rendement ~22 %)
		expect(row?.averageBalanceCents).toBeGreaterThan(40_000);
		expect(row?.simpleYield).toBeCloseTo(2_400 / (row?.averageBalanceCents ?? 1), 2);
		expect(row?.xirr).not.toBeNull();
		expect(row?.xirr ?? 0).toBeGreaterThan(0.05);
		expect(row?.xirr ?? 1).toBeLessThan(0.1);
	});

	it('évite les faux rapprochements de nom de plateforme et rattache un dividende agrégé au compte-titres', () => {
		const {db} = openDatabase(':memory:');
		ensureReferenceData(db);
		const institutionId = ensureInstitution(db, 'Établissement');
		const cashId = db
			.insert(accounts)
			.values({
				key: 'broker-cash',
				name: 'eToro Espèces',
				institutionId,
				assetClassId: assetClassIdOf(db, 'comptes_courants'),
				envelope: 'courant',
			})
			.returning({id: accounts.id})
			.get().id;
		const ctoId = db
			.insert(accounts)
			.values({
				key: 'broker-cto',
				name: 'eToro Compte-Titres',
				institutionId,
				assetClassId: assetClassIdOf(db, 'actions'),
				envelope: 'cto',
			})
			.returning({id: accounts.id})
			.get().id;
		const etoroStock = db
			.insert(instruments)
			.values({key: 'isin:VGG320891077', isin: 'VGG320891077', name: 'eToro Group LTD € €', kind: 'action'})
			.returning({id: instruments.id})
			.get().id;

		db.insert(holdings)
			.values([
				{accountId: ctoId, date: '2025-12-31', instrumentId: etoroStock, quantity: 1, unitPrice: 40, valueCents: 4_000, source: 'document:releve_titres', sourceRank: SOURCE_RANK.document, sourceId: 'et-h1'},
				{accountId: ctoId, date: '2026-06-30', instrumentId: etoroStock, quantity: 10, unitPrice: 40, valueCents: 40_000, source: 'document:releve_titres', sourceRank: SOURCE_RANK.document, sourceId: 'et-h2'},
			])
			.run();
		db.insert(balanceSnapshots)
			.values([
				{accountId: cashId, date: '2023-06-28', valueCents: 0, source: 'document:releve_compte', sourceRank: SOURCE_RANK.document, sourceId: 'et-c-open'},
				{accountId: cashId, date: '2026-12-01', valueCents: 824, source: 'document:releve_compte', sourceRank: SOURCE_RANK.document, sourceId: 'et-c-close'},
				{accountId: ctoId, date: '2025-12-31', valueCents: 4_000, source: 'document:releve_titres', sourceRank: SOURCE_RANK.document, sourceId: 'et-s1'},
				{accountId: ctoId, date: '2026-06-30', valueCents: 40_000, source: 'document:releve_titres', sourceRank: SOURCE_RANK.document, sourceId: 'et-s2'},
			])
			.run();
		db.insert(transactions)
			.values([
				{accountId: cashId, date: '2026-02-09', amountCents: 36_000, label: 'Dépôt eToro EUR', type: 'virement_interne', source: 'document:releve_compte', sourceRank: SOURCE_RANK.document, sourceId: 'et-t1'},
				{accountId: cashId, date: '2026-11-30', amountCents: 824, label: 'Dividende actions ETF (2023-2026)', type: 'dividende', source: 'document:releve_compte', sourceRank: SOURCE_RANK.document, sourceId: 'et-t2'},
				{accountId: cashId, date: '2026-11-30', amountCents: -36_000, label: 'Ordre d achat titres portefeuille eToro (net inv', type: 'achat_titre', source: 'document:releve_compte', sourceRank: SOURCE_RANK.document, sourceId: 'et-t3'},
			])
			.run();

		// L'ordre global portefeuille ne doit pas inventer des parts d'eToro Group LTD
		const portfolio = getPortfolioAt(db, '2026-12-06');
		expect(portfolio.accounts.find((a) => a.accountId === ctoId)?.positions[0]?.quantity).toBe(10);

		const yields = getAccountYields(loadFinanceData(db), 12, TODAY);
		const cashRow = yields.accounts.find((a) => a.id === cashId);
		const ctoRow = yields.accounts.find((a) => a.id === ctoId);
		expect(cashRow?.incomeCents).toBe(0);
		expect(cashRow?.simpleYield).toBe(0);
		expect(ctoRow?.xirr).toBeCloseTo(0, 2);
	});

	it('comptabilise les défauts et pertes sur prêt en perte de rendement et non en retrait de trésorerie', () => {
		const {db} = openDatabase(':memory:');
		ensureReferenceData(db);
		const institutionId = ensureInstitution(db, 'October');
		const accountId = db
			.insert(accounts)
			.values({
				key: 'october-test',
				name: 'October Crowdlending',
				institutionId,
				assetClassId: assetClassIdOf(db, 'crowdlending'),
				envelope: 'crowdlending',
			})
			.returning({id: accounts.id})
			.get().id;
		db.insert(balanceSnapshots)
			.values([
				{accountId, date: '2024-01-01', valueCents: 0, source: 'document:releve_compte', sourceRank: SOURCE_RANK.document, sourceId: 'oct-o'},
				{accountId, date: '2026-10-02', valueCents: 0, source: 'document:releve_compte', sourceRank: SOURCE_RANK.document, sourceId: 'oct-c'},
			])
			.run();
		db.insert(transactions)
			.values([
				{accountId, date: '2024-01-01', amountCents: 20_000, label: 'Versement initial October', type: 'virement_interne', categoryOrigin: 'auto', source: 'document:releve_compte', sourceRank: SOURCE_RANK.document, sourceId: 'oct-1'},
				{accountId, date: '2025-01-01', amountCents: 2_000, label: 'INT CRED Intérêts prêts October', type: 'interet', categoryOrigin: 'auto', source: 'document:releve_compte', sourceRank: SOURCE_RANK.document, sourceId: 'oct-2'},
				{accountId, date: '2025-06-01', amountCents: -5_000, label: 'Défaut ou perte sur prêt October', type: 'depense', categoryOrigin: 'auto', source: 'document:releve_compte', sourceRank: SOURCE_RANK.document, sourceId: 'oct-3'},
				{accountId, date: '2026-10-01', amountCents: -17_000, label: 'Clôture et retrait final October', type: 'virement_interne', categoryOrigin: 'auto', source: 'document:releve_compte', sourceRank: SOURCE_RANK.document, sourceId: 'oct-4'},
			])
			.run();

		recategorizeTransactions(db);

		const defaultRow = db.select().from(transactions).all().find((t) => t.sourceId === 'oct-3');
		expect(defaultRow?.type).toBe('frais');

		const finance = loadFinanceData(db);
		const yields = getAccountYields(finance, 60, TODAY);
		const row = yields.accounts.find((a) => a.id === accountId);
		const patrimony = getPatrimony(finance, TODAY).classes.find((c) => c.code === 'crowdlending');
		expect(row?.incomeCents).toBe(-3_000);
		expect(row?.xirr ?? 0).toBeLessThan(-0.04);
		expect(patrimony?.totalGainsCents).toBeLessThan(0);
	});

	it('rattache les investissements, remboursements et intérêts participatifs à la poche investie pour le TRI max', () => {
		const {db} = openDatabase(':memory:');
		ensureReferenceData(db);
		const institutionId = ensureInstitution(db, 'October');
		const cashId = db
			.insert(accounts)
			.values({
				key: 'oct-cash',
				name: 'October Disponible',
				institutionId,
				assetClassId: assetClassIdOf(db, 'comptes_courants'),
				envelope: 'courant',
			})
			.returning({id: accounts.id})
			.get().id;
		const crowdId = db
			.insert(accounts)
			.values({
				key: 'oct-crowd',
				name: 'October Crowdlending',
				institutionId,
				assetClassId: assetClassIdOf(db, 'crowdlending'),
				envelope: 'crowdlending',
			})
			.returning({id: accounts.id})
			.get().id;
		db.insert(balanceSnapshots)
			.values([
				{accountId: cashId, date: '2025-01-01', valueCents: 0, source: 'document:releve_compte', sourceRank: SOURCE_RANK.document, sourceId: 'oc-1'},
				{accountId: cashId, date: '2026-01-02', valueCents: 500, source: 'document:releve_compte', sourceRank: SOURCE_RANK.document, sourceId: 'oc-2'},
				{accountId: crowdId, date: '2025-01-01', valueCents: 0, source: 'document:releve_compte', sourceRank: SOURCE_RANK.document, sourceId: 'ol-1'},
				{accountId: crowdId, date: '2026-01-02', valueCents: 7_500, source: 'document:releve_compte', sourceRank: SOURCE_RANK.document, sourceId: 'ol-2'},
			])
			.run();
		db.insert(transactions)
			.values([
				{accountId: cashId, date: '2025-01-01', amountCents: -10_000, label: 'Investissement projet · Alpha', type: 'achat_titre', categoryOrigin: 'auto', source: 'document:releve_compte', sourceRank: SOURCE_RANK.document, sourceId: 'ot-1'},
				{accountId: cashId, date: '2026-01-01', amountCents: 2_500, label: 'Remboursement capital · Alpha', type: 'vente_titre', categoryOrigin: 'auto', source: 'document:releve_compte', sourceRank: SOURCE_RANK.document, sourceId: 'ot-2'},
				{accountId: cashId, date: '2026-01-01', amountCents: 1_000, label: 'Intérêts nets · Alpha', type: 'interet', categoryOrigin: 'auto', source: 'document:releve_compte', sourceRank: SOURCE_RANK.document, sourceId: 'ot-3'},
			])
			.run();

		const finance = loadFinanceData(db);
		const yields = getAccountYields(finance, 0, TODAY);
		const crowdYield = yields.accounts.find((a) => a.id === crowdId);
		const patrimony = getPatrimony(finance, TODAY);
		const crowdClass = patrimony.classes.find((c) => c.code === 'crowdlending');
		expect(crowdYield?.incomeCents).toBe(1_000);
		expect(crowdYield?.xirr ?? 0).toBeCloseTo(0.1, 2);
		expect(crowdClass?.grossAnnualReturn ?? 0).toBeCloseTo(0.1, 2);
		expect(patrimony.portfolio.grossAnnualReturn ?? 0).toBeCloseTo(0.1, 2);
	});
});
