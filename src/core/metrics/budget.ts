import {BUDGET_ROLES, EXPENSE_TRANSACTION_TYPES, YIELD_TRANSACTION_TYPES, type BudgetRole, type CategoryGroup, type SpendingGroup, type TransactionType} from '@core/interfaces/finance';
import {average, ratio, sumCents} from './money';
import {monthOf, type MonthKey} from './months';

export interface BudgetTransaction {
	readonly date: string;
	/** Signé : négatif = sortie */
	readonly amountCents: number;
	readonly type: TransactionType;
	readonly categoryId: number | null;
}

export interface MonthlyBudget {
	readonly month: MonthKey;
	readonly incomeCents: number;
	/** Valeur positive */
	readonly expensesCents: number;
	readonly savingsCents: number;
	readonly savingsRate: number | null;
}

const EXPENSE_TYPES: ReadonlyArray<TransactionType> = EXPENSE_TRANSACTION_TYPES;
/** Entrées comptées en revenus : revenus d'activité et gains reçus sans contrepartie (intérêts, dividendes, saveback, cashback, parrainage). */
const INCOME_TYPES: ReadonlyArray<TransactionType> = ['revenu', ...YIELD_TRANSACTION_TYPES];

/**
 * Revenus, dépenses et épargne d'un mois depuis les transactions.
 * Les virements internes, les achats/ventes de titres et les sorties classées dans le groupe « épargne »
 * (`savingsCategoryIds`) sont exclus : ils déplacent de l'argent sans en créer ni en consommer.
 */
export const computeMonthlyBudget = (
	transactions: ReadonlyArray<BudgetTransaction>,
	month: MonthKey,
	savingsCategoryIds?: ReadonlySet<number>
): MonthlyBudget => {
	const ofMonth = transactions.filter((t) => monthOf(t.date) === month);
	const incomeCents = sumCents(ofMonth.filter((t) => INCOME_TYPES.includes(t.type)).map((t) => t.amountCents));
	const expensesCents =
		-sumCents(
			ofMonth
				.filter(
					(t) =>
						EXPENSE_TYPES.includes(t.type) &&
						(t.categoryId === null || !savingsCategoryIds?.has(t.categoryId))
				)
				.map((t) => t.amountCents)
		) || 0;
	const savingsCents = incomeCents - expensesCents || 0;
	return {month, incomeCents, expensesCents, savingsCents, savingsRate: ratio(savingsCents, incomeCents)};
};

/** Agrégat mensuel de la feuille Budget de `Banque.xlsx`. */
export interface MonthlySummary {
	readonly month: MonthKey;
	readonly salaryCents: number;
	/** Négatif */
	readonly outflowsCents: number;
	readonly inflowsCents: number;
	/** Versements vers l'épargne (négatif = retrait) */
	readonly savedCents: number;
	/** Mensualités de crédit remboursées */
	readonly repaidCents: number;
}

export interface SavingsCapacity {
	readonly month: MonthKey;
	/** Encours = entrées + sorties */
	readonly balanceCents: number;
	readonly capacityCents: number;
	/** Capacité ÷ salaire */
	readonly rate: number | null;
}

/** Capacité d'épargne du mois (feuille Budget) : encours + épargné + remboursé ; taux = capacité ÷ salaire. */
export const computeSavingsCapacity = (summary: MonthlySummary): SavingsCapacity => {
	const balanceCents = summary.outflowsCents + summary.inflowsCents;
	const capacityCents = balanceCents + summary.savedCents + summary.repaidCents;
	return {month: summary.month, balanceCents, capacityCents, rate: ratio(capacityCents, summary.salaryCents)};
};

export interface CategoryAmount {
	readonly categoryId: number;
	readonly group: CategoryGroup;
	/** Valeur positive */
	readonly amountCents: number;
}

export type GroupSplit = Readonly<Record<SpendingGroup, {amountCents: number; share: number | null; reference: number}>>;

export const DEFAULT_SPLIT_REFERENCE: Readonly<Record<SpendingGroup, number>> = {besoins: 0.5, envies: 0.3, epargne: 0.2};

/**
 * Répartition besoins / envies / épargne rapportée aux revenus, comparée à une référence (50/30/20 par défaut).
 * Les remboursements de crédit sont comptés en besoins.
 */
export const computeGroupSplit = ({
	amounts,
	incomeCents,
	reference = DEFAULT_SPLIT_REFERENCE,
}: {
	amounts: ReadonlyArray<CategoryAmount>;
	incomeCents: number;
	reference?: Readonly<Record<SpendingGroup, number>>;
}): GroupSplit => {
	const totalOf = (groups: ReadonlyArray<CategoryGroup>): number =>
		sumCents(amounts.filter((a) => groups.includes(a.group)).map((a) => a.amountCents));
	const build = (amountCents: number, group: SpendingGroup) => ({
		amountCents,
		share: ratio(amountCents, incomeCents),
		reference: reference[group],
	});
	return {
		besoins: build(totalOf(['besoins', 'remboursements']), 'besoins'),
		envies: build(totalOf(['envies']), 'envies'),
		epargne: build(totalOf(['epargne']), 'epargne'),
	};
};

