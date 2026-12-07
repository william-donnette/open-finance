import 'server-only';
import type {Db} from '@server/db/client';
import {monthlyReports} from '@server/db/schema';
import {currentAccount} from '@server/tenancy/account-context';
import {eq} from 'drizzle-orm';
import {mkdirSync, rmSync, writeFileSync} from 'node:fs';
import path from 'node:path';

const reportsDir = (): string => path.join(/* turbopackIgnore: true */ currentAccount().dataDir, 'reports');

/** Copie HTML autonome du rapport dans `data/reports/AAAA-MM.html` (consultable hors de l'application). */
export const writeReportFile = (month: string, html: string): void => {
	mkdirSync(reportsDir(), {recursive: true});
	writeFileSync(path.join(/* turbopackIgnore: true */ reportsDir(), `${month}.html`), html, 'utf8');
};

/** Supprime un rapport : sa ligne en base et sa copie HTML ; il peut être régénéré ensuite. */
export const deleteMonthlyReport = (db: Db, id: number): void => {
	const row = db.select({month: monthlyReports.month}).from(monthlyReports).where(eq(monthlyReports.id, id)).get();
	db.delete(monthlyReports).where(eq(monthlyReports.id, id)).run();
	if (row && /^\d{4}-\d{2}$/.test(row.month)) {
		rmSync(path.join(/* turbopackIgnore: true */ reportsDir(), `${row.month}.html`), {force: true});
	}
};
