import 'server-only';
import {SOURCE_RANK, type AssetClassCode, type CategoryGroup, type Envelope, type TransactionType} from '@core/interfaces/finance';
import {addMonths, currentMonth, monthRange} from '@core/metrics/months';
import type {Db, Tx} from '@server/db/client';
import {accounts, budgetTemplates, goals, loans, transactions} from '@server/db/schema';
import {DateTime} from 'luxon';
import {
	accountIdByKey,
	assetClassIdOf,
	emptyReport,
	ensureCategory,
	ensureInstitution,
	ensureReferenceData,
	loanIdByKey,
	sourceIdOf,
	upsertBalance,
	upsertLoanSnapshot,
} from './writer';

const DEMO_SOURCE = {label: 'demo', kind: 'demo'} as const;

const DEMO_ACCOUNTS: ReadonlyArray<{key: string; name: string; institution: string; assetClass: AssetClassCode; envelope: Envelope; baseCents: number}> = [
	{key: 'demo-courant', name: 'Compte courant principal', institution: 'Banque Démo', assetClass: 'comptes_courants', envelope: 'courant', baseCents: 250_000},
	{key: 'demo-livret', name: 'Livret A', institution: 'Banque Démo', assetClass: 'livrets', envelope: 'livret', baseCents: 600_000},
	{key: 'demo-pea', name: 'PEA ETF Monde', institution: 'Courtier Démo', assetClass: 'etfs', envelope: 'pea', baseCents: 900_000},
	{key: 'demo-av', name: 'Assurance-vie', institution: 'Assureur Démo', assetClass: 'assurances_vie', envelope: 'assurance_vie', baseCents: 450_000},
];

/** Comptes dont le solde découle des opérations de démonstration (les autres suivent une courbe de valorisation). */
const ACCOUNTS_FROM_OPERATIONS = new Set(['demo-courant', 'demo-livret']);

const DEMO_BUDGET_TEMPLATE: ReadonlyArray<{name: string; group: CategoryGroup; plannedCents: number}> = [
	{name: 'Salaire', group: 'revenus', plannedCents: 280_000},
	{name: 'Logement', group: 'besoins', plannedCents: 85_000},
	{name: 'Courses', group: 'besoins', plannedCents: 40_000},
	{name: 'Loisirs', group: 'envies', plannedCents: 25_000},
	{name: 'Restaurants/Bar', group: 'envies', plannedCents: 15_000},
	{name: 'Épargne long terme', group: 'epargne', plannedCents: 50_000},
];

const CATEGORY_GROUPS: Readonly<Record<string, CategoryGroup>> = {
	Salaire: 'revenus',
	Logement: 'besoins',
	Courses: 'besoins',
	Électricité: 'besoins',
	Internet: 'besoins',
	'Assurance habitation': 'besoins',
	'Restaurants/Bar': 'envies',
	Abonnements: 'envies',
	'Cadeaux et dons': 'envies',
	Voyages: 'envies',
	Crédits: 'remboursements',
};

interface DemoOperation {
	readonly accountKey: string;
	readonly date: string;
	readonly amountCents: number;
	readonly label: string;
	readonly type: TransactionType;
	/** `null` : opération laissée sans catégorie, à catégoriser dans Budget → Catégoriser */
	readonly category: string | null;
}

