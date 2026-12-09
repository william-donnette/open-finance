import {
	applyAutoSavingsPlan,
	comparePlanToActual,
	computeGroupSplit,
	computeMonthlyBudget,
	budgetRoleOf,
	monthFlowsByRole,
	monthSavingsFlows,
	computeSavingsCapacity,
	rollingAverage,
} from './budget';

describe('computeMonthlyBudget', () => {
	it('calcule le taux d’épargne hors virements internes et achats de titres', () => {
		const budget = computeMonthlyBudget(
			[
				{date: '2026-10-01', amountCents: 200_000, type: 'revenu', categoryId: null},
				{date: '2026-10-05', amountCents: -140_000, type: 'depense', categoryId: 1},
				{date: '2026-10-06', amountCents: -10_000, type: 'frais', categoryId: 2},
				{date: '2026-10-07', amountCents: -50_000, type: 'virement_interne', categoryId: null},
				{date: '2026-10-08', amountCents: -30_000, type: 'achat_titre', categoryId: null},
				{date: '2026-10-09', amountCents: -45_000, type: 'projet', categoryId: 1},
				{date: '2026-11-01', amountCents: 999_999, type: 'revenu', categoryId: null},
			],
			'2026-10'
		);
		expect(budget.incomeCents).toBe(200_000);
		expect(budget.expensesCents).toBe(195_000);
		expect(budget.savingsCents).toBe(5_000);
		expect(budget.savingsRate).toBe(0.025);
	});

	it('exclut des dépenses les sorties classées dans une catégorie du groupe épargne', () => {
		const budget = computeMonthlyBudget(
			[
				{date: '2026-10-01', amountCents: 300_000, type: 'revenu', categoryId: 10},
				{date: '2026-10-05', amountCents: -120_000, type: 'depense', categoryId: 1},
				{date: '2026-10-10', amountCents: -60_000, type: 'depense', categoryId: 9},
				{date: '2026-10-12', amountCents: -40_000, type: 'virement_interne', categoryId: null},
			],
			'2026-10',
			new Set([9])
		);
		expect(budget.incomeCents).toBe(300_000);
		expect(budget.expensesCents).toBe(120_000);
		expect(budget.savingsCents).toBe(180_000);
		expect(budget.savingsRate).toBe(0.6);
	});
});

describe('computeSavingsCapacity', () => {
	it('reproduit la ligne 2022-01 de la feuille Budget (capacité 145,33 €, taux 14,42 %)', () => {
		const capacity = computeSavingsCapacity({
			month: '2022-01',
			salaryCents: 100_763,
			outflowsCents: -223_657,
			inflowsCents: 227_550,
			savedCents: 0,
			repaidCents: 10_640,
		});
		expect(capacity.balanceCents).toBe(3_893);
		expect(capacity.capacityCents).toBe(14_533);
		expect(capacity.rate).toBeCloseTo(0.1442295287, 3);
	});
});

describe('computeGroupSplit', () => {
	it('compare la répartition à la référence 50/30/20', () => {
		const split = computeGroupSplit({
			amounts: [
				{categoryId: 1, group: 'besoins', amountCents: 80_000},
				{categoryId: 2, group: 'remboursements', amountCents: 20_000},
				{categoryId: 3, group: 'envies', amountCents: 50_000},
				{categoryId: 4, group: 'epargne', amountCents: 50_000},
			],
			incomeCents: 200_000,
		});
		expect(split.besoins.share).toBe(0.5);
		expect(split.envies.share).toBe(0.25);
		expect(split.epargne.share).toBe(0.25);
		expect(split.envies.reference).toBe(0.3);
	});
});

describe('comparePlanToActual et rollingAverage', () => {
	it('inclut les catégories dépensées sans budget', () => {
		const lines = comparePlanToActual([{categoryId: 1, plannedCents: 30_000}], [
			{categoryId: 1, amountCents: 41_189},
			{categoryId: 2, amountCents: 1_000},
		]);
		expect(lines.find((l) => l.categoryId === 1)?.gapCents).toBe(11_189);
		expect(lines.find((l) => l.categoryId === 2)?.consumption).toBeNull();
	});

	it('garde à zéro les catégories sans budget ni dépense', () => {
		const lines = comparePlanToActual([{categoryId: 1, plannedCents: 30_000}], [], [1, 3]);
		expect(lines).toHaveLength(2);
		expect(lines.find((l) => l.categoryId === 3)).toEqual({categoryId: 3, plannedCents: 0, actualCents: 0, gapCents: 0, consumption: null});
	});

	it('moyenne les n derniers mois disponibles', () => {
		const series = [
			{month: '2026-07', valueCents: 100},
			{month: '2026-08', valueCents: 200},
			{month: '2026-09', valueCents: 300},
			{month: '2026-10', valueCents: 400},
		];
		expect(rollingAverage(series, '2026-10', 3)).toBe(300);
		expect(rollingAverage(series, '2026-08', 12)).toBe(150);
		expect(rollingAverage([], '2026-08', 3)).toBeNull();
	});
});

describe('computeMonthlyBudget — gains reçus', () => {
	it('compte saveback, intérêts et dividendes dans les revenus', () => {
		const budget = computeMonthlyBudget(
			[
				{date: '2026-11-01', amountCents: 200_000, type: 'revenu', categoryId: null},
				{date: '2026-11-01', amountCents: 792, type: 'saveback', categoryId: null},
				{date: '2026-11-02', amountCents: 300, type: 'interet', categoryId: null},
				{date: '2026-11-03', amountCents: 108, type: 'dividende', categoryId: null},
				{date: '2026-11-05', amountCents: -100_000, type: 'depense', categoryId: 1},
			],
			'2026-11'
		);
		expect(budget.incomeCents).toBe(201_200);
		expect(budget.savingsCents).toBe(101_200);
	});
});

