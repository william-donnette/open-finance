import {parseAmountText, parseDateText} from './amounts';

describe('parseAmountText', () => {
	it('lit les formats français, anglais et comptables sans arrondi', () => {
		expect(parseAmountText('1 234,56 €')).toBe(123456);
		expect(parseAmountText('-12.50')).toBe(-1250);
		expect(parseAmountText('+ 3,00')).toBe(300);
		expect(parseAmountText('1,234.56')).toBe(123456);
		expect(parseAmountText('1.234,56')).toBe(123456);
		expect(parseAmountText('(45,00)')).toBe(-4500);
		expect(parseAmountText('250 €')).toBe(25000);
		expect(parseAmountText('0,5')).toBe(50);
		expect(parseAmountText('1 000,00')).toBe(100000);
	});

	it('refuse ce qui n’est pas un montant', () => {
		expect(parseAmountText('')).toBeNull();
		expect(parseAmountText('abc')).toBeNull();
		expect(parseAmountText('12/10/2026')).toBeNull();
	});
});

describe('parseDateText', () => {
	it('lit les dates françaises et ISO', () => {
		expect(parseDateText('05/10/2026')).toBe('2026-10-05');
		expect(parseDateText('5.1.26')).toBe('2026-01-05');
		expect(parseDateText('2026-12-02T10:00:00')).toBe('2026-12-02');
		expect(parseDateText('31/13/2026')).toBeNull();
	});
});
