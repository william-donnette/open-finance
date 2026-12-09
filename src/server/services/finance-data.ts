import 'server-only';
import type {GainEntry} from '@core/metrics/account-interest';
import type {
	AssetClassCode,
	AverageWindow,
	CategoryGroup,
	DocumentType,
	Envelope,
	FiDefinition,
	GoalSavingsSource,
	GoalType,
	RiskTolerance,
	TransactionType,
} from '@core/interfaces/finance';
import type {DocumentRefDto} from '@core/interfaces/api';
import type {AssetClassParams} from '@core/metrics/class-performance';
import {convertCents, ratesAt, type FxPoint} from '@core/metrics/market';
import type {GoalInput} from '@core/metrics/goals';
import type {BalancePoint, DebtPoint, NetWorthAccount} from '@core/metrics/net-worth';
import type {Db} from '@server/db/client';
import {
	accounts,
	assetClasses,
	balanceSnapshots,
	budgetActuals,
	budgetPlans,
	budgetTemplates,
	categories,
	documents,
	fxRates,
	goals,
	institutions,
	loanSnapshots,
	loans,
	monthlySummaries,
	performanceSnapshots,
	plannedExpenses,
	profile,
	transactions,
} from '@server/db/schema';
import {monthOf, monthRange} from '@core/metrics/months';
import {ensureReferenceData} from '@server/importers/writer';
import {daysBetween, lastDayOfMonth} from '@core/metrics/portfolio-history';
import {computedOperationGains, computedPortfolioBalances, computedPositionGains, dividendOwners, tradeAttributions} from '@server/services/portfolio';
import {DateTime} from 'luxon';
import {eq} from 'drizzle-orm';

/**
 * Données de base chargées en une fois pour un calcul : les services n'en déduisent les indicateurs
 * qu'en appelant `src/core/metrics`. Les valeurs textuelles de la base sont ramenées à leurs unions
 * (`as`) à cette seule frontière, puisque SQLite ne les contraint pas.
 */
export interface FinanceData {
	readonly accounts: Array<
		NetWorthAccount & {
			name: string;
			key: string;
			manual: boolean;
			currency: string;
			annualRate: number | null;
			institutionId: number;
		}
	>;
	readonly balances: Array<BalancePoint & {source: string; documentId: number | null}>;
	readonly debts: Array<DebtPoint & {projection: boolean; documentId: number | null}>;
	/** Documents de « Mes documents », pour rattacher chaque donnée à sa source */
	readonly documents: ReadonlyMap<number, DocumentRefDto>;
	readonly loans: Array<{id: number; name: string; monthlyPaymentCents: number | null; annualRate: number | null}>;
	readonly classes: Array<AssetClassParams & {id: number; label: string; enabled: boolean}>;
	/** Gains mensuels hors versements : par classe (`accountId` nul, Excel) ou par compte (saisie de la page Intérêts) */
	readonly gains: Array<GainEntry>;
	readonly categories: Array<{id: number; name: string; group: CategoryGroup}>;
	readonly transactions: Array<{id: number; accountId: number; date: string; amountCents: number; label: string; categoryId: number | null; goalId: number | null; type: TransactionType}>;
	/** Ordres payés depuis un compte espèces, rattachés au compte-titres qui détient le titre (apports du TRI) */
	readonly tradeAttributions: ReadonlyArray<{accountId: number; date: string; cashCents: number}>;
	/** Dividendes versés sur un compte espèces, rattachés au compte-titres propriétaire (`id` opération → compte) */
	readonly dividendOwners: ReadonlyMap<number, number>;
	readonly summaries: Array<typeof monthlySummaries.$inferSelect>;
	readonly plans: Array<{month: string; categoryId: number; plannedCents: number}>;
	readonly templates: Array<{categoryId: number; plannedCents: number}>;
	readonly actuals: Array<{month: string; categoryId: number; actualCents: number}>;
	/** Dépenses ponctuelles prévues (voyage, cadeaux, travaux) */
	readonly plannedExpenses: Array<{id: number; name: string; month: string; amountCents: number; categoryId: number | null; note: string | null}>;
	readonly goals: Array<GoalInput & {description: string | null; accountIds: Array<number>; categoryId: number | null}>;
	readonly profile: FinanceProfile;
	/** Devises sans taux de change connu : leurs montants sont comptés tels quels */
	readonly unconvertedCurrencies: ReadonlyArray<string>;
}

