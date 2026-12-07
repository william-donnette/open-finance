/** Décote annuelle retenue pour un véhicule d'occasion, faute d'estimation plus récente (cote moyenne du marché). */
export const VEHICLE_ANNUAL_DEPRECIATION = 0.15;

const DAY_MS = 86_400_000;
const daysBetween = (from: string, to: string): number => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

/**
 * Valeur estimée d'un bien qui perd de sa valeur : dernière valeur connue × (1 − taux annuel)^(jours écoulés ÷ 365).
 * Ex. 3 700 € achetés le 07/11/2025, 15 %/an, un an plus tard : 3 700 × 0,85 = 3 145 €.
 */
export const depreciatedValue = ({valueCents, from, at, annualRate}: {valueCents: number; from: string; at: string; annualRate: number}): number => {
	const days = Math.max(0, daysBetween(from, at));
	return Math.round(valueCents * (1 - annualRate) ** (days / 365));
};

export interface AssetSummary {
	/** Total des sorties d'argent liées au bien (prix d'achat + frais rattachés + reprise) */
	readonly acquisitionCents: number;
	/** Total des encaissements ou reprises enregistrés lors de la cession du bien */
	readonly proceedsCents: number;
	/** Plus ou moins-value : cession − coût d'acquisition si cédé, sinon valeur actuelle − coût d'acquisition */
	readonly gainCents: number;
	readonly sold: boolean;
}

/**
 * Synthèse patrimoniale d'un bien suivi à part : cumule le coût d'acquisition (sorties liées), le montant
 * récupéré à la cession/reprise (entrées liées) et la plus ou moins-value réalisée ou latente.
 */
export const summarizeAsset = ({
	currentValueCents,
	active,
	linkedTransactions,
}: {
	currentValueCents: number | null;
	active: boolean;
	linkedTransactions: ReadonlyArray<{readonly amountCents: number}>;
}): AssetSummary => {
	let acquisitionCents = 0;
	let proceedsCents = 0;
	for (const tx of linkedTransactions) {
		if (tx.amountCents < 0) {
			acquisitionCents += -tx.amountCents;
		} else if (tx.amountCents > 0) {
			proceedsCents += tx.amountCents;
		}
	}
	const sold = !active || proceedsCents > 0;
	const basisCents = sold ? proceedsCents : (currentValueCents ?? 0);
	return {
		acquisitionCents,
		proceedsCents,
		gainCents: basisCents - acquisitionCents,
		sold,
	};
};

/**
 * Valeurs estimées après la dernière estimation connue : le 1er de chaque mois suivant, puis `today` ; une nouvelle
 * estimation saisie repart de sa propre valeur (les points calculés s'arrêtent à la plus récente).
 */
export const depreciationPoints = ({
	last,
	today,
	annualRate,
}: {
	last: {readonly date: string; readonly valueCents: number};
	today: string;
	annualRate: number;
}): Array<{date: string; valueCents: number}> => {
	const points: Array<{date: string; valueCents: number}> = [];
	const start = new Date(`${last.date.slice(0, 7)}-01T00:00:00Z`);
	for (let month = 1; ; month++) {
		const date = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + month, 1)).toISOString().slice(0, 10);
		if (date > today) {
			break;
		}
		points.push({date, valueCents: depreciatedValue({valueCents: last.valueCents, from: last.date, at: date, annualRate})});
	}
	if (today > last.date && points.at(-1)?.date !== today) {
		points.push({date: today, valueCents: depreciatedValue({valueCents: last.valueCents, from: last.date, at: today, annualRate})});
	}
	return points;
};
