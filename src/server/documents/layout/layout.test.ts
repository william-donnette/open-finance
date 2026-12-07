import {controlBalance, controlStatement} from '@core/metrics/statement-control';
import type {PdfLine, PdfPage} from '@server/documents/pdf-text';
import ExcelJS from 'exceljs';
import {readLayout} from './index';
import {readSpreadsheet} from './spreadsheet';
import {isValidIban, isValidIsin} from './tokens';

const WIDTH_PER_CHAR = 5;
/** Ligne synthétique : morceaux `[x, texte]`, bord droit estimé à 5 points par caractère. */
const line = (y: number, ...items: Array<[number, string]>): PdfLine => ({
	y,
	items: items.map(([x, text]) => ({x, endX: x + text.length * WIDTH_PER_CHAR, text})),
	text: items.map(([, text]) => text).join(' '),
});

const extractionOf = (pages: Array<PdfPage>) => {
	const reading = readLayout(pages);
	if (reading?.kind !== 'extraction') {
		throw new Error('Lecture attendue');
	}
	return reading.extraction;
};

describe('lecteur unique — relevé à colonnes Débit / Crédit', () => {
	const pages: Array<PdfPage> = [
		{
			number: 1,
			lines: [
				line(798, [132, 'RELEVE DE COMPTE']),
				line(767, [385, 'du 01.01.2027 au 31.01.2027 - N° 1']),
				line(731, [39, 'CREDIT LYONNAIS']),
				line(671, [39, '-------'], [97, 'Titulaire du compte'], [180, '-------']),
				line(659, [39, 'M JEAN EXEMPLE']),
				line(563, [45, 'IBAN : FR12 3000 2000 0000 0012 3456 A78']),
				line(232, [42, 'DATE'], [197, 'LIBELLE'], [365, 'VALEUR'], [433, 'DEBIT'], [504, 'CREDIT']),
				line(208, [42, '31.12'], [286, 'ANCIEN SOLDE'], [531, '100,00']),
				line(184, [43, '31.12'], [75, 'PRLV SEPA FOURNISSEUR'], [366, '31.12.26'], [448, '20,00']),
				line(173, [81, 'LIBELLE:Facture décembre']),
				line(37, [524, 'Page 1 / 2']),
			],
		},
		{
			number: 2,
			lines: [
				line(731, [39, 'Indicatif :'], [77, '607'], [138, 'Compte : 123456 A']),
				line(671, [42, 'DATE'], [197, 'LIBELLE'], [365, 'VALEUR'], [433, 'DEBIT'], [504, 'CREDIT']),
				line(635, [43, '15.01'], [75, 'VIREMENT EMPLOYEUR'], [366, '15.01.27'], [516, '1 500,00']),
				line(623, [81, 'LIBELLE:SALAIRE JANVIER']),
				line(599, [43, '20.01'], [75, 'CB BOULANGERIE'], [366, '20.01.27'], [463, '4,50']),
				line(336, [317, 'TOTAUX'], [448, '24,50'], [516, '1 600,00']),
				line(312, [42, '31.01'], [273, 'SOLDE EN EUROS'], [516, '1 575,50']),
				line(265, [36, 'Total des frais facturés'], [448, '0,00']),
			],
		},
	];

	it('lit période, compte, soldes, totaux et opérations avec leur sens et leurs détails', () => {
		const statement = extractionOf(pages);
		if (statement.kind !== 'releve') {
			throw new Error('Relevé attendu');
		}
		expect(statement).toMatchObject({institution: 'LCL', periodStart: '2027-01-01', periodEnd: '2027-01-31'});
		expect(statement.account).toMatchObject({iban: 'FR1230002000000000123456A78', number: '123456A', holder: 'M JEAN EXEMPLE'});
		expect(statement.openingBalanceCents).toBe(10_000);
		expect(statement.closingBalanceCents).toBe(157_550);
		// TOTAUX imprimés 24,50 / 1 600,00 : l'ancien solde (100,00 au crédit) est retiré des crédits
		expect(statement.printedDebitCents).toBe(2_450);
		expect(statement.printedCreditCents).toBe(150_000);
		expect(statement.transactions.map((t) => [t.date, t.amountCents, t.label, t.details, t.page])).toEqual([
			['2026-12-31', -2_000, 'PRLV SEPA FOURNISSEUR', 'LIBELLE:Facture décembre', 1],
			['2027-01-15', 150_000, 'VIREMENT EMPLOYEUR', 'LIBELLE:SALAIRE JANVIER', 2],
			['2027-01-20', -450, 'CB BOULANGERIE', null, 2],
		]);
		expect(controlStatement(statement).status).toBe('verifie');
	});

	it('ignore un bloc RIB/TAEG en haut de page, lit SOLDE AU et un nouveau solde décalé verticalement', () => {
		const statement = extractionOf([
			{
				number: 1,
				lines: [
					line(800, [280, 'Extrait de votre compte en EUR']),
					line(770, [280, 'BOURSOBANK']),
					line(580, [33, 'Date'], [80, 'N° de RIB'], [388, 'Montant DA*'], [454, 'TAEG*']),
					line(560, [35, '28/02/2026'], [260, 'du 31/01/2026 au 27/02/2026'], [404, '100,00 ¤'], [462, '0,000000 %']),
					line(540, [43, 'B.I.C.'], [78, 'BOUSFRPPXXX'], [180, 'I.B.A.N.'], [233, 'FR76 4061 8803 3800 0403 9500 935']),
					line(434, [46, 'Date']),
					line(427, [95, 'Libellé'], [381, 'Valeur'], [442, 'Débit'], [506, 'Crédit']),
					line(421, [46, 'opération']),
					line(405, [327, 'SOLDE AU :'], [375, '30/01/2026'], [530, '10,00']),
					line(370, [46, '16/02/2026 VIR depuis COMPTE SUR LIVRET'], [376, '16/02/2026'], [520, '50,00']),
					line(355, [46, '17/02/2026 CARTE'], [376, '17/02/2026'], [450, '15,00']),
					line(144, [521, '45,00']),
					line(141, [145, 'Nouveau solde en EUR :']),
				],
			},
		]);
		if (statement.kind !== 'releve') {
			throw new Error('Relevé attendu');
		}
		expect(statement.institution).toBe('BoursoBank');
		expect(statement.documentType).toBe('releve_compte');
		expect(statement.account.iban).toBe('FR7640618803380004039500935');
		expect(statement.periodStart).toBe('2026-01-31');
		expect(statement.periodEnd).toBe('2026-02-27');
		expect(statement.openingBalanceCents).toBe(1_000);
		expect(statement.closingBalanceCents).toBe(4_500);
		expect(statement.transactions.map((t) => [t.label, t.amountCents])).toEqual([
			['VIR depuis COMPTE SUR LIVRET', 5_000],
			['CARTE', -1_500],
		]);
		expect(controlStatement(statement).status).toBe('verifie');
	});
});

