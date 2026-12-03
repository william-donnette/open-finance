import 'server-only';
import Database from 'better-sqlite3';
import {drizzle, type BetterSQLite3Database} from 'drizzle-orm/better-sqlite3';
import {migrate} from 'drizzle-orm/better-sqlite3/migrator';
import {mkdirSync} from 'node:fs';
import path from 'node:path';
import {DATABASE_PATH} from '@server/env';
import * as schema from './schema';

export type Db = BetterSQLite3Database<typeof schema>;

interface DbHandle {
	readonly sqlite: Database.Database;
	readonly db: Db;
}

const MIGRATIONS_FOLDER = path.resolve(process.env.MIGRATIONS_DIR ?? './drizzle');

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

// Une seule connexion par processus, conservée entre les rechargements à chaud du serveur de dev
const globalForDb = globalThis as unknown as {openFinanceDb?: DbHandle};

/** Connexion partagée du serveur. */
export const getDbHandle = (): DbHandle => {
	globalForDb.openFinanceDb ??= openDatabase(DATABASE_PATH);
	return globalForDb.openFinanceDb;
};

export const getDb = (): Db => getDbHandle().db;

/** Ferme la connexion partagée (restauration d'une sauvegarde). */
export const closeDb = (): void => {
	globalForDb.openFinanceDb?.sqlite.close();
	globalForDb.openFinanceDb = undefined;
};
