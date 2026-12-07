import 'server-only';
import {runAutomaticBackup} from '@server/backup/backup';
import {runChecks} from '@server/checks/run-checks';
import type {Db} from '@server/db/client';
import {generateMonthlyReport} from '@server/reports/monthly';
import {DateTime} from 'luxon';

export interface DailyMaintenanceResult {
	readonly openAlerts: number;
	readonly backup: string | null;
}

/**
 * Tâche quotidienne : lance les contrôles documentaires et de cohérence, puis crée une sauvegarde chiffrée.
 */
export const runDailySync = async (db: Db, today: DateTime = DateTime.now()): Promise<DailyMaintenanceResult> => {
	const {open} = runChecks(db, today);
	let backup: string | null = null;
	try {
		backup = await runAutomaticBackup(today);
	} catch (error) {
		console.error('Sauvegarde automatique en échec :', error instanceof Error ? error.message : error);
	}
	return {openAlerts: open, backup};
};

/** Tâche du 1er du mois : rapport du mois écoulé. */
export const runMonthlyReport = async (db: Db, today: DateTime = DateTime.now()): Promise<string> => {
	const {month} = await generateMonthlyReport(db, {today});
	return month;
};
