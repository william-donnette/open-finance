import type {AssetClassCode} from '@core/interfaces/finance';
import {yearAverageBalance} from './gains';
import {sumCents} from './money';
import type {MonthKey} from './months';

/** Gain d'un mois hors versements (intérêts, dividendes, cashback…) : par classe (`accountId` nul, Excel) ou par compte (saisie). */
export interface GainEntry {
	readonly assetClass: AssetClassCode;
	readonly accountId: number | null;
	readonly month: MonthKey;
	readonly gainCents: number;
}

export interface ClassMonthGain {
	readonly assetClass: AssetClassCode;
	readonly month: MonthKey;
	readonly gainCents: number;
}

/**
 * Gain mensuel d'une classe sans double comptage : la valeur de classe (colonne « Intérêts » de l'Excel) fait foi
 * quand elle existe ; sinon, la somme des gains saisis par compte de cette classe pour ce mois.
 */
export const classMonthlyGains = (gains: ReadonlyArray<GainEntry>): Array<ClassMonthGain> => {
	const classLevel = new Map<string, ClassMonthGain>();
	const accountLevel = new Map<string, ClassMonthGain>();
	for (const gain of gains) {
		const key = `${gain.assetClass}|${gain.month}`;
		if (gain.accountId === null) {
			const current = classLevel.get(key);
			classLevel.set(key, {assetClass: gain.assetClass, month: gain.month, gainCents: (current?.gainCents ?? 0) + gain.gainCents});
		} else {
			const current = accountLevel.get(key);
			accountLevel.set(key, {assetClass: gain.assetClass, month: gain.month, gainCents: (current?.gainCents ?? 0) + gain.gainCents});
		}
	}
	const merged = new Map(accountLevel);
	for (const [key, value] of classLevel) {
		merged.set(key, value);
	}
	return [...merged.values()].sort((a, b) => a.month.localeCompare(b.month) || a.assetClass.localeCompare(b.assetClass));
};

/**
 * Revenus d'un compte entre deux mois inclus : gains saisis pour ce compte, complétés, pour les mois sans saisie,
 * par les flux de rendement (intérêts, dividendes, saveback) de ses transactions. Un mois saisi remplace donc ses flux.
 */
export const accountIncomeCents = ({
	gains,
	yieldFlows,
	fromMonth,
	toMonth,
}: {
	gains: ReadonlyArray<{month: MonthKey; gainCents: number}>;
	yieldFlows: ReadonlyArray<{date: string; amountCents: number}>;
	fromMonth: MonthKey;
	toMonth: MonthKey;
}): number => {
	const inPeriod = (month: string) => month >= fromMonth && month <= toMonth;
	const entered = gains.filter((gain) => inPeriod(gain.month));
	const enteredMonths = new Set(entered.map((gain) => gain.month));
	const flows = yieldFlows.filter((flow) => {
		const month = flow.date.slice(0, 7);
		return inPeriod(month) && !enteredMonths.has(month);
	});
	return sumCents([...entered.map((gain) => gain.gainCents), ...flows.map((flow) => flow.amountCents)]);
};

export interface CalendarYearIncome {
	readonly year: number;
	/** Intérêts, dividendes et bonus de l'année (saisis par mois, sinon flux de rendement) */
	readonly incomeCents: number;
	/** Moyenne des soldes connus de l'année, solde d'ouverture (dernier relevé de l'année précédente) compris */
	readonly averageBalanceCents: number | null;
	/** Revenus de l'année ÷ solde moyen ; `null` sans solde connu */
	readonly annualYield: number | null;
}

/**
 * Revenus et rendement d'un compte sur une année civile. Les livrets sont rémunérés à l'année (intérêts calculés par
 * quinzaine et crédités au 31 décembre) : l'année, et non une fenêtre glissante de 12 mois qui peut ne contenir aucun
 * versement, est la bonne référence. Rendement = revenus de l'année ÷ moyenne des soldes de l'année.
 */
export const calendarYearIncome = ({
	year,
	gains,
	yieldFlows,
	balances,
}: {
	year: number;
	gains: ReadonlyArray<{month: MonthKey; gainCents: number}>;
	yieldFlows: ReadonlyArray<{date: string; amountCents: number}>;
	balances: ReadonlyArray<{date: string; valueCents: number}>;
}): CalendarYearIncome => {
	const incomeCents = accountIncomeCents({gains, yieldFlows, fromMonth: `${year}-01`, toMonth: `${year}-12`});
	const averageBalanceCents = yearAverageBalance(balances, year);
	const annualYield = averageBalanceCents === null || averageBalanceCents <= 0 ? null : incomeCents / averageBalanceCents;
	return {year, incomeCents, averageBalanceCents, annualYield};
};

export interface AccountYieldCandidate {
	readonly id: number;
	readonly name: string;
	readonly assetClass: AssetClassCode;
	/** Rendement annualisé observé du compte, `null` s'il est inconnu */
	readonly annualYield: number | null;
}

export interface BestAccount {
	readonly accountId: number;
	readonly name: string;
	readonly annualYield: number;
	/** Rendement après imposition de la classe (une perte reste une perte) */
	readonly netAnnualYield: number;
}

/**
 * Compte à renforcer dans chaque classe : celui dont le rendement observé, net de l'imposition de la classe, est le plus élevé.
 * Une classe dont aucun compte n'a de rendement connu n'apparaît pas.
 */
export const bestAccountByClass = (
	accounts: ReadonlyArray<AccountYieldCandidate>,
	taxRates: ReadonlyMap<AssetClassCode, number>
): Map<AssetClassCode, BestAccount> => {
	const best = new Map<AssetClassCode, BestAccount>();
	for (const account of accounts) {
		if (account.annualYield === null) {
			continue;
		}
		const taxRate = taxRates.get(account.assetClass) ?? 0;
		const netAnnualYield = account.annualYield > 0 ? account.annualYield * (1 - taxRate) : account.annualYield;
		const current = best.get(account.assetClass);
		if (!current || netAnnualYield > current.netAnnualYield) {
			best.set(account.assetClass, {accountId: account.id, name: account.name, annualYield: account.annualYield, netAnnualYield});
		}
	}
	return best;
};
