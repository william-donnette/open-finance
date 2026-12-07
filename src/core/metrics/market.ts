/**
 * Valorisation de marché et conversion de devises (fonctions pures).
 * Un taux de change s'exprime en unités de la devise pour 1 € (ex. USD 1,08) ; l'euro vaut toujours 1.
 */

export type FxRates = Readonly<Record<string, number>>;

/** Taux d'une devise pour 1 € ; `null` s'il est inconnu. */
const perEur = (currency: string, rates: FxRates): number | null => {
	if (currency === 'EUR') {
		return 1;
	}
	const rate = rates[currency];
	return rate !== undefined && rate > 0 ? rate : null;
};

/**
 * Conversion d'un montant en centimes d'une devise vers une autre via l'euro :
 * montant × (taux de destination / taux d'origine), arrondi au centime. `null` si un taux manque.
 */
export const convertCents = (
	cents: number,
	from: string,
	to: string,
	rates: FxRates
): number | null => {
	if (from === to) {
		return cents;
	}
	const fromRate = perEur(from, rates);
	const toRate = perEur(to, rates);
	return fromRate === null || toRate === null ? null : Math.round((cents / fromRate) * toRate);
};

/** Taux de change daté (historique) d'une devise pour 1 €. */
export interface FxPoint {
	readonly currency: string;
	readonly date: string;
	readonly perEur: number;
}

/**
 * Taux applicables à une date : pour chaque devise, le dernier taux connu à cette date,
 * ou à défaut le plus ancien connu (une valeur ancienne vaut mieux qu'aucune conversion).
 */
export const ratesAt = (history: ReadonlyArray<FxPoint>, date: string): FxRates => {
	// Mémorisé par historique et par date : une valorisation au jour le jour interroge les mêmes dates des milliers de fois
	const byDate = ratesCache.get(history) ?? new Map<string, FxRates>();
	ratesCache.set(history, byDate);
	const cached = byDate.get(date);
	if (cached) {
		return cached;
	}
	const rates = computeRatesAt(history, date);
	byDate.set(date, rates);
	return rates;
};

const ratesCache = new WeakMap<ReadonlyArray<FxPoint>, Map<string, FxRates>>();

const computeRatesAt = (history: ReadonlyArray<FxPoint>, date: string): FxRates => {
	const best = new Map<string, FxPoint>();
	for (const point of history) {
		const current = best.get(point.currency);
		const before = point.date <= date;
		const currentBefore = current ? current.date <= date : false;
		if (
			!current ||
			(before && (!currentBefore || point.date > current.date)) ||
			(!before && !currentBefore && point.date < current.date)
		) {
			best.set(point.currency, point);
		}
	}
	return Object.fromEntries([...best.values()].map((point) => [point.currency, point.perEur]));
};

/** Position détenue et son cours de marché éventuel. */
export interface HoldingQuote {
	readonly quantity: number;
	/** Valeur imprimée sur le document de référence, en centimes d'euro */
	readonly documentValueCents: number;
	/** Prix de revient unitaire imprimé (euros), s'il existe */
	readonly unitCost: number | null;
	/** Dernier cours connu, dans la devise de cotation */
	readonly price: number | null;
	readonly priceCurrency: string | null;
}

export interface HoldingValuation {
	/** Quantité × cours converti en euros, au centime ; `null` sans cours ou sans taux de change */
	readonly marketValueCents: number | null;
	/** Quantité × prix de revient unitaire, au centime ; `null` sans prix de revient */
	readonly costCents: number | null;
	/** Valeur de marché (ou, à défaut, valeur du document) − prix de revient */
	readonly gainCents: number | null;
}

/** Valorisation d'une position : quantité × cours (converti en euros) et plus-value latente face au prix de revient. */
export const valueHolding = (holding: HoldingQuote, rates: FxRates): HoldingValuation => {
	const marketValueCents =
		holding.price === null || holding.priceCurrency === null
			? null
			: convertCents(
					Math.round(holding.quantity * holding.price * 100),
					holding.priceCurrency,
					'EUR',
					rates
				);
	const costCents =
		holding.unitCost === null ? null : Math.round(holding.quantity * holding.unitCost * 100);
	const reference = marketValueCents ?? holding.documentValueCents;
	return {
		marketValueCents,
		costCents,
		gainCents: costCents === null ? null : reference - costCents,
	};
};

