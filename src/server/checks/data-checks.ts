import 'server-only';
import {isEstimatedAssetClass, type AlertSeverity} from '@core/interfaces/finance';
import {evaluateQuoteCoherence} from '@core/metrics/market';
import {normalizeZero} from '@core/metrics/money';
import {
	addMonths,
	currentMonth,
	monthOf,
	monthRange,
	monthsBetween,
	type MonthKey,
} from '@core/metrics/months';
import {reconcileBalances} from '@core/metrics/reconciliation';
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

/** Résumé minimal d'un document nécessaire aux contrôles de couverture documentaire. */
export interface DocumentCheckRow {
	readonly id: number;
	readonly fileName: string;
	readonly status: string;
	readonly controlStatus: string | null;
	readonly accountId: number | null;
	readonly periodStart: string | null;
	readonly periodEnd: string | null;
	readonly error: string | null;
}

const euros = (cents: number): string =>
	`${normalizeZero(cents / 100, 2)
		.toFixed(2)
		.replace('.', ',')} €`;

/** Mois couverts par un document (bornés par `periodStart` et `periodEnd`). */
export const documentCoveredMonths = (
	doc: Pick<DocumentCheckRow, 'periodStart' | 'periodEnd'>
): Array<MonthKey> => {
	if (!doc.periodStart) {
		return [];
	}
	const periodStart = doc.periodStart;
	const periodEnd = doc.periodEnd && doc.periodEnd >= periodStart ? doc.periodEnd : periodStart;
	const months = monthRange(monthOf(periodStart), monthOf(periodEnd));
	if (months.length === 1) {
		return months;
	}
	// Un relevé qui déborde de quelques jours sur un mois voisin (du 31/01 au 27/02) ne couvre pas ce mois : il faut
	// au moins la moitié du mois dans la période, sinon le relevé de ce mois manquerait sans être signalé
	const days = (from: string, to: string): number => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
	return months.filter((month) => {
		const monthStart = `${month}-01`;
		const monthEnd = DateTime.fromISO(monthStart).endOf('month').toISODate() ?? monthStart;
		const from = periodStart > monthStart ? periodStart : monthStart;
		const to = periodEnd < monthEnd ? periodEnd : monthEnd;
		return days(from, to) * 2 >= days(monthStart, monthEnd);
	});
};

/**
 * Calcule les mois sans relevé d'un compte documenté : entre son premier mois couvert et le dernier mois
 * couvert (ou le mois précédent le mois courant s'il est plus récent). Les comptes manuels et biens estimés
 * ne sont pas concernés par la couverture mensuelle de relevés.
 */
export const missingDocumentMonthsForAccount = (
	docs: ReadonlyArray<Pick<DocumentCheckRow, 'periodStart' | 'periodEnd' | 'status'>>,
	today: DateTime = DateTime.now()
): Array<MonthKey> => {
	const covered = new Set<MonthKey>();
	for (const doc of docs) {
		if (doc.status !== 'integre') {
			continue;
		}
		for (const month of documentCoveredMonths(doc)) {
			covered.add(month);
		}
	}
	const sorted = [...covered].sort((a, b) => a.localeCompare(b));
	const first = sorted[0];
	const last = sorted.at(-1);
	if (!first || !last) {
		return [];
	}
	const previousMonth = addMonths(currentMonth(today), -1);
	// Un relevé couvre une période (rythme mensuel) ; une valeur ponctuelle (portefeuille, patrimoine) suit le rythme observé
	const pointInTime = docs.every(
		(doc) => doc.status !== 'integre' || !doc.periodEnd || doc.periodEnd === doc.periodStart
	);
	const step = pointInTime ? usualInterval(sorted) : 1;
	if (step === 1) {
		// Durée habituelle d'un relevé (mois couverts) : un relevé semestriel n'est attendu qu'une fois la période écoulée
		const lengths = docs
			.filter((doc) => doc.status === 'integre')
			.map((doc) => documentCoveredMonths(doc).length)
			.filter((length) => length > 0)
			.sort((a, b) => a - b);
		const typical = Math.max(1, lengths[Math.floor(lengths.length / 2)] ?? 1);
		let upperBound = last;
		for (let end = addMonths(last, typical); end <= previousMonth; end = addMonths(end, typical)) {
			upperBound = end;
		}
		return monthRange(first, upperBound).filter((month) => !covered.has(month));
	}
	// Documents périodiques (relevé trimestriel, annuel…) : on attend un document tous les `step` mois
	const missing: Array<MonthKey> = [];
	for (let index = 1; index < sorted.length; index++) {
		for (
			let expected = addMonths(sorted[index - 1] as MonthKey, step);
			expected < (sorted[index] as MonthKey);
			expected = addMonths(expected, step)
		) {
			missing.push(expected);
		}
	}
	for (
		let expected = addMonths(last, step);
		expected <= previousMonth;
		expected = addMonths(expected, step)
	) {
		missing.push(expected);
	}
	return missing;
};

