import 'server-only';
import type {PortfolioAccountDto, PortfolioAtDto, PortfolioHistoryDto, PortfolioPositionDto} from '@core/interfaces/api';
import {YIELD_TRANSACTION_TYPES, type InstrumentKind, type TransactionType} from '@core/interfaces/finance';
import type {FxPoint} from '@core/metrics/market';
import {addMonths, currentMonth, monthOf, monthRange} from '@core/metrics/months';
import {
	buildPortfolioHistory,
	gainRateOf,
	isFreshValue,
	inferredSnapshotTrades,
	lastDayOfMonth,
	periodGainCents,
	portfolioTotals,
	positionAt,
	sampleWeeklyDates,
	type HoldingSnapshot,
	type PortfolioAccountBalance,
	type PortfolioHistoryPoint,
	type PositionAt,
	type PricePoint,
	type TradeEvent,
} from '@core/metrics/portfolio-history';
import type {Db} from '@server/db/client';
import {accounts, assetClasses, balanceSnapshots, fxRates, holdings, institutions, instrumentPrices, instruments, profile, transactions} from '@server/db/schema';
import {instrumentInLabel, matchInstrument, matchInstrumentByLabel, parseTradeLabel} from '@server/market/trades';
import {and, eq, gte, inArray, lte, sql} from 'drizzle-orm';
import {DateTime} from 'luxon';
import {z} from 'zod';

/** Historique d'une position (un titre dans un compte) : relevés et ordres rapprochés. */
interface PositionHistory {
	readonly accountId: number;
	readonly instrumentId: number;
	readonly snapshots: Array<HoldingSnapshot>;
	readonly trades: Array<TradeEvent>;
}

interface PortfolioInputs {
	readonly positions: ReadonlyArray<PositionHistory>;
	readonly prices: ReadonlyMap<number, ReadonlyArray<PricePoint>>;
	readonly fx: ReadonlyArray<FxPoint>;
	readonly instruments: ReadonlyMap<number, typeof instruments.$inferSelect>;
	readonly accounts: ReadonlyMap<number, {name: string; institution: string}>;
	readonly firstDate: string | null;
	/** Plus ancienne date entre relevés de positions et ordres rapprochés (pour les gains mensuels) */
	readonly firstActivityDate: string | null;
	/** Dividendes reçus sur un compte espèces → compte qui détient le titre */
	readonly dividendOwners: ReadonlyMap<number, number>;
	/** Flux de projets participatifs payés depuis un compte espèces → compte de prêts associé */
	readonly loanAttributions: ReadonlyArray<{readonly accountId: number; readonly date: string; readonly cashCents: number}>;
}

const positionKey = (accountId: number, instrumentId: number): string => `${accountId}:${instrumentId}`;

/**
 * Charge relevés de positions, ordres et cours. Les ordres d'un établissement (lus sur ses relevés d'espèces) sont
 * rattachés au compte du même établissement qui détient le titre ; un ordre sans titre rapproché est ignoré.
 */
