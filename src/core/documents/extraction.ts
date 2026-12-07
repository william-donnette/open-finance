import type {AssetClassCode, DocumentType, Envelope, InstrumentKind} from '@core/interfaces/finance';

/**
 * Résultat de la lecture d'un document, commun aux parseurs déterministes et à l'assistant local.
 * Montants en centimes signés (négatif = sortie), dates ISO. Chaque ligne garde sa position dans le document.
 */
export interface ExtractedTransaction {
	/** Date d'opération */
	readonly date: string;
	readonly valueDate: string | null;
	readonly label: string;
	/** Lignes de détail du relevé (libellé du virement, référence, créancier…) */
	readonly details: string | null;
	readonly amountCents: number;
	readonly page: number;
	/** Rang de la ligne dans le document (1 = première opération) */
	readonly line: number;
	/** Solde imprimé après l'opération, si le relevé en a une colonne (contrôle ligne à ligne) */
	readonly balanceAfterCents?: number | null;
}

/** Références du compte lues sur le document (au moins une permet de le reconnaître). */
export interface ExtractedAccountRef {
	readonly iban: string | null;
	readonly number: string | null;
	readonly label: string | null;
	readonly holder: string | null;
}

export interface StatementExtraction {
	readonly kind: 'releve';
	readonly documentType: DocumentType;
	readonly institution: string;
	readonly account: ExtractedAccountRef;
	readonly currency: string;
	readonly periodStart: string;
	readonly periodEnd: string;
	/** Solde au début de la période (fin de la veille de `periodStart`) */
	readonly openingBalanceCents: number | null;
	/** Solde à la fin de `periodEnd` */
	readonly closingBalanceCents: number | null;
	/** Totaux imprimés sur le document, pour le contrôle */
	readonly printedDebitCents: number | null;
	readonly printedCreditCents: number | null;
	readonly transactions: ReadonlyArray<ExtractedTransaction>;
	/** Poche investie connexe lue sur le tableau de bord d'un relevé d'espèces (ex. « Investi » d'une plateforme de prêts). */
	readonly companionBalance?: {
		readonly label: string;
		readonly assetClass: AssetClassCode;
		readonly envelope: Envelope;
		readonly valueCents: number;
	} | null;
}

/**
 * Ligne de portefeuille lue sur un document : quantité, cours et valeur imprimés (jamais recalculés pour l'intégration).
 * `unitPrice` et `unitCost` sont en unités monétaires du document (ex. 64,57), non en centimes, car ils ont plus de deux décimales.
 */
export interface ExtractedPosition {
	readonly name: string;
	readonly isin: string | null;
	/** Code court (BTC, ETH) d'une cryptomonnaie ou symbole boursier imprimé */
	readonly symbol: string | null;
	readonly kind: InstrumentKind;
	readonly quantity: number;
	readonly unitPrice: number | null;
	readonly valueCents: number;
	/** Prix de revient unitaire imprimé, s'il existe */
	readonly unitCost: number | null;
}

/** Poche d'un état de patrimoine (compte-titres, wallet crypto, espèces…) : intégrée comme un compte distinct. */
export interface ExtractedPocket {
	readonly label: string;
	readonly assetClass: AssetClassCode;
	readonly envelope: Envelope;
	readonly valueCents: number;
	readonly positions: ReadonlyArray<ExtractedPosition>;
}

/** Valeur ponctuelle (capture d'écran de solde, bilan annuel, relevé de portefeuille) sans détail des opérations. */
export interface BalanceExtraction {
	readonly kind: 'solde';
	readonly documentType: DocumentType;
	readonly institution: string;
	readonly account: ExtractedAccountRef;
	readonly currency: string;
	readonly date: string;
	readonly balanceCents: number;
	/** Lignes dont la somme doit redonner le total imprimé (positions d'un portefeuille, poches d'un patrimoine) */
	readonly components?: ReadonlyArray<{readonly label: string; readonly valueCents: number}>;
	/** Positions détaillées du compte (relevé de portefeuille) */
	readonly positions?: ReadonlyArray<ExtractedPosition>;
	/** Poches d'un état de patrimoine multi-comptes : chacune devient un compte, `balanceCents` est leur total */
	readonly pockets?: ReadonlyArray<ExtractedPocket>;
	readonly transactions: ReadonlyArray<ExtractedTransaction>;
}

export type DocumentExtraction = StatementExtraction | BalanceExtraction;
