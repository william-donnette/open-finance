import 'server-only';
import type {
	AccountBalancePointDto,
	AccountDetailDto,
	AssetClassAccountDto,
	AssetClassDetailDto,
	AssetClassMonthDto,
	ClassPerformanceDto,
	LinkedDocumentDto,
	LoanDetailDto,
	LoanScheduleRowDto,
	ReceivedGainDto,
} from '@core/interfaces/api';
import {
	ASSET_CLASS_CODES,
	NON_INVESTED_ASSET_CLASSES,
	type AssetClassCode,
	type DocumentStatus,
	type DocumentType,
} from '@core/interfaces/finance';
import {classMonthlyGains} from '@core/metrics/account-interest';
import {computeClassPerformance} from '@core/metrics/class-performance';
import {buildLoanSchedule} from '@core/metrics/debts';
import {summarizeAsset} from '@core/metrics/depreciation';
import {receivedGainKind} from '@core/metrics/gains';
import {sumCents} from '@core/metrics/money';
import {currentMonth} from '@core/metrics/months';
import {classTotalsByMonth, computeNetWorth} from '@core/metrics/net-worth';
import type {Db} from '@server/db/client';
import {accounts, documents, holdings, transactions} from '@server/db/schema';
import {BadRequestError} from '@server/http/responses';
import {getAccountYields, getDebts, getPatrimony} from '@server/services/analytics';
import {loadFinanceData} from '@server/services/finance-data';
import {NotFoundError} from '@server/services/goals-write';
import {getPositions} from '@server/services/market';
import {dividendOwners} from '@server/services/portfolio';
import {getTransactionsView} from '@server/services/transactions';
import {eq, inArray} from 'drizzle-orm';
import {DateTime} from 'luxon';

const isAssetClassCode = (value: string): value is AssetClassCode =>
	(ASSET_CLASS_CODES as ReadonlyArray<string>).includes(value);

/** Charge les documents liés par liste d'identifiants, triés du plus récent au plus ancien. */
const loadLinkedDocuments = (db: Db, ids: ReadonlySet<number>): Array<LinkedDocumentDto> => {
	if (ids.size === 0) {
		return [];
	}
	return db
		.select({
			id: documents.id,
			fileName: documents.fileName,
			type: documents.type,
			institution: documents.institution,
			periodStart: documents.periodStart,
			periodEnd: documents.periodEnd,
			status: documents.status,
			uploadedAt: documents.uploadedAt,
		})
		.from(documents)
		.where(inArray(documents.id, [...ids]))
		.all()
		.map((row) => ({
			...row,
			type: row.type as DocumentType,
			status: row.status as DocumentStatus,
		}))
		.sort((a, b) => (b.periodEnd ?? b.uploadedAt).localeCompare(a.periodEnd ?? a.uploadedAt));
};

/**
 * Vue détaillée d'un compte : solde et historique, positions détenues, gains reçus (dividendes rattachés compris),
 * dernières opérations et documents sources.
 */