describe('lecteur unique — relevé Entrée / Sortie / Solde aux dates éclatées', () => {
	const pages: Array<PdfPage> = [
		{
			number: 1,
			lines: [
				line(800, [74, 'BANQUE EN LIGNE'], [387, 'DATE'], [430, '01 janv. 2027 - 31 janv. 2027']),
				line(780, [161, 'SOLDE DÉBUT DE PÉRIODE'], [271, "ENTRÉE D'ARGENT"], [349, "SORTIE D'ARGENT"], [462, 'SOLDE FIN DE PÉRIODE']),
				line(770, [74, 'Compte courant'], [161, '10,00 €'], [271, '34,00 €'], [349, '2,98 €'], [491, '41,02 €']),
				line(740, [415, 'ENTRÉE'], [450, 'SORTIE']),
				line(730, [74, 'DATE'], [102, 'TYPE'], [141, 'DESCRIPTION'], [502, 'SOLDE']),
				line(720, [415, "D'ARGENT"], [450, "D'ARGENT"]),
				line(710, [74, '13']),
				line(700, [74, 'janv.'], [102, 'Virement'], [141, 'Apple Pay Top up'], [415, '34,00 €'], [494, '44,00 €']),
				line(690, [74, '2027']),
				line(680, [74, '16'], [102, 'Exécution']),
				line(670, [74, 'janv.'], [141, 'Achat direct XF000BTC0017'], [450, '2,98 €'], [494, '41,02 €']),
				line(660, [102, "d'ordre"]),
				line(650, [74, '2027']),
				line(600, [74, 'APERÇU DU SOLDE']),
				line(590, [74, 'FONDS MONÉTAIRE'], [200, 'ISIN'], [300, 'QUANTITÉ'], [400, 'VALEUR']),
				line(580, [74, 'LU0000000000'], [415, '0,00'], [450, '1,00'], [494, '0,00']),
			],
		},
	];

	it('assemble jour, mois et année sur plusieurs lignes et contrôle le solde courant', () => {
		const statement = extractionOf(pages);
		if (statement.kind !== 'releve') {
			throw new Error('Relevé attendu');
		}
		expect(statement.transactions.map((t) => [t.date, t.amountCents, t.balanceAfterCents])).toEqual([
			['2027-01-13', 3_400, 4_400],
			['2027-01-16', -298, 4_102],
		]);
		expect(statement).toMatchObject({openingBalanceCents: 1_000, closingBalanceCents: 4_102, printedCreditCents: 3_400, printedDebitCents: 298});
		const control = controlStatement(statement);
		expect(control.status).toBe('verifie');
		expect(control.checks.map((check) => check.code)).toContain('soldes_courants');
	});
});