export interface FinanceProfile {
	readonly birthYear: number | null;
	readonly holderName: string | null;
	readonly situation: string | null;
	readonly netMonthlyIncomeCents: number | null;
	readonly riskTolerance: RiskTolerance;
	readonly retirementAge: number | null;
	readonly fiWithdrawalRate: number;
	readonly fiDefinition: FiDefinition;
	readonly fiAssumedReturn: number;
	readonly seriousInvestmentStart: string;
	readonly similarSalaryStart: string;
	readonly yearStart: string;
	readonly referenceRate: number;
	readonly emergencyTargetMonths: number;
	readonly shortTermMonths: number;
	readonly mediumTermMonths: number;
	readonly splitNeeds: number;
	readonly splitWants: number;
	readonly splitSavings: number;
	readonly interviewDone: boolean;
	readonly riskAssessedAt: string | null;
}

/** Références légères des documents (nom, type, période), indexées par identifiant. */
export const loadDocumentRefs = (db: Db): ReadonlyMap<number, DocumentRefDto> =>
	new Map(
		db
			.select({id: documents.id, fileName: documents.fileName, type: documents.type, institution: documents.institution, periodStart: documents.periodStart, periodEnd: documents.periodEnd})
			.from(documents)
			.all()
			.map((row) => [row.id, {...row, type: row.type as DocumentType}])
	);

/**
 * Intérêts mensuels par compte : les montants saisis priment ; un mois non saisi additionne automatiquement le gain en
 * capital calculé depuis les positions (comptes-titres, PEA, crypto) et les intérêts ou dividendes reçus (opérations).
 */
const withComputedGains = (db: Db, entered: Array<GainEntry>, classOf: ReadonlyMap<number, GainEntry['assetClass']>): Array<GainEntry> => {
	const today = DateTime.now();
	const enteredKeys = new Set(entered.filter((gain) => gain.accountId !== null).map((gain) => `${gain.accountId}:${gain.month}`));
	const merged = new Map<string, GainEntry>();
	const add = (gain: {accountId: number; month: string; gainCents: number}): void => {
		const key = `${gain.accountId}:${gain.month}`;
		const assetClass = classOf.get(gain.accountId);
		if (!assetClass || enteredKeys.has(key)) {
			return;
		}
		const current = merged.get(key);
		merged.set(key, {
			assetClass,
			accountId: gain.accountId,
			month: gain.month,
			gainCents: (current?.gainCents ?? 0) + gain.gainCents,
		});
	};
	for (const gain of computedPositionGains(db, today)) {
		add(gain);
	}
	for (const gain of computedOperationGains(db, today)) {
		add(gain);
	}
	return [...entered, ...merged.values()];
};

/** Écart minimal entre deux soldes consécutifs (jours) pour reconstituer les fins de mois intermédiaires. */
const REVALUATION_GAP_DAYS = 35;

/**
 * Reconstitue les soldes de fin de mois intermédiaires (`calcul:operations`) entre deux relevés espacés de plus d'un
 * mois (ex. relevé multi-annuel) lorsque les opérations de l'intervalle expliquent exactement l'écart de solde.
 */
