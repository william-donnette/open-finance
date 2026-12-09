import {PATRIMONY_INCOME_CATEGORY, PROTECTED_CATEGORIES} from '@core/interfaces/finance';
import {openDatabase, type Db} from '@server/db/client';
import {accounts, categories, categoryRules, transactions} from '@server/db/schema';
import {CRUD_RESOURCES} from '@server/http/resources';
import {assetClassIdOf, autoCategoryIdForType, ensureCategory, ensureInstitution, ensureReferenceData} from '@server/importers/writer';
import {eq} from 'drizzle-orm';
import {categorizeGroups, isTooGenericPattern, recategorizeTransactions, uncategorizedGroups} from './categorization';

const addAccount = (db: Db, key: string): number =>
	db
		.insert(accounts)
		.values({key, name: key, institutionId: ensureInstitution(db, 'Banque'), assetClassId: assetClassIdOf(db, 'comptes_courants'), envelope: 'courant'})
		.returning({id: accounts.id})
		.get().id;

const addOperation = (db: Db, values: {accountId: number; date: string; amountCents: number; label: string; type: string; categoryId?: number | null; categoryOrigin?: string}): number =>
	db
		.insert(transactions)
		.values({categoryId: null, ...values, source: 'test', sourceRank: 0, sourceId: `${values.accountId}-${values.date}-${values.amountCents}-${values.label}`})
		.returning({id: transactions.id})
		.get().id;

const typeOf = (db: Db, id: number) => db.select({type: transactions.type, categoryId: transactions.categoryId}).from(transactions).where(eq(transactions.id, id)).get();

describe('recategorizeTransactions', () => {
	it('apparie un virement vers un autre compte du titulaire sans toucher aux corrections de l’utilisateur', () => {
		const {db} = openDatabase(':memory:');
		ensureReferenceData(db);
		const other = ensureCategory(db, {name: 'Autres revenus', group: 'revenus'});
		const gifts = ensureCategory(db, {name: 'Cadeaux', group: 'envies'});
		const bank = addAccount(db, 'banque');
		const broker = addAccount(db, 'courtier');
		const out = addOperation(db, {accountId: bank, date: '2026-11-21', amountCents: -30000, label: 'VIR INST VERS COURTIER', type: 'depense'});
		const into = addOperation(db, {accountId: broker, date: '2026-11-22', amountCents: 30000, label: 'Incoming transfer from M JEAN E', type: 'revenu', categoryId: other});
		// Même montant, mais catégorie posée par l'utilisateur : jamais modifiée
		const manualOut = addOperation(db, {accountId: bank, date: '2026-11-25', amountCents: -5000, label: 'CB CADEAU', type: 'depense', categoryId: gifts, categoryOrigin: 'utilisateur'});
		const manualIn = addOperation(db, {accountId: broker, date: '2026-11-25', amountCents: 5000, label: 'Incoming transfer', type: 'revenu', categoryId: other, categoryOrigin: 'utilisateur'});

		const result = recategorizeTransactions(db);

		expect(result.paired).toBe(2);
		expect(typeOf(db, out)).toEqual({type: 'virement_interne', categoryId: null});
		expect(typeOf(db, into)).toEqual({type: 'virement_interne', categoryId: null});
		expect(typeOf(db, manualOut)).toEqual({type: 'depense', categoryId: gifts});
		expect(typeOf(db, manualIn)).toEqual({type: 'revenu', categoryId: other});
		// Idempotent
		expect(recategorizeTransactions(db)).toEqual({recategorized: 0, paired: 0});
	});

	it('apparie le côté auto même si le côté sortie est classé manuellement en épargne et répare les virements vers livrets/courtiers', () => {
		const {db} = openDatabase(':memory:');
		ensureReferenceData(db);
		const other = ensureCategory(db, {name: 'Autres revenus', group: 'revenus'});
		const savings = ensureCategory(db, {name: 'Épargne', group: 'epargne'});
		const bank = addAccount(db, 'banque');
		const broker = addAccount(db, 'courtier');
		// Côté sortie classé manuellement en Épargne → conservé ; côté arrivée auto → devient virement_interne
		const manualSave = addOperation(db, {
			accountId: bank,
			date: '2026-11-10',
			amountCents: -40_000,
			label: 'VIR VERS PLACEMENT',
			type: 'depense',
			categoryId: savings,
			categoryOrigin: 'utilisateur',
		});
		const autoArrival = addOperation(db, {
			accountId: broker,
			date: '2026-11-11',
			amountCents: 40_000,
			label: 'VIREMENT RECU',
			type: 'revenu',
			categoryId: other,
			categoryOrigin: 'auto',
		});
		// Virement isolé vers Trade Republic / Livret A sans relevé en face → reconnu virement_interne
		const isolatedTr = addOperation(db, {
			accountId: bank,
			date: '2026-11-15',
			amountCents: -20_000,
			label: 'VIR SEPA TRADE REPUBLIC',
			type: 'depense',
			categoryOrigin: 'auto',
		});

		recategorizeTransactions(db);

		expect(typeOf(db, manualSave)).toEqual({type: 'depense', categoryId: savings});
		expect(typeOf(db, autoArrival)).toEqual({type: 'virement_interne', categoryId: null});
		expect(typeOf(db, isolatedTr)).toEqual({type: 'virement_interne', categoryId: null});
	});
});

