import 'server-only';
import type {AlertDto, CoverageRowDto, DataHealthDto, DocumentHealthSummaryDto, DocumentIssueDto, OverviewDto} from '@core/interfaces/api';
import {
	isEstimatedAssetClass,
	type AlertSeverity,
	type AlertStatus,
	type AssetClassCode,
	type DocumentControlStatus,
	type DocumentStatus,
	type DocumentType,
	type HealthLevel,
} from '@core/interfaces/finance';
import {adviseDocuments} from '@core/documents/advice';
import {addMonths, currentMonth, type MonthKey} from '@core/metrics/months';
import {documentCoveredMonths, missingDocumentMonthsForAccount} from '@server/checks/data-checks';
import type {Db} from '@server/db/client';
import {accounts, assetClasses, dataAlerts, documents, institutions, loanSnapshots, loans, profile} from '@server/db/schema';
import {desc, eq} from 'drizzle-orm';
import {DateTime} from 'luxon';

const PENDING_STATUSES: ReadonlyArray<DocumentStatus> = ['erreur', 'a_verifier', 'a_integrer'];

/** Fusionne les mois couverts contigus d'un compte en plages lisibles (`from → to`, nombre de documents). */
const buildDocumentPeriods = (
	docs: ReadonlyArray<{periodStart: string | null; periodEnd: string | null}>
): Array<{from: MonthKey; to: MonthKey; documents: number}> => {
	const monthDocs = new Map<MonthKey, number>();
	for (const doc of docs) {
		for (const month of documentCoveredMonths(doc)) {
			monthDocs.set(month, (monthDocs.get(month) ?? 0) + 1);
		}
	}
	const months = [...monthDocs.keys()].sort((a, b) => a.localeCompare(b));
	const periods: Array<{from: MonthKey; to: MonthKey; documents: number}> = [];
	for (const month of months) {
		const count = monthDocs.get(month) ?? 0;
		const last = periods.at(-1);
		if (last && addMonths(last.to, 1) === month) {
			last.to = month;
			last.documents += count;
		} else {
			periods.push({from: month, to: month, documents: count});
		}
	}
	return periods;
};

/** Couverture documentaire de chaque compte actif : périodes couvertes, relevés non vérifiés et mois manquants. */
export const documentCoverage = (db: Db, today: DateTime = DateTime.now()): Array<CoverageRowDto> => {
	const accountRows = db
		.select({
			id: accounts.id,
			name: accounts.name,
			manual: accounts.manual,
			institution: institutions.name,
			assetClass: assetClasses.code,
		})
		.from(accounts)
		.innerJoin(institutions, eq(institutions.id, accounts.institutionId))
		.innerJoin(assetClasses, eq(assetClasses.id, accounts.assetClassId))
		.where(eq(accounts.active, true))
		.all()
		.sort((a, b) => a.name.localeCompare(b.name));

	const integratedDocs = db
		.select({
			accountId: documents.accountId,
			periodStart: documents.periodStart,
			periodEnd: documents.periodEnd,
			status: documents.status,
			controlStatus: documents.controlStatus,
		})
		.from(documents)
		.where(eq(documents.status, 'integre'))
		.all();

	return accountRows.map((account) => {
		const estimated = isEstimatedAssetClass(account.assetClass);
		const accountDocs = integratedDocs.filter((doc) => doc.accountId === account.id);
		const latestPeriodEnd =
			accountDocs
				.map((doc) => doc.periodEnd ?? doc.periodStart)
				.filter((value): value is string => Boolean(value))
				.sort((a, b) => a.localeCompare(b))
				.at(-1) ?? null;
		const missingMonths = account.manual || estimated ? [] : missingDocumentMonthsForAccount(accountDocs, today);
		return {
			accountId: account.id,
			accountName: account.name,
			institution: account.institution,
			assetClass: account.assetClass as AssetClassCode, // codes contraints par ASSET_CLASS_CODES à l'écriture
			manual: account.manual,
			estimated,
			documentCount: accountDocs.length,
			unverifiedCount: accountDocs.filter((doc) => doc.controlStatus !== 'verifie').length,
			latestPeriodEnd,
			periods: buildDocumentPeriods(accountDocs),
			missingMonths,
		};
	});
};

/** Crédits encore en cours (dernier encours connu positif, ou aucun encours) et présence d'un encours issu d'un document. */
const activeLoans = (db: Db, today: DateTime): Array<{id: number; name: string; documented: boolean}> => {
	const at = today.toISODate() ?? '';
	const snapshots = db.select({loanId: loanSnapshots.loanId, date: loanSnapshots.date, outstandingCents: loanSnapshots.outstandingCents, documentId: loanSnapshots.documentId}).from(loanSnapshots).all();
	return db
		.select({id: loans.id, name: loans.name})
		.from(loans)
		.all()
		.filter((loan) => {
			const last = snapshots
				.filter((point) => point.loanId === loan.id && point.date <= at)
				.sort((a, b) => a.date.localeCompare(b.date))
				.at(-1);
			return !last || last.outstandingCents > 0;
		})
		.map((loan) => ({...loan, documented: snapshots.some((point) => point.loanId === loan.id && point.documentId !== null)}));
};