describe('budgetRoleOf', () => {
	it('dit comment chaque opération est comptée', () => {
		expect(budgetRoleOf('depense', 'besoins')).toBe('depense');
		expect(budgetRoleOf('depense', 'epargne')).toBe('epargne');
		expect(budgetRoleOf('saveback', 'revenus')).toBe('gain');
		expect(budgetRoleOf('revenu', null)).toBe('revenu');
		expect(budgetRoleOf('virement_interne', null)).toBe('virement');
		expect(budgetRoleOf('achat_titre', 'epargne')).toBe('epargne');
		expect(budgetRoleOf('vente_titre', 'epargne')).toBe('epargne');
		expect(budgetRoleOf('versement', null)).toBe('epargne');
		expect(budgetRoleOf('retrait', null)).toBe('epargne');
		expect(budgetRoleOf('projet', 'envies')).toBe('depense');
	});
});

describe('monthFlowsByRole', () => {
	it('ventile toutes les entrées et sorties du mois par rôle', () => {
		const flows = monthFlowsByRole(
			[
				{date: '2026-11-01', amountCents: 200_000, type: 'revenu', categoryId: null},
				{date: '2026-11-02', amountCents: 792, type: 'saveback', categoryId: null},
				{date: '2026-11-03', amountCents: -50_000, type: 'depense', categoryId: 1},
				{date: '2026-11-03', amountCents: 2_000, type: 'depense', categoryId: 1},
				{date: '2026-11-04', amountCents: -30_000, type: 'depense', categoryId: 9},
				{date: '2026-11-05', amountCents: -40_000, type: 'virement_interne', categoryId: null},
				{date: '2026-11-06', amountCents: -10_000, type: 'achat_titre', categoryId: null},
				{date: '2026-11-07', amountCents: 5_000, type: 'vente_titre', categoryId: null},
				{date: '2026-10-31', amountCents: -99_999, type: 'depense', categoryId: 1},
			],
			'2026-11',
			(id) => (id === 9 ? 'epargne' : id === 1 ? 'besoins' : null)
		);
		expect(flows.revenu).toEqual({inCents: 200_000, outCents: 0});
		expect(flows.gain).toEqual({inCents: 792, outCents: 0});
		// Un remboursement reçu reste une entrée du côté des dépenses
		expect(flows.depense).toEqual({inCents: 2_000, outCents: 50_000});
		// Achat de titre = sortie vers l'épargne (outCents) ; vente de titre = retrait d'épargne (inCents)
		expect(flows.epargne).toEqual({inCents: 5_000, outCents: 40_000});
		expect(flows.virement).toEqual({inCents: 0, outCents: 40_000});
	});
});

describe('monthSavingsFlows', () => {
	it("mesure entrées, sorties et épargne nette sans double-compter les virements entre compte courant et livret", () => {
		// Compte 1 = courant, Compte 2 = livret, catégorie 9 = Épargne
		const result = monthSavingsFlows({
			month: '2026-10',
			currentAccountIds: new Set([1]),
			savingsAccountIds: new Set([2]),
			savingsCategoryIds: new Set([9]),
			transactions: [
				// Virement 1 000 € courant → livret : compté une seule fois (côté livret)
				{accountId: 1, date: '2026-10-05', amountCents: -100_000, type: 'virement_interne', categoryId: null},
				{accountId: 2, date: '2026-10-05', amountCents: 100_000, type: 'virement_interne', categoryId: null},
				// Retrait 300 € du livret
				{accountId: 2, date: '2026-10-12', amountCents: -30_000, type: 'virement_interne', categoryId: null},
				// Intérêts sur livret : gain reçu, pas un versement d'épargne
				{accountId: 2, date: '2026-10-31', amountCents: 2_500, type: 'interet', categoryId: null},
				// Achat 200 € et vente 50 € de titres depuis le compte espèces
				{accountId: 1, date: '2026-10-15', amountCents: -20_000, type: 'achat_titre', categoryId: null},
				{accountId: 1, date: '2026-10-20', amountCents: 5_000, type: 'vente_titre', categoryId: null},
				// Versement vers une plateforme externe catégorisé en Épargne
				{accountId: 1, date: '2026-10-22', amountCents: -10_000, type: 'depense', categoryId: 9},
			],
		});
		// Entrées : 1 000 + 200 + 100 = 1 300 € ; sorties : 300 + 50 = 350 € ; net : +950 €
		expect(result).toEqual({inCents: 130_000, outCents: 35_000, netCents: 95_000});
	});
});

describe('applyAutoSavingsPlan', () => {
	it('remplit automatiquement la catégorie Épargne avec le reste du budget (borné à 0)', () => {
		const updated = applyAutoSavingsPlan([
			{categoryId: 1, group: 'revenus', categoryName: 'Salaire', plannedCents: 300_000},
			{categoryId: 2, group: 'besoins', categoryName: 'Loyer', plannedCents: 120_000},
			{categoryId: 3, group: 'epargne', categoryName: 'Investissements', plannedCents: 30_000},
			{categoryId: 4, group: 'epargne', categoryName: 'Épargne', plannedCents: 0},
		]);
		expect(updated.find((l) => l.categoryId === 4)?.plannedCents).toBe(150_000);

		const deficit = applyAutoSavingsPlan(updated, 200_000);
		expect(deficit.find((l) => l.categoryId === 4)?.plannedCents).toBe(0);
	});
});