describe('categorizeGroups', () => {
	it('regroupe les dépenses sans catégorie par marchand et applique une règle à tout le groupe', () => {
		const {db} = openDatabase(':memory:');
		ensureReferenceData(db);
		const bank = addAccount(db, 'banque');
		const a = addOperation(db, {accountId: bank, date: '2026-10-03', amountCents: -1250, label: 'CB BOULANGERIE DU PORT 03/10', type: 'depense'});
		const b = addOperation(db, {accountId: bank, date: '2026-11-07', amountCents: -980, label: 'CB BOULANGERIE DU PORT 07/11', type: 'depense'});
		addOperation(db, {accountId: bank, date: '2026-11-08', amountCents: -4500, label: 'CB GARAGE CENTRAL', type: 'depense'});

		const groups = uncategorizedGroups(db);
		expect(groups.map((g) => [g.pattern, g.count, g.totalCents])).toEqual([
			['CB GARAGE CENTRAL', 1, 4500],
			['CB BOULANGERIE DU PORT', 2, 2230],
		]);

		const food = db.select({id: categories.id}).from(categories).where(eq(categories.name, 'Alimentation')).get()?.id ?? ensureCategory(db, {name: 'Alimentation', group: 'besoins'});
		expect(categorizeGroups(db, [{pattern: 'CB BOULANGERIE DU PORT', categoryId: food}])).toEqual({rules: 1, recategorized: 2});
		expect(typeOf(db, a)).toEqual({type: 'depense', categoryId: food});
		expect(typeOf(db, b)).toEqual({type: 'depense', categoryId: food});
		expect(uncategorizedGroups(db).map((g) => g.pattern)).toEqual(['CB GARAGE CENTRAL']);
	});

	it('catégorise un groupe au motif trop court ou générique sans en faire une règle', () => {
		const {db} = openDatabase(':memory:');
		ensureReferenceData(db);
		const bank = addAccount(db, 'banque');
		const a = addOperation(db, {accountId: bank, date: '2026-10-03', amountCents: -1250, label: 'CB', type: 'depense'});
		const food = ensureCategory(db, {name: 'Alimentation', group: 'besoins'});
		const pattern = uncategorizedGroups(db)[0]?.pattern ?? '';

		expect(categorizeGroups(db, [{pattern, categoryId: food}])).toEqual({rules: 0, recategorized: 1});
		expect(typeOf(db, a)).toEqual({type: 'depense', categoryId: food});
		// Une nouvelle opération « CB » n'est pas catégorisée d'office : aucune règle n'a été créée
		const later = addOperation(db, {accountId: bank, date: '2026-11-03', amountCents: -700, label: 'CB', type: 'depense'});
		recategorizeTransactions(db);
		expect(typeOf(db, later)).toEqual({type: 'depense', categoryId: null});
	});
});

describe('isTooGenericPattern', () => {
	it('refuse les motifs sans marchand et accepte un marchand précis', () => {
		expect(['VIR SEPA', 'cb', 'PRLV SEPA', 'Avoir', 'CB PAYPAL'].map(isTooGenericPattern)).toEqual([true, true, true, true, true]);
		expect(['CB GEANT', 'VIR INST MODERNE AUTO', 'PRLV SEPA COFIDIS FRANCE'].map(isTooGenericPattern)).toEqual([false, false, false]);
	});
});

