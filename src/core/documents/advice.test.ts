import {adviseDocuments, type DocumentAdviceInput} from './advice';

const input = (overrides: Partial<DocumentAdviceInput> = {}): DocumentAdviceInput => ({
	accounts: [],
	documents: [
		{type: 'fiche_paie', date: '2026-11-30'},
		{type: 'avis_impot', date: '2026-08-15'},
	],
	loans: [],
	netMonthlyIncomeKnown: true,
	today: '2026-12',
	...overrides,
});

const account = (
	id: number,
	assetClass: DocumentAdviceInput['accounts'][number]['assetClass'],
	extra: Partial<DocumentAdviceInput['accounts'][number]> = {}
) => ({
	id,
	name: `Compte ${id}`,
	assetClass,
	manual: false,
	estimated: false,
	documentCount: 3,
	missingMonths: [],
	...extra,
});

describe('adviseDocuments', () => {
	it('ne conseille rien quand tout est couvert et récent', () => {
		expect(adviseDocuments(input())).toEqual([]);
	});

	it('réclame les relevés manquants (haute priorité si le dernier mois écoulé manque) et le premier relevé d’un compte vide', () => {
		const advices = adviseDocuments(
			input({
				accounts: [
					account(1, 'comptes_courants', {missingMonths: ['2026-01']}),
					account(2, 'comptes_courants', {missingMonths: ['2026-11']}),
					account(3, 'livrets', {documentCount: 0}),
					account(4, 'vehicules', {estimated: true, documentCount: 0}),
					account(5, 'comptes_courants', {manual: true, documentCount: 0}),
				],
			})
		);
		expect(
			advices.map((advice) => [
				advice.kind,
				advice.accountId,
				advice.priority,
				advice.documentType,
			])
		).toEqual([
			['releves_manquants', 2, 'haute', 'releve_compte'],
			['aucun_releve', 3, 'haute', 'releve_epargne'],
			['releves_manquants', 1, 'moyenne', 'releve_compte'],
		]);
	});

	it('demande avis d’impôt de plus de 15 mois, fiche de paie si revenu inconnu, justificatif de crédit', () => {
		const advices = adviseDocuments(
			input({
				documents: [{type: 'avis_impot', date: '2025-08-15'}],
				netMonthlyIncomeKnown: false,
				loans: [
					{id: 1, name: 'Prêt immo', documented: false},
					{id: 2, name: 'PPE', documented: true},
				],
			})
		);
		expect(advices.map((advice) => [advice.kind, advice.subject, advice.year])).toEqual([
			['pret', 'Prêt immo', null],
			['fiche_paie', null, null],
			['avis_impot', null, 2026],
		]);
	});

	it('demande le bilan annuel des placements et des relevés d’épargne si seuls des comptes courants sont documentés', () => {
		const withInvestments = adviseDocuments(
			input({
				accounts: [
					account(1, 'comptes_courants'),
					account(2, 'etfs', {manual: true, documentCount: 0}),
				],
			})
		);
		expect(withInvestments.map((advice) => [advice.kind, advice.year])).toEqual([
			['bilan_annuel', 2025],
			['releves_epargne_titres', null],
		]);
		const withAnnual = adviseDocuments(
			input({
				accounts: [
					account(1, 'comptes_courants'),
					account(2, 'etfs', {manual: true, documentCount: 0}),
				],
				documents: [
					...input().documents,
					{type: 'bilan_annuel', date: '2026-03-01'},
					{type: 'releve_titres', date: '2026-10-31'},
				],
			})
		);
		expect(withAnnual).toEqual([]);
	});
});
