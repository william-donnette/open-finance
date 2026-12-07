import 'server-only';
import {categorizeOperation, joinHolderNames, normalizeLabel, type LearnedRule} from '@core/documents/categorize';
import type {
	DocumentExtraction,
	ExtractedPocket,
	ExtractedPosition,
	ExtractedTransaction,
} from '@core/documents/extraction';
import {
	SOURCE_RANK,
	type AssetClassCode,
	type CategoryGroup,
	type DocumentType,
	type Envelope,
	type TransactionType,
} from '@core/interfaces/finance';
import type {Db, Tx} from '@server/db/client';
import {
	accounts,
	balanceSnapshots,
	categories,
	categoryRules,
	documents,
	holdings,
	institutions,
	instruments,
	profile,
	transactions,
} from '@server/db/schema';
import {matchAccount, type StoredExtraction} from '@server/documents/reader';
import {BadRequestError} from '@server/http/responses';
import {
	assetClassIdOf,
	ensureCategory,
	ensureInstitution,
	sourceIdOf,
} from '@server/importers/writer';
import {and, eq, isNull} from 'drizzle-orm';
import {DateTime} from 'luxon';

/** Classe et enveloppe d'un compte créé depuis un document, selon le type de document. */
const ACCOUNT_KIND: Readonly<
	Partial<Record<DocumentType, {assetClass: AssetClassCode; envelope: Envelope}>>
> = {
	releve_compte: {assetClass: 'comptes_courants', envelope: 'courant'},
	releve_epargne: {assetClass: 'livrets', envelope: 'livret'},
	releve_titres: {assetClass: 'actions', envelope: 'cto'},
};
const DEFAULT_KIND = {assetClass: 'comptes_courants', envelope: 'courant'} as const;

export interface NewAccountInput {
	readonly name: string;
	readonly assetClass: AssetClassCode;
	readonly envelope: Envelope;
}

export interface IntegrationChoices {
	/** Compte existant choisi par l'utilisateur (« Vérifier ») */
	readonly accountId?: number | null;
	/** Compte à créer avec ces caractéristiques (« Vérifier ») ; sinon créé d'après le document (« Continuer ») */
	readonly newAccount?: NewAccountInput | null;
	/** Lignes (`line`) écartées par l'utilisateur */
	readonly excludedLines?: ReadonlyArray<number>;
	/** Catégorie choisie par ligne ; mémorisée comme règle apprise si `learn` */
	readonly categoryByLine?: Readonly<Record<number, number | null>>;
	readonly learn?: boolean;
}

export interface IntegrationReport {
	readonly documentId: number;
	readonly accountId: number | null;
	readonly created: number;
	/** Opérations déjà présentes (même compte, date, montant et libellé), apportées par un autre document */
	readonly duplicates: number;
	readonly balances: number;
	readonly uncategorized: number;
}

const resolveAccount = (
	tx: Tx,
	extraction: DocumentExtraction,
	document: typeof documents.$inferSelect,
	choices: IntegrationChoices
): number => {
	const chosen = choices.accountId ?? document.accountId ?? matchAccount(tx, extraction);
	const {iban, number} = extraction.account;
	if (chosen) {
		// Le compte retient ses références pour reconnaître seul les prochains documents
		const current = tx
			.select({iban: accounts.iban, number: accounts.accountNumber})
			.from(accounts)
			.where(eq(accounts.id, chosen))
			.get();
		if (!current) {
			throw new BadRequestError(`Compte ${chosen} introuvable`);
		}
		const ibanFree =
			iban &&
			!current.iban &&
			!tx.select({id: accounts.id}).from(accounts).where(eq(accounts.iban, iban)).get();
		const references = {
			...(ibanFree ? {iban} : {}),
			...(number && !current.number ? {accountNumber: number} : {}),
		};
		if (Object.keys(references).length > 0) {
			tx.update(accounts).set(references).where(eq(accounts.id, chosen)).run();
		}
		return chosen;
	}
	const defaults = ACCOUNT_KIND[extraction.documentType] ?? DEFAULT_KIND;
	// Un compte qui désigne un PEA (titres ou liquidités) est rangé dans l'enveloppe PEA
	const envelope: Envelope = /PEA/i.test(extraction.account.label ?? '') ? 'pea' : defaults.envelope;
	if (!choices.newAccount) {
		// Compte de même nature déjà ouvert chez cet établissement sans référence (poche « Espèces » d'un état de patrimoine)
		const sibling = findSibling(tx, extraction.institution, defaults.assetClass, envelope);
		if (sibling !== null) {
			if (iban || number) {
				tx.update(accounts)
					.set({...(iban ? {iban} : {}), ...(number ? {accountNumber: number} : {})})
					.where(eq(accounts.id, sibling))
					.run();
			}
			return sibling;
		}
	}
	const kind = choices.newAccount ?? {
		name: accountName(
			extraction.institution,
			extraction.account.label ?? extraction.account.number
		),
		assetClass: defaults.assetClass,
		envelope,
	};
	return tx
		.insert(accounts)
		.values({
			key: `document-${sourceIdOf(extraction.institution, iban, number, kind.name).slice(0, 12)}`,
			name: kind.name.slice(0, 120) || 'Compte',
			institutionId: ensureInstitution(tx, extraction.institution || 'Établissement'),
			assetClassId: assetClassIdOf(tx, kind.assetClass),
			envelope: kind.envelope,
			iban,
			accountNumber: number,
		})
		.returning({id: accounts.id})
		.get().id;
};

