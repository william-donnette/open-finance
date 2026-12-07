import type {AssetClassCode, AverageWindow, RiskTolerance} from '@core/interfaces/finance';
import {DateTime} from 'luxon';
import {average, sumCents} from './money';
import {firstDayOf, type MonthKey} from './months';

/** Paramètres d'une classe d'actifs (lignes « Imposition », « Risque », « Rdt/An Net Espéré » de l'Excel). */
export interface AssetClassParams {
	readonly code: AssetClassCode;
	readonly taxRate: number;
	/** 0 (aucun risque) à 5 */
	readonly risk: number;
	readonly expectedNetReturn: number;
	readonly valueAverageWindow: AverageWindow;
	readonly gainAverageWindow: AverageWindow;
	/** Classe sélectionnée par l'utilisateur (`false` = masquée si vide et exclue des conseils). */
	readonly enabled?: boolean;
}

/** Un mois d'une classe : valeur (somme des comptes) et gain du mois hors versements. */
export interface ClassMonth {
	readonly month: MonthKey;
	readonly valueCents: number | null;
	readonly gainCents: number | null;
}

/** Dates qui bornent les moyennes (feuille Bilan, B1 et B2). */
export interface ReferenceDates {
	readonly seriousInvestmentStart: string;
	readonly similarSalaryStart: string;
}

export interface ClassPerformance {
	readonly code: AssetClassCode;
	readonly valueCents: number;
	readonly averageValueCents: number;
	readonly averageMonthlyGrossGainCents: number;
	readonly averageMonthlyNetGainCents: number;
	readonly totalGainsCents: number;
	/** Gain mensuel moyen ÷ valeur moyenne × 12 ; `null` si la valeur moyenne est nulle */
	readonly grossAnnualReturn: number | null;
	readonly expectedNetReturn: number;
	readonly risk: number;
	/** Part de la classe dans le patrimoine brut */
	readonly share: number;
	readonly enabled?: boolean;
}

/** Date de début d'une fenêtre de moyenne, `null` pour « tout l'historique ». */
export const windowStart = (window: AverageWindow, dates: ReferenceDates, today: DateTime): string | null => {
	switch (window) {
		case 'tout':
			return null;
		case 'depuis_investissement_serieux':
			return dates.seriousInvestmentStart;
		case 'depuis_salaire_similaire':
			return dates.similarSalaryStart;
		case 'douze_derniers_mois':
			// `TODAY()-365` dans l'Excel
			return today.minus({days: 365}).toISODate() ?? '';
		default: {
			const exhaustive: never = window;
			throw new Error(`Fenêtre inconnue : ${String(exhaustive)}`);
		}
	}
};

const inWindow = (month: MonthKey, start: string | null): boolean => start === null || firstDayOf(month) >= start;

/**
 * Gain net d'impôt : une perte reste une perte, sans « impôt négatif ».
 * L'Excel n'applique cette règle qu'aux comptes courants (formule B7) : l'écart sur les autres classes est voulu.
 */
export const netGain = (grossCents: number, taxRate: number): number =>
	grossCents < 0 ? grossCents : grossCents * (1 - taxRate);

/**
 * Indicateurs d'une classe, reproduisant les lignes 4 à 9 et 11 de la feuille Patrimoine :
 * moyennes sur des fenêtres configurables (`AVERAGEIF` sur la date), mois vides ignorés.
 */
export const computeClassPerformance = ({
	params,
	months,
	dates,
	grossTotalCents,
	today,
}: {
	params: AssetClassParams;
	months: ReadonlyArray<ClassMonth>;
	dates: ReferenceDates;
	grossTotalCents: number;
	today: DateTime;
}): ClassPerformance => {
	const sorted = [...months].sort((a, b) => a.month.localeCompare(b.month));
	const values = sorted.filter((m): m is ClassMonth & {valueCents: number} => m.valueCents !== null);
	const gains = sorted.filter((m): m is ClassMonth & {gainCents: number} => m.gainCents !== null);
	const valueStart = windowStart(params.valueAverageWindow, dates, today);
	const gainStart = windowStart(params.gainAverageWindow, dates, today);

	const valueCents = values.at(-1)?.valueCents ?? 0;
	const windowedGains = gains.filter((m) => inWindow(m.month, gainStart));
	const averageValueCents = average(values.filter((m) => inWindow(m.month, valueStart)).map((m) => m.valueCents)) ?? 0;
	const averageMonthlyGrossGainCents = average(windowedGains.map((m) => m.gainCents)) ?? 0;

	return {
		code: params.code,
		valueCents,
		averageValueCents,
		averageMonthlyGrossGainCents,
		averageMonthlyNetGainCents: netGain(averageMonthlyGrossGainCents, params.taxRate),
		totalGainsCents: sumCents(windowedGains.map((m) => m.gainCents)),
		grossAnnualReturn: averageValueCents === 0 ? null : (averageMonthlyGrossGainCents / averageValueCents) * 12,
		expectedNetReturn: params.expectedNetReturn,
		risk: params.risk,
		share: grossTotalCents === 0 ? 0 : valueCents / grossTotalCents,
		...(params.enabled !== undefined ? {enabled: params.enabled} : {}),
	};
};

