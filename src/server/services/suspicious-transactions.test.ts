import {SOURCE_RANK} from '@core/interfaces/finance';
import {runChecks} from '@server/checks/run-checks';
import {openDatabase} from '@server/db/client';
import {accounts, dataAlerts, transactions} from '@server/db/schema';
import {assetClassIdOf, ensureCategory, ensureInstitution, ensureReferenceData} from '@server/importers/writer';
import {eq} from 'drizzle-orm';
import {DateTime} from 'luxon';
import {getSuspiciousTransactions, reviewSuspiciousTransaction} from './suspicious-transactions';

const TODAY = DateTime.fromISO('2026-12-08');

describe('transactions suspectes à vérifier', () => {
	it('combine détections auto, signalement manuel, validation et reclassement', () => {
		const {db} = openDatabase(':memory:');
		ensureReferenceData(db);
		const ccId = db
			.insert(accounts)
			.values({
				key: 'cc-test',
				name: 'LCL Compte de dépôt',
				institutionId: ensureInstitution(db, 'LCL'),
				assetClassId: assetClassIdOf(db, 'comptes_courants'),
				envelope: 'courant',
			})
			.returning({id: accounts.id})
			.get().id;
		const catId = ensureCategory(db, {name: 'Alimentation', group: 'besoins'});

		const inserted = db
			.insert(transactions)
			.values([
				{accountId: ccId, date: '2026-12-01', amountCents: -2_500, label: 'CARREFOUR', type: 'depense', categoryId: catId, source: 'saisie', sourceRank: SOURCE_RANK.saisie, sourceId: 's1'},
				{accountId: ccId, date: '2026-12-02', amountCents: -2_500, label: 'CARREFOUR', type: 'depense', categoryId: catId, quarantined: true, source: 'saisie', sourceRank: SOURCE_RANK.saisie, sourceId: 's2'},
				{accountId: ccId, date: '2026-12-03', amountCents: -30_000, label: 'VIR INST TIERS', type: 'depense', categoryId: null, source: 'saisie', sourceRank: SOURCE_RANK.saisie, sourceId: 's3'},
			])
			.returning()
			.all();

		const [normal, dup, transfer] = inserted;
		const initial = getSuspiciousTransactions(db, TODAY);
		expect(initial.pendingCount).toBe(2);
		expect(initial.duplicateCount).toBe(1);
		expect(initial.flaggableTransactions.map((t) => t.id)).toContain(normal!.id);

		// Signalement manuel
		reviewSuspiciousTransaction(db, {action: 'flag', transactionId: normal!.id, note: 'Montant à contrôler'});
		// Ne disparaît pas lors de runChecks
		runChecks(db, TODAY);
		const afterFlag = getSuspiciousTransactions(db, TODAY);
		expect(afterFlag.pendingCount).toBe(3);
		expect(afterFlag.items.find((i) => i.id === normal!.id)?.note).toBe('Montant à contrôler');

		// Vérifier un doublon le sort de quarantaine et empêche quarantineDuplicates de le remettre
		reviewSuspiciousTransaction(db, {action: 'verify', transactionId: dup!.id});
		runChecks(db, TODAY);
		expect(db.select().from(transactions).where(eq(transactions.id, dup!.id)).get()?.quarantined).toBe(false);
		expect(getSuspiciousTransactions(db, TODAY).verifiedCount).toBe(1);

		// Reclasser en virement interne retire l'alerte
		reviewSuspiciousTransaction(db, {action: 'mark_transfer', transactionId: transfer!.id});
		expect(db.select().from(transactions).where(eq(transactions.id, transfer!.id)).get()?.type).toBe('virement_interne');
		expect(getSuspiciousTransactions(db, TODAY).items.find((i) => i.id === transfer!.id)).toBeUndefined();
		expect(db.select().from(dataAlerts).where(eq(dataAlerts.key, `manual_suspect:${normal!.id}`)).get()?.status).toBe('ouverte');
	});
});
