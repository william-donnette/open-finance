import {categorizeOperation, isCardPaymentLabel, joinHolderNames, normalizeLabel} from './categorize';

const base = {details: null, holder: 'M JEAN PIERRE EXEMPLE', rules: []};

describe('categorizeOperation', () => {
	it('reconnaît un virement entre les comptes du titulaire', () => {
		expect(
			categorizeOperation({
				...base,
				label: 'VIR INST Jean Pierre Exemple',
				amountCents: -10000,
			}).type
		).toBe('virement_interne');
		expect(
			categorizeOperation({...base, label: 'VIREMENT M JEAN EXEMPLE', amountCents: 10000})
				.type
		).toBe('virement_interne');
		// Libellé tronqué : prénom entier suivi de l'initiale du nom
		expect(
			categorizeOperation({...base, label: 'Virement Incoming transfer from M JEAN E', amountCents: 30000}).type
		).toBe('virement_interne');
		// Vente de biens et remboursements : revenus distincts du salaire
		expect(categorizeOperation({...base, label: 'VIREMENT LBC France SAS', amountCents: 25000}).category?.name).toBe('Vente de biens');
		expect(categorizeOperation({...base, label: 'REMBOURSEMENT CPAM', amountCents: 2500}).category?.name).toBe('Remboursements');
		// Un seul mot du titulaire ne suffit pas (homonyme, membre de la famille)
		expect(
			categorizeOperation({...base, label: 'VIR INST PAUL EXEMPLE', amountCents: 2000}).type
		).toBe('revenu');
	});

	it('applique les règles standard selon le sens, puis les replis', () => {
		expect(
			categorizeOperation({...base, label: 'PRLV SEPA Free Telecom', amountCents: -3999})
				.category?.name
		).toBe('Internet');
		expect(
			categorizeOperation({...base, label: 'PRLV SEPA FREE MOBILE', amountCents: -499})
				.category?.name
		).toBe('Téléphonie');
		expect(
			categorizeOperation({
				...base,
				label: 'VIREMENT DDFIP HERAULT',
				details: 'LIBELLE:REMUNERATION DU 07/2026',
				amountCents: 199187,
			}).category?.name
		).toBe('Salaire');
		expect(
			categorizeOperation({
				...base,
				label: 'ECHEANCE PRET PERSONNEL 100726',
				amountCents: -10640,
			}).category?.group
		).toBe('remboursements');
		expect(categorizeOperation({...base, label: 'CB ARTISAN XYZ', amountCents: -1250})).toEqual(
			{type: 'depense', category: null, origin: 'aucune'}
		);
		expect(
			categorizeOperation({...base, label: 'VIR INST SAMUEL P', amountCents: 1900}).category
				?.name
		).toBe('Autres revenus');
		expect(categorizeOperation({...base, label: 'CB BOULANGERIE DU COIN', amountCents: -540}).category?.name).toBe('Alimentation');
		expect(categorizeOperation({...base, label: 'CB BOUCHERIE CENTRALE', amountCents: -2300}).category?.name).toBe('Alimentation');
		expect(categorizeOperation({...base, label: 'CB STATION LECLERC', amountCents: -6000}).category?.name).toBe('Transports');
		expect(categorizeOperation({...base, label: 'PRLV SEPA CARREFOUR BANQUE', amountCents: -11800}).category).toBeNull();
		expect(categorizeOperation({...base, label: 'CB OCAROLANS IRISH PUB', amountCents: -1400}).category?.name).toBe('Restaurants/Bar');
		expect(categorizeOperation({...base, label: 'CB BELLE DE MAI BAR', amountCents: -900}).category?.name).toBe('Restaurants/Bar');
		expect(categorizeOperation({...base, label: 'CB UBER EATS', amountCents: -2200}).category?.name).toBe('Restaurants/Bar');
	});

	it('donne priorité à la règle apprise la plus précise', () => {
		const rules = [
			{
				pattern: 'VIR INST CLAIRE',
				type: 'depense' as const,
				category: {name: 'Charges courantes', group: 'besoins' as const},
			},
			{
				pattern: 'CLAIRE',
				type: 'depense' as const,
				category: {name: 'Cadeaux', group: 'envies' as const},
			},
		];
		const result = categorizeOperation({
			...base,
			rules,
			label: 'VIR INST CLAIRE P',
			amountCents: -2500,
		});
		expect(result).toEqual({
			type: 'depense',
			category: {name: 'Charges courantes', group: 'besoins'},
			origin: 'regle_apprise',
		});
	});

	it('applique une règle créée depuis une clé de marchand sans les mots à chiffres', () => {
		const internet = {name: 'Internet', group: 'besoins' as const};
		const result = categorizeOperation({
			...base,
			rules: [{pattern: 'CB ET INTERNET', type: null, category: internet}],
			label: 'CB 1 ET 1 INTERNET 12/03/21',
			amountCents: -1999,
		});
		expect(result).toEqual({type: 'depense', category: internet, origin: 'regle_apprise'});
	});

	it('normalise accents et ponctuation', () => {
		expect(normalizeLabel('Électricité - Prélèvement n°12')).toBe(
			'ELECTRICITE PRELEVEMENT N 12'
		);
	});
	it('reconnaît Total Direct Énergie en électricité, les aides sociales et les OST en dividendes', () => {
		expect(
			categorizeOperation({
				...base,
				label: 'PRLV SEPA Total Direct Energie',
				amountCents: -9215,
			}).category?.name
		).toBe('Électricité');
		expect(
			categorizeOperation({
				...base,
				label: 'VIREMENT CAF DE L HERAULT',
				amountCents: 17474,
			}).category?.name
		).toBe('Aide sociale');
		expect(
			categorizeOperation({
				...base,
				label: 'VIREMENT DDFIP HERAULT',
				details: 'LIBELLE:BOURSE 08-2020 Donnett',
				amountCents: 10320,
			}).category?.name
		).toBe('Aide sociale');
		const ost = categorizeOperation({
			...base,
			label: 'PAI.AMOCPN 7 VIVENDI',
			amountCents: 1645,
		});
		expect(ost.type).toBe('dividende');
		expect(ost.category?.name).toBe('Revenus du patrimoine');
	});
});

