import {app} from 'electron';
import path from 'node:path';

/**
 * Emplacements de la version de bureau, selon les conventions de chaque système :
 * - Windows : `%LOCALAPPDATA%\Open Finance` (données locales, jamais dans le profil itinérant) ;
 * - macOS : `~/Library/Application Support/Open Finance` ;
 * - Linux : `~/.config/Open Finance`.
 * Les sauvegardes chiffrées vont dans `Documents/Open Finance/Sauvegardes`, visibles et faciles à copier ailleurs.
 */
export const APP_NAME = 'Open Finance';

/** À appeler avant `app.whenReady()` : fixe le dossier de l'application (Windows : données locales). */
export const configureUserDataPath = (): void => {
	app.setName(APP_NAME);
	if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
		app.setPath('userData', path.join(process.env.LOCALAPPDATA, APP_NAME));
	}
};

export interface DesktopPaths {
	/** Racine de l'application (réglages de bureau, secrets, journaux) */
	readonly root: string;
	/** Données financières : base SQLite `open-finance.db`, documents, rapports (équivalent de `data/`) */
	readonly dataDir: string;
	/** Sauvegardes chiffrées `.ofbak` */
	readonly backupDir: string;
	/** Phrase de passe des sauvegardes, hors de `dataDir` (sinon une sauvegarde contiendrait sa propre clé) */
	readonly secretsDir: string;
	readonly logsDir: string;
	/** Serveur Next autonome livré avec l'application */
	readonly serverDir: string;
}

export const desktopPaths = (): DesktopPaths => {
	// Dossier de test (`OPEN_FINANCE_DESKTOP_HOME`) : tout y est rangé, sauvegardes comprises
	const testHome = process.env.OPEN_FINANCE_DESKTOP_HOME;
	const root = testHome ?? app.getPath('userData');
	return {
		root,
		dataDir: path.join(root, 'data'),
		backupDir: testHome ? path.join(testHome, 'Sauvegardes') : path.join(app.getPath('documents'), APP_NAME, 'Sauvegardes'),
		secretsDir: path.join(root, 'secrets'),
		logsDir: path.join(root, 'logs'),
		// Installée : `resources/server` ; en développement (`npm run electron:start`) : `build/electron/server`
		serverDir: app.isPackaged ? path.join(process.resourcesPath, 'server') : path.join(app.getAppPath(), '..', 'server'),
	};
};
