import type {BalanceExtraction, StatementExtraction} from '@core/documents/extraction';

export type StatementCheckCode =
	'soldes' | 'total_debits' | 'total_credits' | 'soldes_courants' | 'periode' | 'composition';

export interface StatementCheck {
	readonly code: StatementCheckCode;
	readonly ok: boolean;
	/** Valeur attendue (imprimée sur le document) et valeur recalculée, en centimes */
	readonly expectedCents: number | null;
	readonly computedCents: number | null;
}

export interface StatementControl {
	/** `verifie` : tous les contrôles possibles passent ; `ecart` : au moins un échoue ; `non_controlable` : aucun solde imprimé */
	readonly status: 'verifie' | 'ecart' | 'non_controlable';
	readonly checks: ReadonlyArray<StatementCheck>;
	/** Solde final imprimé − (solde initial + mouvements), `null` si non contrôlable */
	readonly gapCents: number | null;
}

/**
 * Contrôle d'un relevé par ses propres totaux, au centime :
 * 1. solde initial + Σ mouvements = solde final ;
 * 2. Σ débits = total des débits imprimé, Σ crédits = total des crédits imprimé (si le relevé les imprime) ;
 * 3. aucune opération après la fin de période.
 * Sans solde initial ni final, le relevé n'est pas contrôlable (il pourra l'être par le relevé suivant).
 */
export const controlStatement = (statement: StatementExtraction): StatementControl => {
	const checks: Array<StatementCheck> = [];
	const debits = statement.transactions
		.filter((t) => t.amountCents < 0)
		.reduce((sum, t) => sum - t.amountCents, 0);
	const credits = statement.transactions
		.filter((t) => t.amountCents > 0)
		.reduce((sum, t) => sum + t.amountCents, 0);
	let gapCents: number | null = null;
	if (statement.openingBalanceCents !== null && statement.closingBalanceCents !== null) {
		const computed = statement.openingBalanceCents + credits - debits;
		gapCents = statement.closingBalanceCents - computed;
		checks.push({
			code: 'soldes',
			ok: gapCents === 0,
			expectedCents: statement.closingBalanceCents,
			computedCents: computed,
		});
	}
	if (statement.printedDebitCents !== null) {
		checks.push({
			code: 'total_debits',
			ok: debits === statement.printedDebitCents,
			expectedCents: statement.printedDebitCents,
			computedCents: debits,
		});
	}
	if (statement.printedCreditCents !== null) {
		checks.push({
			code: 'total_credits',
			ok: credits === statement.printedCreditCents,
			expectedCents: statement.printedCreditCents,
			computedCents: credits,
		});
	}
	// 4. Solde courant imprimé après chaque opération : solde précédent + opération = solde imprimé
	if (statement.openingBalanceCents !== null && statement.transactions.some((t) => t.balanceAfterCents != null)) {
		let running = statement.openingBalanceCents;
		let firstGap: {expected: number; computed: number} | null = null;
		for (const t of statement.transactions) {
			const computed = running + t.amountCents;
			if (t.balanceAfterCents != null && t.balanceAfterCents !== computed && !firstGap) {
				firstGap = {expected: t.balanceAfterCents, computed};
			}
			running = t.balanceAfterCents ?? computed;
		}
		checks.push({
			code: 'soldes_courants',
			ok: firstGap === null,
			expectedCents: firstGap?.expected ?? null,
			computedCents: firstGap?.computed ?? null,
		});
	}
	const late = statement.transactions.filter((t) => t.date > statement.periodEnd).length;
	checks.push({code: 'periode', ok: late === 0, expectedCents: null, computedCents: null});
	if (gapCents === null) {
		return {status: 'non_controlable', checks, gapCents};
	}
	return {status: checks.every((check) => check.ok) ? 'verifie' : 'ecart', checks, gapCents};
};

/**
 * Contrôle d'une valeur ponctuelle (relevé de portefeuille, état du patrimoine) : la somme des lignes lues
 * (positions, poches) doit redonner au centime le total imprimé. Sans lignes détaillées, non contrôlable.
 */
export const controlBalance = (balance: BalanceExtraction): StatementControl => {
	const components = balance.components ?? [];
	if (components.length === 0) {
		return {status: 'non_controlable', checks: [], gapCents: null};
	}
	const computed = components.reduce((sum, component) => sum + component.valueCents, 0);
	const gapCents = balance.balanceCents - computed;
	return {
		status: gapCents === 0 ? 'verifie' : 'ecart',
		checks: [
			{
				code: 'composition',
				ok: gapCents === 0,
				expectedCents: balance.balanceCents,
				computedCents: computed,
			},
		],
		gapCents,
	};
};