const loadPortfolioInputs = (db: Db): PortfolioInputs => {
	const accountRows = db
		.select({
			id: accounts.id,
			name: accounts.name,
			assetClass: assetClasses.code,
			envelope: accounts.envelope,
			institutionId: accounts.institutionId,
			institution: institutions.name,
		})
		.from(accounts)
		.innerJoin(assetClasses, eq(assetClasses.id, accounts.assetClassId))
		.innerJoin(institutions, eq(institutions.id, accounts.institutionId))
		.all();
	const accountById = new Map(accountRows.map((row) => [row.id, row]));
	const instrumentById = new Map(db.select().from(instruments).all().map((row) => [row.id, row]));

	const histories = new Map<string, PositionHistory>();
	let firstDate = null as string | null;
	for (const row of db.select().from(holdings).all()) {
		const key = positionKey(row.accountId, row.instrumentId);
		const history = histories.get(key) ?? {accountId: row.accountId, instrumentId: row.instrumentId, snapshots: [], trades: []};
		history.snapshots.push({date: row.date, quantity: row.quantity, valueCents: row.valueCents, unitCost: row.unitCost});
		histories.set(key, history);
		firstDate = firstDate === null || row.date < firstDate ? row.date : firstDate;
	}

	// Titres détenus par établissement, avec le compte qui les porte (le dernier relevé l'emporte)
	const heldByInstitution = new Map<number, Map<number, {accountId: number; date: string}>>();
	for (const history of histories.values()) {
		const institutionId = accountById.get(history.accountId)?.institutionId;
		if (institutionId === undefined) {
			continue;
		}
		const held = heldByInstitution.get(institutionId) ?? new Map<number, {accountId: number; date: string}>();
		const last = history.snapshots.reduce((max, snapshot) => (snapshot.date > max ? snapshot.date : max), '');
		const current = held.get(history.instrumentId);
		if (!current || last > current.date) {
			held.set(history.instrumentId, {accountId: history.accountId, date: last});
		}
		heldByInstitution.set(institutionId, held);
	}

	// Unique compte de financement participatif par établissement (pour rattacher capital investi, remboursements et intérêts du compte espèces)
	const crowdAccountsByInst = new Map<number, Array<number>>();
	for (const row of accountRows) {
		if (row.assetClass === 'crowdlending' || row.assetClass === 'crowdfunding') {
			crowdAccountsByInst.set(row.institutionId, [...(crowdAccountsByInst.get(row.institutionId) ?? []), row.id]);
		}
	}
	const uniqueCrowdAccount = new Map<number, number>(
		[...crowdAccountsByInst.entries()]
			.filter(([, ids]) => ids.length === 1 && ids[0] !== undefined)
			.map(([instId, ids]) => [instId, ids[0]!])
	);

	const institutionIds = [...new Set([...heldByInstitution.keys(), ...uniqueCrowdAccount.keys()])];
	const cashAccountIds = accountRows.filter((row) => institutionIds.includes(row.institutionId)).map((row) => row.id);
	const operations = cashAccountIds.length
		? db
				.select({id: transactions.id, accountId: transactions.accountId, date: transactions.date, amountCents: transactions.amountCents, label: transactions.label, type: transactions.type})
				.from(transactions)
				.where(and(inArray(transactions.accountId, cashAccountIds), eq(transactions.quarantined, false)))
				.all()
		: [];
	const dividendOwners = new Map<number, number>();
	const loanAttributions: Array<{accountId: number; date: string; cashCents: number}> = [];
	const CROWD_FLOW_RE = /\bINVESTISSEMENT\b|\bSOUSCRIPTION\b|\bREMBOURSEMENT (?:DE )?(?:CAPITAL|PRINCIPAL)\b|\bINTERETS NETS\b/i;
	for (const operation of operations) {
		const parsed = parseTradeLabel(operation.label, operation.type);
		const sourceAccount = accountById.get(operation.accountId);
		const institutionId = sourceAccount?.institutionId;
		const crowdId = institutionId === undefined ? undefined : uniqueCrowdAccount.get(institutionId);
		if (crowdId !== undefined && sourceAccount?.envelope === 'courant') {
			const normalizedOpLabel = operation.label.normalize('NFD').replace(/[̀-ͯ]/g, '');
			if (operation.type === 'interet' && CROWD_FLOW_RE.test(normalizedOpLabel)) {
				dividendOwners.set(operation.id, crowdId);
				loanAttributions.push({accountId: crowdId, date: operation.date, cashCents: operation.amountCents});
				continue;
			}
			if (CROWD_FLOW_RE.test(normalizedOpLabel) && operation.amountCents !== 0) {
				loanAttributions.push({accountId: crowdId, date: operation.date, cashCents: operation.amountCents});
				continue;
			}
		}
		const held = institutionId === undefined ? undefined : heldByInstitution.get(institutionId);
		const excludedTexts = [
			sourceAccount?.name ?? '',
			sourceAccount?.institution ?? '',
			...new Set([...(held?.values() ?? [])].map((entry) => accountById.get(entry.accountId)?.name ?? '')),
		].filter(Boolean);
		if (operation.type === 'dividende' && held) {
			const heldInstruments = [...held.keys()].flatMap((id) => instrumentById.get(id) ?? []);
			// Dividende versé sur le compte espèces : rattaché au compte qui détient le titre
			const owner = instrumentInLabel(operation.label, heldInstruments, excludedTexts);
			const holder = owner ? held.get(owner.id) : undefined;
			if (holder) {
				dividendOwners.set(operation.id, holder.accountId);
			} else if (sourceAccount?.envelope === 'courant') {
				// Dividende agrégé sans nom de titre précis (« Dividende actions ETF… ») : rattaché à l'unique compte-titres de l'établissement
				const stockAccounts = new Set(
					heldInstruments
						.filter((instrument) => instrument.kind !== 'crypto' && instrument.kind !== 'non_cote')
						.flatMap((instrument) => {
							const entry = held.get(instrument.id);
							return entry ? [entry.accountId] : [];
						})
				);
				if (stockAccounts.size === 1) {
					const [onlyAccountId] = stockAccounts;
					if (onlyAccountId !== undefined) {
						dividendOwners.set(operation.id, onlyAccountId);
					}
				}
			}
			continue;
		}
		const isOrder = parsed !== null || operation.type === 'achat_titre' || operation.type === 'vente_titre';
		if (!isOrder || !held || operation.amountCents === 0) {
			continue;
		}
		const candidates = [...held.keys()].flatMap((id) => {
			const instrument = instrumentById.get(id);
			return instrument ? [instrument] : [];
		});
		// Ordre sans ISIN imprimé (« Ordre d'achat Private Markets ») : rapproché par un mot du nom du titre
		const instrument = parsed ? matchInstrument(parsed, candidates) : matchInstrumentByLabel(operation.label, candidates, excludedTexts);
		const owner = instrument ? held.get(instrument.id) : undefined;
		if (!instrument || !owner) {
			continue;
		}
		histories.get(positionKey(owner.accountId, instrument.id))?.trades.push({id: operation.id, date: operation.date, quantity: parsed?.quantity ?? null, cashCents: operation.amountCents});
	}

	// Titre sans aucun ordre rapproché (relevés d'espèces non fournis) : achats et ventes déduits de ses relevés successifs
	const statementDates = new Map<number, Set<string>>();
	for (const history of histories.values()) {
		const dates = statementDates.get(history.accountId) ?? new Set<string>();
		history.snapshots.forEach((snapshot) => dates.add(snapshot.date));
		statementDates.set(history.accountId, dates);
	}
	for (const history of histories.values()) {
		if (history.trades.length === 0) {
			history.trades.push(...inferredSnapshotTrades([...(statementDates.get(history.accountId) ?? [])].sort((a, b) => a.localeCompare(b)), history.snapshots));
		}
	}

	const firstTradeDate = [...histories.values()]
		.flatMap((history) => history.trades.map((trade) => trade.date))
		.reduce<string | null>((min, date) => (min === null || date < min ? date : min), null);

	const prices = new Map<number, Array<PricePoint>>();
	for (const row of db.select().from(instrumentPrices).all()) {
		prices.set(row.instrumentId, [...(prices.get(row.instrumentId) ?? []), {date: row.date, price: row.price, currency: row.currency}]);
	}
	return {
		positions: [...histories.values()],
		prices,
		fx: db.select({currency: fxRates.currency, date: fxRates.date, perEur: fxRates.perEur}).from(fxRates).all(),
		instruments: instrumentById,
		accounts: new Map(accountRows.map((row) => [row.id, {name: row.name, institution: row.institution}])),
		firstDate,
		firstActivityDate:
			firstDate && firstTradeDate ? (firstTradeDate < firstDate ? firstTradeDate : firstDate) : (firstDate ?? firstTradeDate),
		dividendOwners,
		loanAttributions,
	};
};

