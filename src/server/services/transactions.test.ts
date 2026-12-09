import {SOURCE_RANK} from '@core/interfaces/finance';
import {openDatabase} from '@server/db/client';
import {accounts, transactions} from '@server/db/schema';
import {CRUD_RESOURCES} from '@server/http/resources';
import {assetClassIdOf, ensureCategory, ensureInstitution, ensureReferenceData, upsertBalance, emptyReport} from '@server/importers/writer';
import {eq} from 'drizzle-orm';
import {linkTransactionsToAsset} from './assets';
import {createGoal, updateGoal} from './goals-write';
import {getTransactionsView} from './transactions';

describe('getTransactionsView', () => {
	it('pagine, trie et filtre côté serveur tout en calculant les totaux sur toute la sélection', () => {
		const {db} = openDatabase(':memory:');
		ensureReferenceData(db);
		const accountId = db
			.insert(accounts)
			.values({
				key: 'cc-test',
				name: 'Compte courant',
				institutionId: ensureInstitution(db, 'Banque'),
				assetClassId: assetClassIdOf(db, 'comptes_courants'),
				envelope: 'courant',
			})
			.returning({id: accounts.id})
			.get().id;
		const foodId = ensureCategory(db, {name: 'Alimentation', group: 'besoins'});
		const salaryId = ensureCategory(db, {name: 'Salaire', group: 'revenus'});

		db.insert(transactions)
			.values([
				{accountId, date: '2026-10-01', amountCents: 200_000, label: 'SALAIRE', type: 'revenu', categoryId: salaryId, source: 'saisie', sourceRank: SOURCE_RANK.saisie, sourceId: 't1'},
				{accountId, date: '2026-10-02', amountCents: -5_000, label: 'COURSES A', type: 'depense', categoryId: foodId, source: 'saisie', sourceRank: SOURCE_RANK.saisie, sourceId: 't2'},
				{accountId, date: '2026-10-03', amountCents: -3_000, label: 'COURSES B', type: 'depense', categoryId: foodId, source: 'saisie', sourceRank: SOURCE_RANK.saisie, sourceId: 't3'},
				{accountId, date: '2026-10-04', amountCents: -2_000, label: 'COURSES C', type: 'depense', categoryId: foodId, source: 'saisie', sourceRank: SOURCE_RANK.saisie, sourceId: 't4'},
			])
			.run();

		// Page 2 (2 par page) : on accède bien aux lignes 3 et 4 tout en gardant les totaux des 4 lignes
		const page2 = getTransactionsView(db, {limit: 2, offset: 2, sortField: 'date', sortOrder: 'desc'});
		expect(page2.total).toBe(4);
		expect(page2.items.map((item) => item.label)).toEqual(['COURSES A', 'SALAIRE']);
		expect(page2.inflowsCents).toBe(200_000);
		expect(page2.outflowsCents).toBe(10_000);
		expect(page2.expensesByCategory).toEqual([{name: 'Alimentation', amountCents: 10_000}]);

		// Filtre serveur par rôle budgétaire + tri par montant croissant
		const onlyExpenses = getTransactionsView(db, {budgetRoles: ['depense'], sortField: 'amount', sortOrder: 'asc', limit: 2, offset: 0});
		expect(onlyExpenses.total).toBe(3);
		expect(onlyExpenses.items.map((item) => item.label)).toEqual(['COURSES A', 'COURSES B']);
	});

	it('rattache une sortie existante à un bien patrimonial et la passe en virement interne', () => {
		const {db} = openDatabase(':memory:');
		ensureReferenceData(db);
		const ccId = db
			.insert(accounts)
			.values({
				key: 'cc-asset',
				name: 'Compte courant',
				institutionId: ensureInstitution(db, 'Banque'),
				assetClassId: assetClassIdOf(db, 'comptes_courants'),
				envelope: 'courant',
			})
			.returning({id: accounts.id})
			.get().id;
		const carId = db
			.insert(accounts)
			.values({
				key: 'bien-clio',
				name: 'Clio IV',
				institutionId: ensureInstitution(db, 'Clio IV'),
				assetClassId: assetClassIdOf(db, 'vehicules'),
				envelope: 'bien',
				manual: true,
			})
			.returning({id: accounts.id})
			.get().id;
		upsertBalance(db, emptyReport(), {accountId: carId, date: '2025-11-01', valueCents: 653_000, source: {label: 'saisie', kind: 'saisie'}});
		const transportId = ensureCategory(db, {name: 'Transports', group: 'besoins'});
		const txId = db
			.insert(transactions)
			.values({
				accountId: ccId,
				date: '2025-11-07',
				amountCents: -370_000,
				label: 'VIR INST Moderne Auto',
				type: 'depense',
				categoryId: transportId,
				source: 'saisie',
				sourceRank: SOURCE_RANK.saisie,
				sourceId: 'car-buy-1',
			})
			.returning({id: transactions.id})
			.get().id;

		expect(linkTransactionsToAsset(db, {transactionIds: [txId], assetAccountId: carId})).toEqual({
			updated: 1,
			assetAccountId: carId,
		});
		const row = getTransactionsView(db).items[0];
		expect(row).toMatchObject({type: 'virement_interne', categoryId: null, assetAccountId: carId, assetAccountName: 'Clio IV'});
	});

	it('prédit les futures échéances récurrentes du mois en cours avec date, compte et filtres', () => {
		const {db} = openDatabase(':memory:');
		ensureReferenceData(db);
		const lclId = db
			.insert(accounts)
			.values({
				key: 'cc-lcl',
				name: 'LCL Compte de dépôt',
				institutionId: ensureInstitution(db, 'LCL'),
				assetClassId: assetClassIdOf(db, 'comptes_courants'),
				envelope: 'courant',
			})
			.returning({id: accounts.id})
			.get().id;
		const boursoId = db
			.insert(accounts)
			.values({
				key: 'cc-bourso',
				name: 'BoursoBank',
				institutionId: ensureInstitution(db, 'BoursoBank'),
				assetClassId: assetClassIdOf(db, 'comptes_courants'),
				envelope: 'courant',
			})
			.returning({id: accounts.id})
			.get().id;
		const sportId = ensureCategory(db, {name: 'Sport', group: 'envies'});

		db.insert(transactions)
			.values([
				// Mensuel sur LCL : ~25 du mois → prévue le 25/12/2026
				{accountId: lclId, date: '2026-09-25', amountCents: -2499, label: 'PRLV SEPA BASIC FIT FRANCE · REF:1', type: 'depense', categoryId: sportId, source: 'saisie', sourceRank: SOURCE_RANK.saisie, sourceId: 'bf-1'},
				{accountId: lclId, date: '2026-10-25', amountCents: -2499, label: 'PRLV SEPA BASIC FIT FRANCE · REF:2', type: 'depense', categoryId: sportId, source: 'saisie', sourceRank: SOURCE_RANK.saisie, sourceId: 'bf-2'},
				{accountId: lclId, date: '2026-11-25', amountCents: -2499, label: 'PRLV SEPA BASIC FIT FRANCE · REF:3', type: 'depense', categoryId: sportId, source: 'saisie', sourceRank: SOURCE_RANK.saisie, sourceId: 'bf-3'},
				// Mensuel sur BoursoBank déjà passé ce mois-ci (05/12) → plus dans les futures du 08/12
				{accountId: boursoId, date: '2026-09-05', amountCents: -799, label: 'PRLV SEPA YOUPRICE', type: 'depense', categoryId: null, source: 'saisie', sourceRank: SOURCE_RANK.saisie, sourceId: 'yp-1'},
				{accountId: boursoId, date: '2026-10-05', amountCents: -799, label: 'PRLV SEPA YOUPRICE', type: 'depense', categoryId: null, source: 'saisie', sourceRank: SOURCE_RANK.saisie, sourceId: 'yp-2'},
				{accountId: boursoId, date: '2026-11-05', amountCents: -799, label: 'PRLV SEPA YOUPRICE', type: 'depense', categoryId: null, source: 'saisie', sourceRank: SOURCE_RANK.saisie, sourceId: 'yp-3'},
			])
			.run();

		const view = getTransactionsView(db, {today: '2026-12-08'});
		expect(view.upcomingRecurring).toEqual([
			{
				key: 'PRLV SEPA BASIC FIT FRANCE',
				accountId: lclId,
				accountName: 'LCL Compte de dépôt',
				date: '2026-12-26',
				amountCents: -2499,
				label: 'PRLV SEPA BASIC FIT FRANCE',
				categoryId: sportId,
				categoryName: 'Sport',
				type: 'depense',
				budgetRole: 'depense',
				cadence: 'mensuel',
			},
		]);
		// Les totaux réalisés n'incluent pas la future transaction prévue
		expect(view.outflowsCents).toBe(2499 * 3 + 799 * 3);
		// Le filtre par compte filtre aussi les futures récurrentes
		expect(getTransactionsView(db, {today: '2026-12-08', accountId: boursoId}).upcomingRecurring).toEqual([]);
	});

	it('applique et verrouille la catégorie d’un projet sur les transactions liées', () => {
		const {db} = openDatabase(':memory:');
		ensureReferenceData(db);
		const accountId = db
			.insert(accounts)
			.values({
				key: 'cc-goal',
				name: 'Compte courant',
				institutionId: ensureInstitution(db, 'Banque'),
				assetClassId: assetClassIdOf(db, 'comptes_courants'),
				envelope: 'courant',
			})
			.returning({id: accounts.id})
			.get().id;
		const travelId = ensureCategory(db, {name: 'Voyages', group: 'envies'});
		const foodId = ensureCategory(db, {name: 'Alimentation', group: 'besoins'});

		const goal = createGoal(db, {name: 'Japon 2027', type: 'achat', targetCents: 300_000, targetDate: '2027-05'});
		const txA = db
			.insert(transactions)
			.values({
				accountId,
				date: '2026-11-01',
				amountCents: -80_000,
				label: 'VOL TOKYO',
				type: 'depense',
				categoryId: foodId,
				goalId: goal.id,
				source: 'saisie',
				sourceRank: SOURCE_RANK.saisie,
				sourceId: 'goal-tx-a',
			})
			.returning({id: transactions.id})
			.get().id;

		// Affecter une catégorie au projet passe les opérations liées en type « projet » et met à jour leur catégorie
		updateGoal(db, goal.id, {categoryId: travelId});
		expect(db.select({categoryId: transactions.categoryId, type: transactions.type}).from(transactions).where(eq(transactions.id, txA)).get()).toEqual({
			categoryId: travelId,
			type: 'projet',
		});

		const txResource = CRUD_RESOURCES.transactions!;
		// Une nouvelle transaction liée à ce projet passe en type « projet » et prend automatiquement sa catégorie
		const created = txResource.create!(db, {
			accountId,
			date: '2026-11-02',
			amountCents: -12_000,
			label: 'HOTEL KYOTO',
			type: 'depense',
			categoryId: foodId,
			goalId: goal.id,
		}) as {id: number; categoryId: number | null; type: string};
		expect(created.categoryId).toBe(travelId);
		expect(created.type).toBe('projet');

		// Modifier manuellement la catégorie d'une transaction liée au projet est refusé
		expect(() => txResource.update!(db, created.id, {categoryId: foodId})).toThrow();

		const view = getTransactionsView(db, {goalId: goal.id});
		expect(view.items.every((item) => item.categoryId === travelId && item.type === 'projet' && item.budgetRole === 'depense' && item.goalCategoryLocked)).toBe(true);
		// Les opérations en projet restent comptées comme des dépenses dans le budget de la sélection, tout en ayant leur propre part dans la répartition
		expect(view.outflowsCents).toBe(92_000);
		expect(view.breakdown.find((b) => b.key === 'projet')).toEqual({key: 'projet', count: 2, amountCents: 92_000});
	});
});
