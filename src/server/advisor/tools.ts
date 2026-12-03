import 'server-only';
import {GOAL_STATUSES, GOAL_TYPES, FI_DEFINITIONS, RISK_TOLERANCES} from '@core/interfaces/finance';
import {futureValue, monthsToReach, requiredMonthlyPayment} from '@core/metrics/compounding';
import {monthsUntil} from '@core/metrics/goals';
import {currentMonth, isMonthKey} from '@core/metrics/months';
import {toCents} from '@core/metrics/money';
import type {Db} from '@server/db/client';
import {
	getAccountYields,
	getBudget,
	getBudgetForecast,
	getFiStatus,
	getGoals,
	getOverview,
	getPatrimony,
} from '@server/services/analytics';
import {loadFinanceData} from '@server/services/finance-data';
import {createGoal, saveProfile, targetDateSchema, updateGoal} from '@server/services/goals-write';
import {getDataHealth, openAlertCounts} from '@server/services/health';
import {DateTime} from 'luxon';
import {z} from 'zod';
import type {LlmToolDefinition} from './llm/provider';

/**
 * Prépare un résultat pour le LLM : montants en euros arrondis (`xxxCents` → `xxxEuros`), taux en pourcentage
 * (`xxxRate`, `xxxReturn`, `share`… → `…Pct`). Le modèle lit des chiffres prêts à citer et n'a rien à convertir.
 */
const PERCENT_KEYS = /(rate|return|share|progress|coverage|consumption|error|yield|xirr|reference)$/i;
export const forLlm = (value: unknown, key = ''): unknown => {
	if (Array.isArray(value)) {
		return value.map((item) => forLlm(item));
	}
	if (value !== null && typeof value === 'object') {
		const entries = Object.entries(value).map(([k, v]): [string, unknown] => {
			if (typeof v === 'number' && k.endsWith('Cents')) {
				return [`${k.slice(0, -5)}Euros`, Math.round(v) / 100];
			}
			if (typeof v === 'number' && PERCENT_KEYS.test(k)) {
				return [`${k}Pct`, Math.round(v * 10_000) / 100];
			}
			return [k, forLlm(v, k)];
		});
		return Object.fromEntries(entries);
	}
	if (typeof value === 'number' && key && !Number.isInteger(value)) {
		return Math.round(value * 100) / 100;
	}
	return value;
};

const euros = z.number().describe('Montant en euros');
const optionalEuros = z.number().optional().describe('Montant en euros');

interface ToolContext {
	readonly db: Db;
	readonly today: DateTime;
}

interface AdvisorTool<S extends z.ZodType> {
	readonly name: string;
	readonly description: string;
	readonly schema: S;
	readonly run: (args: z.output<S>, context: ToolContext) => unknown;
}

const tool = <S extends z.ZodType>(definition: AdvisorTool<S>): AdvisorTool<S> => definition;

const goalArgs = z.object({
	nom: z.string().describe('Nom court, ex. « Retraite », « Apport immobilier »'),
	type: z.enum(GOAL_TYPES),
	montant_cible: optionalEuros.describe('Montant cible en euros ; facultatif pour une retraite (le nombre FI est alors utilisé)'),
	date_cible: targetDateSchema.describe('Échéance AAAA-MM ou AAAA-MM-JJ, ex. 2058-06 pour juin 2058'),
	priorite: z.number().int().min(1).max(5).describe('1 = la plus importante, 5 = la moins importante'),
	montant_deja_alloue: optionalEuros.describe('Somme déjà mise de côté pour cet objectif, en euros'),
	rendement_hypothese: z.number().optional().describe('Rendement annuel supposé en décimal, ex. 0.03 pour 3 %'),
	description: z.string().optional(),
});

