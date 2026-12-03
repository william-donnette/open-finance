import {
	AVAILABLE_ASSET_CLASSES,
	NON_INVESTED_ASSET_CLASSES,
	type AssetClassCode,
	type Envelope,
} from '@core/interfaces/finance';
import {sumCents} from './money';
import {monthOf, type MonthKey} from './months';

export interface NetWorthAccount {
	readonly id: number;
	readonly assetClass: AssetClassCode;
	readonly envelope: Envelope;
	readonly institution: string;
	readonly active: boolean;
}

export interface BalancePoint {
	readonly accountId: number;
	/** Date ISO `YYYY-MM-DD` */
	readonly date: string;
	readonly valueCents: number;
}

export interface DebtPoint {
	readonly loanId: number;
	readonly date: string;
	readonly outstandingCents: number;
}

export interface NetWorth {
	readonly grossCents: number;
	readonly debtsCents: number;
	readonly netCents: number;
	/** Comptes courants + livrets */
	readonly availableCents: number;
	/** Hors résidence principale et voiture : base de l'indépendance financière */
	readonly investedCents: number;
	readonly byAssetClass: Readonly<Partial<Record<AssetClassCode, number>>>;
	readonly byEnvelope: Readonly<Partial<Record<Envelope, number>>>;
	readonly byInstitution: Readonly<Record<string, number>>;
}

/**
 * Dernier point de chaque clé à une date donnée (inclusive).
 * Les points postérieurs à `at` sont ignorés : une projection future ne compte pas dans le patrimoine du jour.
 */
const latestByKey = <T extends {date: string}>(
	points: ReadonlyArray<T>,
	keyOf: (point: T) => number,
	at: string
): Map<number, T> => {
	const latest = new Map<number, T>();
	for (const point of points) {
		if (point.date > at) {
			continue;
		}
		const key = keyOf(point);
		const current = latest.get(key);
		if (!current || point.date > current.date) {
			latest.set(key, point);
		}
	}
	return latest;
};

const addTo = <K extends string>(record: Partial<Record<K, number>>, key: K, value: number): void => {
	record[key] = (record[key] ?? 0) + value;
};

/**
 * Patrimoine à une date : somme des derniers soldes connus de chaque compte actif, moins le dernier capital
 * restant dû de chaque crédit. Aucun total n'est stocké : tout est recalculé depuis les soldes par compte.
 */
export const computeNetWorth = ({
	accounts,
	balances,
	debts,
	at,
}: {
	accounts: ReadonlyArray<NetWorthAccount>;
	balances: ReadonlyArray<BalancePoint>;
	debts: ReadonlyArray<DebtPoint>;
	at: string;
}): NetWorth => {
	const latestBalances = latestByKey(balances, (point) => point.accountId, at);
	const byAssetClass: Partial<Record<AssetClassCode, number>> = {};
	const byEnvelope: Partial<Record<Envelope, number>> = {};
	const byInstitution: Record<string, number> = {};

	for (const account of accounts) {
		const balance = latestBalances.get(account.id);
		if (!account.active || !balance) {
			continue;
		}
		addTo(byAssetClass, account.assetClass, balance.valueCents);
		addTo(byEnvelope, account.envelope, balance.valueCents);
		byInstitution[account.institution] = (byInstitution[account.institution] ?? 0) + balance.valueCents;
	}

	const grossCents = sumCents(Object.values(byAssetClass));
	const debtsCents = sumCents([...latestByKey(debts, (point) => point.loanId, at).values()].map((d) => d.outstandingCents));
	const availableCents = sumCents(AVAILABLE_ASSET_CLASSES.map((code) => byAssetClass[code] ?? 0));
	const nonInvestedCents = sumCents(NON_INVESTED_ASSET_CLASSES.map((code) => byAssetClass[code] ?? 0));

	return {
		grossCents,
		debtsCents,
		netCents: grossCents - debtsCents,
		availableCents,
		investedCents: grossCents - nonInvestedCents,
		byAssetClass,
		byEnvelope,
		byInstitution,
	};
};

export interface NetWorthPoint {
	readonly month: MonthKey;
	readonly grossCents: number;
	readonly debtsCents: number;
	readonly netCents: number;
}

/** Évolution mensuelle du patrimoine : valeur au dernier jour connu de chaque mois demandé. */
export const netWorthEvolution = ({
	accounts,
	balances,
	debts,
	months,
}: {
	accounts: ReadonlyArray<NetWorthAccount>;
	balances: ReadonlyArray<BalancePoint>;
	debts: ReadonlyArray<DebtPoint>;
	months: ReadonlyArray<MonthKey>;
}): Array<NetWorthPoint> =>
	months.map((month) => {
		const at = `${month}-31`;
		const worth = computeNetWorth({accounts, balances, debts, at});
		return {month, grossCents: worth.grossCents, debtsCents: worth.debtsCents, netCents: worth.netCents};
	});

/**
 * Somme des soldes d'une classe, mois par mois, à partir des soldes par compte.
 * Un compte qui a plusieurs soldes dans le mois (synchro quotidienne) compte pour son dernier solde du mois.
 */
export const classTotalsByMonth = ({
	accounts,
	balances,
}: {
	accounts: ReadonlyArray<NetWorthAccount>;
	balances: ReadonlyArray<BalancePoint>;
}): Map<AssetClassCode, Map<MonthKey, number>> => {
	const classOf = new Map(accounts.map((account) => [account.id, account.assetClass]));
	const lastOfMonth = new Map<string, BalancePoint>();
	for (const balance of balances) {
		const key = `${balance.accountId}|${monthOf(balance.date)}`;
		const current = lastOfMonth.get(key);
		if (!current || balance.date > current.date) {
			lastOfMonth.set(key, balance);
		}
	}
	const totals = new Map<AssetClassCode, Map<MonthKey, number>>();
	for (const balance of lastOfMonth.values()) {
		const assetClass = classOf.get(balance.accountId);
		if (!assetClass) {
			continue;
		}
		const months = totals.get(assetClass) ?? new Map<MonthKey, number>();
		const month = monthOf(balance.date);
		months.set(month, (months.get(month) ?? 0) + balance.valueCents);
		totals.set(assetClass, months);
	}
	return totals;
};
