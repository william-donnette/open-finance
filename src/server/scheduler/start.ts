import 'server-only';
import {getDb} from '@server/db/client';
import {REPORT_CRON, SCHEDULER_ENABLED, SYNC_CRON, TIMEZONE} from '@server/env';
import cron from 'node-cron';
import {runDailySync, runMonthlyReport} from './jobs';

const globalForScheduler = globalThis as unknown as {openFinanceScheduler?: boolean};

/** Démarre les tâches planifiées une seule fois par processus (appelé par `instrumentation.ts`). */
export const startScheduler = (): void => {
	if (!SCHEDULER_ENABLED || globalForScheduler.openFinanceScheduler) {
		return;
	}
	globalForScheduler.openFinanceScheduler = true;
	cron.schedule(
		SYNC_CRON,
		async () => {
			try {
				const result = await runDailySync(getDb());
				console.info('Actualisation quotidienne :', JSON.stringify(result.connectors), `${result.openAlerts} alerte(s)`);
			} catch (error) {
				console.error('Actualisation quotidienne en échec :', error);
			}
		},
		{timezone: TIMEZONE, name: 'actualisation-quotidienne'}
	);
	cron.schedule(
		REPORT_CRON,
		async () => {
			try {
				console.info(`Rapport mensuel généré : ${await runMonthlyReport(getDb())}`);
			} catch (error) {
				console.error('Rapport mensuel en échec :', error);
			}
		},
		{timezone: TIMEZONE, name: 'rapport-mensuel'}
	);
	console.info(`Planificateur démarré : actualisation « ${SYNC_CRON} », rapport « ${REPORT_CRON} » (${TIMEZONE}).`);
};
