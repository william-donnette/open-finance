/**
 * Contrôle d'un tableau d'amortissement lu sur un document : chaque échéance doit se recouper au centime avec
 * ses propres colonnes, sans rien recalculer d'imprimé.
 */

export interface ScheduleRowInput {
	/** Date ISO de l'échéance */
	readonly date: string;
	/** Montants à deux décimales imprimés sur la ligne, de gauche à droite (le dernier est le capital restant dû) */
	readonly amountsCents: ReadonlyArray<number>;
}

export interface ScheduleRow {
	readonly date: string;
	/** Échéance payée (capital + intérêts + assurance) */
	readonly paymentCents: number;
	/** Capital remboursé par l'échéance */
	readonly capitalCents: number;
	readonly outstandingCents: number;
}

export interface ScheduleCheck {
	readonly verified: boolean;
	readonly rows: ReadonlyArray<ScheduleRow>;
	/** Mensualité la plus fréquente */
	readonly monthlyPaymentCents: number | null;
	/** Lignes dont le capital remboursé ne se retrouve pas dans les colonnes imprimées */
	readonly mismatches: number;
}

const TOLERANCE = 1;

/** Vrai si `target` est la somme de 2 ou 3 montants de `parts`, au centime près. */
const isSumOf = (target: number, parts: ReadonlyArray<number>): boolean => {
	for (let i = 0; i < parts.length; i++) {
		for (let j = i + 1; j < parts.length; j++) {
			const a = parts[i] ?? 0;
			const b = parts[j] ?? 0;
			if (Math.abs(a + b - target) <= TOLERANCE) {
				return true;
			}
			for (let k = j + 1; k < parts.length; k++) {
				if (Math.abs(a + b + (parts[k] ?? 0) - target) <= TOLERANCE) {
					return true;
				}
			}
		}
	}
	return false;
};

const mode = (values: ReadonlyArray<number>): number | null => {
	const counts = new Map<number, number>();
	for (const value of values) {
		counts.set(value, (counts.get(value) ?? 0) + 1);
	}
	return [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? null;
};

/**
 * Vérifie un tableau d'amortissement, dans l'ordre des dates :
 * - le capital restant dû est le dernier montant de chaque ligne et ne remonte jamais ;
 * - le capital remboursé (restant dû précédent − restant dû) figure parmi les montants imprimés de la ligne, au centime ;
 * - l'échéance est le plus grand montant de la ligne (hors restant dû) égal à la somme de 2 ou 3 autres montants
 *   (capital + intérêts, + assurance).
 * Le tableau est vérifié s'il compte au moins 3 échéances et que toutes se recoupent. La première ligne, sans
 * restant dû précédent, est acceptée si son échéance se décompose.
 */
export const checkSchedule = (input: ReadonlyArray<ScheduleRowInput>): ScheduleCheck => {
	const sorted = [...input].filter((row) => row.amountsCents.length >= 3).sort((a, b) => a.date.localeCompare(b.date));
	const rows: Array<ScheduleRow> = [];
	let mismatches = 0;
	let previous: number | null = null;
	for (const row of sorted) {
		const outstandingCents = row.amountsCents.at(-1) ?? 0;
		const others = row.amountsCents.slice(0, -1);
		const payment = [...others].sort((a, b) => b - a).find((candidate) => isSumOf(candidate, others.filter((value) => value !== candidate)));
		const capitalCents = previous === null ? null : previous - outstandingCents;
		const capitalPrinted = capitalCents !== null && others.some((value) => Math.abs(value - capitalCents) <= TOLERANCE);
		if (payment === undefined || (previous !== null && (outstandingCents > previous || !capitalPrinted))) {
			mismatches++;
		}
		rows.push({
			date: row.date,
			paymentCents: payment ?? Math.max(0, ...others),
			capitalCents: capitalCents ?? 0,
			outstandingCents,
		});
		previous = outstandingCents;
	}
	return {
		verified: rows.length >= 3 && mismatches === 0,
		rows,
		monthlyPaymentCents: mode(rows.map((row) => row.paymentCents)),
		mismatches,
	};
};
