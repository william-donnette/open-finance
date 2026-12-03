import 'server-only';
import type {AlertSeverity} from '@core/interfaces/finance';
import {normalizeZero} from '@core/metrics/money';
import {monthOf, monthRange, type MonthKey} from '@core/metrics/months';
import {classTotalsByMonth} from '@core/metrics/net-worth';
import type {FinanceData} from '@server/services/finance-data';
import {DateTime} from 'luxon';

/** Constat d'un contrôle, transformé en alerte (clé stable : un contrôle relancé ne duplique rien). */
export interface Finding {
	readonly key: string;
	readonly check: string;
	readonly severity: AlertSeverity;
	readonly message: string;
	readonly accountId?: number;
	readonly month?: string;
}

export interface ControlRow {
	readonly kind: string;
	readonly key: string;
	readonly month: string;
	readonly valueCents: number;
}

const euros = (cents: number): string => `${normalizeZero(cents / 100, 2).toFixed(2).replace('.', ',')} €`;
const TOLERANCE_CENTS = 100;

/** Somme des comptes d'une classe = « Total Enregistré » de l'Excel ; « Total » (formule) qui oublie des colonnes. */
export const checkExcelTotals = (data: FinanceData, controls: ReadonlyArray<ControlRow>): Array<Finding> => {
	const totals = classTotalsByMonth({accounts: data.accounts, balances: data.balances.filter((b) => b.source.startsWith('excel:'))});
	const findings: Array<Finding> = [];
	for (const control of controls.filter((c) => c.kind === 'total_enregistre' && c.key !== 'credits')) {
		const sum = totals.get(control.key as never)?.get(control.month) ?? 0;
		if (Math.abs(sum - control.valueCents) > TOLERANCE_CENTS) {
			findings.push({
				key: `excel_total:${control.key}:${control.month}`,
				check: 'excel_total',
				severity: 'warning',
				month: control.month,
				message: `${control.key} ${control.month} : somme des comptes ${euros(sum)} ≠ « Total Enregistré » ${euros(control.valueCents)} (écart ${euros(sum - control.valueCents)}). L'application garde la somme des comptes.`,
			});
		}
		const formula = controls.find((c) => c.kind === 'total_formule' && c.key === control.key && c.month === control.month);
		if (formula && Math.abs(formula.valueCents - control.valueCents) > TOLERANCE_CENTS) {
			findings.push({
				key: `excel_formula:${control.key}:${control.month}`,
				check: 'excel_formula',
				severity: 'info',
				month: control.month,
				message: `${control.key} ${control.month} : la formule « Total » de l'Excel (${euros(formula.valueCents)}) diffère du « Total Enregistré » (${euros(control.valueCents)}) : une colonne est probablement oubliée dans la formule.`,
			});
		}
	}
	const gross = controls.find((c) => c.kind === 'patrimoine_brut');
	if (gross) {
		const sum = [...totals.values()].reduce((total, months) => total + (months.get(gross.month) ?? 0), 0);
		if (Math.abs(sum - gross.valueCents) > TOLERANCE_CENTS) {
			findings.push({
				key: `excel_gross:${gross.month}`,
				check: 'excel_total',
				severity: 'warning',
				month: gross.month,
				message: `Patrimoine brut ${gross.month} : somme des comptes ${euros(sum)} ≠ feuille Patrimoine ${euros(gross.valueCents)}.`,
			});
		}
	}
	return findings;
};

/** Chaque compte actif a un solde pour chaque mois entre son premier et son dernier solde. */
export const checkMissingMonths = (data: FinanceData): Array<Finding> =>
	data.accounts
		.filter((account) => account.active)
		.flatMap((account) => {
			const months = [...new Set(data.balances.filter((b) => b.accountId === account.id).map((b) => monthOf(b.date)))].sort((a, b) => a.localeCompare(b));
			const first = months[0];
			const last = months.at(-1);
			if (!first || !last) {
				return [];
			}
			const missing = monthRange(first, last).filter((month) => !months.includes(month));
			return missing.length === 0
				? []
				: [{
						key: `missing_month:${account.id}`,
						check: 'missing_month',
						severity: 'warning' as const,
						accountId: account.id,
						message: `${account.name} : ${missing.length} mois sans solde (${missing.slice(0, 6).join(', ')}${missing.length > 6 ? '…' : ''}).`,
					}];
		});

