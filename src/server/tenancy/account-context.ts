import 'server-only';
import {AsyncLocalStorage} from 'node:async_hooks';
import {existsSync, readdirSync} from 'node:fs';
import path from 'node:path';
import {BACKUP_DIR, DATA_DIR, DATABASE_PATH} from '@server/env';

/**
 * Compte dont les données sont lues ou écrites. Sans authentification (par défaut), un seul compte local occupe
 * `DATA_DIR`. Avec `AUTH_ENABLED=true`, chaque utilisateur a son propre dossier `DATA_DIR/accounts/<id>/` (base
 * SQLite, documents, rapports) et ses sauvegardes dans `BACKUP_DIR/accounts/<id>/` : aucune donnée n'est partagée.
 */
export interface AccountContext {
	/** Identifiant de l'utilisateur ; `null` pour le compte local sans authentification */
	readonly accountId: string | null;
	readonly dataDir: string;
	readonly databasePath: string;
	readonly backupDir: string;
}

/** Mode multi-comptes : connexion obligatoire avec double authentification. Lu à chaque appel (tests, CLI). */
export const authEnabled = (): boolean => process.env.AUTH_ENABLED === 'true';

export const ACCOUNTS_DIR = path.join(/* turbopackIgnore: true */ DATA_DIR, 'accounts');

/** Identifiant sûr dans un chemin : lettres, chiffres, `-` et `_` (identifiants aléatoires de la bibliothèque d'authentification). */
const ACCOUNT_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

export const isValidAccountId = (accountId: string): boolean => ACCOUNT_ID_RE.test(accountId);

export const localAccount = (): AccountContext => ({accountId: null, dataDir: DATA_DIR, databasePath: DATABASE_PATH, backupDir: BACKUP_DIR});

/** Dossiers d'un compte authentifié ; refuse un identifiant qui pourrait sortir de `DATA_DIR/accounts/`. */
export const accountContextFor = (accountId: string): AccountContext => {
	if (!isValidAccountId(accountId)) {
		throw new Error('Identifiant de compte invalide');
	}
	const dataDir = path.join(/* turbopackIgnore: true */ ACCOUNTS_DIR, accountId);
	return {accountId, dataDir, databasePath: path.join(/* turbopackIgnore: true */ dataDir, 'open-finance.db'), backupDir: path.join(/* turbopackIgnore: true */ BACKUP_DIR, 'accounts', accountId)};
};

// Partagé entre les rechargements à chaud du serveur de développement
const globalForAccounts = globalThis as unknown as {openFinanceAccountStorage?: AsyncLocalStorage<AccountContext>};
const storage = (globalForAccounts.openFinanceAccountStorage ??= new AsyncLocalStorage<AccountContext>());

/** Exécute `run` pour le compte donné : base, documents, rapports et sauvegardes de ce compte uniquement. */
export const runAsAccount = <T>(context: AccountContext, run: () => T): T => storage.run(context, run);

export class NoAccountError extends Error {
	constructor() {
		super('Aucun compte actif : accès aux données refusé');
	}
}

/**
 * Compte de l'opération en cours. En mode multi-comptes, une opération lancée hors de `runAsAccount` échoue au lieu
 * de retomber sur un compte par défaut : un oubli ne peut jamais exposer les données d'un autre utilisateur.
 */
export const currentAccount = (): AccountContext => {
	const context = storage.getStore();
	if (context) {
		return context;
	}
	if (authEnabled()) {
		throw new NoAccountError();
	}
	return localAccount();
};

/** Comptes ayant des données (tâches planifiées, reprise des lectures) : le compte local, ou chaque dossier de compte. */
export const accountsWithData = (): Array<AccountContext> => {
	if (!authEnabled()) {
		return [localAccount()];
	}
	if (!existsSync(ACCOUNTS_DIR)) {
		return [];
	}
	return readdirSync(ACCOUNTS_DIR, {withFileTypes: true})
		.filter((entry) => entry.isDirectory() && isValidAccountId(entry.name))
		.map((entry) => accountContextFor(entry.name));
};
