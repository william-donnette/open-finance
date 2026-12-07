import 'server-only';

/** Morceau de texte positionné sur une page PDF (origine en bas à gauche, en points). */
export interface PdfTextItem {
	readonly x: number;
	/** Bord droit : les montants sont alignés à droite dans leur colonne */
	readonly endX: number;
	readonly text: string;
}

/** Ligne visuelle : morceaux de même ordonnée (à 2 points près), de gauche à droite. */
export interface PdfLine {
	readonly y: number;
	readonly items: ReadonlyArray<PdfTextItem>;
	/** Texte de la ligne, morceaux séparés par une espace */
	readonly text: string;
}

export interface PdfPage {
	readonly number: number;
	readonly lines: ReadonlyArray<PdfLine>;
}

const LINE_TOLERANCE = 2;

/**
 * Polyfills minimaux requis au chargement de `pdfjs-dist` v5 en environnement Node sans `@napi-rs/canvas`
 * (seule la couche texte est extraite, aucun rendu graphique n'est effectué).
 */
const ensurePdfJsGlobals = (): void => {
	const globals = globalThis as Record<string, unknown>;
	if (typeof globals.DOMMatrix !== 'function') {
		globals.DOMMatrix = class NodeDOMMatrix {
			a = 1;
			b = 0;
			c = 0;
			d = 1;
			e = 0;
			f = 0;

			constructor(init?: ReadonlyArray<number>) {
				if (Array.isArray(init) && init.length >= 6) {
					this.a = init[0] ?? 1;
					this.b = init[1] ?? 0;
					this.c = init[2] ?? 0;
					this.d = init[3] ?? 1;
					this.e = init[4] ?? 0;
					this.f = init[5] ?? 0;
				}
			}

			scale(): this {
				return this;
			}

			translate(): this {
				return this;
			}

			multiply(): this {
				return this;
			}

			multiplySelf(): this {
				return this;
			}

			preMultiplySelf(): this {
				return this;
			}

			invertSelf(): this {
				return this;
			}
		};
	}
	if (typeof globals.ImageData !== 'function') {
		globals.ImageData = class NodeImageData {};
	}
	if (typeof globals.Path2D !== 'function') {
		globals.Path2D = class NodePath2D {};
	}
};

/**
 * Texte positionné d'un PDF, lu en local par pdf.js (aucun script du document exécuté, aucune ressource chargée).
 * Les lignes vont du haut vers le bas de la page. Un PDF scanné sans couche texte renvoie des pages vides.
 */
export const readPdfText = async (bytes: Uint8Array): Promise<Array<PdfPage>> => {
	ensurePdfJsGlobals();
	const {getDocument} = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const task = getDocument({
		data: bytes,
		useSystemFonts: false,
		disableFontFace: true,
		verbosity: 0,
	});
	const pdf = await task.promise;
	const pages: Array<PdfPage> = [];
	try {
		for (let number = 1; number <= pdf.numPages; number++) {
			const page = await pdf.getPage(number);
			const content = await page.getTextContent();
			const rows: Array<{y: number; items: Array<PdfTextItem>}> = [];
			for (const item of content.items) {
				if (!('str' in item) || !item.str.trim()) {
					continue;
				}
				const y = item.transform[5] as number;
				const x = item.transform[4] as number;
				const row =
					rows.find((candidate) => Math.abs(candidate.y - y) <= LINE_TOLERANCE) ??
					rows[rows.push({y, items: []}) - 1];
				row?.items.push({x, endX: x + item.width, text: item.str.trim()});
			}
			pages.push({
				number,
				lines: rows
					.sort((a, b) => b.y - a.y)
					.map((row) => {
						const items = row.items.sort((a, b) => a.x - b.x);
						return {y: row.y, items, text: items.map((item) => item.text).join(' ')};
					}),
			});
		}
	} finally {
		// pdf.js 6 : la libération passe par la tâche de chargement
		await task.destroy();
	}
	return pages;
};

/** Texte brut d'un PDF (pages séparées), pour la reconnaissance du format et l'assistant. */
export const pdfPlainText = (pages: ReadonlyArray<PdfPage>): string =>
	pages
		.map(
			(page) =>
				`--- page ${page.number} ---\n${page.lines.map((line) => line.text).join('\n')}`
		)
		.join('\n');
