import 'server-only';
import Database from 'better-sqlite3';
import {betterAuth} from 'better-auth';
import {getMigrations} from 'better-auth/db/migration';
import {twoFactor, username} from 'better-auth/plugins';
import {mkdirSync} from 'node:fs';
import path from 'node:path';
import {DATA_DIR} from '@server/env';

/**
 * Authentification du mode multi-comptes (`AUTH_ENABLED=true`) : identifiant et mot de passe, puis double
 * authentification obligatoire (application TOTP, codes de secours). Comptes, sessions et seconds facteurs sont dans
 * `DATA_DIR/auth.db`, séparés des données financières de chaque compte. Rien ne sort du serveur.
 */

export const AUTH_DATABASE_PATH = path.join(/* turbopackIgnore: true */ DATA_DIR, 'auth.db');

/** Longueur minimale des mots de passe. */
export const MIN_PASSWORD_LENGTH = 12;

/** Domaine réservé (RFC 2606) des adresses techniques : la connexion se fait par identifiant, aucun e-mail n'est envoyé. */
const TECHNICAL_EMAIL_DOMAIN = 'comptes.open-finance.invalid';

export const technicalEmailOf = (name: string): string => `${name.toLowerCase()}@${TECHNICAL_EMAIL_DOMAIN}`;

const requireSecret = (): string => {
	const secret = process.env.AUTH_SECRET ?? '';
	if (secret.length < 32) {
		throw new Error('AUTH_SECRET manquant ou trop court (32 caractères minimum, par exemple `openssl rand -base64 48`).');
	}
	return secret;
};

const baseUrl = (): string => process.env.AUTH_BASE_URL ?? 'http://127.0.0.1:3000';

/** Origines autorisées à appeler l'authentification : l'adresse publique, plus l'accès local. */
const trustedOrigins = (): Array<string> => [...new Set([new URL(baseUrl()).origin, 'http://127.0.0.1:3000', 'http://localhost:3000'])];

/**
 * Limites de tentatives de connexion sur 5 minutes. Derrière un proxy inverse qui transmet l'adresse du client
 * (`AUTH_IP_HEADER`), elles s'appliquent par adresse : 5 mots de passe, 10 codes. Sans cette adresse, le compteur est
 * commun à tous : la limite est plus large pour qu'un tiers ne bloque pas la connexion de tous les utilisateurs, et
 * reste très en deçà de ce qu'exige un mot de passe de 12 caractères. Le second facteur a en plus son verrouillage
 * par compte (5 échecs → 30 minutes).
 */
const signInRules = (): Record<string, {window: number; max: number}> => {
	const perClient = Boolean(process.env.AUTH_IP_HEADER);
	const passwordMax = perClient ? 5 : 30;
	const codeMax = perClient ? 10 : 60;
	return {
		'/sign-in/username': {window: 300, max: passwordMax},
		'/sign-in/email': {window: 300, max: passwordMax},
		'/two-factor/verify-totp': {window: 300, max: codeMax},
		'/two-factor/verify-backup-code': {window: 300, max: passwordMax},
	};
};

const createAuth =(database: Database.Database) =>
	betterAuth({
		appName: 'Open Finance',
		secret: requireSecret(),
		baseURL: baseUrl(),
		basePath: '/api/auth',
		trustedOrigins: trustedOrigins(),
		database,
		emailAndPassword: {
			enabled: true,
			// Comptes créés par l'administrateur (CLI) ; inscription libre seulement si AUTH_ALLOW_SIGNUP=true
			disableSignUp: process.env.AUTH_ALLOW_SIGNUP !== 'true',
			minPasswordLength: MIN_PASSWORD_LENGTH,
			maxPasswordLength: 128,
			autoSignIn: false,
		},
		session: {
			// Session de 12 h au plus, prolongée par tranche d'une heure d'activité
			expiresIn: 60 * 60 * 12,
			updateAge: 60 * 60,
			// Actions sensibles (mot de passe, seconds facteurs) : connexion de moins de 15 minutes
			freshAge: 60 * 15,
		},
		rateLimit: {
			enabled: true,
			window: 60,
			max: 60,
			customRules: signInRules(),
		},
		advanced: {
			cookiePrefix: 'open-finance',
			ipAddress: {
				// Seul un en-tête réécrit par le proxy inverse est fiable (X-Real-IP pour Caddy) ; sinon l'adresse directe
				ipAddressHeaders: process.env.AUTH_IP_HEADER ? [process.env.AUTH_IP_HEADER.toLowerCase()] : [],
			},
		},
		plugins: [
			username({minUsernameLength: 3, maxUsernameLength: 32, usernameValidator: (value) => /^[a-z0-9._-]+$/.test(value)}),
			twoFactor({
				issuer: 'Open Finance',
				accountLockout: {enabled: true, maxFailedAttempts: 5, durationSeconds: 30 * 60},
				backupCodeOptions: {amount: 10, length: 10},
			}),
		],
	});

export type Auth = ReturnType<typeof createAuth>;

interface AuthState {
	readonly auth: Auth;
	readonly database: Database.Database;
}

// Une seule instance par processus, conservée entre les rechargements à chaud du serveur de dev
const globalForAuth = globalThis as unknown as {openFinanceAuth?: Promise<AuthState>};

/** Instance d'authentification, base `auth.db` créée et migrée au premier appel. */
export const getAuthState = (): Promise<AuthState> => {
	globalForAuth.openFinanceAuth ??= (async () => {
		mkdirSync(path.dirname(AUTH_DATABASE_PATH), {recursive: true});
		const database = new Database(AUTH_DATABASE_PATH);
		database.pragma('journal_mode = WAL');
		database.pragma('foreign_keys = ON');
		const auth = createAuth(database);
		const {runMigrations} = await getMigrations(auth.options);
		await runMigrations();
		return {auth, database};
	})();
	return globalForAuth.openFinanceAuth;
};

export const getAuth = async (): Promise<Auth> => (await getAuthState()).auth;