export const ADVISOR_TOOLS = [
	tool({
		name: 'get_overview',
		description: "Vue d'ensemble : patrimoine net, répartition, taux d'épargne 12 mois, épargne de précaution, argent qui dort, indépendance financière, actions recommandées calculées.",
		schema: z.object({}),
		run: (_, {db, today}) => getOverview(loadFinanceData(db), today, openAlertCounts(db)),
	}),
	tool({
		name: 'get_budget',
		description: 'Budget d’un mois : réalisé vs prévu par catégorie, répartition besoins/envies/épargne comparée au 50/30/20, moyennes 3 et 12 mois.',
		schema: z.object({month: z.string().optional().describe('Mois AAAA-MM, mois en cours par défaut')}),
		run: ({month}, {db, today}) => getBudget(loadFinanceData(db), month && isMonthKey(month) ? month : currentMonth(today), today),
	}),
	tool({
		name: 'get_budget_forecast',
		description: 'Budgets prévus des prochains mois et patrimoine projeté si le prévu est respecté.',
		schema: z.object({months_ahead: z.number().int().min(1).max(24).default(6)}),
		run: ({months_ahead}, {db, today}) => getBudgetForecast(loadFinanceData(db), months_ahead, today),
	}),
	tool({
		name: 'get_account_yields',
		description: 'Rentabilité par compte : solde, rendement simple, XIRR, revenus perçus, écart au taux de référence, argent qui dort.',
		schema: z.object({period_months: z.number().int().min(1).max(60).default(12)}),
		run: ({period_months}, {db, today}) => getAccountYields(loadFinanceData(db), period_months, today),
	}),
	tool({
		name: 'get_patrimony',
		description: "Rendement par classe d'actifs (brut, net, espéré), score d'allocation (où placer le prochain euro), prévision et projection sur 20 ans.",
		schema: z.object({}),
		run: (_, {db, today}) => {
			const patrimony = getPatrimony(loadFinanceData(db), today);
			// La projection année par année est longue : seules les années 5, 10 et 20 sont transmises
			const keep = (points: typeof patrimony.projection.observed) => points.filter((p) => [5, 10, 20].includes(p.year));
			return {
				...patrimony,
				forecastHistory: patrimony.forecastHistory.slice(-3),
				projection: {...patrimony.projection, observed: keep(patrimony.projection.observed), expected: keep(patrimony.projection.expected)},
			};
		},
	}),
	tool({
		name: 'get_fi_status',
		description: 'Indépendance financière : nombre FI, progression, années restantes au rythme actuel, hypothèses utilisées.',
		schema: z.object({}),
		run: (_, {db, today}) => getFiStatus(loadFinanceData(db), today),
	}),
	tool({
		name: 'get_data_health',
		description: 'Qualité des données : niveau (vert, orange, rouge) et alertes ouvertes. À consulter avant un conseil important.',
		schema: z.object({}),
		run: (_, {db}) => {
			const health = getDataHealth(db);
			return {level: health.level, lastSync: health.lastSync, alerts: health.alerts.slice(0, 15).map((a) => ({severity: a.severity, message: a.message}))};
		},
	}),
	tool({
		name: 'list_goals',
		description: 'Objectifs avec cible, échéance, progression, effort mensuel nécessaire, part financée par l’épargne disponible, statut et support conseillé.',
		schema: z.object({}),
		run: (_, {db, today}) => getGoals(loadFinanceData(db), today),
	}),
	tool({
		name: 'create_goal',
		description: "Crée un objectif après confirmation explicite de l'utilisateur.",
		schema: goalArgs,
		run: (args, {db, today}) => {
			const goal = createGoal(db, {
				name: args.nom,
				type: args.type,
				description: args.description,
				targetCents: args.montant_cible === undefined ? null : toCents(args.montant_cible),
				targetDate: args.date_cible,
				allocatedCents: toCents(args.montant_deja_alloue ?? 0),
				priority: args.priorite,
				assumedReturn: args.rendement_hypothese ?? 0,
			});
			const plan = getGoals(loadFinanceData(db), today).goals.find((g) => g.id === goal.id);
			return {cree: true, objectif: plan};
		},
	}),
	tool({
		name: 'update_goal',
		description: 'Modifie un objectif existant (id obtenu par list_goals).',
		schema: goalArgs.partial().extend({id: z.number().int(), statut: z.enum(GOAL_STATUSES).optional()}),
		run: (args, {db}) =>
			updateGoal(db, args.id, {
				name: args.nom,
				type: args.type,
				description: args.description,
				targetCents: args.montant_cible === undefined ? undefined : toCents(args.montant_cible),
				targetDate: args.date_cible,
				allocatedCents: args.montant_deja_alloue === undefined ? undefined : toCents(args.montant_deja_alloue),
				priority: args.priorite,
				assumedReturn: args.rendement_hypothese,
				status: args.statut,
			}),
	}),
	tool({
		name: 'simulate_goal',
		description: 'Simulation libre : effort mensuel nécessaire pour une cible et une date, et capital atteint avec un versement donné.',
		schema: z.object({
			montant_cible: euros,
			date_cible: targetDateSchema,
			rendement_annuel: z.number().default(0).describe('Décimal, ex. 0.03'),
			montant_initial: optionalEuros,
			versement_mensuel: optionalEuros,
		}),
		run: (args, {today}) => {
			const months = monthsUntil(args.date_cible, today);
			const presentValueCents = toCents(args.montant_initial ?? 0);
			const targetCents = toCents(args.montant_cible);
			const paymentCents = args.versement_mensuel === undefined ? null : toCents(args.versement_mensuel);
			return {
				moisRestants: months,
				effortMensuelNecessaireCents: Math.round(requiredMonthlyPayment({targetCents, presentValueCents, annualRate: args.rendement_annuel, months})),
				capitalAtteintAvecVersementCents:
					paymentCents === null ? null : Math.round(futureValue({presentValueCents, monthlyPaymentCents: paymentCents, annualRate: args.rendement_annuel, months})),
				moisNecessairesAvecVersement:
					paymentCents === null ? null : monthsToReach({targetCents, presentValueCents, monthlyPaymentCents: paymentCents, annualRate: args.rendement_annuel}),
			};
		},
	}),
	tool({
		name: 'get_profile',
		description: "Profil de l'utilisateur : année de naissance, situation, revenu, tolérance au risque, âge de retraite visé.",
		schema: z.object({}),
		run: (_, {db}) => loadFinanceData(db).profile,
	}),
	tool({
		name: 'save_profile',
		description: "Enregistre ou complète le profil de l'utilisateur.",
		schema: z.object({
			annee_naissance: z.number().int().optional(),
			situation: z.string().optional().describe('Situation familiale et professionnelle en quelques mots'),
			revenu_net_mensuel: optionalEuros,
			tolerance_risque: z.enum(RISK_TOLERANCES).optional(),
			age_retraite_vise: z.number().int().optional(),
			definition_fi: z.enum(FI_DEFINITIONS).optional(),
			entretien_termine: z.boolean().optional(),
		}),
		run: (args, {db}) =>
			saveProfile(db, {
				birthYear: args.annee_naissance,
				situation: args.situation,
				netMonthlyIncomeCents: args.revenu_net_mensuel === undefined ? undefined : toCents(args.revenu_net_mensuel),
				riskTolerance: args.tolerance_risque,
				retirementAge: args.age_retraite_vise,
				fiDefinition: args.definition_fi,
				interviewDone: args.entretien_termine,
			}),
	}),
] as const;