describe('purge des règles génériques', () => {
	it('supprime « AVOIR » et recatégorise ce qu’elle avait classé, sans toucher aux corrections', () => {
		const {db} = openDatabase(':memory:');
		ensureReferenceData(db);
		const charges = ensureCategory(db, {name: 'Charges et factures', group: 'besoins'});
		db.insert(categoryRules).values({pattern: 'AVOIR', categoryId: charges, type: null}).run();
		const bank = addAccount(db, 'banque');
		const auto = addOperation(db, {accountId: bank, date: '2026-11-16', amountCents: -2_150, label: "Avoir SCHWARTZ'S", type: 'depense', categoryId: charges, categoryOrigin: 'auto'});
		const manual = addOperation(db, {accountId: bank, date: '2026-11-17', amountCents: -1_000, label: 'Avoir PRESSING', type: 'depense', categoryId: charges, categoryOrigin: 'utilisateur'});

		recategorizeTransactions(db);

		expect(db.select().from(categoryRules).all()).toHaveLength(0);
		expect(typeOf(db, auto)).toEqual({type: 'depense', categoryId: null});
		expect(typeOf(db, manual)).toEqual({type: 'depense', categoryId: charges});
	});
});

describe('liens automatiques intérêts et dividendes', () => {
	it('associe automatiquement les opérations de type intérêt et dividende à Revenus du patrimoine', () => {
		const {db} = openDatabase(':memory:');
		ensureReferenceData(db);
		const bank = addAccount(db, 'banque');
		const div = addOperation(db, {accountId: bank, date: '2026-11-18', amountCents: 1_500, label: 'DISTRIBUTION PEA', type: 'dividende'});
		const interest = addOperation(db, {accountId: bank, date: '2026-11-19', amountCents: 2_500, label: 'COUPON ANNUEL', type: 'interet'});

		const catId = autoCategoryIdForType(db, 'dividende');
		expect(typeof catId).toBe('number');
		expect(autoCategoryIdForType(db, 'depense', null)).toBeNull();

		recategorizeTransactions(db);
		const patrimony = db
			.select()
			.from(categories)
			.where(eq(categories.name, PATRIMONY_INCOME_CATEGORY.name))
			.get();
		expect(patrimony).toBeDefined();
		expect(typeOf(db, div)).toEqual({type: 'dividende', categoryId: patrimony!.id});
		expect(typeOf(db, interest)).toEqual({type: 'interet', categoryId: patrimony!.id});

		const otherCat = ensureCategory(db, {name: 'Autres revenus', group: 'revenus'});
		expect(autoCategoryIdForType(db, 'dividende', otherCat)).toBe(patrimony!.id);

		const txResource = CRUD_RESOURCES.transactions!;
		// Modifier manuellement la catégorie d'un dividende ou intérêt est interdit
		expect(() => txResource.update!(db, div, {categoryId: otherCat})).toThrow();
		expect(() => txResource.update!(db, interest, {categoryId: null})).toThrow();

		// Basculer une opération en dividende force Revenus du patrimoine
		const plain = addOperation(db, {accountId: bank, date: '2026-11-20', amountCents: 500, label: 'COUPON', type: 'revenu', categoryId: otherCat});
		txResource.update!(db, plain, {type: 'dividende'});
		expect(typeOf(db, plain)).toEqual({type: 'dividende', categoryId: patrimony!.id});

		// Les catégories système protégées sont présentes au démarrage et ne peuvent pas être supprimées ni renommées
		const catResource = CRUD_RESOURCES.categories!;
		expect(typeof catResource.remove).toBe('function');
		const removeCategory = catResource.remove as (database: Db, id: number) => void;
		expect(() => removeCategory(db, patrimony!.id)).toThrow();
		expect(() => catResource.update!(db, patrimony!.id, {name: 'Autre nom'})).toThrow();
		const energies = db.select().from(categories).where(eq(categories.name, 'Énergies')).get();
		const aides = db.select().from(categories).where(eq(categories.name, 'Aides')).get();
		const animaux = db.select().from(categories).where(eq(categories.name, 'Animaux')).get();
		expect(energies).toBeDefined();
		expect(aides).toBeDefined();
		expect(animaux).toMatchObject({name: 'Animaux', group: 'besoins'});
		expect(() => removeCategory(db, energies!.id)).toThrow();
		expect(() => removeCategory(db, aides!.id)).toThrow();
		expect(() => removeCategory(db, animaux!.id)).toThrow();
		expect(db.select().from(categories).all().length).toBeGreaterThanOrEqual(PROTECTED_CATEGORIES.length);
	});
});
