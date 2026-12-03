/**
 * Montants : entiers en centimes, comme dans tout l'écosystème Sport Up.
 * Les taux restent des nombres décimaux (0,03 = 3 %).
 */

/** Convertit des euros (éventuellement à virgule flottante, lus dans un Excel) en centimes entiers. */
export const toCents = (euros: number): number => Math.round(euros * 100);

/** Convertit des centimes en euros, pour l'affichage ou un calcul de taux. */
export const toEuros = (cents: number): number => cents / 100;

/** Arrondit un montant calculé (moyenne, intérêts composés) au centime. */
export const roundCents = (cents: number): number => Math.round(cents);

/** Somme de montants en centimes. */
export const sumCents = (values: ReadonlyArray<number>): number =>
	values.reduce((total, value) => total + value, 0);

/** Moyenne arithmétique, `null` pour une liste vide (évite une division par zéro silencieuse). */
export const average = (values: ReadonlyArray<number>): number | null =>
	values.length === 0 ? null : sumCents(values) / values.length;

/** Division protégée : `null` quand le dénominateur est nul. */
export const ratio = (numerator: number, denominator: number): number | null =>
	denominator === 0 ? null : numerator / denominator;