const valueHistory = (inputs: PortfolioInputs, history: PositionHistory, date: string): PositionAt | null =>
	positionAt({snapshots: history.snapshots, trades: history.trades, prices: inputs.prices.get(history.instrumentId) ?? [], fx: inputs.fx}, date);

export const portfolioDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date attendue au format AAAA-MM-JJ');

/**
 * Portefeuille à une date (fin de journée) : pour chaque position détenue ou vendue, quantité, prix de revient,
 * valeur, plus-value latente et plus-values réalisées jusqu'à cette date.
 */
export const getPortfolioAt = (db: Db, rawDate: string): PortfolioAtDto => {
	const date = portfolioDateSchema.parse(rawDate);
	const inputs = loadPortfolioInputs(db);
	const byAccount = new Map<number, Array<PortfolioPositionDto>>();
	for (const history of inputs.positions) {
		const valued = valueHistory(inputs, history, date);
		const instrument = inputs.instruments.get(history.instrumentId);
		if (!valued || !instrument || (valued.quantity === 0 && valued.realizedGainCents === 0)) {
			continue;
		}
		byAccount.set(history.accountId, [
			...(byAccount.get(history.accountId) ?? []),
			{
				instrumentId: instrument.id,
				name: instrument.name,
				isin: instrument.isin,
				kind: instrument.kind as InstrumentKind,
				quantity: valued.quantity,
				costCents: valued.costCents,
				costSource: valued.costSource,
				valueCents: valued.valueCents,
				valueSource: valued.valueSource,
				valueDate: valued.valueDate,
				gainCents: valued.gainCents,
				realizedGainCents: valued.realizedGainCents,
				estimated: valued.estimated,
				gainRate: gainRateOf(valued.gainCents, valued.costCents),
			},
		]);
	}
	const accountList: Array<PortfolioAccountDto> = [...byAccount.entries()]
		.map(([accountId, positions]) => ({
			accountId,
			accountName: inputs.accounts.get(accountId)?.name ?? '',
			institution: inputs.accounts.get(accountId)?.institution ?? '',
			totals: portfolioTotals(positions),
			positions: positions.sort((a, b) => (b.valueCents ?? 0) - (a.valueCents ?? 0)),
		}))
		.sort((a, b) => b.totals.valueCents - a.totals.valueCents);
	return {
		date,
		accounts: accountList,
		totals: portfolioTotals(accountList.flatMap((account) => account.positions)),
		firstDate: inputs.firstDate,
		marketDataEnabled: db.select({enabled: profile.marketDataEnabled}).from(profile).where(eq(profile.id, 1)).get()?.enabled ?? false,
	};
};

