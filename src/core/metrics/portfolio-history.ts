import {convertCents, ratesAt, type FxPoint} from './market';

/**
 * Valorisation d'une position à une date quelconque (fonctions pures) : quantité détenue, prix de revient, valeur au
 * cours du jour, plus-value latente et plus-value réalisée. Montants en centimes d'euro, dates ISO `YYYY-MM-DD`.
 *
 * Sources, par ordre de confiance :
 * - relevés de positions (quantité et valeur imprimées, prix de revient unitaire s'il figure) ;
 * - ordres lus sur les relevés d'espèces (montant payé ou reçu, quantité si elle est imprimée) ;
 * - historique des cours de clôture et des taux de change.
 */

/** Ordre exécuté sur un titre. */
export interface TradeEvent {
	/** Opération d'origine (relevé d'espèces), pour lui rattacher la plus-value d'une vente */
	readonly id?: number;
	readonly date: string;
	/** Quantité achetée ou vendue (positive) ; `null` si le relevé ne l'imprime pas */
	readonly quantity: number | null;
	/** Mouvement d'espèces : négatif pour un achat (montant payé, frais compris), positif pour une vente (produit net) */
	readonly cashCents: number;
}

/** Position imprimée sur un relevé (valorisation en fin de journée). */
export interface HoldingSnapshot {
	readonly date: string;
	readonly quantity: number;
	readonly valueCents: number;
	/** Prix de revient unitaire imprimé (euros) */
	readonly unitCost: number | null;
}

/** Cours de clôture d'un jour, dans la devise de cotation. */
export interface PricePoint {
	readonly date: string;
	readonly price: number;
	readonly currency: string;
}

/** `document` : valeur imprimée ce jour-là ; `cours` : quantité × cours de clôture ; `document_ancien` : dernier relevé, faute de cours. */
export type PositionValueSource = 'document' | 'cours' | 'document_ancien';

/** `document` : prix de revient imprimé ; `ordres` : reconstitué depuis les ordres d'achat et de vente. */
export type PositionCostSource = 'document' | 'ordres';

export interface PositionAt {
	readonly quantity: number;
	readonly costCents: number | null;
	readonly costSource: PositionCostSource | null;
	readonly valueCents: number | null;
	readonly valueSource: PositionValueSource | null;
	/** Date à laquelle la valeur se rapporte (jour du cours ou du relevé) */
	readonly valueDate: string | null;
	/** Valeur − prix de revient */
	readonly gainCents: number | null;
	/** Plus-values réalisées par les ventes jusqu'à la date (prix de revient moyen pondéré) */
	readonly realizedGainCents: number;
	/** `true` si une quantité d'ordre a été déduite du cours du jour faute d'être imprimée */
	readonly estimated: boolean;
	/** Plus-value (ou moins-value) dégagée par chaque vente identifiée, jusqu'à la date */
	readonly saleGains: ReadonlyArray<{readonly id: number; readonly gainCents: number}>;
}

/** Nombre maximal de jours entre un ordre et le cours servant à en estimer la quantité. */
const ESTIMATE_PRICE_MAX_DAYS = 7;
/** En deçà, une quantité est considérée nulle (arrondis des fractions d'actions). */
const QUANTITY_EPSILON = 1e-9;

/** Écart en jours entre deux dates ISO (`to − from`). */
export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/** Dernier cours connu à une date (cours du jour même ou antérieur le plus récent) ; `null` s'il n'y en a pas. */
export const priceOn = (points: ReadonlyArray<PricePoint>, date: string): PricePoint | null => {
	// Mémorisé par série et par date (même résultat, calcul unique)
	const byDate = priceCache.get(points) ?? new Map<string, PricePoint | null>();
	priceCache.set(points, byDate);
	if (byDate.has(date)) {
		return byDate.get(date) ?? null;
	}
	const point = computePriceOn(points, date);
	byDate.set(date, point);
	return point;
};

const priceCache = new WeakMap<ReadonlyArray<PricePoint>, Map<string, PricePoint | null>>();

const computePriceOn = (points: ReadonlyArray<PricePoint>, date: string): PricePoint | null => {
	let best: PricePoint | null = null;
	for (const point of points) {
		if (point.date <= date && (!best || point.date > best.date)) {
			best = point;
		}
	}
	return best;
};

