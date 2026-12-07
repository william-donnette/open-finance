import 'server-only';
import type {DocumentExtraction} from '@core/documents/extraction';
import type {DocumentType} from '@core/interfaces/finance';
import type {PdfPage} from '@server/documents/pdf-text';
import {readAmortizationTable, type LoanSchedule} from './amortization';
import {readActivityFeed} from './feed';
import {archivedTypeOf, institutionOf} from './identity';
import {readPortfolioTable} from './portfolio';
import {readStatementTable} from './statement';
import {dateMatches} from './tokens';

export type LayoutReading =
	| {readonly kind: 'extraction'; readonly extraction: DocumentExtraction}
	| {
			readonly kind: 'archive';
			readonly documentType: DocumentType;
			readonly institution: string;
			readonly date: string | null;
			/** Tableau d'amortissement vérifié au centime (offre ou échéancier de prêt) : seule donnée exploitée */
			readonly schedule: LoanSchedule | null;
	  };

/**
 * Lecteur unique des documents texte : aucun format de banque codé en dur. Il reconnaît d'abord les documents
 * seulement conservés (avis d'impôt…), puis un tableau d'opérations, puis un portefeuille. `null` : rien de
 * reconnaissable, le document passe alors à l'assistant local, page par page. D'un document de prêt, seul le tableau
 * d'amortissement est lu, et seulement s'il se vérifie au centime.
 */
export const readLayout = (pages: ReadonlyArray<PdfPage>): LayoutReading | null => {
	const archived = archivedTypeOf(pages);
	if (archived) {
		const firstDate = pages
			.flatMap((page) => page.lines)
			.map((line) => dateMatches(line.text)[0]?.iso)
			.find(Boolean);
		const schedule = archived === 'pret' ? readAmortizationTable(pages) : null;
		return {kind: 'archive', documentType: archived, institution: archived === 'avis_impot' ? 'DGFiP' : institutionOf(pages), date: firstDate ?? null, schedule};
	}
	const statement = readStatementTable(pages);
	if (statement && statement.transactions.length > 0) {
		return {kind: 'extraction', extraction: statement};
	}
	const portfolio = readPortfolioTable(pages);
	if (portfolio) {
		return {kind: 'extraction', extraction: portfolio};
	}
	const feed = readActivityFeed(pages);
	if (feed) {
		return {kind: 'extraction', extraction: feed};
	}
	return statement ? {kind: 'extraction', extraction: statement} : null;
};
