import 'server-only';
import type {AssetClassCode, CategoryGroup, Envelope} from '@core/interfaces/finance';
import {addMonths, currentMonth, monthRange} from '@core/metrics/months';
import type {Db} from '@server/db/client';
import {accounts, budgetTemplates, goals} from '@server/db/schema';
import {DateTime} from 'luxon';
import {runImport} from './run-import';
import {accountIdByKey, assetClassIdOf, ensureCategory, ensureInstitution, ensureReferenceData, upsertBalance} from './writer';

const DEMO_ACCOUNTS: ReadonlyArray<{key: string; name: string; institution: string; assetClass: AssetClassCode; envelope: Envelope; baseCents: number}> = [
	{key: 'demo-courant', name: 'Compte courant principal', institution: 'Banque Démo', assetClass: 'comptes_courants', envelope: 'courant', baseCents: 250_000},
	{key: 'demo-livret', name: 'Livret A', institution: 'Banque Démo', assetClass: 'livrets', envelope: 'livret', baseCents: 600_000},
	{key: 'demo-pea', name: 'PEA ETF Monde', institution: 'Courtier Démo', assetClass: 'etfs', envelope: 'pea', baseCents: 900_000},
	{key: 'demo-av', name: 'Assurance-vie', institution: 'Assureur Démo', assetClass: 'assurances_vie', envelope: 'assurance_vie', baseCents: 450_000},
];

const DEMO_BUDGET_TEMPLATE: ReadonlyArray<{name: string; group: CategoryGroup; plannedCents: number}> = [
	{name: 'Salaire', group: 'revenus', plannedCents: 280_000},
	{name: 'Logement', group: 'besoins', plannedCents: 85_000},
	{name: 'Courses', group: 'besoins', plannedCents: 40_000},
	{name: 'Loisirs', group: 'envies', plannedCents: 25_000},
	{name: 'Restaurants', group: 'envies', plannedCents: 15_000},
	{name: 'Épargne long terme', group: 'epargne', plannedCents: 50_000},
];

/**
 * Jeu de démonstration générique (source `demo`, aucune donnée personnelle) : 24 mois de soldes,
 * un budget par défaut et deux objectifs. Toute vraie source remplace ces valeurs.
 */
export const seedDemo = (db: Db, today: DateTime = DateTime.now()): void => {
	ensureReferenceData(db);
	const months = monthRange(addMonths(currentMonth(today), -23), currentMonth(today));
	runImport(db, false, (tx, report) => {
		DEMO_ACCOUNTS.forEach((account, index) => {
			if (!accountIdByKey(tx, account.key)) {
				tx.insert(accounts)
					.values({
						key: account.key,
						name: account.name,
						institutionId: ensureInstitution(tx, account.institution),
						assetClassId: assetClassIdOf(tx, account.assetClass),
						envelope: account.envelope,
						manual: false,
					})
					.onConflictDoNothing()
					.run();
			}
			const accountId = accountIdByKey(tx, account.key);
			if (!accountId) {
				return;
			}
			months.forEach((month, step) => {
				const valueCents = Math.round(account.baseCents * (1 + step * 0.015) + Math.sin(step + index) * 8_000);
				upsertBalance(tx, report, {accountId, date: `${month}-01`, valueCents, source: {label: 'demo', kind: 'demo'}});
			});
		});
		for (const item of DEMO_BUDGET_TEMPLATE) {
			const categoryId = ensureCategory(tx, {name: item.name, group: item.group});
			tx.insert(budgetTemplates).values({categoryId, plannedCents: item.plannedCents}).onConflictDoNothing().run();
		}
		if (tx.select({id: goals.id}).from(goals).all().length === 0) {
			tx.insert(goals)
				.values([
					{name: 'Retraite', type: 'retraite', targetDate: '2058-06-01', priority: 2, assumedReturn: 0.05},
					{name: 'Apport immobilier', type: 'immobilier', targetCents: 2_000_000, targetDate: '2028-06-01', priority: 1},
				])
				.run();
		}
	});
};
