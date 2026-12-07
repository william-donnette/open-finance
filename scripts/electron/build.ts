/**
 * Assemble la version de bureau (Electron) à partir du build Next autonome :
 *   node scripts/electron/build.ts            → prépare build/electron (lancement : npm run electron:start)
 *   node scripts/electron/build.ts --package  → crée en plus l'installateur dans dist/electron
 * À lancer après `next build`, sur le système visé (Windows, macOS ou Linux) : les modules natifs embarqués sont
 * ceux du système de construction. Installateurs non signés : avertissement du système au premier lancement.
 */
import {build as esbuild} from 'esbuild';
import {cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const OUT = path.join(ROOT, 'build', 'electron');
const SERVER = path.join(OUT, 'server');
const APP = path.join(OUT, 'app');
const STANDALONE = path.join(ROOT, '.next', 'standalone');

interface RootPackage {
	readonly version: string;
	readonly description?: string;
	readonly license?: string;
}

const rootPackage = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as RootPackage;
const electronVersion = (JSON.parse(readFileSync(path.join(ROOT, 'node_modules', 'electron', 'package.json'), 'utf8')) as {version: string}).version;

/** Fichiers qui ne doivent jamais partir dans un installateur : secrets, données personnelles, sauvegardes. */
const FORBIDDEN = [/^\.env(\..*)?$/, /\.db(-wal|-shm)?$/, /\.ofbak$/];
const FORBIDDEN_DIRS = new Set(['data', 'backups', 'coverage', '.git']);

const scrubServer = (dir: string, depth = 0): Array<string> => {
	const removed: Array<string> = [];
	for (const entry of readdirSync(dir, {withFileTypes: true})) {
		const full = path.join(dir, entry.name);
		const inNodeModules = full.includes(`${path.sep}node_modules${path.sep}`);
		if (entry.isDirectory()) {
			if (depth === 0 && FORBIDDEN_DIRS.has(entry.name)) {
				rmSync(full, {recursive: true, force: true});
				removed.push(path.relative(SERVER, full));
			} else {
				removed.push(...scrubServer(full, depth + 1));
			}
		} else if (!inNodeModules && FORBIDDEN.some((pattern) => pattern.test(entry.name))) {
			rmSync(full, {force: true});
			removed.push(path.relative(SERVER, full));
		}
	}
	return removed;
};

const prepare = async (): Promise<void> => {
	if (!existsSync(path.join(STANDALONE, 'server.js'))) {
		throw new Error('Build Next autonome introuvable : lancez d’abord `npm run build`.');
	}
	rmSync(OUT, {recursive: true, force: true});
	mkdirSync(APP, {recursive: true});

	// Serveur : même contenu que l'image Docker (standalone, fichiers statiques, traductions, migrations). Liste
	// blanche : le traçage de Next recopie aussi des fichiers du projet (sources, documentation) inutiles à l'exécution
	mkdirSync(SERVER, {recursive: true});
	for (const entry of ['server.js', 'package.json', '.next', 'node_modules']) {
		cpSync(path.join(STANDALONE, entry), path.join(SERVER, entry), {recursive: true, verbatimSymlinks: true});
	}
	cpSync(path.join(ROOT, '.next', 'static'), path.join(SERVER, '.next', 'static'), {recursive: true});
	cpSync(path.join(ROOT, 'public'), path.join(SERVER, 'public'), {recursive: true});
	cpSync(path.join(ROOT, 'drizzle'), path.join(SERVER, 'drizzle'), {recursive: true});
	const removed = scrubServer(SERVER);
	if (removed.length > 0) {
		console.info(`Retirés du serveur embarqué : ${removed.join(', ')}`);
	}

	// Processus principal Electron en un seul fichier
	await esbuild({
		entryPoints: [path.join(ROOT, 'electron', 'main.ts')],
		bundle: true,
		platform: 'node',
		format: 'cjs',
		target: 'node22',
		external: ['electron'],
		outfile: path.join(APP, 'main.cjs'),
		logLevel: 'warning',
	});
	writeFileSync(
		path.join(APP, 'package.json'),
		`${JSON.stringify(
			{
				name: 'open-finance',
				productName: 'Open Finance',
				version: rootPackage.version,
				description: rootPackage.description ?? 'Tableau de bord de finances personnelles, local et privé.',
				license: rootPackage.license ?? 'MIT',
				author: 'Open Finance',
				main: 'main.cjs',
			},
			null,
			2
		)}\n`
	);
	const sizeMb = (dir: string): number => {
		let total = 0;
		const visit = (current: string): void => {
			for (const entry of readdirSync(current, {withFileTypes: true})) {
				const full = path.join(current, entry.name);
				if (entry.isDirectory()) {
					visit(full);
				} else if (entry.isFile()) {
					total += statSync(full).size;
				}
			}
		};
		visit(dir);
		return Math.round(total / 1e6);
	};
	console.info(`Version de bureau prête dans build/electron (serveur ${sizeMb(SERVER)} Mo, Electron ${electronVersion}).`);
};

const packageInstaller = async (): Promise<void> => {
	// Installateurs non signés : pas de recherche de certificat
	process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
	const {build} = await import('electron-builder');
	const icon = path.join(ROOT, 'electron', 'icon.png');
	await build({
		publish: 'never',
		config: {
			appId: 'org.openfinance.desktop',
			productName: 'Open Finance',
			copyright: 'Open Finance — licence MIT',
			electronVersion,
			directories: {app: APP, output: path.join(ROOT, 'dist', 'electron'), buildResources: path.join(ROOT, 'electron')},
			// Serveur hors de l'archive asar : fichiers lus et modules natifs chargés directement
			// Serveur copié tel quel dans les ressources, hors de l'archive asar (fichiers lus et modules natifs chargés
			// directement) ; copie manuelle car electron-builder écarte les `node_modules` des ressources supplémentaires
			afterPack: async (context) => {
				const resources =
					context.electronPlatformName === 'darwin'
						? path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources')
						: path.join(context.appOutDir, 'resources');
				cpSync(SERVER, path.join(resources, 'server'), {recursive: true, verbatimSymlinks: true});
			},
			// L'application Electron ne contient que le processus principal (un seul fichier, sans dépendance) : le serveur
			// et ses modules sont dans `resources/server`
			files: ['main.cjs', 'package.json', '!node_modules/**/*'],
			asar: true,
			npmRebuild: false,
			artifactName: 'Open-Finance-${version}-${os}-${arch}.${ext}',
			win: {target: [{target: 'nsis', arch: [process.arch === 'arm64' ? 'arm64' : 'x64']}], icon},
			nsis: {
				oneClick: false,
				perMachine: false,
				allowToChangeInstallationDirectory: true,
				createDesktopShortcut: true,
				createStartMenuShortcut: true,
				shortcutName: 'Open Finance',
				// Les données de l'utilisateur (%LOCALAPPDATA%\Open Finance) sont conservées à la désinstallation
				deleteAppDataOnUninstall: false,
			},
			mac: {target: [{target: 'dmg', arch: [process.arch === 'arm64' ? 'arm64' : 'x64']}], icon, category: 'public.app-category.finance', identity: '-'},
			linux: {target: [{target: 'AppImage', arch: [process.arch === 'arm64' ? 'arm64' : 'x64']}], icon, category: 'Office'},
		},
	});
	console.info('Installateur créé dans dist/electron.');
};

await prepare();
if (process.argv.includes('--package')) {
	await packageInstaller();
}