export interface PortfolioReturns {
	readonly averageGrossValueCents: number;
	readonly averageMonthlyNetGainCents: number;
	readonly totalGainsCents: number;
	readonly grossAnnualReturn: number | null;
	readonly netAnnualReturn: number | null;
	/** Rendements espérés pondérés par la valeur moyenne de chaque classe */
	readonly expectedNetReturn: number | null;
}

/** Synthèse du portefeuille (lignes 19 et 22 à 26 de la feuille Patrimoine). */
export const computePortfolioReturns = (classes: ReadonlyArray<ClassPerformance>): PortfolioReturns => {
	const averageGrossValueCents = sumCents(classes.map((c) => c.averageValueCents));
	const grossGain = sumCents(classes.map((c) => c.averageMonthlyGrossGainCents));
	const netGainCents = sumCents(classes.map((c) => c.averageMonthlyNetGainCents));
	const hasValue = averageGrossValueCents !== 0;
	return {
		averageGrossValueCents,
		averageMonthlyNetGainCents: netGainCents,
		totalGainsCents: sumCents(classes.map((c) => c.totalGainsCents)),
		grossAnnualReturn: hasValue ? (grossGain / averageGrossValueCents) * 12 : null,
		netAnnualReturn: hasValue ? (netGainCents / averageGrossValueCents) * 12 : null,
		expectedNetReturn: hasValue
			? sumCents(classes.map((c) => (c.averageValueCents / averageGrossValueCents) * c.expectedNetReturn))
			: null,
	};
};

export interface AllocationScore {
	readonly code: AssetClassCode;
	readonly riskAdjustedReturn: number;
	readonly targetShare: number;
	readonly score: number;
}

export interface AllocationProfile {
	readonly riskTolerance?: RiskTolerance;
	readonly referenceRate?: number;
	readonly horizonYears?: number | null;
	readonly taxByClass?: ReadonlyMap<AssetClassCode, number>;
}

const DEFAULT_REFERENCE_RATE = 0.017;
const DEFAULT_SPECULATIVE_OBSERVED_CAP = 1.5;

const RISK_ALPHA_BY_TOLERANCE: Record<RiskTolerance, number> = {
	prudent: 2.2,
	equilibre: 1.5,
	dynamique: 1.0,
};

const CORE_EQUITY_CODES: ReadonlySet<AssetClassCode> = new Set(['actions', 'etfs']);
const SPECULATIVE_CODES: ReadonlySet<AssetClassCode> = new Set([
	'cryptomonnaies',
	'private_equity',
	'crowdfunding',
	'crowdlending',
]);
const ZERO_TARGET_SPECULATIVE_CODES: ReadonlySet<AssetClassCode> = new Set(['crowdlending']);

const LIVRET_MIN_WEIGHT: Record<RiskTolerance, number> = {
	prudent: 0.4,
	equilibre: 0.25,
	dynamique: 0.18,
};

const CORE_EQUITY_MULTIPLIER: Record<RiskTolerance, number> = {
	prudent: 0.7,
	equilibre: 1.5,
	dynamique: 2.8,
};

const SPECULATIVE_INDIVIDUAL_CAP: Record<RiskTolerance, number> = {
	prudent: 0.02,
	equilibre: 0.04,
	dynamique: 0.05,
};

const SPECULATIVE_BUCKET_CAP: Record<RiskTolerance, number> = {
	prudent: 0.02,
	equilibre: 0.08,
	dynamique: 0.12,
};

