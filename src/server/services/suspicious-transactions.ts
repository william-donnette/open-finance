import 'server-only';
import type {SuspiciousTransactionItemDto, SuspiciousTransactionsDto} from '@core/interfaces/api';
import type {TransactionType} from '@core/interfaces/finance';
import {detectSuspiciousTransactions, type SuspiciousFinding} from '@core/metrics/suspicious-transactions';
import type {Db} from '@server/db/client';
import {accounts, categories, dataAlerts, transactions} from '@server/db/schema';
import {NotFoundError} from '@server/services/goals-write';
import {desc, eq, inArray} from 'drizzle-orm';
import type {DateTime} from 'luxon';
import {z} from 'zod';

const SUSPECT_CHECK = 'suspect_tx';
const MANUAL_CHECK = 'manual_suspect';
const MAX_FLAGGABLE = 150;

const suspectKey = (txId: number): string => `${SUSPECT_CHECK}:${txId}`;
const manualKey = (txId: number): string => `${MANUAL_CHECK}:${txId}`;

const reviewActionSchema = z.object({
	action: z.enum(['flag', 'verify', 'unflag', 'mark_transfer']),
	transactionId: z.number().int().positive(),
	note: z.string().trim().max(300).optional(),
});

/**
 * Liste les opérations suspectes à vérifier : anomalies automatiques (doublons, montants inhabituels,
 * virements non appariés, frais élevés, dates futures) et signalements manuels enregistrés dans `data_alerts`.
 */
export const getSuspiciousTransactions = (db: Db, today: DateTime): SuspiciousTransactionsDto => {
	const todayIso = today.toISODate() ?? new Date().toISOString().slice(0, 10);
	const accountNames = new Map(
		db
			.select({id: accounts.id, name: accounts.name})
			.from(accounts)
			.all()
			.map((row) => [row.id, row.name])
	);
	const categoryNames = new Map(
		db
			.select({id: categories.id, name: categories.name})
			.from(categories)
			.all()
			.map((row) => [row.id, row.name])
	);
	const rows = db.select().from(transactions).orderBy(desc(transactions.date), desc(transactions.id)).all();
	const autoFindings = new Map<number, SuspiciousFinding>(
		detectSuspiciousTransactions(
			rows.map((row) => ({
				id: row.id,
				accountId: row.accountId,
				date: row.date,
				amountCents: row.amountCents,
				label: row.label,
				categoryId: row.categoryId,
				type: row.type,
				quarantined: row.quarantined,
			})),
			todayIso
		).map((finding) => [finding.transactionId, finding])
	);

	const alertRows = db
		.select()
		.from(dataAlerts)
		.where(inArray(dataAlerts.check, [SUSPECT_CHECK, MANUAL_CHECK]))
		.all();
	const alertByKey = new Map(alertRows.map((alert) => [alert.key, alert]));

	const items: Array<SuspiciousTransactionItemDto> = [];
	const listedIds = new Set<number>();

	for (const row of rows) {
		const auto = autoFindings.get(row.id);
		const manualAlert = alertByKey.get(manualKey(row.id));
		const autoAlert = alertByKey.get(suspectKey(row.id));
		const hasManualOpen = manualAlert?.status === 'ouverte';
		const hasManualVerified = manualAlert?.status === 'ignoree';
		if (!auto && !hasManualOpen && !hasManualVerified) {
			continue;
		}
		listedIds.add(row.id);
		const isVerified =
			!row.quarantined &&
			(hasManualOpen
				? false
				: auto
					? autoAlert?.status === 'ignoree' || hasManualVerified
					: hasManualVerified);

		items.push({
			id: row.id,
			accountId: row.accountId,
			accountName: accountNames.get(row.accountId) ?? '',
			date: row.date,
			amountCents: row.amountCents,
			label: row.label,
			categoryId: row.categoryId,
			categoryName: row.categoryId !== null ? (categoryNames.get(row.categoryId) ?? null) : null,
			type: row.type as TransactionType,
			quarantined: row.quarantined,
			reason: hasManualOpen ? 'signalement_manuel' : (auto?.reason ?? 'signalement_manuel'),
			severity: hasManualOpen ? 'warning' : (auto?.severity ?? 'warning'),
			detail: hasManualOpen ? (manualAlert.message || 'Signalée pour vérification.') : (auto?.detail ?? manualAlert?.message ?? ''),
			note: manualAlert?.message ?? null,
			reviewStatus: isVerified ? 'verifiee' : 'a_verifier',
			manualFlag: Boolean(manualAlert),
		});
	}

	items.sort((a, b) => {
		if (a.reviewStatus !== b.reviewStatus) {
			return a.reviewStatus === 'a_verifier' ? -1 : 1;
		}
		return b.date.localeCompare(a.date) || b.id - a.id;
	});

	const pending = items.filter((item) => item.reviewStatus === 'a_verifier');
	const verifiedCount = items.length - pending.length;
	const duplicateCount = pending.filter((item) => item.reason === 'doublon').length;
	const pendingAmountCents = pending.reduce((sum, item) => sum + Math.abs(item.amountCents), 0);

	const flaggableTransactions = rows
		.filter((row) => !row.quarantined && !listedIds.has(row.id))
		.slice(0, MAX_FLAGGABLE)
		.map((row) => ({
			id: row.id,
			accountName: accountNames.get(row.accountId) ?? '',
			date: row.date,
			amountCents: row.amountCents,
			label: row.label,
		}));

	return {
		items,
		pendingCount: pending.length,
		verifiedCount,
		duplicateCount,
		pendingAmountCents,
		flaggableTransactions,
	};
};

