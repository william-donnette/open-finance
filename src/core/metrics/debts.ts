import {monthlyRateOf} from './compounding';
import {addMonths, monthOf, type MonthKey} from './months';

/** Point d'échéancier d'un crédit : capital restant dû à une date (réel ou prévu). */
export interface LoanPoint {
	readonly date: string;
	readonly outstandingCents: number;
}

/** Limite de projection : 50 ans, au-delà le crédit ne s'amortit pas avec cette mensualité. */
const MAX_MONTHS = 600;

/**
 * Taux annuel estimé d'un crédit à partir de son échéancier mensuel et de sa mensualité :
 * intérêts du mois = mensualité − capital amorti (CRD précédent − CRD suivant) ; taux mensuel = intérêts ÷ CRD précédent ;
 * moyenne des mois exploitables, annualisée en taux équivalent `(1 + m)^12 − 1`. Inclut l'assurance si elle est dans la mensualité.
 * `null` sans mensualité ou sans deux mois consécutifs exploitables.
 */
export const impliedAnnualRate = (points: ReadonlyArray<LoanPoint>, monthlyPaymentCents: number | null): number | null => {
	if (!monthlyPaymentCents || monthlyPaymentCents <= 0) {
		return null;
	}
	const sorted = [...points].sort((a, b) => a.date.localeCompare(b.date));
	const rates: Array<number> = [];
	sorted.slice(1).forEach((point, index) => {
		const previous = sorted[index];
		if (!previous || previous.outstandingCents <= 0 || point.outstandingCents <= 0) {
			return;
		}
		// Seuls deux points à un mois d'écart décrivent une échéance
		if (addMonths(monthOf(previous.date), 1) !== monthOf(point.date)) {
			return;
		}
		const principal = previous.outstandingCents - point.outstandingCents;
		const interest = monthlyPaymentCents - principal;
		if (principal > 0 && interest >= 0) {
			rates.push(interest / previous.outstandingCents);
		}
	});
	if (rates.length === 0) {
		return null;
	}
	const monthly = rates.reduce((sum, rate) => sum + rate, 0) / rates.length;
	return Math.pow(1 + monthly, 12) - 1;
};

export interface LoanProjection {
	/** Nombre d'échéances restantes */
	readonly months: number;
	/** Mois de la dernière échéance */
	readonly endMonth: MonthKey;
	/** Intérêts restant à payer jusqu'au terme */
	readonly remainingInterestCents: number;
	/** Capital restant dû au 1er de chaque mois, de `fromMonth` jusqu'à 0 */
	readonly schedule: ReadonlyArray<{month: MonthKey; outstandingCents: number}>;
}

/**
 * Amortissement d'un crédit à mensualité constante : chaque mois, intérêts = CRD × taux mensuel équivalent,
 * capital amorti = mensualité − intérêts, la dernière échéance solde le reste. `null` si la mensualité ne couvre pas
 * les intérêts (le crédit ne s'amortirait jamais) ou si le crédit est déjà soldé.
 */
export const projectLoan = ({
	outstandingCents,
	monthlyPaymentCents,
	annualRate,
	fromMonth,
}: {
	outstandingCents: number;
	monthlyPaymentCents: number;
	annualRate: number;
	fromMonth: MonthKey;
}): LoanProjection | null => {
	if (outstandingCents <= 0 || monthlyPaymentCents <= 0) {
		return null;
	}
	const rate = monthlyRateOf(annualRate);
	if (outstandingCents * rate >= monthlyPaymentCents) {
		return null;
	}
	const schedule: Array<{month: MonthKey; outstandingCents: number}> = [{month: fromMonth, outstandingCents}];
	let remaining = outstandingCents;
	let interestTotal = 0;
	let months = 0;
	while (remaining > 0 && months < MAX_MONTHS) {
		const interest = Math.round(remaining * rate);
		const principal = Math.min(remaining, monthlyPaymentCents - interest);
		interestTotal += interest;
		remaining -= principal;
		months++;
		schedule.push({month: addMonths(fromMonth, months), outstandingCents: remaining});
	}
	return {months, endMonth: addMonths(fromMonth, months - 1), remainingInterestCents: interestTotal, schedule};
};