describe('lecteur unique — portefeuille', () => {
	const pages: Array<PdfPage> = [
		{
			number: 1,
			lines: [
				line(800, [40, 'ÉVALUATION DE PORTEFEUILLE'], [300, 'M JEAN EXEMPLE']),
				line(790, [40, 'Au 30 septembre 2027']),
				line(780, [40, 'VOTRE COMPTE PEA N° 012345678901']),
				line(760, [40, 'Valeur'], [150, 'Code Valeur'], [230, 'Quantité'], [440, 'revient']),
				line(750, [40, 'Actions France']),
				line(740, [40, 'AIR LIQUIDE'], [150, 'FR0000120073'], [230, '2'], [270, '150,00'], [310, '30/09/27'], [350, '300,00'], [400, '24,00'], [440, '120,0000'], [500, '60,00']),
				line(730, [40, 'ISHARES CORE MSCI WORLD ETF'], [150, 'IE00B4L5Y983'], [230, '10'], [270, '95,05'], [310, '30/09/27'], [350, '950,50'], [400, '76,00'], [440, '90,0000'], [500, '50,50']),
				line(725, [40, 'SS SPDR S&P 500 UCITS ETF'], [150, 'IE00B6YX5C33'], [230, '0,011648'], [270, '686,81'], [350, '8,00']),
				line(720, [40, 'Total portefeuille au 30 septembre 2027'], [350, '1 258,50 100,00'], [500, '110,50']),
				line(700, [40, 'Le plafond des versements est de 150 000€ sur le PEA-PME.']),
			],
		},
	];

	it('lit chaque position (quantité × cours = valeur), son prix de revient et le total', () => {
		const extraction = extractionOf(pages);
		if (extraction.kind !== 'solde') {
			throw new Error('Valeur attendue');
		}
		expect(extraction).toMatchObject({documentType: 'releve_titres', date: '2027-09-30', balanceCents: 125_850});
		expect(extraction.account).toMatchObject({number: '012345678901', label: 'PEA'});
		expect(extraction.positions).toEqual([
			{name: 'AIR LIQUIDE', isin: 'FR0000120073', symbol: null, kind: 'action', quantity: 2, unitPrice: 150, valueCents: 30_000, unitCost: 120},
			{name: 'ISHARES CORE MSCI WORLD ETF', isin: 'IE00B4L5Y983', symbol: null, kind: 'etf', quantity: 10, unitPrice: 95.05, valueCents: 95_050, unitCost: 90},
			{name: 'SS SPDR S&P UCITS ETF', isin: 'IE00B6YX5C33', symbol: null, kind: 'etf', quantity: 0.011648, unitPrice: 686.81, valueCents: 800, unitCost: null},
		]);
		expect(controlBalance(extraction).status).toBe('verifie');
	});

	it('ne propage pas la mention ETF du titre suivant sur une action précédente', () => {
		const extraction = extractionOf([
			{
				number: 1,
				lines: [
					line(800, [40, 'Votre PEA N° 019569731716 au 30/09/2026']),
					line(700, [40, 'CANAL+'], [200, '7'], [260, '2,51'], [320, '17,57'], [380, '3,46']),
					line(690, [40, 'FR001400T0D6']),
					line(680, [40, 'AM.MSCI USA D.(2X) LEV.UC.ETF']),
					line(670, [40, 'FR0010755611'], [200, '8'], [260, '32,85'], [320, '262,80'], [380, '25,43']),
					line(600, [40, 'TOTAL'], [320, '280,37']),
				],
			},
		]);
		if (extraction.kind !== 'solde') {
			throw new Error('Portefeuille attendu');
		}
		expect(extraction.positions?.map((p) => [p.isin, p.kind])).toEqual([
			['FR001400T0D6', 'action'],
			['FR0010755611', 'etf'],
		]);
	});
});

