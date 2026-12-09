/**
 * Contrats des routes `app/api/**` : produits par `src/server/services`, lus par les pages.
 * Montants en centimes, taux en décimal, dates ISO.
 */
import type {DocumentAdvice} from '@core/documents/advice';
import type {DocumentExtraction} from '@core/documents/extraction';
import type {BestAccount} from '@core/metrics/account-interest';
import type {MonthReceivedGains, ReceivedGain, SourceReceivedGains, YearReceivedGains} from '@core/metrics/gains';
import type {StatementControl} from '@core/metrics/statement-control';
import type {LoanScheduleRow, PrepaymentAdvice} from '@core/metrics/debts';
import type {AssetSummary} from '@core/metrics/depreciation';
import type {AllocationScore, ClassPerformance, PortfolioReturns, RebalancingAdvice, WealthAdvice} from '@core/metrics/class-performance';
import type {YearlyProjection} from '@core/metrics/compounding';
import type {FiStatus} from '@core/metrics/fire';
import type {ForecastPoint} from '@core/metrics/forecast';
import type {GoalInput, GoalPlan} from '@core/metrics/goals';
import type {PositionCostSource, PositionValueSource} from '@core/metrics/portfolio-history';
import type {Recommendation} from '@core/metrics/recommendations';
import type {EmergencyFundLevel, IdleCash} from '@core/metrics/savings';
import type {GroupSplit} from '@core/metrics/budget';
import type {
	AlertSeverity,
	AlertStatus,
	AssetClassCode,
	AverageWindow,
	BudgetRole,
	CategoryGroup,
	DocumentControlStatus,
	DocumentStatus,
	DocumentType,
	DisplayCurrency,
	Envelope,
	FiDefinition,
	GoalSavingsSource,
	HealthLevel,
	InstrumentKind,
	ProposalKind,
	ProposalStatus,
	RiskTolerance,
	TransactionBreakdownKey,
	TransactionType,
} from './finance';

export interface NetWorthDto {
	readonly grossCents: number;
	readonly debtsCents: number;
	readonly netCents: number;
	readonly availableCents: number;
	readonly investedCents: number;
	/** Placé (titres, crypto, non coté, crowdfunding…) : brut − disponible − biens non investis */
	readonly placedCents: number;
	/** Biens estimés à la main inclus dans le brut (estimation du prix de vente, rien de certain avant la vente) */
	readonly estimatedCents: number;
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
	/** Patrimoine au jour le jour sur 12 mois : dernier solde connu + opérations depuis, positions valorisées chaque jour */
	readonly dailyEvolution: ReadonlyArray<{date: string; grossCents: number; netCents: number}>;
	readonly savingsRate12m: number | null;
	readonly averageMonthlySavingCents: number | null;
	/** Capacité d'épargne mensuelle moyenne en réintégrant les dépenses liées aux objectifs */
	readonly averageMonthlySavingWithoutGoalsCents: number | null;
	readonly averageMonthlyExpensesCents: number | null;
	readonly emergency: {months: number | null; level: EmergencyFundLevel | null; targetMonths: number};
	readonly idleCash: IdleCash;
	readonly fi: FiStatusDto;
	readonly health: {
		readonly level: HealthLevel;
		readonly openAlerts: number;
		readonly documentsToReview: number;
		readonly documentsInError: number;
		readonly missingPeriods: number;
	};
	readonly recommendations: ReadonlyArray<Recommendation>;
}

export interface ClassPerformanceDto extends ClassPerformance {
	readonly label: string;
	readonly enabled: boolean;
	/** Compte de la classe au meilleur rendement mesuré sur 12 mois, `null` faute d'intérêts mesurés */
	readonly bestAccount: BestAccount | null;
	readonly allocation: AllocationScore;
}

export interface PatrimonyDto {
	readonly classes: ReadonlyArray<ClassPerformanceDto>;
	readonly portfolio: PortfolioReturns;
	readonly forecastHistory: ReadonlyArray<ForecastPoint>;
	readonly nextMonthForecastCents: number | null;
	readonly rebalancingAdvices?: ReadonlyArray<RebalancingAdvice>;
	readonly wealthAdvices?: ReadonlyArray<WealthAdvice>;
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
	/** Dont dépenses ponctuelles prévues ce mois-là (voyage, cadeaux…) */
	readonly plannedOneOffCents: number;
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
	/** Revenus du mois (salaire et autres revenus, hors virements internes) */
	readonly incomeCents: number;
	readonly expensesCents: number;
	/** Capacité d'épargne : revenus − dépenses */
	readonly capacityCents: number;
	/** Capacité ÷ revenus */
	readonly rate: number | null;
}

