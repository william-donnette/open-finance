/**
 * Commandes en ligne d'Open Finance : `npm run cli -- <commande> [options]`.
 * Elles appellent les mêmes services que l'application (contrôles, rapport, sauvegarde, export/import, réinitialisation).
 */
import {resolve} from 'node:path';
import {createBackup, exportJson, importJson, resetDatabase, restoreBackup} from '@server/backup/backup';
import {exportCsvToFile, importCsvFromFile} from '@server/backup/csv-export';
import {runChecks} from '@server/checks/run-checks';
import {adoptLocalData, createUser, resetTwoFactor, setPassword} from '@server/auth/admin';
import {findUserByUsername, listUsers} from '@server/auth/users';
import {closeAllDbs, getDb} from '@server/db/client';
import {seedDemo} from '@server/importers/seed-demo';
import {generateMonthlyReport} from '@server/reports/monthly';
import {runDailySync} from '@server/scheduler/jobs';
import {recategorizeTransactions} from '@server/services/categorization';
import {accountContextFor, authEnabled, localAccount, runAsAccount, type AccountContext} from '@server/tenancy/account-context';

const args = process.argv.slice(2);
const command = args[0];
const hasFlag = (name: string): boolean => args.includes(`--${name}`);
const option = (name: string): string | undefined => {
	const index = args.indexOf(`--${name}`);
	return index >= 0 ? args[index + 1] : undefined;
};
/** Premier argument qui n'est ni une option ni la valeur d'une option. */
const positional = (): string | undefined =>
	args
		.slice(1)
		.find((arg, index, all) => !arg.startsWith('--') && !(all[index - 1]?.startsWith('--') && !['--dry-run', '--replace', '--yes'].includes(all[index - 1] ?? '')));

/** Mot de passe lu sur l'entrée standard (jamais en argument : il resterait dans l'historique du shell). */
const readPassword = async (): Promise<string> => {
	const chunks: Array<Buffer> = [];
	for await (const chunk of process.stdin) {
		chunks.push(Buffer.from(chunk as Uint8Array));
	}
	return Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '');
};

const requireUsername = (usage: string): string => {
	const name = positional();
	if (!name) {
		throw new Error(`Usage : ${usage}`);
	}
	return name;
};

const requireAuth = (): void => {
	if (!authEnabled()) {
		throw new Error('Commande réservée au mode multi-comptes (AUTH_ENABLED=true).');
	}
};

/** Administration des comptes du mode multi-comptes (hors de toute base de compte). */
const USER_COMMANDS: Record<string, () => Promise<void>> = {
	'user-create': async () => {
		requireAuth();
		const name = requireUsername('echo "<mot de passe>" | npm run cli -- user-create <identifiant> [--adopt-local-data]');
		await createUser({name, password: await readPassword()});
		console.info(`Compte ${name.toLowerCase()} créé. La double authentification sera demandée à la première connexion.`);
		if (hasFlag('adopt-local-data')) {
			const moved = await adoptLocalData(name);
			console.info(moved.length > 0 ? `Données locales reprises : ${moved.join(', ')}.` : 'Aucune donnée locale à reprendre.');
		}
	},
	'user-list': async () => {
		requireAuth();
		for (const user of await listUsers()) {
			console.info(`${user.username ?? '?'}\t${user.twoFactorEnabled ? 'double authentification active' : 'double authentification à activer'}`);
		}
	},
	'user-set-password': async () => {
		requireAuth();
		const name = requireUsername('echo "<mot de passe>" | npm run cli -- user-set-password <identifiant>');
		await setPassword({name, password: await readPassword()});
		console.info(`Mot de passe de ${name} remplacé, sessions fermées.`);
	},
	'user-reset-2fa': async () => {
		requireAuth();
		const name = requireUsername('npm run cli -- user-reset-2fa <identifiant>');
		await resetTwoFactor(name);
		console.info(`Double authentification de ${name} réinitialisée : à réenregistrer à la prochaine connexion.`);
	},
};

/** Compte visé par une commande de données : le compte local, ou `--account <identifiant>` en mode multi-comptes. */
const targetAccount = async (): Promise<AccountContext> => {
	if (!authEnabled()) {
		return localAccount();
	}
	const name = option('account');
	if (!name) {
		throw new Error('Mode multi-comptes : précisez le compte avec --account <identifiant>.');
	}
	const user = await findUserByUsername(name);
	if (!user) {
		throw new Error(`Compte inconnu : ${name}`);
	}
	return accountContextFor(user.id);
};

const COMMANDS: Record<string, () => Promise<void>> = {
	sync: async () => {
		console.info(JSON.stringify(await runDailySync(getDb()), null, 2));
	},
	checks: async () => {
		const result = runChecks(getDb());
		console.info(`${result.open} alerte(s) ouverte(s), ${result.resolved} résolue(s).`);
	},
	recategorize: async () => {
		const result = recategorizeTransactions(getDb());
		console.info(`${result.recategorized} opération(s) recatégorisée(s), ${result.paired} virement(s) interne(s) apparié(s).`);
	},
	report: async () => {
		const report = await generateMonthlyReport(getDb(), {month: option('month')});
		console.info(`Rapport ${report.month} généré.`);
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
	reset: async () => {
		if (!hasFlag('yes')) {
			throw new Error('Confirmation requise : relancez avec `reset --yes` après avoir vérifié votre sauvegarde.');
		}
		resetDatabase(getDb());
		console.info('Base réinitialisée : seules les données de référence sont conservées.');
	},
	'seed-demo': async () => {
		seedDemo(getDb());
		console.info('Jeu de démonstration créé.');
	},
};

const main = async (): Promise<void> => {
	const userCommand = command ? USER_COMMANDS[command] : undefined;
	if (userCommand) {
		await userCommand();
		return;
	}
	const run = command ? COMMANDS[command] : undefined;
	if (!run) {
		console.info(`Commandes : ${[...Object.keys(COMMANDS), ...Object.keys(USER_COMMANDS)].join(', ')}`);
		process.exitCode = 1;
		return;
	}
	await runAsAccount(await targetAccount(), run);
};

main()
	.catch((error: unknown) => {
		console.error(error instanceof Error ? error.message : error);
		process.exitCode = 1;
	})
	.finally(() => closeAllDbs());