export interface PortfolioValuation {
	/** Somme des valeurs de marché ; `null` si une position n'a pas de cours (valeur incomplète) */
	readonly marketValueCents: number | null;
	/**
	 * Somme valorisée au cours du jour pour les positions cotées et au dernier relevé pour les autres ;
	 * `null` si aucune position n'a de cours (ex. compte 100 % non coté).
	 */
	readonly estimatedMarketValueCents: number | null;
	/** Somme des valeurs imprimées sur le document de référence */
	readonly documentValueCents: number;
	readonly pricedCount: number;
	readonly count: number;
}

/**
 * Valeur de marché d'un portefeuille : `marketValueCents` exige un cours pour chaque position ;
 * `estimatedMarketValueCents` valorise les positions cotées au cours du jour et garde la valeur du dernier relevé
 * pour celles sans cours, dès qu'au moins une position est cotée.
 */
export const valuePortfolio = (
	holdings: ReadonlyArray<HoldingQuote>,
	rates: FxRates
): PortfolioValuation => {
	let market = 0;
	let estimated = 0;
	let priced = 0;
	let documentValueCents = 0;
	for (const holding of holdings) {
		documentValueCents += holding.documentValueCents;
		const {marketValueCents} = valueHolding(holding, rates);
		if (marketValueCents !== null) {
			market += marketValueCents;
			estimated += marketValueCents;
			priced++;
		} else {
			estimated += holding.documentValueCents;
		}
	}
	return {
		marketValueCents: holdings.length > 0 && priced === holdings.length ? market : null,
		estimatedMarketValueCents: priced > 0 ? estimated : null,
		documentValueCents,
		pricedCount: priced,
		count: holdings.length,
	};
};

/** Rapport maximal (ou son inverse) toléré entre le cours de marché et le prix implicite du dernier relevé. */
export const SUSPECT_QUOTE_RATIO = 3;

export interface QuoteCoherence {
	readonly documentUnitPriceCents: number;
	readonly marketUnitPriceCents: number;
	/** Rapport valeur de marché ÷ valeur au relevé */
	readonly ratio: number;
	readonly suspect: boolean;
}

/**
 * Contrôle la cohérence entre la valorisation au cours de marché et la valeur imprimée sur le dernier relevé :
 * un écart supérieur à un facteur 3 (ou inférieur à 1/3) signale probablement un mauvais symbole boursier résolu.
 */
export const evaluateQuoteCoherence = (input: {
	readonly quantity: number;
	readonly documentValueCents: number;
	readonly marketValueCents: number | null;
}): QuoteCoherence | null => {
	if (input.quantity <= 0 || input.documentValueCents <= 0 || input.marketValueCents === null || input.marketValueCents <= 0) {
		return null;
	}
	const ratio = input.marketValueCents / input.documentValueCents;
	return {
		documentUnitPriceCents: Math.round(input.documentValueCents / input.quantity),
		marketUnitPriceCents: Math.round(input.marketValueCents / input.quantity),
		ratio,
		suspect: ratio < 1 / SUSPECT_QUOTE_RATIO || ratio > SUSPECT_QUOTE_RATIO,
	};
};

/**
 * Variation journalière d'un instrument entre ses deux dernières clôtures connues : `(dernier − précédent) ÷ précédent`.
 * Renvoie `null` s'il y a moins de deux dates distinctes à cours strictement positif.
 */
export const dailyChangeRate = (
	prices: ReadonlyArray<{readonly date: string; readonly price: number}>
): number | null => {
	const byDate = new Map<string, number>();
	for (const point of prices) {
		if (point.price > 0) {
			byDate.set(point.date, point.price);
		}
	}
	const sorted = [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b));
	if (sorted.length < 2) {
		return null;
	}
	const previous = sorted[sorted.length - 2]?.[1];
	const latest = sorted[sorted.length - 1]?.[1];
	return previous === undefined || latest === undefined || previous <= 0
		? null
		: (latest - previous) / previous;
};
