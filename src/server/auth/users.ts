import 'server-only';
import {getAuthState} from '@server/auth/auth';

interface UserRow {
	readonly id: string;
	readonly username: string | null;
	readonly twoFactorEnabled: number | null;
	readonly createdAt: string | number | null;
}

/** Utilisateurs du mode multi-comptes (lecture directe de `auth.db`, sans mot de passe ni secret). */
export const listUsers = async (): Promise<ReadonlyArray<UserRow>> => {
	const {database} = await getAuthState();
	return database.prepare('SELECT id, username, twoFactorEnabled, createdAt FROM user ORDER BY createdAt').all() as Array<UserRow>;
};

export const findUserByUsername = async (name: string): Promise<UserRow | null> => {
	const {database} = await getAuthState();
	return (database.prepare('SELECT id, username, twoFactorEnabled, createdAt FROM user WHERE username = ?').get(name.toLowerCase()) as UserRow | undefined) ?? null;
};

/** Compte existant et protégé par la double authentification (condition d'accès aux données, y compris par MCP). */
export const accountExists = async (accountId: string): Promise<boolean> => {
	const {database} = await getAuthState();
	const row = database.prepare('SELECT twoFactorEnabled FROM user WHERE id = ?').get(accountId) as {twoFactorEnabled: number | null} | undefined;
	return Boolean(row?.twoFactorEnabled);
};