export interface PlanLine {
	readonly categoryId: number;
	readonly plannedCents: number;
}

export interface PlanVsActualLine {
	readonly categoryId: number;
	readonly plannedCents: number;
	readonly actualCents: number;
	/** Réalisé − prévu : positif = dépassement */
	readonly gapCents: number;
	/** Réalisé ÷ prévu */
	readonly consumption: number | null;
}

/**
 * Réalisé vs prévu par catégorie, y compris les catégories dépensées sans budget prévu et, à zéro, les catégories
 * `categoryIds` sans budget ni dépense (pour qu'elles restent visibles et modifiables).
 */
export const comparePlanToActual = (
	plans: ReadonlyArray<PlanLine>,
	actuals: ReadonlyArray<{categoryId: number; amountCents: number}>,
	categoryIds: ReadonlyArray<number> = []
): Array<PlanVsActualLine> => {
	const ids = new Set([...plans.map((p) => p.categoryId), ...actuals.map((a) => a.categoryId), ...categoryIds]);
	return [...ids].map((categoryId) => {
		const plannedCents = sumCents(plans.filter((p) => p.categoryId === categoryId).map((p) => p.plannedCents));
		const actualCents = sumCents(actuals.filter((a) => a.categoryId === categoryId).map((a) => a.amountCents));
		return {categoryId, plannedCents, actualCents, gapCents: actualCents - plannedCents, consumption: ratio(actualCents, plannedCents)};
	});
};

/** Moyenne glissante des `window` dernières valeurs disponibles (3 ou 12 mois). `null` si aucune valeur. */
export const rollingAverage = (
	series: ReadonlyArray<{month: MonthKey; valueCents: number}>,
	end: MonthKey,
	window: number
): number | null => {
	const values = [...series]
		.filter((point) => point.month <= end)
		.sort((a, b) => a.month.localeCompare(b.month))
		.slice(-window)
		.map((point) => point.valueCents);
	return average(values);
};

/**
 * Rôle d'une opération dans le budget, selon les mêmes règles que `computeMonthlyBudget` :
 * - `revenu` (revenu d'activité) et `gain` (intérêts, dividendes, saveback, cashback, parrainage) : revenus du mois ;
 * - `depense` : dépense ou frais hors groupe « épargne » ;
 * - `epargne` : achat de titres ou versement (épargne), vente de titres ou retrait (retrait d'épargne), ou opération classée dans le groupe « épargne » ;
 * - `virement` : virement entre les comptes du titulaire (hors budget).
 */
export const budgetRoleOf = (type: TransactionType, categoryGroup: CategoryGroup | null): BudgetRole => {
	if (type === 'virement_interne') {
		return 'virement';
	}
	if (type === 'versement' || type === 'retrait' || type === 'achat_titre' || type === 'vente_titre') {
		return 'epargne';
	}
	if (YIELD_TRANSACTION_TYPES.includes(type)) {
		return 'gain';
	}
	if (type === 'revenu') {
		return 'revenu';
	}
	return categoryGroup === 'epargne' ? 'epargne' : 'depense';
};

export type FlowsByRole = Readonly<Record<BudgetRole, {readonly inCents: number; readonly outCents: number}>>;

/**
 * Entrées et sorties d'un mois, par rôle budgétaire (`budgetRoleOf`) : toutes les opérations comptent, y compris
 * virements entre comptes et achats de titres, pour voir d'un coup d'œil ce qui est entré et sorti de chaque côté.
 * Entrées et sorties en centimes positifs.
 */
export const monthFlowsByRole = (
	transactions: ReadonlyArray<BudgetTransaction>,
	month: MonthKey,
	groupOf: (categoryId: number | null) => CategoryGroup | null
): FlowsByRole => {
	const flows = Object.fromEntries(BUDGET_ROLES.map((role) => [role, {inCents: 0, outCents: 0}])) as Record<BudgetRole, {inCents: number; outCents: number}>;
	for (const t of transactions) {
		if (monthOf(t.date) !== month || t.amountCents === 0) {
			continue;
		}
		const role = budgetRoleOf(t.type, groupOf(t.categoryId));
		if (t.amountCents > 0) {
			flows[role].inCents += t.amountCents;
		} else {
			flows[role].outCents -= t.amountCents;
		}
	}
	return flows;
};

export interface SavingsFlowTransaction extends BudgetTransaction {
	readonly accountId: number;
}

