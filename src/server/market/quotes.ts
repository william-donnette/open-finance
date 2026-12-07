import 'server-only';
import type {InstrumentKind} from '@core/interfaces/finance';

/**
 * Fournisseur de cours en ligne. Seuls des identifiants publics quittent la machine : ISIN, symbole boursier,
 * code de cryptomonnaie ou paire de devises. Jamais un montant, une quantité, un nom de compte ni une identité.
 */
export interface Quote {
	readonly price: number;
	readonly currency: string;
	/** Horodatage ISO du cours */
	readonly at: string;
}

/** Cours de clôture quotidiens d'un symbole, dans sa devise de cotation. */
export interface PriceHistory {
	readonly currency: string;
	readonly points: ReadonlyArray<{readonly date: string; readonly close: number}>;
}

export interface QuoteProvider {
	readonly name: string;
	/** Symbole chez le fournisseur ; `null` si l'instrument est inconnu */
	readonly resolve: (instrument: {isin: string | null; symbol: string | null; kind: InstrumentKind}) => Promise<string | null>;
	readonly quote: (symbol: string) => Promise<Quote | null>;
	/** Unités de la devise pour 1 € */
	readonly fxPerEur: (currency: string) => Promise<number | null>;
	/** Clôtures quotidiennes entre deux dates ISO incluses ; seuls le symbole et les dates sont transmis */
	readonly history?: (symbol: string, from: string, to: string) => Promise<PriceHistory | null>;
}

const BASE = 'https://query1.finance.yahoo.com';
const OPENFIGI_URL = 'https://api.openfigi.com/v3/mapping';
/** Places de cotation en euros, préférées pour éviter une conversion de devise */
const EURO_SUFFIXES = ['.PA', '.DE', '.AS', '.MI', '.BR', '.MC', '.F', '.SG', '.DU', '.MU', '.LS', '.VI', '.HE', '.IR'];
/** Places OpenFIGI préférées selon l'origine de l'ISIN : américaines pour un ISIN US, européennes sinon. */
const EUROPEAN_EXCHANGES = ['FP', 'GY', 'NA', 'IM', 'LN', 'SM', 'BB'];
const US_EXCHANGES = ['US', 'UN', 'UW', 'UQ'];
const LISTED_SECURITY_TYPES = new Set(['Common Stock', 'Depositary Receipt', 'ETF', 'Mutual Fund', 'ETP']);
const TIMEOUT_MS = 10_000;

const getJson = async (url: string): Promise<unknown> => {
	const response = await fetch(url, {
		headers: {'User-Agent': 'Mozilla/5.0', Accept: 'application/json'},
		signal: AbortSignal.timeout(TIMEOUT_MS),
		cache: 'no-store',
	});
	if (!response.ok) {
		throw new Error(`Fournisseur de cours indisponible (${response.status})`);
	}
	return response.json();
};

interface SearchResult {
	quotes?: Array<{symbol?: string; quoteType?: string}>;
}

interface OpenFigiEntry {
	readonly ticker?: string;
	readonly exchCode?: string;
	readonly marketSector?: string;
	readonly securityType2?: string;
}

interface OpenFigiResponseItem {
	readonly data?: ReadonlyArray<OpenFigiEntry>;
}

/** Recherche un symbole coté sur Yahoo Finance à partir d'un ISIN ou d'un ticker public. */
const searchYahooSymbol = async (query: string): Promise<string | null> => {
	const data = (await getJson(
		`${BASE}/v1/finance/search?q=${encodeURIComponent(query)}&quotesCount=10&newsCount=0`
	)) as SearchResult;
	const candidates = (data.quotes ?? []).filter(
		(candidate): candidate is {symbol: string; quoteType?: string} =>
			typeof candidate.symbol === 'string' && ['EQUITY', 'ETF', 'MUTUALFUND'].includes(candidate.quoteType ?? '')
	);
	const euro = candidates.find((candidate) => EURO_SUFFIXES.some((suffix) => candidate.symbol.endsWith(suffix)));
	return (euro ?? candidates[0])?.symbol ?? null;
};

/**
 * Sélectionne le meilleur ticker boursier parmi les entrées OpenFIGI d'un ISIN : privilégie les places américaines
 * pour un ISIN `US…` (tickers sans ambiguïté : `TSM`, `GOOGL`) et européennes sinon.
 */
export const pickOpenFigiTicker = (entries: ReadonlyArray<OpenFigiEntry>, isin?: string): string | null => {
	const valid = entries.filter(
		(entry): entry is OpenFigiEntry & {ticker: string} =>
			typeof entry.ticker === 'string' && /^[A-Z0-9.-]{1,12}$/.test(entry.ticker.trim())
	);
	if (valid.length === 0) {
		return null;
	}
	const typed = valid.filter((entry) => entry.securityType2 && LISTED_SECURITY_TYPES.has(entry.securityType2));
	const pool = typed.length > 0 ? typed : valid;
	const preferred = isin?.startsWith('US') ? [...US_EXCHANGES, ...EUROPEAN_EXCHANGES] : [...EUROPEAN_EXCHANGES, ...US_EXCHANGES];
	for (const exchange of preferred) {
		const match = pool.find((entry) => entry.exchCode === exchange);
		if (match) {
			return match.ticker.trim();
		}
	}
	return pool[0]?.ticker.trim() ?? null;
};

