import 'server-only';
import type {MarketSettingsDto, PositionDto, PositionsDto} from '@core/interfaces/api';
import {DISPLAY_CURRENCIES, type DisplayCurrency, type InstrumentKind} from '@core/interfaces/finance';
import {dailyChangeRate, valueHolding} from '@core/metrics/market';
import {gainRateOf} from '@core/metrics/portfolio-history';
import {runChecks} from '@server/checks/run-checks';
import type {Db} from '@server/db/client';
import {accounts, institutions, instrumentPrices, instruments, profile} from '@server/db/schema';
import {BadRequestError} from '@server/http/responses';
import {latestHoldings, latestRates} from '@server/market/refresh';
import {loadDocumentRefs} from '@server/services/finance-data';
import {currentPositionCosts, positionCostKey} from '@server/services/portfolio';
import {DateTime} from 'luxon';
import {eq} from 'drizzle-orm';
import {z} from 'zod';

const settingsRow = (db: Db): typeof profile.$inferSelect => {
	const row = db.select().from(profile).where(eq(profile.id, 1)).get();
	if (!row) {
		throw new Error('Profil absent');
	}
	return row;
};

/** Devise d'affichage, son dernier taux connu et l'état du suivi des cours. */
export const getMarketSettings = (db: Db): MarketSettingsDto => {
	const row = settingsRow(db);
	const currency = (DISPLAY_CURRENCIES as ReadonlyArray<string>).includes(row.displayCurrency)
		? (row.displayCurrency as DisplayCurrency)
		: 'EUR';
	return {
		displayCurrency: currency,
		displayRate: currency === 'EUR' ? 1 : (latestRates(db)[currency] ?? null),
		marketDataEnabled: row.marketDataEnabled,
		marketDataAt: row.marketDataAt,
	};
};

export const marketSettingsSchema = z.object({
	displayCurrency: z.enum(DISPLAY_CURRENCIES).optional(),
	marketDataEnabled: z.boolean().optional(),
});

export const saveMarketSettings = (db: Db, input: z.infer<typeof marketSettingsSchema>): MarketSettingsDto => {
	db.update(profile)
		.set({
			...(input.displayCurrency ? {displayCurrency: input.displayCurrency} : {}),
			...(input.marketDataEnabled === undefined ? {} : {marketDataEnabled: input.marketDataEnabled}),
			updatedAt: new Date().toISOString(),
		})
		.where(eq(profile.id, 1))
		.run();
	return getMarketSettings(db);
};

/**
 * Positions détenues (dernier document de chaque compte) valorisées au dernier cours connu. Sans prix de revient
 * imprimé, celui reconstitué depuis les ordres d'achat et de vente sert au calcul de la plus-value latente.
 */
export const getPositions = (db: Db, today: DateTime = DateTime.now()): PositionsDto => {
	const rebuiltCosts = currentPositionCosts(db, today.toISODate() ?? '');
	const settings = settingsRow(db);
	const rates = latestRates(db);
	const refs = loadDocumentRefs(db);
	const accountRows = new Map(db.select().from(accounts).all().map((row) => [row.id, row]));
	const institutionName = new Map(db.select().from(institutions).all().map((row) => [row.id, row.name]));
	const instrumentRows = new Map(db.select().from(instruments).all().map((row) => [row.id, row]));
	const pricesByInstrument = new Map<number, Array<{date: string; price: number}>>();
	for (const row of db
		.select({instrumentId: instrumentPrices.instrumentId, date: instrumentPrices.date, price: instrumentPrices.price})
		.from(instrumentPrices)
		.all()) {
		pricesByInstrument.set(row.instrumentId, [...(pricesByInstrument.get(row.instrumentId) ?? []), {date: row.date, price: row.price}]);
	}
	const dailyByInstrument = new Map<number, number | null>(
		[...pricesByInstrument.entries()].map(([instrumentId, points]) => [instrumentId, dailyChangeRate(points)])
	);
	const items: Array<PositionDto> = latestHoldings(db).flatMap((holding) => {
		const account = accountRows.get(holding.accountId);
		const instrument = instrumentRows.get(holding.instrumentId);
		if (!account || !instrument) {
			return [];
		}
		const rebuilt = holding.unitCost === null ? rebuiltCosts.get(positionCostKey(account.id, instrument.id)) : undefined;
		// Prix de revient unitaire reconstitué à la date du jour : coût des titres détenus ÷ quantité détenue
		const rebuiltUnitCost = rebuilt && rebuilt.costCents !== null && rebuilt.quantity > 0 ? rebuilt.costCents / 100 / rebuilt.quantity : null;
		const valuation = valueHolding(
			{
				quantity: holding.quantity,
				documentValueCents: holding.valueCents,
				unitCost: holding.unitCost ?? rebuiltUnitCost,
				price: instrument.lastPrice,
				priceCurrency: instrument.currency,
			},
			rates
		);
		return [
			{
				accountId: account.id,
				accountName: account.name,
				institution: institutionName.get(account.institutionId) ?? '',
				instrumentId: instrument.id,
				name: instrument.name,
				isin: instrument.isin,
				symbol: instrument.symbol,
				kind: instrument.kind as InstrumentKind,
				quantity: holding.quantity,
				documentDate: holding.date,
				documentValueCents: holding.valueCents,
				unitCost: holding.unitCost ?? rebuiltUnitCost,
				costCents: valuation.costCents,
				costSource: holding.unitCost !== null ? 'document' : rebuiltUnitCost !== null ? 'ordres' : null,
				lastPrice: instrument.lastPrice,
				priceCurrency: instrument.currency,
				lastPriceAt: instrument.lastPriceAt,
				marketValueCents: valuation.marketValueCents,
				gainCents: valuation.gainCents,
				gainRate: gainRateOf(valuation.gainCents, valuation.costCents),
				dailyChangeRate: dailyByInstrument.get(instrument.id) ?? null,
				document: holding.documentId ? (refs.get(holding.documentId) ?? null) : null,
			},
		];
	});
	return {
		items,
		documentValueCents: items.reduce((sum, item) => sum + item.documentValueCents, 0),
		currentValueCents: items.reduce((sum, item) => sum + (item.marketValueCents ?? item.documentValueCents), 0),
		pricedCount: items.filter((item) => item.marketValueCents !== null).length,
		marketDataEnabled: settings.marketDataEnabled,
		marketDataAt: settings.marketDataAt,
	};
};

/**
 * Réinitialise le symbole de cotation et l'historique des cours mis en cache d'un instrument (utile lorsqu'un
 * symbole erroné a été résolu) puis relance les contrôles pour résoudre l'alerte de cours suspect.
 */
export const resetInstrumentQuote = (db: Db, instrumentId: number): {readonly instrumentId: number; readonly name: string} => {
	const existing = db
		.select({id: instruments.id, name: instruments.name})
		.from(instruments)
		.where(eq(instruments.id, instrumentId))
		.get();
	if (!existing) {
		throw new BadRequestError(`Instrument ${instrumentId} introuvable`);
	}
	db.transaction((tx) => {
		tx.update(instruments)
			.set({quoteSymbol: null, quoteUnavailable: false, lastPrice: null, lastPriceAt: null})
			.where(eq(instruments.id, instrumentId))
			.run();
		tx.delete(instrumentPrices).where(eq(instrumentPrices.instrumentId, instrumentId)).run();
	});
	runChecks(db);
	return {instrumentId: existing.id, name: existing.name};
};