/** Prix de revient du jour de chaque position, pour la page Positions (clé `compte:titre`). */
export const currentPositionCosts = (db: Db, date: string): ReadonlyMap<string, Pick<PositionAt, 'quantity' | 'costCents' | 'costSource'>> => {
	const inputs = loadPortfolioInputs(db);
	const costs = new Map<string, Pick<PositionAt, 'quantity' | 'costCents' | 'costSource'>>();
	for (const history of inputs.positions) {
		const position = valueHistory(inputs, history, date);
		if (position) {
			costs.set(positionKey(history.accountId, history.instrumentId), {quantity: position.quantity, costCents: position.costCents, costSource: position.costSource});
		}
	}
	return costs;
};

export const positionCostKey = positionKey;

/** Plus-value (positive) ou moins-value (négative) de chaque opération de vente rapprochée d'un titre détenu. */
export const saleGainsByOperation = (db: Db, today: DateTime = DateTime.now()): ReadonlyMap<number, number> => {
	const inputs = loadPortfolioInputs(db);
	const gains = new Map<number, number>();
	for (const history of inputs.positions) {
		for (const sale of valueHistory(inputs, history, today.toISODate() ?? '')?.saleGains ?? []) {
			gains.set(sale.id, sale.gainCents);
		}
	}
	return gains;
};

/**
 * Gains mensuels des comptes à positions (plus-values latentes et réalisées, hors dividendes) :
 * - suit la même règle de fraîcheur que `buildPortfolioHistory` : un compte reste valorisé dès qu'au moins une position
 *   détenue dispose d'un relevé ou cours récent (≤ 7 jours) et que les autres ont une valeur connue (repli `document_ancien`),
 *   afin qu'une vieille ligne non cotée n'efface pas les gains et plus-values réalisées des autres titres ;
 * - pour toute position au coût d'achat connu (`costCents` depuis les ordres ou le PRU du relevé), la variation mensuelle
 *   reflète l'écart exact de `(plus-value latente + plus-value réalisée)`, de sorte que la somme depuis l'origine égale le gain réel ;
 * - à défaut de coût connu (titres transférés avant tout ordre et sans PRU), repli sur `periodGainCents` depuis la dernière fin de mois valide.
 */
