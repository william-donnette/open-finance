import 'server-only';
import type {TransactionType} from '@core/interfaces/finance';
import {readSecret} from '@server/env';
import {z} from 'zod';
import type {Connector, ConnectorAccount, ConnectorTransaction} from './types';

/**
 * Connecteur Maybe Finance (API v1, en-tête `X-Api-Key`). Secrets dans `data/.env` :
 * `MAYBE_API_URL` et `MAYBE_API_KEY` (clé en lecture seule créée dans Maybe ▸ Paramètres ▸ Clé d'API).
 *
 * Particularités de l'API constatées :
 * - montants en chaînes formatées (`"€1,583.73"`, `"-€40.00"`, `"$639.26"`) ;
 * - convention Maybe : une dépense est positive, un revenu négatif (inverse de l'application) ;
 * - un virement entre deux comptes porte un objet `transfer` ;
 * - seul le solde courant est exposé : l'historique des soldes se construit par la synchro quotidienne.
 */

const accountSchema = z.object({
	id: z.string(),
	name: z.string(),
	balance: z.union([z.string(), z.number()]),
	currency: z.string(),
	classification: z.string(),
	account_type: z.string(),
});

const transactionSchema = z.object({
	id: z.string(),
	date: z.string(),
	amount: z.union([z.string(), z.number()]),
	name: z.string().nullable(),
	classification: z.string(),
	account: z.object({id: z.string(), account_type: z.string().optional()}),
	category: z.object({name: z.string()}).nullable(),
	transfer: z.unknown().nullable().optional(),
});

const paginationSchema = z.object({page: z.number(), total_pages: z.number()});
const accountsPageSchema = z.object({accounts: z.array(accountSchema), pagination: paginationSchema.optional()});
const transactionsPageSchema = z.object({transactions: z.array(transactionSchema), pagination: paginationSchema});

/**
 * Convertit un montant formaté en centimes : `"€1,583.73"` → 158373, `"-€40.00"` → −4000, `"1.583,73 €"` → 158373.
 * Le dernier séparateur (point ou virgule) suivi de 1 ou 2 chiffres est le séparateur décimal.
 */
export const parseMoney = (raw: string | number): number => {
	if (typeof raw === 'number') {
		return Math.round(raw * 100);
	}
	const negative = raw.includes('-');
	const digits = raw.replace(/[^\d.,]/g, '');
	const decimal = /[.,](\d{1,2})$/.exec(digits);
	const integerPart = (decimal ? digits.slice(0, decimal.index) : digits).replace(/[.,]/g, '');
	const cents = Number(integerPart || '0') * 100 + (decimal?.[1] ? Number(decimal[1].padEnd(2, '0')) : 0);
	return negative ? -cents : cents;
};

const INVESTMENT_TYPES = ['investment', 'crypto'];

/** Type de transaction de l'application déduit des champs Maybe. */
export const transactionTypeOf = (tx: z.infer<typeof transactionSchema>): TransactionType => {
	if (tx.transfer) {
		return 'virement_interne';
	}
	const label = (tx.name ?? '').toLowerCase();
	const category = tx.category?.name ?? '';
	if (tx.classification === 'income') {
		if (/saveback/.test(label)) {
			return 'saveback';
		}
		if (/dividend/.test(label)) {
			return 'dividende';
		}
		return /int[ée]r[êe]t|interest/.test(label) ? 'interet' : 'revenu';
	}
	if (category === 'Savings') {
		return 'versement';
	}
	if (category === 'Investments' && INVESTMENT_TYPES.includes(tx.account.account_type ?? '')) {
		return 'achat_titre';
	}
	return /frais|fee|commission/.test(label) ? 'frais' : 'depense';
};

const PER_PAGE = 100;
const MAX_PAGES = 200;

export const createMaybeConnector = (fetchImpl: typeof fetch = fetch): Connector => {
	const baseUrl = (): string => (readSecret('MAYBE_API_URL') ?? '').replace(/\/$/, '');
	const apiKey = (): string => readSecret('MAYBE_API_KEY') ?? '';

	const get = async (path: string): Promise<unknown> => {
		const response = await fetchImpl(`${baseUrl()}${path}`, {headers: {'X-Api-Key': apiKey(), Accept: 'application/json'}});
		if (!response.ok) {
			throw new Error(`Maybe ${path.split('?')[0]} : HTTP ${response.status}`);
		}
		return response.json();
	};

	return {
		name: 'maybe',
		isConfigured: () => Boolean(baseUrl() && apiKey()),

		fetchAccounts: async (): Promise<Array<ConnectorAccount>> => {
			const page = accountsPageSchema.parse(await get(`/api/v1/accounts?per_page=${PER_PAGE}`));
			return page.accounts.map((account) => ({
				externalId: account.id,
				name: account.name,
				kind: account.classification === 'liability' ? 'liability' : 'asset',
				accountType: account.account_type,
				currency: account.currency,
				balanceCents: Math.abs(parseMoney(account.balance)),
			}));
		},

		fetchTransactions: async (since: string | null): Promise<Array<ConnectorTransaction>> => {
			const all: Array<ConnectorTransaction> = [];
			const filter = since ? `&start_date=${since}` : '';
			for (let page = 1; page <= MAX_PAGES; page++) {
				const result = transactionsPageSchema.parse(await get(`/api/v1/transactions?per_page=${PER_PAGE}&page=${page}${filter}`));
				for (const tx of result.transactions) {
					all.push({
						externalId: tx.id,
						accountExternalId: tx.account.id,
						date: tx.date,
						// Convention Maybe inversée : dépense positive
						amountCents: -parseMoney(tx.amount),
						label: tx.name ?? '',
						categoryLabel: tx.category?.name ?? null,
						type: transactionTypeOf(tx),
					});
				}
				if (result.pagination.page >= result.pagination.total_pages) {
					break;
				}
			}
			return all;
		},
	};
};
