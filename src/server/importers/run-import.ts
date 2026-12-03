import 'server-only';
import type {Db} from '@server/db/client';
import {emptyReport, type ImportReport} from './writer';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

class DryRunRollback extends Error {}

/**
 * Exécute une écriture d'import dans une transaction. En simulation (`dryRun`), la transaction est annulée
 * après coup : le bilan montre ce qui serait créé, ignoré ou en conflit, sans rien écrire.
 */
export const runImport = (db: Db, dryRun: boolean, write: (tx: Tx, report: ImportReport) => void): ImportReport => {
	const report = emptyReport();
	try {
		db.transaction((tx) => {
			write(tx, report);
			if (dryRun) {
				throw new DryRunRollback();
			}
		});
	} catch (error) {
		if (!(error instanceof DryRunRollback)) {
			throw error;
		}
	}
	return report;
};

export type {Tx};