describe('categorizeOperation — titres', () => {
	it('range les achats et ventes de titres hors dépenses et revenus', () => {
		const run = (label: string, amountCents: number) => categorizeOperation({label, details: null, amountCents, holder: null, rules: []});
		expect(run('Exécution Savings plan execution IE00B4L5Y983', -2_500).type).toBe('achat_titre');
		expect(run("Ordre d'achat Private Equity", -1_000).type).toBe('achat_titre');
		expect(run('ACHAT 2 MERCEDES-BENZ GRP', -13_022).type).toBe('achat_titre');
		expect(run('VENTE 7 VIVENDI', 1_745).type).toBe('vente_titre');
		expect(run('Rendement Cash Dividend for ISIN US0378331005', 12).type).toBe('dividende');
		expect(run('Intérêts Your interest payment', 9).type).toBe('interet');
	});

	it('reconnaît les ordres en anglais et les range dans des catégories dédiées', () => {
		const run = (label: string, amountCents: number) => categorizeOperation({label, details: null, amountCents, holder: null, rules: []});
		expect(run("Sell trade US0378331005 APPLE INC., quantity: 0.706679 · Exécution · d'ordre", 16_860)).toEqual({
			type: 'vente_titre',
			category: {name: 'Ventes de titres', group: 'epargne'},
			origin: 'regle_standard',
		});
		expect(run("Buy trade US88160R1014 TESLA INC. DL -,001, quantity: 0.0413 · Exécution · d'ordre", -1_000).category?.name).toBe('Achats de titres');
	});

	it('reconnaît les intérêts de livrets y compris abrégés, capitalisés ou citant le titulaire', () => {
		const run = (label: string, amountCents: number) =>
			categorizeOperation({label, details: null, amountCents, holder: 'M JEAN PIERRE EXEMPLE', rules: []});
		expect(run('INT. CRED. 2025', 14_250).type).toBe('interet');
		expect(run('INT NETS LIVRET A', 18_500).type).toBe('interet');
		expect(run('CAPITALISATION ANNUELLE 2025', 9_820).type).toBe('interet');
		expect(run('REMUNERATION LIVRET A', 5_400).type).toBe('interet');
		expect(run('VERSEMENT INTERETS M JEAN PIERRE EXEMPLE', 7_200).type).toBe('interet');
		// Des intérêts débiteurs (agios) ne sont jamais des intérêts gagnés
		expect(run('INTERETS DEBITEURS', -420).type).toBe('depense');
	});

	it('reconnaît les bonus de courtier : saveback, « cash reward », bonus sur placement', () => {
		const run = (label: string) => categorizeOperation({label, details: null, amountCents: 950, holder: null, rules: []}).type;
		expect(run('Bonus Your Saveback payment')).toBe('saveback');
		expect(run('Bonus Cash reward allocation')).toBe('saveback');
		expect(run('Bonus Bonus Private Markets 1%')).toBe('saveback');
		expect(run('Parrainage Remboursement de votre cadeau')).toBe('saveback');
	});

	it('reconnaît les virements vers livrets, enveloppes, plateformes d’investissement et établissements détenus', () => {
		const run = (label: string, amountCents: number, ownInstitutions: ReadonlyArray<string> = []) =>
			categorizeOperation({label, details: null, amountCents, holder: 'M JEAN PIERRE EXEMPLE', rules: [], ownInstitutions});
		expect(run('VIR SEPA TRADE REPUBLIC', -50_000).type).toBe('virement_interne');
		expect(run('CB TRADE REPUBLIC', -20_000).type).toBe('virement_interne');
		expect(run('VIR VERS LIVRET A', -30_000).type).toBe('virement_interne');
		expect(run('VERSEMENT PEA', -15_000).type).toBe('virement_interne');
		expect(run('VIREMENT INTERNE COMPTE A COMPTE', -10_000).type).toBe('virement_interne');
		// Initiale du prénom avant le nom : virement vers son propre compte ; « M » avant le nom reste une civilité
		expect(run('VIR SEPA J EXEMPLE', -10_000).type).toBe('virement_interne');
		expect(run('VIR SEPA M EXEMPLE', -10_000).type).not.toBe('virement_interne');
		expect(run('VIR INST FORTUNEO', -25_000, ['LCL', 'Fortuneo']).type).toBe('virement_interne');
		// Les frais bancaires d'un établissement détenu restent des dépenses (jamais virement interne)
		expect(run('PRLV FRAIS COTISATION CARTE FORTUNEO', -1_200, ['Fortuneo']).type).toBe('depense');
	});
});

