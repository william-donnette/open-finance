import {openDatabase, type Db} from '@server/db/client';
import {accounts, documents} from '@server/db/schema';
import {runChecks} from '@server/checks/run-checks';
import {assetClassIdOf, ensureInstitution, ensureReferenceData} from '@server/importers/writer';
import {DateTime} from 'luxon';
import {getDataHealth, getHealthSummary} from './health';

const createAccount = (db: Db, {key, name, assetClass, manual = false}: {key: string; name: string; assetClass: string; manual?: boolean}): number =>
	db
		.insert(accounts)
		.values({
			key,
			name,
			institutionId: ensureInstitution(db, 'Banque Test'),
			assetClassId: assetClassIdOf(db, assetClass),
			envelope: assetClass === 'vehicules' ? 'bien' : 'courant',
			manual,
		})
		.returning({id: accounts.id})
		.get().id;

const insertDoc = (
	db: Db,
	{
		sha256,
		fileName,
		accountId = null,
		periodStart = null,
		periodEnd = null,
		status = 'integre',
		controlStatus = 'verifie',
		error = null,
	}: {
		sha256: string;
		fileName: string;
		accountId?: number | null;
		periodStart?: string | null;
		periodEnd?: string | null;
		status?: string;
		controlStatus?: string | null;
		error?: string | null;
	}
): void => {
	db.insert(documents)
		.values({
			sha256,
			fileName,
			mimeType: 'application/pdf',
			sizeBytes: 100,
			storedPath: `releve_compte/2026/${sha256}.pdf`,
			type: 'releve_compte',
			status,
			controlStatus,
			accountId,
			periodStart,
			periodEnd,
			error,
		})
		.run();
};

describe('health documentary coverage', () => {
	const today = DateTime.fromISO('2026-05-15');

	it('renvoie vert quand tous les mois précédents sont couverts et aucun document ne nécessite d’action', () => {
		const {db} = openDatabase(':memory:');
		ensureReferenceData(db);
		const checking = createAccount(db, {key: 'cc', name: 'Compte courant', assetClass: 'comptes_courants'});
		const car = createAccount(db, {key: 'voiture', name: 'Voiture', assetClass: 'vehicules', manual: true});
		insertDoc(db, {sha256: 'd1', fileName: 'jan.pdf', accountId: checking, periodStart: '2026-03-01', periodEnd: '2026-03-31'});
		insertDoc(db, {sha256: 'd2', fileName: 'avr.pdf', accountId: checking, periodStart: '2026-04-01', periodEnd: '2026-04-30'});

		const health = getDataHealth(db, today);
		expect(health.level).toBe('vert');
		expect(health.pendingDocuments).toHaveLength(0);
		expect(health.coverage.find((c) => c.accountId === checking)).toMatchObject({
			documentCount: 2,
			unverifiedCount: 0,
			periods: [{from: '2026-03', to: '2026-04', documents: 2}],
			missingMonths: [],
		});
		expect(health.coverage.find((c) => c.accountId === car)).toMatchObject({
			manual: true,
			estimated: true,
			missingMonths: [],
		});
	});

	it('détecte les mois sans relevé et les documents à vérifier (niveau orange) puis en erreur (niveau rouge)', () => {
		const {db} = openDatabase(':memory:');
		ensureReferenceData(db);
		const checking = createAccount(db, {key: 'cc', name: 'Compte courant', assetClass: 'comptes_courants'});
		insertDoc(db, {sha256: 'd1', fileName: 'jan.pdf', accountId: checking, periodStart: '2026-01-01', periodEnd: '2026-01-31'});
		insertDoc(db, {sha256: 'd2', fileName: 'mar.pdf', accountId: checking, periodStart: '2026-03-01', periodEnd: '2026-03-31', controlStatus: 'ecart'});
		insertDoc(db, {sha256: 'd3', fileName: 'avr.pdf', accountId: checking, periodStart: '2026-04-01', periodEnd: '2026-04-30', status: 'a_verifier', controlStatus: 'ecart'});

		runChecks(db, today);
		const orange = getDataHealth(db, today);
		expect(orange.level).toBe('orange');
		expect(orange.summary).toMatchObject({total: 3, integrated: 2, verified: 1, toReview: 1, errors: 0});
		expect(orange.pendingDocuments).toHaveLength(1);
		expect(orange.coverage[0]).toMatchObject({
			missingMonths: ['2026-02', '2026-04'],
			unverifiedCount: 1,
		});
		expect(getHealthSummary(db, today)).toMatchObject({
			level: 'orange',
			documentsToReview: 1,
			documentsInError: 0,
			missingPeriods: 2,
		});

		insertDoc(db, {sha256: 'd4', fileName: 'scan.pdf', status: 'erreur', controlStatus: null, error: 'PDF scanné sans texte'});
		runChecks(db, today);
		const red = getDataHealth(db, today);
		expect(red.level).toBe('rouge');
		expect(red.pendingDocuments[0]?.fileName).toBe('scan.pdf');
		expect(red.summary.errors).toBe(1);
	});
});
