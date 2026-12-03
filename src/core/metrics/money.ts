/**
 * Montants : entiers en centimes dans toute l'application (base, calculs, API).
 * Les taux restent des nombres décimaux (0,03 = 3 %).
 */

/**
 * Normalise `-0` (et toute valeur dont l'arrondi à `decimals` décimales vaut zéro) en `0` positif,
 * pour ne jamais afficher `-0`, `-0,00 €` ou `-0,0 %`.
 */
export const normalizeZero = (value: number, decimals = 2): number => {
	if (Object.is(value, -0) || value === 0) {
		return 0;
	}
	const factor = 10 ** decimals;
	return Math.round(value * factor) === 0 ? 0 : value;
};

/** Convertit des euros (éventuellement à virgule flottante, lus dans un Excel) en centimes entiers. */
export const toCents = (euros: number): number => Math.round(euros * 100) || 0;

/** Convertit des centimes en euros, pour l'affichage ou un calcul de taux. */
export const toEuros = (cents: number): number => normalizeZero(cents / 100, 2);

/** Arrondit un montant calculé (moyenne, intérêts composés) au centime. */
export const roundCents = (cents: number): number => Math.round(cents) || 0;

/** Somme de montants en centimes. */
export const sumCents = (values: ReadonlyArray<number>): number =>
	values.reduce((total, value) => total + value, 0) || 0;

/** Moyenne arithmétique, `null` pour une liste vide (évite une division par zéro silencieuse). */
export const average = (values: ReadonlyArray<number>): number | null =>
	values.length === 0 ? null : sumCents(values) / values.length || 0;

/** Division protégée : `null` quand le dénominateur est nul. */
export const ratio = (numerator: number, denominator: number): number | null =>
	denominator === 0 ? null : numerator / denominator || 0;
