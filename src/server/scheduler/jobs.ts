import 'server-only';
import {runAutomaticBackup} from '@server/backup/backup';
import {recordConflicts, runChecks} from '@server/checks/run-checks';
import {syncConnector} from '@server/connectors/sync';
import type {Connector} from '@server/connectors/types';
import type {Db} from '@server/db/client';
import {generateMonthlyReport} from '@server/reports/monthly';
import {DateTime} from 'luxon';

export interface DailySyncResult {
	readonly connectors: Record<string, {status: 'succes' | 'non_configure' | 'echec'; created?: number; updated?: number; error?: string}>;
	readonly openAlerts: number;
	readonly backup: string | null;
}

/** Aucun connecteur bancaire automatique actif pour le moment (fonctionnement manuel). */
const activeConnectors = (): ReadonlyArray<Connector> => [];

/**
 * Actualisation quotidienne : lance les contrôles de cohérence puis crée une sauvegarde chiffrée.
 * Les connecteurs bancaires automatiques sont désactivés tant que l'application reste en mode manuel.
 */
export const runDailySync = async (db: Db, today: DateTime = DateTime.now()): Promise<DailySyncResult> => {
	const results: DailySyncResult['connectors'] = {};
	for (const connector of activeConnectors()) {
		try {
			const report = await syncConnector(db, connector, today);
			if (report === null) {
				results[connector.name] = {status: 'non_configure'};
				continue;
			}
			recordConflicts(db, report.conflicts);
			results[connector.name] = {status: 'succes', created: report.created, updated: report.updated};
		} catch (error) {
			results[connector.name] = {status: 'echec', error: error instanceof Error ? error.message : String(error)};
		}
	}
	const {open} = runChecks(db, today);
	let backup: string | null = null;
	try {
		backup = await runAutomaticBackup(today);
	} catch (error) {
		console.error('Sauvegarde automatique en échec :', error instanceof Error ? error.message : error);
	}
	return {connectors: results, openAlerts: open, backup};
};

/** Tâche du 1er du mois : rapport du mois écoulé. */
export const runMonthlyReport = async (db: Db, today: DateTime = DateTime.now()): Promise<string> => {
	const {month} = await generateMonthlyReport(db, {today});
	return month;
};
