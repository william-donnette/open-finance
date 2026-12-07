import 'server-only';
import {existsSync, mkdirSync, readdirSync, renameSync} from 'node:fs';
import path from 'node:path';
import {getAuthState, MIN_PASSWORD_LENGTH, technicalEmailOf} from '@server/auth/auth';
import {findUserByUsername} from '@server/auth/users';
import {accountContextFor, localAccount} from '@server/tenancy/account-context';

/**
 * Administration des comptes du mode multi-comptes, réservée aux commandes en ligne (accès au serveur) :
 * création, mot de passe, réinitialisation de la double authentification. Aucune de ces actions n'est exposée par HTTP.
 */

const USERNAME_RE = /^[a-z0-9._-]{3,32}$/;

const checkPassword = (password: string): void => {
	if (password.length < MIN_PASSWORD_LENGTH || password.length > 128) {
		throw new Error(`Mot de passe invalide : ${MIN_PASSWORD_LENGTH} à 128 caractères.`);
	}
};

const requireUser = async (name: string): Promise<{id: string}> => {
	const user = await findUserByUsername(name);
	if (!user) {
		throw new Error(`Compte inconnu : ${name}`);
	}
	return user;
};

/** Crée un compte (identifiant en minuscules, mot de passe de 12 caractères au moins) ; la double authentification s'active à la première connexion. */
export const createUser = async ({name, password}: {name: string; password: string}): Promise<string> => {
	const username = name.toLowerCase();
	if (!USERNAME_RE.test(username)) {
		throw new Error('Identifiant invalide : 3 à 32 caractères parmi a-z, 0-9, « . », « _ » et « - ».');
	}
	checkPassword(password);
	if (await findUserByUsername(username)) {
		throw new Error(`Le compte ${username} existe déjà.`);
	}
	const context = await (await getAuthState()).auth.$context;
	const user = await context.internalAdapter.createUser({email: technicalEmailOf(username), name: username, username, displayUsername: username, emailVerified: true}, {method: 'email-password'});
	await context.internalAdapter.linkAccount({userId: user.id, providerId: 'credential', accountId: user.id, password: await context.password.hash(password)});
	return user.id;
};

/** Remplace le mot de passe et ferme toutes les sessions du compte. */
export const setPassword = async ({name, password}: {name: string; password: string}): Promise<void> => {
	checkPassword(password);
	const user = await requireUser(name);
	const context = await (await getAuthState()).auth.$context;
	await context.internalAdapter.updatePassword(user.id, await context.password.hash(password));
	await context.internalAdapter.deleteUserSessions(user.id);
};

/**
 * Désactive la double authentification (appareil perdu, codes de secours épuisés) et ferme les sessions : l'utilisateur
 * devra en enregistrer une nouvelle à sa prochaine connexion, avant tout accès à ses données.
 */
export const resetTwoFactor = async (name: string): Promise<void> => {
	const user = await requireUser(name);
	const {auth, database} = await getAuthState();
	const context = await auth.$context;
	database.prepare('DELETE FROM twoFactor WHERE userId = ?').run(user.id);
	await context.internalAdapter.updateUser(user.id, {twoFactorEnabled: false});
	await context.internalAdapter.deleteUserSessions(user.id);
};

/** Éléments du compte local repris par un compte : base (et journaux SQLite), documents et rapports. */
const LOCAL_DATA_ENTRIES = ['open-finance.db', 'open-finance.db-wal', 'open-finance.db-shm', 'documents', 'reports'];

/**
 * Passage au mode multi-comptes : déplace les données du compte local (`DATA_DIR`) dans le dossier du compte donné.
 * Refuse si ce compte a déjà des données. À lancer serveur arrêté.
 */
export const adoptLocalData = async (name: string): Promise<ReadonlyArray<string>> => {
	const user = await requireUser(name);
	const local = localAccount();
	const target = accountContextFor(user.id);
	if (existsSync(target.databasePath)) {
		throw new Error(`Le compte ${name} a déjà une base : reprise refusée.`);
	}
	mkdirSync(target.dataDir, {recursive: true});
	const moved: Array<string> = [];
	for (const entry of LOCAL_DATA_ENTRIES) {
		const from = path.join(/* turbopackIgnore: true */ local.dataDir, entry);
		if (existsSync(/* turbopackIgnore: true */ from)) {
			renameSync(/* turbopackIgnore: true */ from, path.join(/* turbopackIgnore: true */ target.dataDir, entry));
			moved.push(entry);
		}
	}
	// Sauvegardes du compte local
	if (existsSync(local.backupDir)) {
		const archives = readdirSync(local.backupDir).filter((file) => file.endsWith('.ofbak'));
		if (archives.length > 0) {
			mkdirSync(target.backupDir, {recursive: true});
			for (const archive of archives) {
				renameSync(path.join(/* turbopackIgnore: true */ local.backupDir, archive), path.join(/* turbopackIgnore: true */ target.backupDir, archive));
			}
			moved.push(`${archives.length} sauvegarde(s)`);
		}
	}
	return moved;
};