const upsertAlert = (
	db: Db,
	{
		key,
		check,
		status,
		message,
		accountId,
		month,
	}: {
		key: string;
		check: string;
		status: 'ouverte' | 'ignoree' | 'resolue';
		message: string;
		accountId: number;
		month: string;
	}
): void => {
	const now = new Date().toISOString();
	const existing = db.select().from(dataAlerts).where(eq(dataAlerts.key, key)).get();
	if (existing) {
		db.update(dataAlerts)
			.set({status, message, updatedAt: now})
			.where(eq(dataAlerts.id, existing.id))
			.run();
		return;
	}
	db.insert(dataAlerts)
		.values({key, check, severity: 'warning', message, accountId, month, status, updatedAt: now})
		.run();
};

/** Enregistre un signalement manuel, marque une opération comme vérifiée ou la reclasse en virement interne. */
export const reviewSuspiciousTransaction = (
	db: Db,
	payload: unknown
): {transactionId: number; action: string} => {
	const input = reviewActionSchema.parse(payload);
	const row = db.select().from(transactions).where(eq(transactions.id, input.transactionId)).get();
	if (!row) {
		throw new NotFoundError(`Transaction ${input.transactionId} introuvable`);
	}
	const month = row.date.slice(0, 7);
	const now = new Date().toISOString();

	switch (input.action) {
		case 'flag': {
			upsertAlert(db, {
				key: manualKey(row.id),
				check: MANUAL_CHECK,
				status: 'ouverte',
				message: input.note || 'Signalée manuellement pour vérification.',
				accountId: row.accountId,
				month,
			});
			break;
		}
		case 'verify': {
			if (row.quarantined) {
				db.update(transactions).set({quarantined: false}).where(eq(transactions.id, row.id)).run();
			}
			const existingManual = db.select().from(dataAlerts).where(eq(dataAlerts.key, manualKey(row.id))).get();
			if (existingManual) {
				db.update(dataAlerts)
					.set({status: 'ignoree', updatedAt: now})
					.where(eq(dataAlerts.id, existingManual.id))
					.run();
			}
			upsertAlert(db, {
				key: suspectKey(row.id),
				check: SUSPECT_CHECK,
				status: 'ignoree',
				message: 'Opération vérifiée par l’utilisateur.',
				accountId: row.accountId,
				month,
			});
			break;
		}
		case 'unflag': {
			db.delete(dataAlerts).where(inArray(dataAlerts.key, [manualKey(row.id), suspectKey(row.id)])).run();
			break;
		}
		case 'mark_transfer': {
			db.update(transactions)
				.set({
					type: 'virement_interne',
					categoryId: null,
					categoryOrigin: 'utilisateur',
					quarantined: false,
				})
				.where(eq(transactions.id, row.id))
				.run();
			db.delete(dataAlerts).where(inArray(dataAlerts.key, [manualKey(row.id), suspectKey(row.id)])).run();
			break;
		}
	}

	return {transactionId: row.id, action: input.action};
};