/**
 * Rythme habituel des documents d'un compte, en mois : l'écart le plus fréquent entre deux mois couverts
 * consécutifs (1 pour des relevés mensuels, 3 pour des relevés trimestriels). Un seul document : mensuel.
 */
export const usualInterval = (months: ReadonlyArray<MonthKey>): number => {
	const counts = new Map<number, number>();
	for (let index = 1; index < months.length; index++) {
		const gap = monthsBetween(months[index - 1] as MonthKey, months[index] as MonthKey);
		if (gap >= 1 && gap <= 12) {
			counts.set(gap, (counts.get(gap) ?? 0) + 1);
		}
	}
	return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 1;
};

/** Documents en erreur ou en attente de vérification manuelle (totaux non vérifiés ou lecture incertaine). */
export const checkDocumentIssues = (docs: ReadonlyArray<DocumentCheckRow>): Array<Finding> => {
	const findings: Array<Finding> = [];
	for (const doc of docs) {
		if (doc.status === 'erreur') {
			findings.push({
				key: `document_error:${doc.id}`,
				check: 'document_error',
				severity: 'error',
				accountId: doc.accountId ?? undefined,
				month: doc.periodStart ? monthOf(doc.periodStart) : undefined,
				message: `${doc.fileName} : lecture en erreur${doc.error ? ` (${doc.error})` : ''}.`,
			});
		} else if (doc.status === 'a_verifier') {
			findings.push({
				key: `document_review:${doc.id}`,
				check: 'document_review',
				severity: 'warning',
				accountId: doc.accountId ?? undefined,
				month: doc.periodStart ? monthOf(doc.periodStart) : undefined,
				message:
					doc.controlStatus === 'ecart'
						? `${doc.fileName} : écart détecté sur les totaux, à vérifier avant intégration dans Mes documents.`
						: `${doc.fileName} : document non vérifié par ses totaux, à relire dans Mes documents.`,
			});
		}
	}
	return findings;
};

/** Périodes sans relevé intégré pour chaque compte actif suivi par documents (hors comptes manuels et biens estimés). */
export const checkMissingDocumentMonths = (
	data: FinanceData,
	docs: ReadonlyArray<DocumentCheckRow>,
	today: DateTime = DateTime.now()
): Array<Finding> =>
	data.accounts
		.filter(
			(account) =>
				account.active && !account.manual && !isEstimatedAssetClass(account.assetClass)
		)
		.flatMap((account) => {
			const missing = missingDocumentMonthsForAccount(
				docs.filter((doc) => doc.accountId === account.id),
				today
			);
			return missing.length === 0
				? []
				: [
						{
							key: `missing_statement:${account.id}`,
							check: 'missing_statement',
							severity: 'warning' as const,
							accountId: account.id,
							message: `${account.name} : ${missing.length} mois sans relevé intégré (${missing.slice(0, 6).join(', ')}${missing.length > 6 ? '…' : ''}).`,
						},
					];
		});

/** Délais avant de rappeler la mise à jour d'une valorisation manuelle (en mois). */
const MANUAL_ACCOUNT_STALE_MONTHS = 3;
const VEHICLE_STALE_MONTHS = 6;
const ESTIMATED_ASSET_STALE_MONTHS = 12;