/** Seul compte d'un établissement pour une classe et une enveloppe, sans IBAN ni numéro : `null` s'il n'y en a pas exactement un. */
const findSibling = (
	tx: Tx,
	institution: string,
	assetClass: AssetClassCode,
	envelope: Envelope
): number | null => {
	const rows = tx
		.select({id: accounts.id, iban: accounts.iban, number: accounts.accountNumber})
		.from(accounts)
		.where(
			and(
				eq(accounts.institutionId, ensureInstitution(tx, institution || 'Établissement')),
				eq(accounts.assetClassId, assetClassIdOf(tx, assetClass)),
				eq(accounts.envelope, envelope)
			)
		)
		.all()
		.filter((row) => !row.iban && !row.number);
	return rows.length === 1 ? (rows[0]?.id ?? null) : null;
};

/** Compte d'une poche d'état de patrimoine : même établissement, même classe et même enveloppe, créé au besoin. */
const pocketAccount = (tx: Tx, institution: string, pocket: ExtractedPocket): number => {
	const institutionId = ensureInstitution(tx, institution || 'Établissement');
	const assetClassId = assetClassIdOf(tx, pocket.assetClass);
	const existing = tx
		.select({id: accounts.id})
		.from(accounts)
		.where(
			and(
				eq(accounts.institutionId, institutionId),
				eq(accounts.assetClassId, assetClassId),
				eq(accounts.envelope, pocket.envelope)
			)
		)
		.get();
	if (existing) {
		return existing.id;
	}
	return tx
		.insert(accounts)
		.values({
			key: `document-${sourceIdOf(institution, pocket.assetClass, pocket.envelope).slice(0, 12)}`,
			name: accountName(institution, pocket.label).slice(0, 120),
			institutionId,
			assetClassId,
			envelope: pocket.envelope,
		})
		.returning({id: accounts.id})
		.get().id;
};

/** Clé stable d'un instrument : ISIN, sinon code (crypto ou symbole), sinon nom normalisé. */
const instrumentKeyOf = (position: ExtractedPosition): string => {
	if (position.isin) {
		return `isin:${position.isin}`;
	}
	if (position.symbol) {
		return `${position.kind === 'crypto' ? 'crypto' : 'symbole'}:${position.symbol}`;
	}
	return `nom:${normalizeLabel(position.name)}`;
};

/** Instrument d'une position, créé ou complété au besoin (nom complet ou nature précisée par un relevé plus récent). */
const instrumentIdOf = (tx: Tx, position: ExtractedPosition): number => {
	const key = instrumentKeyOf(position);
	const existing = tx.select().from(instruments).where(eq(instruments.key, key)).get();
	if (existing) {
		const updates: Partial<typeof instruments.$inferInsert> = {};
		const nextName = position.name.slice(0, 120);
		if (nextName && nextName !== position.isin && (existing.name === existing.isin || existing.name === 'Titre')) {
			updates.name = nextName;
		}
		if (position.kind !== existing.kind) {
			updates.kind = position.kind;
		}
		if (Object.keys(updates).length > 0) {
			tx.update(instruments).set(updates).where(eq(instruments.id, existing.id)).run();
		}
		return existing.id;
	}
	return tx
		.insert(instruments)
		.values({
			key,
			isin: position.isin,
			symbol: position.symbol,
			name: position.name.slice(0, 120),
			kind: position.kind,
		})
		.returning({id: instruments.id})
		.get().id;
};

/** Positions d'un compte à la date imprimée du document (une relecture remplace les lignes existantes). */
const writeHoldings = (
	tx: Tx,
	{
		accountId,
		date,
		positions,
		documentId,
		label,
	}: {
		accountId: number;
		date: string;
		positions: ReadonlyArray<ExtractedPosition>;
		documentId: number;
		label: string;
	}
): void => {
	for (const position of positions) {
		const instrumentId = instrumentIdOf(tx, position);
		const values = {
			accountId,
			date,
			instrumentId,
			quantity: position.quantity,
			unitPrice: position.unitPrice,
			valueCents: position.valueCents,
			unitCost: position.unitCost,
			documentId,
			source: label,
			sourceRank: SOURCE_RANK.document,
			sourceId: sourceIdOf('document-holding', accountId, date, instrumentId),
		};
		tx.insert(holdings)
			.values(values)
			.onConflictDoUpdate({
				target: [holdings.accountId, holdings.date, holdings.instrumentId],
				set: {...values, importedAt: new Date().toISOString()},
			})
			.run();
	}
};

