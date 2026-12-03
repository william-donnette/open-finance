import 'server-only';
import type {AlertDto, CoverageRowDto, DataHealthDto} from '@core/interfaces/api';
import type {AlertSeverity, AlertStatus, HealthLevel} from '@core/interfaces/finance';
import {monthOf, monthRange} from '@core/metrics/months';
import type {Db} from '@server/db/client';
import {accounts, balanceSnapshots, dataAlerts, syncRuns} from '@server/db/schema';
import {lastSuccessfulSync} from '@server/checks/run-checks';
import {desc, eq} from 'drizzle-orm';

export const openAlertCounts = (db: Db): {openErrors: number; openWarnings: number; lastSyncAt: string | null} => {
	const open = db.select({severity: dataAlerts.severity}).from(dataAlerts).where(eq(dataAlerts.status, 'ouverte')).all();
	return {
		openErrors: open.filter((a) => a.severity === 'error').length,
		openWarnings: open.filter((a) => a.severity === 'warning').length,
		lastSyncAt: lastSuccessfulSync(db),
	};
};

const levelOf = ({openErrors, openWarnings}: {openErrors: number; openWarnings: number}): HealthLevel => {
	if (openErrors > 0) {
		return 'rouge';
	}
	return openWarnings > 0 ? 'orange' : 'vert';
};

/** Périodes couvertes par source, mois par mois, et mois manquants de chaque compte. */
export const coverage = (db: Db): Array<CoverageRowDto> => {
	const balances = db.select({accountId: balanceSnapshots.accountId, date: balanceSnapshots.date, source: balanceSnapshots.source}).from(balanceSnapshots).all();
	return db
		.select({id: accounts.id, name: accounts.name})
		.from(accounts)
		.where(eq(accounts.active, true))
		.all()
		.map((account) => {
			const points = balances.filter((b) => b.accountId === account.id).sort((a, b) => a.date.localeCompare(b.date));
			const periods: Array<{source: string; from: string; to: string; points: number}> = [];
			for (const point of points) {
				const month = monthOf(point.date);
				const last = periods.at(-1);
				if (last && last.source === point.source) {
					last.to = month;
					last.points++;
				} else {
					periods.push({source: point.source, from: month, to: month, points: 1});
				}
			}
			const months = new Set(points.map((p) => monthOf(p.date)));
			const first = points[0];
			const lastPoint = points.at(-1);
			const missingMonths = first && lastPoint ? monthRange(monthOf(first.date), monthOf(lastPoint.date)).filter((m) => !months.has(m)) : [];
			return {accountId: account.id, accountName: account.name, periods, missingMonths};
		});
};

export const getDataHealth = (db: Db): DataHealthDto => {
	const alerts: Array<AlertDto> = db
		.select()
		.from(dataAlerts)
		.where(eq(dataAlerts.status, 'ouverte'))
		.orderBy(desc(dataAlerts.updatedAt))
		.all()
		.map((alert) => ({
			id: alert.id,
			check: alert.check,
			severity: alert.severity as AlertSeverity,
			message: alert.message,
			accountId: alert.accountId,
			month: alert.month,
			status: alert.status as AlertStatus,
			createdAt: alert.createdAt,
		}));
	const lastRun = db.select().from(syncRuns).orderBy(desc(syncRuns.startedAt)).get();
	return {
		level: levelOf(openAlertCounts(db)),
		alerts,
		coverage: coverage(db),
		lastSync: lastRun ? {connector: lastRun.connector, status: lastRun.status, finishedAt: lastRun.finishedAt, error: lastRun.error} : null,
	};
};