/**
 * Valorisation manuelle ou estimation de bien trop ancienne : 3 mois (placements manuels), 6 mois (véhicules),
 * 12 mois (immobilier, objets de valeur, métaux précieux). Aucune décote automatique n'est inventée : on invite
 * l'utilisateur à actualiser la valeur dans Santé des données.
 */
export const checkStaleManualValuations = (data: FinanceData, today: DateTime): Array<Finding> =>
	data.accounts
		.filter((account) => account.active && (account.manual || isEstimatedAssetClass(account.assetClass)))
		.flatMap((account) => {
			const estimated = isEstimatedAssetClass(account.assetClass);
			const last = data.balances
				.filter((b) => b.accountId === account.id && !b.source.startsWith('calcul:'))
				.map((b) => b.date)
				.sort((a, b) => a.localeCompare(b))
				.at(-1);
			const limitMonths =
				account.assetClass === 'vehicules'
					? VEHICLE_STALE_MONTHS
					: estimated
						? ESTIMATED_ASSET_STALE_MONTHS
						: MANUAL_ACCOUNT_STALE_MONTHS;
			if (last && DateTime.fromISO(last) >= today.minus({months: limitMonths})) {
				return [];
			}
			const message = estimated
				? last
					? `${account.name} : dernière estimation le ${last} (plus de ${limitMonths} mois), pensez à mettre à jour sa valeur dans Comptes → Biens.`
					: `${account.name} : aucune estimation enregistrée, saisissez sa valeur dans Comptes → Biens.`
				: last
					? `${account.name} : dernière valorisation le ${last}, à mettre à jour (saisie rapide).`
					: `${account.name} : aucune valorisation, à saisir.`;
			return [
				{
					key: `stale_manual:${account.id}`,
					check: 'stale_manual',
					severity: 'info' as const,
					accountId: account.id,
					message,
				},
			];
		});

/** Comptes dont les soldes sont rapprochés des transactions (contrôle `balance_consistency`). */
const RECONCILED_CLASSES = ['comptes_courants', 'livrets'];

const reconciledAccount = (data: FinanceData, account: FinanceData['accounts'][number]): boolean =>
	RECONCILED_CLASSES.includes(account.assetClass) &&
	data.transactions.some((t) => t.accountId === account.id);

/**
 * Variation de plus de 50 % entre deux soldes mensuels que les transactions enregistrées n'expliquent pas (12 derniers mois).
 * Les comptes courants et livrets suivis par transactions relèvent du rapprochement, plus précis.
 */
export const checkOutliers = (data: FinanceData, today: DateTime): Array<Finding> => {
	const since = monthOf(today.minus({months: 12}).toISODate() ?? '');
	const findings: Array<Finding> = [];
	for (const account of data.accounts.filter(
		(a) => a.active && !isEstimatedAssetClass(a.assetClass) && !reconciledAccount(data, a)
	)) {
		const byMonth = new Map<MonthKey, {date: string; valueCents: number}>();
		for (const balance of data.balances
			.filter((b) => b.accountId === account.id && !b.source.startsWith('calcul:'))
			.sort((a, b) => a.date.localeCompare(b.date))) {
			byMonth.set(monthOf(balance.date), balance);
		}
		const months = [...byMonth.keys()].sort((a, b) => a.localeCompare(b));
		months.forEach((month, index) => {
			const previousMonth = months[index - 1];
			const previous = previousMonth ? byMonth.get(previousMonth) : undefined;
			const current = byMonth.get(month);
			if (
				!current ||
				month < since ||
				previous === undefined ||
				previous.valueCents < 10_000
			) {
				return;
			}
			const flows = data.transactions
				.filter(
					(t) =>
						t.accountId === account.id &&
						t.date >= previous.date &&
						t.date < current.date
				)
				.reduce((sum, t) => sum + t.amountCents, 0);
			const change = (current.valueCents - previous.valueCents) / previous.valueCents;
			const unexplained =
				(current.valueCents - previous.valueCents - flows) / previous.valueCents;
			if (Math.abs(unexplained) > 0.5) {
				findings.push({
					key: `outlier:${account.id}:${month}`,
					check: 'outlier',
					severity: 'info',
					accountId: account.id,
					month,
					message: `${account.name} ${month} : variation de ${Math.round(change * 100)} % (${euros(previous.valueCents)} → ${euros(current.valueCents)}) que les transactions enregistrées n'expliquent pas (versement, retrait ou valorisation à vérifier).`,
				});
			}
		});
	}
	return findings;
};

