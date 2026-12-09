import 'server-only';
import {categorizeOperation, isCardPaymentLabel, joinHolderNames, isInternalTransferLabel, isUsableRulePattern, isYieldOperation, merchantKeyOf, normalizeLabel, type LearnedRule} from '@core/documents/categorize';
import type {StoredExtraction} from '@server/documents/reader';
import type {UncategorizedGroupDto} from '@core/interfaces/api';
import {PATRIMONY_INCOME_CATEGORY, PATRIMONY_INCOME_TYPES, YIELD_TRANSACTION_TYPES, type CategoryGroup, type TransactionType} from '@core/interfaces/finance';
import {pairInternalTransfers} from '@core/metrics/transfers';
import type {Db, Tx} from '@server/db/client';
import {accounts, categories, categoryRules, documents, institutions, profile, transactions} from '@server/db/schema';
import {learnedRules} from '@server/documents/integrate';
import {BadRequestError} from '@server/http/responses';
import {ensureCategory} from '@server/importers/writer';
import {and, eq, inArray, isNull} from 'drizzle-orm';
import {z} from 'zod';

/** Catégorie posée par défaut sur une entrée d'argent non reconnue : comme « aucune catégorie », elle peut être revue. */
const FALLBACK_INCOME = 'Autres revenus';

interface Row {
	readonly id: number;
	readonly accountId: number;
	readonly date: string;
	readonly amountCents: number;
	readonly label: string;
	readonly categoryId: number | null;
	readonly type: string;
	readonly documentId: number | null;
}

/**
 * Opérations dont la catégorie peut être recalculée sans risque : posées automatiquement (jamais une correction de
 * l'utilisateur), et sans catégorie (dépense à catégoriser, virement interne) ou avec la catégorie de repli
 * « Autres revenus ». Une catégorie précise posée d'office est remplacée quand une règle (apprise depuis une correction,
 * ou règle standard corrigée) désigne désormais une autre catégorie pour ce libellé ; jamais une correction manuelle.
 */
const revisableRows = (
	db: Db,
	holders: ReadonlyMap<number, string | null> = new Map(),
	ownInstitutions: ReadonlyArray<string> = [],
	rules: ReadonlyArray<LearnedRule> = []
): Array<Row> => {
	const fallback = db.select({id: categories.id}).from(categories).where(eq(categories.name, FALLBACK_INCOME)).get()?.id ?? -1;
	const patrimonyId = db.select({id: categories.id}).from(categories).where(eq(categories.name, PATRIMONY_INCOME_CATEGORY.name)).get()?.id ?? -1;
	const categoryNames = new Map(db.select({id: categories.id, name: categories.name}).from(categories).all().map((c) => [c.id, c.name]));
	return db
		.select({
			id: transactions.id,
			accountId: transactions.accountId,
			date: transactions.date,
			amountCents: transactions.amountCents,
			label: transactions.label,
			categoryId: transactions.categoryId,
			type: transactions.type,
			documentId: transactions.documentId,
		})
		.from(transactions)
		.where(
			and(
				eq(transactions.categoryOrigin, 'auto'),
				eq(transactions.quarantined, false),
				isNull(transactions.goalId),
				isNull(transactions.assetAccountId)
			)
		)
		.all()
		.filter((row) => {
			if (PATRIMONY_INCOME_TYPES.includes(row.type as TransactionType)) {
				return row.categoryId !== patrimonyId;
			}
			if ((row.categoryId === null || row.categoryId === fallback) && ['depense', 'revenu', 'virement_interne'].includes(row.type)) {
				return true;
			}
			const [label = row.label, ...rest] = row.label.split(' · ');
			const details = rest.join(' · ') || null;
			// Une règle apprise ou corrigée après coup (ou une règle standard corrigée) l'emporte sur l'affectation auto précédente
			if (['depense', 'revenu', 'frais'].includes(row.type)) {
				const holder = holderOf(holders, row.documentId);
				const result = categorizeOperation({label, details, amountCents: row.amountCents, holder, rules, ownInstitutions});
				const current = row.categoryId === null ? null : (categoryNames.get(row.categoryId) ?? null);
				if (rules.length && (result.origin === 'regle_apprise' || result.origin === 'regle_standard') && result.category && result.category.name !== current) {
					return true;
				}
				if (row.type === 'frais' && (result.type !== row.type || (result.category?.name ?? null) !== current)) {
					return true;
				}
			}
			// Répare les virements vers livrets / plateformes d'investissement classés en dépense ou revenu avant l'élargissement des règles
			if (
				row.type !== 'virement_interne' &&
				!YIELD_TRANSACTION_TYPES.includes(row.type as TransactionType) &&
				isInternalTransferLabel({
					label,
					details,
					holder: holderOf(holders, row.documentId),
					ownInstitutions,
				})
			) {
				return true;
			}
			// Répare les intérêts / dividendes déjà intégrés mais classés en revenu ordinaire ou salaire avant l'élargissement des règles
			if (YIELD_TRANSACTION_TYPES.includes(row.type as TransactionType)) {
				return false;
			}
			return isYieldOperation(label, details, row.amountCents);
		});
};

