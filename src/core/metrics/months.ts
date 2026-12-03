import {DateTime} from 'luxon';

/** Mois au format `YYYY-MM`. */
export type MonthKey = string;

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Vérifie qu'une chaîne est un mois `YYYY-MM` valide. */
export const isMonthKey = (value: string): value is MonthKey => MONTH_PATTERN.test(value);

/** Mois d'une date ISO (`2026-10-01` → `2026-10`). */
export const monthOf = (isoDate: string): MonthKey => isoDate.slice(0, 7);

/** Mois courant, dans le fuseau donné. */
export const currentMonth = (now: DateTime = DateTime.now()): MonthKey => now.toFormat('yyyy-MM');

/** Décale un mois de `offset` mois (négatif pour reculer). */
export const addMonths = (month: MonthKey, offset: number): MonthKey =>
	DateTime.fromISO(`${month}-01`).plus({months: offset}).toFormat('yyyy-MM');

/** Liste des mois de `from` à `to` inclus. Vide si `from` est après `to`. */
export const monthRange = (from: MonthKey, to: MonthKey): Array<MonthKey> => {
	const months: Array<MonthKey> = [];
	for (let month = from; month <= to; month = addMonths(month, 1)) {
		months.push(month);
	}
	return months;
};

/** Les `count` derniers mois se terminant par `end` inclus, du plus ancien au plus récent. */
export const lastMonths = (end: MonthKey, count: number): Array<MonthKey> =>
	monthRange(addMonths(end, -(count - 1)), end);

/** Nombre de mois pleins entre deux mois (`2026-01` → `2026-04` = 3). */
export const monthsBetween = (from: MonthKey, to: MonthKey): number => {
	const start = DateTime.fromISO(`${from}-01`);
	const end = DateTime.fromISO(`${to}-01`);
	return Math.round(end.diff(start, 'months').months);
};

/** Premier jour du mois en date ISO (`2026-10` → `2026-10-01`). */
export const firstDayOf = (month: MonthKey): string => `${month}-01`;