/** Document d'origine d'une donnée (opération, solde, encours), pour en tracer la provenance. */
export interface DocumentRefDto {
	readonly id: number;
	readonly fileName: string;
	readonly type: DocumentType;
	readonly institution: string | null;
	readonly periodStart: string | null;
	readonly periodEnd: string | null;
}

export interface AccountYieldDto {
	readonly id: number;
	readonly name: string;
	readonly institution: string;
	readonly assetClass: AssetClassCode;
	readonly envelope: Envelope;
	readonly manual: boolean;
	readonly currency: string;
	readonly balanceCents: number | null;
	readonly balanceDate: string | null;
	readonly balanceSource: string | null;
	/** Document dont provient le dernier solde, s'il y en a un */
	readonly balanceDocument: DocumentRefDto | null;
	readonly averageBalanceCents: number | null;
	/** Intérêts saisis par compte, complétés par les flux de rendement (intérêts, dividendes, saveback) des mois non saisis */
	readonly incomeCents: number;
	/** `true` si le compte a des intérêts saisis ou des flux de rendement sur la période (rendement mesuré) */
	readonly hasIncomeData: boolean;
	/** Livrets : année civile sur laquelle revenus et rendement sont mesurés (intérêts crédités au 31 décembre) ; sinon `null` */
	readonly yieldYear: number | null;
	/** Meilleur rendement mesuré de sa classe sur 12 mois, net d'impôt : compte à privilégier pour renforcer la classe */
	readonly bestOfClass: boolean;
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

/** Point d'historique de solde d'un compte (relevé, valorisation de marché, décote ou saisie). */
export interface AccountBalancePointDto {
	readonly date: string;
	readonly valueCents: number;
	readonly source: string;
	readonly document: DocumentRefDto | null;
}

/** Document rattaché à un compte ou à un prêt (avec statut et date de dépôt). */
export interface LinkedDocumentDto extends DocumentRefDto {
	readonly status: DocumentStatus;
	readonly uploadedAt: string;
}

/** Page de détail d'un compte (`/accounts/[id]`). */
export interface AccountDetailDto {
	readonly account: AccountYieldDto;
	readonly periodMonths: number;
	readonly annualRate: number | null;
	readonly iban: string | null;
	readonly accountNumber: string | null;
	readonly active: boolean;
	/** Synthèse achat / cession / plus ou moins-value lorsque le compte est un bien patrimonial */
	readonly assetSummary: AssetSummary | null;
	/** Série chronologique du solde pour le graphique (relevés, marché, décote et valorisations intermédiaires) */
	readonly balanceHistory: ReadonlyArray<AccountBalancePointDto>;
	/** Soldes enregistrés (relevés, saisies, marché, hors calculs intermédiaires), du plus récent au plus ancien */
	readonly statementBalances: ReadonlyArray<AccountBalancePointDto>;
	/** Positions détenues sur le compte (vide pour un compte sans titres) */
	readonly positions: ReadonlyArray<PositionDto>;
	/** Gains réellement reçus rattachés à ce compte (intérêts, dividendes des titres détenus, bonus), du plus récent au plus ancien */
	readonly gains: ReadonlyArray<ReceivedGainDto>;
	readonly gainsTotalCents: number;
	/** Dernières opérations du compte (jusqu'à 100) */
	readonly transactions: ReadonlyArray<TransactionItemDto>;
	readonly transactionCount: number;
	readonly documents: ReadonlyArray<LinkedDocumentDto>;
}

/** Compte membre d'une classe d'actifs (page détail d'une classe). */
export interface AssetClassAccountDto {
	readonly id: number;
	readonly name: string;
	readonly institution: string;
	readonly envelope: Envelope;
	readonly currency: string;
	readonly manual: boolean;
	readonly balanceCents: number | null;
	readonly balanceDate: string | null;
	/** Poids du compte dans la valeur totale de la classe */
	readonly shareInClass: number;
	readonly incomeCents: number;
	readonly simpleYield: number | null;
	readonly xirr: number | null;
	readonly bestOfClass: boolean;
}

/** Point mensuel d'évolution d'une classe d'actifs. */
export interface AssetClassMonthDto {
	readonly month: string;
	readonly valueCents: number;
	readonly gainCents: number | null;
}

/** Page de détail d'une classe d'actifs (`/patrimony/[code]`). */
export interface AssetClassDetailDto {
	readonly assetClass: ClassPerformanceDto;
	readonly taxRate: number;
	readonly valueAverageWindow: AverageWindow;
	readonly gainAverageWindow: AverageWindow;
	/** `true` pour les biens non investis (résidence, véhicules, objets), exclus de l'allocation cible */
	readonly nonInvested: boolean;
	readonly accounts: ReadonlyArray<AssetClassAccountDto>;
	readonly evolution: ReadonlyArray<AssetClassMonthDto>;
}

/** Ligne d'échéancier d'un prêt enrichie de son document source éventuel. */
export interface LoanScheduleRowDto extends LoanScheduleRow {
	readonly document: DocumentRefDto | null;
}

/** Page de détail d'un prêt (`/debts/[id]`). */
export interface LoanDetailDto {
	readonly loan: LoanDto;
	readonly safeRate: number;
	readonly emergencyMonths: number | null;
	readonly emergencyTargetMonths: number;
	readonly initialCents: number | null;
	readonly repaidCents: number;
	readonly paidCount: number;
	readonly remainingCount: number;
	readonly schedule: ReadonlyArray<LoanScheduleRowDto>;
	readonly documents: ReadonlyArray<LinkedDocumentDto>;
}

/** Compte financier sélectionnable pour suivre automatiquement l'avancement d'un objectif. */
export interface GoalAccountOptionDto {
	readonly id: number;
	readonly name: string;
	readonly institution: string;
	readonly balanceCents: number | null;
}

export interface GoalPlanDto extends GoalInput, GoalPlan {
	readonly savingsSource: GoalSavingsSource;
	readonly description: string | null;
	/** Montant manuel saisi sur l'objectif (hors soldes des comptes rattachés) */
	readonly manualAllocatedCents: number;
	/** Somme des derniers soldes positifs des comptes rattachés */
	readonly linkedAccountsCents: number;
	/** Identifiants des comptes rattachés à l'objectif */
	readonly accountIds: ReadonlyArray<number>;
	/** Noms des comptes rattachés, prêts à afficher */
	readonly linkedAccountNames: ReadonlyArray<string>;
	/** Net dépensé via les opérations rattachées à cet objectif */
	readonly spentCents: number;
	/** Nombre d'opérations rattachées à cet objectif */
	readonly linkedTransactionCount: number;
	/** Catégorie imposée aux dépenses rattachées à ce projet, le cas échéant */
	readonly categoryId: number | null;
	readonly categoryName: string | null;
}

export interface GoalsDto {
	/** Capacité d'épargne mensuelle pour les objectifs « projets » (hors dépenses d'objectifs) */
	readonly availableMonthlySavingsCents: number;
	/** Épargne mensuelle nette du patrimoine (variation moyenne du patrimoine investi) */
	readonly availableWealthMonthlySavingsCents: number;
	readonly goals: ReadonlyArray<GoalPlanDto>;
	/** Comptes financiers actifs rattachables à un objectif, avec leur dernier solde connu */
	readonly accounts: ReadonlyArray<GoalAccountOptionDto>;
}

export interface AlertDto {
	readonly id: number;
	readonly key: string;
	readonly check: string;
	readonly severity: AlertSeverity;
	readonly message: string;
	readonly accountId: number | null;
	readonly month: string | null;
	readonly status: AlertStatus;
	readonly createdAt: string;
}

export interface DocumentHealthSummaryDto {
	readonly total: number;
	readonly integrated: number;
	readonly verified: number;
	readonly readyToIntegrate: number;
	readonly toReview: number;
	readonly errors: number;
}

export interface DocumentIssueDto {
	readonly id: number;
	readonly fileName: string;
	readonly type: DocumentType;
	readonly institution: string | null;
	readonly periodStart: string | null;
	readonly periodEnd: string | null;
	readonly status: DocumentStatus;
	readonly controlStatus: DocumentControlStatus | null;
	readonly error: string | null;
	readonly uploadedAt: string;
}

export interface CoverageRowDto {
	readonly accountId: number;
	readonly accountName: string;
	readonly institution: string;
	readonly assetClass: AssetClassCode;
	readonly manual: boolean;
	readonly estimated: boolean;
	readonly documentCount: number;
	readonly unverifiedCount: number;
	readonly latestPeriodEnd: string | null;
	readonly periods: ReadonlyArray<{from: string; to: string; documents: number}>;
	readonly missingMonths: ReadonlyArray<string>;
}

export interface DataHealthDto {
	readonly level: HealthLevel;
	readonly summary: DocumentHealthSummaryDto;
	readonly pendingDocuments: ReadonlyArray<DocumentIssueDto>;
	readonly coverage: ReadonlyArray<CoverageRowDto>;
	/** Documents à déposer pour compléter ou fiabiliser les données, du plus utile au moins utile */
	readonly advice: ReadonlyArray<DocumentAdvice>;
	readonly alerts: ReadonlyArray<AlertDto>;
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
	/** Prénom et nom du titulaire */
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
	/** Dernière évaluation du profil de risque acceptée depuis l'assistant dédié */
	readonly riskAssessedAt: string | null;
}

export type ValuationResultDto =
	| {status: 'enregistre'; valueCents: number}
	| {status: 'a_confirmer'; previousCents: number; previousDate: string; change: number};

/** Proposition d'un client MCP (montants en centimes, comme les objectifs). */
export interface ProposalDto {
	readonly id: number;
	readonly conversationId: number | null;
	readonly kind: ProposalKind;
	readonly goalId: number | null;
	readonly payload: Readonly<Record<string, unknown>>;
	readonly rationale: string | null;
	readonly status: ProposalStatus;
	/** `mcp:<nom de la clé>` */
	readonly origin: string;
	readonly createdAt: string;
	readonly decidedAt: string | null;
}

/** Transaction enrichie pour la page Transactions (provenance documentaire ou saisie manuelle). */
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
	readonly goalId: number | null;
	readonly goalName: string | null;
	/** Vrai lorsque la transaction est rattachée à un projet qui impose sa catégorie */
	readonly goalCategoryLocked?: boolean;
	readonly assetAccountId: number | null;
	readonly assetAccountName: string | null;
	/** `utilisateur` : catégorie ou type corrigé à la main, jamais recalculé ; `auto` : posé par les règles */
	readonly categoryOrigin: 'auto' | 'utilisateur';
	readonly type: TransactionType;
	/** Façon dont l'opération est comptée dans le budget */
	readonly budgetRole: BudgetRole;
	/** Prélèvement récurrent encore actif (abonnement, assurance, forfait) */
	readonly recurring: boolean;
	readonly source: string;
	readonly importedAt: string;
	readonly quarantined: boolean;
	/** Plus-value (positive) ou moins-value (négative) réalisée sur une vente de titre, `null` sinon */
	readonly realizedGainCents: number | null;
	/** Document dont provient l'opération (relevé, export…), s'il y en a un */
	readonly document: DocumentRefDto | null;
}