export const getAccountDetail = (
	db: Db,
	rawId: number,
	periodMonths: number,
	today: DateTime = DateTime.now()
): AccountDetailDto => {
	if (!Number.isInteger(rawId) || rawId <= 0) {
		throw new BadRequestError('Identifiant de compte invalide');
	}
	const row = db
		.select({
			id: accounts.id,
			iban: accounts.iban,
			accountNumber: accounts.accountNumber,
			active: accounts.active,
			annualRate: accounts.annualRate,
		})
		.from(accounts)
		.where(eq(accounts.id, rawId))
		.get();
	if (!row) {
		throw new NotFoundError(`Compte ${rawId} introuvable`);
	}

	const at = today.toISODate() ?? '';
	const data = loadFinanceData(db);
	const yields = getAccountYields(data, periodMonths, today);
	const account = yields.accounts.find((item) => item.id === rawId);
	if (!account) {
		throw new NotFoundError(`Compte ${rawId} introuvable`);
	}

	// Déduplique les soldes à la même date en privilégiant les sources enregistrées sur les points calculés
	const byDate = new Map<string, AccountBalancePointDto>();
	for (const balance of data.balances) {
		if (balance.accountId !== rawId || balance.date > at) {
			continue;
		}
		const existing = byDate.get(balance.date);
		const computed = balance.source.startsWith('calcul:');
		const existingComputed = existing?.source.startsWith('calcul:') ?? true;
		if (!existing || (existingComputed && !computed)) {
			byDate.set(balance.date, {
				date: balance.date,
				valueCents: balance.valueCents,
				source: balance.source,
				document: balance.documentId ? (data.documents.get(balance.documentId) ?? null) : null,
			});
		}
	}
	const balanceHistory = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
	const statementBalances = [...balanceHistory]
		.filter((point) => !point.source.startsWith('calcul:'))
		.reverse();

	const positions = getPositions(db, today).items.filter((item) => item.accountId === rawId);
	const owners = dividendOwners(db);
	const gains: Array<ReceivedGainDto> = data.transactions
		.flatMap((tx): Array<ReceivedGainDto> => {
			const ownerAccountId = owners.get(tx.id) ?? tx.accountId;
			if (ownerAccountId !== rawId || tx.amountCents <= 0) {
				return [];
			}
			const kind = receivedGainKind(tx.type, tx.label);
			if (!kind) {
				return [];
			}
			return [
				{
					id: tx.id,
					accountId: rawId,
					date: tx.date,
					label: tx.label,
					kind,
					amountCents: tx.amountCents,
					accountName: account.name,
					institution: account.institution,
				},
			];
		})
		.sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);

	const isAsset = account.envelope === 'bien';
	const txView = getTransactionsView(db, isAsset ? {assetAccountId: rawId, limit: 100} : {accountId: rawId, limit: 100});
	const assetSummary = isAsset
		? summarizeAsset({
				currentValueCents: account.balanceCents,
				active: row.active,
				linkedTransactions: db
					.select({amountCents: transactions.amountCents})
					.from(transactions)
					.where(eq(transactions.assetAccountId, rawId))
					.all(),
			})
		: null;

	const documentIds = new Set<number>();
	for (const doc of db
		.select({id: documents.id})
		.from(documents)
		.where(eq(documents.accountId, rawId))
		.all()) {
		documentIds.add(doc.id);
	}
	for (const balance of data.balances) {
		if (balance.accountId === rawId && balance.documentId !== null) {
			documentIds.add(balance.documentId);
		}
	}
	for (const item of txView.items) {
		if (item.document) {
			documentIds.add(item.document.id);
		}
	}
	for (const holding of db
		.select({documentId: holdings.documentId})
		.from(holdings)
		.where(eq(holdings.accountId, rawId))
		.all()) {
		if (holding.documentId !== null) {
			documentIds.add(holding.documentId);
		}
	}

	return {
		account,
		periodMonths,
		annualRate: row.annualRate,
		iban: row.iban,
		accountNumber: row.accountNumber,
		active: row.active,
		assetSummary,
		balanceHistory,
		statementBalances,
		positions,
		gains,
		gainsTotalCents: sumCents(gains.map((gain) => gain.amountCents)),
		transactions: txView.items,
		transactionCount: txView.total,
		documents: loadLinkedDocuments(db, documentIds),
	};
};

/**
 * Vue détaillée d'une classe d'actifs : performances, comptes de la classe et évolution mensuelle.
 * Prend aussi en charge les classes de biens non investis (véhicules, résidence principale…).
 */
