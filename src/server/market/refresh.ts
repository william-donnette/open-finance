import 'server-only';
import type {InstrumentKind} from '@core/interfaces/finance';
import {SOURCE_RANK} from '@core/interfaces/finance';
import {valuePortfolio, type FxRates} from '@core/metrics/market';
import {daysBetween} from '@core/metrics/portfolio-history';
import type {Db} from '@server/db/client';
import {accounts, balanceSnapshots, fxRates, holdings, instrumentPrices, instruments, profile} from '@server/db/schema';
import {BadRequestError} from '@server/http/responses';
import {sourceIdOf} from '@server/importers/writer';
import {and, eq, inArray, isNull, max, min} from 'drizzle-orm';
import {DateTime} from 'luxon';
import {yahooProvider, type QuoteProvider} from './quotes';

export interface MarketRefreshResult {
	readonly instruments: number;
	readonly priced: number;
	readonly unavailable: number;
	readonly accounts: number;
	readonly rates: number;
	/** Cours et taux historiques ajoutés (valorisation à une date passée) */
	readonly historyPoints: number;
	readonly at: string;
}

/** Marge d'historique demandée avant la première position connue d'un titre. */
const HISTORY_MARGIN_DAYS = 31;
/** Écart toléré avant de compléter un historique (week-ends, jours fériés). */
const HISTORY_GAP_DAYS = 5;

/**
 * Début de la période de cours à demander, ou `null` si l'historique est complet : depuis `needFrom` s'il commence
 * trop tard, sinon depuis le dernier cours antérieur à aujourd'hui s'il date de plus de quelques jours.
 */
export const missingHistoryFrom = (storedDates: ReadonlyArray<string>, needFrom: string, today: string): string | null => {
	const before = storedDates.filter((date) => date < today).sort((a, b) => a.localeCompare(b));
	const first = before[0];
	if (!first || daysBetween(needFrom, first) > HISTORY_GAP_DAYS) {
		return needFrom;
	}
	const last = before[before.length - 1] ?? first;
	return daysBetween(last, today) > HISTORY_GAP_DAYS ? last : null;
};

const shiftDays = (date: string, days: number): string => DateTime.fromISO(date).plus({days}).toISODate() ?? date;

/**
 * Historique des clôtures de chaque titre déjà détenu et des taux de change, depuis la première position documentée :
 * il permet de valoriser le portefeuille à une date passée. Seuls symboles, paires de devises et dates sortent.
 */
