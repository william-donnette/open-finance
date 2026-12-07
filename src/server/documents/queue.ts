import 'server-only';
import {getDb} from '@server/db/client';
import {documents} from '@server/db/schema';
import {readDocument} from '@server/documents/reader';
import {accountsWithData, currentAccount, runAsAccount, type AccountContext} from '@server/tenancy/account-context';
import {inArray} from 'drizzle-orm';

/**
 * File de lecture des documents, un à la fois : la lecture par l'assistant local occupe tout le processeur.
 * Chaque entrée garde le compte qui l'a demandée : le document est lu et intégré dans la base de ce compte.
 * Partagée entre les rechargements à chaud du serveur de développement.
 */
interface PendingRead {
	readonly account: AccountContext;
	readonly id: number;
}

const globalQueue = globalThis as unknown as {
	openFinanceReadQueue?: {pending: Array<PendingRead>; running: boolean};
};
const queue = (globalQueue.openFinanceReadQueue ??= {pending: [], running: false});

const sameAccount = (a: AccountContext, b: AccountContext): boolean => a.databasePath === b.databasePath;

const drain = async (): Promise<void> => {
	if (queue.running) {
		return;
	}
	queue.running = true;
	try {
		for (let next = queue.pending.shift(); next !== undefined; next = queue.pending.shift()) {
			const {account, id} = next;
			try {
				await runAsAccount(account, () => readDocument(getDb(), id));
			} catch (error) {
				console.warn(`Lecture du document ${id} impossible :`, error instanceof Error ? error.message : error);
			}
		}
	} finally {
		queue.running = false;
	}
};

/** Programme la lecture de documents du compte en cours (sans attendre) ; un document déjà en file n'est pas ajouté deux fois. */
export const enqueueRead = (ids: ReadonlyArray<number>): void => {
	const account = currentAccount();
	for (const id of ids) {
		if (!queue.pending.some((entry) => entry.id === id && sameAccount(entry.account, account))) {
			queue.pending.push({account, id});
		}
	}
	void drain();
};

/** Documents du compte en cours en attente de lecture (affichés « en file » dans « Mes documents »). */
export const pendingReads = (): ReadonlyArray<number> => {
	const account = currentAccount();
	return queue.pending.filter((entry) => sameAccount(entry.account, account)).map((entry) => entry.id);
};

/** Au démarrage : pour chaque compte, les documents restés « en file » ou « en lecture » (arrêt du serveur) sont relus. */
export const resumePendingReads = (): void => {
	for (const account of accountsWithData()) {
		runAsAccount(account, () => {
			const stuck = getDb()
				.select({id: documents.id})
				.from(documents)
				.where(inArray(documents.status, ['recu', 'en_lecture']))
				.all();
			enqueueRead(stuck.map((row) => row.id));
		});
	}
};
