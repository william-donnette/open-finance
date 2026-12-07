import {monthOf, type MonthKey} from './months';

/**
 * Solde connu d'un compte. `startOfDay` : solde avant les opérations du jour (convention de l'Excel : le solde du 1er
 * du mois est celui de fin de journée de la veille) ; sinon solde de fin de journée (relevé d'API).
 */
export interface ReconciliationPoint {
	readonly date: string;
	readonly valueCents: number;
	readonly startOfDay: boolean;
}

export type ReconciliationAnomaly =
	/** Un solde isolé est incohérent avec ses deux voisins : les écarts avant et après se compensent */
	| {readonly kind: 'solde_errone'; readonly date: string; readonly errorCents: number}
	/** Les transactions n'expliquent pas la variation entre deux soldes (opération manquante ou solde faux) */
	| {readonly kind: 'ecart_periode'; readonly from: string; readonly to: string; readonly gapCents: number};

/** Tolérance : 5 % du solde le plus élevé des deux, au moins 1 €. */
export const reconciliationTolerance = (aCents: number, bCents: number): number => Math.max(100, Math.round(0.05 * Math.max(Math.abs(aCents), Math.abs(bCents))));

/** Une opération datée `date` est-elle comprise dans le solde `point` ? */
const includedIn = (date: string, point: ReconciliationPoint): boolean => (point.startOfDay ? date < point.date : date <= point.date);

/**
 * Rapproche des soldes successifs et les opérations du compte : pour chaque intervalle, écart =
 * (solde final − solde initial) − (transactions de l'intervalle + gains saisis des mois clos dans l'intervalle).
 * Un gain du mois M (intérêts de la colonne Excel datée du 1er de M) est rattaché à l'intervalle qui contient le 1er de M.
 * Deux écarts consécutifs de signes opposés qui se compensent désignent le solde intermédiaire comme erroné.
 */
export const reconcileBalances = ({
	points,
	transactions,
	gains = [],
}: {
	points: ReadonlyArray<ReconciliationPoint>;
	transactions: ReadonlyArray<{date: string; amountCents: number}>;
	gains?: ReadonlyArray<{month: MonthKey; gainCents: number}>;
}): Array<ReconciliationAnomaly> => {
	const sorted = [...points].sort((a, b) => a.date.localeCompare(b.date));
	const gaps = sorted.slice(1).map((point, index) => {
		const previous = sorted[index] as ReconciliationPoint;
		const flows = transactions
			.filter((t) => !includedIn(t.date, previous) && includedIn(t.date, point))
			.reduce((sum, t) => sum + t.amountCents, 0);
		const earned = gains
			.filter((g) => monthOf(previous.date) < g.month && g.month <= monthOf(point.date))
			.reduce((sum, g) => sum + g.gainCents, 0);
		const gapCents = point.valueCents - previous.valueCents - flows - earned;
		return {from: previous, to: point, gapCents, tolerance: reconciliationTolerance(previous.valueCents, point.valueCents)};
	});

	const anomalies: Array<ReconciliationAnomaly> = [];
	for (let index = 0; index < gaps.length; index++) {
		const gap = gaps[index];
		if (!gap || Math.abs(gap.gapCents) <= gap.tolerance) {
			continue;
		}
		const next = gaps[index + 1];
		if (next && Math.abs(next.gapCents) > next.tolerance && Math.abs(gap.gapCents + next.gapCents) <= Math.max(gap.tolerance, next.tolerance)) {
			anomalies.push({kind: 'solde_errone', date: gap.to.date, errorCents: gap.gapCents});
			index++;
			continue;
		}
		anomalies.push({kind: 'ecart_periode', from: gap.from.date, to: gap.to.date, gapCents: gap.gapCents});
	}
	return anomalies;
};
