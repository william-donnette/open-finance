import {PATRIMONY_INCOME_CATEGORY, PROTECTED_CATEGORY_NAMES} from '@core/interfaces/finance';
import {openDatabase} from '@server/db/client';
import {accounts, categories, goals, profile} from '@server/db/schema';
import {seedDemo} from '@server/importers/seed-demo';
import {ensureCategory, ensureReferenceData} from '@server/importers/writer';
import {getDebts, getPatrimony} from './analytics';
import {applyMonthBudgetLines, applyTemplateLines, getBudgetTemplateView, resetMonthBudgetToDefault, saveMonthAsDefaultBudget} from './budget-templates';
import {mergeCategory} from './categories';
import {loadFinanceData} from './finance-data';
import {getGains} from './gains';
import {saveValuation} from './valuations';
import {eq} from 'drizzle-orm';
import {DateTime} from 'luxon';

const TODAY = DateTime.fromISO('2026-12-06');

describe('services budgétaires, gains, catégories et valorisations', () => {
	it('génère la démo de façon idempotente et calcule patrimoine, dettes et gains', () => {
		const {db} = openDatabase(':memory:');
		ensureReferenceData(db);
		seedDemo(db, TODAY);
		const accountsAfterFirst = db.select().from(accounts).all().length;
		// Un second appel ne duplique rien
		seedDemo(db, TODAY);
		expect(db.select().from(accounts).all()).toHaveLength(accountsAfterFirst);

		const data = loadFinanceData(db);
		const patrimony = getPatrimony(data, TODAY);
		expect(patrimony.classes.length).toBeGreaterThan(0);
		expect(patrimony.projection.observed.length).toBeGreaterThan(0);

		const debts = getDebts(data, TODAY);
		expect(debts.loans.length).toBe(1);
		expect(debts.totalCents).toBeGreaterThan(0);

		const gains = getGains(db, 2026, TODAY);
		expect(gains.year).toBe(2026);
		expect(gains.months).toHaveLength(12);
	});

	it('gère les budgets types, personnalisations mensuelles et fusions de catégories', () => {
		const {db} = openDatabase(':memory:');
		ensureReferenceData(db);
		const [catA, catB] = db.select().from(categories).all();
		expect(catA && catB).toBeTruthy();
		const idA = catA!.id;
		const idB = catB!.id;

		expect(applyTemplateLines(db, [{categoryId: idA, plannedCents: 45_000}]).saved).toBe(1);
		const template = getBudgetTemplateView(db);
		expect(template.find((line) => line.categoryId === idA)?.plannedCents).toBe(45_000);

		expect(applyMonthBudgetLines(db, '2026-11', [{categoryId: idA, plannedCents: 60_000}]).saved).toBe(1);
		expect(saveMonthAsDefaultBudget(db, '2026-11', TODAY).saved).toBeGreaterThanOrEqual(1);
		expect(getBudgetTemplateView(db).find((line) => line.categoryId === idA)?.plannedCents).toBe(60_000);
		expect(applyMonthBudgetLines(db, '2026-12', [{categoryId: idA, plannedCents: 65_000}]).saved).toBe(1);
		expect(resetMonthBudgetToDefault(db, '2026-12').deleted).toBeGreaterThanOrEqual(1);

		const extra = db.insert(categories).values({name: 'Doublon test', group: catB!.group}).returning().get();
		expect(() => mergeCategory(db, {fromId: extra.id, toId: extra.id})).toThrow();
		expect(() => mergeCategory(db, {fromId: extra.id, toId: idB})).not.toThrow();
		expect(db.select().from(categories).where(eq(categories.id, extra.id)).get()).toBeUndefined();

		const protectedId = ensureCategory(db, PATRIMONY_INCOME_CATEGORY);
		expect(PROTECTED_CATEGORY_NAMES).toContain(PATRIMONY_INCOME_CATEGORY.name);
		expect(() => mergeCategory(db, {fromId: protectedId, toId: idB})).toThrow('catégorie système');
	});

	it('enregistre une valorisation manuelle et demande confirmation au-delà de 20 %', () => {
		const {db} = openDatabase(':memory:');
		ensureReferenceData(db);
		seedDemo(db, TODAY);
		const livret = db.select().from(accounts).all().find((account) => account.name.includes('Livret'));
		expect(livret).toBeDefined();

		const pending = saveValuation(db, {accountId: livret!.id, date: '2026-12-06', value: 50_000, confirm: false}, TODAY);
		expect(pending.status).toBe('a_confirmer');

		const saved = saveValuation(db, {accountId: livret!.id, date: '2026-12-06', value: 50_000, confirm: true}, TODAY);
		expect(saved).toEqual({status: 'enregistre', valueCents: 5_000_000});

		expect(() => saveValuation(db, {accountId: livret!.id, date: '2027-01-01', value: 100}, TODAY)).toThrow();
		expect(() => saveValuation(db, {accountId: 99999, date: '2026-12-06', value: 100}, TODAY)).toThrow();
		expect(db.select().from(profile).all().length).toBeGreaterThanOrEqual(1);
		expect(db.select().from(goals).all().length).toBeGreaterThanOrEqual(1);
	});
});