/**
 * Rapprochement soldes ↔ transactions des comptes courants et livrets, sur la période couverte par leurs transactions :
 * désigne un solde isolé erroné (écarts avant et après qui se compensent) ou une période où il manque des opérations.
 * Les intérêts saisis par compte comptent comme des flux. Tolérance : 5 % du solde, au moins 1 €.
 */
export const checkBalanceConsistency = (data: FinanceData): Array<Finding> => {
	const findings: Array<Finding> = [];
	for (const account of data.accounts.filter((a) => a.active && reconciledAccount(data, a))) {
		const accountTransactions = data.transactions.filter((t) => t.accountId === account.id);
		const coverageStart =
			accountTransactions.map((t) => t.date).sort((a, b) => a.localeCompare(b))[0] ?? '';
		const points = data.balances
			.filter((b) => b.accountId === account.id && b.date >= coverageStart && !b.source.startsWith('calcul:'))
			.map((b) => ({date: b.date, valueCents: b.valueCents, startOfDay: true}));
		const anomalies = reconcileBalances({
			points,
			transactions: accountTransactions,
			gains: data.gains.filter((g) => g.accountId === account.id),
		});
		for (const anomaly of anomalies) {
			if (anomaly.kind === 'solde_errone') {
				const value = points.find((p) => p.date === anomaly.date)?.valueCents ?? 0;
				findings.push({
					key: `balance_consistency:${account.id}:${anomaly.date}`,
					check: 'balance_consistency',
					severity: 'warning',
					accountId: account.id,
					month: monthOf(anomaly.date),
					message: `${account.name} : le solde du ${anomaly.date} (${euros(value)}) diverge des transactions de ${euros(anomaly.errorCents)}, puis l'écart s'annule : soit ce solde est faux (attendu ≈ ${euros(value - anomaly.errorCents)}), soit une opération est mal datée autour de cette date.`,
				});
			} else {
				findings.push({
					key: `balance_consistency:${account.id}:${anomaly.from}:${anomaly.to}`,
					check: 'balance_consistency',
					severity: 'warning',
					accountId: account.id,
					month: monthOf(anomaly.to),
					message: `${account.name} du ${anomaly.from} au ${anomaly.to} : les transactions n'expliquent pas ${euros(anomaly.gapCents)} de variation du solde (opération manquante ou solde erroné).`,
				});
			}
		}
	}
	return findings;
};

/** Délai au-delà duquel le solde d'un compte suivi (non manuel) n'est plus considéré comme à jour. */
const STALE_BALANCE_DAYS = 45;

/** Comptes actifs non manuels sans solde récent : le patrimoine du jour repose sur des valeurs anciennes. */
export const checkStaleBalances = (data: FinanceData, today: DateTime): Array<Finding> => {
	const limit = today.minus({days: STALE_BALANCE_DAYS}).toISODate() ?? '';
	const stale = data.accounts
		.filter(
			(account) =>
				account.active && !account.manual && !isEstimatedAssetClass(account.assetClass)
		)
		.map((account) => ({
			account,
			last: data.balances
				.filter((b) => b.accountId === account.id && !b.source.startsWith('calcul:'))
				.map((b) => b.date)
				.sort((a, b) => a.localeCompare(b))
				.at(-1),
		}))
		.filter((entry) => entry.last !== undefined && entry.last < limit)
		.sort((a, b) => (a.last ?? '').localeCompare(b.last ?? ''));
	if (stale.length === 0) {
		return [];
	}
	const names = stale.map((entry) => `${entry.account.name} (${entry.last})`);
	return [
		{
			key: 'stale_balance',
			check: 'stale_balance',
			severity: 'warning',
			message: `${stale.length} compte(s) sans relevé récent depuis plus de ${STALE_BALANCE_DAYS} jours, le patrimoine du jour les compte à leur ancienne valeur : ${names.slice(0, 8).join(', ')}${names.length > 8 ? '…' : ''}.`,
		},
	];
};