/** Nom d'un compte créé depuis un document : « Établissement libellé », sans répéter l'établissement. */
const accountName = (institution: string, label: string | null): string =>
	label && institution && label.toLowerCase().includes(institution.toLowerCase())
		? label
		: [institution, label].filter(Boolean).join(' ');

/**
 * Solde à une date : un document remplace toute valeur d'une autre source ce jour-là, mais pas celle d'un autre document
 * (solde final d'un relevé = solde initial du suivant) : supprimer l'un des deux relevés ne doit pas effacer ce solde.
 */
const writeBalance = (
	tx: Tx,
	{
		accountId,
		date,
		valueCents,
		documentId,
		label,
	}: {accountId: number; date: string; valueCents: number; documentId: number; label: string}
): void => {
	const values = {
		accountId,
		date,
		valueCents,
		documentId,
		source: label,
		sourceRank: SOURCE_RANK.document,
		sourceId: sourceIdOf('document-balance', accountId, date),
	};
	tx.insert(balanceSnapshots)
		.values(values)
		.onConflictDoUpdate({
			target: [balanceSnapshots.accountId, balanceSnapshots.date],
			set: {...values, importedAt: new Date().toISOString()},
			setWhere: isNull(balanceSnapshots.documentId),
		})
		.run();
};

/** Une opération déjà enregistrée (même compte, jour, montant et libellé normalisé) n'est pas dupliquée : relevés qui se chevauchent, captures successives. */
const isDuplicate = (tx: Tx, accountId: number, item: ExtractedTransaction): boolean => {
	const candidates = tx
		.select({label: transactions.label})
		.from(transactions)
		.where(
			and(
				eq(transactions.accountId, accountId),
				eq(transactions.date, item.date),
				eq(transactions.amountCents, item.amountCents)
			)
		)
		.all();
	const label = normalizeLabel(item.label);
	return candidates.some((candidate) => {
		const other = normalizeLabel(candidate.label);
		return other === label || other.includes(label) || label.includes(other);
	});
};

export const learnedRules = (tx: Db | Tx): Array<LearnedRule> =>
	tx
		.select({
			pattern: categoryRules.pattern,
			type: categoryRules.type,
			name: categories.name,
			group: categories.group,
		})
		.from(categoryRules)
		.leftJoin(categories, eq(categories.id, categoryRules.categoryId))
		.all()
		.map((rule) => ({
			pattern: rule.pattern,
			type: rule.type as TransactionType | null, // valeurs écrites par l'application uniquement
			category: rule.name ? {name: rule.name, group: rule.group as CategoryGroup} : null,
		}));

/** Motif mémorisé pour une correction : le libellé normalisé sans les nombres (dates, références variables). */
const patternOf = (label: string): string =>
	normalizeLabel(label)
		.split(' ')
		.filter((token) => !/\d/.test(token))
		.join(' ')
		.trim();

/**
 * Intègre un document lu : compte reconnu, choisi ou créé ; opérations catégorisées (règles apprises, virements internes,
 * règles standard) sans doublon ; soldes de début et de fin de période. Tout porte la provenance du document
 * (`document_id`, source `document`), si bien que supprimer le document retire ses données.
 */
