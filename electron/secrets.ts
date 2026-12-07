import {safeStorage} from 'electron';
import {randomBytes} from 'node:crypto';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';

/**
 * Phrase de passe des sauvegardes de la version de bureau : générée au premier lancement (256 bits), chiffrée par le
 * trousseau du système (DPAPI sous Windows, Trousseau sous macOS, libsecret sous Linux) quand il est disponible, et
 * rangée hors du dossier des données. Elle est montrée à la demande (menu Fichier) pour être notée ailleurs.
 */
export const backupPassphrase = (secretsDir: string): string => {
	mkdirSync(secretsDir, {recursive: true});
	const encrypted = path.join(secretsDir, 'backup-passphrase.bin');
	const plain = path.join(secretsDir, 'backup-passphrase.txt');
	if (existsSync(encrypted) && safeStorage.isEncryptionAvailable()) {
		return safeStorage.decryptString(readFileSync(encrypted));
	}
	if (existsSync(plain)) {
		return readFileSync(plain, 'utf8').trim();
	}
	const passphrase = randomBytes(32).toString('base64url');
	if (safeStorage.isEncryptionAvailable()) {
		writeFileSync(encrypted, safeStorage.encryptString(passphrase), {mode: 0o600});
	} else {
		// Sans trousseau (certains Linux) : fichier lisible par l'utilisateur seul
		writeFileSync(plain, passphrase, {mode: 0o600});
	}
	return passphrase;
};