describe('lecteur unique — état de patrimoine en poches', () => {
	const pages: Array<PdfPage> = [
		{
			number: 1,
			lines: [
				line(800, [40, 'COURTIER EN LIGNE'], [300, 'COMPTE-TITRES'], [380, '0700000001']),
				line(790, [40, 'ÉTAT DU PATRIMOINE NET']),
				line(780, [40, 'au 01.12.2027']),
				line(770, [40, 'PORTEFEUILLE'], [300, 'VALEUR EN EUR']),
				line(760, [40, 'Compte-Titres'], [300, '19,66']),
				line(750, [40, 'Wallet Crypto'], [300, '343,81']),
				line(740, [40, 'Espèces'], [300, '223,00']),
				line(730, [40, 'TOTAL'], [300, '586,47 EUR']),
				line(720, [40, 'COMPTE-TITRES']),
				line(710, [40, '0,06083 Pièces'], [120, 'Apple Inc.'], [250, '323,15'], [300, '19,66']),
				line(700, [40, 'ISIN: US0378331005'], [250, '01.12.2027']),
				line(690, [40, 'PORTEFEUILLE CRYPTO']),
				line(680, [40, '0,006272 Pièces'], [120, 'Bitcoin'], [250, '54816,49'], [300, '343,81']),
				line(670, [40, 'BTC'], [250, '01.12.2027']),
			],
		},
	];

	it('range chaque position dans sa poche, et chaque poche dans sa classe d’actifs', () => {
		const extraction = extractionOf(pages);
		if (extraction.kind !== 'solde') {
			throw new Error('Valeur attendue');
		}
		expect(extraction.balanceCents).toBe(58_647);
		expect(extraction.pockets?.map((pocket) => [pocket.label, pocket.assetClass, pocket.envelope, pocket.valueCents, pocket.positions.map((p) => [p.name, p.isin ?? p.symbol, p.kind])])).toEqual([
			['Compte-Titres', 'actions', 'cto', 1_966, [['Apple Inc.', 'US0378331005', 'action']]],
			['Wallet Crypto', 'cryptomonnaies', 'crypto', 34_381, [['Bitcoin', 'BTC', 'crypto']]],
			['Espèces', 'comptes_courants', 'courant', 22_300, []],
		]);
		expect(controlBalance(extraction).status).toBe('verifie');
	});
});

describe('lecteur unique — documents conservés', () => {
	it('range un avis d’impôt sans en exploiter le contenu', () => {
		const reading = readLayout([{number: 1, lines: [line(800, [40, 'Impôt sur les revenus de 2026']), line(790, [40, 'CENTRE DES FINANCES PUBLIQUES']), line(780, [40, 'Date de mise en recouvrement : 31/07/2027'])]}]);
		expect(reading).toEqual({kind: 'archive', documentType: 'avis_impot', institution: 'DGFiP', date: '2027-07-31', schedule: null});
	});

	it('range un contrat de crédit sans tableau d’amortissement', () => {
		const reading = readLayout([{number: 1, lines: [line(800, [40, 'Date de l’offre : 28/04/2022']), line(790, [40, 'Montant total du crédit : 6 000,00 euros']), line(780, [40, 'Durée du contrat de crédit : 60 mois'])]}]);
		expect(reading).toMatchObject({kind: 'archive', documentType: 'pret', schedule: null});
	});

	it('ne reconnaît rien dans un texte libre', () => {
		expect(readLayout([{number: 1, lines: [line(800, [40, 'Bonjour, voici une lettre sans tableau.'])]}])).toBeNull();
	});
});

