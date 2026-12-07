import 'server-only';
import type {DocumentExtraction} from '@core/documents/extraction';
import type {DocumentControlStatus, DocumentStatus, DocumentType} from '@core/interfaces/finance';
import {controlBalance, controlStatement, type StatementControl} from '@core/metrics/statement-control';
import type {Db} from '@server/db/client';
import {accounts, documents} from '@server/db/schema';
import {readLayout} from '@server/documents/layout';
import type {LoanSchedule} from '@server/documents/layout/amortization';
import {readSpreadsheet} from '@server/documents/layout/spreadsheet';
import {integrateLoanSchedule} from '@server/documents/loan-schedule';
import {readPdfText} from '@server/documents/pdf-text';
import {readDocumentFile, type DocumentRow} from '@server/documents/store';
import {eq} from 'drizzle-orm';

/** Résultat stocké dans `documents.extraction` : la lecture, son contrôle et les lignes écartées. */
export interface StoredExtraction {
	readonly extraction: DocumentExtraction;
	readonly control: StatementControl | null;
	/** Opérations illisibles écartées par la relecture du code */
	readonly rejected: number;
	readonly [key: string]: unknown;
}

interface ReadOutcome {
	readonly extraction: DocumentExtraction;
	readonly reader: string;
	readonly rejected: number;
}

/** Document conservé sans exploitation de son contenu (avis d'impôt…). */
interface ArchiveOutcome {
	readonly archive: {
		readonly documentType: DocumentType;
		readonly institution: string;
		readonly date: string | null;
		readonly schedule: LoanSchedule | null;
	};
}

/** Lit un document PDF par son lecteur déterministe par mise en page (relevés, portefeuilles, prêts, archives). */
const readContent = async (document: DocumentRow): Promise<ReadOutcome | ArchiveOutcome> => {
	const bytes = readDocumentFile(document);
	if (document.mimeType === 'application/pdf') {
		const pages = await readPdfText(new Uint8Array(bytes));
		if (!pages.some((page) => page.lines.length > 0)) {
			throw new Error('PDF scanné sans texte sélectionnable : utilisez un relevé PDF texte officiel ou un import CSV dans Paramètres');
		}
		const reading = readLayout(pages);
		if (reading?.kind === 'archive') {
			return {archive: reading};
		}
		if (reading) {
			return {extraction: reading.extraction, reader: 'lecteur', rejected: 0};
		}
		throw new Error('Mise en page PDF non reconnue automatiquement (aucun tableau d’opérations ou de positions détecté)');
	}
	if (
		document.mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
		document.mimeType === 'text/csv'
	) {
		const extraction = await readSpreadsheet({
			bytes,
			mimeType: document.mimeType,
			fileName: document.fileName,
		});
		if (extraction) {
			return {extraction, reader: 'lecteur', rejected: 0};
		}
		throw new Error('Tableau non reconnu automatiquement (colonnes Date et Montant ou Débit/Crédit introuvables)');
	}
	if (document.mimeType.startsWith('image/')) {
		throw new Error('La lecture automatique d’images n’est pas disponible : déposez le relevé PDF officiel ou saisissez le solde à la main');
	}
	throw new Error('Format non pris en charge par le lecteur automatique : déposez un relevé PDF, XLSX ou CSV');
};

/** Compte déjà connu correspondant aux références lues (IBAN, puis numéro de compte). */
export const matchAccount = (db: Db, extraction: DocumentExtraction): number | null => {
	const {iban, number} = extraction.account;
	if (iban) {
		const byIban = db.select({id: accounts.id}).from(accounts).where(eq(accounts.iban, iban)).get();
		if (byIban) {
			return byIban.id;
		}
	}
	if (number) {
		const byNumber = db.select({id: accounts.id}).from(accounts).where(eq(accounts.accountNumber, number)).get();
		if (byNumber) {
			return byNumber.id;
		}
	}
	return null;
};

/**
 * Lit un document déposé avec le lecteur déterministe par mise en page, puis contrôle par ses propres totaux
 * et reconnaissance du compte. Statut `a_integrer` si les contrôles passent au centime, `a_verifier` sinon.
 */
export const readDocument = async (db: Db, id: number): Promise<DocumentRow> => {
	const document = db.select().from(documents).where(eq(documents.id, id)).get();
	if (!document) {
		throw new Error(`Document ${id} introuvable`);
	}
	db.update(documents).set({status: 'en_lecture', error: null}).where(eq(documents.id, id)).run();
	try {
		const outcome = await readContent(document);
		if ('archive' in outcome) {
			const {schedule} = outcome.archive;
			// Seul le tableau d'amortissement vérifié d'un document de prêt est exploité ; le reste est archivé
			const loan = schedule ? integrateLoanSchedule(db, {documentId: id, sha256: document.sha256, schedule}) : null;
			const first = schedule?.rows[0]?.date ?? outcome.archive.date;
			const last = schedule?.rows.at(-1)?.date ?? outcome.archive.date;
			return db
				.update(documents)
				.set({
					type: outcome.archive.documentType,
					institution: outcome.archive.institution,
					periodStart: first,
					periodEnd: last,
					reader: 'lecteur',
					status: loan ? 'integre' : 'archive',
					integratedAt: loan ? new Date().toISOString() : null,
					note:
						loan && schedule
							? `Tableau d'amortissement vérifié : ${loan.rows} échéances, mensualité ${((schedule.monthlyPaymentCents ?? 0) / 100).toFixed(2).replace('.', ',')} €`
							: null,
					error: null,
				})
				.where(eq(documents.id, id))
				.returning()
				.get();
		}
		const {extraction, reader, rejected} = outcome;
		const control = extraction.kind === 'releve' ? controlStatement(extraction) : controlBalance(extraction);
		const controlStatus: DocumentControlStatus = control.status;
		const trusted = reader === 'lecteur' && controlStatus === 'verifie' && rejected === 0;
		const status: DocumentStatus = trusted ? 'a_integrer' : 'a_verifier';
		const stored: StoredExtraction = {extraction, control, rejected};
		return db
			.update(documents)
			.set({
				type: extraction.documentType,
				institution: extraction.institution,
				accountId: document.accountId ?? matchAccount(db, extraction),
				periodStart: extraction.kind === 'releve' ? extraction.periodStart : extraction.date,
				periodEnd: extraction.kind === 'releve' ? extraction.periodEnd : extraction.date,
				extraction: stored,
				reader,
				controlStatus,
				status,
				error: null,
			})
			.where(eq(documents.id, id))
			.returning()
			.get();
	} catch (error) {
		return db
			.update(documents)
			.set({status: 'erreur', error: error instanceof Error ? error.message : String(error)})
			.where(eq(documents.id, id))
			.returning()
			.get();
	}
};
