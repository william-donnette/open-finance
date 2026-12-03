import 'server-only';
import {closeDb, getDbHandle, type Db} from '@server/db/client';
import * as schema from '@server/db/schema';
import {BACKUP_DIR, DATA_DIR, DATABASE_PATH, readBackupPassphrase} from '@server/env';
import {createCipheriv, createDecipheriv, randomBytes, scryptSync} from 'node:crypto';
import {cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {DateTime} from 'luxon';
import * as tar from 'tar';
import type {SQLiteTable} from 'drizzle-orm/sqlite-core';

/**
 * Sauvegarde : archive `open-finance-AAAA-MM-JJ.ofbak` = tar.gz chiffré en AES-256-GCM (clé dérivée de la phrase
 * de passe par scrypt). Contenu : copie cohérente de la base (API de sauvegarde SQLite, jamais une copie du fichier
 * en cours d'écriture), `import/`, `.env`, `reports/` et un export JSON complet avec `schema_version`.
 * Format de l'en-tête : `OFBAK1` | sel (16 o) | IV (12 o) | tag (16 o) | données chiffrées.
 */

const MAGIC = Buffer.from('OFBAK1');
const SALT_LENGTH = 16;
const IV_LENGTH = 12;
const TAG_LENGTH = 16;

/** Tables dans l'ordre d'insertion (clés étrangères respectées). */
const TABLES: ReadonlyArray<[string, SQLiteTable]> = [
	['institutions', schema.institutions],
	['asset_classes', schema.assetClasses],
	['accounts', schema.accounts],
	['loans', schema.loans],
	['loan_snapshots', schema.loanSnapshots],
	['balance_snapshots', schema.balanceSnapshots],
	['performance_snapshots', schema.performanceSnapshots],
	['control_values', schema.controlValues],
	['categories', schema.categories],
	['transactions', schema.transactions],
	['budget_plans', schema.budgetPlans],
	['budget_templates', schema.budgetTemplates],
	['budget_actuals', schema.budgetActuals],
	['monthly_summaries', schema.monthlySummaries],
	['goals', schema.goals],
	['profile', schema.profile],
	['chat_messages', schema.chatMessages],
	['data_alerts', schema.dataAlerts],
	['sync_runs', schema.syncRuns],
	['monthly_reports', schema.monthlyReports],
	['bank_connections', schema.bankConnections],
	['account_links', schema.accountLinks],
];

/** Version de schéma : nombre de migrations Drizzle appliquées par ce code. */
export const currentSchemaVersion = (): number => {
	const journal = path.resolve(process.env.MIGRATIONS_DIR ?? './drizzle', 'meta', '_journal.json');
	// _journal.json : fichier généré par drizzle-kit
	const content = JSON.parse(readFileSync(journal, 'utf8')) as {entries: Array<unknown>};
	return content.entries.length;
};

const requirePassphrase = (passphrase: string | undefined): string => {
	const value = passphrase ?? readBackupPassphrase();
	if (!value || value.length < 12) {
		throw new Error('Phrase de passe de sauvegarde absente ou trop courte (12 caractères minimum) : BACKUP_PASSPHRASE ou --passphrase.');
	}
	return value;
};

const deriveKey = (passphrase: string, salt: Buffer): Buffer => scryptSync(passphrase, salt, 32, {N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024});

export const encrypt = (plain: Buffer, passphrase: string): Buffer => {
	const salt = randomBytes(SALT_LENGTH);
	const iv = randomBytes(IV_LENGTH);
	const cipher = createCipheriv('aes-256-gcm', deriveKey(passphrase, salt), iv);
	const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
	return Buffer.concat([MAGIC, salt, iv, cipher.getAuthTag(), encrypted]);
};

export const decrypt = (archive: Buffer, passphrase: string): Buffer => {
	if (!archive.subarray(0, MAGIC.length).equals(MAGIC)) {
		throw new Error("Ce fichier n'est pas une sauvegarde Open Finance.");
	}
	let offset = MAGIC.length;
	const salt = archive.subarray(offset, (offset += SALT_LENGTH));
	const iv = archive.subarray(offset, (offset += IV_LENGTH));
	const tag = archive.subarray(offset, (offset += TAG_LENGTH));
	const decipher = createDecipheriv('aes-256-gcm', deriveKey(passphrase, salt), iv);
	decipher.setAuthTag(tag);
	try {
		return Buffer.concat([decipher.update(archive.subarray(offset)), decipher.final()]);
	} catch {
		throw new Error('Phrase de passe incorrecte ou archive corrompue.');
	}
};

/** Export JSON complet, lisible sans l'application. */
export const exportData = (db: Db): {schema_version: number; exported_at: string; tables: Record<string, Array<unknown>>} => ({
	schema_version: currentSchemaVersion(),
	exported_at: new Date().toISOString(),
	tables: Object.fromEntries(TABLES.map(([name, table]) => [name, db.select().from(table).all()])),
});

export const exportJson = (db: Db, destination?: string): string => {
	const file = path.resolve(destination ?? path.join(BACKUP_DIR, `open-finance-${DateTime.now().toISODate()}.json`));
	mkdirSync(path.dirname(file), {recursive: true});
	writeFileSync(file, JSON.stringify(exportData(db), null, 2), 'utf8');
	return file;
};

/** Remplace toutes les données par celles d'un export JSON de même version de schéma. */
export const importJson = (db: Db, file: string): void => {
	// Export produit par exportData : structure connue
	const content = JSON.parse(readFileSync(file, 'utf8')) as {schema_version: number; tables: Record<string, Array<Record<string, unknown>>>};
	if (content.schema_version !== currentSchemaVersion()) {
		throw new Error(`Export en version de schéma ${content.schema_version}, application en ${currentSchemaVersion()} : restaurez une sauvegarde complète.`);
	}
	db.transaction((tx) => {
		for (const [, table] of [...TABLES].reverse()) {
			tx.delete(table).run();
		}
		for (const [name, table] of TABLES) {
			for (const row of content.tables[name] ?? []) {
				tx.insert(table).values(row).run();
			}
		}
	});
};

/** Crée une sauvegarde chiffrée et renvoie son chemin. */
export const createBackup = async ({passphrase, destination}: {passphrase?: string; destination?: string} = {}): Promise<string> => {
	const secret = requirePassphrase(passphrase);
	const {sqlite, db} = getDbHandle();
	const staging = mkdtempSync(path.join(tmpdir(), 'open-finance-backup-'));
	try {
		await sqlite.backup(path.join(staging, 'open-finance.db'));
		writeFileSync(path.join(staging, 'export.json'), JSON.stringify(exportData(db)), 'utf8');
		for (const entry of ['import', 'reports', '.env']) {
			const source = path.join(DATA_DIR, entry);
			if (existsSync(source)) {
				cpSync(source, path.join(staging, entry), {recursive: true});
			}
		}
		const tarball = path.join(staging, '..', `${path.basename(staging)}.tgz`);
		await tar.c({gzip: true, file: tarball, cwd: staging}, readdirSync(staging));
		const directory = path.resolve(destination ?? BACKUP_DIR);
		mkdirSync(directory, {recursive: true});
		const file = path.join(directory, `open-finance-${DateTime.now().toFormat('yyyy-MM-dd-HHmmss')}.ofbak`);
		writeFileSync(file, encrypt(readFileSync(tarball), secret));
		unlinkSync(tarball);
		return file;
	} finally {
		rmSync(staging, {recursive: true, force: true});
	}
};

/**
 * Restaure une sauvegarde : déchiffre, vérifie `schema_version` (une archive plus récente que le code est refusée ;
 * plus ancienne, ses migrations manquantes s'appliquent à la réouverture), puis remplace la base et les fichiers.
 */
export const restoreBackup = async ({archive, passphrase}: {archive: string; passphrase?: string}): Promise<void> => {
	const secret = requirePassphrase(passphrase);
	const staging = mkdtempSync(path.join(tmpdir(), 'open-finance-restore-'));
	try {
		const tarball = path.join(staging, 'archive.tgz');
		writeFileSync(tarball, decrypt(readFileSync(archive), secret));
		const extracted = path.join(staging, 'content');
		mkdirSync(extracted);
		await tar.x({file: tarball, cwd: extracted});
		// export.json : écrit par createBackup
		const manifest = JSON.parse(readFileSync(path.join(extracted, 'export.json'), 'utf8')) as {schema_version: number};
		if (manifest.schema_version > currentSchemaVersion()) {
			throw new Error(`Sauvegarde en version de schéma ${manifest.schema_version}, plus récente que l'application (${currentSchemaVersion()}) : mettez le code à jour.`);
		}
		closeDb();
		for (const suffix of ['', '-wal', '-shm']) {
			rmSync(`${DATABASE_PATH}${suffix}`, {force: true});
		}
		mkdirSync(path.dirname(DATABASE_PATH), {recursive: true});
		cpSync(path.join(extracted, 'open-finance.db'), DATABASE_PATH);
		for (const entry of ['import', 'reports', '.env']) {
			const source = path.join(extracted, entry);
			if (existsSync(source)) {
				cpSync(source, path.join(DATA_DIR, entry), {recursive: true});
			}
		}
		// Réouverture : applique les migrations si l'archive est plus ancienne
		getDbHandle();
	} finally {
		rmSync(staging, {recursive: true, force: true});
	}
};

const DAILY_KEEP = 7;
const MONTHLY_KEEP = 12;

const prune = (directory: string, keep: number): void => {
	const files = readdirSync(directory)
		.filter((f) => f.endsWith('.ofbak'))
		.sort((a, b) => a.localeCompare(b));
	for (const file of files.slice(0, Math.max(0, files.length - keep))) {
		unlinkSync(path.join(directory, file));
	}
};

/**
 * Sauvegarde automatique quotidienne : garde les 7 dernières quotidiennes et les 12 dernières mensuelles.
 * Sans phrase de passe configurée, rien n'est fait (aucune sauvegarde en clair).
 */
export const runAutomaticBackup = async (today: DateTime = DateTime.now()): Promise<string | null> => {
	if (!readBackupPassphrase()) {
		console.warn('Sauvegarde automatique ignorée : BACKUP_PASSPHRASE non configurée.');
		return null;
	}
	const daily = path.join(BACKUP_DIR, 'quotidiennes');
	const monthly = path.join(BACKUP_DIR, 'mensuelles');
	const file = await createBackup({destination: daily});
	prune(daily, DAILY_KEEP);
	mkdirSync(monthly, {recursive: true});
	const month = today.toFormat('yyyy-MM');
	if (!readdirSync(monthly).some((f) => f.includes(`open-finance-${month}`))) {
		cpSync(file, path.join(monthly, path.basename(file)));
		prune(monthly, MONTHLY_KEEP);
	}
	return file;
};