const backfillHistory = async (db: Db, provider: QuoteProvider, today: string): Promise<number> => {
	if (!provider.history) {
		return 0;
	}
	const fetchHistory = provider.history;
	const firstHeld = db.select({instrumentId: holdings.instrumentId, date: min(holdings.date)}).from(holdings).groupBy(holdings.instrumentId).all();
	let added = 0;
	let earliest = null as string | null;
	for (const {instrumentId, date} of firstHeld) {
		const instrument = db.select().from(instruments).where(eq(instruments.id, instrumentId)).get();
		if (!date || !instrument || instrument.kind === 'non_cote' || instrument.quoteUnavailable) {
			continue;
		}
		const needFrom = shiftDays(date, -HISTORY_MARGIN_DAYS);
		earliest = earliest === null || needFrom < earliest ? needFrom : earliest;
		try {
			let symbol = instrument.quoteSymbol;
			if (!symbol) {
				symbol = await provider.resolve({isin: instrument.isin, symbol: instrument.symbol, kind: instrument.kind as InstrumentKind});
				db.update(instruments)
					.set(symbol ? {quoteSymbol: symbol} : {quoteUnavailable: true})
					.where(eq(instruments.id, instrument.id))
					.run();
			}
			const stored = db.select({date: instrumentPrices.date}).from(instrumentPrices).where(eq(instrumentPrices.instrumentId, instrument.id)).all();
			const from = symbol ? missingHistoryFrom(stored.map((row) => row.date), needFrom, today) : null;
			const result = symbol && from ? await fetchHistory(symbol, from, today) : null;
			if (!result) {
				continue;
			}
			if (!instrument.currency) {
				db.update(instruments).set({currency: result.currency}).where(eq(instruments.id, instrument.id)).run();
			}
			for (const point of result.points) {
				added += db
					.insert(instrumentPrices)
					.values({instrumentId: instrument.id, date: point.date, price: point.close, currency: result.currency})
					.onConflictDoNothing()
					.run().changes;
			}
		} catch (error) {
			console.warn(`Historique indisponible pour ${instrument.name} :`, error instanceof Error ? error.message : error);
		}
	}
	if (earliest === null) {
		return added;
	}
	const currencies = new Set(
		db.select({currency: instruments.currency}).from(instruments).all().map((row) => row.currency).filter((currency): currency is string => !!currency && currency !== 'EUR')
	);
	for (const currency of currencies) {
		try {
			const stored = db.select({date: fxRates.date}).from(fxRates).where(eq(fxRates.currency, currency)).all();
			const from = missingHistoryFrom(stored.map((row) => row.date), earliest, today);
			const result = from ? await fetchHistory(`EUR${currency}=X`, from, today) : null;
			for (const point of result?.points ?? []) {
				added += db.insert(fxRates).values({currency, date: point.date, perEur: point.close, source: provider.name}).onConflictDoNothing().run().changes;
			}
		} catch (error) {
			console.warn(`Historique du taux ${currency} indisponible :`, error instanceof Error ? error.message : error);
		}
	}
	return added;
};

/** Dernières positions documentées de chaque compte (positions du document le plus récent). */
export const latestHoldings = (db: Db): Array<typeof holdings.$inferSelect> => {
	const latest = db
		.select({accountId: holdings.accountId, date: max(holdings.date)})
		.from(holdings)
		.groupBy(holdings.accountId)
		.all();
	return latest.flatMap(({accountId, date}) =>
		date ? db.select().from(holdings).where(and(eq(holdings.accountId, accountId), eq(holdings.date, date))).all() : []
	);
};

/** Taux de change du jour connus (dernier taux de chaque devise). */
export const latestRates = (db: Db): FxRates => {
	const rows = db.select().from(fxRates).all();
	const best = new Map<string, {date: string; perEur: number}>();
	for (const row of rows) {
		const current = best.get(row.currency);
		if (!current || row.date > current.date) {
			best.set(row.currency, {date: row.date, perEur: row.perEur});
		}
	}
	return Object.fromEntries([...best.entries()].map(([currency, rate]) => [currency, rate.perEur]));
};

/**
 * Actualise cours et taux de change, puis la valeur de marché de chaque compte dont toutes les positions ont un cours :
 * quantités du dernier document officiel × cours du jour. Cette valeur (source `marche`) ne remplace jamais un solde
 * issu d'un document. Refusé tant que l'utilisateur n'a pas activé le suivi des cours dans les paramètres.
 */
