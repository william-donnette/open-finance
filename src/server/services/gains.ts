import 'server-only';
import type {GainsDto, ReceivedGainDto} from '@core/interfaces/api';
import {receivedGainKind, receivedGainsOfYear, type ReceivedGain} from '@core/metrics/gains';
import type {Db} from '@server/db/client';
import {DateTime} from 'luxon';
import {z} from 'zod';
import {loadFinanceData} from './finance-data';
import {dividendOwners} from './portfolio';

export const gainsYearSchema = z.coerce.number().int().min(1990).max(2100);

/**
 * Gains réellement reçus sur une année civile, mois par mois : intérêts, dividendes, saveback, cashback, parrainage et
 * primes, lus sur les opérations créditées (aucune plus-value latente). Chaque gain garde sa provenance ; un dividende
 * versé sur un compte espèces est rattaché au compte qui détient le titre.
 */
export const getGains = (db: Db, rawYear: unknown, today: DateTime = DateTime.now()): GainsDto => {
	const year = gainsYearSchema.parse(rawYear ?? today.year);
	const data = loadFinanceData(db);
	const owners = dividendOwners(db);
	const gains: Array<ReceivedGain> = data.transactions.flatMap((t) => {
		const kind = receivedGainKind(t.type, t.label);
		return kind && t.amountCents > 0
			? [{id: t.id, accountId: owners.get(t.id) ?? t.accountId, date: t.date, label: t.label, kind, amountCents: t.amountCents}]
			: [];
	});
	const result = receivedGainsOfYear({year, today: today.toISODate() ?? '', gains});
	const accountById = new Map(data.accounts.map((account) => [account.id, account]));
	const origin = (accountId: number) => ({accountName: accountById.get(accountId)?.name ?? '', institution: accountById.get(accountId)?.institution ?? ''});
	const firstYear = gains.reduce((min, gain) => Math.min(min, Number(gain.date.slice(0, 4))), today.year);
	return {
		...result,
		years: Array.from({length: today.year - firstYear + 1}, (_, index) => today.year - index),
		months: result.months.map((month) => ({...month, items: month.items.map((item): ReceivedGainDto => ({...item, ...origin(item.accountId)}))})),
		sources: result.sources.map((source) => ({...source, ...origin(source.accountId)})),
	};
};