const withComputedTransactionBalances = (
	stored: Array<BalancePoint & {source: string; documentId: number | null}>,
	txRows: ReadonlyArray<{accountId: number; date: string; amountCents: number}>
): Array<BalancePoint & {source: string; documentId: number | null}> => {
	const existingKeys = new Set(stored.map((b) => `${b.accountId}:${b.date}`));
	const byAccount = Map.groupBy(stored, (b) => b.accountId);
	const txByAccount = Map.groupBy(txRows, (t) => t.accountId);
	const extra: Array<BalancePoint & {source: string; documentId: number | null}> = [];

	for (const [accountId, points] of byAccount) {
		const sorted = [...points].sort((a, b) => a.date.localeCompare(b.date));
		const accountTxs = [...(txByAccount.get(accountId) ?? [])].sort((a, b) => a.date.localeCompare(b.date));
		if (accountTxs.length === 0 || sorted.length < 2) {
			continue;
		}
		for (let i = 0; i < sorted.length - 1; i++) {
			const start = sorted[i];
			const end = sorted[i + 1];
			if (!start || !end || daysBetween(start.date, end.date) <= REVALUATION_GAP_DAYS) {
				continue;
			}
			const intervalTxs = accountTxs.filter((tx) => tx.date >= start.date && tx.date < end.date);
			if (intervalTxs.length === 0) {
				continue;
			}
			const txSum = intervalTxs.reduce((sum, tx) => sum + tx.amountCents, 0);
			if (Math.abs(txSum - (end.valueCents - start.valueCents)) > 1) {
				continue;
			}
			let running = start.valueCents;
			let pointer = 0;
			for (const month of monthRange(monthOf(start.date), monthOf(end.date))) {
				const monthEnd = lastDayOfMonth(month);
				if (monthEnd >= end.date) {
					break;
				}
				while (pointer < intervalTxs.length && (intervalTxs[pointer]?.date ?? '') <= monthEnd) {
					running += intervalTxs[pointer]?.amountCents ?? 0;
					pointer++;
				}
				const key = `${accountId}:${monthEnd}`;
				if (monthEnd >= start.date && !existingKeys.has(key)) {
					existingKeys.add(key);
					extra.push({accountId, date: monthEnd, valueCents: running, source: 'calcul:operations', documentId: null});
				}
			}
		}
	}
	return [...stored, ...extra];
};

/**
 * Complète les soldes stockés avec les valorisations intermédiaires des comptes à positions (`calcul:portefeuille`),
 * de priorité inférieure : un solde officiel (relevé, saisie, marché) à ±2 jours l'emporte toujours.
 */
const withComputedPortfolioBalances = (
	db: Db,
	stored: Array<BalancePoint & {source: string; documentId: number | null}>
): Array<BalancePoint & {source: string; documentId: number | null}> => {
	const byAccount = new Map<number, Array<string>>();
	for (const balance of stored) {
		byAccount.set(balance.accountId, [...(byAccount.get(balance.accountId) ?? []), balance.date]);
	}
	const extra: Array<BalancePoint & {source: string; documentId: number | null}> = [];
	for (const point of computedPortfolioBalances(db, DateTime.now())) {
		const existingDates = byAccount.get(point.accountId) ?? [];
		const nearOfficial = existingDates.some((date) => Math.abs(daysBetween(date, point.date)) <= 2);
		if (!nearOfficial) {
			extra.push({
				accountId: point.accountId,
				date: point.date,
				valueCents: point.valueCents,
				source: 'calcul:portefeuille',
				documentId: null,
			});
		}
	}
	return [...stored, ...extra];
};

