import 'server-only';
import type {BudgetDto, BudgetInsightsDto, DebtsDto, GoalsDto, MonthGainsDto, MonthlyReportDto, MonthlyReportItemDto, OverviewDto} from '@core/interfaces/api';
import {BUDGET_ROLES, GAIN_KINDS, NON_INVESTED_ASSET_CLASSES, type BudgetRole, type GainKind} from '@core/interfaces/finance';
import {computeMonthlyBudget, monthFlowsByRole, monthSavingsFlows, type FlowsByRole, type MonthSavingsFlows} from '@core/metrics/budget';
import {summarizeGoalTransactions} from '@core/metrics/goals';
import {reviewBudget, suggestPlanAdjustments, type BudgetReview, type PlanAdjustment, type ReviewLine} from '@core/metrics/budget-review';
import {normalizeZero} from '@core/metrics/money';
import {addMonths, currentMonth, isMonthKey, monthRange} from '@core/metrics/months';
import {monthlyBalanceChanges, netWorthEvolution} from '@core/metrics/net-worth';
import type {Db} from '@server/db/client';
import {balanceSnapshots, monthlyReports, transactions} from '@server/db/schema';
import {sql} from 'drizzle-orm';
import {z} from 'zod';
import {writeReportFile} from '@server/reports/storage';
import {getBudget, getDebts, getGoals, getOverview} from '@server/services/analytics';
import {getBudgetInsights} from '@server/services/budget-insights';
import {getGains} from '@server/services/gains';
import {loadFinanceData, type FinanceData} from '@server/services/finance-data';
import {getHealthSummary} from '@server/services/health';
import {DateTime} from 'luxon';

const money = new Intl.NumberFormat('fr-FR', {style: 'currency', currency: 'EUR'});
const percent = new Intl.NumberFormat('fr-FR', {style: 'percent', maximumFractionDigits: 1});
const signedMoney = new Intl.NumberFormat('fr-FR', {style: 'currency', currency: 'EUR', maximumFractionDigits: 0, signDisplay: 'exceptZero'});
const signedEur = new Intl.NumberFormat('fr-FR', {style: 'currency', currency: 'EUR', signDisplay: 'exceptZero'});
const eurDelta = (cents: number): string => signedMoney.format(normalizeZero(cents / 100, 0));
const eurSigned = (cents: number | null): string => (cents === null ? '—' : signedEur.format(normalizeZero(cents / 100, 2)));
const eur = (cents: number | null): string => (cents === null ? '—' : money.format(normalizeZero(cents / 100, 2)));
const pct = (value: number | null): string => (value === null ? '—' : percent.format(normalizeZero(value * 100, 1) / 100));