const computeHealthLevel = ({
	errors,
	toReview,
	missingPeriods,
	openErrors,
	openWarnings,
}: {
	errors: number;
	toReview: number;
	missingPeriods: number;
	openErrors: number;
	openWarnings: number;
}): HealthLevel => {
	if (errors > 0 || openErrors > 0) {
		return 'rouge';
	}
	return toReview > 0 || missingPeriods > 0 || openWarnings > 0 ? 'orange' : 'vert';
};

/** Synthèse de santé documentaire et d'alertes pour le tableau de bord et l'en-tête. */
export const getHealthSummary = (db: Db, today: DateTime = DateTime.now()): OverviewDto['health'] => {
	const health = getDataHealth(db, today);
	const openAlerts = health.alerts.filter((alert) => alert.status === 'ouverte').length;
	const missingPeriods = health.coverage.reduce((sum, row) => sum + row.missingMonths.length, 0);
	return {
		level: health.level,
		openAlerts,
		documentsToReview: health.summary.toReview,
		documentsInError: health.summary.errors,
		missingPeriods,
	};
};

/** Santé des données centrée sur la couverture documentaire, les documents à vérifier/en erreur et les alertes. */
export const getDataHealth = (db: Db, today: DateTime = DateTime.now()): DataHealthDto => {
	const allDocuments = db
		.select({
			id: documents.id,
			fileName: documents.fileName,
			type: documents.type,
			institution: documents.institution,
			periodStart: documents.periodStart,
			periodEnd: documents.periodEnd,
			status: documents.status,
			controlStatus: documents.controlStatus,
			error: documents.error,
			uploadedAt: documents.uploadedAt,
			documentDate: documents.documentDate,
		})
		.from(documents)
		.orderBy(desc(documents.uploadedAt))
		.all();

	const summary: DocumentHealthSummaryDto = {
		total: allDocuments.length,
		integrated: allDocuments.filter((doc) => doc.status === 'integre').length,
		verified: allDocuments.filter((doc) => doc.status === 'integre' && doc.controlStatus === 'verifie').length,
		readyToIntegrate: allDocuments.filter((doc) => doc.status === 'a_integrer').length,
		toReview: allDocuments.filter((doc) => doc.status === 'a_verifier').length,
		errors: allDocuments.filter((doc) => doc.status === 'erreur').length,
	};

	const statusRank: Record<string, number> = {erreur: 0, a_verifier: 1, a_integrer: 2};
	const pendingDocuments: Array<DocumentIssueDto> = allDocuments
		.filter((doc) => PENDING_STATUSES.includes(doc.status as DocumentStatus))
		.sort((a, b) => (statusRank[a.status] ?? 9) - (statusRank[b.status] ?? 9) || b.uploadedAt.localeCompare(a.uploadedAt))
		.map((doc) => ({
			id: doc.id,
			fileName: doc.fileName,
			type: doc.type as DocumentType,
			institution: doc.institution,
			periodStart: doc.periodStart,
			periodEnd: doc.periodEnd,
			status: doc.status as DocumentStatus,
			controlStatus: doc.controlStatus as DocumentControlStatus | null,
			error: doc.error,
			uploadedAt: doc.uploadedAt,
		}));

	const coverage = documentCoverage(db, today);
	const advice = adviseDocuments({
		accounts: coverage.map((row) => ({
			id: row.accountId,
			name: row.accountName,
			assetClass: row.assetClass,
			manual: row.manual,
			estimated: row.estimated,
			documentCount: row.documentCount,
			missingMonths: row.missingMonths,
		})),
		documents: allDocuments
			.filter((doc) => doc.status !== 'erreur')
			.map((doc) => ({type: doc.type as DocumentType, date: doc.documentDate ?? doc.periodEnd ?? doc.periodStart ?? doc.uploadedAt.slice(0, 10)})),
		loans: activeLoans(db, today),
		netMonthlyIncomeKnown: (db.select({income: profile.netMonthlyIncomeCents}).from(profile).get()?.income ?? null) !== null,
		today: currentMonth(today),
	});
	const alerts: Array<AlertDto> = db
		.select()
		.from(dataAlerts)
		.orderBy(desc(dataAlerts.updatedAt))
		.all()
		.map((alert) => ({
			id: alert.id,
			key: alert.key,
			check: alert.check,
			severity: alert.severity as AlertSeverity,
			message: alert.message,
			accountId: alert.accountId,
			month: alert.month,
			status: alert.status as AlertStatus,
			createdAt: alert.createdAt,
		}));

	const openAlerts = alerts.filter((alert) => alert.status === 'ouverte');
	const level = computeHealthLevel({
		errors: summary.errors,
		toReview: summary.toReview,
		missingPeriods: coverage.reduce((sum, row) => sum + row.missingMonths.length, 0),
		openErrors: openAlerts.filter((alert) => alert.severity === 'error').length,
		openWarnings: openAlerts.filter((alert) => alert.severity === 'warning').length,
	});

	return {level, summary, pendingDocuments, coverage, advice, alerts};
};
