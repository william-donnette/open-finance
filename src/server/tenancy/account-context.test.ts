import path from 'node:path';
import {accountContextFor, ACCOUNTS_DIR, currentAccount, isValidAccountId, localAccount, NoAccountError, runAsAccount} from './account-context';

describe('contexte de compte', () => {
	afterEach(() => {
		delete process.env.AUTH_ENABLED;
	});

	it('sans authentification : un seul compte local, même hors requête', () => {
		expect(currentAccount()).toEqual(localAccount());
		expect(currentAccount().accountId).toBeNull();
	});

	it('mode multi-comptes : refuse tout accès aux données hors du compte de la requête', () => {
		process.env.AUTH_ENABLED = 'true';
		expect(() => currentAccount()).toThrow(NoAccountError);
	});

	it('chaque compte a ses propres dossiers, base et sauvegardes', () => {
		process.env.AUTH_ENABLED = 'true';
		const alice = accountContextFor('aliceAAAAAAAAAAAAAAAAAAAAAAAAAAA');
		const bob = accountContextFor('bobBBBBBBBBBBBBBBBBBBBBBBBBBBBBB');
		expect(alice.dataDir).toBe(path.join(ACCOUNTS_DIR, 'aliceAAAAAAAAAAAAAAAAAAAAAAAAAAA'));
		expect(alice.databasePath).not.toBe(bob.databasePath);
		expect(alice.backupDir).not.toBe(bob.backupDir);
		expect(runAsAccount(alice, () => currentAccount().accountId)).toBe(alice.accountId);
		expect(runAsAccount(bob, () => currentAccount().accountId)).toBe(bob.accountId);
	});

	it('le compte suit les appels asynchrones de la requête, sans fuite vers une autre', async () => {
		process.env.AUTH_ENABLED = 'true';
		const alice = accountContextFor('aliceAAAAAAAAAAAAAAAAAAAAAAAAAAA');
		const bob = accountContextFor('bobBBBBBBBBBBBBBBBBBBBBBBBBBBBBB');
		const later = (): Promise<string | null> => new Promise((resolve) => setTimeout(() => resolve(currentAccount().accountId), 5));
		const [a, b] = await Promise.all([runAsAccount(alice, later), runAsAccount(bob, later)]);
		expect([a, b]).toEqual([alice.accountId, bob.accountId]);
	});

	it('refuse un identifiant qui pourrait sortir du dossier des comptes', () => {
		for (const id of ['../../etc', 'a/b', 'court', '', 'x'.repeat(65), 'abc def ghi']) {
			expect(isValidAccountId(id)).toBe(false);
			expect(() => accountContextFor(id)).toThrow();
		}
		expect(isValidAccountId('VPH2OyUv9qouvIzlJHMFnlkbKx52Lm7Y')).toBe(true);
	});
});
