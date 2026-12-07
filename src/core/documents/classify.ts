import type {DocumentType} from '@core/interfaces/finance';

/** Types MIME acceptés dans « Mes documents » et extension de rangement. */
export const ACCEPTED_MIME_TYPES: Readonly<Record<string, string>> = {
	'application/pdf': 'pdf',
	'image/png': 'png',
	'image/jpeg': 'jpg',
	'image/webp': 'webp',
	'text/csv': 'csv',
	'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
	'application/json': 'json',
	'text/plain': 'txt',
};

const EXTENSION_MIME: Readonly<Record<string, string>> = {
	...Object.fromEntries(Object.entries(ACCEPTED_MIME_TYPES).map(([mime, ext]) => [ext, mime])),
	jpeg: 'image/jpeg',
};

/** Type MIME retenu : celui du navigateur s'il est accepté, sinon déduit de l'extension ; `null` si non pris en charge. */
export const resolveMimeType = (fileName: string, declared: string): string | null => {
	if (ACCEPTED_MIME_TYPES[declared]) {
		return declared;
	}
	const extension = fileName.toLowerCase().split('.').at(-1) ?? '';
	return EXTENSION_MIME[extension] ?? null;
};

const EXPORT_MIME_TYPES: ReadonlyArray<string> = [
	'text/csv',
	'application/json',
	'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
];

/** Règles de pré-classement par nom de fichier, de la plus spécifique à la plus générale (affinées ensuite par la lecture). */
const NAME_RULES: ReadonlyArray<[RegExp, DocumentType]> = [
	[/avis.*(imp[oô]t|impos)|imp[oô]t.*revenu|\bir\b.*20\d\d/i, 'avis_impot'],
	[
		/\bifu\b|imprim[eé] fiscal|bilan|annuel|r[eé]capitulatif.*20\d\d|year.?end|annual/i,
		'bilan_annuel',
	],
	[/amortissement|[eé]ch[eé]ancier|offre.*pr[eê]t|pr[eê]t|cr[eé]dit|loan/i, 'pret'],
	[/bulletin|fiche.*paie|salaire|payslip/i, 'fiche_paie'],
	[/livret|lep|ldds|pel\b|cel\b|[eé]pargne|savings/i, 'releve_epargne'],
	[/compte.?de.?d[eé]p[oô]ts?/i, 'releve_compte'],
	[/titres|pea\b|cto\b|portefeuille|courtage|securities|positions/i, 'releve_titres'],
	[/relev[eé]|statement|extrait|compte/i, 'releve_compte'],
];

/**
 * Pré-classement d'un document à son dépôt, d'après son nom et son format : une image est une capture d'écran,
 * un tableur ou un CSV un export de données, sauf si le nom désigne un type plus précis.
 */
export const guessDocumentType = (fileName: string, mimeType: string): DocumentType => {
	const byName = NAME_RULES.find(([pattern]) => pattern.test(fileName))?.[1];
	if (mimeType.startsWith('image/')) {
		return byName === 'avis_impot' || byName === 'pret' || byName === 'fiche_paie'
			? byName
			: 'capture_ecran';
	}
	if (byName) {
		return byName;
	}
	return EXPORT_MIME_TYPES.includes(mimeType) ? 'export_donnees' : 'autre';
};