/** Future transaction prévue dans le mois en cours, déduite d'un prélèvement récurrent actif. */
export interface UpcomingRecurringTransactionDto {
	readonly key: string;
	readonly accountId: number | null;
	readonly accountName: string;
	readonly date: string;
	readonly amountCents: number;
	readonly label: string;
	readonly categoryId: number | null;
	readonly categoryName: string | null;
	readonly type: TransactionType;
	readonly budgetRole: BudgetRole;
	readonly cadence: 'mensuel' | 'annuel';
}

/** Motif d'un signalement automatique ou manuel sur une opération. */
export type SuspiciousReason =
	| 'doublon'
	| 'montant_inhabituel'
	| 'frais_eleves'
	| 'virement_non_apparie'
	| 'date_future'
	| 'signalement_manuel';

/** Transaction suspecte à vérifier (détectée automatiquement ou signalée manuellement). */
export interface SuspiciousTransactionItemDto {
	readonly id: number;
	readonly accountId: number;
	readonly accountName: string;
	readonly date: string;
	readonly amountCents: number;
	readonly label: string;
	readonly categoryId: number | null;
	readonly categoryName: string | null;
	readonly type: TransactionType;
	readonly quarantined: boolean;
	readonly reason: SuspiciousReason;
	readonly severity: AlertSeverity;
	readonly detail: string;
	readonly note: string | null;
	readonly reviewStatus: 'a_verifier' | 'verifiee';
	readonly manualFlag: boolean;
}

