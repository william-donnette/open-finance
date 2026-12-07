import 'server-only';
import Database from 'better-sqlite3';
import {drizzle, type BetterSQLite3Database} from 'drizzle-orm/better-sqlite3';
import {migrate} from 'drizzle-orm/better-sqlite3/migrator';
import {mkdirSync} from 'node:fs';
import path from 'node:path';
import {ensureReferenceData} from '@server/importers/writer';
import {currentAccount} from '@server/tenancy/account-context';
import * as schema from './schema';

export type Db = BetterSQLite3Database<typeof schema>;
/** Transaction ouverte par `db.transaction()` : mêmes requêtes que `Db`. */
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

interface DbHandle {
	readonly sqlite: Database.Database;
	readonly db: Db;
}

const MIGRATIONS_FOLDER = path.resolve(/* turbopackIgnore: true */ process.env.MIGRATIONS_DIR ?? './drizzle');

/** Ouvre une base (fichier ou `:memory:`) et applique les migrations en attente. */
export const openDatabase = (file: string): DbHandle => {
	if (file !== ':memory:') {
		mkdirSync(path.dirname(file), {recursive: true});
	}
	const sqlite = new Database(file);
	sqlite.pragma('journal_mode = WAL');
	sqlite.pragma('foreign_keys = ON');
	const db = drizzle(sqlite, {schema});
	migrate(db, {migrationsFolder: MIGRATIONS_FOLDER});
	return {sqlite, db};
};

// Une connexion par base de compte, conservée entre les rechargements à chaud du serveur de dev
const globalForDb = globalThis as unknown as {openFinanceDbs?: Map<string, DbHandle>};
const handles = (globalForDb.openFinanceDbs ??= new Map<string, DbHandle>());

/** Connexion à la base du compte en cours (voir `currentAccount`), créée et initialisée au premier accès. */
export const getDbHandle = (): DbHandle => {
	const file = currentAccount().databasePath;
	let handle = handles.get(file);
	if (!handle) {
		handle = openDatabase(file);
		// Base vierge : classes d'actifs, catégories de départ et profil (idempotent)
		ensureReferenceData(handle.db);
		handles.set(file, handle);
	}
	return handle;
};

export const getDb = (): Db => getDbHandle().db;

/** Ferme la connexion du compte en cours (restauration d'une sauvegarde, fin de commande). */
export const closeDb = (): void => {
	const file = currentAccount().databasePath;
	handles.get(file)?.sqlite.close();
	handles.delete(file);
};

/** Ferme toutes les connexions ouvertes (arrêt d'une commande en ligne). */
export const closeAllDbs = (): void => {
	for (const handle of handles.values()) {
		handle.sqlite.close();
	}
	handles.clear();
};