export const refreshMarket = async (
	db: Db,
	{provider = yahooProvider, now = DateTime.now()}: {provider?: QuoteProvider; now?: DateTime} = {}
): Promise<MarketRefreshResult> => {
	const settings = db.select().from(profile).where(eq(profile.id, 1)).get();
	if (!settings?.marketDataEnabled) {
		throw new BadRequestError('Suivi des cours désactivé : activez-le dans Paramètres → Cours et devises');
	}
	const today = now.toISODate() ?? '';
	const at = now.toISO() ?? '';
	const held = latestHoldings(db);
	const ids = [...new Set(held.map((row) => row.instrumentId))];
	const rows = ids.length ? db.select().from(instruments).where(inArray(instruments.id, ids)).all() : [];
	let priced = 0;
	let unavailable = 0;
	for (const instrument of rows) {
		if (instrument.kind === 'non_cote') {
			unavailable++;
			continue;
		}
		try {
			let symbol = instrument.quoteSymbol;
			if (!symbol) {
				symbol = await provider.resolve({isin: instrument.isin, symbol: instrument.symbol, kind: instrument.kind as InstrumentKind});
				db.update(instruments)
					.set(symbol ? {quoteSymbol: symbol, quoteUnavailable: false} : {quoteUnavailable: true})
					.where(eq(instruments.id, instrument.id))
					.run();
			}
			const result = symbol ? await provider.quote(symbol) : null;
			if (!result) {
				unavailable++;
				continue;
			}
			db.update(instruments)
				.set({lastPrice: result.price, currency: result.currency, lastPriceAt: result.at})
				.where(eq(instruments.id, instrument.id))
				.run();
			db.insert(instrumentPrices)
				.values({instrumentId: instrument.id, date: today, price: result.price, currency: result.currency})
				.onConflictDoUpdate({
					target: [instrumentPrices.instrumentId, instrumentPrices.date],
					set: {price: result.price, currency: result.currency},
				})
				.run();
			priced++;
		} catch (error) {
			unavailable++;
			console.warn(`Cours indisponible pour ${instrument.name} :`, error instanceof Error ? error.message : error);
		}
	}

	// Taux de change : devises de cotation, devises des comptes et devise d'affichage
	const fresh = db.select({currency: instruments.currency}).from(instruments).all();
	const accountCurrencies = db.select({currency: accounts.currency}).from(accounts).all();
	const currencies = new Set(
		[...fresh, ...accountCurrencies, {currency: settings.displayCurrency}]
			.map((row) => row.currency)
			.filter((currency): currency is string => !!currency && currency !== 'EUR')
	);
	let rates = 0;
	for (const currency of currencies) {
		try {
			const perEur = await provider.fxPerEur(currency);
			if (perEur) {
				db.insert(fxRates)
					.values({currency, date: today, perEur, source: provider.name})
					.onConflictDoUpdate({target: [fxRates.currency, fxRates.date], set: {perEur, source: provider.name}})
					.run();
				rates++;
			}
		} catch (error) {
			console.warn(`Taux ${currency} indisponible :`, error instanceof Error ? error.message : error);
		}
	}

	const historyPoints = await backfillHistory(db, provider, today);

	// Valeur de marché de chaque compte dont toutes les positions ont un cours
	const fx = latestRates(db);
	const prices = new Map(db.select().from(instruments).all().map((row) => [row.id, row]));
	const byAccount = Map.groupBy(held, (row) => row.accountId);
	let valued = 0;
	for (const [accountId, positions] of byAccount) {
		const valuation = valuePortfolio(
			positions.map((position) => {
				const instrument = prices.get(position.instrumentId);
				return {
					quantity: position.quantity,
					documentValueCents: position.valueCents,
					unitCost: position.unitCost,
					price: instrument?.lastPrice ?? null,
					priceCurrency: instrument?.currency ?? null,
				};
			}),
			fx
		);
		const accountValueCents = valuation.marketValueCents ?? valuation.estimatedMarketValueCents;
		if (accountValueCents === null) {
			continue;
		}
		const values = {
			accountId,
			date: today,
			valueCents: accountValueCents,
			documentId: null,
			source: `marche:${provider.name}`,
			sourceRank: SOURCE_RANK.marche,
			sourceId: sourceIdOf('marche', accountId, today),
		};
		db.insert(balanceSnapshots)
			.values(values)
			.onConflictDoUpdate({
				target: [balanceSnapshots.accountId, balanceSnapshots.date],
				set: {...values, importedAt: new Date().toISOString()},
				setWhere: isNull(balanceSnapshots.documentId),
			})
			.run();
		valued++;
	}
	db.update(profile).set({marketDataAt: at}).where(eq(profile.id, 1)).run();
	return {instruments: rows.length, priced, unavailable, accounts: valued, rates, historyPoints, at};
};
