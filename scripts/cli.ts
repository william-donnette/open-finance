/**
 * Commandes en ligne d'Open Finance : `npm run cli -- <commande> [options]`.
 * Elles appellent les mêmes services que l'application (imports idempotents, contrôles, sauvegarde).
 */
import {basename, resolve} from 'node:path';
import {readdirSync} from 'node:fs';
import {createBackup, exportJson, importJson, restoreBackup} from '@server/backup/backup';
import {exportCsvToFile, importCsvFromFile} from '@server/backup/csv-export';
import {recordConflicts, runChecks} from '@server/checks/run-checks';
import {closeDb, getDb} from '@server/db/client';
import {IMPORT_DIR} from '@server/env';
import {importBanque} from '@server/importers/excel-banque';
import {importBudgetAnnuel} from '@server/importers/excel-budget-annuel';
import {importFromMaybe} from '@server/importers/maybe-import';
import {seedDemo} from '@server/importers/seed-demo';
import type {ImportReport} from '@server/importers/writer';
import {runPersonalMigration} from '@server/migrations/personal-data';
import {generateMonthlyReport} from '@server/reports/monthly';
import {runDailySync} from '@server/scheduler/jobs';

const args = process.argv.slice(2);
const command = args[0];
const hasFlag = (name: string): boolean => args.includes(`--${name}`);
const option = (name: string): string | undefined => {
	const index = args.indexOf(`--${name}`);
	return index >= 0 ? args[index + 1] : undefined;
};
/** Premier argument qui n'est ni une option ni la valeur d'une option. */
const positional = (): string | undefined =>
	args.slice(1).find((arg, index, all) => !arg.startsWith('--') && !(all[index - 1]?.startsWith('--') && all[index - 1] !== '--dry-run'));

const printReport = (title: string, report: ImportReport): void => {
	console.info(`\n${title}`);
	console.info(
		`  créées : ${report.created} · mises à jour : ${report.updated} · ignorées (déjà présentes) : ${report.skipped} · conflits : ${report.conflicts.length}`
	);
	for (const conflict of report.conflicts.slice(0, 20)) {
		console.info(
			`  ⚠ compte ${conflict.accountId} au ${conflict.date} : ${conflict.keptCents / 100} € (${conflict.keptSource}) gardé, ${conflict.ignoredCents / 100} € (${conflict.ignoredSource}) écarté`
		);
	}
	for (const warning of report.warnings) {
		console.info(`  ⚠ ${warning}`);
	}
};

const importExcel = async (): Promise<void> => {
	const dryRun = hasFlag('dry-run');
	const explicit = positional();
	const files = explicit
		? [resolve(explicit)]
		: readdirSync(IMPORT_DIR)
				.filter((file) => file.endsWith('.xlsx'))
				.map((file) => resolve(IMPORT_DIR, file));
	if (dryRun) {
		console.info('Simulation (--dry-run) : rien ne sera écrit.');
	}
	// Banque d'abord : le budget s'appuie sur les données de référence qu'elle complète
	for (const file of files.filter((f) => /banque/i.test(basename(f)))) {
		const report = await importBanque({db: getDb(), input: file, fileName: basename(file), dryRun});
		printReport(`Banque : ${basename(file)}`, report);
		if (!dryRun) {
			recordConflicts(getDb(), report.conflicts);
		}
	}
	for (const file of files.filter((f) => /budget/i.test(basename(f)))) {
		printReport(`Budget annuel : ${basename(file)}`, await importBudgetAnnuel({db: getDb(), input: file, fileName: basename(file), dryRun}));
	}
	if (!dryRun) {
		console.info(`\nContrôles : ${runChecks(getDb()).open} alerte(s) ouverte(s).`);
	}
};

const COMMANDS: Record<string, () => Promise<void>> = {
	'import-excel': importExcel,
	'import-maybe': async () => {
		const dryRun = hasFlag('dry-run');
		const report = await importFromMaybe(getDb(), {dryRun});
		if (!report) {
			console.info('Maybe Finance non configuré dans data/.env.');
			return;
		}
		printReport('Import ponctuel Maybe Finance', report);
	},
	sync: async () => {
		console.info(JSON.stringify(await runDailySync(getDb()), null, 2));
	},
	checks: async () => {
		const result = runChecks(getDb());
		console.info(`${result.open} alerte(s) ouverte(s), ${result.resolved} résolue(s).`);
	},
	report: async () => {
		const report = await generateMonthlyReport(getDb(), {month: option('month')});
		console.info(`Rapport ${report.month} généré${report.advice ? ' avec les conseils de l’assistant' : ' (assistant indisponible)'}.`);
	},
	backup: async () => {
		console.info(`Sauvegarde chiffrée : ${await createBackup({passphrase: option('passphrase'), destination: option('to')})}`);
	},
	restore: async () => {
		const archive = positional();
		if (!archive) {
			throw new Error('Usage : restore <archive.ofbak> [--passphrase …]');
		}
		await restoreBackup({archive: resolve(archive), passphrase: option('passphrase')});
		console.info('Restauration terminée.');
	},
	'export-json': async () => {
		console.info(`Export JSON : ${exportJson(getDb(), option('to'))}`);
	},
	'import-json': async () => {
		const file = positional();
		if (!file) {
			throw new Error('Usage : import-json <fichier.json>');
		}
		importJson(getDb(), resolve(file));
		console.info('Import JSON terminé.');
	},
	'export-csv': async () => {
		console.info(`Export CSV complet : ${exportCsvToFile(getDb(), option('to'))}`);
	},
	'import-csv': async () => {
		const file = positional();
		if (!file) {
			throw new Error('Usage : import-csv <fichier.csv> [--replace] [--dry-run]');
		}
		const dryRun = hasFlag('dry-run');
		const replace = hasFlag('replace');
		const result = importCsvFromFile(getDb(), resolve(file), {dryRun, replace});
		console.info(
			`${dryRun ? 'Aperçu' : 'Import'} CSV (${replace ? 'remplacement complet' : 'fusion'}) : ${result.imported} ligne(s) importée(s), ${result.skipped} ignorée(s).`
		);
		for (const [section, total] of Object.entries(result.bySection)) {
			console.info(`  · ${section} : ${total}`);
		}
	},
	'seed-demo': async () => {
		seedDemo(getDb());
		console.info('Jeu de démonstration créé.');
	},
	'migrate-personal': async () => {
		const dryRun = hasFlag('dry-run');
		const result = await runPersonalMigration(getDb(), {dryRun});
		console.info(`Catalogue personnel : ${result.accountsCreated} compte(s), ${result.loansCreated} crédit(s) ajouté(s).`);
		for (const item of result.filesImported) {
			printReport(item.file, item.report);
		}
		if (!dryRun) {
			console.info(`\nContrôles : ${result.openAlerts} alerte(s) ouverte(s).`);
		}
	},
};

const main = async (): Promise<void> => {
	const run = command ? COMMANDS[command] : undefined;
	if (!run) {
		console.info(`Commandes : ${Object.keys(COMMANDS).join(', ')}`);
		process.exitCode = 1;
		return;
	}
	await run();
};

main()
	.catch((error: unknown) => {
		console.error(error instanceof Error ? error.message : error);
		process.exitCode = 1;
	})
	.finally(() => closeDb());
