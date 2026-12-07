import 'server-only';
import type {InterestMonthDto} from '@core/interfaces/api';
import {ESTIMATED_ASSET_CLASSES, SOURCE_RANK, type AssetClassCode} from '@core/interfaces/finance';
import {toCents} from '@core/metrics/money';
import {isMonthKey} from '@core/metrics/months';
import type {Db} from '@server/db/client';
import {accounts, assetClasses, institutions, performanceSnapshots} from '@server/db/schema';
import {sourceIdOf} from '@server/importers/writer';
import {and, eq, inArray, notInArray} from 'drizzle-orm';
import {DateTime} from 'luxon';
import {z} from 'zod';
import {NotFoundError} from './goals-write';
import {computedMonthGains} from './portfolio';

const monthSchema = z.string().refine(isMonthKey, 'Mois attendu au format AAAA-MM');

export const interestMonthSchema = z.object({
	month: monthSchema,
	entries: z.array(
		z.object({
			accountId: z.number().int(),
			/** En euros ; négatif possible (défaut de crowdlending, moins-value) ; `null` efface la saisie */
			gain: z.number().nullable(),
		})
	),
});

/** Les biens physiques (immobilier, véhicules, objets, métaux) ne rapportent pas d'intérêts. */
const EXCLUDED_CLASSES: ReadonlyArray<AssetClassCode> = ESTIMATED_ASSET_CLASSES;

/** Clé d'idempotence d'un gain par compte : une seule valeur par compte et par mois, quelle que soit la source. */
const accountGainSourceId = (accountId: number, month: string): string => sourceIdOf('gain-compte', accountId, month);

/**
 * Intérêts d'un mois : gain saisi pour chaque compte actif, et par classe le total Excel (colonne « Intérêts »)
 * face à la somme saisie, pour aider à répartir le total de la classe entre ses comptes. Chaque compte porte aussi son gain
 * calculé (positions valorisées ou intérêts reçus), proposé à la saisie.
 */
export const getInterestMonth = (db: Db, month: string, today: DateTime = DateTime.now()): InterestMonthDto => {
	const validMonth = monthSchema.parse(month);
	const computed = computedMonthGains(db, validMonth, today);
	const accountRows = db
		.select({id: accounts.id, name: accounts.name, institution: institutions.name, assetClass: assetClasses.code})
		.from(accounts)
		.innerJoin(institutions, eq(institutions.id, accounts.institutionId))
		.innerJoin(assetClasses, eq(assetClasses.id, accounts.assetClassId))
		.where(and(eq(accounts.active, true), notInArray(assetClasses.code, [...EXCLUDED_CLASSES])))
		.all();
	const gains = db
		.select({accountId: performanceSnapshots.accountId, assetClass: assetClasses.code, gainCents: performanceSnapshots.gainCents, source: performanceSnapshots.source})
		.from(performanceSnapshots)
		.innerJoin(assetClasses, eq(assetClasses.id, performanceSnapshots.assetClassId))
		.where(eq(performanceSnapshots.month, validMonth))
		.all();

	const byAccount = new Map(gains.filter((g) => g.accountId !== null).map((g) => [g.accountId, g]));
	const classCodes = [...new Set(accountRows.map((a) => a.assetClass as AssetClassCode))];
	return {
		month: validMonth,
		accounts: accountRows
			.map((account) => ({
				id: account.id,
				name: account.name,
				institution: account.institution,
				assetClass: account.assetClass as AssetClassCode, // codes contraints par ASSET_CLASS_CODES à l'écriture
				gainCents: byAccount.get(account.id)?.gainCents ?? null,
				source: byAccount.get(account.id)?.source ?? null,
				computedGainCents: computed.get(account.id)?.gainCents ?? null,
				computedFrom: computed.get(account.id)?.from ?? null,
			}))
			.sort((a, b) => a.name.localeCompare(b.name)),
		classes: classCodes.map((code) => {
			const recorded = gains.filter((g) => g.accountId === null && g.assetClass === code);
			const enteredCents = accountRows
				.filter((account) => account.assetClass === code)
				.reduce((sum, account) => sum + (byAccount.get(account.id)?.gainCents ?? computed.get(account.id)?.gainCents ?? 0), 0);
			return {
				assetClass: code,
				recordedCents: recorded.length === 0 ? null : recorded.reduce((sum, g) => sum + g.gainCents, 0),
				enteredCents,
			};
		}),
	};
};

/**
 * Enregistre les intérêts d'un mois, compte par compte : la saisie remplace la valeur existante du compte pour ce mois
 * (une seule ligne par compte et par mois), `null` l'efface. Les totaux Excel par classe ne sont jamais modifiés.
 */
export const saveInterestMonth = (db: Db, payload: unknown): InterestMonthDto => {
	const input = interestMonthSchema.parse(payload);
	const ids = input.entries.map((entry) => entry.accountId);
	const known = new Map(
		(ids.length === 0 ? [] : db.select({id: accounts.id, assetClassId: accounts.assetClassId}).from(accounts).where(inArray(accounts.id, ids)).all()).map((a) => [
			a.id,
			a.assetClassId,
		])
	);
	db.transaction((tx) => {
		for (const entry of input.entries) {
			const assetClassId = known.get(entry.accountId);
			if (assetClassId === undefined) {
				throw new NotFoundError(`Compte ${entry.accountId} introuvable`);
			}
			tx.delete(performanceSnapshots)
				.where(and(eq(performanceSnapshots.accountId, entry.accountId), eq(performanceSnapshots.month, input.month)))
				.run();
			if (entry.gain !== null) {
				tx.insert(performanceSnapshots)
					.values({
						assetClassId,
						accountId: entry.accountId,
						month: input.month,
						gainCents: toCents(entry.gain),
						source: 'saisie',
						sourceRank: SOURCE_RANK.saisie,
						sourceId: accountGainSourceId(entry.accountId, input.month),
					})
					.run();
			}
		}
	});
	return getInterestMonth(db, input.month);
};