const accountPositionGainsByMonth = (inputs: PortfolioInputs, today: DateTime): Map<number, Map<string, number>> => {
	const result = new Map<number, Map<string, number>>();
	const limitMonth = currentMonth(today);
	const todayIso = today.toISODate() ?? '';
	const byAccount = new Map<number, Array<PositionHistory>>();
	for (const history of inputs.positions) {
		byAccount.set(history.accountId, [...(byAccount.get(history.accountId) ?? []), history]);
	}

	for (const [accountId, accountPositions] of byAccount) {
		const startDates = accountPositions.flatMap((h) => [
			...h.snapshots.map((s) => s.date),
			...h.trades.map((t) => t.date),
		]);
		const earliest = startDates.reduce<string | null>((min, date) => (min === null || date < min ? date : min), null);
		if (!earliest || earliest.slice(0, 7) > limitMonth) {
			continue;
		}
		const monthsMap = new Map<string, number>();
		const prevCumulative = new Map<number, number | null>();
		let prevValidEnd: string | null = null;

		for (const month of monthRange(earliest.slice(0, 7), limitMonth)) {
			const end = month === limitMonth ? todayIso : lastDayOfMonth(month);
			let count = 0;
			let heldCount = 0;
			let freshCount = 0;
			let valid = true;
			const states: Array<{history: PositionHistory; atEnd: PositionAt}> = [];

			for (const history of accountPositions) {
				const atEnd = valueHistory(inputs, history, end);
				if (!atEnd) {
					continue;
				}
				count++;
				if (atEnd.quantity > 0) {
					heldCount++;
					if (atEnd.valueCents === null) {
						valid = false;
						break;
					}
					const fresh =
						atEnd.valueSource === 'document' || (atEnd.valueSource === 'cours' && isFreshValue(atEnd, end, 7));
					if (fresh) {
						freshCount++;
					}
				}
				states.push({history, atEnd});
			}

			if (!valid || count === 0 || (heldCount > 0 && freshCount === 0)) {
				continue;
			}

			let monthGain = 0;
			for (const {history, atEnd} of states) {
				if (atEnd.costCents !== null && atEnd.valueCents !== null) {
					const cumulative = (atEnd.gainCents ?? 0) + atEnd.realizedGainCents;
					const previous = prevCumulative.get(history.instrumentId);
					if (previous === undefined || previous === null) {
						// Position entrante au coût connu : sa plus-value latente + réalisée depuis l'achat entre intégralement dans la série
						monthGain += cumulative;
					} else {
						monthGain += cumulative - previous;
					}
					prevCumulative.set(history.instrumentId, cumulative);
				} else if (atEnd.valueCents !== null) {
					if (prevValidEnd !== null) {
						const atPrev = valueHistory(inputs, history, prevValidEnd);
						if (atPrev && atPrev.valueCents !== null) {
							monthGain += periodGainCents({
								startValueCents: atPrev.valueCents,
								endValueCents: atEnd.valueCents,
								trades: history.trades,
								start: prevValidEnd,
								end,
							});
						}
					}
					prevCumulative.set(history.instrumentId, null);
				}
			}

			monthsMap.set(month, monthGain);
			prevValidEnd = end;
		}
		if (monthsMap.size > 0) {
			result.set(accountId, monthsMap);
		}
	}
	return result;
};

/**
 * Gains calculés des comptes à positions pour chaque mois écoulé depuis le premier relevé ou ordre (mois en cours
 * compris) : ils complètent automatiquement les intérêts non saisis dans les rendements par compte et par classe.
 */
export const computedPositionGains = (db: Db, today: DateTime): Array<{accountId: number; month: string; gainCents: number}> => {
	const inputs = loadPortfolioInputs(db);
	if (inputs.firstActivityDate === null) {
		return [];
	}
	const gains: Array<{accountId: number; month: string; gainCents: number}> = [];
	for (const [accountId, monthsMap] of accountPositionGainsByMonth(inputs, today)) {
		for (const [month, gainCents] of monthsMap) {
			gains.push({accountId, month, gainCents});
		}
	}
	return gains;
};

/** Frais et pertes sur placements (hors comptes courants) qui diminuent le rendement mesuré. */
const CAPITAL_YIELD_AND_LOSS_TYPES: ReadonlyArray<TransactionType> = ['interet', 'dividende', 'frais'];

/**
 * Gains mensuels calculés depuis les opérations de rendement du capital (intérêts et dividendes, moins pertes/frais
 * sur placements hors comptes courants) : un dividende versé sur un compte espèces est rattaché au compte du titre.
 * Les mois sans versement sont renseignés à 0 afin qu'un versement annuel au 31 décembre ne soit pas multiplié par 12.
 */
