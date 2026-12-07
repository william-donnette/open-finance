import type {ExtractedTransaction, StatementExtraction} from '@core/documents/extraction';
import {controlStatement} from './statement-control';

const tx = (line: number, date: string, amountCents: number): ExtractedTransaction => ({date, valueDate: date, label: `Opération ${line}`, details: null, amountCents, page: 1, line});

const statement = (overrides: Partial<StatementExtraction> = {}): StatementExtraction => ({
	kind: 'releve',
	documentType: 'releve_compte',
	institution: 'Banque test',
	account: {iban: null, number: '123', label: null, holder: null},
	currency: 'EUR',
	periodStart: '2026-07-01',
	periodEnd: '2026-07-31',
	// 951,10 − 553,54 + 19,00 + 1 991,87 − 1 000,00 = 1 408,43
	openingBalanceCents: 95110,
	closingBalanceCents: 140843,
	printedDebitCents: 155354,
	printedCreditCents: 201087,
	transactions: [tx(1, '2026-06-30', -55354), tx(2, '2026-07-04', 1900), tx(3, '2026-07-29', 199187), tx(4, '2026-07-30', -100000)],
	...overrides,
});

describe('controlStatement', () => {
	it('vérifie un relevé dont soldes et totaux concordent au centime', () => {
		const control = controlStatement(statement());
		expect(control.status).toBe('verifie');
		expect(control.gapCents).toBe(0);
		expect(control.checks.map((check) => check.code)).toEqual(['soldes', 'total_debits', 'total_credits', 'periode']);
	});

	it("signale l'écart quand une opération manque", () => {
		const base = statement();
		const control = controlStatement({...base, transactions: base.transactions.slice(0, 3)});
		expect(control.status).toBe('ecart');
		// Il manque le débit de 1 000 € : le solde recalculé dépasse de 1 000 € le solde imprimé
		expect(control.gapCents).toBe(-100000);
		expect(control.checks.find((check) => check.code === 'total_debits')?.ok).toBe(false);
	});

	it("refuse une opération après la fin de période et ne contrôle pas un relevé sans soldes", () => {
		expect(controlStatement(statement({transactions: [...statement().transactions, tx(5, '2026-08-02', 0)]})).status).toBe('ecart');
		expect(controlStatement(statement({openingBalanceCents: null})).status).toBe('non_controlable');
	});
});

describe('controlStatement — solde courant', () => {
	it('vérifie chaque solde imprimé après opération', () => {
		const base = {kind: 'releve', documentType: 'releve_compte', institution: 'Banque', currency: 'EUR', periodStart: '2026-01-01', periodEnd: '2026-01-31', account: {iban: null, number: null, label: null, holder: null}, printedDebitCents: null, printedCreditCents: null} as const;
		const op = (amountCents: number, balanceAfterCents: number, line: number) => ({date: '2026-01-10', valueDate: null, label: 'Op', details: null, amountCents, page: 1, line, balanceAfterCents});
		// 100,00 € + 34,00 € = 134,00 € ; − 2,98 € = 131,02 €
		const ok = controlStatement({...base, openingBalanceCents: 10_000, closingBalanceCents: 13_102, transactions: [op(3_400, 13_400, 1), op(-298, 13_102, 2)]});
		expect(ok.checks.find((check) => check.code === 'soldes_courants')?.ok).toBe(true);
		const ko = controlStatement({...base, openingBalanceCents: 10_000, closingBalanceCents: 13_102, transactions: [op(3_400, 13_300, 1), op(-198, 13_102, 2)]});
		expect(ko.checks.find((check) => check.code === 'soldes_courants')).toEqual({code: 'soldes_courants', ok: false, expectedCents: 13_300, computedCents: 13_400});
	});
});
