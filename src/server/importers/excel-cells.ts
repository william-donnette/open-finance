import 'server-only';
import type {CellValue, Workbook, Worksheet} from 'exceljs';
import ExcelJS from 'exceljs';

/** Charge un classeur depuis un fichier ou un buffer (fichier déposé sur la page Import). */
export const loadWorkbook = async (input: string | Buffer): Promise<Workbook> => {
	const workbook = new ExcelJS.Workbook();
	if (typeof input === 'string') {
		await workbook.xlsx.readFile(input);
	} else {
		// exceljs attend un ArrayBuffer ; un Buffer Node partage sa mémoire, on en copie la tranche utile
		await workbook.xlsx.load(input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength) as ArrayBuffer);
	}
	return workbook;
};

/**
 * Valeur calculée d'une cellule : pour une formule, le résultat mis en cache par Excel ou Google Sheets
 * (jamais la formule, souvent faite d'ajustements manuels comme `=-2228.43-934-(77-9.73)`).
 */
export const cachedValue = (value: CellValue): CellValue => {
	if (value !== null && typeof value === 'object' && !(value instanceof Date) && 'result' in value) {
		return (value.result ?? null) as CellValue; // result : type union d'exceljs, ramené au type d'une cellule
	}
	return value;
};

const isFormulaWithoutResult = (value: CellValue): boolean =>
	value !== null &&
	typeof value === 'object' &&
	!(value instanceof Date) &&
	('formula' in value || 'sharedFormula' in value) &&
	(!('result' in value) || value.result === undefined);

/**
 * Nombre d'une cellule, `null` si vide ou non numérique.
 * exceljs omet le résultat d'une formule qui vaut 0 (`<v>0</v>` ignoré) : une formule sans résultat vaut donc 0.
 */
export const cellNumber = (value: CellValue): number | null => {
	if (isFormulaWithoutResult(value)) {
		return 0;
	}
	const cached = cachedValue(value);
	if (typeof cached === 'number' && Number.isFinite(cached)) {
		return cached;
	}
	if (typeof cached === 'string' && cached.trim() !== '' && !Number.isNaN(Number(cached.replace(',', '.')))) {
		return Number(cached.replace(',', '.'));
	}
	return null;
};

/** Date ISO (`YYYY-MM-DD`) d'une cellule date, lue en UTC comme Excel la stocke. `null` sinon. */
export const cellDate = (value: CellValue): string | null => {
	const cached = cachedValue(value);
	return cached instanceof Date && !Number.isNaN(cached.getTime()) ? cached.toISOString().slice(0, 10) : null;
};

export const cellText = (value: CellValue): string => {
	const cached = cachedValue(value);
	if (cached === null || cached === undefined) {
		return '';
	}
	if (typeof cached === 'object' && 'richText' in cached) {
		return cached.richText.map((part) => part.text).join('').trim();
	}
	return typeof cached === 'object' ? '' : String(cached).trim();
};

/** Normalise un en-tête pour le comparer (casse, accents, espaces). */
export const normalizeHeader = (header: string): string =>
	header
		.normalize('NFD')
		.replace(/[̀-ͯ]/g, '')
		.toLowerCase()
		.replace(/\s+/g, ' ')
		.trim();

/** Index (1-based) des colonnes d'après la ligne d'en-tête. */
export const headerIndex = (sheet: Worksheet, headerRow = 1): Map<string, number> => {
	const index = new Map<string, number>();
	sheet.getRow(headerRow).eachCell((cell, column) => {
		const text = cellText(cell.value);
		if (text) {
			index.set(normalizeHeader(text), column);
		}
	});
	return index;
};

/** Lignes de données datées (colonne A) d'une feuille de suivi mensuel ; les lignes sans date sont ignorées. */
export const datedRows = (sheet: Worksheet): Array<{date: string; values: (column: number) => number | null}> => {
	const rows: Array<{date: string; values: (column: number) => number | null}> = [];
	sheet.eachRow((row, rowNumber) => {
		if (rowNumber === 1) {
			return;
		}
		const date = cellDate(row.getCell(1).value);
		if (date) {
			rows.push({date, values: (column) => cellNumber(row.getCell(column).value)});
		}
	});
	return rows;
};
