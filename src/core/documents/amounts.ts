/**
 * Montant imprimé → centimes, sans calcul : « 1 234,56 € », « -12.50 », « + 3,00 », « 1,234.56 », « 1.234,56 », « (45,00) ».
 * Le séparateur décimal est le dernier `,` ou `.` suivi d'1 ou 2 chiffres. `null` si le texte n'est pas un montant.
 */
export const parseAmountText = (text: string): number | null => {
	const raw = text.replace(/[\s  €$£]|EUR|USD/gi, '');
	if (!raw) {
		return null;
	}
	const negative = /^-|^\(.*\)$|-$/.test(raw);
	const unsigned = raw.replace(/^[-+(]|[-)]$/g, '').replace(/^[-+]/, '');
	if (!/^\d[\d.,']*$/.test(unsigned)) {
		return null;
	}
	const decimal = /[.,](\d{1,2})$/.exec(unsigned);
	const integerPart = (decimal ? unsigned.slice(0, decimal.index) : unsigned).replace(
		/[.,']/g,
		''
	);
	const fraction = decimal?.[1]?.padEnd(2, '0') ?? '00';
	if (!/^\d+$/.test(integerPart)) {
		return null;
	}
	const cents = Number(integerPart) * 100 + Number(fraction);
	return negative ? -cents : cents;
};

/** Date imprimée → ISO : `JJ/MM/AAAA`, `JJ.MM.AAAA`, `JJ-MM-AA`, ou déjà `AAAA-MM-JJ`. `null` sinon. */
export const parseDateText = (text: string): string | null => {
	const trimmed = text.trim();
	const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
	if (iso) {
		return `${iso[1]}-${iso[2]}-${iso[3]}`;
	}
	const french = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(trimmed);
	if (!french) {
		return null;
	}
	const [, day = '', month = '', year = ''] = french;
	const fullYear = year.length === 2 ? `20${year}` : year;
	if (Number(month) < 1 || Number(month) > 12 || Number(day) < 1 || Number(day) > 31) {
		return null;
	}
	return `${fullYear}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
};