/** Titulaire lu sur chaque document (reconnaissance des virements entre ses comptes). */
const NO_DOCUMENT = -1;

const holdersByDocument = (db: Db): Map<number, string | null> => {
	const ownName = db.select({name: profile.holderName}).from(profile).get()?.name ?? null;
	const holders = new Map<number, string | null>(
		db
			.select({id: documents.id, extraction: documents.extraction})
			.from(documents)
			.all()
			.map((row) => [row.id, joinHolderNames((row.extraction as Partial<StoredExtraction> | null)?.extraction?.account.holder ?? null, ownName)])
	);
	// Opérations sans document (saisies, imports) : seul le nom du profil
	holders.set(NO_DOCUMENT, ownName);
	return holders;
};

/** Titulaire d'une opération : celui de son document et le nom du profil. */
const holderOf = (holders: ReadonlyMap<number, string | null>, documentId: number | null): string | null =>
	holders.get(documentId ?? NO_DOCUMENT) ?? holders.get(NO_DOCUMENT) ?? null;

/**
 * Recatégorise les opérations révisables avec les règles actuelles (règles apprises, virements internes, règles
 * standard), puis apparie les virements entre comptes du titulaire (même montant, sens opposé, comptes différents,
 * au plus 4 jours d'écart) pour qu'ils ne comptent ni en revenu ni en dépense. Idempotent.
 */
/**
 * Supprime les règles apprises trop génériques (« VIR SEPA », « AVOIR », « CHQ »… créées avant le garde-fou) et rend
 * révisables les opérations qu'elles avaient catégorisées d'office (origine `auto`, même catégorie, motif présent dans le
 * libellé) : elles sont recatégorisées par les règles précises. Les corrections de l'utilisateur ne sont jamais touchées.
 */
const purgeGenericRules = (tx: Tx): void => {
	const generic = tx
		.select({id: categoryRules.id, pattern: categoryRules.pattern, categoryId: categoryRules.categoryId})
		.from(categoryRules)
		.all()
		.filter((rule) => !isUsableRulePattern(rule.pattern));
	for (const rule of generic) {
		const pattern = normalizeLabel(rule.pattern);
		if (rule.categoryId !== null && pattern) {
			const affected = tx
				.select({id: transactions.id, label: transactions.label})
				.from(transactions)
				.where(and(eq(transactions.categoryOrigin, 'auto'), eq(transactions.categoryId, rule.categoryId)))
				.all()
				.filter((row) => normalizeLabel(row.label).includes(pattern) || merchantKeyOf(row.label.split(' · ')[0] ?? row.label).includes(pattern))
				.map((row) => row.id);
			if (affected.length) {
				tx.update(transactions).set({categoryId: null}).where(inArray(transactions.id, affected)).run();
			}
		}
		tx.delete(categoryRules).where(eq(categoryRules.id, rule.id)).run();
	}
};

