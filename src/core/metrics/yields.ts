import {DateTime} from 'luxon';
import {ratio} from './money';

/**
 * Rendement simple annualisé : revenus perçus ÷ solde moyen × (365 ÷ nombre de jours).
 * `null` si le solde moyen ou la durée est nul.
 */
export const simpleAnnualizedYield = ({
	incomeCents,
	averageBalanceCents,
	days,
}: {
	incomeCents: number;
	averageBalanceCents: number;
	days: number;
}): number | null => {
	if (days <= 0) {
		return null;
	}
	const periodYield = ratio(incomeCents, averageBalanceCents);
	return periodYield === null ? null : periodYield * (365 / days);
};

export interface CashFlow {
	/** Date ISO */
	readonly date: string;
	/** Versement négatif, retrait ou valeur finale positif */
	readonly amountCents: number;
}

const yearsBetween = (from: DateTime, to: DateTime): number => to.diff(from, 'days').days / 365;

const npv = (rate: number, flows: ReadonlyArray<{years: number; amount: number}>): number =>
	flows.reduce((total, flow) => total + flow.amount / Math.pow(1 + rate, flow.years), 0);

const npvDerivative = (rate: number, flows: ReadonlyArray<{years: number; amount: number}>): number =>
	flows.reduce((total, flow) => total - (flow.years * flow.amount) / Math.pow(1 + rate, flow.years + 1), 0);

const XIRR_TOLERANCE = 1e-9;
const XIRR_MAX_ITERATIONS = 100;
const XIRR_LOWER_BOUND = -0.9999;
const XIRR_UPPER_BOUND = 100;

/**
 * Taux de rendement interne annualisé de flux datés (équivalent de `XIRR` d'Excel, base 365 jours) :
 * performance hors versements d'un PEA, d'un CTO ou d'une assurance-vie.
 * Newton-Raphson, puis dichotomie si Newton ne converge pas. `null` si les flux n'ont pas de changement de signe.
 */
export const xirr = (cashFlows: ReadonlyArray<CashFlow>): number | null => {
	if (cashFlows.length < 2) {
		return null;
	}
	const hasNegative = cashFlows.some((flow) => flow.amountCents < 0);
	const hasPositive = cashFlows.some((flow) => flow.amountCents > 0);
	if (!hasNegative || !hasPositive) {
		return null;
	}
	const sorted = [...cashFlows].sort((a, b) => a.date.localeCompare(b.date));
	const origin = DateTime.fromISO(sorted[0]?.date ?? '');
	const flows = sorted.map((flow) => ({years: yearsBetween(origin, DateTime.fromISO(flow.date)), amount: flow.amountCents}));

	let rate = 0.1;
	for (let i = 0; i < XIRR_MAX_ITERATIONS; i++) {
		const value = npv(rate, flows);
		const derivative = npvDerivative(rate, flows);
		if (derivative === 0) {
			break;
		}
		const next = rate - value / derivative;
		if (!Number.isFinite(next) || next <= XIRR_LOWER_BOUND) {
			break;
		}
		if (Math.abs(next - rate) < XIRR_TOLERANCE) {
			return next;
		}
		rate = next;
	}
	return bisectXirr(flows);
};

/** Opérations qui sont la performance du compte (et non un apport ou un retrait) : rendements et frais. */
const PERFORMANCE_TYPES: ReadonlyArray<string> = ['interet', 'dividende', 'saveback', 'frais'];

/**
 * Flux datés du TRI d'un compte entre deux soldes connus :
 * - valeur de départ en sortie (−), valeur finale en entrée (+) ;
 * - chaque opération du compte qui n'est ni un rendement ni un frais est un apport (argent entré : flux −) ou un
 *   retrait (argent sorti : flux +), quel que soit son type (virement, versement, achat de titre payé depuis ce compte…) ;
 * - chaque ordre rattaché au compte qui détient le titre mais payé depuis un autre compte (`trades`, montant du
 *   compte payeur : achat −, vente +) est un apport ou un retrait de ce compte-titres.
 * Un ordre payé depuis le compte lui-même s'annule (sortie de l'opération, entrée de l'ordre). Seuls les flux
 * strictement postérieurs au solde de départ et au plus tard à la date finale comptent.
 */
export const accountXirrFlows = ({
	start,
	end,
	operations,
	trades,
}: {
	start: {date: string; valueCents: number; startOfDay?: boolean};
	end: {date: string; valueCents: number};
	operations: ReadonlyArray<{date: string; amountCents: number; type: string}>;
	trades: ReadonlyArray<{date: string; cashCents: number}>;
}): Array<CashFlow> => {
	const inRange = (date: string): boolean =>
		(start.startOfDay ? date >= start.date : date > start.date) && date <= end.date;
	return [
		{date: start.date, amountCents: -start.valueCents},
		...operations
			.filter((operation) => inRange(operation.date) && !PERFORMANCE_TYPES.includes(operation.type))
			.map((operation) => ({date: operation.date, amountCents: -operation.amountCents})),
		...trades.filter((trade) => inRange(trade.date)).map((trade) => ({date: trade.date, amountCents: trade.cashCents})),
		{date: end.date, amountCents: end.valueCents},
	];
};

const bisectXirr = (flows: ReadonlyArray<{years: number; amount: number}>): number | null => {
	let low = XIRR_LOWER_BOUND;
	let high = XIRR_UPPER_BOUND;
	let lowValue = npv(low, flows);
	if (lowValue * npv(high, flows) > 0) {
		return null;
	}
	for (let i = 0; i < 300; i++) {
		const mid = (low + high) / 2;
		const midValue = npv(mid, flows);
		if (Math.abs(midValue) < 1e-7 || high - low < XIRR_TOLERANCE) {
			return mid;
		}
		if (lowValue * midValue < 0) {
			high = mid;
		} else {
			low = mid;
			lowValue = midValue;
		}
	}
	return (low + high) / 2;
};

/**
 * Gain (positif) ou manque à gagner (négatif) sur 12 mois par rapport au taux de référence (livret A par défaut).
 */
export const gapToReferenceRate = ({
	balanceCents,
	annualYield,
	referenceRate,
}: {
	balanceCents: number;
	annualYield: number;
	referenceRate: number;
}): number => Math.round(balanceCents * (annualYield - referenceRate));