export const PREPAYMENT_VERDICTS = ['rembourser', 'conserver', 'precaution_dabord', 'taux_inconnu', 'solde'] as const;
export type PrepaymentVerdict = (typeof PREPAYMENT_VERDICTS)[number];

export interface PrepaymentAdvice {
	readonly verdict: PrepaymentVerdict;
	/** Écart annuel entre le taux du crédit et le meilleur placement sans risque (positif : le crédit coûte plus qu'il ne rapporte) */
	readonly rateGap: number | null;
	/** Intérêts économisés en remboursant tout aujourd'hui (intérêts restants de l'échéancier) */
	readonly interestSavedCents: number | null;
	/** Ce que rapporterait la même somme placée au meilleur taux sans risque jusqu'au terme du crédit (approximation) */
	readonly placementGainCents: number | null;
}

/**
 * Faut-il rembourser un crédit par anticipation ? Règles, dans l'ordre :
 * 1. crédit soldé → rien à faire ;
 * 2. taux inconnu → à saisir ;
 * 3. épargne de précaution sous la cible → garder les liquidités (un remboursement anticipé ne se récupère pas) ;
 * 4. taux du crédit > meilleur placement sans risque → rembourser (chaque euro remboursé « rapporte » le taux du crédit, sans risque) ;
 * 5. sinon → conserver le crédit et placer.
 * Gain de placement ≈ encours × taux du placement × durée restante ÷ 2 (l'encours diminue linéairement jusqu'au terme).
 */
export const prepaymentAdvice = ({
	outstandingCents,
	annualRate,
	remainingInterestCents,
	remainingMonths,
	safeRate,
	emergencyMonths,
	emergencyTargetMonths,
}: {
	outstandingCents: number;
	annualRate: number | null;
	remainingInterestCents: number | null;
	remainingMonths: number | null;
	safeRate: number;
	emergencyMonths: number | null;
	emergencyTargetMonths: number;
}): PrepaymentAdvice => {
	if (outstandingCents <= 0) {
		return {verdict: 'solde', rateGap: null, interestSavedCents: null, placementGainCents: null};
	}
	if (annualRate === null) {
		return {verdict: 'taux_inconnu', rateGap: null, interestSavedCents: null, placementGainCents: null};
	}
	const rateGap = annualRate - safeRate;
	const placementGainCents = remainingMonths === null ? null : Math.round((outstandingCents * safeRate * remainingMonths) / 12 / 2);
	const base = {rateGap, interestSavedCents: remainingInterestCents, placementGainCents};
	if (emergencyMonths !== null && emergencyMonths < emergencyTargetMonths) {
		return {verdict: 'precaution_dabord', ...base};
	}
	return {verdict: rateGap > 0 ? 'rembourser' : 'conserver', ...base};
};

export type LoanScheduleStatus = 'payee' | 'a_venir';
export type LoanScheduleSource = 'releve' | 'echeancier' | 'projection';

/** Point d'historique ou d'échéancier connu en base pour un crédit. */
export interface LoanSchedulePoint extends LoanPoint {
	readonly projection: boolean;
}

/** Ligne d'échéancier d'un crédit : échéance passée (relevé/échéancier) ou future (échéancier/projection). */
export interface LoanScheduleRow {
	readonly date: string;
	readonly month: MonthKey;
	/** Capital restant dû après l'échéance */
	readonly outstandingCents: number;
	/** Capital amorti sur l'échéance ; `null` pour le premier point ou après un saut de plusieurs mois */
	readonly principalCents: number | null;
	/** Intérêts (et assurance incluse dans la mensualité) ; `null` si incalculable */
	readonly interestCents: number | null;
	/** Mensualité effective (`principal + interest`) ; `null` si incalculable */
	readonly paymentCents: number | null;
	readonly status: LoanScheduleStatus;
	readonly source: LoanScheduleSource;
}

export interface LoanScheduleSummary {
	readonly rows: ReadonlyArray<LoanScheduleRow>;
	/** Premier capital restant dû connu (point le plus ancien) */
	readonly initialCents: number | null;
	/** Capital amorti entre le premier point connu et l'encours actuel */
	readonly repaidCents: number;
	/** Nombre d'échéances déjà échues (`date <= today`) */
	readonly paidCount: number;
	/** Nombre d'échéances à venir (`date > today`) */
	readonly remainingCount: number;
}