export const integrateDocument = (
	db: Db,
	id: number,
	choices: IntegrationChoices = {}
): IntegrationReport =>
	db.transaction((tx) => {
		const document = tx.select().from(documents).where(eq(documents.id, id)).get();
		if (!document) {
			throw new BadRequestError(`Document ${id} introuvable`);
		}
		const stored = document.extraction as StoredExtraction | null;
		if (!stored || !['a_integrer', 'a_verifier'].includes(document.status)) {
			throw new BadRequestError('Ce document doit être lu avant son intégration');
		}
		const {extraction} = stored;
		const pockets = extraction.kind === 'solde' ? extraction.pockets : undefined;
		const pocketAccounts = pockets?.map((pocket) => pocketAccount(tx, extraction.institution, pocket));
		const accountId = pocketAccounts
			? (choices.accountId ?? pocketAccounts[0] ?? null)
			: resolveAccount(tx, extraction, document, choices);
		const source = `document:${document.type}`;
		const rules = learnedRules(tx);
		const ownInstitutions = tx.select({name: institutions.name}).from(institutions).all().map((row) => row.name);
		// Titulaire lu sur le document et nom saisi dans le profil : chacun peut abréger différemment
		const holder = joinHolderNames(extraction.account.holder, tx.select({name: profile.holderName}).from(profile).get()?.name);
		const excluded = new Set(choices.excludedLines ?? []);
		let created = 0;
		let duplicates = 0;
		let uncategorized = 0;

		for (const item of extraction.transactions) {
			if (accountId === null || excluded.has(item.line)) {
				continue;
			}
			if (isDuplicate(tx, accountId, item)) {
				duplicates++;
				continue;
			}
			const automatic = categorizeOperation({
				label: item.label,
				details: item.details,
				amountCents: item.amountCents,
				holder,
				rules,
				ownInstitutions,
			});
			const chosenCategory = choices.categoryByLine?.[item.line];
			const categoryId =
				chosenCategory !== undefined
					? chosenCategory
					: automatic.category
						? ensureCategory(tx, automatic.category)
						: null;
			if (chosenCategory !== undefined && chosenCategory !== null && choices.learn) {
				const pattern = patternOf(item.label);
				if (pattern.length >= 3) {
					tx.insert(categoryRules)
						.values({
							pattern,
							categoryId: chosenCategory,
							type: automatic.type === 'virement_interne' ? null : automatic.type,
						})
						.onConflictDoUpdate({
							target: categoryRules.pattern,
							set: {categoryId: chosenCategory},
						})
						.run();
				}
			}
			if (categoryId === null && automatic.type !== 'virement_interne') {
				uncategorized++;
			}
			tx.insert(transactions)
				.values({
					accountId,
					date: item.date,
					amountCents: item.amountCents,
					label: item.details
						? `${item.label} · ${item.details}`.slice(0, 400)
						: item.label,
					categoryId,
					type: automatic.type,
					categoryOrigin: chosenCategory !== undefined ? 'utilisateur' : 'auto',
					documentId: id,
					source,
					sourceRank: SOURCE_RANK.document,
					sourceId: sourceIdOf('document', document.sha256, item.page, item.line),
				})
				.onConflictDoNothing()
				.run();
			created++;
		}

		let balances = 0;
		const nextDay = (iso: string): string =>
			DateTime.fromISO(iso).plus({days: 1}).toISODate() ?? iso;
		if (extraction.kind === 'releve' && accountId !== null) {
			// Convention : un solde daté du jour J est le solde en fin de journée J − 1 (début de journée J)
			if (extraction.openingBalanceCents !== null) {
				writeBalance(tx, {
					accountId,
					date: extraction.periodStart,
					valueCents: extraction.openingBalanceCents,
					documentId: id,
					label: source,
				});
				balances++;
			}
			if (extraction.closingBalanceCents !== null) {
				writeBalance(tx, {
					accountId,
					date: nextDay(extraction.periodEnd),
					valueCents: extraction.closingBalanceCents,
					documentId: id,
					label: source,
				});
				balances++;
			}
			// Poche investie connexe lue sur le tableau de bord (ex. « Investi » d'un compte de prêts participatifs)
			if (extraction.companionBalance) {
				const companionId = pocketAccount(tx, extraction.institution, {
					...extraction.companionBalance,
					positions: [],
				});
				if (extraction.openingBalanceCents === 0) {
					writeBalance(tx, {
						accountId: companionId,
						date: extraction.periodStart,
						valueCents: 0,
						documentId: id,
						label: source,
					});
					balances++;
				}
				writeBalance(tx, {
					accountId: companionId,
					date: nextDay(extraction.periodEnd),
					valueCents: extraction.companionBalance.valueCents,
					documentId: id,
					label: source,
				});
				balances++;
			}
		} else if (extraction.kind === 'solde' && pockets && pocketAccounts) {
			// État de patrimoine : chaque poche est le solde (et les positions) de son propre compte
			pockets.forEach((pocket, index) => {
				const pocketId = pocketAccounts[index];
				if (pocketId === undefined) {
					return;
				}
				writeBalance(tx, {
					accountId: pocketId,
					date: nextDay(extraction.date),
					valueCents: pocket.valueCents,
					documentId: id,
					label: source,
				});
				writeHoldings(tx, {
					accountId: pocketId,
					date: extraction.date,
					positions: pocket.positions,
					documentId: id,
					label: source,
				});
				balances++;
			});
		} else if (extraction.kind === 'solde' && accountId !== null) {
			writeBalance(tx, {
				accountId,
				date: nextDay(extraction.date),
				valueCents: extraction.balanceCents,
				documentId: id,
				label: source,
			});
			writeHoldings(tx, {
				accountId,
				date: extraction.date,
				positions: extraction.positions ?? [],
				documentId: id,
				label: source,
			});
			balances++;
		}

		tx.update(documents)
			.set({status: 'integre', accountId, integratedAt: new Date().toISOString()})
			.where(eq(documents.id, id))
			.run();
		return {documentId: id, accountId, created, duplicates, balances, uncategorized};
	});