export const computedOperationGains = (db: Db, today: DateTime): Array<{accountId: number; month: string; gainCents: number}> => {
	const limit = currentMonth(today);
	const previousMonth = addMonths(limit, -1);
	const rows = db
		.select({id: transactions.id, accountId: transactions.accountId, date: transactions.date, amountCents: transactions.amountCents, type: transactions.type})
		.from(transactions)
		.where(and(inArray(transactions.type, [...CAPITAL_YIELD_AND_LOSS_TYPES]), eq(transactions.quarantined, false)))
		.all();
	if (rows.length === 0) {
		return [];
	}

	const owners = dividendOwners(db);
	const classByAccount = new Map(
		db
			.select({id: accounts.id, code: assetClasses.code})
			.from(accounts)
			.innerJoin(assetClasses, eq(assetClasses.id, accounts.assetClassId))
			.all()
			.map((row) => [row.id, row.code])
	);
	const investmentRows = rows.filter(
		(row) => row.type !== 'frais' || classByAccount.get(row.accountId) !== 'comptes_courants'
	);
	if (investmentRows.length === 0) {
		return [];
	}
	const firstBalanceMonth = new Map<number, string>();
	for (const row of db.select({accountId: balanceSnapshots.accountId, date: balanceSnapshots.date}).from(balanceSnapshots).all()) {
		const month = monthOf(row.date);
		const current = firstBalanceMonth.get(row.accountId);
		if (!current || month < current) {
			firstBalanceMonth.set(row.accountId, month);
		}
	}

	const byAccountMonth = new Map<string, {accountId: number; month: string; gainCents: number}>();
	const yearsByAccount = new Map<number, Set<number>>();
	const firstYieldMonth = new Map<number, string>();
	for (const row of investmentRows) {
		const month = monthOf(row.date);
		if (month > limit) {
			continue;
		}
		const accountId =
			row.type === 'dividende' || row.type === 'interet' ? (owners.get(row.id) ?? row.accountId) : row.accountId;
		const key = `${accountId}:${month}`;
		const current = byAccountMonth.get(key) ?? {accountId, month, gainCents: 0};
		byAccountMonth.set(key, {...current, gainCents: current.gainCents + row.amountCents});
		const years = yearsByAccount.get(accountId) ?? new Set<number>();
		years.add(Number(month.slice(0, 4)));
		yearsByAccount.set(accountId, years);
		const earliest = firstYieldMonth.get(accountId);
		if (!earliest || month < earliest) {
			firstYieldMonth.set(accountId, month);
		}
	}

	// Complète à 0 les mois sans versement pour obtenir une vraie moyenne mensuelle
	for (const [accountId, earliestYield] of firstYieldMonth) {
		const firstBal = firstBalanceMonth.get(accountId);
		const start = firstBal && firstBal < earliestYield ? firstBal : earliestYield;
		const isLivret = classByAccount.get(accountId) === 'livrets';
		if (isLivret) {
			// Livrets : intérêts crédités au 31 décembre → compléter les mois de chaque année civile complète
			const startYear = Number(start.slice(0, 4));
			const years = new Set(yearsByAccount.get(accountId) ?? []);
			for (let year = startYear; year < today.year; year++) {
				years.add(year);
			}
			for (const year of years) {
				const from = `${year}-01` < start ? start : `${year}-01`;
				const to = year < today.year ? `${year}-12` : limit;
				if (from <= to) {
					for (const month of monthRange(from, to)) {
						const key = `${accountId}:${month}`;
						if (!byAccountMonth.has(key)) {
							byAccountMonth.set(key, {accountId, month, gainCents: 0});
						}
					}
				}
			}
		} else if (start <= previousMonth) {
			for (const month of monthRange(start, previousMonth)) {
				const key = `${accountId}:${month}`;
				if (!byAccountMonth.has(key)) {
					byAccountMonth.set(key, {accountId, month, gainCents: 0});
				}
			}
		}
	}

	return [...byAccountMonth.values()];
};

/**
 * Gain calculé de chaque compte sur un mois (du dernier jour du mois précédent au dernier jour du mois, ou à
 * aujourd'hui pour le mois en cours) :
 * - compte avec positions : somme des gains de période de ses positions, si toutes sont valorisées à moins de 5 jours
 *   des deux bornes (sinon `null`) ;
 * - autre compte : intérêts, dividendes et bonus reçus sur le compte pendant le mois, s'il en a déjà reçu.
 */
