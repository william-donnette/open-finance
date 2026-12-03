import 'server-only';
import {existsSync, readdirSync} from 'node:fs';
import {basename, resolve} from 'node:path';
import {recordConflicts, runChecks} from '@server/checks/run-checks';
import type {Db} from '@server/db/client';
import {accounts, loans, profile} from '@server/db/schema';
import {IMPORT_DIR} from '@server/env';
import {importBanque} from '@server/importers/excel-banque';
import {importBudgetAnnuel} from '@server/importers/excel-budget-annuel';
import {importFromMaybe} from '@server/importers/maybe-import';
import {assetClassIdOf, ensureInstitution, ensureReferenceData, type ImportReport} from '@server/importers/writer';
import {eq} from 'drizzle-orm';
import {loadPersonalCatalog} from './personal-catalog';

export interface PersonalMigrationResult {
	readonly accountsCreated: number;
	readonly loansCreated: number;
	readonly filesImported: Array<{file: string; report: ImportReport}>;
	readonly openAlerts: number;
}

/**
 * Initialise de manière idempotente le catalogue local défini dans `data/personal-catalog.json` (s'il existe) :
 * établissements, comptes, crédits et dates de référence. Ne modifie jamais un compte déjà existant.
 */
export const ensurePersonalCatalog = (db: Db): {accountsCreated: number; loansCreated: number} => {
	ensureReferenceData(db);
	const catalog = loadPersonalCatalog();
	let accountsCreated = 0;
	let loansCreated = 0;
	db.transaction((tx) => {
		for (const account of catalog.accounts) {
			const existing = tx.select({id: accounts.id}).from(accounts).where(eq(accounts.key, account.key)).get();
			if (existing) {
				continue;
			}
			const institutionId = ensureInstitution(tx, account.institution);
			const assetClassId = assetClassIdOf(tx, account.assetClass);
			tx.insert(accounts)
				.values({
					key: account.key,
					name: account.name,
					institutionId,
					assetClassId,
					envelope: account.envelope,
					annualRate: account.annualRate ?? null,
					manual: account.manual ?? true,
				})
				.onConflictDoNothing()
				.run();
			accountsCreated++;
		}
		for (const loan of catalog.loans) {
			const existing = tx.select({id: loans.id}).from(loans).where(eq(loans.key, loan.key)).get();
			if (existing) {
				continue;
			}
			tx.insert(loans)
				.values({key: loan.key, name: loan.name, monthlyPaymentCents: loan.monthlyPaymentCents ?? null})
				.onConflictDoNothing()
				.run();
			loansCreated++;
		}
		if (catalog.profileDefaults) {
			const updates: Partial<typeof profile.$inferInsert> = {};
			if (catalog.profileDefaults.fiDefinition) {
				updates.fiDefinition = catalog.profileDefaults.fiDefinition;
			}
			if (catalog.profileDefaults.seriousInvestmentStart) {
				updates.seriousInvestmentStart = catalog.profileDefaults.seriousInvestmentStart;
			}
			if (catalog.profileDefaults.similarSalaryStart) {
				updates.similarSalaryStart = catalog.profileDefaults.similarSalaryStart;
			}
			if (catalog.profileDefaults.yearStart) {
				updates.yearStart = catalog.profileDefaults.yearStart;
			}
			if (Object.keys(updates).length > 0) {
				tx.update(profile).set(updates).where(eq(profile.id, 1)).run();
			}
		}
	});
	return {accountsCreated, loansCreated};
};

/**
 * Reprise des données historiques locales :
 * 1. Applique `data/personal-catalog.json` s'il est présent ;
 * 2. Importe `Banque*.xlsx` puis `Budget*.xlsx` depuis `importDir` s'ils sont présents ;
 * 3. Lance les contrôles de cohérence.
 */
export const runPersonalMigration = async (
	db: Db,
	{dryRun = false, importDir = IMPORT_DIR}: {dryRun?: boolean; importDir?: string} = {}
): Promise<PersonalMigrationResult> => {
	const catalogResult = dryRun ? {accountsCreated: 0, loansCreated: 0} : ensurePersonalCatalog(db);
	const filesImported: Array<{file: string; report: ImportReport}> = [];

	if (existsSync(importDir)) {
		const files = readdirSync(importDir)
			.filter((file) => file.endsWith('.xlsx'))
			.map((file) => resolve(importDir, file));

		for (const file of files.filter((f) => /banque/i.test(basename(f)))) {
			const report = await importBanque({db, input: file, fileName: basename(file), dryRun});
			filesImported.push({file: basename(file), report});
			if (!dryRun) {
				recordConflicts(db, report.conflicts);
			}
		}
		for (const file of files.filter((f) => /budget/i.test(basename(f)))) {
			const report = await importBudgetAnnuel({db, input: file, fileName: basename(file), dryRun});
			filesImported.push({file: basename(file), report});
		}
	}

	const maybeReport = await importFromMaybe(db, {dryRun});
	if (maybeReport) {
		filesImported.push({file: 'Maybe Finance (import ponctuel)', report: maybeReport});
	}

	const openAlerts = dryRun ? 0 : runChecks(db).open;
	return {
		accountsCreated: catalogResult.accountsCreated,
		loansCreated: catalogResult.loansCreated,
		filesImported,
		openAlerts,
	};
};
