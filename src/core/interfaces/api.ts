/**
 * Contrats des routes `app/api/**` : produits par `src/server/services`, lus par les pages.
 * Montants en centimes, taux en décimal, dates ISO.
 */
import type {AllocationScore, ClassPerformance, PortfolioReturns} from '@core/metrics/class-performance';
import type {YearlyProjection} from '@core/metrics/compounding';
import type {FiStatus} from '@core/metrics/fire';
import type {ForecastPoint} from '@core/metrics/forecast';
import type {GoalInput, GoalPlan} from '@core/metrics/goals';
import type {Recommendation} from '@core/metrics/recommendations';
import type {EmergencyFundLevel, IdleCash} from '@core/metrics/savings';
import type {GroupSplit} from '@core/metrics/budget';
import type {
	AlertSeverity,
	AlertStatus,
	AssetClassCode,
	CategoryGroup,
	Envelope,
	FiDefinition,
	GoalStatus,
	HealthLevel,
	RiskTolerance,
	TransactionType,
} from './finance';

export interface NetWorthDto {
	readonly grossCents: number;
	readonly debtsCents: number;
	readonly netCents: number;
	readonly availableCents: number;
	readonly investedCents: number;
}

export interface FiStatusDto extends FiStatus {
	readonly monthlySalaryCents: number | null;
	readonly netAnnualReturn: number | null;
	readonly investedCents: number;
	readonly monthlySavingCents: number | null;
	readonly annualExpensesCents: number | null;
	readonly assumedAnnualReturn: number;
}

export interface OverviewDto {
	readonly asOf: string;
	readonly lastDataDate: string | null;
	readonly netWorth: NetWorthDto;
	readonly byAssetClass: ReadonlyArray<{code: AssetClassCode; label: string; valueCents: number; share: number}>;
	readonly byInstitution: ReadonlyArray<{name: string; valueCents: number}>;
	readonly evolution: ReadonlyArray<{month: string; grossCents: number; netCents: number}>;
	readonly savingsRate12m: number | null;
	readonly averageMonthlySavingCents: number | null;
	readonly averageMonthlyExpensesCents: number | null;
	readonly emergency: {months: number | null; level: EmergencyFundLevel | null; targetMonths: number};
	readonly idleCash: IdleCash;
	readonly fi: FiStatusDto;
	readonly health: {level: HealthLevel; openAlerts: number; lastSyncAt: string | null};
	readonly recommendations: ReadonlyArray<Recommendation>;
}

export interface ClassPerformanceDto extends ClassPerformance {
	readonly label: string;
	readonly allocation: AllocationScore;
	readonly allocationExcel: AllocationScore;
}

export interface PatrimonyDto {
	readonly classes: ReadonlyArray<ClassPerformanceDto>;
	readonly portfolio: PortfolioReturns;
	readonly forecastHistory: ReadonlyArray<ForecastPoint>;
	readonly nextMonthForecastCents: number | null;
	readonly projection: {
		readonly monthlySavingCents: number;
		readonly observedReturn: number | null;
		readonly expectedReturn: number | null;
		readonly observed: ReadonlyArray<YearlyProjection>;
		readonly expected: ReadonlyArray<YearlyProjection>;
	};
}

export type BudgetPlanMode = 'default' | 'custom' | 'none';

export interface BudgetLineDto {
	readonly categoryId: number;
	readonly categoryName: string;
	readonly group: CategoryGroup;
	readonly plannedCents: number;
	/** `true` si ce montant est personnalisé pour ce mois, `false` s'il provient du budget type par défaut */
	readonly isCustom: boolean;
	readonly actualCents: number;
	readonly gapCents: number;
	readonly consumption: number | null;
}

export type BudgetSource = 'transactions' | 'budget_annuel' | 'aucune';

export interface BudgetDto {
	readonly month: string;
	readonly source: BudgetSource;
	/** Indique si le budget prévu de ce mois vient du budget type par défaut ou est personnalisé */
	readonly planMode: BudgetPlanMode;
	readonly isForecast: boolean;
	readonly incomeCents: number;
	readonly expensesCents: number;
	readonly savingsCents: number;
	readonly savingsRate: number | null;
	readonly lines: ReadonlyArray<BudgetLineDto>;
	readonly split: GroupSplit;
	readonly rollingExpenses3mCents: number | null;
	readonly rollingExpenses12mCents: number | null;
}

export interface BudgetForecastMonthDto {
	readonly month: string;
	readonly planMode: BudgetPlanMode;
	readonly plannedIncomeCents: number;
	readonly plannedExpensesCents: number;
	readonly plannedSavingsCents: number;
	/** Disponible du mois : revenus − dépenses − épargne prévus */
	readonly plannedBalanceCents: number;
	/** Patrimoine projeté en fin de mois si le prévu est respecté */
	readonly projectedWealthCents: number;
}

export interface BudgetTemplateLineDto {
	readonly id: number | null;
	readonly categoryId: number;
	readonly categoryName: string;
	readonly group: CategoryGroup;
	readonly plannedCents: number;
}

