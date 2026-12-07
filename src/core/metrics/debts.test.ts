import {buildLoanSchedule, impliedAnnualRate, prepaymentAdvice, projectLoan} from './debts';

describe('impliedAnnualRate', () => {
	it("retrouve le taux d'un prêt personnel depuis son échéancier et sa mensualité", () => {
		// PPE LCL : mensualité 106,40 € ; CRD 930,92 → 827,52 → 723,82 : capital amorti 103,40 puis 103,70
		// intérêts 3,00 € (0,3223 %) puis 2,70 € (0,3263 %) → moyenne 0,3243 %/mois → (1,003243)^12 − 1 ≈ 3,96 %
		const rate = impliedAnnualRate(
			[
				{date: '2026-10-01', outstandingCents: 93092},
				{date: '2026-11-01', outstandingCents: 82752},
				{date: '2026-12-01', outstandingCents: 72382},
			],
			10640
		);
		expect(rate).toBeCloseTo(0.0396, 3);
	});

	it('renvoie null sans mensualité ou sans mois consécutifs', () => {
		expect(impliedAnnualRate([{date: '2026-10-01', outstandingCents: 93092}], 10640)).toBeNull();
		expect(impliedAnnualRate([{date: '2026-10-01', outstandingCents: 93092}, {date: '2026-11-01', outstandingCents: 82752}], null)).toBeNull();
		expect(impliedAnnualRate([{date: '2026-08-01', outstandingCents: 93092}, {date: '2026-11-01', outstandingCents: 82752}], 10640)).toBeNull();
	});
});

describe('projectLoan', () => {
	it('amortit sans intérêts en ceil(CRD ÷ mensualité) échéances', () => {
		const projection = projectLoan({outstandingCents: 30000, monthlyPaymentCents: 10000, annualRate: 0, fromMonth: '2026-12'});
		expect(projection?.months).toBe(3);
		expect(projection?.endMonth).toBe('2027-02');
		expect(projection?.remainingInterestCents).toBe(0);
		expect(projection?.schedule.map((p) => p.outstandingCents)).toEqual([30000, 20000, 10000, 0]);
	});

	it("compte les intérêts et solde par une dernière échéance réduite", () => {
		// 1 000 € à 12 %/an (0,9489 %/mois), 500 €/mois : intérêts 9,49 € puis 4,79 € (sur 509,49 €), 3e échéance 14,62 €
		const projection = projectLoan({outstandingCents: 100000, monthlyPaymentCents: 50000, annualRate: 0.12, fromMonth: '2026-12'});
		expect(projection?.months).toBe(3);
		expect(projection?.remainingInterestCents).toBe(949 + 483 + 14);
	});

	it("renvoie null si la mensualité ne couvre pas les intérêts ou si le crédit est soldé", () => {
		expect(projectLoan({outstandingCents: 100000, monthlyPaymentCents: 500, annualRate: 0.12, fromMonth: '2026-12'})).toBeNull();
		expect(projectLoan({outstandingCents: 0, monthlyPaymentCents: 500, annualRate: 0.12, fromMonth: '2026-12'})).toBeNull();
	});
});

describe('prepaymentAdvice', () => {
	const base = {outstandingCents: 72382, remainingInterestCents: 1300, remainingMonths: 7, emergencyTargetMonths: 3};

	it('conseille de garder les liquidités tant que la précaution est insuffisante', () => {
		expect(prepaymentAdvice({...base, annualRate: 0.0396, safeRate: 0.017, emergencyMonths: 0.78}).verdict).toBe('precaution_dabord');
	});

	it('conseille de rembourser quand le crédit coûte plus que le meilleur placement sans risque', () => {
		const advice = prepaymentAdvice({...base, annualRate: 0.0396, safeRate: 0.017, emergencyMonths: 4});
		expect(advice.verdict).toBe('rembourser');
		expect(advice.rateGap).toBeCloseTo(0.0226, 4);
		// 723,82 € × 1,7 % × 7/12 ÷ 2 ≈ 3,59 €
		expect(advice.placementGainCents).toBe(359);
	});

	it('conseille de conserver un crédit moins cher que le placement, et signale un taux inconnu ou un crédit soldé', () => {
		expect(prepaymentAdvice({...base, annualRate: 0.01, safeRate: 0.03, emergencyMonths: 4}).verdict).toBe('conserver');
		expect(prepaymentAdvice({...base, annualRate: null, safeRate: 0.03, emergencyMonths: 4}).verdict).toBe('taux_inconnu');
		expect(prepaymentAdvice({...base, outstandingCents: 0, annualRate: 0.05, safeRate: 0.03, emergencyMonths: 4}).verdict).toBe('solde');
	});
});

describe('buildLoanSchedule', () => {
	it("décompose l'échéancier connu en capital amorti et intérêts, et prolonge jusqu'à extinction", () => {
		// 300 € au 10/11 (relevé) → 200 € au 10/12 (échéancier) à 0 % et 100 €/mois : 2 échéances projetées jusqu'à 0 €
		const summary = buildLoanSchedule({
			points: [
				{date: '2026-11-10', outstandingCents: 30_000, projection: false},
				{date: '2026-12-10', outstandingCents: 20_000, projection: true},
			],
			monthlyPaymentCents: 10_000,
			annualRate: 0,
			today: '2026-12-06',
		});
		expect(summary.initialCents).toBe(30_000);
		expect(summary.repaidCents).toBe(0);
		expect(summary.paidCount).toBe(1);
		expect(summary.remainingCount).toBe(3);
		expect(summary.rows.map((r) => [r.date, r.outstandingCents, r.principalCents, r.interestCents, r.status, r.source])).toEqual([
			['2026-11-10', 30_000, null, null, 'payee', 'releve'],
			['2026-12-10', 20_000, 10_000, 0, 'a_venir', 'echeancier'],
			['2027-01-10', 10_000, 10_000, 0, 'a_venir', 'projection'],
			['2027-02-10', 0, 10_000, 0, 'a_venir', 'projection'],
		]);
	});

	it('compte le capital remboursé et les intérêts sur un tableau complet jusqu’à zéro', () => {
		const summary = buildLoanSchedule({
			points: [
				{date: '2026-10-10', outstandingCents: 20_949, projection: true},
				{date: '2026-11-10', outstandingCents: 10_500, projection: true},
				{date: '2026-12-10', outstandingCents: 0, projection: true},
			],
			monthlyPaymentCents: 10_640,
			annualRate: 0.0151,
			today: '2026-11-15',
		});
		expect(summary.initialCents).toBe(20_949);
		expect(summary.repaidCents).toBe(10_449);
		expect(summary.paidCount).toBe(2);
		expect(summary.remainingCount).toBe(1);
		expect(summary.rows[1]).toMatchObject({principalCents: 10_449, interestCents: 191, paymentCents: 10_640, status: 'payee'});
		expect(summary.rows[2]).toMatchObject({outstandingCents: 0, principalCents: 10_500, status: 'a_venir', source: 'echeancier'});
	});
});
