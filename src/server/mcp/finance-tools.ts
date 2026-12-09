import 'server-only';
import {FI_DEFINITIONS, GOAL_SAVINGS_SOURCES, GOAL_TYPES, RISK_TOLERANCES} from '@core/interfaces/finance';
import {futureValue, monthsToReach, requiredMonthlyPayment} from '@core/metrics/compounding';
import {monthsUntil} from '@core/metrics/goals';
import {currentMonth, isMonthKey} from '@core/metrics/months';
import {toCents} from '@core/metrics/money';
import type {Db} from '@server/db/client';
import {
	getAccountYields,
	getBudget,
	getBudgetForecast,
	getDebts,
	getFiStatus,
	getGoals,
	getOverview,
	getPatrimony,
} from '@server/services/analytics';
import {getBudgetInsights, getBudgetSuggestion} from '@server/services/budget-insights';
import {loadFinanceData} from '@server/services/finance-data';
import {targetDateSchema} from '@server/services/goals-write';
import {getDataHealth, getHealthSummary} from '@server/services/health';
import {getPositions} from '@server/services/market';
import {getPortfolioAt, portfolioDateSchema} from '@server/services/portfolio';
import {createProposal} from '@server/services/proposals';
import type {DateTime} from 'luxon';
import {z} from 'zod';

/**
 * Prépare un résultat pour un client MCP : montants en euros arrondis (`xxxCents` → `xxxEuros`), taux en pourcentage
 * (`xxxRate`, `xxxReturn`, `share`… → `…Pct`). Le client lit des chiffres prêts à citer sans conversion.
 */
const PERCENT_KEYS = /(rate|return|share|progress|coverage|consumption|error|yield|xirr|reference|ratio)$/i;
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

export interface FinanceToolContext {
	readonly db: Db;
	readonly today: DateTime;
	/** Auteur des propositions (`mcp:<nom de la clé>`) */
	readonly actor: string;
}

/** Objectif en centimes à partir des arguments en euros (champs absents laissés de côté). */
const goalPayload = (args: Partial<z.output<typeof goalArgs>>): Record<string, unknown> =>
	Object.fromEntries(
		Object.entries({
			name: args.nom,
			type: args.type,
			description: args.description,
			targetCents: args.montant_cible === undefined ? undefined : toCents(args.montant_cible),
			targetDate: args.date_cible,
			allocatedCents: args.montant_deja_alloue === undefined ? undefined : toCents(args.montant_deja_alloue),
			accountIds: args.comptes_lies,
			assumedReturn: args.rendement_hypothese,
			savingsSource: args.source_epargne,
			categoryId: args.categorie_id,
		}).filter(([, value]) => value !== undefined)
	);

/** Ce que le client MCP apprend de sa proposition : elle attend la décision de l'utilisateur dans l'application. */
const proposalSummary = (proposal: {id: number; kind: string}) => ({
	propositionId: proposal.id,
	type: proposal.kind,
	etat: "en attente : l'utilisateur voit la fiche et clique sur Accepter ou Refuser ; ne prétends pas que c'est enregistré",
});

interface FinanceTool<S extends z.ZodType> {
	readonly name: string;
	readonly description: string;
	readonly schema: S;
	readonly run: (args: z.output<S>, context: FinanceToolContext) => unknown;
}

const tool = <S extends z.ZodType>(definition: FinanceTool<S>): FinanceTool<S> => definition;

const goalArgs = z.object({
	nom: z.string().describe('Nom court, ex. « Retraite », « Apport immobilier »'),
	type: z.enum(GOAL_TYPES),
	montant_cible: optionalEuros.describe('Montant cible en euros ; facultatif pour une retraite (le nombre FI est alors utilisé)'),
	date_cible: targetDateSchema.describe('Échéance AAAA-MM ou AAAA-MM-JJ, ex. 2058-06 pour juin 2058'),
	montant_deja_alloue: optionalEuros.describe('Somme manuelle déjà mise de côté pour cet objectif, en euros'),
	comptes_lies: z.array(z.number().int().positive()).optional().describe('Identifiants des comptes dont les soldes alimentent automatiquement cet objectif'),
	rendement_hypothese: z.number().optional().describe('Rendement annuel supposé en décimal, ex. 0.03 pour 3 %'),
	source_epargne: z
		.enum(GOAL_SAVINGS_SOURCES)
		.optional()
		.describe("Type d'épargne utilisé : 'projets' (capacité hors dépenses d'objectifs) ou 'patrimoine' (variation nette du patrimoine)"),
	description: z.string().optional(),
	categorie_id: z
		.number()
		.int()
		.positive()
		.nullable()
		.optional()
		.describe('Identifiant de catégorie (voir list_categories) : toutes les dépenses liées à ce projet prennent automatiquement cette catégorie'),
});

