import {guessDocumentType, resolveMimeType} from './classify';

describe('resolveMimeType', () => {
	it("garde un type MIME accepté et déduit les autres de l'extension", () => {
		expect(resolveMimeType('releve.pdf', 'application/pdf')).toBe('application/pdf');
		expect(resolveMimeType('export.CSV', 'application/vnd.ms-excel')).toBe('text/csv');
		expect(resolveMimeType('photo.JPEG', '')).toBe('image/jpeg');
		expect(resolveMimeType('script.exe', 'application/octet-stream')).toBeNull();
	});
});

describe('guessDocumentType', () => {
	it('pré-classe selon le nom puis le format', () => {
		expect(guessDocumentType('Avis_impot_2026.pdf', 'application/pdf')).toBe('avis_impot');
		expect(guessDocumentType('RELEVE_692434C_2026-11.pdf', 'application/pdf')).toBe(
			'releve_compte'
		);
		expect(guessDocumentType('Releve LEP novembre.pdf', 'application/pdf')).toBe(
			'releve_epargne'
		);
		expect(guessDocumentType('IFU 2025 Trade Republic.pdf', 'application/pdf')).toBe(
			'bilan_annuel'
		);
		expect(guessDocumentType('Tableau amortissement PPE.pdf', 'application/pdf')).toBe('pret');
		expect(guessDocumentType('Screenshot_20261202.png', 'image/png')).toBe('capture_ecran');
		expect(guessDocumentType('transactions.csv', 'text/csv')).toBe('export_donnees');
		expect(
			guessDocumentType('COMPTEDEDEPOTS_00607692434_20260731.pdf', 'application/pdf')
		).toBe('releve_compte');
		expect(guessDocumentType('scan.pdf', 'application/pdf')).toBe('autre');
	});
});