/** Valorisation manuelle trop ancienne : 3 mois (placements), 12 mois (voiture, logement). */
export const checkStaleManualValuations = (data: FinanceData, today: DateTime): Array<Finding> =>
	data.accounts
		.filter((account) => account.active && account.manual)
		.flatMap((account) => {
			const last = data.balances
				.filter((b) => b.accountId === account.id)
				.map((b) => b.date)
				.sort((a, b) => a.localeCompare(b))
				.at(-1);
			const limitMonths = account.assetClass === 'bien' ? 12 : 3;
			if (last && DateTime.fromISO(last) >= today.minus({months: limitMonths})) {
				return [];
			}
			return [{
				key: `stale_manual:${account.id}`,
				check: 'stale_manual',
				severity: 'info' as const,
				accountId: account.id,
				message: last
					? `${account.name} : dernière valorisation le ${last}, à mettre à jour (saisie rapide).`
					: `${account.name} : aucune valorisation, à saisir.`,
			}];
		});

/** Dernière synchro réussie d'un connecteur bancaire configuré il y a plus de 3 jours. */
export const checkStaleSync = (lastSuccess: string | null, configured: boolean, today: DateTime, connectorLabel = 'Enable Banking', connectorKey = 'enable_banking'): Array<Finding> => {
	if (!configured) {
		return [];
	}
	if (lastSuccess && DateTime.fromISO(lastSuccess) >= today.minus({days: 3})) {
		return [];
	}
	return [{
		key: `stale_sync:${connectorKey}`,
		check: 'stale_sync',
		severity: 'warning',
		message: lastSuccess ? `Synchro ${connectorLabel} en retard : dernière réussite le ${lastSuccess.slice(0, 10)}.` : `Synchro ${connectorLabel} jamais réussie.`,
	}];
};

/** Consentements bancaires DSP2 (Enable Banking) expirés ou expirant dans les 10 prochains jours. */
export const checkExpiringConnections = (
	connections: ReadonlyArray<{id: number; institutionName: string; status: string; validUntil: string | null}>,
	today: DateTime
): Array<Finding> => {
	const findings: Array<Finding> = [];
	const warningLimit = today.plus({days: 10});
	for (const conn of connections) {
		if (conn.status === 'revoked') {
			continue;
		}
		const expiry = conn.validUntil ? DateTime.fromISO(conn.validUntil) : null;
		if (conn.status === 'expired' || (expiry && expiry.isValid && expiry < today)) {
			findings.push({
				key: `expiring_consent:${conn.id}`,
				check: 'expiring_consent',
				severity: 'error',
				message: `Connexion ${conn.institutionName} expirée : reconnectez la banque dans Comptes ▸ Connexions.`,
			});
		} else if (expiry && expiry.isValid && expiry <= warningLimit) {
			const days = Math.max(0, Math.ceil(expiry.diff(today, 'days').days));
			findings.push({
				key: `expiring_consent:${conn.id}`,
				check: 'expiring_consent',
				severity: 'warning',
				message: `Connexion ${conn.institutionName} : le consentement expire dans ${days} jour(s) (${expiry.toISODate()}).`,
			});
		}
	}
	return findings;
};