describe('lecteur unique — tableau d’amortissement', () => {
	it('lit l’échéancier vérifié d’une offre de prêt, sans exploiter le reste du document', () => {
		const reading = readLayout([
			{
				number: 1,
				lines: [
					line(800, [40, 'OFFRE DE PRET PERSONNEL']),
					line(780, [40, 'BANQUE EXEMPLE'], [300, 'Prêt n° 12345678901']),
					line(760, [40, 'Taux débiteur fixe 2,80 %'], [300, 'TAEG 3,10 %']),
					line(700, [40, 'TABLEAU D’AMORTISSEMENT']),
					line(680, [40, 'N°'], [70, 'Date'], [160, 'Échéance'], [240, 'Capital'], [320, 'Intérêts'], [400, 'Assurance'], [480, 'Capital restant dû']),
					line(660, [40, '1'], [70, '05/11/2026'], [160, '106,40'], [240, '101,55'], [320, '2,85'], [400, '2,00'], [480, '827,52']),
					line(640, [40, '2'], [70, '05/12/2026'], [160, '106,40'], [240, '101,84'], [320, '2,56'], [400, '2,00'], [480, '725,68']),
					line(620, [40, '3'], [70, '05/01/2027'], [160, '106,40'], [240, '102,14'], [320, '2,26'], [400, '2,00'], [480, '623,54']),
				],
			},
		]);
		expect(reading?.kind).toBe('archive');
		if (reading?.kind !== 'archive') {
			return;
		}
		expect(reading.documentType).toBe('pret');
		expect(reading.schedule?.monthlyPaymentCents).toBe(10640);
		expect(reading.schedule?.annualRate).toBeCloseTo(0.031, 6);
		expect(reading.schedule?.reference).toBe('12345678901');
		expect(reading.schedule?.rows.map((row) => [row.date, row.outstandingCents])).toEqual([
			['2026-11-05', 82752],
			['2026-12-05', 72568],
			['2027-01-05', 62354],
		]);
	});
});

describe('identifiants', () => {
	it('valide les clés ISIN et IBAN', () => {
		expect(isValidIsin('US0378331005')).toBe(true);
		expect(isValidIsin('US0378331006')).toBe(false);
		expect(isValidIban('FR1230002000000000123456A78')).toBe(true);
		expect(isValidIban('FR7630002000000000123456A78')).toBe(false);
	});
});

