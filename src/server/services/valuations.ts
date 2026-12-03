import 'server-only';
import {toCents} from '@core/metrics/money';
import type {Db} from '@server/db/client';
import {accounts, balanceSnapshots} from '@server/db/schema';
import {emptyReport, upsertBalance} from '@server/importers/writer';
import {runChecks} from '@server/checks/run-checks';
import {and, desc, eq, lt} from 'drizzle-orm';
import {DateTime} from 'luxon';
import {z} from 'zod';
import {NotFoundError} from './goals-write';

export const valuationSchema = z.object({
	accountId: z.number().int(),
	date: z.string().date(),
	/** En euros, saisi dans le formulaire */
	value: z.number().min(0, 'Le montant doit être positif'),
	/** Confirme une variation de plus de 20 % */
	confirm: z.boolean().default(false),
});

export type ValuationResult =
	| {status: 'enregistre'; valueCents: number}
	| {status: 'a_confirmer'; previousCents: number; previousDate: string; change: number};

const CONFIRMATION_THRESHOLD = 0.2;

/**
 * Saisie rapide d'une valorisation manuelle (assurance-vie, crowdfunding, véhicule, logement…) : montant positif, date passée,
 * et confirmation demandée si l'écart avec la valeur précédente dépasse 20 %.
 */
export const saveValuation = (db: Db, payload: unknown, today: DateTime = DateTime.now()): ValuationResult => {
	const input = valuationSchema.parse(payload);
	if (input.date > (today.toISODate() ?? '')) {
		throw new z.ZodError([{code: 'custom', path: ['date'], message: 'La date ne peut pas être dans le futur', input: input.date}]);
	}
	if (!db.select({id: accounts.id}).from(accounts).where(eq(accounts.id, input.accountId)).get()) {
		throw new NotFoundError(`Compte ${input.accountId} introuvable`);
	}
	const valueCents = toCents(input.value);
	const previous = db
		.select()
		.from(balanceSnapshots)
		.where(and(eq(balanceSnapshots.accountId, input.accountId), lt(balanceSnapshots.date, input.date)))
		.orderBy(desc(balanceSnapshots.date))
		.get();
	if (previous && previous.valueCents > 0 && !input.confirm) {
		const change = (valueCents - previous.valueCents) / previous.valueCents;
		if (Math.abs(change) > CONFIRMATION_THRESHOLD) {
			return {status: 'a_confirmer', previousCents: previous.valueCents, previousDate: previous.date, change};
		}
	}
	upsertBalance(db, emptyReport(), {accountId: input.accountId, date: input.date, valueCents, source: {label: 'saisie', kind: 'saisie'}});
	runChecks(db, today);
	return {status: 'enregistre', valueCents};
};
