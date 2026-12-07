import 'server-only';
import {SOURCE_RANK} from '@core/interfaces/finance';
import type {Db} from '@server/db/client';
import {loans, loanSnapshots} from '@server/db/schema';
import {sourceIdOf} from '@server/importers/writer';
import {eq} from 'drizzle-orm';
import type {LoanSchedule} from './layout/amortization';

/**
 * Intègre le tableau d'amortissement vérifié d'un document de prêt : le crédit (reconnu par son établissement et son
 * numéro, sinon créé) reçoit sa mensualité et son taux imprimés s'ils manquent, puis chaque échéance devient un
 * encours prévu (`projection`) qui compte une fois sa date passée. Idempotent ; supprimer le document retire ses encours.
 */
export const integrateLoanSchedule = (db: Db, {documentId, sha256, schedule}: {documentId: number; sha256: string; schedule: LoanSchedule}): {loanId: number; rows: number} =>
	db.transaction((tx) => {
		const key = `pret:${schedule.institution}:${schedule.reference ?? sha256.slice(0, 12)}`.toLowerCase();
		const name = `Prêt ${schedule.institution}${schedule.reference ? ` ${schedule.reference}` : ''}`;
		const existing = tx.select().from(loans).where(eq(loans.key, key)).get();
		const loan =
			existing ??
			tx.insert(loans).values({key, name, monthlyPaymentCents: schedule.monthlyPaymentCents, annualRate: schedule.annualRate}).returning().get();
		if (existing) {
			// Une saisie de l'utilisateur prime : seuls les champs vides sont complétés
			tx.update(loans)
				.set({monthlyPaymentCents: existing.monthlyPaymentCents ?? schedule.monthlyPaymentCents, annualRate: existing.annualRate ?? schedule.annualRate})
				.where(eq(loans.id, existing.id))
				.run();
		}
		for (const row of schedule.rows) {
			const values = {
				loanId: loan.id,
				date: row.date,
				outstandingCents: row.outstandingCents,
				projection: true,
				documentId,
				source: 'document:pret',
				sourceRank: SOURCE_RANK.document,
				sourceId: sourceIdOf('document', sha256, 'echeance', row.date),
			};
			tx.insert(loanSnapshots)
				.values(values)
				.onConflictDoUpdate({target: [loanSnapshots.loanId, loanSnapshots.date], set: {outstandingCents: values.outstandingCents, projection: true, documentId, source: values.source, sourceRank: values.sourceRank, sourceId: values.sourceId}})
				.run();
		}
		return {loanId: loan.id, rows: schedule.rows.length};
	});