/**
 * Repli public OpenFIGI quand Yahoo Finance ne connaît pas un ISIN (notamment certains ADR ou actions US à classes
 * multiples comme TSMC ou Alphabet) : seul l'ISIN sort, jamais un montant ni une identité.
 */
const resolveTickerViaOpenFigi = async (isin: string): Promise<string | null> => {
	try {
		const response = await fetch(OPENFIGI_URL, {
			method: 'POST',
			headers: {'Content-Type': 'application/json', Accept: 'application/json'},
			body: JSON.stringify([{idType: 'ID_ISIN', idValue: isin}]),
			signal: AbortSignal.timeout(TIMEOUT_MS),
			cache: 'no-store',
		});
		if (!response.ok) {
			return null;
		}
		const payload = (await response.json()) as ReadonlyArray<OpenFigiResponseItem>;
		return pickOpenFigiTicker(payload[0]?.data ?? [], isin);
	} catch {
		return null;
	}
};

interface ChartResult {
	chart?: {
		result?: Array<{
			meta?: {regularMarketPrice?: number; currency?: string; regularMarketTime?: number; gmtoffset?: number};
			timestamp?: Array<number>;
			indicators?: {quote?: Array<{close?: Array<number | null>}>};
		}>;
	};
}

const quote = async (symbol: string): Promise<Quote | null> => {
	const data = (await getJson(`${BASE}/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=1d`)) as ChartResult;
	const meta = data.chart?.result?.[0]?.meta;
	if (!meta?.regularMarketPrice || !meta.currency) {
		return null;
	}
	// Les cotations londoniennes en pence (GBp) sont ramenées en livres
	const pence = meta.currency === 'GBp';
	return {
		price: pence ? meta.regularMarketPrice / 100 : meta.regularMarketPrice,
		currency: pence ? 'GBP' : meta.currency.toUpperCase(),
		at: new Date((meta.regularMarketTime ?? Date.now() / 1000) * 1000).toISOString(),
	};
};

/**
 * Clôtures quotidiennes (ajustées des divisions d'actions, comme les relevés des courtiers). La date d'une séance est
 * celle de la place de cotation (décalage horaire de la place).
 */
const history = async (symbol: string, from: string, to: string): Promise<PriceHistory | null> => {
	const period1 = Math.floor(Date.parse(`${from}T00:00:00Z`) / 1000);
	const period2 = Math.floor(Date.parse(`${to}T23:59:59Z`) / 1000);
	const data = (await getJson(
		`${BASE}/v8/finance/chart/${encodeURIComponent(symbol)}?period1=${period1}&period2=${period2}&interval=1d`
	)) as ChartResult;
	const result = data.chart?.result?.[0];
	const currency = result?.meta?.currency;
	const closes = result?.indicators?.quote?.[0]?.close ?? [];
	if (!result?.timestamp || !currency) {
		return null;
	}
	const pence = currency === 'GBp';
	const offset = result.meta?.gmtoffset ?? 0;
	const points = result.timestamp.flatMap((timestamp, index) => {
		const close = closes[index];
		return typeof close === 'number' && close > 0
			? [{date: new Date((timestamp + offset) * 1000).toISOString().slice(0, 10), close: pence ? close / 100 : close}]
			: [];
	});
	return {currency: pence ? 'GBP' : currency.toUpperCase(), points};
};

/** Fournisseur par défaut : cours publics de Yahoo Finance (avec repli OpenFIGI par ISIN, sans compte ni clé). */
export const yahooProvider: QuoteProvider = {
	name: 'yahoo',
	resolve: async ({isin, symbol, kind}) => {
		if (kind === 'non_cote') {
			return null;
		}
		if (kind === 'crypto' && symbol) {
			return `${symbol}-EUR`;
		}
		const query = isin ?? symbol;
		if (!query) {
			return null;
		}
		const direct = await searchYahooSymbol(query);
		if (direct) {
			return direct;
		}
		if (isin) {
			const ticker = await resolveTickerViaOpenFigi(isin);
			if (ticker) {
				return (await searchYahooSymbol(ticker)) ?? ticker;
			}
		}
		return null;
	},
	quote,
	history,
	fxPerEur: async (currency) => {
		if (currency === 'EUR') {
			return 1;
		}
		const result = await quote(`EUR${currency}=X`);
		return result?.price ?? null;
	},
};
