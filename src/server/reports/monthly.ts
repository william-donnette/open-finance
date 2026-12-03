import 'server-only';
import type {BudgetDto, GoalsDto, OverviewDto} from '@core/interfaces/api';
import {normalizeZero} from '@core/metrics/money';
import {addMonths, currentMonth} from '@core/metrics/months';
import {askOnce, getLlmProvider} from '@server/advisor/chat';
import type {Db} from '@server/db/client';
import {monthlyReports} from '@server/db/schema';
import {DATA_DIR} from '@server/env';
import {getBudget, getGoals, getOverview} from '@server/services/analytics';
import {loadFinanceData} from '@server/services/finance-data';
import {getDataHealth, openAlertCounts} from '@server/services/health';
import {mkdirSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {DateTime} from 'luxon';

const money = new Intl.NumberFormat('fr-FR', {style: 'currency', currency: 'EUR'});
const percent = new Intl.NumberFormat('fr-FR', {style: 'percent', maximumFractionDigits: 1});
const eur = (cents: number | null): string => (cents === null ? '—' : money.format(normalizeZero(cents / 100, 2)));
const pct = (value: number | null): string => (value === null ? '—' : percent.format(normalizeZero(value * 100, 1) / 100));

const escapeHtml = (text: string): string =>
	text.replace(/[&<>"']/g, (char) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[char] ?? char);

const HEADING_RE = /^#{1,4} /;
const LIST_ITEM_RE = /^(?:[-*]|\d+\.) /;

/** Markdown minimal de l'assistant (titres, gras, listes, paragraphes) vers HTML échappé (expressions linéaires). */
const markdownToHtml = (markdown: string): string =>
	escapeHtml(markdown)
		.split(/\n{2,}/)
		.map((block) => {
			const html = block.replaceAll(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
			if (HEADING_RE.test(html)) {
				return `<h3>${html.replace(HEADING_RE, '')}</h3>`;
			}
			const lines = html
				.split('\n')
				.map((line) => line.trim())
				.filter(Boolean);
			if (lines.some((line) => LIST_ITEM_RE.test(line))) {
				return `<ul>${lines.map((line) => `<li>${line.replace(LIST_ITEM_RE, '')}</li>`).join('')}</ul>`;
			}
			return `<p>${html.replaceAll('\n', '<br>')}</p>`;
		})
		.join('\n');

const GOAL_STATUS_LABEL: Record<string, string> = {
	atteint: 'Atteint',
	a_l_heure: "À l'heure",
	en_retard: 'En retard',
	echeance_depassee: 'Échéance dépassée',
	cible_inconnue: 'Cible à préciser',
	inactif: 'Inactif',
};

export interface ReportContent {
	readonly month: string;
	readonly overview: OverviewDto;
	readonly budget: BudgetDto;
	readonly goals: GoalsDto;
	readonly healthLevel: string;
	readonly alerts: ReadonlyArray<string>;
	readonly advice: string | null;
}

/** Rend le rapport en une page HTML autonome (consultable hors de l'application). */
export const renderReportHtml = ({month, overview, budget, goals, healthLevel, alerts, advice}: ReportContent): string => {
	const title = `Rapport mensuel ${DateTime.fromISO(`${month}-01`).setLocale('fr').toFormat('LLLL yyyy')}`;
	const goalRows = goals.goals
		.map(
			(goal) =>
				`<tr><td>${escapeHtml(goal.name)}</td><td>${eur(goal.targetCents)}</td><td>${escapeHtml(goal.targetDate.slice(0, 7))}</td><td>${pct(goal.progress)}</td><td>${eur(goal.requiredMonthlyCents)}</td><td>${GOAL_STATUS_LABEL[goal.status] ?? goal.status}</td></tr>`
		)
		.join('');
	const budgetRows = budget.lines
		.filter((line) => line.group !== 'revenus')
		.map((line) => `<tr><td>${escapeHtml(line.categoryName)}</td><td>${eur(line.plannedCents)}</td><td>${eur(line.actualCents)}</td><td>${eur(line.gapCents)}</td></tr>`)
		.join('');
	return `<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<style>
body{font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:860px;margin:24px auto;padding:0 16px;color:#1f2329;line-height:1.5}
h1{font-size:1.6rem;margin-bottom:4px}h2{font-size:1.15rem;margin-top:28px;border-bottom:1px solid #e5e6eb;padding-bottom:4px}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px}
.kpi{border:1px solid #e5e6eb;border-radius:8px;padding:12px}.kpi span{display:block;color:#646a73;font-size:.85rem}.kpi strong{font-size:1.25rem}
table{width:100%;border-collapse:collapse;font-size:.92rem}td,th{text-align:left;padding:6px 8px;border-bottom:1px solid #f0f1f5}th{color:#646a73;font-weight:500}
.muted{color:#646a73;font-size:.85rem}.health-vert{color:#2e7d32}.health-orange{color:#b26a00}.health-rouge{color:#c62828}
</style></head><body>
<h1>${title}</h1>
<p class="muted">Généré le ${DateTime.now().setLocale('fr').toFormat('d LLLL yyyy')} · données au ${overview.lastDataDate ?? '—'} · santé des données : <strong class="health-${healthLevel}">${healthLevel}</strong></p>
<h2>Situation</h2>
<div class="kpis">
<div class="kpi"><span>Patrimoine net</span><strong>${eur(overview.netWorth.netCents)}</strong></div>
<div class="kpi"><span>Patrimoine brut</span><strong>${eur(overview.netWorth.grossCents)}</strong></div>
<div class="kpi"><span>Dettes</span><strong>${eur(overview.netWorth.debtsCents)}</strong></div>
<div class="kpi"><span>Taux d'épargne (12 mois)</span><strong>${pct(overview.savingsRate12m)}</strong></div>
<div class="kpi"><span>Épargne de précaution</span><strong>${overview.emergency.months === null ? '—' : `${normalizeZero(overview.emergency.months, 1).toFixed(1)} mois`}</strong></div>
<div class="kpi"><span>Indépendance financière</span><strong>${pct(overview.fi.progress)}</strong></div>
</div>
<h2>Budget du mois</h2>
<p>Revenus ${eur(budget.incomeCents)} · dépenses ${eur(budget.expensesCents)} · épargne ${eur(budget.savingsCents)} (${pct(budget.savingsRate)}).</p>
${budgetRows ? `<table><thead><tr><th>Catégorie</th><th>Prévu</th><th>Réalisé</th><th>Écart</th></tr></thead><tbody>${budgetRows}</tbody></table>` : '<p class="muted">Pas de détail par catégorie pour ce mois.</p>'}
<h2>Objectifs</h2>
${goalRows ? `<table><thead><tr><th>Objectif</th><th>Cible</th><th>Échéance</th><th>Progression</th><th>Effort/mois</th><th>Statut</th></tr></thead><tbody>${goalRows}</tbody></table>` : '<p class="muted">Aucun objectif.</p>'}
<h2>Conseils de l'assistant</h2>
${advice ? markdownToHtml(advice) : "<p class=\"muted\">L'assistant n'était pas disponible lors de la génération ; les actions calculées sont visibles sur le tableau de bord.</p>"}
${alerts.length ? `<h2>Points d'attention sur les données</h2><ul>${alerts.map((a) => `<li>${escapeHtml(a)}</li>`).join('')}</ul>` : ''}
<p class="muted">Ce rapport propose des pistes, pas un conseil financier réglementé ; vérifiez la fiscalité selon votre situation.</p>
</body></html>`;
};

/**
 * Génère le rapport d'un mois (par défaut le mois écoulé, pour la tâche du 1er) et l'enregistre en base
 * et dans `data/reports/AAAA-MM.html`.
 */
export const generateMonthlyReport = async (
	db: Db,
	{month, today = DateTime.now()}: {month?: string; today?: DateTime} = {}
): Promise<{month: string; advice: string | null}> => {
	const reportMonth = month ?? addMonths(currentMonth(today), -1);
	const data = loadFinanceData(db);
	const overview = getOverview(data, today, openAlertCounts(db));
	const budget = getBudget(data, reportMonth, today);
	const goals = getGoals(data, today);
	const health = getDataHealth(db);

	let advice: string | null = null;
	if (await getLlmProvider().isAvailable()) {
		try {
			advice = await askOnce({
				db,
				today,
				prompt: `Rédige le bilan mensuel de ${reportMonth} : appelle get_overview, get_budget (month=${reportMonth}), list_goals et get_data_health, puis donne en Markdown la situation en 3 phrases, l'état des objectifs et 3 à 5 actions concrètes et chiffrées pour le mois qui vient.`,
			});
		} catch (error) {
			console.warn('Conseils du rapport mensuel indisponibles :', error instanceof Error ? error.message : error);
		}
	}

	const html = renderReportHtml({
		month: reportMonth,
		overview,
		budget,
		goals,
		healthLevel: health.level,
		alerts: health.alerts.filter((a) => a.severity !== 'info').slice(0, 10).map((a) => a.message),
		advice,
	});
	db.insert(monthlyReports)
		.values({month: reportMonth, html, advice})
		.onConflictDoUpdate({target: monthlyReports.month, set: {html, advice, createdAt: new Date().toISOString()}})
		.run();
	const directory = path.join(DATA_DIR, 'reports');
	mkdirSync(directory, {recursive: true});
	writeFileSync(path.join(directory, `${reportMonth}.html`), html, 'utf8');
	return {month: reportMonth, advice};
};