/** Rendement net retenu pour l'allocation stratégique (65 % espéré structurel + 35 % observé borné, anti-FOMO). */
const blendedNetReturnOf = (
	c: ClassPerformance,
	taxRate: number,
	referenceRate: number
): number => {
	const netObserved = c.grossAnnualReturn === null ? null : netGain(c.grossAnnualReturn, taxRate);
	// Hors livrets, un placement sous le taux sans risque à la fois en observé et en espéré n'attire pas de nouveaux apports
	if (c.code !== 'livrets' && c.expectedNetReturn < referenceRate && (netObserved === null || netObserved < referenceRate)) {
		return 0;
	}
	if (netObserved === null) {
		return Math.max(0, c.expectedNetReturn);
	}
	const cappedObserved = Math.min(Math.max(0, netObserved), Math.max(c.expectedNetReturn, referenceRate) * DEFAULT_SPECULATIVE_OBSERVED_CAP);
	return Math.max(0, 0.65 * Math.max(0, c.expectedNetReturn) + 0.35 * cappedObserved);
};

/**
 * Score d'allocation stratégique (« où placer le prochain euro ») cohérent avec le profil et la diversification :
 * - comptes courants (`risk = 0`) et crowdlending (`risque 5` illiquide/défauts) exclus de la cible (`0 %`) ;
 * - anti-FOMO : pondération ancrée sur le rendement net espéré et le niveau de risque du profil (sans courir après les pics récents) ;
 * - plafond strict de diversification sur les actifs spéculatifs / illiquides (crypto, non coté, crowdfunding) ;
 * - jamais de renforcement recommandé sur un placement moins rémunérateur que le taux sans risque ni sur les actifs spéculatifs.
 */
export const computeAllocationScores = (
	classes: ReadonlyArray<ClassPerformance>,
	profile: AllocationProfile = {}
): Array<AllocationScore> => {
	const tolerance: RiskTolerance = profile.riskTolerance ?? 'equilibre';
	const referenceRate = profile.referenceRate ?? DEFAULT_REFERENCE_RATE;
	const horizon = profile.horizonYears ?? null;
	const alpha = RISK_ALPHA_BY_TOLERANCE[tolerance];
	const horizonScale = horizon !== null && horizon < 10 ? 0.65 : horizon !== null && horizon >= 20 ? 1.15 : 1;

	const hasActiveActions = classes.some((c) => c.code === 'actions' && c.enabled !== false);
	const rawAdjustments = new Map<AssetClassCode, number>();
	for (const c of classes) {
		const isEmpty = c.valueCents <= 0 && c.averageValueCents <= 0 && c.totalGainsCents === 0;
		const redundantEtfs = c.code === 'etfs' && isEmpty && hasActiveActions;
		if (c.enabled === false || c.risk <= 0 || redundantEtfs || ZERO_TARGET_SPECULATIVE_CODES.has(c.code)) {
			rawAdjustments.set(c.code, 0);
			continue;
		}
		if (tolerance === 'prudent' && (c.code === 'cryptomonnaies' || c.code === 'private_equity')) {
			rawAdjustments.set(c.code, 0);
			continue;
		}
		const tax = profile.taxByClass?.get(c.code) ?? 0;
		const netReturn = blendedNetReturnOf(c, tax, referenceRate);
		if (netReturn <= 0) {
			rawAdjustments.set(c.code, 0);
			continue;
		}
		let weight = netReturn / Math.pow(1 + c.risk, alpha);
		if (CORE_EQUITY_CODES.has(c.code)) {
			weight *= CORE_EQUITY_MULTIPLIER[tolerance] * horizonScale;
		}
		rawAdjustments.set(c.code, weight);
	}

	const totalRaw = sumCents([...rawAdjustments.values()]);
	if (totalRaw <= 0) {
		return classes.map((c) => ({code: c.code, riskAdjustedReturn: 0, targetShare: 0, score: 0}));
	}

	// Cibles brutes puis plafonnement des classes spéculatives et socle minimal de livrets selon le profil
	const targets = new Map<AssetClassCode, number>();
	for (const c of classes) {
		targets.set(c.code, (rawAdjustments.get(c.code) ?? 0) / totalRaw);
	}

	const indCap = SPECULATIVE_INDIVIDUAL_CAP[tolerance];
	for (const code of SPECULATIVE_CODES) {
		if ((targets.get(code) ?? 0) > indCap) {
			targets.set(code, indCap);
		}
	}
	const specCodes = [...SPECULATIVE_CODES].filter((code) => !ZERO_TARGET_SPECULATIVE_CODES.has(code));
	const specSum = specCodes.reduce((sum, code) => sum + (targets.get(code) ?? 0), 0);
	const bucketCap = SPECULATIVE_BUCKET_CAP[tolerance];
	if (specSum > bucketCap && specSum > 0) {
		const ratio = bucketCap / specSum;
		for (const code of specCodes) {
			targets.set(code, (targets.get(code) ?? 0) * ratio);
		}
	}

	const hasLivrets = classes.some((c) => c.code === 'livrets' && c.risk > 0);
	const specAllocated = specCodes.reduce((sum, code) => sum + (targets.get(code) ?? 0), 0);
	const livretFloor = hasLivrets ? Math.min(LIVRET_MIN_WEIGHT[tolerance], 1 - specAllocated) : 0;
	if (hasLivrets && (targets.get('livrets') ?? 0) < livretFloor) {
		targets.set('livrets', livretFloor);
	}

	// Normalise les classes non spéculatives (et non plancher livret) pour totaliser exactement 100 %
	const lockedSum =
		specAllocated + (hasLivrets ? (targets.get('livrets') ?? 0) : 0);
	const flexCodes = classes
		.filter((c) => c.risk > 0 && !SPECULATIVE_CODES.has(c.code) && c.code !== 'livrets')
		.map((c) => c.code);
	const flexSum = flexCodes.reduce((sum, code) => sum + (targets.get(code) ?? 0), 0);
	const remainingShare = Math.max(0, 1 - lockedSum);
	if (flexSum > 0) {
		const scale = remainingShare / flexSum;
		for (const code of flexCodes) {
			targets.set(code, (targets.get(code) ?? 0) * scale);
		}
	} else if (hasLivrets && remainingShare > 0) {
		targets.set('livrets', (targets.get('livrets') ?? 0) + remainingShare);
	}

	return classes.map((c) => {
		const adj = rawAdjustments.get(c.code) ?? 0;
		const targetShare = targets.get(c.code) ?? 0;
		const eligibleToReinforce =
			c.risk > 0 &&
			!SPECULATIVE_CODES.has(c.code) &&
			targetShare > c.share &&
			(c.grossAnnualReturn === null || c.grossAnnualReturn > 0 || CORE_EQUITY_CODES.has(c.code));
		const score = eligibleToReinforce ? Math.max(0, targetShare - c.share) * Math.max(adj, 0.001) * (1 - c.share) * 1000 : 0;
		return {code: c.code, riskAdjustedReturn: adj, targetShare, score};
	});
};