export const recategorizeTransactions = (db: Db): {recategorized: number; paired: number} =>
	db.transaction((tx) => {
		purgeGenericRules(tx);
		const rules = learnedRules(tx);
		const holders = holdersByDocument(db);
		const ownInstitutions = tx.select({name: institutions.name}).from(institutions).all().map((row) => row.name);
		const rows = revisableRows(db, holders, ownInstitutions, rules);
		const categoryIds = new Map<string, number>();
		const categoryIdOf = (target: {name: string; group: CategoryGroup}): number => {
			const known = categoryIds.get(target.name) ?? ensureCategory(tx, target);
			categoryIds.set(target.name, known);
			return known;
		};
		let recategorized = 0;
		const current = new Map<number, {type: string; categoryId: number | null}>();
		// Virements reconnus seulement par appariement : catégorie à reprendre si leur contrepartie ne s'apparie plus
		const pairedOnly = new Map<number, {type: TransactionType; categoryId: number | null}>();
		for (const row of rows) {
			if (PATRIMONY_INCOME_TYPES.includes(row.type as TransactionType)) {
				const categoryId = categoryIdOf(PATRIMONY_INCOME_CATEGORY);
				if (row.categoryId !== categoryId) {
					tx.update(transactions).set({categoryId}).where(eq(transactions.id, row.id)).run();
					recategorized++;
				}
				current.set(row.id, {type: row.type, categoryId});
				continue;
			}
			const [label = row.label, ...rest] = row.label.split(' · ');
			const result = categorizeOperation({
				label,
				details: rest.join(' · ') || null,
				amountCents: row.amountCents,
				holder: holderOf(holders, row.documentId),
				rules,
				ownInstitutions,
			});
			const categoryId = result.category ? categoryIdOf(result.category) : null;
			// Un virement déjà reconnu par appariement le reste, faute de règle plus précise
			const keepTransfer = row.type === 'virement_interne' && result.origin === 'aucune';
			if (keepTransfer) {
				pairedOnly.set(row.id, {type: result.type, categoryId});
			}
			const next = keepTransfer ? {type: row.type, categoryId: row.categoryId} : {type: result.type, categoryId};
			current.set(row.id, next);
			if (next.type !== row.type || next.categoryId !== row.categoryId) {
				tx.update(transactions).set(next).where(eq(transactions.id, row.id)).run();
				recategorized++;
			}
		}
		const fallback = categoryIds.get(FALLBACK_INCOME) ?? tx.select({id: categories.id}).from(categories).where(eq(categories.name, FALLBACK_INCOME)).get()?.id ?? -1;
		const savingsCategoryIds = new Set(
			tx.select({id: categories.id}).from(categories).where(eq(categories.group, 'epargne')).all().map((c) => c.id)
		);
		// Candidats à l'appariement : toutes les opérations non quarantainées éligibles (y compris un côté déjà classé
		// en virement_interne, versement, retrait ou épargne), mais seules les lignes `auto` sont modifiées.
		const allActive = tx
			.select({
				id: transactions.id,
				accountId: transactions.accountId,
				date: transactions.date,
				amountCents: transactions.amountCents,
				type: transactions.type,
				categoryId: transactions.categoryId,
				categoryOrigin: transactions.categoryOrigin,
				label: transactions.label,
			})
			.from(transactions)
			.where(eq(transactions.quarantined, false))
			.all();
		const pairCandidates = allActive.filter((row) => {
			// Un paiement par carte n'est jamais la moitié d'un virement (remboursement d'un ami du même montant)
			if (isCardPaymentLabel(row.label)) {
				return false;
			}
			if (['virement_interne', 'versement', 'retrait'].includes(row.type)) {
				return true;
			}
			if (row.categoryId !== null && savingsCategoryIds.has(row.categoryId)) {
				return true;
			}
			return row.categoryOrigin === 'auto' && (row.categoryId === null || row.categoryId === fallback);
		});
		const byId = new Map(pairCandidates.map((row) => [row.id, row]));
		const pairs = pairInternalTransfers(pairCandidates.map((row) => ({...row, type: row.type as TransactionType})));
		const ids = pairs
			.flat()
			.filter((id) => {
				const row = byId.get(id);
				return row && row.categoryOrigin === 'auto' && (row.type !== 'virement_interne' || row.categoryId !== null);
			});
		for (let start = 0; start < ids.length; start += 500) {
			tx.update(transactions)
				.set({type: 'virement_interne', categoryId: null})
				.where(inArray(transactions.id, ids.slice(start, start + 500)))
				.run();
		}
		const stillPaired = new Set(pairs.flat());
		for (const [id, fallbackCategory] of pairedOnly) {
			if (!stillPaired.has(id)) {
				tx.update(transactions).set(fallbackCategory).where(eq(transactions.id, id)).run();
				recategorized++;
			}
		}
		return {recategorized, paired: ids.length};
	});