export const computedMonthGains = (db: Db, month: string, today: DateTime): Map<number, {gainCents: number | null; from: 'positions' | 'operations'}> => {
	const result = new Map<number, {gainCents: number | null; from: 'positions' | 'operations'}>();
	if (month > currentMonth(today)) {
		return result;
	}
	for (const [accountId, monthsMap] of accountPositionGainsByMonth(loadPortfolioInputs(db), today)) {
		result.set(accountId, {gainCents: monthsMap.get(month) ?? null, from: 'positions'});
	}

	const yieldTypes = [...YIELD_TRANSACTION_TYPES];
	const everEarned = new Set(
		db
			.selectDistinct({accountId: transactions.accountId})
			.from(transactions)
			.where(and(inArray(transactions.type, yieldTypes), eq(transactions.quarantined, false)))
			.all()
			.map((row) => row.accountId)
	);
	const monthStart = `${month}-01`;
	const monthEnd = lastDayOfMonth(month);
	const monthly = db
		.select({accountId: transactions.accountId, amountCents: transactions.amountCents})
		.from(transactions)
		.where(and(inArray(transactions.type, yieldTypes), gte(transactions.date, monthStart), lte(transactions.date, monthEnd), eq(transactions.quarantined, false)))
		.all();
	for (const accountId of everEarned) {
		if (!result.has(accountId)) {
			result.set(accountId, {gainCents: monthly.filter((row) => row.accountId === accountId).reduce((sum, row) => sum + row.amountCents, 0), from: 'operations'});
		}
	}
	return result;
};

interface CachedHistory {
	readonly fingerprint: string;
	readonly firstDate: string | null;
	readonly marketDataEnabled: boolean;
	readonly weekly: ReadonlyArray<PortfolioHistoryPoint>;
	readonly accountBalances: ReadonlyArray<PortfolioAccountBalance>;
}

/** Profondeur de la valorisation quotidienne des positions (jours). */
const DAILY_HISTORY_DAYS = 366;

/** Cache en mémoire par instance SQLite (isolé par compte en multi-comptes), invalidé automatiquement dès que la base change. */
const historyCache = new WeakMap<Db, CachedHistory>();

/** Empreinte rapide des tables alimentant l'historique de portefeuille, pour invalider le cache à la moindre écriture. */
const portfolioFingerprint = (db: Db, todayIso: string): string => {
	const h = db.select({c: sql<number>`count(*)`, m: sql<number>`coalesce(max(${holdings.id}), 0)`}).from(holdings).get();
	const t = db.select({c: sql<number>`count(*)`, m: sql<number>`coalesce(max(${transactions.id}), 0)`}).from(transactions).get();
	const p = db
		.select({c: sql<number>`count(*)`, m: sql<string>`coalesce(max(${instrumentPrices.date}), '')`})
		.from(instrumentPrices)
		.get();
	const f = db
		.select({c: sql<number>`count(*)`, m: sql<string>`coalesce(max(${fxRates.date}), '')`})
		.from(fxRates)
		.get();
	const enabled = db.select({enabled: profile.marketDataEnabled}).from(profile).where(eq(profile.id, 1)).get()?.enabled ? 1 : 0;
	return `${todayIso}|${enabled}|h:${h?.c ?? 0}:${h?.m ?? 0}|t:${t?.c ?? 0}:${t?.m ?? 0}|p:${p?.c ?? 0}:${p?.m ?? ''}|f:${f?.c ?? 0}:${f?.m ?? ''}`;
};

