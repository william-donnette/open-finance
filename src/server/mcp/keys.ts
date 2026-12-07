import 'server-only';
import type {Db} from '@server/db/client';
import {apiKeys, auditLog} from '@server/db/schema';
import {createHash, randomBytes} from 'node:crypto';
import {and, eq, isNull} from 'drizzle-orm';
import {currentAccount} from '@server/tenancy/account-context';

export const API_KEY_SCOPES = ['lecture', 'ecriture'] as const;
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

export type ApiKeyRow = typeof apiKeys.$inferSelect;

const KEY_PREFIX = 'of_';
const KEY_BYTES = 32;
const VISIBLE_PREFIX_LENGTH = 10;

const hashOf = (key: string): string => createHash('sha256').update(key).digest('hex');

/**
 * Crée une clé d'API : 256 bits aléatoires, montrée une seule fois ; seule son empreinte est conservée. En mode
 * multi-comptes, la clé commence par l'identifiant du compte (`of_<compte>.<secret>`) pour retrouver sa base ; le
 * secret reste vérifié dans la base de ce compte.
 */
export const createApiKey = (db: Db, {name, scope}: {name: string; scope: ApiKeyScope}): {key: string; row: ApiKeyRow} => {
	const {accountId} = currentAccount();
	const secret = randomBytes(KEY_BYTES).toString('base64url');
	const key = accountId ? `${KEY_PREFIX}${accountId}.${secret}` : `${KEY_PREFIX}${secret}`;
	const row = db
		.insert(apiKeys)
		.values({name, scope, prefix: `${KEY_PREFIX}${secret}`.slice(0, VISIBLE_PREFIX_LENGTH), hash: hashOf(key)})
		.returning()
		.get();
	return {key, row};
};

/** Jeton `Bearer` d'un en-tête `Authorization`, `null` s'il ne ressemble pas à une clé Open Finance. */
export const bearerTokenOf = (authorization: string | null): string | null => {
	const token = authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
	return token?.startsWith(KEY_PREFIX) ? token : null;
};

/** Compte désigné par une clé du mode multi-comptes (`of_<compte>.<secret>`), `null` pour une clé sans compte. */
export const accountIdOfKey = (token: string): string | null => {
	const separator = token.indexOf('.');
	return separator > KEY_PREFIX.length ? token.slice(KEY_PREFIX.length, separator) : null;
};

/** Clé valide (non révoquée) correspondant au jeton `Bearer`, `null` sinon ; met à jour sa date de dernière utilisation. */
export const verifyApiKey = (db: Db, authorization: string | null): ApiKeyRow | null => {
	const token = bearerTokenOf(authorization);
	if (!token) {
		return null;
	}
	const row = db
		.select()
		.from(apiKeys)
		.where(and(eq(apiKeys.hash, hashOf(token)), isNull(apiKeys.revokedAt)))
		.get();
	if (row) {
		db.update(apiKeys).set({lastUsedAt: new Date().toISOString()}).where(eq(apiKeys.id, row.id)).run();
	}
	return row ?? null;
};

export const revokeApiKey = (db: Db, id: number): void => {
	db.update(apiKeys).set({revokedAt: new Date().toISOString()}).where(eq(apiKeys.id, id)).run();
};

/** Trace une action d'un assistant ou d'un client MCP (les arguments volumineux sont tronqués). */
export const audit = (db: Db, {actor, action, detail, ok = true}: {actor: string; action: string; detail?: Record<string, unknown>; ok?: boolean}): void => {
	const compact = detail ? JSON.parse(JSON.stringify(detail, (_, value: unknown) => (typeof value === 'string' && value.length > 300 ? `${value.slice(0, 300)}…` : value))) : null;
	db.insert(auditLog).values({actor, action, detail: compact, ok}).run();
};
