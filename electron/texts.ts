import {app} from 'electron';

/** Textes de la fenêtre de bureau (menus, dialogues), en français ou en anglais selon la langue du système. */
const FR = {
	starting: 'Démarrage d’Open Finance…',
	startingHint: 'Préparation de la base de données. Le premier lancement peut prendre quelques secondes.',
	fatalTitle: 'Open Finance n’a pas pu démarrer',
	fatalHint: 'Les journaux sont dans : {{dir}}',
	menuFile: 'Fichier',
	openData: 'Ouvrir le dossier des données',
	openBackups: 'Ouvrir le dossier des sauvegardes',
	showPassphrase: 'Phrase de passe des sauvegardes…',
	passphraseTitle: 'Phrase de passe des sauvegardes',
	passphraseText:
		'Notez cette phrase de passe hors de cet ordinateur (gestionnaire de mots de passe, papier). Elle est indispensable pour restaurer une sauvegarde sur un autre ordinateur.',
	copy: 'Copier',
	close: 'Fermer',
	quit: 'Quitter',
	menuView: 'Affichage',
	reload: 'Recharger',
	zoomIn: 'Zoom avant',
	zoomOut: 'Zoom arrière',
	zoomReset: 'Taille réelle',
	fullscreen: 'Plein écran',
	menuEdit: 'Édition',
	menuHelp: 'Aide',
	openLogs: 'Ouvrir le dossier des journaux',
	about: 'À propos d’Open Finance',
	aboutText: 'Version {{version}}. Vos données restent sur cet ordinateur : {{dir}}',
	ok: 'OK',
};

type Texts = typeof FR;

const EN: Texts = {
	starting: 'Starting Open Finance…',
	startingHint: 'Preparing the database. The first launch can take a few seconds.',
	fatalTitle: 'Open Finance could not start',
	fatalHint: 'Logs are in: {{dir}}',
	menuFile: 'File',
	openData: 'Open data folder',
	openBackups: 'Open backups folder',
	showPassphrase: 'Backup passphrase…',
	passphraseTitle: 'Backup passphrase',
	passphraseText: 'Write this passphrase down outside this computer (password manager, paper). You need it to restore a backup on another computer.',
	copy: 'Copy',
	close: 'Close',
	quit: 'Quit',
	menuView: 'View',
	reload: 'Reload',
	zoomIn: 'Zoom in',
	zoomOut: 'Zoom out',
	zoomReset: 'Actual size',
	fullscreen: 'Full screen',
	menuEdit: 'Edit',
	menuHelp: 'Help',
	openLogs: 'Open logs folder',
	about: 'About Open Finance',
	aboutText: 'Version {{version}}. Your data stays on this computer: {{dir}}',
	ok: 'OK',
};

export type TextKey = keyof Texts;

/** Texte traduit, variables `{{nom}}` remplacées. */
export const text = (key: TextKey, values: Readonly<Record<string, string>> = {}): string => {
	const source = app.getLocale().toLowerCase().startsWith('fr') ? FR : EN;
	return source[key].replace(/\{\{(\w+)\}\}/g, (_, name: string) => values[name] ?? '');
};