/** Valeur en centimes d'euro de `quantity` titres au cours `point`, au taux de change du jour du cours. */
const valueAtPrice = (quantity: number, point: PricePoint, fx: ReadonlyArray<FxPoint>): number | null =>
	convertCents(Math.round(quantity * point.price * 100), point.currency, 'EUR', ratesAt(fx, point.date));

/** Quantité correspondant à un montant d'ordre, d'après le cours de clôture le plus proche (au plus 7 jours avant). */
const estimateQuantity = (trade: TradeEvent, prices: ReadonlyArray<PricePoint>, fx: ReadonlyArray<FxPoint>): number | null => {
	// L'estimation ne dépend pas de la date de valorisation : mémorisée par ordre (même résultat, calcul unique)
	const cached = estimateCache.get(trade);
	if (cached && cached.prices === prices && cached.fx === fx) {
		return cached.value;
	}
	const value = computeEstimate(trade, prices, fx);
	estimateCache.set(trade, {prices, fx, value});
	return value;
};

const estimateCache = new WeakMap<TradeEvent, {prices: ReadonlyArray<PricePoint>; fx: ReadonlyArray<FxPoint>; value: number | null}>();

const computeEstimate = (trade: TradeEvent, prices: ReadonlyArray<PricePoint>, fx: ReadonlyArray<FxPoint>): number | null => {
	const point = priceOn(prices, trade.date);
	if (!point || daysBetween(point.date, trade.date) > ESTIMATE_PRICE_MAX_DAYS) {
		return null;
	}
	// Valeur d'un million de titres : garde la précision malgré l'arrondi au centime
	const millionCents = valueAtPrice(1_000_000, point, fx);
	return millionCents === null || millionCents <= 0 ? null : (Math.abs(trade.cashCents) / millionCents) * 1_000_000;
};

type TimelineEvent = {readonly kind: 'trade'; readonly trade: TradeEvent} | {readonly kind: 'snapshot'; readonly snapshot: HoldingSnapshot};

const eventDate = (event: TimelineEvent): string => (event.kind === 'trade' ? event.trade.date : event.snapshot.date);

/**
 * Position à la date `date` (fin de journée) :
 * - quantité : celle du dernier relevé, complétée des ordres postérieurs (quantité imprimée ou, à défaut, montant ÷ cours) ;
 * - prix de revient : celui imprimé sur le dernier relevé s'il n'y a pas eu d'ordre depuis, sinon la méthode du coût
 *   moyen pondéré sur les ordres : un achat ajoute le montant payé ; une vente retire le coût de la fraction vendue
 *   (quantité vendue ÷ quantité détenue) et dégage une plus-value réalisée = produit − coût retiré ;
 *   inconnu si un relevé montre des titres avant tout ordre connu (titres transférés, historique incomplet) ;
 * - valeur : imprimée si un relevé existe ce jour-là, sinon quantité × dernier cours de clôture converti en euros,
 *   sinon dernier relevé ramené à la quantité détenue (`document_ancien`).
 * Renvoie `null` si rien n'est connu de la position à cette date.
 */