export const loadFinanceData = (db: Db): FinanceData => {
	ensureReferenceData(db);
	const classRows = db.select().from(assetClasses).all();
	const classCode = new Map(classRows.map((row) => [row.id, row.code as AssetClassCode]));
	const institutionName = new Map(db.select().from(institutions).all().map((row) => [row.id, row.name]));
	const profileRow = db.select().from(profile).where(eq(profile.id, 1)).get();
	if (!profileRow) {
		throw new Error('Profil absent après initialisation');
	}

	// Multidevise : soldes et opérations d'un compte en devise étrangère convertis en euros au taux connu à leur date
	const accountRows = db.select().from(accounts).all();
	const currencyOf = new Map(accountRows.map((row) => [row.id, row.currency]));
	const fxHistory: Array<FxPoint> = db.select().from(fxRates).all();
	const unconverted = new Set<string>();
	const toEur = (accountId: number, date: string, cents: number): number => {
		const currency = currencyOf.get(accountId) ?? 'EUR';
		if (currency === 'EUR') {
			return cents;
		}
		const converted = convertCents(cents, currency, 'EUR', ratesAt(fxHistory, date));
		if (converted === null) {
			unconverted.add(currency);
		}
		return converted ?? cents;
	};

	const txRows = db
		.select()
		.from(transactions)
		.where(eq(transactions.quarantined, false))
		.all()
		.map((row) => ({id: row.id, accountId: row.accountId, date: row.date, amountCents: toEur(row.accountId, row.date, row.amountCents), label: row.label, categoryId: row.categoryId, goalId: row.goalId, type: row.type as TransactionType}));
	const storedBalances = db
		.select()
		.from(balanceSnapshots)
		.all()
		.map((row) => ({accountId: row.accountId, date: row.date, valueCents: toEur(row.accountId, row.date, row.valueCents), source: row.source, documentId: row.documentId}));

	return {
		unconvertedCurrencies: [...unconverted],
		accounts: accountRows.map((row) => ({
			id: row.id,
			key: row.key,
			name: row.name,
			assetClass: classCode.get(row.assetClassId) ?? 'comptes_courants',
			envelope: row.envelope as Envelope,
			institution: institutionName.get(row.institutionId) ?? '',
			institutionId: row.institutionId,
			active: row.active,
			manual: row.manual,
			currency: row.currency,
			annualRate: row.annualRate,
		})),
		balances: withComputedPortfolioBalances(db, withComputedTransactionBalances(storedBalances, txRows)),
		// L'échéancier prévu (« projection ») compte une fois sa date passée : sans relevé plus récent, c'est la meilleure
		// estimation du capital restant dû. Les dates futures sont écartées par le calcul à date (`date <= at`).
		debts: db
			.select()
			.from(loanSnapshots)
			.all()
			.map((row) => ({loanId: row.loanId, date: row.date, outstandingCents: row.outstandingCents, projection: row.projection, documentId: row.documentId})),
		documents: loadDocumentRefs(db),
		loans: db
			.select({id: loans.id, name: loans.name, monthlyPaymentCents: loans.monthlyPaymentCents, annualRate: loans.annualRate})
			.from(loans)
			.all(),
		classes: classRows.map((row) => ({
			id: row.id,
			code: row.code as AssetClassCode,
			label: row.label,
			taxRate: row.taxRate,
			risk: row.risk,
			expectedNetReturn: row.expectedNetReturn,
			valueAverageWindow: row.valueAverageWindow as AverageWindow,
			gainAverageWindow: row.gainAverageWindow as AverageWindow,
			enabled: row.enabled,
		})),
		gains: withComputedGains(
			db,
			db.select().from(performanceSnapshots).all().map((row) => ({
				assetClass: classCode.get(row.assetClassId) ?? 'comptes_courants',
				accountId: row.accountId,
				month: row.month,
				gainCents: row.gainCents,
			})),
			new Map(accountRows.map((row) => [row.id, classCode.get(row.assetClassId) ?? 'comptes_courants']))
		),
		categories: db.select().from(categories).all().map((row) => ({id: row.id, name: row.name, group: row.group as CategoryGroup})),
		transactions: txRows,
		tradeAttributions: tradeAttributions(db).map((trade) => ({...trade, cashCents: toEur(trade.accountId, trade.date, trade.cashCents)})),
		dividendOwners: dividendOwners(db),
		summaries: db.select().from(monthlySummaries).all(),
		plans: db.select().from(budgetPlans).all(),
		templates: db.select({categoryId: budgetTemplates.categoryId, plannedCents: budgetTemplates.plannedCents}).from(budgetTemplates).all(),
		actuals: db.select().from(budgetActuals).all(),
		plannedExpenses: db
			.select({id: plannedExpenses.id, name: plannedExpenses.name, month: plannedExpenses.month, amountCents: plannedExpenses.amountCents, categoryId: plannedExpenses.categoryId, note: plannedExpenses.note})
			.from(plannedExpenses)
			.all(),
		goals: db.select().from(goals).all().map((row) => ({
			id: row.id,
			name: row.name,
			type: row.type as GoalType,
			description: row.description,
			targetCents: row.targetCents,
			targetDate: row.targetDate,
			allocatedCents: row.allocatedCents,
			accountIds: row.accountIds,
			assumedReturn: row.assumedReturn,
			savingsSource: (row.savingsSource === 'patrimoine' ? 'patrimoine' : 'projets') as GoalSavingsSource,
			categoryId: row.categoryId ?? null,
		})),
		profile: {
			...profileRow,
			riskTolerance: profileRow.riskTolerance as RiskTolerance,
			fiDefinition: profileRow.fiDefinition as FiDefinition,
		},
	};
};