/** Compte en devise étrangère sans taux de change connu : la valeur est additionnée sans conversion. */
export const checkCurrencies = (data: FinanceData): Array<Finding> =>
	data.accounts
		.filter((account) => account.active && data.unconvertedCurrencies.includes(account.currency))
		.map((account) => ({
			key: `currency:${account.id}`,
			check: 'currency',
			severity: 'info' as const,
			accountId: account.id,
			message: `${account.name} est en ${account.currency} : aucun taux de change n'est connu (activez le suivi des cours), la valeur est comptée telle quelle.`,
		}));

/** Résumé minimal d'une position cotée nécessaire au contrôle de cohérence des cours. */
export interface HoldingQuoteCheckRow {
	readonly instrumentId: number;
	readonly instrumentName: string;
	readonly quoteSymbol: string | null;
	readonly accountId: number;
	readonly accountName: string;
	readonly quantity: number;
	readonly documentDate: string;
	readonly documentValueCents: number;
	readonly marketValueCents: number | null;
}

/**
 * Contrôle de vraisemblance des cours de marché : signale tout titre dont le cours actuel s'écarte d'un facteur
 * supérieur à 3 (à la hausse ou à la baisse) du prix implicite sur le dernier relevé officiel.
 */
export const checkSuspectQuotes = (rows: ReadonlyArray<HoldingQuoteCheckRow>): Array<Finding> => {
	// Si un même titre est détenu sur plusieurs comptes, on retient son relevé le plus récent
	const latestByInstrument = new Map<number, HoldingQuoteCheckRow>();
	for (const row of rows) {
		const current = latestByInstrument.get(row.instrumentId);
		if (!current || row.documentDate > current.documentDate) {
			latestByInstrument.set(row.instrumentId, row);
		}
	}
	const findings: Array<Finding> = [];
	for (const row of latestByInstrument.values()) {
		const coherence = evaluateQuoteCoherence({
			quantity: row.quantity,
			documentValueCents: row.documentValueCents,
			marketValueCents: row.marketValueCents,
		});
		if (!coherence?.suspect) {
			continue;
		}
		const symbolSuffix = row.quoteSymbol ? ` (${row.quoteSymbol})` : '';
		findings.push({
			key: `suspect_quote:${row.instrumentId}`,
			check: 'suspect_quote',
			severity: 'warning',
			accountId: row.accountId,
			month: monthOf(row.documentDate),
			message: `${row.instrumentName}${symbolSuffix} sur ${row.accountName} : cours de marché (${euros(coherence.marketUnitPriceCents)}) très éloigné du relevé du ${row.documentDate} (${euros(coherence.documentUnitPriceCents)}, rapport ×${coherence.ratio.toFixed(2).replace('.', ',')}) — symbole boursier probablement erroné.`,
		});
	}
	return findings;
};

interface ExternalSourceRule {
	readonly key: string;
	readonly label: string;
	readonly pattern: RegExp;
	readonly accountMatch: RegExp;
	readonly assetClass?: string;
}

const EXTERNAL_SOURCE_RULES: ReadonlyArray<ExternalSourceRule> = [
	{
		key: 'etoro',
		label: 'eToro',
		pattern: /\be ?toro\b/i,
		accountMatch: /\be ?toro\b/i,
	},
	{
		key: 'la_premiere_brique',
		label: 'La Première Brique',
		pattern: /\bla premiere\b|\bpremiere brique\b/i,
		accountMatch: /\bpremiere brique\b/i,
	},
	{
		key: 'epargne_salariale',
		label: 'Épargne salariale (PEE / PERCOL / Interépargne)',
		pattern: /\binterepargne\b|\bepargne salariale\b|\bamundi ee\b|\bnatixis interepargne\b/i,
		accountMatch: /\b(?:pee|percol|epargne salariale|interepargne|amundi)\b/i,
		assetClass: 'epargne_salariale',
	},
	{
		key: 'crypto_exchange',
		label: 'Plateforme crypto (Coinbase / Binance / Kraken)',
		pattern: /\b(?:coinbase|binance|kraken|bitpanda)\b/i,
		accountMatch: /\b(?:coinbase|binance|kraken|bitpanda)\b/i,
	},
	{
		key: 'crowdfunding',
		label: 'Financement participatif (October / Bricks / Homunity / WiSEED)',
		pattern: /\b(?:october|bricks|homunity|wiseed|raizers|bienpreter|enerfip)\b/i,
		accountMatch: /\b(?:october|bricks|homunity|wiseed|raizers|bienpreter|enerfip)\b/i,
	},
];