export const positionAt = (
	input: {
		readonly snapshots: ReadonlyArray<HoldingSnapshot>;
		readonly trades: ReadonlyArray<TradeEvent>;
		readonly prices: ReadonlyArray<PricePoint>;
		readonly fx: ReadonlyArray<FxPoint>;
	},
	date: string
): PositionAt | null => {
	const timeline: Array<TimelineEvent> = [
		...input.trades.filter((trade) => trade.date <= date).map((trade) => ({kind: 'trade' as const, trade})),
		...input.snapshots.filter((snapshot) => snapshot.date <= date).map((snapshot) => ({kind: 'snapshot' as const, snapshot})),
	];
	if (timeline.length === 0) {
		return null;
	}
	// Ordre chronologique ; un relevé (fin de journée) passe après les ordres du même jour
	timeline.sort((a, b) => eventDate(a).localeCompare(eventDate(b)) || (a.kind === b.kind ? 0 : a.kind === 'trade' ? -1 : 1));

	let quantity = 0;
	let cost = 0;
	let realized = 0;
	let tradeCount = 0;
	let tradesSinceSnapshot = 0;
	let costKnown = true;
	let estimated = false;
	let lastSnapshot: HoldingSnapshot | null = null;
	const saleGains: Array<{id: number; gainCents: number}> = [];

	for (const event of timeline) {
		if (event.kind === 'snapshot') {
			if (tradeCount === 0 && event.snapshot.quantity > QUANTITY_EPSILON) {
				// Des titres sont détenus avant tout ordre connu : leur coût d'achat est ignoré
				costKnown = false;
			}
			quantity = event.snapshot.quantity;
			lastSnapshot = event.snapshot;
			tradesSinceSnapshot = 0;
			estimated = false;
			continue;
		}
		const {trade} = event;
		tradeCount++;
		tradesSinceSnapshot++;
		let traded = trade.quantity;
		if (traded === null) {
			traded = estimateQuantity(trade, input.prices, input.fx);
			estimated = true;
		}
		if (trade.cashCents <= 0) {
			cost += -trade.cashCents;
			quantity += traded ?? 0;
			continue;
		}
		if (traded === null) {
			// Vente sans quantité ni cours : la fraction vendue est inconnue
			costKnown = false;
			continue;
		}
		const fraction = quantity > QUANTITY_EPSILON ? Math.min(1, traded / quantity) : 1;
		const soldCost = cost * fraction;
		realized += trade.cashCents - soldCost;
		if (trade.id !== undefined) {
			saleGains.push({id: trade.id, gainCents: Math.round(trade.cashCents - soldCost)});
		}
		cost -= soldCost;
		quantity = Math.max(0, quantity - traded);
	}
	if (quantity <= QUANTITY_EPSILON) {
		quantity = 0;
	}

	let costCents: number | null = null;
	let costSource: PositionCostSource | null = null;
	if (lastSnapshot && lastSnapshot.unitCost !== null && tradesSinceSnapshot === 0) {
		costCents = Math.round(quantity * lastSnapshot.unitCost * 100);
		costSource = 'document';
	} else if (tradeCount > 0 && costKnown) {
		costCents = quantity === 0 ? 0 : Math.round(cost);
		costSource = 'ordres';
	}

	let valueCents: number | null = null;
	let valueSource: PositionValueSource | null = null;
	let valueDate: string | null = null;
	const price = priceOn(input.prices, date);
	if (quantity === 0) {
		valueCents = 0;
		valueSource = lastSnapshot?.date === date && tradesSinceSnapshot === 0 ? 'document' : 'cours';
		valueDate = date;
	} else if (lastSnapshot && lastSnapshot.date === date && tradesSinceSnapshot === 0) {
		valueCents = lastSnapshot.valueCents;
		valueSource = 'document';
		valueDate = date;
	} else if (price && (!lastSnapshot || price.date >= lastSnapshot.date)) {
		valueCents = valueAtPrice(quantity, price, input.fx);
		valueSource = valueCents === null ? null : 'cours';
		valueDate = valueCents === null ? null : price.date;
	}
	if (valueCents === null && lastSnapshot && lastSnapshot.quantity > QUANTITY_EPSILON) {
		valueCents = Math.round((lastSnapshot.valueCents * quantity) / lastSnapshot.quantity);
		valueSource = 'document_ancien';
		valueDate = lastSnapshot.date;
	}

	return {
		quantity,
		costCents,
		costSource,
		valueCents,
		valueSource,
		valueDate,
		gainCents: valueCents === null || costCents === null ? null : valueCents - costCents,
		realizedGainCents: Math.round(realized),
		estimated,
		saleGains,
	};
};

/**
 * Gain d'une position sur la période ]start, end] : valeur de fin − valeur de début + flux des ordres de la période
 * (montants payés en négatif, produits de vente en positif). Ce gain comprend plus-values latentes et réalisées ;
 * dividendes et intérêts, versés sur le compte espèces, n'y figurent pas.
 */
export const periodGainCents = (input: {
	readonly startValueCents: number;
	readonly endValueCents: number;
	readonly trades: ReadonlyArray<TradeEvent>;
	readonly start: string;
	readonly end: string;
}): number =>
	input.endValueCents -
	input.startValueCents +
	input.trades.filter((trade) => trade.date > input.start && trade.date <= input.end).reduce((sum, trade) => sum + trade.cashCents, 0);

