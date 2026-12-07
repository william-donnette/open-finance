import {SOURCE_RANK} from '@core/interfaces/finance';
import {openDatabase} from '@server/db/client';
import {accounts, balanceSnapshots, documents, loanSnapshots, loans, transactions} from '@server/db/schema';
import {assetClassIdOf, ensureInstitution, ensureReferenceData} from '@server/importers/writer';
import {DateTime} from 'luxon';
import {recordAssetPurchase, recordAssetSale} from './assets';
import {getAccountDetail, getAssetClassDetail, getLoanDetail} from './details';

const TODAY = DateTime.fromISO('2026-12-06');

describe('services de détail (compte, classe d’actifs, prêt)', () => {
	it('assemble le détail d’un compte avec son historique, ses gains, ses opérations et ses documents', () => {
		const {db} = openDatabase(':memory:');
		ensureReferenceData(db);
		const institutionId = ensureInstitution(db, 'Banque Exemple');
		const accountId = db
			.insert(accounts)
			.values({
				key: 'livret-detail',
				name: 'Livret A',
				institutionId,
				assetClassId: assetClassIdOf(db, 'livrets'),
				envelope: 'livret',
				annualRate: 0.03,
				iban: 'FR7600000000000000000000001',
			})
			.returning({id: accounts.id})
			.get().id;
		const docId = db
			.insert(documents)
			.values({
				sha256: 'doc-detail-1',
				fileName: 'livret-2026-11.pdf',
				mimeType: 'application/pdf',
				sizeBytes: 120,
				storedPath: 'releve_epargne/2026/doc-1.pdf',
				type: 'releve_epargne',
				status: 'integre',
				institution: 'Banque Exemple',
				accountId,
				periodStart: '2026-11-01',
				periodEnd: '2026-11-30',
			})
			.returning({id: documents.id})
			.get().id;
		db.insert(balanceSnapshots)
			.values([
				{accountId, date: '2026-10-31', valueCents: 100_000, source: 'document:releve_epargne', sourceRank: SOURCE_RANK.document, sourceId: 'b1'},
				{accountId, date: '2026-11-30', valueCents: 102_500, documentId: docId, source: 'document:releve_epargne', sourceRank: SOURCE_RANK.document, sourceId: 'b2'},
			])
			.run();
		db.insert(transactions)
			.values({
				accountId,
				date: '2026-11-30',
				amountCents: 2_500,
				label: 'INTERETS LIVRET A',
				type: 'interet',
				documentId: docId,
				source: 'document:releve_epargne',
				sourceRank: SOURCE_RANK.document,
				sourceId: 'tx1',
			})
			.run();

		const detail = getAccountDetail(db, accountId, 12, TODAY);
		expect(detail.account.balanceCents).toBe(102_500);
		expect(detail.annualRate).toBe(0.03);
		expect(detail.iban).toBe('FR7600000000000000000000001');
		expect(detail.balanceHistory.map((p) => p.date)).toEqual(['2026-10-31', '2026-11-30']);
		expect(detail.gainsTotalCents).toBe(2_500);
		expect(detail.gains[0]?.kind).toBe('interets');
		expect(detail.transactions).toHaveLength(1);
		expect(detail.documents.map((d) => d.fileName)).toEqual(['livret-2026-11.pdf']);

		const cls = getAssetClassDetail(db, 'livrets', TODAY);
		expect(cls.nonInvested).toBe(false);
		expect(cls.accounts).toHaveLength(1);
		expect(cls.accounts[0]?.shareInClass).toBe(1);
		expect(cls.evolution.map((m) => [m.month, m.valueCents])).toEqual([
			['2026-10', 100_000],
			['2026-11', 102_500],
		]);
	});

	it('assemble le détail d’un prêt avec son échéancier et son capital remboursé', () => {
		const {db} = openDatabase(':memory:');
		ensureReferenceData(db);
		const loanId = db
			.insert(loans)
			.values({key: 'pret-detail', name: 'Prêt Auto', monthlyPaymentCents: 10_000, annualRate: 0})
			.returning({id: loans.id})
			.get().id;
		db.insert(loanSnapshots)
			.values([
				{loanId, date: '2026-10-10', outstandingCents: 30_000, projection: true, source: 'document:pret', sourceRank: 0, sourceId: 'l1'},
				{loanId, date: '2026-11-10', outstandingCents: 20_000, projection: true, source: 'document:pret', sourceRank: 0, sourceId: 'l2'},
				{loanId, date: '2026-12-10', outstandingCents: 10_000, projection: true, source: 'document:pret', sourceRank: 0, sourceId: 'l3'},
				{loanId, date: '2027-01-10', outstandingCents: 0, projection: true, source: 'document:pret', sourceRank: 0, sourceId: 'l4'},
			])
			.run();

		const detail = getLoanDetail(db, loanId, TODAY);
		expect(detail.loan.outstandingCents).toBe(20_000);
		expect(detail.initialCents).toBe(30_000);
		expect(detail.repaidCents).toBe(10_000);
		expect(detail.paidCount).toBe(2);
		expect(detail.remainingCount).toBe(2);
		expect(detail.schedule).toHaveLength(4);
	});

	it('enregistre la cession et la reprise d’un bien et calcule sa plus ou moins-value', () => {
		const {db} = openDatabase(':memory:');
		ensureReferenceData(db);
		const institutionId = ensureInstitution(db, 'Banque');
		const bankId = db
			.insert(accounts)
			.values({key: 'lcl', name: 'Compte courant', institutionId, assetClassId: assetClassIdOf(db, 'comptes_courants'), envelope: 'courant'})
			.returning({id: accounts.id})
			.get().id;
		const [tx208Id, txClioId] = db
			.insert(transactions)
			.values([
				{accountId: bankId, date: '2022-06-09', amountCents: -503_500, label: 'Achat 208', type: 'depense', source: 'document:releve_compte', sourceRank: 0, sourceId: 'a208'},
				{accountId: bankId, date: '2025-11-07', amountCents: -370_000, label: 'Achat Clio IV', type: 'depense', source: 'document:releve_compte', sourceRank: 0, sourceId: 'aclio'},
			])
			.returning({id: transactions.id})
			.all()
			.map((row) => row.id);

		const id208 = recordAssetPurchase(db, {transactionId: tx208Id, name: 'Peugeot 208', assetClass: 'vehicules'}).accountId;
		const idClio = recordAssetPurchase(db, {transactionId: txClioId, name: 'Clio IV', assetClass: 'vehicules', value: 6530}).accountId;

		const sale = recordAssetSale(db, {accountId: id208, mode: 'reprise', targetAssetAccountId: idClio, date: '2025-11-07', amount: 2830});
		expect(sale).toEqual({accountId: id208, proceedsCents: 283_000, active: false});

		const detail208 = getAccountDetail(db, id208, 12, TODAY);
		expect(detail208.active).toBe(false);
		expect(detail208.account.balanceCents).toBe(0);
		expect(detail208.assetSummary).toEqual({acquisitionCents: 503_500, proceedsCents: 283_000, gainCents: -220_500, sold: true});

		const detailClio = getAccountDetail(db, idClio, 12, TODAY);
		expect(detailClio.assetSummary).toEqual({acquisitionCents: 653_000, proceedsCents: 0, gainCents: 0, sold: false});
	});
});