/** Normalise un texte pour matcher les règles sans accents. */
const stripAccents = (text: string): string =>
	text
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.toLowerCase();

/**
 * Détecte les plateformes externes d'investissement ou comptes d'épargne évoqués dans les opérations
 * (eToro, La Première Brique, épargne salariale, OST / titres sur compte courant comme Vivendi) qui n'ont
 * pas encore de compte ni de relevé intégré dans l'application.
 */
export const checkUntrackedExternalSources = (data: FinanceData): Array<Finding> => {
	const findings: Array<Finding> = [];

	for (const rule of EXTERNAL_SOURCE_RULES) {
		const hasAccount = data.accounts.some(
			(account) =>
				account.active &&
				(rule.accountMatch.test(stripAccents(`${account.name} ${account.institution}`)) ||
					(rule.assetClass !== undefined && account.assetClass === rule.assetClass))
		);
		if (hasAccount) {
			continue;
		}
		const matching = data.transactions.filter((t) => rule.pattern.test(stripAccents(t.label)));
		if (matching.length === 0) {
			continue;
		}
		const totalCents = matching.reduce((sum, t) => sum + Math.abs(t.amountCents), 0);
		const lastDate = matching
			.map((t) => t.date)
			.sort((a, b) => a.localeCompare(b))
			.at(-1);
		findings.push({
			key: `missing_source:platform:${rule.key}`,
			check: 'missing_source',
			severity: 'warning',
			month: lastDate ? monthOf(lastDate) : undefined,
			message: `${rule.label} : ${matching.length} opération(s) détectée(s) (${euros(totalCents)}) sans compte ni relevé intégré — ajoutez le compte ou déposez les relevés dans Mes documents.`,
		});
	}

	const accountById = new Map(data.accounts.map((a) => [a.id, a]));
	const cashSecuritiesByAccount = new Map<number, Array<FinanceData['transactions'][number]>>();
	for (const t of data.transactions) {
		const account = accountById.get(t.accountId);
		if (!account || !['courant', 'livret'].includes(account.envelope)) {
			continue;
		}
		const isSecuritiesFlow =
			t.type === 'achat_titre' ||
			t.type === 'vente_titre' ||
			/\bpai\.?amocpn\b|\boperation sur titres\b/i.test(t.label);
		if (!isSecuritiesFlow) {
			continue;
		}
		const bucket = cashSecuritiesByAccount.get(account.id) ?? [];
		bucket.push(t);
		cashSecuritiesByAccount.set(account.id, bucket);
	}

	for (const [accountId, txs] of cashSecuritiesByAccount) {
		const account = accountById.get(accountId);
		if (!account) {
			continue;
		}
		const lastDate = txs
			.map((t) => t.date)
			.sort((a, b) => a.localeCompare(b))
			.at(-1);
		const sample = [...new Set(txs.map((t) => t.label.split(' · ')[0]?.trim() ?? t.label))].slice(0, 3);
		findings.push({
			key: `missing_source:securities:${accountId}`,
			check: 'missing_source',
			severity: 'warning',
			accountId,
			month: lastDate ? monthOf(lastDate) : undefined,
			message: `${account.name} : ${txs.length} opération(s) sur titres ou OST (${sample.join(', ')}${txs.length > sample.length ? '…' : ''}) — si ces titres appartiennent à un compte-titres ou d'épargne non suivi, intégrez ses relevés dans Mes documents.`,
		});
	}

	return findings;
};