export interface BudgetHistoryPointDto {
	readonly month: string;
	readonly salaryCents: number;
	readonly capacityCents: number;
	readonly rate: number | null;
}

export interface AccountYieldDto {
	readonly id: number;
	readonly name: string;
	readonly institution: string;
	readonly assetClass: AssetClassCode;
	readonly envelope: Envelope;
	readonly manual: boolean;
	readonly currency: string;
	/** Connecteurs API actuellement rattachés à ce compte (`enable_banking`, `maybe`…) */
	readonly connectedProviders: ReadonlyArray<string>;
	readonly balanceCents: number | null;
	readonly balanceDate: string | null;
	readonly balanceSource: string | null;
	readonly averageBalanceCents: number | null;
	readonly incomeCents: number;
	readonly simpleYield: number | null;
	readonly xirr: number | null;
	/** Rendement brut observé de la classe (faute de flux détaillés par compte) */
	readonly classGrossReturn: number | null;
	readonly gapToReferenceCents: number | null;
}

export interface AccountsYieldDto {
	readonly periodMonths: number;
	readonly referenceRate: number;
	readonly accounts: ReadonlyArray<AccountYieldDto>;
	readonly idleCash: IdleCash;
}

export interface GoalPlanDto extends Omit<GoalInput, 'status'>, GoalPlan {
	/** Statut saisi (actif, atteint, abandonné) ; `status` est l'état d'avancement calculé */
	readonly goalStatus: GoalStatus;
	readonly description: string | null;
}

export interface GoalsDto {
	readonly availableMonthlySavingsCents: number;
	readonly goals: ReadonlyArray<GoalPlanDto>;
}

export interface AlertDto {
	readonly id: number;
	readonly check: string;
	readonly severity: AlertSeverity;
	readonly message: string;
	readonly accountId: number | null;
	readonly month: string | null;
	readonly status: AlertStatus;
	readonly createdAt: string;
}

export interface CoverageRowDto {
	readonly accountId: number;
	readonly accountName: string;
	readonly periods: ReadonlyArray<{source: string; from: string; to: string; points: number}>;
	readonly missingMonths: ReadonlyArray<string>;
}

export interface DataHealthDto {
	readonly level: HealthLevel;
	readonly alerts: ReadonlyArray<AlertDto>;
	readonly coverage: ReadonlyArray<CoverageRowDto>;
	readonly lastSync: {connector: string; status: string; finishedAt: string | null; error: string | null} | null;
}

/** Évènement du flux SSE de l'assistant. */
export type ChatStreamEvent =
	| {type: 'token'; content: string}
	| {type: 'tool'; name: string; arguments: Record<string, unknown>}
	| {type: 'tool_result'; name: string; ok: boolean}
	| {type: 'done'}
	| {type: 'error'; message: string};

/** Profil (`/api/profile`) : situation, hypothèses et paramètres de calcul. */
export interface ProfileDto {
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

/** Bilan d'un import de fichier (aperçu ou écriture). */
export interface ImportResultDto {
	readonly kind: 'banque' | 'budget';
	readonly dryRun: boolean;
	readonly created: number;
	readonly updated: number;
	readonly skipped: number;
	readonly conflicts: ReadonlyArray<{accountId: number; date: string; keptCents: number; keptSource: string; ignoredCents: number}>;
	readonly warnings: ReadonlyArray<string>;
}

export type ValuationResultDto =
	| {status: 'enregistre'; valueCents: number}
	| {status: 'a_confirmer'; previousCents: number; previousDate: string; change: number};

export interface ChatHistoryMessageDto {
	readonly id: number;
	readonly role: 'user' | 'assistant';
	readonly content: string;
	readonly createdAt: string;
}

export interface AdvisorStatusDto {
	readonly provider: string;
	readonly model: string;
	readonly available: boolean;
}

/** Transaction enrichie pour la page Transactions (provenance + indicateur de synchro). */
export interface TransactionItemDto {
	readonly id: number;
	readonly accountId: number;
	readonly accountName: string;
	readonly date: string;
	readonly amountCents: number;
	readonly label: string;
	readonly categoryId: number | null;
	readonly categoryName: string | null;
	readonly categoryGroup: CategoryGroup | null;
	readonly type: TransactionType;
	readonly source: string;
	/** `true` si la transaction provient d'une synchronisation automatique (Enable Banking, Maybe…) */
	readonly synced: boolean;
	/** Nom du connecteur (`enable_banking`, `maybe`) si synchronisée, sinon `null` */
	readonly provider: string | null;
	readonly importedAt: string;
	readonly quarantined: boolean;
}

export interface TransactionsViewDto {
	readonly items: ReadonlyArray<TransactionItemDto>;
	readonly total: number;
	readonly syncedCount: number;
	readonly manualCount: number;
}

/** Bilan d'un import complet CSV (aperçu ou écriture). */
export interface CsvImportResultDto {
	readonly dryRun: boolean;
	readonly replace: boolean;
	readonly imported: number;
	readonly skipped: number;
	readonly bySection: Readonly<Record<string, number>>;
	readonly warnings: ReadonlyArray<string>;
}
