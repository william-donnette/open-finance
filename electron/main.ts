import {app, BrowserWindow, clipboard, dialog, Menu, shell, type MenuItemConstructorOptions} from 'electron';
import {configureUserDataPath, desktopPaths, type DesktopPaths} from './paths';
import {backupPassphrase} from './secrets';
import {hardenWebContents, SECURE_WEB_PREFERENCES, setAppOrigin} from './security';
import {startServer, type RunningServer} from './server';
import {text} from './texts';

/**
 * Version de bureau d'Open Finance : lance le serveur local (compte unique, sans connexion)
 * puis affiche l'application dans une fenêtre verrouillée. Les données sont rangées dans le dossier
 * de l'application du système (voir `paths.ts`).
 */

configureUserDataPath();
hardenWebContents();

if (!app.requestSingleInstanceLock()) {
	app.quit();
}

let mainWindow: BrowserWindow | null = null;
let server: RunningServer | null = null;
let quitting = false;

const escapeHtml = (value: string): string => value.replace(/[&<>"]/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[c] ?? c);

/** Écran d'attente pendant le démarrage du serveur (page statique, sans script). */
const loadingPage = (): string =>
	`data:text/html;charset=utf-8,${encodeURIComponent(`<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif;background:#f5f5f5;color:#1f1f1f}main{text-align:center;max-width:420px}h1{font-size:20px;margin:0 0 8px}p{color:#666;font-size:14px;margin:0}.dot{width:10px;height:10px;border-radius:50%;background:#1677ff;margin:0 auto 20px;animation:p 1s infinite alternate}@keyframes p{from{opacity:.2}to{opacity:1}}</style></head><body><main><div class="dot"></div><h1>${escapeHtml(text('starting'))}</h1><p>${escapeHtml(text('startingHint'))}</p></main></body></html>`)}`;

const createWindow = (): BrowserWindow => {
	const window = new BrowserWindow({
		width: 1360,
		height: 900,
		minWidth: 960,
		minHeight: 640,
		title: 'Open Finance',
		backgroundColor: '#f5f5f5',
		show: false,
		webPreferences: SECURE_WEB_PREFERENCES,
	});
	window.once('ready-to-show', () => window.show());
	return window;
};

const showPassphrase = async (paths: DesktopPaths): Promise<void> => {
	const passphrase = backupPassphrase(paths.secretsDir);
	const options = {
		type: 'info' as const,
		title: text('passphraseTitle'),
		message: text('passphraseTitle'),
		detail: `${passphrase}\n\n${text('passphraseText')}`,
		buttons: [text('copy'), text('close')],
		defaultId: 1,
		cancelId: 1,
	};
	const {response} = mainWindow ? await dialog.showMessageBox(mainWindow, options) : await dialog.showMessageBox(options);
	if (response === 0) {
		clipboard.writeText(passphrase);
	}
};

const buildMenu = (paths: DesktopPaths): void => {
	const isMac = process.platform === 'darwin';
	const template: Array<MenuItemConstructorOptions> = [
		...(isMac ? [{role: 'appMenu' as const}] : []),
		{
			label: text('menuFile'),
			submenu: [
				{label: text('openData'), click: () => void shell.openPath(paths.dataDir)},
				{label: text('openBackups'), click: () => void shell.openPath(paths.backupDir)},
				{label: text('showPassphrase'), click: () => void showPassphrase(paths)},
				{type: 'separator'},
				{label: text('quit'), role: 'quit'},
			],
		},
		{label: text('menuEdit'), role: 'editMenu'},
		{
			label: text('menuView'),
			submenu: [
				{label: text('reload'), role: 'reload'},
				...(app.isPackaged ? [] : [{role: 'toggleDevTools' as const}]),
				{type: 'separator'},
				{label: text('zoomReset'), role: 'resetZoom'},
				{label: text('zoomIn'), role: 'zoomIn'},
				{label: text('zoomOut'), role: 'zoomOut'},
				{type: 'separator'},
				{label: text('fullscreen'), role: 'togglefullscreen'},
			],
		},
		{
			label: text('menuHelp'),
			submenu: [
				{label: text('openLogs'), click: () => void shell.openPath(paths.logsDir)},
				{
					label: text('about'),
					click: () =>
						void dialog.showMessageBox({
							type: 'info',
							title: text('about'),
							message: 'Open Finance',
							detail: text('aboutText', {version: app.getVersion(), dir: paths.root}),
							buttons: [text('ok')],
						}),
				},
			],
		},
	];
	Menu.setApplicationMenu(Menu.buildFromTemplate(template));
};

const fatal = async (paths: DesktopPaths | null, error: unknown): Promise<void> => {
	const detail = `${error instanceof Error ? error.message : String(error)}${paths ? `\n\n${text('fatalHint', {dir: paths.logsDir})}` : ''}`;
	await dialog.showMessageBox({type: 'error', title: text('fatalTitle'), message: text('fatalTitle'), detail, buttons: [text('ok')]});
	quitting = true;
	app.quit();
};

const start = async (): Promise<void> => {
	const paths = desktopPaths();
	try {
		buildMenu(paths);
		mainWindow = createWindow();
		mainWindow.on('closed', () => {
			mainWindow = null;
		});
		await mainWindow.loadURL(loadingPage());

		server = await startServer({paths, backupPassphrase: backupPassphrase(paths.secretsDir)});
		server.process.once('exit', (code) => {
			if (!quitting) {
				void fatal(paths, new Error(`Le serveur s'est arrêté (code ${code}).`));
			}
		});
		setAppOrigin(server.url);
		if (mainWindow) {
			await mainWindow.loadURL(server.url);
		}
	} catch (error) {
		await fatal(paths, error);
	}
};

app.on('second-instance', () => {
	if (mainWindow) {
		if (mainWindow.isMinimized()) {
			mainWindow.restore();
		}
		mainWindow.focus();
	}
});

app.on('window-all-closed', () => {
	app.quit();
});

app.on('before-quit', () => {
	quitting = true;
	server?.process.kill();
});

app.whenReady()
	.then(start)
	.catch((error: unknown) => fatal(null, error));