/** Outils financiers calculés par `src/core/metrics/` et exposés au serveur MCP. */
export const FINANCE_TOOLS = [
	tool({
		name: 'get_overview',
		description:
			"Vue d'ensemble : patrimoine net, répartition, taux d'épargne 12 mois, épargne de précaution, argent qui dort, indépendance financière, actions recommandées calculées.",
		schema: z.object({}),
		run: (_, {db, today}) => getOverview(loadFinanceData(db), today, getHealthSummary(db, today)),
	}),
	tool({
		name: 'get_budget',
		description: 'Budget d’un mois : réalisé vs prévu par catégorie, répartition besoins/envies/épargne comparée au 50/30/20, moyennes 3 et 12 mois.',
		schema: z.object({
			month: z.string().optional().describe('Mois AAAA-MM, mois en cours par défaut'),
		}),
		run: ({month}, {db, today}) => getBudget(loadFinanceData(db), month && isMonthKey(month) ? month : currentMonth(today), today),
	}),
	tool({
		name: 'get_budget_forecast',
		description: 'Budgets prévus des prochains mois et patrimoine projeté si le prévu est respecté.',
		schema: z.object({months_ahead: z.number().int().min(1).max(24).default(6)}),
		run: ({months_ahead}, {db, today}) => getBudgetForecast(loadFinanceData(db), months_ahead, today),
	}),
	tool({
		name: 'get_budget_insights',
		description:
			"Constats calculés d'un mois : postes en hausse, en baisse ou nouveaux par rapport aux 12 mois précédents ; dépenses saisonnières attendues les 3 mois suivants (même mois des années passées) ; dépenses ponctuelles prévues par l'utilisateur et provision mensuelle à mettre de côté ; abonnements et prélèvements récurrents (avec hausses de prix).",
		schema: z.object({
			month: z.string().optional().describe('Mois AAAA-MM, mois en cours par défaut'),
		}),
		run: ({month}, {db, today}) => {
			const insights = getBudgetInsights(loadFinanceData(db), month && isMonthKey(month) ? month : currentMonth(today), today);
			return {...insights, trends: insights.trends.slice(0, 10), recurring: insights.recurring.slice(0, 20)};
		},
	}),
	tool({
		name: 'get_budget_suggestion',
		description:
			"Budget type suggéré d'après les 12 derniers mois complets : montant mensuel par catégorie (poste régulier ou provision pour une dépense occasionnelle), comparé au budget type actuel, et part des dépenses encore sans catégorie.",
		schema: z.object({}),
		run: (_, {db, today}) => getBudgetSuggestion(loadFinanceData(db), today),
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
			const keep = (points: typeof patrimony.projection.observed) => points.filter((p) => [5, 10, 20].includes(p.year));
			return {
				...patrimony,
				forecastHistory: patrimony.forecastHistory.slice(-3),
				projection: {
					...patrimony.projection,
					observed: keep(patrimony.projection.observed),
					expected: keep(patrimony.projection.expected),
				},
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
		name: 'get_positions',
		description:
			'Positions détenues (actions, ETF, fonds, cryptomonnaies, non coté) d’après le dernier document de chaque compte : quantité, valeur au relevé, dernier cours, valeur de marché et plus-value latente déjà calculées (centimes d’euro). Une valeur de marché est une estimation : quantités du dernier relevé × dernier cours.',
		schema: z.object({}),
		run: (_, {db}) => {
			const positions = getPositions(db);
			return {
				suiviDesCoursActive: positions.marketDataEnabled,
				derniereActualisation: positions.marketDataAt,
				valeurAuxRelevesCents: positions.documentValueCents,
				valeurAuCoursDuJourCents: positions.currentValueCents,
				positions: positions.items.slice(0, 60).map((item) => ({
					titre: item.name,
					isin: item.isin,
					symbole: item.symbol,
					nature: item.kind,
					compte: item.accountName,
					quantite: item.quantity,
					dateDuReleve: item.documentDate,
					valeurAuReleveCents: item.documentValueCents,
					dernierCours: item.lastPrice,
					deviseDuCours: item.priceCurrency,
					valeurDeMarcheCents: item.marketValueCents,
					prixDeRevientUnitaire: item.unitCost,
					origineDuPrixDeRevient: item.costSource,
					plusValueLatenteCents: item.gainCents,
				})),
			};
		},
	}),
	tool({
		name: 'get_portfolio_at',
		description:
			'Portefeuille valorisé à une date passée ou du jour (AAAA-MM-JJ, défaut : aujourd’hui) : par compte et par titre, quantité, prix de revient (imprimé sur le relevé ou reconstitué depuis les ordres), valeur (relevé du jour ou cours de clôture), plus-value latente et plus-values réalisées par les ventes jusqu’à cette date. Montants en centimes d’euro, déjà calculés.',
		schema: z.object({date: portfolioDateSchema.optional()}),
		run: ({date}, {db, today}) => {
			const portfolio = getPortfolioAt(db, date ?? today.toISODate() ?? '');
			return {
				date: portfolio.date,
				totaux: portfolio.totals,
				comptes: portfolio.accounts.map((account) => ({
					compte: account.accountName,
					totaux: account.totals,
					positions: account.positions.slice(0, 40).map((position) => ({
						titre: position.name,
						isin: position.isin,
						quantite: position.quantity,
						prixDeRevientCents: position.costCents,
						origineDuPrixDeRevient: position.costSource,
						valeurCents: position.valueCents,
						origineDeLaValeur: position.valueSource,
						dateDeLaValeur: position.valueDate,
						plusValueLatenteCents: position.gainCents,
						plusValueRealiseeCents: position.realizedGainCents,
					})),
				})),
			};
		},
	}),
	tool({
		name: 'get_data_health',
		description:
			'Couverture documentaire et qualité des données : niveau (vert, orange, rouge), documents à vérifier ou en erreur, mois sans relevé par compte, documents conseillés à déposer (relevés manquants, avis d’impôt, bilan annuel, fiche de paie, justificatif de crédit) et alertes ouvertes.',
		schema: z.object({}),
		run: (_, {db, today}) => {
			const health = getDataHealth(db, today);
			return {
				level: health.level,
				summary: health.summary,
				pendingDocuments: health.pendingDocuments.slice(0, 15).map((doc) => ({
					fileName: doc.fileName,
					status: doc.status,
					controlStatus: doc.controlStatus,
					error: doc.error,
				})),
				coverage: health.coverage.map((row) => ({
					account: row.accountName,
					documents: row.documentCount,
					missingMonths: row.missingMonths,
				})),
				documentsConseilles: health.advice.map((item) => ({
					conseil: item.kind,
					typeDocument: item.documentType,
					priorite: item.priority,
					sujet: item.subject,
					moisManquants: item.months,
					annee: item.year,
				})),
				alerts: health.alerts
					.filter((a) => a.status === 'ouverte')
					.slice(0, 15)
					.map((a) => ({severity: a.severity, message: a.message})),
			};
		},
	}),
	tool({
		name: 'list_goals',
		description:
			'Objectifs avec cible, échéance, progression, comptes rattachés, effort mensuel nécessaire, part financée par l’épargne disponible, statut et support conseillé.',
		schema: z.object({}),
		run: (_, {db, today}) => getGoals(loadFinanceData(db), today),
	}),
	tool({
		name: 'propose_goal',
		description:
			"Soumet à l'utilisateur la fiche d'un NOUVEL objectif. Rien n'est créé tant qu'il n'a pas cliqué sur « Accepter » dans l'application.",
		schema: goalArgs.extend({
			explication: z
				.string()
				.describe(
					"Pourquoi cet objectif et ces hypothèses, en deux ou trois phrases. N'y écris aucun montant que tu aurais calculé : seulement ceux de l'utilisateur ou renvoyés par un outil."
				),
		}),
		run: (args, {db, actor, today}) => {
			const proposal = createProposal(db, {
				kind: 'creer_objectif',
				origin: actor,
				conversationId: null,
				rationale: args.explication,
				payload: goalPayload(args),
			});
			const months = monthsUntil(args.date_cible, today);
			const simulation =
				args.montant_cible === undefined
					? null
					: {
							moisRestants: months,
							effortMensuelNecessaireCents: Math.round(
								requiredMonthlyPayment({
									targetCents: toCents(args.montant_cible),
									presentValueCents: toCents(args.montant_deja_alloue ?? 0),
									annualRate: args.rendement_hypothese ?? 0,
									months,
								})
							),
						};
			return {...proposalSummary(proposal), simulation};
		},
	}),
	tool({
		name: 'propose_goal_update',
		description:
			"Soumet à l'utilisateur une MODIFICATION d'un objectif existant (seuls les champs à changer). Rien n'est modifié tant qu'il n'a pas accepté.",
		schema: goalArgs.partial().extend({
			id: z.number().int().positive().describe('Identifiant de l’objectif à modifier (voir list_goals)'),
			explication: z.string().describe('Ce qui change et pourquoi'),
		}),
		run: (args, {db, actor}) => {
			const payload = Object.fromEntries(Object.entries(goalPayload(args)).filter(([, value]) => value !== undefined));
			return proposalSummary(
				createProposal(db, {
					kind: 'modifier_objectif',
					origin: actor,
					conversationId: null,
					goalId: args.id,
					rationale: args.explication,
					payload,
				})
			);
		},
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
				effortMensuelNecessaireCents: Math.round(
					requiredMonthlyPayment({
						targetCents,
						presentValueCents,
						annualRate: args.rendement_annuel,
						months,
					})
				),
				capitalAtteintAvecVersementCents:
					paymentCents === null
						? null
						: Math.round(
								futureValue({
									presentValueCents,
									monthlyPaymentCents: paymentCents,
									annualRate: args.rendement_annuel,
									months,
								})
							),
				moisNecessairesAvecVersement:
					paymentCents === null
						? null
						: monthsToReach({
								targetCents,
								presentValueCents,
								monthlyPaymentCents: paymentCents,
								annualRate: args.rendement_annuel,
							}),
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
		name: 'get_debts',
		description: 'Crédits en cours : capital restant dû, mensualité, taux, fin prévue, intérêts restants, conseil de remboursement anticipé.',
		schema: z.object({}),
		run: (_, {db, today}) => getDebts(loadFinanceData(db), today),
	}),
	tool({
		name: 'propose_profile',
		description:
			"Soumet à l'utilisateur son profil de risque et ses paramètres (tolérance au risque, épargne de précaution, horizons, répartition du budget, retraite, indépendance financière). Rien n'est enregistré tant qu'il n'a pas accepté ; il peut ensuite tout modifier à la main.",
		schema: z.object({
			annee_naissance: z.number().int().min(1900).max(2100).optional(),
			situation: z.string().max(500).optional().describe('Situation familiale et professionnelle en quelques mots'),
			revenu_net_mensuel: optionalEuros,
			tolerance_risque: z.enum(RISK_TOLERANCES).optional(),
			epargne_precaution_mois: z.number().int().min(1).max(24).optional().describe('Mois de dépenses à garder disponibles'),
			horizon_court_mois: z.number().int().min(1).max(120).optional().describe('En dessous : livrets et fonds euros'),
			horizon_moyen_mois: z.number().int().min(1).max(240).optional().describe('En dessous : mix prudent ; au-delà : actions selon le risque'),
			part_besoins: z.number().min(0).max(1).optional().describe('Décimal, ex. 0.5'),
			part_envies: z.number().min(0).max(1).optional(),
			part_epargne: z.number().min(0).max(1).optional(),
			age_retraite_vise: z.number().int().min(40).max(80).optional(),
			definition_fi: z.enum(FI_DEFINITIONS).optional(),
			taux_retrait_fi: z.number().min(0.01).max(0.1).optional().describe('Décimal, ex. 0.035'),
			rendement_fi: z.number().min(-0.2).max(0.3).optional().describe('Rendement réel supposé, décimal'),
			explication: z.string().describe('Justification de chaque paramètre à partir des réponses de l’utilisateur'),
		}),
		run: (args, {db, actor}) => {
			const payload = Object.fromEntries(
				Object.entries({
					birthYear: args.annee_naissance,
					situation: args.situation,
					netMonthlyIncomeCents: args.revenu_net_mensuel === undefined ? undefined : toCents(args.revenu_net_mensuel),
					riskTolerance: args.tolerance_risque,
					emergencyTargetMonths: args.epargne_precaution_mois,
					shortTermMonths: args.horizon_court_mois,
					mediumTermMonths: args.horizon_moyen_mois,
					splitNeeds: args.part_besoins,
					splitWants: args.part_envies,
					splitSavings: args.part_epargne,
					retirementAge: args.age_retraite_vise,
					fiDefinition: args.definition_fi,
					fiWithdrawalRate: args.taux_retrait_fi,
					fiAssumedReturn: args.rendement_fi,
					interviewDone: true,
				}).filter(([, value]) => value !== undefined)
			);
			return proposalSummary(
				createProposal(db, {
					kind: 'profil',
					origin: actor,
					conversationId: null,
					rationale: args.explication,
					payload,
				})
			);
		},
	}),
] as const;
