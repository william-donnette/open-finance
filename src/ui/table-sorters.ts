/** Compare deux textes selon l'ordre alphabétique français (insensible à la casse). */
export const compareText = (a: string | null | undefined, b: string | null | undefined): number =>
	(a ?? '').localeCompare(b ?? '', 'fr', {sensitivity: 'base'});

/** Compare deux nombres optionnels en plaçant les valeurs absentes en bas du tri croissant. */
export const compareNullableNumber = (a: number | null | undefined, b: number | null | undefined): number => {
	const aMissing = a === null || a === undefined || Number.isNaN(a);
	const bMissing = b === null || b === undefined || Number.isNaN(b);
	if (aMissing && bMissing) {
		return 0;
	}
	if (aMissing) {
		return -1;
	}
	if (bMissing) {
		return 1;
	}
	return a - b;
};
