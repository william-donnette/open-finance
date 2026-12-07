import {openDatabase} from '@server/db/client';
import {accounts, goals, transactions} from '@server/db/schema';
import {seedDemo} from '@server/importers/seed-demo';
import {ensureReferenceData} from '@server/importers/writer';
import {currentSchemaVersion, decrypt, encrypt, exportData} from './backup';
import {exportAllToCsv, importAllFromCsv} from './csv-export';
import {DateTime} from 'luxon';

const TODAY = DateTime.fromISO('2026-12-06');

describe('sauvegarde chiffrée et export/import CSV', () => {
	it('chiffre et déchiffre une archive et rejette une mauvaise phrase de passe', () => {
		const payload = Buffer.from('données confidentielles open-finance', 'utf8');
		const archive = encrypt(payload, 'phrase-secrete-suffisamment-longue');

		expect(decrypt(archive, 'phrase-secrete-suffisamment-longue').toString('utf8')).toBe(
			'données confidentielles open-finance'
		);
		expect(() => decrypt(archive, 'mauvaise-phrase')).toThrow();
		expect(() => decrypt(Buffer.from('invalide'), 'phrase-secrete-suffisamment-longue')).toThrow(
			'pas une sauvegarde Open Finance'
		);
	});

	it('exporte et réimporte toutes les tables en CSV sans perte', () => {
		const {db: sourceDb} = openDatabase(':memory:');
		ensureReferenceData(sourceDb);
		seedDemo(sourceDb, TODAY);

		const exported = exportAllToCsv(sourceDb);
		expect(exported.csv).toContain('[SECTION:profil]');
		expect(exported.csv).toContain('[SECTION:comptes]');
		expect(exported.totalRows).toBeGreaterThan(50);

		const snapshot = exportData(sourceDb);
		expect(snapshot.schema_version).toBe(currentSchemaVersion());
		expect(snapshot.tables.accounts?.length).toBeGreaterThan(0);

		const {db: dryTarget} = openDatabase(':memory:');
		ensureReferenceData(dryTarget);
		const dry = importAllFromCsv(dryTarget, exported.csv, {dryRun: true});
		expect(dry.dryRun).toBe(true);
		expect(dry.imported).toBeGreaterThan(50);
		expect(dryTarget.select().from(accounts).all()).toHaveLength(0);

		const {db: targetDb} = openDatabase(':memory:');
		ensureReferenceData(targetDb);
		const applied = importAllFromCsv(targetDb, exported.csv, {replace: true});
		expect(applied.imported).toBeGreaterThan(50);
		expect(targetDb.select().from(accounts).all()).toHaveLength(sourceDb.select().from(accounts).all().length);
		expect(targetDb.select().from(transactions).all()).toHaveLength(sourceDb.select().from(transactions).all().length);
		expect(targetDb.select().from(goals).all()).toHaveLength(sourceDb.select().from(goals).all().length);

		expect(() => importAllFromCsv(targetDb, 'texte sans section')).toThrow('aucune section');
	});
});
