import {
	AVAILABLE_ASSET_CLASSES,
	ESTIMATED_ASSET_CLASSES,
	NON_INVESTED_ASSET_CLASSES,
	type AssetClassCode,
	type Envelope,
} from '@core/interfaces/finance';
import {sumCents} from './money';
import {monthOf, monthRange, type MonthKey} from './months';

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
	/** Placé sur les marchés et produits d'investissement : brut − disponible − biens non investis (résidence, véhicules, objets) */
	readonly placedCents: number;
	/** Part du brut faite de biens estimés à la main (immobilier, véhicules, objets, métaux) : rien de certain avant la vente */
	readonly estimatedCents: number;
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

/** Dernier solde connu par compte à une date donnée (inclusive), en centimes. */
export const latestAccountBalances = (balances: ReadonlyArray<BalancePoint>, at: string): Map<number, number> =>
	new Map([...latestByKey(balances, (point) => point.accountId, at)].map(([id, point]) => [id, point.valueCents]));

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
	const estimatedCents = sumCents(ESTIMATED_ASSET_CLASSES.map((code) => byAssetClass[code] ?? 0));

	return {
		grossCents,
		debtsCents,
		netCents: grossCents - debtsCents,
		availableCents,
		estimatedCents,
		investedCents: grossCents - nonInvestedCents,
		placedCents: grossCents - nonInvestedCents - availableCents,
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
 * Comme `netWorthEvolution`, un compte actif conserve son dernier solde connu pendant les mois sans nouveau relevé
 * (relevés trimestriels, semestriels ou annuels) pour éviter les chutes artificielles ; un compte fermé (`active: false`)
 * n'est plus reporté après son dernier solde enregistré.
 */
export const classTotalsByMonth = ({
	accounts,
	balances,
	upTo,
}: {
	accounts: ReadonlyArray<NetWorthAccount>;
	balances: ReadonlyArray<BalancePoint>;
	/** Mois maximal inclus (optionnel, ex. mois courant pour exclure des dates futures) */
	upTo?: MonthKey;
}): Map<AssetClassCode, Map<MonthKey, number>> => {
	const accountById = new Map(accounts.map((account) => [account.id, account]));
	const byAccount = new Map<number, Array<{month: MonthKey; date: string; valueCents: number}>>();
	let firstMonth: MonthKey | null = null;
	let lastMonth: MonthKey | null = null;

	for (const balance of balances) {
		if (!accountById.has(balance.accountId)) {
			continue;
		}
		const month = monthOf(balance.date);
		if (upTo && month > upTo) {
			continue;
		}
		if (firstMonth === null || month < firstMonth) {
			firstMonth = month;
		}
		if (lastMonth === null || month > lastMonth) {
			lastMonth = month;
		}
		const list = byAccount.get(balance.accountId) ?? [];
		list.push({month, date: balance.date, valueCents: balance.valueCents});
		byAccount.set(balance.accountId, list);
	}

	const totals = new Map<AssetClassCode, Map<MonthKey, number>>();
	if (!firstMonth || !lastMonth) {
		return totals;
	}
	const ceiling = upTo && upTo < lastMonth ? upTo : lastMonth;
	const allMonths = monthRange(firstMonth, ceiling);

	for (const [accountId, rawPoints] of byAccount) {
		const account = accountById.get(accountId);
		if (!account) {
			continue;
		}
		// Dernier solde connu dans chaque mois où ce compte a au moins un relevé
		const byMonth = new Map<MonthKey, {date: string; valueCents: number}>();
		for (const point of rawPoints) {
			const existing = byMonth.get(point.month);
			if (!existing || point.date > existing.date) {
				byMonth.set(point.month, {date: point.date, valueCents: point.valueCents});
			}
		}
		const accountMonths = [...byMonth.keys()].sort((a, b) => a.localeCompare(b));
		const start = accountMonths[0];
		const end = account.active ? ceiling : accountMonths.at(-1);
		if (!start || !end) {
			continue;
		}
		const classMap = totals.get(account.assetClass) ?? new Map<MonthKey, number>();
		let carried: number | null = null;
		for (const month of allMonths) {
			if (month < start || month > end) {
				continue;
			}
			const point = byMonth.get(month);
			if (point) {
				carried = point.valueCents;
			}
			if (carried !== null) {
				classMap.set(month, (classMap.get(month) ?? 0) + carried);
			}
		}
		totals.set(account.assetClass, classMap);
	}
	return totals;
};

export interface MonthBalanceChange {
	readonly month: MonthKey;
	/** Somme des soldes de tous les comptes en fin de mois (dettes non déduites) */
	readonly totalCents: number;
	/** Écart avec la fin du mois précédent ; null pour le premier mois de la série */
	readonly changeCents: number | null;
}

/**
 * Total des soldes en fin de mois et sa variation sur le mois : total du mois − total du mois précédent
 * (ex. 12 400 € fin octobre, 12 000 € fin septembre → +400 €). Les points doivent se suivre mois par mois.
 */
export const monthlyBalanceChanges = (evolution: ReadonlyArray<NetWorthPoint>): Array<MonthBalanceChange> =>
	evolution.map((point, index) => {
		const previous = evolution[index - 1];
		return {month: point.month, totalCents: point.grossCents, changeCents: previous ? point.grossCents - previous.grossCents : null};
	});

export interface DailyNetWorthPoint {
	/** Date ISO */
	readonly date: string;
	readonly grossCents: number;
	readonly debtsCents: number;
	readonly netCents: number;
}

/** Nombre d'éléments de `dates` (triées) inférieurs ou égaux à `date`. */
const countUpTo = (dates: ReadonlyArray<string>, date: string): number => {
	let low = 0;
	let high = dates.length;
	while (low < high) {
		const middle = (low + high) >> 1;
		if ((dates[middle] ?? '') <= date) {
			low = middle + 1;
		} else {
			high = middle;
		}
	}
	return low;
};

/**
 * Patrimoine au jour le jour, de `from` à `to` inclus. Pour chaque compte actif, solde d'un jour = dernier solde connu
 * (relevé, ou valorisation des positions) + opérations du compte datées après ce solde et au plus tard ce jour-là : la
 * courbe suit chaque dépense et chaque virement entre deux relevés. Un compte sans solde connu avant ce jour ne compte
 * pas. Dettes : dernier capital restant dû connu de chaque crédit à ce jour.
 */
export const dailyNetWorth = ({
	accounts,
	balances,
	debts,
	transactions,
	from,
	to,
}: {
	accounts: ReadonlyArray<NetWorthAccount>;
	balances: ReadonlyArray<BalancePoint>;
	debts: ReadonlyArray<DebtPoint>;
	transactions: ReadonlyArray<{readonly accountId: number; readonly date: string; readonly amountCents: number}>;
	from: string;
	to: string;
}): Array<DailyNetWorthPoint> => {
	const series = accounts
		.filter((account) => account.active)
		.map((account) => {
			const own = balances.filter((b) => b.accountId === account.id).sort((a, b) => a.date.localeCompare(b.date));
			const flows = transactions.filter((t) => t.accountId === account.id).sort((a, b) => a.date.localeCompare(b.date));
			const prefix: Array<number> = [0];
			for (const flow of flows) {
				prefix.push((prefix.at(-1) ?? 0) + flow.amountCents);
			}
			return {balanceDates: own.map((b) => b.date), balances: own, flowDates: flows.map((f) => f.date), prefix};
		});
	const loans = new Map<number, Array<DebtPoint>>();
	for (const debt of debts) {
		loans.set(debt.loanId, [...(loans.get(debt.loanId) ?? []), debt]);
	}
	const loanSeries = [...loans.values()].map((points) => {
		const sorted = [...points].sort((a, b) => a.date.localeCompare(b.date));
		return {dates: sorted.map((p) => p.date), points: sorted};
	});

	const points: Array<DailyNetWorthPoint> = [];
	for (let day = from; day <= to; day = nextIsoDay(day)) {
		let grossCents = 0;
		for (const account of series) {
			const index = countUpTo(account.balanceDates, day) - 1;
			const base = account.balances[index];
			if (!base) {
				continue;
			}
			const since = (account.prefix[countUpTo(account.flowDates, day)] ?? 0) - (account.prefix[countUpTo(account.flowDates, base.date)] ?? 0);
			grossCents += base.valueCents + since;
		}
		let debtsCents = 0;
		for (const loan of loanSeries) {
			debtsCents += loan.points[countUpTo(loan.dates, day) - 1]?.outstandingCents ?? 0;
		}
		points.push({date: day, grossCents, debtsCents, netCents: grossCents - debtsCents});
	}
	return points;
};

const nextIsoDay = (iso: string): string => new Date(Date.parse(`${iso}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