/** Date ISO du mois `month` au même jour que `day` (borné au dernier jour du mois). */
const dateInMonth = (month: MonthKey, day: number): string => {
	const [year = 1970, monthNumber = 1] = month.split('-').map(Number);
	const maxDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
	return `${month}-${String(Math.min(day, maxDay)).padStart(2, '0')}`;
};

/**
 * Construit l'échéancier complet d'un crédit à partir de ses points connus (relevés réels et tableau d'amortissement),
 * puis le prolonge jusqu'à extinction si le taux et la mensualité sont connus et le dernier encours est non nul.
 */
export const buildLoanSchedule = ({
	points,
	monthlyPaymentCents,
	annualRate,
	today,
}: {
	readonly points: ReadonlyArray<LoanSchedulePoint>;
	readonly monthlyPaymentCents: number | null;
	readonly annualRate: number | null;
	readonly today: string;
}): LoanScheduleSummary => {
	// Déduplique par date : un relevé réel prime sur une ligne prévue
	const byDate = new Map<string, LoanSchedulePoint>();
	for (const point of points) {
		const existing = byDate.get(point.date);
		if (!existing || (existing.projection && !point.projection)) {
			byDate.set(point.date, point);
		}
	}
	const sorted = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
	const monthlyRate = annualRate !== null ? monthlyRateOf(annualRate) : null;
	const rows: Array<LoanScheduleRow> = [];

	for (const [index, point] of sorted.entries()) {
		const previous = index > 0 ? sorted[index - 1] : undefined;
		const month = monthOf(point.date);
		const consecutive = previous !== undefined && addMonths(monthOf(previous.date), 1) === month;
		let principalCents: number | null = null;
		let interestCents: number | null = null;
		let paymentCents: number | null = null;

		if (consecutive && previous) {
			principalCents = Math.max(0, previous.outstandingCents - point.outstandingCents);
			if (monthlyPaymentCents !== null && monthlyPaymentCents > 0) {
				if (point.outstandingCents === 0 && monthlyRate !== null) {
					interestCents = Math.round(previous.outstandingCents * monthlyRate);
				} else {
					interestCents = Math.max(0, monthlyPaymentCents - principalCents);
				}
				paymentCents = principalCents + interestCents;
			} else if (monthlyRate !== null) {
				interestCents = Math.round(previous.outstandingCents * monthlyRate);
				paymentCents = principalCents + interestCents;
			}
		}

		rows.push({
			date: point.date,
			month,
			outstandingCents: point.outstandingCents,
			principalCents,
			interestCents,
			paymentCents,
			status: point.date <= today ? 'payee' : 'a_venir',
			source: point.projection ? 'echeancier' : 'releve',
		});
	}

	// Si l'échéancier s'arrête avant extinction, on prolonge mois par mois jusqu'à 0
	const last = sorted.at(-1);
	if (last && last.outstandingCents > 0 && monthlyPaymentCents && monthlyPaymentCents > 0 && monthlyRate !== null) {
		const day = Number(last.date.slice(8, 10)) || 1;
		let remaining = last.outstandingCents;
		let step = 0;
		while (remaining > 0 && step < MAX_MONTHS && remaining * monthlyRate < monthlyPaymentCents) {
			const interest = Math.round(remaining * monthlyRate);
			const principal = Math.min(remaining, monthlyPaymentCents - interest);
			if (principal <= 0) {
				break;
			}
			remaining -= principal;
			step++;
			const month = addMonths(monthOf(last.date), step);
			const date = dateInMonth(month, day);
			rows.push({
				date,
				month,
				outstandingCents: remaining,
				principalCents: principal,
				interestCents: interest,
				paymentCents: principal + interest,
				status: date <= today ? 'payee' : 'a_venir',
				source: 'projection',
			});
		}
	}

	const initialCents = rows[0]?.outstandingCents ?? null;
	const currentOutstanding = rows.filter((row) => row.date <= today).at(-1)?.outstandingCents ?? initialCents ?? 0;
	return {
		rows,
		initialCents,
		repaidCents: initialCents === null ? 0 : Math.max(0, initialCents - currentOutstanding),
		paidCount: rows.filter((row) => row.status === 'payee').length,
		remainingCount: rows.filter((row) => row.status === 'a_venir').length,
	};
};