export type RebalancingKind = 'arbitrer';

export interface RebalancingAdvice {
	readonly kind: RebalancingKind;
	readonly fromClass: AssetClassCode;
	readonly toClass: AssetClassCode;
	readonly toAccountName: string | null;
	/** Montant conseillé à alléger en plus-value / excédent pour réinvestissement, en centimes */
	readonly amountCents: number;
	/** Écart estimé de gain annuel net (destination − source) en centimes ; `null` si inconnu */
	readonly estimatedAnnualGainCents: number | null;
	/** Part actuelle de la classe dans les placements (`risk > 0`) */
	readonly fromPlacementShare: number;
	readonly fromTargetShare: number;
	readonly fromNetReturn: number | null;
	readonly toNetReturn: number | null;
}

const MIN_REBALANCE_CENTS = 5_000;
const OVERWEIGHT_TOLERANCE = 0.05;

/**
 * Conseils de prise de bénéfices et de réinvestissement entre classes de placements (`risk > 0`) :
 * - ne conseille JAMAIS de vendre une classe en perte (`grossAnnualReturn <= 0`) pour éviter de matérialiser une moins-value ;
 * - propose uniquement d'alléger une classe bénéficiaire (`grossAnnualReturn > 0`) nettement surpondérée
 *   (`> cible + 5 points`) pour réinvestir vers la classe prioritaire la mieux notée.
 */