/** Outils proposés au modèle selon le mode : l'assistant objectifs n'a pas besoin du détail des comptes. */
const GOAL_MODE_TOOLS = ['list_goals', 'create_goal', 'update_goal', 'simulate_goal', 'get_fi_status', 'get_overview', 'get_profile', 'save_profile'];

export const toolDefinitions = (mode: 'conseiller' | 'objectifs'): Array<LlmToolDefinition> =>
	ADVISOR_TOOLS.filter((t) => mode === 'conseiller' || GOAL_MODE_TOOLS.includes(t.name)).map((t) => ({
		name: t.name,
		description: t.description,
		parameters: z.toJSONSchema(t.schema, {io: 'input'}) as Record<string, unknown>, // schéma JSON : objet sérialisable
	}));

/**
 * Exécute un outil après validation de ses arguments. Une erreur (outil inconnu, argument invalide) est renvoyée
 * au modèle comme résultat, pour qu'il corrige son appel.
 */
export const executeTool = (name: string, rawArgs: Record<string, unknown>, context: ToolContext): {ok: boolean; result: unknown} => {
	const definition = ADVISOR_TOOLS.find((t) => t.name === name);
	if (!definition) {
		return {ok: false, result: {erreur: `Outil inconnu : ${name}`}};
	}
	const parsed = definition.schema.safeParse(rawArgs);
	if (!parsed.success) {
		return {ok: false, result: {erreur: 'Arguments invalides', details: z.prettifyError(parsed.error)}};
	}
	try {
		// run : la paire (schéma, fonction) d'un même outil est cohérente par construction
		const run = definition.run as (args: unknown, context: ToolContext) => unknown;
		return {ok: true, result: forLlm(run(parsed.data, context))};
	} catch (error) {
		return {ok: false, result: {erreur: error instanceof Error ? error.message : String(error)}};
	}
};
