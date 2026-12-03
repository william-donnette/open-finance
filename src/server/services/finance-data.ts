import 'server-only';
import type {
	AssetClassCode,
	AverageWindow,
	CategoryGroup,
	Envelope,
	FiDefinition,
	GoalStatus,
	GoalType,
	RiskTolerance,
	TransactionType,
} from '@core/interfaces/finance';
import type {AssetClassParams} from '@core/metrics/class-performance';
import type {GoalInput} from '@core/metrics/goals';
import type {BalancePoint, DebtPoint, NetWorthAccount} from '@core/metrics/net-worth';
import type {Db} from '@server/db/client';
import {
	accountLinks,
	accounts,
	assetClasses,
	balanceSnapshots,
	budgetActuals,
	budgetPlans,
	budgetTemplates,
	categories,
	goals,
	institutions,
	loanSnapshots,
	monthlySummaries,
	performanceSnapshots,
	profile,
	transactions,
} from '@server/db/schema';
import {ensureReferenceData} from '@server/importers/writer';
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
			connectedProviders: Array<string>;
		}
	>;
	readonly balances: Array<BalancePoint & {source: string}>;
	readonly debts: Array<DebtPoint>;
	readonly classes: Array<AssetClassParams & {id: number; label: string}>;
	readonly gains: Array<{assetClass: AssetClassCode; month: string; gainCents: number}>;
	readonly categories: Array<{id: number; name: string; group: CategoryGroup}>;
	readonly transactions: Array<{id: number; accountId: number; date: string; amountCents: number; label: string; categoryId: number | null; type: TransactionType}>;
	readonly summaries: Array<typeof monthlySummaries.$inferSelect>;
	readonly plans: Array<{month: string; categoryId: number; plannedCents: number}>;
	readonly templates: Array<{categoryId: number; plannedCents: number}>;
	readonly actuals: Array<{month: string; categoryId: number; actualCents: number}>;
	readonly goals: Array<GoalInput & {description: string | null; accountIds: Array<number>}>;
	readonly profile: FinanceProfile;
}

export interface FinanceProfile {
	readonly birthYear: number | null;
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
}

export const loadFinanceData = (db: Db): FinanceData => {
	ensureReferenceData(db);
	const classRows = db.select().from(assetClasses).all();
	const classCode = new Map(classRows.map((row) => [row.id, row.code as AssetClassCode]));
	const institutionName = new Map(db.select().from(institutions).all().map((row) => [row.id, row.name]));
	const profileRow = db.select().from(profile).where(eq(profile.id, 1)).get();
	if (!profileRow) {
		throw new Error('Profil absent après initialisation');
	}
	const linksByAccount = new Map<number, Set<string>>();
	for (const link of db.select().from(accountLinks).all()) {
		if (link.accountId && link.syncEnabled && link.provider !== 'maybe') {
			const set = linksByAccount.get(link.accountId) ?? new Set<string>();
			set.add(link.provider);
			linksByAccount.set(link.accountId, set);
		}
	}

	return {
		accounts: db.select().from(accounts).all().map((row) => ({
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
			connectedProviders: [...(linksByAccount.get(row.id) ?? [])],
		})),
		balances: db.select().from(balanceSnapshots).all().map((row) => ({accountId: row.accountId, date: row.date, valueCents: row.valueCents, source: row.source})),
		debts: db
			.select()
			.from(loanSnapshots)
			.all()
			.filter((row) => !row.projection)
			.map((row) => ({loanId: row.loanId, date: row.date, outstandingCents: row.outstandingCents})),
		classes: classRows.map((row) => ({
			id: row.id,
			code: row.code as AssetClassCode,
			label: row.label,
			taxRate: row.taxRate,
			risk: row.risk,
			expectedNetReturn: row.expectedNetReturn,
			valueAverageWindow: row.valueAverageWindow as AverageWindow,
			gainAverageWindow: row.gainAverageWindow as AverageWindow,
		})),
		gains: db.select().from(performanceSnapshots).all().map((row) => ({
			assetClass: classCode.get(row.assetClassId) ?? 'comptes_courants',
			month: row.month,
			gainCents: row.gainCents,
		})),
		categories: db.select().from(categories).all().map((row) => ({id: row.id, name: row.name, group: row.group as CategoryGroup})),
		transactions: db
			.select()
			.from(transactions)
			.where(eq(transactions.quarantined, false))
			.all()
			.map((row) => ({id: row.id, accountId: row.accountId, date: row.date, amountCents: row.amountCents, label: row.label, categoryId: row.categoryId, type: row.type as TransactionType})),
		summaries: db.select().from(monthlySummaries).all(),
		plans: db.select().from(budgetPlans).all(),
		templates: db.select({categoryId: budgetTemplates.categoryId, plannedCents: budgetTemplates.plannedCents}).from(budgetTemplates).all(),
		actuals: db.select().from(budgetActuals).all(),
		goals: db.select().from(goals).all().map((row) => ({
			id: row.id,
			name: row.name,
			type: row.type as GoalType,
			description: row.description,
			targetCents: row.targetCents,
			targetDate: row.targetDate,
			allocatedCents: row.allocatedCents,
			accountIds: row.accountIds,
			priority: row.priority,
			assumedReturn: row.assumedReturn,
			status: row.status as GoalStatus,
		})),
		profile: {
			...profileRow,
			riskTolerance: profileRow.riskTolerance as RiskTolerance,
			fiDefinition: profileRow.fiDefinition as FiDefinition,
		},
	};
};