export const computeRebalancingAdvices = ({
	classes,
	scores,
	taxByClass,
	bestAccountByClass = new Map(),
	referenceRate = DEFAULT_REFERENCE_RATE,
	emergencyMonths = null,
	emergencyTargetMonths = 3,
}: {
	classes: ReadonlyArray<ClassPerformance>;
	scores: ReadonlyArray<AllocationScore>;
	taxByClass: ReadonlyMap<AssetClassCode, number>;
	bestAccountByClass?: ReadonlyMap<AssetClassCode, {readonly name: string; readonly netAnnualYield: number}>;
	referenceRate?: number;
	emergencyMonths?: number | null;
	emergencyTargetMonths?: number;
}): Array<RebalancingAdvice> => {
	const scoreByCode = new Map(scores.map((s) => [s.code, s]));
	const emergencyDeficit = emergencyMonths !== null && emergencyMonths < emergencyTargetMonths;
	const netOf = (c: ClassPerformance): number | null => {
		if (c.grossAnnualReturn === null) {
			return null;
		}
		const tax = taxByClass.get(c.code) ?? 0;
		return c.grossAnnualReturn < 0 ? c.grossAnnualReturn : c.grossAnnualReturn * (1 - tax);
	};

	const placements = classes.filter((c) => c.risk > 0 && c.valueCents > 0);
	const totalPlacementCents = sumCents(placements.map((c) => c.valueCents));
	if (totalPlacementCents <= 0) {
		return [];
	}

	const destination = [...classes]
		.filter((c) => {
			if (c.enabled === false || c.risk <= 0 || SPECULATIVE_CODES.has(c.code) || (scoreByCode.get(c.code)?.score ?? 0) <= 0) {
				return false;
			}
			const net = bestAccountByClass.get(c.code)?.netAnnualYield ?? netOf(c);
			return net !== null && net >= referenceRate;
		})
		.sort((a, b) => (scoreByCode.get(b.code)?.score ?? 0) - (scoreByCode.get(a.code)?.score ?? 0))[0];
	if (!destination) {
		return [];
	}

	const destAccount = bestAccountByClass.get(destination.code) ?? null;
	const destNet = destAccount?.netAnnualYield ?? netOf(destination);
	const advices: Array<RebalancingAdvice> = [];

	for (const source of placements) {
		if (source.code === destination.code) {
			continue;
		}
		// Ne jamais alléger les livrets tant que l'épargne de précaution n'est pas atteinte
		if (source.code === 'livrets' && emergencyDeficit) {
			continue;
		}
		// Jamais de vente conseillée sur une classe en perte ou au rendement non positif : rester prudent et patienter
		if (source.grossAnnualReturn === null || source.grossAnnualReturn <= 0) {
			continue;
		}
		const targetShare = scoreByCode.get(source.code)?.targetShare ?? 0;
		const placementShare = source.valueCents / totalPlacementCents;
		const sourceNet = netOf(source);

		if (placementShare > targetShare + OVERWEIGHT_TOLERANCE) {
			if (destNet === null || sourceNet === null || destNet <= sourceNet) {
				continue;
			}
			const excessCents = Math.round((placementShare - targetShare) * totalPlacementCents);
			if (excessCents >= MIN_REBALANCE_CENTS) {
				const annualDelta = Math.round(excessCents * (destNet - sourceNet));
				if (annualDelta <= 0) {
					continue;
				}
				advices.push({
					kind: 'arbitrer',
					fromClass: source.code,
					toClass: destination.code,
					toAccountName: destAccount?.name ?? null,
					amountCents: excessCents,
					estimatedAnnualGainCents: annualDelta,
					fromPlacementShare: placementShare,
					fromTargetShare: targetShare,
					fromNetReturn: sourceNet,
					toNetReturn: destNet,
				});
			}
		}
	}

	return advices.sort((a, b) => b.amountCents - a.amountCents);
};

export type WealthAdviceKind =
	| 'epargne_precaution'
	| 'alerte_crowdlending'
	| 'risque_speculatif'
	| 'rendement_sous_livret'
	| 'diversification_coeur'
	| 'pistes_diversification'
	| 'anti_fomo';

export type WealthAdviceTone = 'warning' | 'info' | 'good';

export interface WealthAdvice {
	readonly kind: WealthAdviceKind;
	readonly tone: WealthAdviceTone;
	readonly share?: number | null;
	readonly capShare?: number | null;
	readonly targetShare?: number | null;
	readonly assetClass?: AssetClassCode;
	readonly candidateClasses?: ReadonlyArray<AssetClassCode>;
	readonly observedRate?: number | null;
	readonly referenceRate?: number;
	readonly emergencyMonths?: number | null;
	readonly emergencyTargetMonths?: number;
	readonly riskTolerance?: RiskTolerance;
	readonly horizonYears?: number | null;
}