describe('règles apprises et motifs génériques', () => {
	it('ignore une règle apprise sans marchand et ne prend plus « FREE » seul pour Internet', () => {
		const charges = {name: 'Charges et factures', group: 'besoins' as const};
		const rules = [
			{pattern: 'AVOIR', type: null, category: charges},
			{pattern: 'VIR SEPA', type: null, category: charges},
		];
		expect(categorizeOperation({...base, rules, label: "Avoir SCHWARTZ'S", amountCents: -2_150}).category).toBeNull();
		expect(categorizeOperation({...base, rules, holder: 'M WILLIAM DONNETTE', label: 'VIR SEPA M WILLIAM DONNETTE', amountCents: -75_000}).type).toBe('virement_interne');
		expect(categorizeOperation({...base, label: 'Avoir LISBON DUTY FREE', amountCents: -9_590}).category?.name).not.toBe('Internet');
		expect(categorizeOperation({...base, label: 'PRLV SEPA Free Telecom', amountCents: -5_757}).category?.name).toBe('Internet');
	});
});

describe('virements du titulaire', () => {
	const rules = [{pattern: 'VIR SEPA J EXEMPLE', type: null, category: {name: 'Charges et factures', group: 'besoins' as const}}];
	const holder = joinHolderNames('M JEAN PIERRE EXEMPLE', 'Jean Exemple');

	it('priment sur une règle apprise qui en ferait une dépense', () => {
		expect(categorizeOperation({label: 'VIR SEPA J EXEMPLE', details: null, amountCents: -30_000, holder, rules}).type).toBe('virement_interne');
	});

	it('laissent les frais de virement en dépense', () => {
		const result = categorizeOperation({label: 'FRAIS VIR INST J EXEMPLE', details: null, amountCents: -100, holder, rules: []});
		expect(result.type).toBe('depense');
	});

	it('réunissent le titulaire du document et le nom du profil', () => {
		expect(joinHolderNames(null, ' Jean Exemple ')).toBe('Jean Exemple');
		expect(joinHolderNames(null, '')).toBeNull();
	});

	it('distingue les virements internes BoursoBank des virements vers un tiers et ignore le pied de page légal', () => {
		const fullHolder = 'Jean Exemple';
		// Nom coupé sur 2 lignes (émetteur ET destinataire = titulaire)
		expect(
			categorizeOperation({
				label: 'VIR Virement de Monsieur JEAN EX',
				details: 'EMPLE · EXEMPLE JEAN',
				amountCents: 5_000,
				holder: fullHolder,
				rules: [],
			}).type
		).toBe('virement_interne');
		// Émetteur tronqué + destinataire titulaire
		expect(
			categorizeOperation({
				label: 'VIR Virement de Monsieur JEAN EXEMP',
				details: 'M EXEMPLE JEAN · Réf : SCT123',
				amountCents: -6_500,
				holder: fullHolder,
				rules: [],
			}).type
		).toBe('virement_interne');
		// Ouverture de compte au nom du titulaire
		expect(
			categorizeOperation({
				label: 'VIR VIREMENT CREATION COMPTE',
				details: 'M EXEMPLE JEAN · Réf : SCT123',
				amountCents: -1_000,
				holder: fullHolder,
				rules: [],
			}).type
		).toBe('virement_interne');
		// Virement sortant avec nom du titulaire en émetteur mais un tiers en destinataire : reste une dépense
		expect(
			categorizeOperation({
				label: 'VIR Virement de JEAN EXEMPLE',
				details: 'MLLE LAURA LARSON · Réf : SCT123',
				amountCents: -7_700,
				holder: fullHolder,
				rules: [],
			}).type
		).toBe('depense');
		expect(
			categorizeOperation({
				label: 'VIR Virement de JEAN EXEMPLE rembou',
				details: 'M CLAUDEZ A OU MLLE EXEMPLE · Réf : SCT123',
				amountCents: -1_300,
				holder: fullHolder,
				rules: [],
			}).type
		).toBe('depense');
		// Pied de page « A défaut d'observation… » ignoré : ne déclenche pas Pertes en capital
		const footerResult = categorizeOperation({
			label: 'VIR INST VIANDIER VIRGINIE',
			details: "Virement de Monsieur JEAN EXEMP · A défaut d'observation dans ce délai, nous considérons votre silence comme une approbation tacite des comptes.",
			amountCents: -5_000,
			holder: fullHolder,
			rules: [],
		});
		expect(footerResult.type).toBe('depense');
		expect(footerResult.category).toBeNull();
	});
});

describe('isCardPaymentLabel', () => {
	it('reconnaît les paiements par carte, jamais un virement', () => {
		expect(isCardPaymentLabel('CB CARREFOUR 12/11')).toBe(true);
		expect(isCardPaymentLabel('Avoir STANCER*AMICALE DES PER')).toBe(true);
		expect(isCardPaymentLabel('VIR INST M TRISTAN REAMOT')).toBe(false);
		expect(isCardPaymentLabel('PRLV SEPA FREE TELECOM')).toBe(false);
	});
});
