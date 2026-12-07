import 'server-only';
import {ACCEPTED_MIME_TYPES, guessDocumentType, resolveMimeType} from '@core/documents/classify';
import type {DocumentType} from '@core/interfaces/finance';
import type {Db} from '@server/db/client';
import {balanceSnapshots, documents, holdings, loanSnapshots, transactions} from '@server/db/schema';
import {BadRequestError} from '@server/http/responses';
import {currentAccount} from '@server/tenancy/account-context';
import {createHash} from 'node:crypto';
import {mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {count, eq} from 'drizzle-orm';

/** Dossier des documents déposés du compte en cours, sauvegardé (chiffré) avec ses données. */
export const documentsDir = (): string => path.join(/* turbopackIgnore: true */ currentAccount().dataDir, 'documents');

/** Taille maximale d'un document déposé. */
export const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024;

export type DocumentRow = typeof documents.$inferSelect;

export interface StoredDocument {
	readonly document: DocumentRow;
	/** `true` si le même fichier (même empreinte) était déjà déposé */
	readonly duplicate: boolean;
}

/** Chemin absolu d'un document, refusé s'il sortait de `data/documents/`. */
export const documentFilePath = (document: Pick<DocumentRow, 'storedPath'>): string => {
	const root = path.resolve(/* turbopackIgnore: true */ documentsDir());
	const absolute = path.resolve(/* turbopackIgnore: true */ root, document.storedPath);
	if (!absolute.startsWith(root + path.sep)) {
		throw new BadRequestError('Chemin de document invalide');
	}
	return absolute;
};

/**
 * Enregistre un document déposé : vérifie format et taille, calcule son empreinte SHA-256 (un fichier déjà déposé
 * n'est pas dupliqué), le pré-classe par type et le range dans `data/documents/<type>/<année>/<sha>.<ext>`.
 */
export const storeDocument = (
	db: Db,
	{
		fileName,
		declaredMime,
		bytes,
		type,
	}: {fileName: string; declaredMime: string; bytes: Buffer; type?: DocumentType}
): StoredDocument => {
	const mimeType = resolveMimeType(fileName, declaredMime);
	if (!mimeType) {
		throw new BadRequestError(
			`Format non pris en charge : ${fileName} (PDF, image, CSV, XLSX, JSON ou texte)`
		);
	}
	if (bytes.length === 0 || bytes.length > MAX_DOCUMENT_BYTES) {
		throw new BadRequestError(`${fileName} : taille invalide (25 Mo maximum)`);
	}
	const sha256 = createHash('sha256').update(bytes).digest('hex');
	const existing = db.select().from(documents).where(eq(documents.sha256, sha256)).get();
	if (existing) {
		return {document: existing, duplicate: true};
	}
	const documentType = type ?? guessDocumentType(fileName, mimeType);
	const storedPath = path.posix.join(
		documentType,
		String(new Date().getFullYear()),
		`${sha256}.${ACCEPTED_MIME_TYPES[mimeType]}`
	);
	const absolute = documentFilePath({storedPath});
	mkdirSync(path.dirname(absolute), {recursive: true});
	writeFileSync(absolute, bytes);
	const document = db
		.insert(documents)
		.values({
			sha256,
			fileName: path.basename(fileName).slice(0, 255),
			mimeType,
			sizeBytes: bytes.length,
			storedPath,
			type: documentType,
		})
		.returning()
		.get();
	return {document, duplicate: false};
};

export const readDocumentFile = (document: DocumentRow): Buffer =>
	readFileSync(documentFilePath(document));

/** Nombre de lignes (transactions, soldes, encours) apportées par un document. */
export const documentDataCounts = (
	db: Db,
	id: number
): {transactions: number; balances: number; loans: number} => ({
	transactions:
		db.select({n: count()}).from(transactions).where(eq(transactions.documentId, id)).get()
			?.n ?? 0,
	balances:
		db
			.select({n: count()})
			.from(balanceSnapshots)
			.where(eq(balanceSnapshots.documentId, id))
			.get()?.n ?? 0,
	loans:
		db.select({n: count()}).from(loanSnapshots).where(eq(loanSnapshots.documentId, id)).get()
			?.n ?? 0,
});

/** Supprime un document, son fichier et toutes les données qu'il a apportées (l'utilisateur garde la main sur ses sources). */
export const deleteDocument = (db: Db, id: number): void => {
	const document = db.select().from(documents).where(eq(documents.id, id)).get();
	if (!document) {
		return;
	}
	db.transaction((tx) => {
		tx.delete(transactions).where(eq(transactions.documentId, id)).run();
		tx.delete(balanceSnapshots).where(eq(balanceSnapshots.documentId, id)).run();
		tx.delete(loanSnapshots).where(eq(loanSnapshots.documentId, id)).run();
		tx.delete(holdings).where(eq(holdings.documentId, id)).run();
		tx.delete(documents).where(eq(documents.id, id)).run();
	});
	rmSync(documentFilePath(document), {force: true});
};
