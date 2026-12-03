import type {TransactionType} from '@core/interfaces/finance';

/**
 * Interface commune des connecteurs (Maybe aujourd'hui ; pytr, woob, Sure plus tard).
 * Un connecteur ne fait que lire sa source : l'écriture passe par `sync.ts`, avec les mêmes règles
 * d'idempotence et de priorité des sources que les imports.
 */
export interface ConnectorAccount {
	readonly externalId: string;
	readonly name: string;
	readonly kind: 'asset' | 'liability';
	/** Type d'origine (depository, investment, crypto, loan, vehicle…) */
	readonly accountType: string;
	readonly currency: string;
	readonly balanceCents: number;
}

export interface ConnectorTransaction {
	readonly externalId: string;
	readonly accountExternalId: string;
	readonly date: string;
	/** Signé : négatif = sortie */
	readonly amountCents: number;
	readonly label: string;
	readonly categoryLabel: string | null;
	readonly type: TransactionType;
}

export interface Connector {
	readonly name: string;
	/** Faux si les secrets manquent : le connecteur est affiché « non configuré » */
	readonly isConfigured: () => boolean;
	readonly fetchAccounts: () => Promise<Array<ConnectorAccount>>;
	readonly fetchTransactions: (since: string | null) => Promise<Array<ConnectorTransaction>>;
}
