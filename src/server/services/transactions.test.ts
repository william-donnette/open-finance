import {SOURCE_RANK} from '@core/interfaces/finance';
import {openDatabase} from '@server/db/client';
import {accounts, transactions} from '@server/db/schema';
import {assetClassIdOf, ensureCategory, ensureInstitution, ensureReferenceData, upsertBalance, emptyReport} from '@server/importers/writer';
import {linkTransactionsToAsset} from './assets';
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
});
