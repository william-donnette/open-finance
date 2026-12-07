import type {TransactionType} from '@core/interfaces/finance';

export interface TransferCandidate {
	readonly id: number;
	readonly accountId: number;
	/** Date ISO `YYYY-MM-DD` */
	readonly date: string;
	/** Signé : négatif = sortie */
	readonly amountCents: number;
	readonly type: TransactionType;
}

/** Types qui peuvent cacher un virement entre deux comptes du titulaire (les flux de placement ont leur propre type). */
const PAIRABLE_TYPES: ReadonlyArray<TransactionType> = ['depense', 'revenu', 'virement_interne', 'versement', 'retrait'];

const DAY_MS = 86_400_000;

const dayNumber = (iso: string): number => Math.floor(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / DAY_MS);

/**
 * Appariement des virements entre deux comptes du titulaire : une sortie et une entrée de même montant (au centime),
 * sur deux comptes différents, à au plus `maxDays` jours d'écart. Chaque opération ne sert qu'une fois ; à égalité,
 * la paire la plus proche en date l'emporte, puis la plus ancienne. Aucun libellé n'est lu : la règle vaut pour
 * toutes les banques, y compris quand le nom du titulaire est tronqué (« Incoming transfer from M JEAN D »).
 *
 * Retourne les paires `[idSortie, idEntrée]`.
 */
export const pairInternalTransfers = (items: ReadonlyArray<TransferCandidate>, {maxDays = 4}: {maxDays?: number} = {}): Array<[number, number]> => {
	const candidates = items.filter((item) => PAIRABLE_TYPES.includes(item.type) && item.amountCents !== 0);
	const incomingByAmount = new Map<number, Array<TransferCandidate>>();
	for (const item of candidates.filter((c) => c.amountCents > 0)) {
		const list = incomingByAmount.get(item.amountCents) ?? [];
		list.push(item);
		incomingByAmount.set(item.amountCents, list);
	}
	const options: Array<{out: TransferCandidate; in: TransferCandidate; gap: number}> = [];
	for (const out of candidates.filter((c) => c.amountCents < 0)) {
		for (const incoming of incomingByAmount.get(-out.amountCents) ?? []) {
			const gap = Math.abs(dayNumber(incoming.date) - dayNumber(out.date));
			if (incoming.accountId !== out.accountId && gap <= maxDays) {
				options.push({out, in: incoming, gap});
			}
		}
	}
	options.sort((a, b) => a.gap - b.gap || a.out.date.localeCompare(b.out.date) || a.out.id - b.out.id || a.in.id - b.in.id);
	const used = new Set<number>();
	const pairs: Array<[number, number]> = [];
	for (const option of options) {
		if (!used.has(option.out.id) && !used.has(option.in.id)) {
			used.add(option.out.id);
			used.add(option.in.id);
			pairs.push([option.out.id, option.in.id]);
		}
	}
	return pairs.sort((a, b) => a[0] - b[0]);
};