/** Une valeur sert au calcul d'un gain de période si elle date d'au plus `maxDays` jours avant la date visée. */
export const isFreshValue = (position: Pick<PositionAt, 'valueDate'>, date: string, maxDays = 5): boolean =>
	position.valueDate !== null && daysBetween(position.valueDate, date) <= maxDays;

/** Dernier jour d'un mois `YYYY-MM`. */
export const lastDayOfMonth = (month: string): string => {
	const [year, monthNumber] = month.split('-').map(Number);
	const day = new Date(Date.UTC(year ?? 1970, monthNumber ?? 1, 0)).getUTCDate();
	return `${month}-${String(day).padStart(2, '0')}`;
};

/** Plus-value rapportée au prix de revient ; `null` sans coût strictement positif. */
export const gainRateOf = (gainCents: number | null, costCents: number | null): number | null =>
	gainCents === null || costCents === null || costCents <= 0 ? null : gainCents / costCents;

export interface PortfolioTotals {
	/** Valeur des positions détenues (valeurs inconnues comptées pour zéro) */
	readonly valueCents: number;
	/** Prix de revient des seules positions dont la plus-value est calculable */
	readonly costCents: number;
	readonly gainCents: number;
	readonly gainRate: number | null;
	readonly realizedGainCents: number;
	readonly withGainCount: number;
	readonly heldCount: number;
}

/** Totaux d'un ensemble de positions : plus-value latente et coût portent sur les mêmes positions, au coût connu. */
export const portfolioTotals = (
	positions: ReadonlyArray<Pick<PositionAt, 'quantity' | 'valueCents' | 'costCents' | 'gainCents' | 'realizedGainCents'>>
): PortfolioTotals => {
	const held = positions.filter((position) => position.quantity > 0);
	const withGain = held.filter((position) => position.gainCents !== null && position.costCents !== null);
	const costCents = withGain.reduce((sum, position) => sum + (position.costCents ?? 0), 0);
	const gainCents = withGain.reduce((sum, position) => sum + (position.gainCents ?? 0), 0);
	return {
		valueCents: held.reduce((sum, position) => sum + (position.valueCents ?? 0), 0),
		costCents,
		gainCents,
		gainRate: gainRateOf(gainCents, costCents),
		realizedGainCents: positions.reduce((sum, position) => sum + position.realizedGainCents, 0),
		withGainCount: withGain.length,
		heldCount: held.length,
	};
};

const DAY_MS = 86_400_000;

/** Ajoute `days` jours calendaires à une date ISO `YYYY-MM-DD` (UTC). */
const addIsoDays = (iso: string, days: number): string =>
	new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/**
 * Dates hebdomadaires de `from` à `to` (incluses) : un point tous les 7 jours à partir de `from`,
 * suivi de `to` s'il ne tombe pas sur un multiple de 7 jours. Renvoie un tableau vide si `from > to`.
 */
export const sampleWeeklyDates = (from: string, to: string): Array<string> => {
	if (!from || !to || from > to) {
		return [];
	}
	const dates: Array<string> = [];
	for (let current = from; current < to; current = addIsoDays(current, 7)) {
		dates.push(current);
	}
	dates.push(to);
	return dates;
};

/** Point de la série d'évolution globale du portefeuille (centimes d'euro). */
export interface PortfolioHistoryPoint {
	readonly date: string;
	readonly valueCents: number;
	readonly costCents: number;
	readonly gainCents: number;
	readonly realizedGainCents: number;
}

/** Valorisation calculée d'un compte à positions à une date donnée (continuité entre relevés). */
export interface PortfolioAccountBalance {
	readonly accountId: number;
	readonly date: string;
	readonly valueCents: number;
}

/** Position d'entrée nécessaire au calcul d'une série historique de portefeuille. */
export interface PortfolioHistoryInputPosition {
	readonly accountId: number;
	readonly snapshots: ReadonlyArray<HoldingSnapshot>;
	readonly trades: ReadonlyArray<TradeEvent>;
	readonly prices: ReadonlyArray<PricePoint>;
}