/** Calcule (ou reprend du cache) la série hebdomadaire du portefeuille et les fins de mois valorisées par compte. */
const computeCachedPortfolioHistory = (db: Db, today: DateTime): CachedHistory => {
	const todayIso = today.toISODate() ?? '';
	const fingerprint = portfolioFingerprint(db, todayIso);
	const cached = historyCache.get(db);
	if (cached && cached.fingerprint === fingerprint) {
		return cached;
	}
	const inputs = loadPortfolioInputs(db);
	const marketDataEnabled = db.select({enabled: profile.marketDataEnabled}).from(profile).where(eq(profile.id, 1)).get()?.enabled ?? false;
	if (!inputs.firstDate || inputs.positions.length === 0) {
		const empty: CachedHistory = {
			fingerprint,
			firstDate: inputs.firstDate,
			marketDataEnabled,
			weekly: [],
			accountBalances: [],
		};
		historyCache.set(db, empty);
		return empty;
	}
	const weeklyDates = sampleWeeklyDates(inputs.firstDate, todayIso);
	const monthEndDates: Array<string> = [];
	const limitMonth = currentMonth(today);
	for (
		let month = inputs.firstDate.slice(0, 7);
		month <= limitMonth;
		month = DateTime.fromISO(`${month}-01`).plus({months: 1}).toFormat('yyyy-MM')
	) {
		const end = month === limitMonth ? todayIso : lastDayOfMonth(month);
		if (end >= inputs.firstDate && end <= todayIso) {
			monthEndDates.push(end);
		}
	}
	const positionInputs = inputs.positions.map((history) => ({
		accountId: history.accountId,
		snapshots: history.snapshots,
		trades: history.trades,
		prices: inputs.prices.get(history.instrumentId) ?? [],
	}));
	const weeklyResult = buildPortfolioHistory({positions: positionInputs, fx: inputs.fx, dates: weeklyDates});
	const monthEndResult = buildPortfolioHistory({positions: positionInputs, fx: inputs.fx, dates: monthEndDates});
	// Chaque jour des 12 derniers mois : courbe du patrimoine au jour le jour sur le tableau de bord
	const dailyFrom = [inputs.firstDate, today.minus({days: DAILY_HISTORY_DAYS}).toISODate() ?? ''].sort((a, b) => b.localeCompare(a))[0] ?? todayIso;
	const dailyDates: Array<string> = [];
	for (let day = DateTime.fromISO(dailyFrom); day <= today; day = day.plus({days: 1})) {
		dailyDates.push(day.toISODate() ?? '');
	}
	const dailyResult = buildPortfolioHistory({positions: positionInputs, fx: inputs.fx, dates: dailyDates});

	// Fusionne fins de mois, points hebdomadaires et quotidiens sans doublon par (compte, date)
	const balanceByKey = new Map<string, PortfolioAccountBalance>();
	for (const point of [...monthEndResult.accountBalances, ...weeklyResult.accountBalances, ...dailyResult.accountBalances]) {
		balanceByKey.set(`${point.accountId}:${point.date}`, point);
	}
	const entry: CachedHistory = {
		fingerprint,
		firstDate: inputs.firstDate,
		marketDataEnabled,
		weekly: weeklyResult.series,
		accountBalances: [...balanceByKey.values()],
	};
	historyCache.set(db, entry);
	return entry;
};

/** Série hebdomadaire d'évolution du portefeuille (valeur, montant investi, plus-value latente et réalisée). */
export const getPortfolioHistory = (db: Db, today: DateTime = DateTime.now()): PortfolioHistoryDto => {
	const entry = computeCachedPortfolioHistory(db, today);
	return {
		firstDate: entry.firstDate,
		marketDataEnabled: entry.marketDataEnabled,
		points: entry.weekly,
	};
};

/**
 * Soldes intermédiaires valorisés des comptes à positions (source `calcul:portefeuille`, priorité inférieure aux
 * relevés officiels) : assurent la continuité de la courbe de patrimoine du tableau de bord entre deux relevés.
 */
export const computedPortfolioBalances = (db: Db, today: DateTime = DateTime.now()): ReadonlyArray<PortfolioAccountBalance> =>
	computeCachedPortfolioHistory(db, today).accountBalances;

/**
 * Ordres rapprochés d'un titre, rattachés au compte qui le détient : un achat passé depuis le compte espèces est un
 * apport au compte-titres (`cashCents` négatif), une vente un retrait. Pour un titre sans aucun ordre connu, les
 * achats et ventes sont déduits de ses relevés. Sert au TRI des comptes sans opérations propres.
 */
export const tradeAttributions = (db: Db): Array<{accountId: number; date: string; cashCents: number}> => {
	const inputs = loadPortfolioInputs(db);
	return [
		...inputs.positions.flatMap((position) =>
			position.trades.map((trade) => ({accountId: position.accountId, date: trade.date, cashCents: trade.cashCents}))
		),
		...inputs.loanAttributions,
	];
};

/** Dividendes versés sur un compte espèces, rattachés au compte qui détient le titre (identifiant d'opération → compte). */
export const dividendOwners = (db: Db): ReadonlyMap<number, number> => loadPortfolioInputs(db).dividendOwners;
