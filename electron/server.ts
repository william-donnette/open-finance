import {utilityProcess, type UtilityProcess} from 'electron';
import {createWriteStream, existsSync, mkdirSync, statSync, truncateSync} from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type {DesktopPaths} from './paths';

/** Port préféré, stable d'un lancement à l'autre (préférences du navigateur intégré conservées) ; un autre s'il est pris. */
const PREFERRED_PORT = 47_823;
const MAX_LOG_BYTES = 5 * 1024 * 1024;

const portIsFree = (port: number): Promise<boolean> =>
	new Promise((resolve) => {
		const probe = net.createServer();
		probe.once('error', () => resolve(false));
		probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
	});

const anyFreePort = (): Promise<number> =>
	new Promise((resolve, reject) => {
		const probe = net.createServer();
		probe.once('error', reject);
		probe.listen(0, '127.0.0.1', () => {
			const address = probe.address();
			probe.close(() => (typeof address === 'object' && address ? resolve(address.port) : reject(new Error('Aucun port libre'))));
		});
	});

const choosePort = async (): Promise<number> => ((await portIsFree(PREFERRED_PORT)) ? PREFERRED_PORT : anyFreePort());

export interface RunningServer {
	readonly url: string;
	readonly process: UtilityProcess;
}

/**
 * Démarre le serveur Next autonome dans un processus utilitaire d'Electron, sur 127.0.0.1 uniquement, avec les dossiers
 * de la version de bureau. Toujours en compte local unique : le mode multi-comptes est réservé aux serveurs.
 */
export const startServer = async ({paths, backupPassphrase}: {paths: DesktopPaths; backupPassphrase: string}): Promise<RunningServer> => {
	const serverScript = path.join(paths.serverDir, 'server.js');
	if (!existsSync(serverScript)) {
		throw new Error(`Serveur introuvable : ${serverScript}`);
	}
	for (const dir of [paths.dataDir, paths.backupDir, paths.logsDir]) {
		mkdirSync(dir, {recursive: true});
	}
	const port = await choosePort();
	const env: Record<string, string> = {};
	for (const [key, value] of Object.entries(process.env)) {
		// Variables propres au serveur ignorées : la version de bureau fixe les siennes
		if (value !== undefined && !key.startsWith('AUTH_') && !['OPEN_FINANCE_ALLOWED_HOSTS', 'DATABASE_PATH', 'ELECTRON_RUN_AS_NODE'].includes(key)) {
			env[key] = value;
		}
	}
	Object.assign(env, {
		NODE_ENV: 'production',
		NEXT_TELEMETRY_DISABLED: '1',
		HOSTNAME: '127.0.0.1',
		PORT: String(port),
		DATA_DIR: paths.dataDir,
		BACKUP_DIR: paths.backupDir,
		BACKUP_PASSPHRASE: backupPassphrase,
		MIGRATIONS_DIR: path.join(paths.serverDir, 'drizzle'),
		OPEN_FINANCE_DESKTOP: 'true',
	});

	const logFile = path.join(paths.logsDir, 'serveur.log');
	if (existsSync(logFile) && statSync(logFile).size > MAX_LOG_BYTES) {
		truncateSync(logFile, 0);
	}
	const log = createWriteStream(logFile, {flags: 'a'});
	log.write(`\n── Démarrage ${new Date().toISOString()} (port ${port}) ──\n`);

	const child = utilityProcess.fork(serverScript, [], {cwd: paths.serverDir, env, stdio: 'pipe', serviceName: 'Open Finance — serveur'});
	child.stdout?.pipe(log);
	child.stderr?.pipe(log);

	const url = `http://127.0.0.1:${port}`;
	await waitForHealth(url, child);
	return {url, process: child};
};

/** Attend que le serveur réponde (migrations de la base comprises), ou échoue s'il s'arrête. */
const waitForHealth = async (url: string, child: UtilityProcess): Promise<void> => {
	let exited: number | null = null;
	child.once('exit', (code) => {
		exited = code;
	});
	const deadline = Date.now() + 90_000;
	while (Date.now() < deadline) {
		if (exited !== null) {
			throw new Error(`Le serveur s'est arrêté au démarrage (code ${exited}). Voir le journal serveur.log.`);
		}
		try {
			const response = await fetch(`${url}/api/health`);
			if (response.ok) {
				return;
			}
		} catch {
			// Pas encore prêt
		}
		await new Promise((resolve) => setTimeout(resolve, 300));
	}
	throw new Error('Le serveur ne répond pas après 90 secondes. Voir le journal serveur.log.');
};
