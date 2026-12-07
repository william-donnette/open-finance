import {GAIN_KINDS, type GainKind} from '@core/interfaces/finance';
import {average, sumCents} from './money';

/** Gain reçu : une opération de rendement créditée sur un compte. */
export interface ReceivedGain {
	readonly id: number;
	/** Compte d'où vient le gain (pour un dividende : compte qui détient le titre) */
	readonly accountId: number;
	/** Date ISO */
	readonly date: string;
	readonly label: string;
	readonly kind: GainKind;
	readonly amountCents: number;
}

export type GainsByKind = Readonly<Record<GainKind, number>>;

export interface MonthReceivedGains {
	/** `YYYY-MM` */
	readonly month: string;
	readonly totalCents: number;
	readonly byKind: GainsByKind;
	/** Gains du mois, du plus ancien au plus récent */
	readonly items: ReadonlyArray<ReceivedGain>;
}

export interface SourceReceivedGains {
	readonly accountId: number;
	readonly totalCents: number;
	readonly byKind: GainsByKind;
	readonly count: number;
}

export interface YearReceivedGains {
	readonly year: number;
	readonly totalCents: number;
	readonly byKind: GainsByKind;
	/** Mois de l'année jusqu'au mois en cours, du plus récent au plus ancien (mois sans gain compris) */
	readonly months: ReadonlyArray<MonthReceivedGains>;
	/** Provenance : total par compte, du plus gros au plus petit */
	readonly sources: ReadonlyArray<SourceReceivedGains>;
}

const SPONSORSHIP = /\bPARRAIN|\bREFERRAL\b|\bFILLEUL|\bCADEAU\b/;
const SAVEBACK = /\bSAVEBACK\b/;
const CASHBACK = /\bCASH ?BACK\b|\bCASH REWARD\b|\bREMISE\b/;

const plainUpper = (text: string): string =>
	text
		.normalize('NFD')
		.replaceAll(/[̀-ͯ]/g, '')
		.toUpperCase();

/**
 * Nature d'un gain reçu d'après le type de l'opération et, pour un bonus, son libellé : parrainage (parrainage, cadeau
 * de bienvenue d'un filleul), saveback, cashback (cashback, « cash reward »), sinon prime. `null` : pas un gain.
 */
export const receivedGainKind = (type: string, label: string): GainKind | null => {
	if (type === 'interet') {
		return 'interets';
	}
	if (type === 'dividende') {
		return 'dividendes';
	}
	if (type !== 'saveback') {
		return null;
	}
	const text = plainUpper(label);
	if (SPONSORSHIP.test(text)) {
		return 'parrainage';
	}
	if (SAVEBACK.test(text)) {
		return 'saveback';
	}
	return CASHBACK.test(text) ? 'cashback' : 'primes';
};

const emptyByKind = (): Record<GainKind, number> => Object.fromEntries(GAIN_KINDS.map((kind) => [kind, 0])) as Record<GainKind, number>;

/**
 * Gains réellement reçus d'une année civile, mois par mois et par provenance : somme des opérations de rendement datées
 * de l'année et au plus tard `today`. Les mois vont de janvier au mois de `today` (toute l'année pour une année passée).
 */
export const receivedGainsOfYear = ({year, today, gains}: {year: number; today: string; gains: ReadonlyArray<ReceivedGain>}): YearReceivedGains => {
	const prefix = `${year}-`;
	const ofYear = gains.filter((gain) => gain.date.startsWith(prefix) && gain.date <= today).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
	const lastMonth = today.startsWith(prefix) ? Number(today.slice(5, 7)) : today < prefix ? 0 : 12;

	const months: Array<MonthReceivedGains> = [];
	for (let index = lastMonth; index >= 1; index--) {
		const month = `${year}-${String(index).padStart(2, '0')}`;
		const items = ofYear.filter((gain) => gain.date.startsWith(month));
		const byKind = emptyByKind();
		for (const item of items) {
			byKind[item.kind] += item.amountCents;
		}
		months.push({month, totalCents: sumCents(items.map((item) => item.amountCents)), byKind, items});
	}

	const perSource = new Map<number, {byKind: Record<GainKind, number>; count: number}>();
	const byKind = emptyByKind();
	for (const gain of ofYear) {
		byKind[gain.kind] += gain.amountCents;
		const source = perSource.get(gain.accountId) ?? {byKind: emptyByKind(), count: 0};
		source.byKind[gain.kind] += gain.amountCents;
		source.count += 1;
		perSource.set(gain.accountId, source);
	}

	return {
		year,
		totalCents: sumCents(ofYear.map((gain) => gain.amountCents)),
		byKind,
		months,
		sources: [...perSource.entries()]
			.map(([accountId, source]) => ({accountId, byKind: source.byKind, count: source.count, totalCents: sumCents(Object.values(source.byKind))}))
			.sort((a, b) => b.totalCents - a.totalCents),
	};
};

const yearBalances = <T extends {date: string}>(balances: ReadonlyArray<T>, year: number): Array<T> => {
	const start = `${year}-01-01`;
	const end = `${year}-12-31`;
	const opening = balances.filter((b) => b.date < start).sort((a, b) => a.date.localeCompare(b.date)).at(-1);
	return [...(opening ? [opening] : []), ...balances.filter((b) => b.date >= start && b.date <= end)];
};

/** Solde moyen d'une année : soldes datés de l'année et dernier solde de l'année précédente (ouverture). */
export const yearAverageBalance = (balances: ReadonlyArray<{date: string; valueCents: number}>, year: number): number | null => {
	const value = average(yearBalances(balances, year).map((b) => b.valueCents));
	return value === null ? null : Math.round(value);
};
