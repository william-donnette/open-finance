/**
 * Vérification ponctuelle : indicateurs recalculés depuis la base vs valeurs de contrôle de Banque.xlsx (annexe A).
 * `npx tsx --conditions=react-server --tsconfig tsconfig.json scripts/dev/verify-excel.ts`
 */
import {getDb} from '@server/db/client';
import {classPerformances, getFiStatus, averageMonthlySaving} from '@server/services/analytics';
import {loadFinanceData} from '@server/services/finance-data';
import {computeNetWorth} from '@core/metrics/net-worth';
import {computePortfolioReturns} from '@core/metrics/class-performance';
import {dataAlerts} from '@server/db/schema';
import {eq} from 'drizzle-orm';
import {DateTime} from 'luxon';

const today = DateTime.fromISO('2026-12-03');
const db = getDb();
const data = loadFinanceData(db);
const worth = computeNetWorth({accounts: data.accounts, balances: data.balances, debts: data.debts, at: '2026-10-31'});
const perf = classPerformances(data, today);
const portfolio = computePortfolioReturns(perf);
const fi = getFiStatus(data, today);
const row = (label: string, got: number | null, expected: number): void =>
	console.info(`${label.padEnd(28)} calculé ${String(got === null ? null : Math.round(got * 1e4) / 1e4).padStart(12)}  Excel ${expected}  écart ${got === null ? '—' : `${(((got - expected) / expected) * 100).toFixed(2)} %`}`);
row('Patrimoine brut hors biens', (worth.grossCents - (worth.byAssetClass.bien ?? 0)) / 100, 5941.51);
row('Dettes', worth.debtsCents / 100, 1034.02);
row('Rdt brut moyen', portfolio.grossAnnualReturn, 0.0803);
row('Rdt net moyen', portfolio.netAnnualReturn, 0.0581);
row('Rdt net espéré', portfolio.expectedNetReturn, 0.0505);
row('Épargne moyenne / mois', (averageMonthlySaving(data) ?? 0) / 100, 174.522);
row('Salaire moyen', (fi.monthlySalaryCents ?? 0) / 100, 2116.22);
for (const p of perf) console.info(`  ${p.code.padEnd(18)} moy ${(p.averageValueCents / 100).toFixed(2).padStart(9)}  gain/mois ${(p.averageMonthlyGrossGainCents / 100).toFixed(4).padStart(9)}  brut ${p.grossAnnualReturn?.toFixed(4)}`);
const alerts = db.select().from(dataAlerts).where(eq(dataAlerts.status, 'ouverte')).all();
const byCheck = alerts.reduce<Record<string, number>>((acc, a) => ({...acc, [a.check]: (acc[a.check] ?? 0) + 1}), {});
console.info('Alertes ouvertes par contrôle :', byCheck);
for (const a of alerts.filter((x) => x.check !== 'excel_formula').slice(0, 12)) console.info(' -', a.message);
