import {app, session, shell, type WebPreferences} from 'electron';

/** Préférences de toute fenêtre : aucun accès à Node, isolation du contexte, bac à sable. */
export const SECURE_WEB_PREFERENCES: WebPreferences = {
	contextIsolation: true,
	sandbox: true,
	nodeIntegration: false,
	webviewTag: false,
	spellcheck: false,
};

let appOrigin: string | null = null;

/** Origine du serveur local (`http://127.0.0.1:<port>`), seule autorisée dans les fenêtres. */
export const setAppOrigin = (url: string): void => {
	appOrigin = new URL(url).origin;
};

const isAppUrl = (url: string): boolean => {
	try {
		return appOrigin !== null && new URL(url).origin === appOrigin;
	} catch {
		return false;
	}
};

/** Liens externes (documentation, sites des banques) : ouverts dans le navigateur du système, jamais dans l'application. */
const openExternally = (url: string): void => {
	if (/^https?:\/\//i.test(url)) {
		void shell.openExternal(url);
	}
};

/**
 * Durcissement du navigateur intégré : seule l'application locale s'y affiche ; tout autre lien part dans le navigateur
 * du système ; aucune permission (caméra, micro, notifications…) sauf l'écriture du presse-papiers (copie des codes).
 */
export const hardenWebContents = (): void => {
	app.on('web-contents-created', (_, contents) => {
		contents.setWindowOpenHandler(({url}) => {
			if (isAppUrl(url)) {
				// Aperçu d'un document déposé, rapport : nouvelle fenêtre aussi verrouillée
				return {action: 'allow', overrideBrowserWindowOptions: {autoHideMenuBar: true, webPreferences: SECURE_WEB_PREFERENCES}};
			}
			openExternally(url);
			return {action: 'deny'};
		});
		contents.on('will-navigate', (event, url) => {
			if (!isAppUrl(url)) {
				event.preventDefault();
				openExternally(url);
			}
		});
		contents.on('will-attach-webview', (event) => event.preventDefault());
	});
	app.whenReady()
		.then(() => {
			session.defaultSession.setPermissionRequestHandler((_, permission, callback) => callback(permission === 'clipboard-sanitized-write'));
			session.defaultSession.setPermissionCheckHandler((_, permission) => permission === 'clipboard-sanitized-write');
		})
		.catch(() => undefined);
};