/** Générateur pseudo-aléatoire déterministe (mulberry32) : la démo est identique d'une installation à l'autre. */
const seededRandom = (seed: number): (() => number) => {
	let state = seed;
	return () => {
		state = Math.imul(state + 0x6d2b79f5, 1);
		let t = Math.imul(state ^ (state >>> 15), 1 | state);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
};

const dayOf = (month: string, day: number): string => `${month}-${String(Math.min(day, 28)).padStart(2, '0')}`;

/** Crédit auto de démonstration : 12 000 € sur 60 mois à 2,9 %, échéance le 10 du mois. */
const DEMO_LOAN = {key: 'demo-credit-auto', name: 'Crédit auto (démo)', principalCents: 1_200_000, months: 60, annualRate: 0.029, paymentCents: 21_510};

/**
 * Échéancier du crédit de démonstration (données inventées, pas un calcul présenté à l'utilisateur) : intérêts du
 * mois arrondis au centime, la dernière échéance solde le capital.
 */
const demoLoanSchedule = (firstMonth: string): Array<{date: string; outstandingCents: number}> => {
	const rows: Array<{date: string; outstandingCents: number}> = [];
	let outstanding = DEMO_LOAN.principalCents;
	for (let step = 0; step < DEMO_LOAN.months && outstanding > 0; step++) {
		const interest = Math.round((outstanding * DEMO_LOAN.annualRate) / 12);
		outstanding = Math.max(0, outstanding - (DEMO_LOAN.paymentCents - interest));
		rows.push({date: dayOf(addMonths(firstMonth, step), 10), outstandingCents: step === DEMO_LOAN.months - 1 ? 0 : outstanding});
	}
	return rows;
};

/**
 * Opérations fictives de 24 mois, choisies pour faire vivre chaque écran : salaire et loyer, courses et restaurants,
 * abonnement dont le prix augmente (alerte de hausse), cadeaux de Noël et voyage d'été (saisonnalité), virements
 * vers le livret (appariés en virements internes), crédit auto, et quelques commerçants sans catégorie.
 */
const demoOperations = (months: ReadonlyArray<string>, today: string): Array<DemoOperation> => {
	const random = seededRandom(42);
	const between = (min: number, max: number): number => Math.round(min + random() * (max - min));
	const operations: Array<DemoOperation> = [];
	const add = (operation: DemoOperation): void => {
		if (operation.date <= today) {
			operations.push(operation);
		}
	};
	const courant = (date: string, amountCents: number, label: string, category: string | null, type: TransactionType = amountCents >= 0 ? 'revenu' : 'depense'): void =>
		add({accountKey: 'demo-courant', date, amountCents, label, type, category});
	const unknownShops = ['CB LIBRAIRIE DES ARTS', 'CB PHARMACIE CENTRALE', 'CB STATION SERVICE A7', 'CB CINEMA LE GRAND REX', 'CB FLEURISTE DU MARCHE'];

	months.forEach((month, step) => {
		const monthNumber = Number(month.slice(5, 7));
		courant(dayOf(month, 27), between(279_000, 281_000), 'VIR SEPA EMPLOYEUR DEMO SALAIRE', 'Salaire');
		courant(dayOf(month, 5), -85_000, 'PRLV SEPA AGENCE IMMO DEMO LOYER', 'Logement');
		courant(dayOf(month, 8), -between(5_500, 7_800), 'PRLV SEPA ENERGIE DEMO', 'Électricité');
		courant(dayOf(month, 12), -2_999, 'PRLV SEPA BOX INTERNET DEMO', 'Internet');
		courant(dayOf(month, 15), -1_450, 'PRLV SEPA ASSURANCE HABITATION DEMO', 'Assurance habitation');
		// Hausse de prix de l'abonnement vidéo à mi-parcours : déclenche l'alerte des prélèvements récurrents
		courant(dayOf(month, 13), step < 12 ? -1_349 : -1_599, 'PRLV SEPA STREAMING VIDEO DEMO', 'Abonnements');
		courant(dayOf(month, 10), -DEMO_LOAN.paymentCents, 'PRLV SEPA CREDIT AUTO DEMO', 'Crédits');
		for (let i = 0; i < 7; i++) {
			courant(dayOf(month, 2 + i * 4), -between(3_500, 9_500), 'CB SUPERMARCHE DEMO', 'Courses');
		}
		for (let i = 0; i < 3; i++) {
			courant(dayOf(month, 6 + i * 8), -between(1_800, 4_800), 'CB BRASSERIE DU PORT', 'Restaurants/Bar');
		}
		const shop = unknownShops[step % unknownShops.length] ?? 'CB COMMERCE DEMO';
		courant(dayOf(month, 18), -between(1_500, 6_000), shop, null);
		// Épargne mensuelle vers le livret : deux opérations qui se répondent, appariées en virement interne
		courant(dayOf(month, 2), -30_000, 'VIR SEPA VERS LIVRET A', null, 'virement_interne');
		add({accountKey: 'demo-livret', date: dayOf(month, 2), amountCents: 30_000, label: 'VIR SEPA DEPUIS COMPTE COURANT', type: 'virement_interne', category: null});
		if (monthNumber === 12) {
			courant(dayOf(month, 14), -between(18_000, 26_000), 'CB GRAND MAGASIN JOUETS', 'Cadeaux et dons');
			courant(dayOf(month, 20), -between(12_000, 18_000), 'CB PARFUMERIE DU CENTRE', 'Cadeaux et dons');
		}
		if (monthNumber === 7) {
			courant(dayOf(month, 3), -between(28_000, 36_000), 'CB COMPAGNIE AERIENNE DEMO', 'Voyages');
			courant(dayOf(month, 20), -between(40_000, 52_000), 'CB HOTEL DE LA PLAGE', 'Voyages');
		}
	});
	return operations;
};

const insertOperations = (tx: Tx, operations: ReadonlyArray<DemoOperation>): void => {
	const categoryIds = new Map<string, number>();
	const categoryIdOf = (name: string): number => {
		const known = categoryIds.get(name);
		if (known !== undefined) {
			return known;
		}
		const id = ensureCategory(tx, {name, group: CATEGORY_GROUPS[name] ?? 'envies'});
		categoryIds.set(name, id);
		return id;
	};
	const counters = new Map<string, number>();
	for (const operation of operations) {
		const accountId = accountIdByKey(tx, operation.accountKey);
		if (!accountId) {
			continue;
		}
		// Rang de l'opération dans sa journée : deux achats identiques le même jour restent deux opérations
		const dayKey = `${operation.accountKey}|${operation.date}|${operation.label}`;
		const rank = (counters.get(dayKey) ?? 0) + 1;
		counters.set(dayKey, rank);
		tx.insert(transactions)
			.values({
				accountId,
				date: operation.date,
				amountCents: operation.amountCents,
				label: operation.label,
				type: operation.type,
				categoryId: operation.category ? categoryIdOf(operation.category) : null,
				source: DEMO_SOURCE.label,
				sourceRank: SOURCE_RANK.demo,
				sourceId: sourceIdOf('demo-tx', operation.accountKey, operation.date, operation.label, rank),
			})
			.onConflictDoNothing()
			.run();
	}
};

/**
 * Jeu de démonstration générique (source `demo`, aucune donnée personnelle) : 24 mois de soldes et d'opérations,
 * un crédit auto avec son échéancier, un budget par défaut et deux objectifs. Idempotent ; toute vraie source
 * remplace ces valeurs.
 */
export const seedDemo = (db: Db, today: DateTime = DateTime.now()): void => {
	ensureReferenceData(db);
	const months = monthRange(addMonths(currentMonth(today), -23), currentMonth(today));
	const todayIso = today.toISODate() ?? '';
	const operations = demoOperations(months, todayIso);
	db.transaction((tx) => {
		const report = emptyReport();
		DEMO_ACCOUNTS.forEach((account, index) => {
			if (!accountIdByKey(tx, account.key)) {
				tx.insert(accounts)
					.values({
						key: account.key,
						name: account.name,
						institutionId: ensureInstitution(tx, account.institution),
						assetClassId: assetClassIdOf(tx, account.assetClass),
						envelope: account.envelope,
						manual: false,
					})
					.onConflictDoNothing()
					.run();
			}
			const accountId = accountIdByKey(tx, account.key);
			if (!accountId) {
				return;
			}
			const own = operations.filter((operation) => operation.accountKey === account.key);
			months.forEach((month, step) => {
				const date = `${month}-01`;
				// Solde au 1er du mois : solde de départ + opérations antérieures, cohérent avec les opérations affichées
				const valueCents = ACCOUNTS_FROM_OPERATIONS.has(account.key)
					? account.baseCents + own.filter((operation) => operation.date < date).reduce((sum, operation) => sum + operation.amountCents, 0)
					: Math.round(account.baseCents * (1 + step * 0.015) + Math.sin(step + index) * 8_000);
				upsertBalance(tx, report, {accountId, date, valueCents, source: DEMO_SOURCE});
			});
		});
		insertOperations(tx, operations);

		tx.insert(loans)
			.values({key: DEMO_LOAN.key, name: DEMO_LOAN.name, monthlyPaymentCents: DEMO_LOAN.paymentCents, annualRate: DEMO_LOAN.annualRate})
			.onConflictDoNothing()
			.run();
		const loanId = loanIdByKey(tx, DEMO_LOAN.key);
		if (loanId) {
			for (const row of demoLoanSchedule(months[0] ?? currentMonth(today))) {
				upsertLoanSnapshot(tx, report, {loanId, date: row.date, outstandingCents: row.outstandingCents, projection: row.date > todayIso, source: DEMO_SOURCE});
			}
		}

		for (const item of DEMO_BUDGET_TEMPLATE) {
			const categoryId = ensureCategory(tx, {name: item.name, group: item.group});
			tx.insert(budgetTemplates).values({categoryId, plannedCents: item.plannedCents}).onConflictDoNothing().run();
		}
		if (tx.select({id: goals.id}).from(goals).all().length === 0) {
			tx.insert(goals)
				.values([
					{name: 'Retraite', type: 'retraite', targetDate: '2058-06-01', assumedReturn: 0.05},
					{name: 'Apport immobilier', type: 'immobilier', targetCents: 2_000_000, targetDate: '2028-06-01'},
				])
				.run();
		}
	});
};