export interface MonthSavingsFlows {
	/** Somme mise de côté dans le mois (versements sur livrets/placements, achats de titres, épargne externe) */
	readonly inCents: number;
	/** Somme sortie d'épargne ou de placements dans le mois (retraits de livrets, ventes de titres) */
	readonly outCents: number;
	/** Épargne nette du mois (`inCents − outCents`) : positif = mis de côté, négatif = puisé dans l'épargne */
	readonly netCents: number;
}

/**
 * Flux d'épargne réels d'un mois : mesure combien a été mis de côté (`inCents`), combien a été retiré (`outCents`)
 * et le solde net (`netCents`) sans double comptage entre comptes courants et livrets :
 * - sur un compte d'épargne ou de placement (`savingsAccountIds`), toute entrée hors rendements/frais est une mise de
 *   côté et toute sortie est un retrait ;
 * - sur un compte courant (`currentAccountIds`), les achats/ventes de titres et les versements/retraits classés en
 *   épargne (hors virements internes déjà portés par les livrets) comptent respectivement en entrée et sortie d'épargne.
 */
export const monthSavingsFlows = ({
	transactions,
	month,
	savingsAccountIds,
	currentAccountIds,
	savingsCategoryIds,
}: {
	readonly transactions: ReadonlyArray<SavingsFlowTransaction>;
	readonly month: MonthKey;
	readonly savingsAccountIds: ReadonlySet<number>;
	readonly currentAccountIds: ReadonlySet<number>;
	readonly savingsCategoryIds: ReadonlySet<number>;
}): MonthSavingsFlows => {
	let inCents = 0;
	let outCents = 0;
	for (const tx of transactions) {
		if (monthOf(tx.date) !== month || tx.amountCents === 0) {
			continue;
		}
		if (savingsAccountIds.has(tx.accountId)) {
			if (YIELD_TRANSACTION_TYPES.includes(tx.type) || tx.type === 'frais') {
				continue;
			}
			if (tx.amountCents > 0) {
				inCents += tx.amountCents;
			} else {
				outCents += -tx.amountCents;
			}
			continue;
		}
		if (!currentAccountIds.has(tx.accountId)) {
			continue;
		}
		if (tx.type === 'achat_titre' && tx.amountCents < 0) {
			inCents += -tx.amountCents;
		} else if (tx.type === 'vente_titre' && tx.amountCents > 0) {
			outCents += tx.amountCents;
		} else if (
			tx.type !== 'virement_interne' &&
			(tx.type === 'versement' ||
				tx.type === 'retrait' ||
				(tx.categoryId !== null && savingsCategoryIds.has(tx.categoryId)))
		) {
			if (tx.amountCents < 0) {
				inCents += -tx.amountCents;
			} else {
				outCents += tx.amountCents;
			}
		}
	}
	return {inCents, outCents, netCents: inCents - outCents || 0};
};

const BUDGET_EXPENSE_GROUPS: ReadonlyArray<CategoryGroup> = ['besoins', 'envies', 'remboursements'];

/** Désigne la catégorie d'épargne équilibrant automatiquement le reste du budget (« Épargne »). */
export const isAutoSavingsCategoryName = (name: string): boolean =>
	name
		.normalize('NFD')
		.replace(/[̀-ͯ]/g, '')
		.trim()
		.toUpperCase() === 'EPARGNE';

/**
 * Remplit automatiquement la catégorie « Épargne » avec le reste du budget prévu :
 * `max(0, revenus − dépenses − dépenses ponctuelles − autres épargnes)`.
 * Lorsqu'aucune ligne de budget n'est définie, la catégorie reste à `0`.
 */
export const applyAutoSavingsPlan = <
	T extends {
		readonly categoryId: number;
		readonly group: CategoryGroup;
		readonly categoryName: string;
		readonly plannedCents: number;
	},
>(
	lines: ReadonlyArray<T>,
	extraExpensesCents = 0
): Array<T> => {
	const autoLine = lines.find((line) => line.group === 'epargne' && isAutoSavingsCategoryName(line.categoryName));
	if (!autoLine) {
		return [...lines];
	}
	const incomeCents = sumCents(lines.filter((l) => l.group === 'revenus').map((l) => l.plannedCents));
	const expensesCents =
		sumCents(lines.filter((l) => BUDGET_EXPENSE_GROUPS.includes(l.group)).map((l) => l.plannedCents)) +
		extraExpensesCents;
	const otherSavingsCents = sumCents(
		lines
			.filter((l) => l.group === 'epargne' && l.categoryId !== autoLine.categoryId)
			.map((l) => l.plannedCents)
	);
	const remainingCents = Math.max(0, incomeCents - expensesCents - otherSavingsCents);
	return lines.map((line) =>
		line.categoryId === autoLine.categoryId ? {...line, plannedCents: remainingCents} : line
	);
};