/** Réponse de `/api/metrics/suspicious-transactions`. */
export interface SuspiciousTransactionsDto {
	readonly items: ReadonlyArray<SuspiciousTransactionItemDto>;
	readonly pendingCount: number;
	readonly verifiedCount: number;
	readonly duplicateCount: number;
	readonly pendingAmountCents: number;
	/** Opérations récentes non encore signalées, pour signalement manuel rapide */
	readonly flaggableTransactions: ReadonlyArray<{
		readonly id: number;
		readonly accountName: string;
		readonly date: string;
		readonly amountCents: number;
		readonly label: string;
	}>;
}

export interface TransactionsViewDto {
	readonly items: ReadonlyArray<TransactionItemDto>;
	/** Futures échéances récurrentes encore à venir dans le mois en cours (hors totaux réalisés) */
	readonly upcomingRecurring: ReadonlyArray<UpcomingRecurringTransactionDto>;
	readonly total: number;
	readonly documentCount: number;
	readonly manualCount: number;
	/** Entrées budgétaires (revenus + gains) sur l'ensemble de la sélection filtrée */
	readonly inflowsCents: number;
	/** Dépenses budgétaires sur l'ensemble de la sélection filtrée (montant positif) */
	readonly outflowsCents: number;
	/** Dépenses par catégorie sur l'ensemble de la sélection filtrée (`name: null` pour sans catégorie) */
	readonly expensesByCategory: ReadonlyArray<{readonly name: string | null; readonly amountCents: number}>;
	/** Répartition globale sans double comptage (dépenses courantes, récurrentes, projets, épargne, revenus, gains, virements) */
	readonly breakdown: ReadonlyArray<{readonly key: TransactionBreakdownKey; readonly count: number; readonly amountCents: number}>;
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

/** Rapport mensuel : calculé à la lecture à partir des données à jour. */
export interface MonthlyReportDto {
	readonly month: string;
	/** Page HTML autonome */
	readonly html: string;
}

/** Objectif atteint au cours du mois du rapport. */
export interface MonthlyReportReachedGoalDto {
	readonly id: number;
	readonly name: string;
	readonly targetCents: number | null;
	readonly spentCents: number;
}

/** Mois disponible sur la page Rapports. */
export interface MonthlyReportItemDto {
	readonly month: string;
	/** Mois en cours : rapport provisoire */
	readonly current: boolean;
	/** Revenus du budget du mois (salaires, autres revenus et gains reçus, hors virements) */
	readonly incomeCents: number;
	/** Total des entrées enregistrées sur les comptes ce mois-ci */
	readonly inflowsCents: number;
	/** Total des sorties enregistrées sur les comptes ce mois-ci (montant positif) */
	readonly outflowsCents: number;
	/** Solde des flux du mois (`inflowsCents − outflowsCents`) */
	readonly netFlowCents: number;
	/** Somme entrée en épargne / placements dans le mois */
	readonly savingsInCents: number;
	/** Somme sortie d'épargne / placements dans le mois */
	readonly savingsOutCents: number;
	/** Épargne nette du mois (`savingsInCents − savingsOutCents`) : positif = mis de côté, négatif = puisé */
	readonly savingsNetCents: number;
	/** Variation du total des soldes sur le mois ; null pour le premier mois */
	readonly balanceChangeCents: number | null;
	/** Objectifs marqués « atteint » dont l'échéance correspond à ce mois */
	readonly reachedGoals: ReadonlyArray<MonthlyReportReachedGoalDto>;
}

/** Provenance d'un gain : compte et établissement. */
interface GainOriginDto {
	readonly accountName: string;
	readonly institution: string;
}

export interface ReceivedGainDto extends ReceivedGain, GainOriginDto {}

export interface MonthGainsDto extends Omit<MonthReceivedGains, 'items'> {
	readonly items: ReadonlyArray<ReceivedGainDto>;
}

export interface GainSourceDto extends SourceReceivedGains, GainOriginDto {}

/** Gains réellement reçus d'une année (page Gains) : par mois, par nature et par provenance. */
export interface GainsDto extends Omit<YearReceivedGains, 'months' | 'sources'> {
	/** Années disponibles, de la plus récente à la plus ancienne */
	readonly years: ReadonlyArray<number>;
	readonly months: ReadonlyArray<MonthGainsDto>;
	readonly sources: ReadonlyArray<GainSourceDto>;
}

/** Intérêts gagnés par un compte sur un mois (page Intérêts). */
export interface InterestAccountDto {
	readonly id: number;
	readonly name: string;
	readonly institution: string;
	readonly assetClass: AssetClassCode;
	/** `null` si rien n'est saisi pour ce mois */
	readonly gainCents: number | null;
	readonly source: string | null;
	/**
	 * Gain du mois calculé : variation de valeur des positions moins les achats plus les ventes (`positions`), ou
	 * intérêts, dividendes et bonus reçus sur le compte (`operations`) ; `null` si les données ne le permettent pas
	 */
	readonly computedGainCents: number | null;
	readonly computedFrom: 'positions' | 'operations' | null;
}

/** Total de la classe pour le mois : valeur Excel (si présente) face à la somme saisie par compte. */
export interface InterestClassDto {
	readonly assetClass: AssetClassCode;
	readonly recordedCents: number | null;
	readonly enteredCents: number;
}

export interface InterestMonthDto {
	readonly month: string;
	readonly accounts: ReadonlyArray<InterestAccountDto>;
	readonly classes: ReadonlyArray<InterestClassDto>;
}

/** Un crédit sur la page Crédits. */
export interface LoanDto {
	readonly id: number;
	readonly name: string;
	/** Capital restant dû aujourd'hui */
	readonly outstandingCents: number;
	readonly asOf: string | null;
	/** `true` si l'encours vient de l'échéancier prévu (date passée) plutôt que d'un relevé */
	readonly scheduled: boolean;
	/** Document dont provient l'encours (relevé, tableau d'amortissement), s'il y en a un */
	readonly asOfDocument: DocumentRefDto | null;
	readonly monthlyPaymentCents: number | null;
	readonly annualRate: number | null;
	/** `saisi` sur la page, `estime` depuis l'échéancier et la mensualité, `null` si inconnu */
	readonly rateSource: 'saisi' | 'estime' | null;
	readonly endMonth: string | null;
	readonly remainingMonths: number | null;
	readonly remainingInterestCents: number | null;
	readonly advice: PrepaymentAdvice;
}

export interface DebtsDto {
	readonly totalCents: number;
	readonly monthlyPaymentsCents: number;
	/** Meilleur taux de placement sans risque (livret), référence du conseil de remboursement */
	readonly safeRate: number;
	readonly emergencyMonths: number | null;
	readonly emergencyTargetMonths: number;
	/** Premier mois sans dette prévue, `null` si inconnu */
	readonly debtFreeMonth: string | null;
	readonly loans: ReadonlyArray<LoanDto>;
	/** Dette totale prévue au 1er de chaque mois jusqu'à extinction */
	readonly timeline: ReadonlyArray<{month: string; outstandingCents: number}>;
}

/** Document de « Mes documents », tel que renvoyé par `/api/documents`. */
export interface DocumentDto {
	readonly id: number;
	readonly fileName: string;
	readonly mimeType: string;
	readonly sizeBytes: number;
	readonly type: DocumentType;
	readonly status: DocumentStatus;
	readonly controlStatus: DocumentControlStatus | null;
	readonly institution: string | null;
	readonly accountId: number | null;
	readonly periodStart: string | null;
	readonly periodEnd: string | null;
	readonly extraction: {
		readonly extraction: DocumentExtraction;
		readonly control: StatementControl | null;
		readonly rejected: number;
	} | null;
	readonly reader: string | null;
	readonly error: string | null;
	readonly note: string | null;
	readonly uploadedAt: string;
	readonly integratedAt: string | null;
}

export interface DocumentIntegrationDto {
	readonly documentId: number;
	readonly accountId: number;
	readonly created: number;
	readonly duplicates: number;
	readonly balances: number;
	readonly uncategorized: number;
}

export interface ApiKeyDto {
	readonly id: number;
	readonly name: string;
	readonly prefix: string;
	readonly scope: 'lecture' | 'ecriture';
	readonly createdAt: string;
	readonly lastUsedAt: string | null;
	readonly revokedAt: string | null;
}

export interface AuditEntryDto {
	readonly id: number;
	readonly actor: string;
	readonly action: string;
	readonly detail: Record<string, unknown> | null;
	readonly ok: boolean;
	readonly createdAt: string;
}

/** Réglages des cours en ligne et de la devise d'affichage. */
export interface MarketSettingsDto {
	readonly displayCurrency: DisplayCurrency;
	/** Unités de la devise d'affichage pour 1 € ; `null` si aucun taux n'est connu (affichage en euros) */
	readonly displayRate: number | null;
	readonly marketDataEnabled: boolean;
	readonly marketDataAt: string | null;
}

/** Position d'un compte : dernière ligne documentée et valorisation au cours du jour. */
export interface PositionDto {
	readonly accountId: number;
	readonly accountName: string;
	readonly institution: string;
	readonly instrumentId: number;
	readonly name: string;
	readonly isin: string | null;
	readonly symbol: string | null;
	readonly kind: InstrumentKind;
	readonly quantity: number;
	/** Date du document qui a fourni la position */
	readonly documentDate: string;
	readonly documentValueCents: number;
	readonly unitCost: number | null;
	readonly costCents: number | null;
	/** Origine du prix de revient : imprimé sur le relevé ou reconstitué depuis les ordres */
	readonly costSource: PositionCostSource | null;
	readonly lastPrice: number | null;
	readonly priceCurrency: string | null;
	readonly lastPriceAt: string | null;
	readonly marketValueCents: number | null;
	readonly gainCents: number | null;
	/** Plus-value latente rapportée au prix de revient (décimal), `null` sans coût connu */
	readonly gainRate: number | null;
	/** Variation entre les deux dernières clôtures connues (décimal), `null` faute d'historique */
	readonly dailyChangeRate: number | null;
	readonly document: DocumentRefDto | null;
}

export interface PositionsDto {
	readonly items: ReadonlyArray<PositionDto>;
	readonly documentValueCents: number;
	/** Valeur au cours du jour, positions sans cours comptées à leur valeur documentée */
	readonly currentValueCents: number;
	readonly pricedCount: number;
	readonly marketDataEnabled: boolean;
	readonly marketDataAt: string | null;
}

/** Une position valorisée à une date choisie. */
export interface PortfolioPositionDto {
	readonly instrumentId: number;
	readonly name: string;
	readonly isin: string | null;
	readonly kind: InstrumentKind;
	readonly quantity: number;
	readonly costCents: number | null;
	readonly costSource: PositionCostSource | null;
	readonly valueCents: number | null;
	readonly valueSource: PositionValueSource | null;
	readonly valueDate: string | null;
	readonly gainCents: number | null;
	/** Plus-value latente rapportée au prix de revient */
	readonly gainRate: number | null;
	readonly realizedGainCents: number;
	readonly estimated: boolean;
}

/** Totaux d'un ensemble de positions ; plus-value et coût portent sur les seules positions au coût connu. */
export interface PortfolioTotalsDto {
	readonly valueCents: number;
	readonly costCents: number;
	readonly gainCents: number;
	readonly gainRate: number | null;
	readonly realizedGainCents: number;
	/** Positions détenues dont la plus-value est calculable / nombre de positions détenues */
	readonly withGainCount: number;
	readonly heldCount: number;
}

export interface PortfolioAccountDto {
	readonly accountId: number;
	readonly accountName: string;
	readonly institution: string;
	readonly totals: PortfolioTotalsDto;
	readonly positions: ReadonlyArray<PortfolioPositionDto>;
}

/** Portefeuille valorisé à une date : plus-values latentes et réalisées. */
export interface PortfolioAtDto {
	readonly date: string;
	readonly accounts: ReadonlyArray<PortfolioAccountDto>;
	readonly totals: PortfolioTotalsDto;
	/** Premier jour pour lequel un relevé de positions existe */
	readonly firstDate: string | null;
	readonly marketDataEnabled: boolean;
}

/** Point hebdomadaire d'évolution du portefeuille (centimes d'euro). */
export interface PortfolioHistoryPointDto {
	readonly date: string;
	readonly valueCents: number;
	readonly costCents: number;
	readonly gainCents: number;
	readonly realizedGainCents: number;
}

/** Série hebdomadaire d'évolution du portefeuille pour la page Positions. */
export interface PortfolioHistoryDto {
	readonly firstDate: string | null;
	readonly marketDataEnabled: boolean;
	readonly points: ReadonlyArray<PortfolioHistoryPointDto>;
}

/** Dépenses sans catégorie d'un même marchand, à catégoriser en une fois. */
export interface UncategorizedGroupDto {
	/** Motif mémorisé comme règle (libellé normalisé sans les nombres) */
	readonly pattern: string;
	readonly count: number;
	/** Total dépensé (positif) */
	readonly totalCents: number;
	readonly lastDate: string;
	readonly examples: ReadonlyArray<string>;
	readonly accounts: ReadonlyArray<string>;
}

export type SuggestionMethod = 'mensuel' | 'provision';

export interface BudgetSuggestionLineDto {
	readonly categoryId: number;
	readonly categoryName: string;
	readonly group: CategoryGroup;
	readonly method: SuggestionMethod;
	/** Part des prélèvements récurrents actifs ramenée au mois */
	readonly recurringCents: number;
	readonly suggestedCents: number;
	/** Montant actuel du budget type */
	readonly currentCents: number;
	readonly averageCents: number;
	readonly maxCents: number;
	readonly monthsWithAmount: number;
	readonly months: number;
}

/** Budget type suggéré d'après les mois complets passés. */
export interface BudgetSuggestionDto {
	readonly fromMonth: string | null;
	readonly toMonth: string | null;
	readonly lines: ReadonlyArray<BudgetSuggestionLineDto>;
	/** Dépenses sans catégorie sur la période, non réparties dans la suggestion */
	readonly uncategorizedMonthlyCents: number;
	/** Part des dépenses sans catégorie, `null` sans dépense */
	readonly uncategorizedShare: number | null;
}

export interface CategoryTrendDto {
	/** `null` : dépenses à catégoriser */
	readonly categoryId: number | null;
	readonly categoryName: string | null;
	readonly kind: 'hausse' | 'baisse' | 'nouveau';
	readonly currentCents: number;
	readonly averageCents: number;
	readonly gapCents: number;
	readonly gapRatio: number | null;
}

export interface SeasonalMonthDto {
	readonly month: string;
	readonly expectedCents: number;
	readonly usualCents: number;
	readonly extraCents: number;
	readonly years: number;
	readonly items: ReadonlyArray<{
		readonly categoryId: number | null;
		readonly categoryName: string | null;
		readonly expectedCents: number;
		readonly usualCents: number;
		readonly extraCents: number;
	}>;
}

export interface PlannedExpenseDto {
	readonly id: number;
	readonly name: string;
	readonly month: string;
	readonly amountCents: number;
	readonly categoryId: number | null;
	readonly categoryName: string | null;
	readonly note: string | null;
	readonly monthsLeft: number;
	readonly monthlyProvisionCents: number;
	readonly past: boolean;
}

export interface RecurringChargeDto {
	readonly key: string;
	readonly label: string;
	readonly cadence: 'mensuel' | 'annuel';
	readonly occurrences: number;
	readonly lastDate: string;
	readonly lastAmountCents: number;
	readonly previousAmountCents: number;
	readonly changeRatio: number | null;
	readonly monthlyCostCents: number;
	readonly nextDate: string;
}

/** Ce qui va ou ne va pas ce mois-ci, ce qu'il faut prévoir et les prélèvements récurrents. */
export interface BudgetInsightsDto {
	readonly month: string;
	/** Mois de référence des moyennes */
	readonly referenceMonths: number;
	readonly trends: ReadonlyArray<CategoryTrendDto>;
	readonly seasonal: ReadonlyArray<SeasonalMonthDto>;
	readonly planned: ReadonlyArray<PlannedExpenseDto>;
	/** Somme à mettre de côté ce mois-ci pour les dépenses prévues */
	readonly provisionMonthlyCents: number;
	readonly recurring: ReadonlyArray<RecurringChargeDto>;
	readonly recurringMonthlyCents: number;
}

/** État de connexion (`/api/account/status`) : sans authentification, un seul compte local toujours ouvert. */
export interface AccountStatusDto {
	readonly authEnabled: boolean;
	readonly signedIn: boolean;
	readonly twoFactorEnabled: boolean;
	readonly username: string | null;
	/** Inscription libre autorisée (`AUTH_ALLOW_SIGNUP=true`) */
	readonly signUpAllowed: boolean;
}