/** Variation mensuelle de plus de 50 % sans transaction qui l'explique (12 derniers mois). */
export const checkOutliers = (data: FinanceData, today: DateTime): Array<Finding> => {
	const since = monthOf(today.minus({months: 12}).toISODate() ?? '');
	const findings: Array<Finding> = [];
	for (const account of data.accounts.filter((a) => a.active && a.assetClass !== 'bien')) {
		const byMonth = new Map<MonthKey, number>();
		for (const balance of data.balances.filter((b) => b.accountId === account.id).sort((a, b) => a.date.localeCompare(b.date))) {
			byMonth.set(monthOf(balance.date), balance.valueCents);
		}
		const months = [...byMonth.keys()].sort((a, b) => a.localeCompare(b));
		months.forEach((month, index) => {
			const previousMonth = months[index - 1];
			const previous = previousMonth ? byMonth.get(previousMonth) : undefined;
			const value = byMonth.get(month) ?? 0;
			if (month < since || previous === undefined || previous < 10_000) {
				return;
			}
			const change = (value - previous) / previous;
			const explained = data.transactions.some((t) => t.accountId === account.id && monthOf(t.date) === month);
			if (Math.abs(change) > 0.5 && !explained) {
				findings.push({
					key: `outlier:${account.id}:${month}`,
					check: 'outlier',
					severity: 'info',
					accountId: account.id,
					month,
					message: `${account.name} ${month} : variation de ${Math.round(change * 100)} % (${euros(previous)} → ${euros(value)}) sans transaction qui l'explique.`,
				});
			}
		});
	}
	return findings;
};

/** Solde de fin − solde de début = somme des transactions entre deux soldes issus de l'API (à 1 € près). */
export const checkBalanceConsistency = (data: FinanceData): Array<Finding> => {
	const findings: Array<Finding> = [];
	for (const account of data.accounts) {
		const points = data.balances.filter((b) => b.accountId === account.id && b.source.startsWith('api:')).sort((a, b) => a.date.localeCompare(b.date));
		points.slice(1).forEach((point, index) => {
			const previous = points[index];
			if (!previous) {
				return;
			}
			const flows = data.transactions
				.filter((t) => t.accountId === account.id && t.date > previous.date && t.date <= point.date)
				.reduce((total, t) => total + t.amountCents, 0);
			const gap = point.valueCents - previous.valueCents - flows;
			// Les comptes investis varient aussi avec les cours : contrôle limité aux comptes courants et livrets
			if (Math.abs(gap) > TOLERANCE_CENTS && ['comptes_courants', 'livrets'].includes(account.assetClass)) {
				findings.push({
					key: `balance_consistency:${account.id}:${point.date}`,
					check: 'balance_consistency',
					severity: 'warning',
					accountId: account.id,
					month: monthOf(point.date),
					message: `${account.name} du ${previous.date} au ${point.date} : le solde varie de ${euros(point.valueCents - previous.valueCents)} mais les transactions totalisent ${euros(flows)}.`,
				});
			}
		});
	}
	return findings;
};

/** Revenus du budget annuel ≈ salaire de la feuille Budget (± 5 %). */
export const checkBudgetCrossCheck = (data: FinanceData, controls: ReadonlyArray<ControlRow>): Array<Finding> =>
	controls
		.filter((c) => c.kind === 'budget_annuel' && c.key === 'income')
		.flatMap((control) => {
			const summary = data.summaries.find((s) => s.month === control.month);
			if (!summary || summary.salaryCents === 0) {
				return [];
			}
			const gap = (control.valueCents - summary.salaryCents) / summary.salaryCents;
			return Math.abs(gap) <= 0.05
				? []
				: [{
						key: `budget_cross:${control.month}`,
						check: 'budget_cross',
						severity: 'info' as const,
						month: control.month,
						message: `${control.month} : revenus du budget annuel ${euros(control.valueCents)} contre salaire ${euros(summary.salaryCents)} dans Banque.xlsx (écart ${Math.round(gap * 100)} %).`,
					}];
		});

/** Compte en devise étrangère : la valeur est additionnée sans conversion. */
export const checkCurrencies = (data: FinanceData): Array<Finding> =>
	data.accounts
		.filter((account) => account.active && account.currency !== 'EUR')
		.map((account) => ({
			key: `currency:${account.id}`,
			check: 'currency',
			severity: 'info' as const,
			accountId: account.id,
			message: `${account.name} est en ${account.currency} : la valeur est comptée telle quelle, sans conversion en euros.`,
		}));
