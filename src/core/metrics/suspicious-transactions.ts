import {merchantKeyOf} from '@core/documents/categorize';
import type {SuspiciousReason} from '@core/interfaces/api';

export interface SuspiciousInputTransaction {
	readonly id: number;
	readonly accountId: number;
	readonly date: string;
	readonly amountCents: number;
	readonly label: string;
	readonly categoryId: number | null;
	readonly type: string;
	readonly quarantined: boolean;
}

export interface SuspiciousFinding {
	readonly transactionId: number;
	readonly reason: Exclude<SuspiciousReason, 'signalement_manuel'>;
	readonly severity: 'warning' | 'info';
	readonly detail: string;
}

const TRANSFER_OR_CHECK_RE = /^(?:VIR|VIREMENT|VIR INST|CHQ|CHEQUE|RETRAIT DAB)\b/i;
const FEE_KEYWORD_RE = /\b(?:AGIOS|COMMISSION INTERVENTION|FRAIS D[' ]?INCIDENT|REJET)\b/i;
const CARD_PREFIX_RE = /^(?:CB|CARTE)[ \t]+/i;
const SECURITIES_TYPES = new Set(['achat_titre', 'vente_titre']);

const REASON_PRIORITY: Readonly<Record<SuspiciousFinding['reason'], number>> = {
	doublon: 5,
	date_future: 4,
	montant_inhabituel: 3,
	virement_non_apparie: 2,
	frais_eleves: 1,
};

const dayNumber = (iso: string): number =>
	Math.floor(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86_400_000);

const eurosText = (cents: number): string =>
	`${(Math.abs(cents) / 100).toFixed(2).replace('.', ',')} €`;

const setFinding = (map: Map<number, SuspiciousFinding>, finding: SuspiciousFinding): void => {
	const current = map.get(finding.transactionId);
	if (!current || REASON_PRIORITY[finding.reason] > REASON_PRIORITY[current.reason]) {
		map.set(finding.transactionId, finding);
	}
};

/**
 * Détecte de façon déterministe les opérations méritant une vérification :
 * - doublons probables (en quarantaine ou même compte / montant / marchand à ≤ 2 jours) ;
 * - dates futures incohérentes ;
 * - montants inhabituels (≥ 3× la moyenne de la catégorie et ≥ 200 €, ou ≥ 500 € sans catégorie) ;
 * - virements / chèques non catégorisés et non appariés (≥ 100 €) ;
 * - frais ou incidents bancaires notables (≥ 5 €).
 */
export const detectSuspiciousTransactions = (
	rows: ReadonlyArray<SuspiciousInputTransaction>,
	today: string
): Array<SuspiciousFinding> => {
	const byTx = new Map<number, SuspiciousFinding>();

	// 1. Quarantaine + doublons proches sur le même compte
	const bySignature = new Map<string, Array<SuspiciousInputTransaction>>();
	for (const row of rows) {
		if (row.quarantined) {
			setFinding(byTx, {
				transactionId: row.id,
				reason: 'doublon',
				severity: 'warning',
				detail: 'Opération placée en quarantaine (doublon probable à vérifier).',
			});
			continue;
		}
		if (row.amountCents === 0 || SECURITIES_TYPES.has(row.type)) {
			continue;
		}
		const merchant = merchantKeyOf(row.label.replace(CARD_PREFIX_RE, ''));
		const sig = `${row.accountId}|${row.amountCents}|${merchant}`;
		const list = bySignature.get(sig) ?? [];
		list.push(row);
		bySignature.set(sig, list);
	}

	for (const group of bySignature.values()) {
		if (group.length < 2) {
			continue;
		}
		const sorted = [...group].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
		for (let i = 1; i < sorted.length; i++) {
			const prev = sorted[i - 1];
			const curr = sorted[i];
			if (prev && curr && Math.abs(dayNumber(curr.date) - dayNumber(prev.date)) <= 2) {
				setFinding(byTx, {
					transactionId: curr.id,
					reason: 'doublon',
					severity: 'warning',
					detail: `Opération identique de ${eurosText(curr.amountCents)} déjà enregistrée le ${prev.date}.`,
				});
			}
		}
	}

	// 2. Statistiques par catégorie (hors quarantaine) pour détecter les montants inhabituels
	const categorySums = new Map<number, {sum: number; count: number}>();
	for (const row of rows) {
		if (row.quarantined || row.categoryId === null || row.type !== 'depense' || row.amountCents >= 0) {
			continue;
		}
		const acc = categorySums.get(row.categoryId) ?? {sum: 0, count: 0};
		acc.sum += -row.amountCents;
		acc.count += 1;
		categorySums.set(row.categoryId, acc);
	}

	// 3. Règles unitaires par opération
	for (const row of rows) {
		if (row.date > today) {
			setFinding(byTx, {
				transactionId: row.id,
				reason: 'date_future',
				severity: 'warning',
				detail: `Date postérieure à aujourd'hui (${row.date}).`,
			});
		}
		if (row.quarantined) {
			continue;
		}
		if (row.type === 'depense' && row.amountCents < 0) {
			const abs = -row.amountCents;
			if (row.categoryId !== null) {
				const stats = categorySums.get(row.categoryId);
				if (stats && stats.count >= 4) {
					const othersAvg = (stats.sum - abs) / (stats.count - 1);
					if (othersAvg > 0 && abs >= Math.max(20_000, Math.round(othersAvg * 3))) {
						setFinding(byTx, {
							transactionId: row.id,
							reason: 'montant_inhabituel',
							severity: 'warning',
							detail: `Montant élevé (${eurosText(abs)}) comparé à la moyenne de cette catégorie (${eurosText(othersAvg)}).`,
						});
					}
				}
			} else if (abs >= 50_000) {
				setFinding(byTx, {
					transactionId: row.id,
					reason: 'montant_inhabituel',
					severity: 'warning',
					detail: `Sortie importante (${eurosText(abs)}) sans catégorie attribuée.`,
				});
			}
		}

		if (
			row.categoryId === null &&
			(row.type === 'depense' || row.type === 'revenu') &&
			Math.abs(row.amountCents) >= 10_000 &&
			TRANSFER_OR_CHECK_RE.test(row.label.trim())
		) {
			setFinding(byTx, {
				transactionId: row.id,
				reason: 'virement_non_apparie',
				severity: 'info',
				detail: `Mouvement sans contrepartie ni catégorie (${eurosText(row.amountCents)}) : vérifier s'il s'agit d'un virement interne ou à catégoriser.`,
			});
		}

		if (
			row.amountCents < 0 &&
			-row.amountCents >= 500 &&
			(row.type === 'frais' || FEE_KEYWORD_RE.test(row.label))
		) {
			setFinding(byTx, {
				transactionId: row.id,
				reason: 'frais_eleves',
				severity: 'info',
				detail: `Frais bancaires ou commission de ${eurosText(row.amountCents)} à contrôler.`,
			});
		}
	}

	return [...byTx.values()];
};
