/**
 * Formules d'intérêts composés partagées par les objectifs et l'indépendance financière.
 * Convention : un taux annuel est converti en taux mensuel équivalent `(1+r)^(1/12) − 1`, comme la formule
 * `PMT((1+r)^(1/12)−1, …)` de l'Excel.
 */

/** Taux mensuel équivalent à un taux annuel. */
export const monthlyRateOf = (annualRate: number): number => Math.pow(1 + annualRate, 1 / 12) - 1;

/** Valeur future d'un capital `presentValue` et de versements mensuels en fin de mois. */
export const futureValue = ({
	presentValueCents,
	monthlyPaymentCents,
	annualRate,
	months,
}: {
	presentValueCents: number;
	monthlyPaymentCents: number;
	annualRate: number;
	months: number;
}): number => {
	const rate = monthlyRateOf(annualRate);
	if (rate === 0) {
		return presentValueCents + monthlyPaymentCents * months;
	}
	const growth = Math.pow(1 + rate, months);
	return presentValueCents * growth + monthlyPaymentCents * ((growth - 1) / rate);
};

/**
 * Versement mensuel nécessaire pour atteindre `targetCents` en `months` mois :
 * `PMT = (cible − PV·(1+r)^n) · r / ((1+r)^n − 1)`, ou `(cible − PV) / n` si r = 0.
 * Jamais négatif : un objectif déjà couvert par le capital et son rendement demande 0.
 * Sans mois restant, c'est tout le reste à financer.
 */
export const requiredMonthlyPayment = ({
	targetCents,
	presentValueCents,
	annualRate,
	months,
}: {
	targetCents: number;
	presentValueCents: number;
	annualRate: number;
	months: number;
}): number => {
	if (months <= 0) {
		return Math.max(0, targetCents - presentValueCents);
	}
	const rate = monthlyRateOf(annualRate);
	if (rate === 0) {
		return Math.max(0, (targetCents - presentValueCents) / months);
	}
	const growth = Math.pow(1 + rate, months);
	return Math.max(0, ((targetCents - presentValueCents * growth) * rate) / (growth - 1));
};

/**
 * Nombre de mois pour qu'un capital et des versements mensuels atteignent une cible.
 * `0` si la cible est déjà atteinte ; `null` si elle ne l'est jamais (versements et rendement insuffisants).
 */
export const monthsToReach = ({
	targetCents,
	presentValueCents,
	monthlyPaymentCents,
	annualRate,
}: {
	targetCents: number;
	presentValueCents: number;
	monthlyPaymentCents: number;
	annualRate: number;
}): number | null => {
	if (presentValueCents >= targetCents) {
		return 0;
	}
	const rate = monthlyRateOf(annualRate);
	if (rate === 0) {
		return monthlyPaymentCents <= 0 ? null : Math.ceil((targetCents - presentValueCents) / monthlyPaymentCents);
	}
	// FV(n) ≥ cible ⇔ (1+r)^n ≥ (cible·r + PMT) / (PV·r + PMT)
	const numerator = targetCents * rate + monthlyPaymentCents;
	const denominator = presentValueCents * rate + monthlyPaymentCents;
	if (denominator <= 0 || numerator / denominator <= 0) {
		return null;
	}
	return Math.ceil(Math.log(numerator / denominator) / Math.log(1 + rate));
};

export interface YearlyProjection {
	readonly year: number;
	/** Capital + versements, sans rendement */
	readonly savingsOnlyCents: number;
	/** Capitalisation annuelle au rendement donné */
	readonly compoundedCents: number;
}

/**
 * Projection année par année reprise de la feuille Patrimoine (lignes 50 à 70) :
 * `valeur(n) = valeur(n−1) × (1 + r) + 12 × épargne mensuelle`.
 */
export const yearlyProjection = ({
	presentValueCents,
	monthlySavingCents,
	annualRate,
	years,
}: {
	presentValueCents: number;
	monthlySavingCents: number;
	annualRate: number;
	years: number;
}): Array<YearlyProjection> => {
	const points: Array<YearlyProjection> = [
		{year: 0, savingsOnlyCents: presentValueCents, compoundedCents: presentValueCents},
	];
	for (let year = 1; year <= years; year++) {
		const previous = points[year - 1]?.compoundedCents ?? presentValueCents;
		points.push({
			year,
			savingsOnlyCents: presentValueCents + monthlySavingCents * 12 * year,
			compoundedCents: previous * (1 + annualRate) + monthlySavingCents * 12,
		});
	}
	return points;
};
