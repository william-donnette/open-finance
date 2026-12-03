import 'server-only';
import {existsSync, readFileSync} from 'node:fs';
import path from 'node:path';

/**
 * Configuration serveur. Les variables non secrètes viennent de l'environnement (`.env` à la racine, chargé par
 * Next) ; les secrets des connecteurs viennent de `data/.env`, sauvegardé (chiffré) avec les données.
 */

export const DATA_DIR = path.resolve(process.env.DATA_DIR ?? './data');
export const DATABASE_PATH = path.resolve(process.env.DATABASE_PATH ?? path.join(DATA_DIR, 'open-finance.db'));
export const IMPORT_DIR = path.join(DATA_DIR, 'import');
export const SECRETS_PATH = path.join(DATA_DIR, '.env');
export const BACKUP_DIR = path.resolve(process.env.BACKUP_DIR ?? './backups');

export const OLLAMA_HOST = process.env.OLLAMA_HOST ?? 'http://127.0.0.1:11434';
export const OLLAMA_MODEL = process.env.OLLAMA_MODEL ?? 'qwen2.5:7b';
/** Température basse : réponses stables */
export const OLLAMA_TEMPERATURE = Number(process.env.OLLAMA_TEMPERATURE ?? '0.2');

export const TIMEZONE = process.env.TZ ?? 'Europe/Paris';
export const SYNC_CRON = process.env.SYNC_CRON ?? '0 6 * * *';
export const REPORT_CRON = process.env.REPORT_CRON ?? '0 7 1 * *';
export const SCHEDULER_ENABLED = process.env.SCHEDULER_ENABLED !== 'false';

/** Lit un fichier `KEY=VALUE` (commentaires `#` et guillemets acceptés) en temps linéaire sans backtracking regex. */
export const parseEnvFile = (content: string): Record<string, string> => {
	const values: Record<string, string> = {};
	for (const line of content.split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith('#')) {
			continue;
		}
		const eqIndex = trimmed.indexOf('=');
		if (eqIndex <= 0) {
			continue;
		}
		const key = trimmed.slice(0, eqIndex).trim();
		if (!/^[A-Za-z_]\w*$/.test(key)) {
			continue;
		}
		const rawValue = trimmed.slice(eqIndex + 1).trim();
		values[key] =
			rawValue.length >= 2 &&
			((rawValue.startsWith('"') && rawValue.endsWith('"')) || (rawValue.startsWith("'") && rawValue.endsWith("'")))
				? rawValue.slice(1, -1)
				: rawValue;
	}
	return values;
};

/** Secret d'un connecteur : `data/.env` d'abord, puis l'environnement. `undefined` si absent (connecteur « non configuré »). */
export const readSecret = (name: string): string | undefined => {
	const fromFile = existsSync(SECRETS_PATH) ? parseEnvFile(readFileSync(SECRETS_PATH, 'utf8'))[name] : undefined;
	const value = fromFile ?? process.env[name];
	return value ? value : undefined;
};

/** Phrase de passe des sauvegardes : jamais lue depuis `data/` (la sauvegarde contiendrait sa propre clé). */
export const readBackupPassphrase = (): string | undefined => process.env.BACKUP_PASSPHRASE || undefined;
