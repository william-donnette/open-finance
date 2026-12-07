import {reconcileBalances, reconciliationTolerance} from './reconciliation';

const excel = (date: string, valueCents: number) => ({date, valueCents, startOfDay: true});

describe('reconciliationTolerance', () => {
	it('vaut 5 % du plus grand solde, avec un minimum de 1 €', () => {
		expect(reconciliationTolerance(158373, 146360)).toBe(7919);
		expect(reconciliationTolerance(106, 0)).toBe(100);
	});
});

describe('reconcileBalances', () => {
	it("ne signale rien quand les transactions expliquent la variation (opérations du jour exclues d'un solde de début de journée)", () => {
		// 31/08 : 1 463,60 € ; septembre : +28,00 − 100,00 ; le 01/10 : +14,91 (compté dans l'intervalle suivant)
		const anomalies = reconcileBalances({
			points: [excel('2026-09-01', 146360), excel('2026-10-01', 139160)],
			transactions: [
				{date: '2026-09-01', amountCents: 2800},
				{date: '2026-09-02', amountCents: -10000},
				{date: '2026-10-01', amountCents: 1491},
			],
		});
		expect(anomalies).toEqual([]);
	});

	it('désigne le solde intermédiaire erroné quand les écarts avant et après se compensent', () => {
		// Le solde du 01/11 est saisi 2 016 € trop haut : +2 016 puis −2 016
		const anomalies = reconcileBalances({
			points: [excel('2025-10-01', 159651), excel('2025-11-01', 390788), excel('2025-12-01', 118828)],
			transactions: [
				{date: '2025-10-15', amountCents: 29537},
				{date: '2025-11-10', amountCents: -70360},
			],
		});
		// 390788 − 159651 − 29537 = 201600 ; 118828 − 390788 + 70360 = −201600
		expect(anomalies).toEqual([{kind: 'solde_errone', date: '2025-11-01', errorCents: 201600}]);
	});

	it("signale un écart de période qui n'est pas compensé, et intègre les intérêts saisis du mois", () => {
		const anomalies = reconcileBalances({
			points: [excel('2026-07-01', 61530), excel('2026-08-01', 101530), excel('2026-09-01', 101530)],
			transactions: [],
			// Intérêts d'août (colonne datée du 01/09) : 0 ; aucun virement enregistré pour les 400 € de juillet
			gains: [{month: '2026-09', gainCents: 0}],
		});
		expect(anomalies).toEqual([{kind: 'ecart_periode', from: '2026-07-01', to: '2026-08-01', gapCents: 40000}]);
	});

	it('compte les gains saisis comme des flux et applique la convention de fin de journée aux soldes API', () => {
		const anomalies = reconcileBalances({
			points: [
				{date: '2026-09-30', valueCents: 40000, startOfDay: false},
				{date: '2026-10-31', valueCents: 41550, startOfDay: false},
			],
			transactions: [{date: '2026-10-31', amountCents: 0}],
			gains: [{month: '2026-10', gainCents: 1550}],
		});
		expect(anomalies).toEqual([]);
	});
});