/**
 * Conseils patrimoniaux de fond, cohérents avec le profil et la réalité :
 * épargne de précaution d'abord, limitation des actifs spéculatifs/illiquides (crowdlending),
 * alerte sur les supports en deçà du livret sans risque, diversification cœur en ETF/actions et discipline anti-FOMO.
 */
export const computeWealthAdvices = ({
	classes,
	scores,
	taxByClass,
	riskTolerance,
	referenceRate,
	horizonYears,
	emergencyMonths,
	emergencyTargetMonths,
}: {
	classes: ReadonlyArray<ClassPerformance>;
	scores: ReadonlyArray<AllocationScore>;
	taxByClass: ReadonlyMap<AssetClassCode, number>;
	riskTolerance: RiskTolerance;
	referenceRate: number;
	horizonYears: number | null;
	emergencyMonths: number | null;
	emergencyTargetMonths: number;
}): Array<WealthAdvice> => {
	const advices: Array<WealthAdvice> = [];
	const totalValueCents = sumCents(classes.filter((c) => c.valueCents > 0).map((c) => c.valueCents));
	if (totalValueCents <= 0) {
		return advices;
	}

	if (emergencyMonths !== null && emergencyMonths < emergencyTargetMonths) {
		advices.push({
			kind: 'epargne_precaution',
			tone: 'warning',
			emergencyMonths,
			emergencyTargetMonths,
		});
	}

	const crowdlending = classes.find((c) => c.code === 'crowdlending' && c.enabled !== false && c.valueCents > 0);
	if (crowdlending) {
		advices.push({
			kind: 'alerte_crowdlending',
			tone: 'warning',
			assetClass: 'crowdlending',
			share: crowdlending.share,
		});
	}

	const speculativeValueCents = sumCents(
		classes.filter((c) => SPECULATIVE_CODES.has(c.code) && c.valueCents > 0).map((c) => c.valueCents)
	);
	const speculativeShare = speculativeValueCents / totalValueCents;
	const speculativeCap = SPECULATIVE_BUCKET_CAP[riskTolerance];
	if (speculativeShare > speculativeCap) {
		advices.push({
			kind: 'risque_speculatif',
			tone: 'warning',
			share: speculativeShare,
			capShare: speculativeCap,
			riskTolerance,
		});
	}

	for (const c of classes) {
		if (c.enabled === false || c.risk <= 0 || c.code === 'livrets' || SPECULATIVE_CODES.has(c.code) || c.valueCents <= 0 || c.grossAnnualReturn === null) {
			continue;
		}
		const tax = taxByClass.get(c.code) ?? 0;
		const netReturn = netGain(c.grossAnnualReturn, tax);
		if (netReturn >= 0 && netReturn < referenceRate) {
			advices.push({
				kind: 'rendement_sous_livret',
				tone: 'info',
				assetClass: c.code,
				observedRate: netReturn,
				referenceRate,
			});
		}
	}

	const equityEnabled = classes.some((c) => CORE_EQUITY_CODES.has(c.code) && c.enabled !== false);
	const equityShare = sumCents(
		classes.filter((c) => CORE_EQUITY_CODES.has(c.code) && c.valueCents > 0).map((c) => c.valueCents)
	) / totalValueCents;
	const equityTarget = scores
		.filter((s) => CORE_EQUITY_CODES.has(s.code))
		.reduce((sum, s) => sum + s.targetShare, 0);
	if (equityEnabled && equityTarget > 0) {
		advices.push({
			kind: 'diversification_coeur',
			tone: equityShare + 0.05 < equityTarget ? 'info' : 'good',
			share: equityShare,
			targetShare: equityTarget,
			riskTolerance,
			horizonYears,
		});
	}

	const scoreMap = new Map(scores.map((s) => [s.code, s.targetShare]));
	const candidateClasses = classes
		.filter(
			(c) =>
				c.enabled !== false &&
				c.risk > 0 &&
				c.valueCents === 0 &&
				!SPECULATIVE_CODES.has(c.code) &&
				(scoreMap.get(c.code) ?? 0) > 0
		)
		.sort((a, b) => (scoreMap.get(b.code) ?? 0) - (scoreMap.get(a.code) ?? 0))
		.slice(0, 3)
		.map((c) => c.code);
	if (candidateClasses.length > 0) {
		advices.push({
			kind: 'pistes_diversification',
			tone: 'info',
			candidateClasses,
		});
	}

	advices.push({
		kind: 'anti_fomo',
		tone: 'info',
		riskTolerance,
	});

	return advices;
};