/** Dépenses sans catégorie regroupées par marchand, les plus lourdes d'abord. */
export const uncategorizedGroups = (db: Db, limit = 100): Array<UncategorizedGroupDto> => {
	const accountName = new Map(db.select({id: accounts.id, name: accounts.name}).from(accounts).all().map((a) => [a.id, a.name]));
	const rows = revisableRows(db).filter((row) => row.type === 'depense' && row.categoryId === null);
	const groups = new Map<string, {pattern: string; count: number; totalCents: number; lastDate: string; examples: Array<string>; accounts: Set<string>}>();
	for (const row of rows) {
		const pattern = merchantKeyOf(row.label);
		if (!pattern) {
			continue;
		}
		const group = groups.get(pattern) ?? {pattern, count: 0, totalCents: 0, lastDate: row.date, examples: [], accounts: new Set<string>()};
		group.count++;
		group.totalCents += -row.amountCents;
		group.lastDate = row.date > group.lastDate ? row.date : group.lastDate;
		if (group.examples.length < 3 && !group.examples.includes(row.label)) {
			group.examples.push(row.label);
		}
		group.accounts.add(accountName.get(row.accountId) ?? '');
		groups.set(pattern, group);
	}
	return [...groups.values()]
		.sort((a, b) => b.totalCents - a.totalCents)
		.slice(0, limit)
		.map((group) => ({...group, accounts: [...group.accounts].filter(Boolean)}));
};

/**
 * Motifs qui ne désignent aucun marchand : une règle sur l'un d'eux (« VIR SEPA », « CB ») catégoriserait d'un coup
 * des centaines d'opérations sans rapport entre elles.
 */
export {isTooGenericPattern} from '@core/documents/categorize';

export const categorizeGroupSchema = z.object({
	pattern: z.string().trim().min(1).max(120),
	categoryId: z.number().int().positive(),
});


/**
 * Catégorise un marchand : mémorise la règle (motif → catégorie, origine utilisateur) puis l'applique à toutes les
 * opérations révisables qui le contiennent, et aux relevés suivants. Un motif trop court ou générique (« CB », « PRLV »)
 * ne devient pas une règle : seules les dépenses du groupe affiché sont catégorisées, comme une correction manuelle.
 */
export const categorizeGroups = (db: Db, raw: unknown): {rules: number; recategorized: number} => {
	const items = z.array(categorizeGroupSchema).min(1).max(200).parse(raw);
	const known = new Set(db.select({id: categories.id}).from(categories).all().map((c) => c.id));
	for (const item of items) {
		if (!known.has(item.categoryId)) {
			throw new BadRequestError(`Catégorie ${item.categoryId} inconnue`);
		}
	}
	const asRule = (pattern: string): boolean => isUsableRulePattern(pattern);
	const direct = items.filter((item) => !asRule(normalizeLabel(item.pattern)));
	let categorizedDirectly = 0;
	if (direct.length) {
		const categoryOf = new Map(direct.map((item) => [normalizeLabel(item.pattern), item.categoryId]));
		const rows = revisableRows(db).filter((row) => row.type === 'depense' && row.categoryId === null);
		db.transaction((tx) => {
			for (const row of rows) {
				const categoryId = categoryOf.get(merchantKeyOf(row.label));
				if (categoryId !== undefined) {
					tx.update(transactions).set({categoryId, categoryOrigin: 'utilisateur'}).where(eq(transactions.id, row.id)).run();
					categorizedDirectly++;
				}
			}
		});
	}
	const rules = items.filter((item) => asRule(normalizeLabel(item.pattern)));
	db.transaction((tx) => {
		for (const item of rules) {
			const pattern = normalizeLabel(item.pattern);
			tx.insert(categoryRules)
				.values({pattern, categoryId: item.categoryId, type: null, origin: 'utilisateur'})
				.onConflictDoUpdate({target: categoryRules.pattern, set: {categoryId: item.categoryId, origin: 'utilisateur'}})
				.run();
		}
	});
	return {rules: rules.length, recategorized: categorizedDirectly + (rules.length ? recategorizeTransactions(db).recategorized : 0)};
};