describe('lecteur unique — fil d’activité chronologique', () => {
	it('lit les indicateurs d’en-tête, les entrées sur plusieurs pages et ventile capital et intérêts', () => {
		const pages: Array<PdfPage> = [
			{
				number: 1,
				lines: [
					line(819, [24, '07/12/2026 11:36'], [310, 'EvenFi for October']),
					line(724, [135, '75,66 €'], [399, '69,15 €']),
					line(697, [119, 'Valeur du compte'], [412, 'Investi']),
					line(643, [141, '0,00 €'], [404, '6,51 €']),
					line(616, [116, 'Opération en cours'], [402, 'Disponible']),
					line(343, [77, '25 nov. 2026']),
					line(325, [77, '15:58']),
					line(281, [112, 'Paiement'], [158, ': Almaz Projecten']),
					line(248, [112, 'Principal :'], [163, '4,60 €'], [195, 'Intérêts'], [234, '0,01 €']),
					line(201, [486, '4,61 €']),
					line(138, [77, '16 nov. 2026']),
					line(120, [77, '12:17']),
					line(16, [24, 'https://october.evenfi.com/dashboard/transactions'], [556, '1/2']),
				],
			},
			{
				number: 2,
				lines: [
					line(819, [24, '07/12/2026 11:36'], [310, 'EvenFi for October']),
					line(790, [112, 'Paiement'], [158, ': Ovivant #2']),
					line(757, [112, 'Principal :'], [163, '1,80 €'], [195, 'Intérêts'], [234, '0,15 €'], [266, 'Taxes :'], [302, '-0,05 €']),
					line(711, [486, '1,90 €']),
					line(648, [77, '10 nov. 2026']),
					line(580, [114, 'Investissement dans un projet'], [257, ': Ovivant #2']),
					line(540, [474, '-20,00 €']),
					line(480, [77, '1 nov. 2026']),
					line(440, [114, 'JE RÉSERVE']),
					line(400, [474, '20,00 €']),
					line(16, [24, 'https://october.evenfi.com/dashboard/transactions'], [556, '2/2']),
				],
			},
		];
		const extraction = extractionOf(pages);
		if (extraction.kind !== 'releve') {
			throw new Error('Relevé attendu');
		}
		expect(extraction.institution).toBe('October');
		expect(extraction.openingBalanceCents).toBe(0);
		expect(extraction.closingBalanceCents).toBe(651);
		expect(extraction.companionBalance).toEqual({
			label: 'Crowdlending',
			assetClass: 'crowdlending',
			envelope: 'crowdlending',
			valueCents: 6915,
		});
		expect(extraction.transactions.map((t) => [t.date, t.label, t.amountCents])).toEqual([
			['2026-11-01', 'JE RÉSERVE', 2_000],
			['2026-11-10', 'Investissement projet · Ovivant #2', -2_000],
			['2026-11-16', 'Remboursement capital · Ovivant #2', 180],
			['2026-11-16', 'Intérêts nets · Ovivant #2', 10],
			['2026-11-25', 'Remboursement capital · Almaz Projecten', 460],
			['2026-11-25', 'Intérêts nets · Almaz Projecten', 1],
		]);
		expect(controlStatement(extraction).status).toBe('verifie');
	});

	it('contrôle un état de patrimoine vide à 0,00 EUR', () => {
		const extraction = extractionOf([
			{
				number: 1,
				lines: [
					line(732, [74, 'TRADE REPUBLIC BANK GMBH']),
					line(683, [389, 'COMPTE-TITRES'], [477, '0765498411']),
					line(641, [74, 'ÉTAT DU PATRIMOINE NET']),
					line(629, [74, 'au 01.02.2024']),
					line(588, [74, 'PORTEFEUILLE'], [481, 'VALEUR EN EUR']),
					line(572, [74, 'TOTAL'], [492, '0,00 EUR']),
				],
			},
		]);
		if (extraction.kind !== 'solde') {
			throw new Error('Solde attendu');
		}
		expect(controlBalance(extraction)).toMatchObject({status: 'verifie', gapCents: 0});
	});
});

describe('lecteur tableur — XLSX et CSV', () => {
	it('lit un classeur XLSX avec dates Excel, investissements et ventilation capital / intérêts', async () => {
		const workbook = new ExcelJS.Workbook();
		const sheet = workbook.addWorksheet('Transactions');
		sheet.addRow(['La Première Brique - Export']);
		sheet.addRow(['Date', 'Type', 'Projet', 'Capital', 'Intérêts', 'Taxes', 'Montant']);
		sheet.addRow([new Date(Date.UTC(2025, 0, 10)), 'Dépôt', 'Virement', 0, 0, 0, 100]);
		sheet.addRow([new Date(Date.UTC(2025, 0, 15)), 'Investissement', 'Projet Alpha', 0, 0, 0, -50]);
		sheet.addRow([new Date(Date.UTC(2025, 2, 15)), 'Remboursement', 'Projet Alpha', 50, 2.5, -0.75, 51.75]);
		const buffer = Buffer.from(await workbook.xlsx.writeBuffer());

		const extraction = await readSpreadsheet({
			bytes: buffer,
			mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
			fileName: 'la-premiere-brique-transactions.xlsx',
		});
		expect(extraction?.institution).toBe('La Première Brique');
		expect(extraction?.transactions.map((t) => [t.date, t.label, t.amountCents])).toEqual([
			['2025-01-10', 'Dépôt · Virement', 10_000],
			['2025-01-15', 'Investissement · Projet Alpha', -5_000],
			['2025-03-15', 'Remboursement capital · Projet Alpha', 5_000],
			['2025-03-15', 'Intérêts nets · Projet Alpha', 175],
		]);
	});
});