export const getAssetClassDetail = (
	db: Db,
	rawCode: string,
	today: DateTime = DateTime.now()
): AssetClassDetailDto => {
	if (!isAssetClassCode(rawCode)) {
		throw new NotFoundError(`Classe d'actifs « ${rawCode} » introuvable`);
	}
	const data = loadFinanceData(db);
	const params = data.classes.find((item) => item.code === rawCode);
	if (!params) {
		throw new NotFoundError(`Classe d'actifs « ${rawCode} » introuvable`);
	}

	const nonInvested = NON_INVESTED_ASSET_CLASSES.includes(rawCode);
	const patrimony = getPatrimony(data, today);
	const yields = getAccountYields(data, 0, today);
	const totals = classTotalsByMonth({accounts: data.accounts, balances: data.balances, upTo: currentMonth(today)});
	const valuesByMonth = totals.get(rawCode) ?? new Map<string, number>();
	const gainsByMonth = new Map(
		classMonthlyGains(data.gains)
			.filter((gain) => gain.assetClass === rawCode)
			.map((gain) => [gain.month, gain.gainCents])
	);

	let assetClass: ClassPerformanceDto | undefined = patrimony.classes.find((item) => item.code === rawCode);
	if (!assetClass) {
		const worth = computeNetWorth({
			accounts: data.accounts,
			balances: data.balances,
			debts: [],
			at: today.toISODate() ?? '',
		});
		const valueCents = worth.byAssetClass[rawCode] ?? 0;
		const months = [...new Set([...valuesByMonth.keys(), ...gainsByMonth.keys()])].map((month) => ({
			month,
			valueCents: valuesByMonth.get(month) ?? null,
			gainCents: gainsByMonth.get(month) ?? null,
		}));
		const performance = computeClassPerformance({
			params,
			months,
			dates: {
				seriousInvestmentStart: data.profile.seriousInvestmentStart,
				similarSalaryStart: data.profile.similarSalaryStart,
			},
			grossTotalCents: worth.grossCents,
			today,
		});
		const emptyScore = {code: rawCode, riskAdjustedReturn: 0, targetShare: 0, score: 0};
		assetClass = {
			...performance,
			valueCents,
			share: worth.grossCents === 0 ? 0 : valueCents / worth.grossCents,
			label: params.label,
			enabled: params.enabled ?? true,
			bestAccount: null,
			allocation: emptyScore,
		};
	}

	const classAccounts = yields.accounts.filter((item) => item.assetClass === rawCode);
	const positiveTotal = sumCents(classAccounts.map((item) => Math.max(0, item.balanceCents ?? 0)));
	const accountsDto: Array<AssetClassAccountDto> = classAccounts
		.map((item) => ({
			id: item.id,
			name: item.name,
			institution: item.institution,
			envelope: item.envelope,
			currency: item.currency,
			manual: item.manual,
			balanceCents: item.balanceCents,
			balanceDate: item.balanceDate,
			shareInClass:
				positiveTotal > 0 && item.balanceCents !== null && item.balanceCents > 0
					? item.balanceCents / positiveTotal
					: 0,
			incomeCents: item.incomeCents,
			simpleYield: item.simpleYield,
			xirr: item.xirr,
			bestOfClass: item.bestOfClass,
		}))
		.sort((a, b) => (b.balanceCents ?? 0) - (a.balanceCents ?? 0));

	const evolution: Array<AssetClassMonthDto> = [...valuesByMonth.entries()]
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([month, valueCents]) => ({
			month,
			valueCents,
			gainCents: gainsByMonth.get(month) ?? null,
		}));

	return {
		assetClass,
		taxRate: params.taxRate,
		valueAverageWindow: params.valueAverageWindow,
		gainAverageWindow: params.gainAverageWindow,
		nonInvested,
		accounts: accountsDto,
		evolution,
	};
};

/** Vue détaillée d'un prêt : synthèse, conseil de remboursement anticipé, échéancier complet et documents. */
export const getLoanDetail = (
	db: Db,
	rawId: number,
	today: DateTime = DateTime.now()
): LoanDetailDto => {
	if (!Number.isInteger(rawId) || rawId <= 0) {
		throw new BadRequestError('Identifiant de prêt invalide');
	}
	const at = today.toISODate() ?? '';
	const data = loadFinanceData(db);
	const debts = getDebts(data, today);
	const loan = debts.loans.find((item) => item.id === rawId);
	if (!loan) {
		throw new NotFoundError(`Prêt ${rawId} introuvable`);
	}

	const rawPoints = data.debts.filter((point) => point.loanId === rawId);
	const docByDate = new Map<string, number>();
	const documentIds = new Set<number>();
	for (const point of rawPoints) {
		if (point.documentId !== null) {
			docByDate.set(point.date, point.documentId);
			documentIds.add(point.documentId);
		}
	}

	const summary = buildLoanSchedule({
		points: rawPoints.map((point) => ({
			date: point.date,
			outstandingCents: point.outstandingCents,
			projection: point.projection,
		})),
		monthlyPaymentCents: loan.monthlyPaymentCents,
		annualRate: loan.annualRate,
		today: at,
	});

	const schedule: Array<LoanScheduleRowDto> = summary.rows.map((row) => {
		const docId = docByDate.get(row.date);
		return {
			...row,
			document: docId !== undefined ? (data.documents.get(docId) ?? null) : null,
		};
	});

	return {
		loan,
		safeRate: debts.safeRate,
		emergencyMonths: debts.emergencyMonths,
		emergencyTargetMonths: debts.emergencyTargetMonths,
		initialCents: summary.initialCents,
		repaidCents: summary.repaidCents,
		paidCount: summary.paidCount,
		remainingCount: summary.remainingCount,
		schedule,
		documents: loadLinkedDocuments(db, documentIds),
	};
};