const escapeHtml = (text: string): string =>
	text.replace(/[&<>"']/g, (char) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[char] ?? char);

const GOAL_STATUS_TONE: Record<string, string> = {
	passe: 'neutre',
	en_cours: 'bleu',
	futur: 'vert',
};

const progressBar = (ratio: number | null, tone = 'bleu'): string => {
	const clamped = ratio === null ? 0 : Math.max(0, Math.min(100, Math.round(ratio * 100)));
	return `<div class="bar"><div class="bar-fill tone-${tone}" style="width:${clamped}%"></div></div>`;
};

const capitalize = (text: string): string => (text ? `${text.charAt(0).toUpperCase()}${text.slice(1)}` : text);

const GOAL_STATUS_LABEL: Record<string, string> = {
	passe: 'Passé',
	en_cours: 'En cours',
	futur: 'Futur',
};

export interface ReportContent {
	readonly month: string;
	readonly overview: OverviewDto;
	readonly budget: BudgetDto;
	readonly goals: GoalsDto;
	/** Bilan des dépenses du mois, `null` sans budget ni dépense */
	readonly review: BudgetReview | null;
	/** Ajustements du budget type conseillés pour mieux prévoir */
	readonly adjustments: ReadonlyArray<PlanAdjustment>;
	/** Nombre de mois analysés pour les ajustements */
	readonly historyMonths: number;
	readonly debts: DebtsDto;
	/** Tendances du mois, dépenses à prévoir et prélèvements récurrents, calculés par le code */
	readonly insights: BudgetInsightsDto;
	/** Entrées et sorties du mois par rôle (revenus, gains, dépenses, épargne, virements, titres) */
	readonly flows: FlowsByRole;
	/** Flux d'épargne du mois (entrées, sorties, net) : mesure si l'on a mis de côté ou puisé */
	readonly savingsFlows: MonthSavingsFlows;
	/** Gains réellement reçus dans le mois ; `null` pour un mois futur */
	readonly gains: MonthGainsDto | null;
	/** Variation du total des soldes bruts sur le mois ; `null` sans mois précédent */
	readonly balanceChangeCents: number | null;
	/** Date des chiffres de situation (fin du mois pour un rapport d'un mois passé) */
	readonly asOf: string;
	readonly generatedAt: string;
}

const VERDICT_TEXT: Record<BudgetReview['verdict'], {label: string; tone: string}> = {
	depassement: {label: 'Dépassement', tone: 'rouge'},
	dans_le_budget: {label: 'Budget tenu', tone: 'vert'},
	economies: {label: 'Économies', tone: 'vert'},
};

const LOAN_VERDICT_TEXT: Record<string, string> = {
	rembourser: 'Rembourser par anticipation',
	conserver: 'Conserver',
	precaution_dabord: "Précaution d'abord",
	taux_inconnu: 'Taux à saisir',
	solde: 'Soldé',
};

/** Bilan : verdict, postes en dépassement et en économie, puis pistes pour mieux prévoir, toutes calculées par le code. */
const renderReview = (review: BudgetReview | null, adjustments: ReadonlyArray<PlanAdjustment>, historyMonths: number): string => {
	if (!review || (review.plannedSpendingCents === 0 && review.actualSpendingCents === 0)) {
		return '<h2>Bilan du mois</h2><p class="muted">Pas de budget prévu ni de dépense catégorisée pour ce mois.</p>';
	}
	const verdict = VERDICT_TEXT[review.verdict];
	const headline =
		review.verdict === 'depassement'
			? `Vous avez dépensé <strong>${eurDelta(review.spendingGapCents)}</strong> de plus que prévu (${eur(review.actualSpendingCents)} pour ${eur(review.plannedSpendingCents)} prévus).`
			: review.verdict === 'economies'
				? `Vous avez dépensé <strong>${eur(-review.spendingGapCents)}</strong> de moins que prévu (${eur(review.actualSpendingCents)} pour ${eur(review.plannedSpendingCents)} prévus) : pensez à placer cette somme.`
				: `Dépenses conformes au prévu : ${eur(review.actualSpendingCents)} pour ${eur(review.plannedSpendingCents)} prévus (${eurDelta(review.spendingGapCents)}).`;
	const gapRows = (gaps: BudgetReview['overruns']): string =>
		gaps
			.map(
				(gap) =>
					`<tr><td>${escapeHtml(gap.categoryName)}${gap.unplanned ? ' <span class="tag">non prévu</span>' : ''}</td><td class="num">${eur(gap.plannedCents)}</td><td class="num">${eur(gap.actualCents)}</td><td class="num ${gap.gapCents > 0 ? 'neg' : 'pos'}">${eurDelta(gap.gapCents)}</td></tr>`
			)
			.join('');
	const table = (title: string, gaps: BudgetReview['overruns']): string =>
		gaps.length ? `<h3>${title}</h3><table><thead><tr><th>Catégorie</th><th class="num">Prévu</th><th class="num">Réalisé</th><th class="num">Écart</th></tr></thead><tbody>${gapRows(gaps)}</tbody></table>` : '';
	const tips: Array<string> = [];
	const unplanned = review.overruns.filter((gap) => gap.unplanned);
	if (unplanned.length) {
		tips.push(`Prévoyez une ligne pour ${unplanned.map((gap) => `<strong>${escapeHtml(gap.categoryName)}</strong> (${eur(gap.actualCents)} ce mois)`).join(', ')} : ces dépenses n'étaient pas budgétées.`);
	}
	for (const adjustment of adjustments) {
		const direction = adjustment.averageActualCents > adjustment.currentPlannedCents ? 'au-dessus' : 'en dessous';
		tips.push(
			`<strong>${escapeHtml(adjustment.categoryName)}</strong> : passez le prévu de ${eur(adjustment.currentPlannedCents)} à <strong>${eur(adjustment.suggestedCents)}</strong> (moyenne réelle ${eur(adjustment.averageActualCents)}, ${direction} du prévu ${adjustment.consistentMonths} mois sur ${adjustment.months}).`
		);
	}
	if (review.plannedSavingsCents > 0 && review.actualSavingsCents < review.plannedSavingsCents) {
		tips.push(`Épargne versée ${eur(review.actualSavingsCents)} pour ${eur(review.plannedSavingsCents)} prévus : programmez un virement automatique en début de mois.`);
	}
	if (review.verdict === 'economies') {
		tips.push(`Les ${eur(-review.spendingGapCents)} non dépensés peuvent rejoindre votre épargne de précaution ou vos projets.`);
	}
	return `<section class="section"><h2>Bilan du mois <span class="badge health-${verdict.tone}">${verdict.label}</span></h2>
<p>${headline}</p>
<p class="muted">Précision de la prévision : <strong>${pct(review.forecastAccuracy)}</strong> (1 − somme des écarts par catégorie ÷ dépenses prévues ; un dépassement compensé ailleurs reste une erreur de prévision).</p>
${table('Postes en dépassement', review.overruns)}
${table('Postes sous le prévu', review.underruns)}
<h3>Pour faire mieux</h3>
${tips.length ? `<ul>${tips.map((tip) => `<li>${tip}</li>`).join('')}</ul>` : `<p class="muted">Aucun poste régulièrement mal prévu sur les ${historyMonths} derniers mois : votre budget type est bien calibré.</p>`}
${adjustments.length ? '<p class="muted">Les ajustements se font dans Budget → budget type ; ils comparent la moyenne réelle des derniers mois au prévu actuel (écart d\'au moins 20 € et 15 %, dans le même sens au moins 2 mois sur 3).</p>' : ''}</section>`;
};

const monthName = (month: string): string => DateTime.fromISO(`${month}-01`).setLocale('fr').toFormat('LLLL yyyy');
const nameOf = (name: string | null): string => escapeHtml(name ?? 'Dépenses à catégoriser');

/** Ce qui va et ce qui ne va pas : postes du mois comparés à leur moyenne des 12 mois précédents. */
const renderTrends = (insights: BudgetInsightsDto): string => {
	const rise = insights.trends.filter((t) => t.kind !== 'baisse');
	const fall = insights.trends.filter((t) => t.kind === 'baisse');
	if (!insights.referenceMonths) {
		return '';
	}
	const row = (t: BudgetInsightsDto['trends'][number]): string =>
		`<li><strong>${nameOf(t.categoryName)}</strong> : ${eur(t.currentCents)} ce mois pour ${eur(t.averageCents)} en moyenne (${eurDelta(t.gapCents)}${t.gapRatio === null ? ', inhabituel' : `, ${pct(t.gapRatio)}`})</li>`;
	return `<section class="section"><h2>Ce qui va, ce qui ne va pas</h2>
<p class="muted">Comparaison avec la moyenne des ${insights.referenceMonths} mois précédents (écarts d'au moins 30 € et 25 %).</p>
${fall.length ? `<h3 class="health-vert">En baisse</h3><ul>${fall.map(row).join('')}</ul>` : ''}
${rise.length ? `<h3 class="health-rouge">En hausse ou inhabituel</h3><ul>${rise.map(row).join('')}</ul>` : ''}
${!rise.length && !fall.length ? '<p>Aucun poste ne s\'écarte nettement de ses habitudes ce mois-ci.</p>' : ''}</section>`;
};

/** À prévoir : dépenses saisonnières des mois suivants, dépenses ponctuelles prévues, abonnements. */
const renderOutlook = (insights: BudgetInsightsDto): string => {
	const seasons = insights.seasonal.filter((s) => s.items.length);
	const upcoming = insights.planned.filter((p) => !p.past);
	const increases = insights.recurring.filter((r) => r.changeRatio !== null && r.changeRatio > 0);
	const seasonRows = seasons
		.map(
			(s) =>
				`<li><strong>${monthName(s.month)}</strong> : environ ${eur(s.expectedCents)} de dépenses d'habitude ce mois-là (${eurDelta(s.extraCents)} par rapport à un mois ordinaire, ${s.years} années observées), surtout ${s.items
					.slice(0, 3)
					.map((i) => `${nameOf(i.categoryName)} ${eurDelta(i.extraCents)}`)
					.join(', ')}</li>`
		)
		.join('');
	const plannedRows = upcoming
		.map((p) => `<tr><td>${escapeHtml(p.name)}</td><td>${monthName(p.month)}</td><td class="num">${eur(p.amountCents)}</td><td class="num">${eur(p.monthlyProvisionCents)} × ${p.monthsLeft}</td></tr>`)
		.join('');
	return `<section class="section"><h2>À prévoir</h2>
${seasonRows ? `<h3>Dépenses saisonnières</h3><ul>${seasonRows}</ul>` : '<p class="muted">Pas de dépense saisonnière marquée dans les 3 prochains mois (au moins 2 années d\'historique nécessaires).</p>'}
${plannedRows ? `<h3>Dépenses prévues</h3><p>À mettre de côté ce mois-ci : <strong>${eur(insights.provisionMonthlyCents)}</strong>.</p><table><thead><tr><th>Dépense</th><th>Mois</th><th class="num">Montant</th><th class="num">Provision</th></tr></thead><tbody>${plannedRows}</tbody></table>` : '<p class="muted">Aucune dépense ponctuelle prévue : ajoutez vos projets (voyage, cadeaux, travaux) dans Budget → À prévoir.</p>'}
${insights.recurring.length ? `<h3>Prélèvements récurrents</h3><p>${insights.recurring.length} prélèvements actifs, ${eur(insights.recurringMonthlyCents)} par mois.${increases.length ? ` Hausses de prix : ${increases.map((r) => `${escapeHtml(r.label)} ${eur(r.previousAmountCents)} → ${eur(r.lastAmountCents)}`).join(', ')}.` : ''}</p>` : ''}</section>`;
};

const renderDebts = (debts: DebtsDto): string => {
	const active = debts.loans.filter((loan) => loan.outstandingCents > 0);
	if (!active.length) {
		return '';
	}
	const rows = active
		.map(
			(loan) =>
				`<tr><td>${escapeHtml(loan.name)}</td><td class="num">${eur(loan.outstandingCents)}</td><td class="num">${eur(loan.monthlyPaymentCents)}</td><td class="num">${pct(loan.annualRate)}</td><td>${loan.endMonth ?? '—'}</td><td>${LOAN_VERDICT_TEXT[loan.advice.verdict] ?? loan.advice.verdict}</td></tr>`
		)
		.join('');
	return `<section class="section"><h2>Crédits</h2>
<p>Dette totale ${eur(debts.totalCents)} · mensualités ${eur(debts.monthlyPaymentsCents)}${debts.debtFreeMonth ? ` · sans dette en ${debts.debtFreeMonth}` : ''}.</p>
<table><thead><tr><th>Crédit</th><th class="num">Restant dû</th><th class="num">Mensualité</th><th class="num">Taux</th><th>Fin</th><th>Conseil</th></tr></thead><tbody>${rows}</tbody></table></section>`;
};

const ROLE_LABEL: Record<BudgetRole, string> = {
	revenu: 'Revenus',
	gain: 'Gains (intérêts, dividendes, saveback…)',
	depense: 'Dépenses',
	epargne: 'Épargne (versements, achats et ventes de titres)',
	virement: 'Virements entre vos comptes',
};

/** Entrées et sorties du mois, par rôle : ce qui compte dans le budget, puis ce qui circule entre vos comptes. */
const renderFlows = (flows: FlowsByRole): string => {
	const rows = BUDGET_ROLES.filter((role) => flows[role].inCents !== 0 || flows[role].outCents !== 0)
		.map(
			(role) =>
				`<tr><td>${ROLE_LABEL[role]}</td><td class="num pos">${eur(flows[role].inCents)}</td><td class="num">${eur(flows[role].outCents)}</td><td class="num ${flows[role].inCents - flows[role].outCents >= 0 ? 'pos' : 'neg'}">${eurDelta(flows[role].inCents - flows[role].outCents)}</td></tr>`
		)
		.join('');
	const totalIn = BUDGET_ROLES.reduce((sum, role) => sum + flows[role].inCents, 0);
	const totalOut = BUDGET_ROLES.reduce((sum, role) => sum + flows[role].outCents, 0);
	return `<section class="section"><h2>Entrées et sorties</h2>
${rows ? `<table><thead><tr><th>Nature</th><th class="num">Entrées</th><th class="num">Sorties</th><th class="num">Solde</th></tr></thead><tbody>${rows}<tr class="total-row"><td><strong>Total</strong></td><td class="num"><strong>${eur(totalIn)}</strong></td><td class="num"><strong>${eur(totalOut)}</strong></td><td class="num ${totalIn - totalOut >= 0 ? 'pos' : 'neg'}"><strong>${eurDelta(totalIn - totalOut)}</strong></td></tr></tbody></table>
<p class="muted">Les virements entre vos comptes déplacent votre argent sans l'augmenter ni le réduire ; les achats de titres comptent en épargne (sorties) et les ventes en retraits d'épargne (entrées).</p>` : '<p class="muted">Aucune opération ce mois-ci.</p>'}</section>`;
};

const GAIN_LABEL: Readonly<Record<GainKind, string>> = {
	interets: 'Intérêts',
	dividendes: 'Dividendes',
	saveback: 'Saveback',
	cashback: 'Cashback',
	parrainage: 'Parrainage',
	primes: 'Primes et bonus',
};

/** Gains réellement reçus dans le mois, par nature puis versement par versement, avec leur provenance. */
const renderGains = (gains: MonthGainsDto | null): string => {
	if (!gains || gains.items.length === 0) {
		return '<section class="section"><h2>Gains reçus</h2><p class="muted">Aucun intérêt, dividende ni bonus reçu ce mois-ci.</p></section>';
	}
	const kinds = GAIN_KINDS.filter((kind) => gains.byKind[kind] !== 0)
		.map((kind) => `<span class="pill">${GAIN_LABEL[kind]} <strong>${eur(gains.byKind[kind])}</strong></span>`)
		.join(' ');
	const rows = gains.items
		.map(
			(item) =>
				`<tr><td>${DateTime.fromISO(item.date).setLocale('fr').toFormat('d LLL')}</td><td>${GAIN_LABEL[item.kind]}</td><td>${escapeHtml(item.accountName)} <span class="muted">${escapeHtml(item.institution)}</span></td><td>${escapeHtml(item.label)}</td><td class="num pos">${eur(item.amountCents)}</td></tr>`
		)
		.join('');
	return `<section class="section"><h2>Gains reçus <span class="badge health-vert">${eur(gains.totalCents)}</span></h2>
<p class="pills">${kinds}</p>
<table><thead><tr><th>Date</th><th>Type</th><th>Provenance</th><th>Libellé</th><th class="num">Montant</th></tr></thead><tbody>${rows}</tbody></table>
<p class="muted">Argent versé sur vos comptes sans l'avoir demandé ; les plus-values latentes n'en font pas partie.</p></section>`;
};

/** Bilan à la fin du mois : argent disponible, argent investi, biens, dettes. */
const renderBalanceSheet = (overview: OverviewDto): string => {
	const {availableCents, placedCents, debtsCents, netCents, grossCents} = overview.netWorth;
	const otherCents = grossCents - availableCents - placedCents;
	return `<section class="section"><h2>Bilan : disponible, investi, dettes</h2>
<div class="kpis">
<div class="kpi kpi-bleu"><span>Disponible</span><strong>${eur(availableCents)}</strong></div>
<div class="kpi kpi-vert"><span>Investi</span><strong>${eur(placedCents)}</strong></div>
${otherCents > 0 ? `<div class="kpi"><span>Biens</span><strong>${eur(otherCents)}</strong></div>` : ''}
<div class="kpi kpi-rouge"><span>Dettes</span><strong>${eur(debtsCents)}</strong></div>
<div class="kpi kpi-bleu"><span>Patrimoine net</span><strong>${eur(netCents)}</strong></div>
</div></section>`;
};

/** Synthèse des flux d'épargne du mois : entrées, sorties et épargne nette (mis de côté ou puisé). */
const renderSavingsFlows = (savings: MonthSavingsFlows): string => {
	const summary =
		savings.netCents > 0
			? `Vous avez mis <strong>${eur(savings.netCents)}</strong> de côté ce mois-ci (net des retraits).`
			: savings.netCents < 0
				? `Vous avez puisé <strong>${eur(-savings.netCents)}</strong> dans votre épargne ce mois-ci.`
				: 'Aucun mouvement net sur votre épargne et vos placements ce mois-ci.';
	return `<section class="section"><h2>Épargne du mois</h2>
<div class="kpis">
<div class="kpi kpi-vert"><span>Entrées d'épargne</span><strong>${eur(savings.inCents)}</strong></div>
<div class="kpi kpi-orange"><span>Sorties d'épargne</span><strong>${eur(savings.outCents)}</strong></div>
<div class="kpi ${savings.netCents >= 0 ? 'kpi-vert' : 'kpi-rouge'}"><span>Épargne nette</span><strong>${eurDelta(savings.netCents)}</strong></div>
</div>
<p class="muted">${summary} Inclut les versements et retraits sur livrets et placements, ainsi que les achats et ventes de titres (hors intérêts et dividendes).</p></section>`;
};

/** Rend le rapport en une page HTML autonome (consultable hors de l'application). */
export const renderReportHtml = ({
	month,
	overview,
	budget,
	goals,
	review,
	adjustments,
	historyMonths,
	debts,
	insights,
	flows,
	savingsFlows,
	gains,
	balanceChangeCents,
	asOf,
	generatedAt,
}: ReportContent): string => {
	const formattedMonth = capitalize(DateTime.fromISO(`${month}-01`).setLocale('fr').toFormat('LLLL yyyy'));
	const title = `Rapport mensuel · ${formattedMonth}`;
	const reachedThisMonth = goals.goals.filter((goal) => goal.status === 'passe' && goal.targetDate.slice(0, 7) === month);
	const isPastGoal = (goal: GoalsDto['goals'][number]): boolean =>
		goal.status === 'passe' || goal.targetDate.slice(0, 7) < month;
	const renderGoalRow = (goal: GoalsDto['goals'][number]): string => {
		const tone =
			goal.status === 'futur' && (goal.coverage ?? 0) < 0.999 && goal.requiredMonthlyCents ? 'orange' : (GOAL_STATUS_TONE[goal.status] ?? 'neutre');
		return `<tr><td><strong>${escapeHtml(goal.name)}</strong></td><td><span class="pill">${goal.savingsSource === 'patrimoine' ? 'Patrimoine' : 'Projets'}</span></td><td class="num">${eur(goal.targetCents)}</td><td class="num">${goal.linkedTransactionCount > 0 ? eur(goal.spentCents) : '—'}</td><td>${escapeHtml(goal.targetDate.slice(0, 7))}</td><td class="prog-cell">${progressBar(goal.progress, tone)}<span>${pct(goal.progress)}</span></td><td class="num">${eur(goal.requiredMonthlyCents)}</td><td><span class="badge health-${tone}">${GOAL_STATUS_LABEL[goal.status] ?? goal.status}</span></td></tr>`;
	};
	const activeGoalRows = goals.goals.filter((goal) => !isPastGoal(goal)).map(renderGoalRow).join('');
	const pastGoals = goals.goals.filter((goal) => isPastGoal(goal) && goal.targetDate.slice(0, 7) !== month);
	const pastGoalRows = pastGoals.map(renderGoalRow).join('');
	const spendingLines = budget.lines.filter((line) => line.group === 'besoins' || line.group === 'envies' || line.group === 'remboursements');
	const maxSpending = Math.max(1, ...spendingLines.map((line) => Math.max(line.plannedCents, line.actualCents)));
	const formatBudgetLines = (lines: BudgetDto['lines'], showBar = false): string =>
		lines
			.filter((line) => line.plannedCents > 0 || line.actualCents > 0)
			.map((line) => {
				const bar = showBar ? `<div class="mini-bar">${progressBar(line.actualCents / maxSpending, line.gapCents > 0 ? 'orange' : 'bleu')}</div>` : '';
				return `<tr><td>${escapeHtml(line.categoryName)}${bar}</td><td class="num">${eur(line.plannedCents)}</td><td class="num">${eur(line.actualCents)}</td><td class="num ${line.gapCents > 0 ? 'neg' : line.gapCents < 0 ? 'pos' : ''}">${eurDelta(line.gapCents)}</td></tr>`;
			})
			.join('');
	const spendingRows = formatBudgetLines(spendingLines, true);
	const savingsRows = formatBudgetLines(budget.lines.filter((line) => line.group === 'epargne'));
	return `<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<style>
:root{--bg:#f5f7fb;--card:#ffffff;--border:#e6eaf2;--text:#161b26;--muted:#647084;--vert:#15803d;--vert-bg:#ecfdf3;--orange:#b45309;--orange-bg:#fffbeb;--rouge:#b91c1c;--rouge-bg:#fef2f2;--bleu:#2563eb}
*{box-sizing:border-box}
body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:940px;margin:0 auto;padding:24px 16px 40px;background:var(--bg);color:var(--text);line-height:1.5}
.hero{background:linear-gradient(135deg,#0f172a 0%,#1e3a8a 100%);color:#fff;border-radius:16px;padding:24px 26px;margin-bottom:18px;box-shadow:0 8px 24px rgba(15,23,42,.12)}
.hero h1{font-size:1.55rem;margin:0 0 6px;font-weight:700;letter-spacing:-.01em}
.hero-meta{font-size:.86rem;color:rgba(255,255,255,.82);display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center}
.hero .badge{background:rgba(255,255,255,.14);border-color:rgba(255,255,255,.3);color:#fff}
.section{background:var(--card);border:1px solid var(--border);border-radius:14px;padding:18px 20px;margin-bottom:16px;box-shadow:0 1px 3px rgba(15,23,42,.04)}
h2{font-size:1.08rem;margin:0 0 14px;padding-bottom:8px;border-bottom:1px solid var(--border);display:flex;align-items:center;gap:8px;flex-wrap:wrap}
h3{font-size:.95rem;margin:16px 0 8px;color:#334155}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px}
.kpi{background:#fafbfe;border:1px solid var(--border);border-left:3px solid #94a3b8;border-radius:10px;padding:12px 14px}
.kpi-vert{border-left-color:var(--vert)}.kpi-orange{border-left-color:var(--orange)}.kpi-rouge{border-left-color:var(--rouge)}.kpi-bleu{border-left-color:var(--bleu)}
.kpi span{display:block;color:var(--muted);font-size:.8rem;margin-bottom:2px}.kpi strong{font-size:1.25rem;font-variant-numeric:tabular-nums}
table{width:100%;border-collapse:collapse;font-size:.9rem;font-variant-numeric:tabular-nums}
td,th{text-align:left;padding:8px 8px;border-bottom:1px solid #f1f4f9;vertical-align:middle}
th{color:var(--muted);font-weight:600;font-size:.78rem;text-transform:uppercase;letter-spacing:.03em;background:#f8fafc}
tbody tr:hover{background:#fafbfe}.total-row td{border-top:2px solid var(--border);background:#f8fafc}
.num{text-align:right;white-space:nowrap}.pos{color:var(--vert);font-weight:600}.neg{color:var(--rouge);font-weight:600}
.muted{color:var(--muted);font-size:.84rem}
.badge{display:inline-block;font-size:.76rem;font-weight:600;border:1px solid currentColor;border-radius:999px;padding:2px 9px}
.pill{display:inline-block;font-size:.78rem;background:#f1f5f9;color:#334155;border-radius:999px;padding:2px 9px}
.pills{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 12px}
.tag{font-size:.72rem;background:var(--orange-bg);color:var(--orange);border-radius:4px;padding:1px 5px;font-weight:600}
.health-vert{color:var(--vert);background:var(--vert-bg);border-color:#bbf7d0}.health-orange{color:var(--orange);background:var(--orange-bg);border-color:#fde68a}.health-rouge{color:var(--rouge);background:var(--rouge-bg);border-color:#fecaca}.health-neutre{color:var(--muted);background:#f1f5f9;border-color:#e2e8f0}
.callout-success{background:var(--vert-bg);border:1px solid #a7f3d0;border-radius:10px;padding:10px 14px;margin:0 0 14px;color:#065f46;font-size:.9rem}
.prog-cell{min-width:110px;display:flex;align-items:center;gap:8px}.prog-cell span{font-size:.82rem;color:var(--muted);white-space:nowrap}
.bar{flex:1;height:7px;background:#e2e8f0;border-radius:999px;overflow:hidden;min-width:54px}
.bar-fill{height:100%;border-radius:999px}.tone-vert{background:var(--vert)}.tone-orange{background:var(--orange)}.tone-rouge{background:var(--rouge)}.tone-bleu{background:var(--bleu)}.tone-neutre{background:#94a3b8}
.mini-bar{margin-top:4px;max-width:180px}
ul{margin:6px 0 0;padding-left:18px}li{margin:4px 0}
.footer-note{text-align:center;margin-top:16px}
@media print{body{background:#fff;padding:0}.hero{background:#0f172a;color:#fff;box-shadow:none}.section{box-shadow:none;break-inside:avoid}}
</style></head><body>
<header class="hero">
<h1>${title}</h1>
<div class="hero-meta">
<span>Calculé le ${DateTime.fromISO(generatedAt).setLocale('fr').toFormat('d LLLL yyyy')}</span>
<span>·</span>
<span>Situation au ${DateTime.fromISO(asOf).setLocale('fr').toFormat('d LLLL yyyy')}</span>
<span>·</span>
<span>Dernières données : ${overview.lastDataDate ?? '—'}</span>
</div>
</header>
<section class="section"><h2>Situation</h2>
<div class="kpis">
<div class="kpi kpi-bleu"><span>Patrimoine net</span><strong>${eur(overview.netWorth.netCents)}</strong></div>
<div class="kpi"><span>Patrimoine brut</span><strong>${eur(overview.netWorth.grossCents)}</strong></div>
<div class="kpi ${balanceChangeCents === null ? '' : balanceChangeCents >= 0 ? 'kpi-vert' : 'kpi-rouge'}"><span>Variation du patrimoine brut</span><strong>${eurSigned(balanceChangeCents)}</strong></div>
<div class="kpi ${overview.savingsRate12m !== null && overview.savingsRate12m >= 0.15 ? 'kpi-vert' : 'kpi-orange'}"><span>Taux d'épargne (12 mois)</span><strong>${pct(overview.savingsRate12m)}</strong></div>
<div class="kpi"><span>Épargne de précaution</span><strong>${overview.emergency.months === null ? '—' : `${normalizeZero(overview.emergency.months, 1).toFixed(1)} mois`}</strong></div>
<div class="kpi kpi-bleu"><span>Indépendance financière</span><strong>${pct(overview.fi.progress)}</strong></div>
</div></section>
${renderBalanceSheet(overview)}
${renderSavingsFlows(savingsFlows)}
${renderFlows(flows)}
${renderGains(gains)}
${renderTrends(insights)}
${renderReview(review, adjustments, historyMonths)}
${renderOutlook(insights)}
<section class="section"><h2>Budget du mois</h2>
<p>Revenus <strong>${eur(budget.incomeCents)}</strong> · dépenses <strong>${eur(budget.expensesCents)}</strong> · épargne <strong class="${budget.savingsCents >= 0 ? 'pos' : 'neg'}">${eur(budget.savingsCents)}</strong> (${pct(budget.savingsRate)}).</p>
<p class="muted">Les virements entre vos comptes, les achats/ventes de titres et les versements d'épargne sont exclus des dépenses.</p>
${spendingRows ? `<h3>Dépenses par catégorie</h3><table><thead><tr><th>Catégorie</th><th class="num">Prévu</th><th class="num">Réalisé</th><th class="num">Écart</th></tr></thead><tbody>${spendingRows}</tbody></table>` : '<p class="muted">Pas de dépense catégorisée pour ce mois.</p>'}
${savingsRows ? `<h3>Épargne et investissements</h3><table><thead><tr><th>Poste</th><th class="num">Prévu</th><th class="num">Versé / investi</th><th class="num">Écart</th></tr></thead><tbody>${savingsRows}</tbody></table>` : ''}</section>
${renderDebts(debts)}
<section class="section"><h2>Mes projets</h2>
${reachedThisMonth.length ? `<div class="callout-success"><strong>✓ Projets atteints ce mois-ci :</strong> ${reachedThisMonth.map((g) => `<strong>${escapeHtml(g.name)}</strong> (${g.linkedTransactionCount > 0 ? `${eur(g.spentCents)} dépensés / ` : ''}cible ${eur(g.targetCents)})`).join(' · ')}.</div>` : ''}
${activeGoalRows ? `<table><thead><tr><th>Projet</th><th>Épargne</th><th class="num">Cible</th><th class="num">Dépensé</th><th>Échéance</th><th>Progression</th><th class="num">Effort/mois</th><th>Statut</th></tr></thead><tbody>${activeGoalRows}</tbody></table>` : '<p class="muted">Aucun projet en cours à cette échéance.</p>'}
${pastGoalRows ? `<details class="muted" style="margin-top:12px"><summary style="cursor:pointer;font-weight:500">Projets passés ou déjà atteints (${pastGoals.length})</summary><table style="margin-top:8px"><thead><tr><th>Projet</th><th>Épargne</th><th class="num">Cible</th><th class="num">Dépensé</th><th>Échéance</th><th>Progression</th><th class="num">Effort/mois</th><th>Statut</th></tr></thead><tbody>${pastGoalRows}</tbody></table></details>` : ''}</section>
<p class="muted footer-note">Ce rapport propose des pistes, pas un conseil financier réglementé ; vérifiez la fiscalité selon votre situation.</p>
</body></html>`;
};

/** Nombre de mois écoulés analysés pour proposer des ajustements du budget type. */
const ADJUSTMENT_HISTORY_MONTHS = 6;

const reviewLinesOf = (budget: BudgetDto): Array<ReviewLine> =>
	budget.lines.map((line) => ({
		categoryId: line.categoryId,
		categoryName: line.categoryName,
		group: line.group,
		plannedCents: line.plannedCents,
		actualCents: line.actualCents,
	}));

/**
 * Bilan du mois et pistes pour mieux prévoir : historique des 6 derniers mois réalisés jusqu'au mois du rapport,
 * comparé au prévu qui s'appliquera le mois prochain (budget type, ou sa personnalisation), celui que l'on peut encore ajuster.
 */
const budgetReviewOf = (data: FinanceData, month: string, budget: BudgetDto, today: DateTime) => {
	const review = budget.source === 'aucune' ? null : reviewBudget(reviewLinesOf(budget));
	const history = monthRange(addMonths(month, -(ADJUSTMENT_HISTORY_MONTHS - 1)), month)
		.map((key) => (key === month ? budget : getBudget(data, key, today)))
		.filter((monthBudget) => monthBudget.source !== 'aucune')
		.map((monthBudget) => ({month: monthBudget.month, lines: reviewLinesOf(monthBudget)}));
	const nextPlan = getBudget(data, addMonths(currentMonth(today), 1), today).lines.filter((line) => line.group !== 'revenus');
	const adjustments = suggestPlanAdjustments({history, currentPlan: new Map(nextPlan.map((line) => [line.categoryId, line.plannedCents]))});
	return {review, adjustments, historyMonths: history.length};
};

/** Ensembles de comptes et catégories nécessaires au calcul des flux d'épargne réels. */
const savingsContextOf = (data: FinanceData) => ({
	savingsAccountIds: new Set(
		data.accounts
			.filter((a) => a.assetClass !== 'comptes_courants' && !NON_INVESTED_ASSET_CLASSES.includes(a.assetClass))
			.map((a) => a.id)
	),
	currentAccountIds: new Set(data.accounts.filter((a) => a.assetClass === 'comptes_courants').map((a) => a.id)),
	savingsCategoryIds: new Set(data.categories.filter((c) => c.group === 'epargne').map((c) => c.id)),
});

/** Contenu calculé du rapport d'un mois (100 % déterministe, aucun appel à l'assistant). */
const buildReportContent = (db: Db, reportMonth: string, today: DateTime): ReportContent => {
	const endOfMonth = DateTime.fromISO(`${reportMonth}-01`).endOf('month').startOf('day');
	const asOf = endOfMonth < today ? endOfMonth : today;
	const data = loadFinanceData(db);
	const budget = getBudget(data, reportMonth, today);
	const healthSummary = getHealthSummary(db, asOf);
	const {review, adjustments, historyMonths} = budgetReviewOf(data, reportMonth, budget, today);
	const groupOf = new Map(data.categories.map((c) => [c.id, c.group]));
	const savingsContext = savingsContextOf(data);
	const balanceChangeCents =
		monthlyBalanceChanges(
			netWorthEvolution({
				accounts: data.accounts,
				balances: data.balances,
				debts: data.debts,
				months: [addMonths(reportMonth, -1), reportMonth],
			})
		)[1]?.changeCents ?? null;
	return {
		month: reportMonth,
		overview: getOverview(data, asOf, healthSummary),
		budget,
		goals: getGoals(data, asOf),
		review,
		adjustments,
		historyMonths,
		debts: getDebts(data, asOf),
		insights: getBudgetInsights(data, reportMonth, today),
		gains: getGains(db, Number(reportMonth.slice(0, 4)), today).months.find((m) => m.month === reportMonth) ?? null,
		balanceChangeCents,
		flows: monthFlowsByRole(data.transactions, reportMonth, (id) => (id === null ? null : (groupOf.get(id) ?? null))),
		savingsFlows: monthSavingsFlows({transactions: data.transactions, month: reportMonth, ...savingsContext}),
		asOf: asOf.toISODate() ?? '',
		generatedAt: today.toISODate() ?? '',
	};
};

export const reportMonthSchema = z.string().refine(isMonthKey, 'Mois attendu au format AAAA-MM');

/** Rapport d'un mois, toujours disponible : recalculé à chaque lecture avec les données à jour. */
export const getMonthlyReport = (db: Db, rawMonth: string, today: DateTime = DateTime.now()): MonthlyReportDto => {
	const month = reportMonthSchema.parse(rawMonth);
	return {
		month,
		html: renderReportHtml(buildReportContent(db, month, today)),
	};
};

/**
 * Tous les mois qui ont un rapport : du premier mois avec des données (opérations ou soldes) au mois en cours,
 * du plus récent au plus ancien, avec revenus, entrées, sorties, total des soldes et variation mensuelle.
 */
export const listMonthlyReports = (db: Db, today: DateTime = DateTime.now()): Array<MonthlyReportItemDto> => {
	const first = [
		db.select({month: sql<string | null>`min(substr(${transactions.date}, 1, 7))`}).from(transactions).get()?.month ?? null,
		db.select({month: sql<string | null>`min(substr(${balanceSnapshots.date}, 1, 7))`}).from(balanceSnapshots).get()?.month ?? null,
	]
		.filter((month): month is string => month !== null)
		.sort((a, b) => a.localeCompare(b))[0];
	if (!first) {
		return [];
	}
	const current = currentMonth(today);
	const data = loadFinanceData(db);
	const groupOf = new Map(data.categories.map((c) => [c.id, c.group]));
	const savingsContext = savingsContextOf(data);
	const spentByGoal = summarizeGoalTransactions(data.transactions);
	// Un mois de plus en tête : la variation du premier mois se mesure depuis la fin du mois précédent
	const changes = new Map(
		monthlyBalanceChanges(
			netWorthEvolution({accounts: data.accounts, balances: data.balances, debts: data.debts, months: monthRange(addMonths(first, -1), current)})
		).map((change) => [change.month, change])
	);
	return monthRange(first, current)
		.reverse()
		.map((month) => {
			const change = changes.get(month);
			const budget = computeMonthlyBudget(data.transactions, month, savingsContext.savingsCategoryIds);
			const flows = monthFlowsByRole(data.transactions, month, (id) => (id === null ? null : (groupOf.get(id) ?? null)));
			const savings = monthSavingsFlows({transactions: data.transactions, month, ...savingsContext});
			const inflowsCents = BUDGET_ROLES.reduce((sum, role) => sum + flows[role].inCents, 0);
			const outflowsCents = BUDGET_ROLES.reduce((sum, role) => sum + flows[role].outCents, 0);
			return {
				month,
				current: month === current,
				incomeCents: budget.incomeCents,
				inflowsCents,
				outflowsCents,
				netFlowCents: inflowsCents - outflowsCents,
				savingsInCents: savings.inCents,
				savingsOutCents: savings.outCents,
				savingsNetCents: savings.netCents,
				balanceChangeCents: change?.changeCents ?? null,
				reachedGoals: data.goals
					.filter((goal) => goal.targetDate.slice(0, 7) === month && month < current)
					.map((goal) => ({
						id: goal.id,
						name: goal.name,
						targetCents: goal.targetCents,
						spentCents: spentByGoal.get(goal.id)?.spentCents ?? 0,
					})),
			};
		});
};

/**
 * Calcule et archive le rapport HTML d'un mois (par défaut le mois écoulé, tâche du 1er) dans SQLite et dans
 * `data/reports/AAAA-MM.html`, sans aucun appel à l'assistant.
 */
export const generateMonthlyReport = async (
	db: Db,
	{month, today = DateTime.now()}: {month?: string; today?: DateTime} = {}
): Promise<{month: string}> => {
	const reportMonth = month ?? addMonths(currentMonth(today), -1);
	const content = buildReportContent(db, reportMonth, today);
	const html = renderReportHtml(content);
	const verdict = content.review?.verdict ?? null;
	const spendingGapCents = content.review?.spendingGapCents ?? null;
	db.insert(monthlyReports)
		.values({month: reportMonth, html, advice: null, verdict, spendingGapCents})
		.onConflictDoUpdate({target: monthlyReports.month, set: {html, advice: null, verdict, spendingGapCents, createdAt: new Date().toISOString()}})
		.run();
	writeReportFile(reportMonth, html);
	return {month: reportMonth};
};
