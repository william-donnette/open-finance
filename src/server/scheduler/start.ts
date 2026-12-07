import 'server-only';
import {getDb} from '@server/db/client';
import {REPORT_CRON, SCHEDULER_ENABLED, SYNC_CRON, TIMEZONE} from '@server/env';
import cron from 'node-cron';
import {refreshMarket} from '@server/market/refresh';
import {profile} from '@server/db/schema';
import {eq} from 'drizzle-orm';
import {accountsWithData, runAsAccount} from '@server/tenancy/account-context';
import {runDailySync, runMonthlyReport} from './jobs';

/** Actualisation des cours : toutes les 15 minutes, seulement si l'utilisateur a activé le suivi des cours. */
const MARKET_CRON = '*/15 * * * *';

/** Exécute une tâche planifiée pour chaque compte, l'un après l'autre : l'échec d'un compte n'arrête pas les suivants. */
const forEachAccount = async (task: () => Promise<void>): Promise<void> => {
	for (const account of accountsWithData()) {
		await runAsAccount(account, task);
	}
};

const globalForScheduler = globalThis as unknown as {openFinanceScheduler?: boolean};

/** Démarre les tâches planifiées une seule fois par processus (appelé par `instrumentation.ts`). */
export const startScheduler = (): void => {
	if (!SCHEDULER_ENABLED || globalForScheduler.openFinanceScheduler) {
		return;
	}
	globalForScheduler.openFinanceScheduler = true;
	cron.schedule(
		SYNC_CRON,
		() =>
			forEachAccount(async () => {
				try {
					const result = await runDailySync(getDb());
					console.info('Actualisation quotidienne :', `${result.openAlerts} alerte(s)`, result.backup ? `sauvegarde ${result.backup}` : 'sans sauvegarde');
				} catch (error) {
					console.error('Actualisation quotidienne en échec :', error);
				}
			}),
		{timezone: TIMEZONE, name: 'actualisation-quotidienne'}
	);
	cron.schedule(
		REPORT_CRON,
		() =>
			forEachAccount(async () => {
				try {
					console.info(`Rapport mensuel généré : ${await runMonthlyReport(getDb())}`);
				} catch (error) {
					console.error('Rapport mensuel en échec :', error);
				}
			}),
		{timezone: TIMEZONE, name: 'rapport-mensuel'}
	);
	cron.schedule(
		MARKET_CRON,
		() =>
			forEachAccount(async () => {
				const db = getDb();
				if (!db.select({enabled: profile.marketDataEnabled}).from(profile).where(eq(profile.id, 1)).get()?.enabled) {
					return;
				}
				try {
					await refreshMarket(db);
				} catch (error) {
					console.error('Actualisation des cours en échec :', error instanceof Error ? error.message : error);
				}
			}),
		{timezone: TIMEZONE, name: 'cours'}
	);
	console.info(`Planificateur démarré : actualisation « ${SYNC_CRON} », rapport « ${REPORT_CRON} » (${TIMEZONE}).`);
};