/**
 * Construit la série chronologique du portefeuille (valeur, montant investi, plus-value latente et réalisée)
 * ainsi que les soldes valorisés par compte pour chaque date demandée. Un solde de compte est émis dès qu'au moins
 * une position détenue ce jour-là a une valorisation fraîche (relevé du jour ou cours récent ≤ 7 jours) et que les
 * autres positions éventuelles ont une valeur connue (relevé antérieur repris en repli pour un titre non coté).
 */
export const buildPortfolioHistory = (input: {
	readonly positions: ReadonlyArray<PortfolioHistoryInputPosition>;
	readonly fx: ReadonlyArray<FxPoint>;
	readonly dates: ReadonlyArray<string>;
}): {readonly series: Array<PortfolioHistoryPoint>; readonly accountBalances: Array<PortfolioAccountBalance>} => {
	const series: Array<PortfolioHistoryPoint> = [];
	const accountBalances: Array<PortfolioAccountBalance> = [];

	for (const date of input.dates) {
		const valuedAll: Array<PositionAt> = [];
		const byAccount = new Map<number, {totalCents: number; valid: boolean; count: number; heldCount: number; freshCount: number}>();

		for (const position of input.positions) {
			const valued = positionAt(
				{snapshots: position.snapshots, trades: position.trades, prices: position.prices, fx: input.fx},
				date
			);
			if (!valued) {
				continue;
			}
			valuedAll.push(valued);
			const bucket = byAccount.get(position.accountId) ?? {totalCents: 0, valid: true, count: 0, heldCount: 0, freshCount: 0};
			bucket.count++;
			if (valued.quantity > 0) {
				bucket.heldCount++;
				const fresh =
					valued.valueCents !== null &&
					(valued.valueSource === 'document' ||
						(valued.valueSource === 'cours' && isFreshValue(valued, date, 7)));
				if (valued.valueCents === null) {
					bucket.valid = false;
				} else {
					bucket.totalCents += valued.valueCents;
					if (fresh) {
						bucket.freshCount++;
					}
				}
			}
			byAccount.set(position.accountId, bucket);
		}

		if (valuedAll.length > 0) {
			const totals = portfolioTotals(valuedAll);
			series.push({
				date,
				valueCents: totals.valueCents,
				costCents: totals.costCents,
				gainCents: totals.gainCents,
				realizedGainCents: totals.realizedGainCents,
			});
		}

		for (const [accountId, bucket] of byAccount) {
			if (bucket.valid && bucket.count > 0 && (bucket.heldCount === 0 || bucket.freshCount > 0)) {
				accountBalances.push({accountId, date, valueCents: bucket.totalCents});
			}
		}
	}

	return {series, accountBalances};
};

/**
 * Achats et ventes déduits des relevés de positions d'un titre sans aucun ordre connu (relevés d'espèces non fournis) :
 * entre deux relevés successifs du compte (`statementDates`, triées), un écart de quantité est un achat (hausse) ou
 * une vente (baisse) valorisé au prix unitaire du relevé (valeur ÷ quantité ; pour une position soldée, celui du
 * relevé précédent). Un titre absent d'un relevé du compte y est compté à zéro. Les titres du premier relevé sont la
 * situation de départ, pas un apport. Montant au sens du compte payeur : achat négatif, vente positive ; quantité positive.
 */
export const inferredSnapshotTrades = (
	statementDates: ReadonlyArray<string>,
	snapshots: ReadonlyArray<HoldingSnapshot>
): Array<TradeEvent> => {
	const byDate = new Map(snapshots.map((snapshot) => [snapshot.date, snapshot]));
	const flows: Array<TradeEvent> = [];
	let previous: HoldingSnapshot | null = null;
	statementDates.forEach((date, index) => {
		const current = byDate.get(date) ?? null;
		const quantity = current?.quantity ?? 0;
		const before = previous?.quantity ?? 0;
		const reference = current && current.quantity > QUANTITY_EPSILON ? current : previous;
		if (index > 0 && Math.abs(quantity - before) > QUANTITY_EPSILON && reference && reference.quantity > QUANTITY_EPSILON) {
			flows.push({date, quantity: Math.abs(quantity - before), cashCents: -Math.round((quantity - before) * (reference.valueCents / reference.quantity))});
		}
		previous = current;
	});
	return flows;
};
