import 'server-only';
import {DEFAULT_ENVELOPE, ESTIMATED_ASSET_CLASSES, SOURCE_RANK, type AssetClassCode} from '@core/interfaces/finance';
import {toCents} from '@core/metrics/money';
import type {Db, Tx} from '@server/db/client';
import {accounts, transactions} from '@server/db/schema';
import {BadRequestError} from '@server/http/responses';
import {assetClassIdOf, emptyReport, ensureInstitution, ensureReferenceData, upsertBalance} from '@server/importers/writer';
import {and, eq, inArray} from 'drizzle-orm';
import {z} from 'zod';
import {NotFoundError} from './goals-write';

const ASSET_CLASSES = ESTIMATED_ASSET_CLASSES as unknown as [string, ...Array<string>];

export const assetPurchaseSchema = z.object({
	transactionId: z.number().int().positive(),
	name: z.string().trim().min(1).max(120),
	assetClass: z.enum(ASSET_CLASSES),
	/** Valeur du bien à l'achat, en euros ; par défaut le montant payé */
	value: z.number().min(0).nullish(),
});

export const linkAssetSchema = z.object({
	transactionIds: z.array(z.number().int().positive()).min(1).max(200),
	assetAccountId: z.number().int().positive().nullable(),
});

export const ASSET_SALE_MODES = ['reprise', 'bancaire', 'especes'] as const;
export type AssetSaleMode = (typeof ASSET_SALE_MODES)[number];

export const assetSaleSchema = z.object({
	accountId: z.number().int().positive(),
	mode: z.enum(ASSET_SALE_MODES),
	date: z.string().date(),
	/** Montant de cession ou reprise en euros (ignoré en mode `bancaire`, lu sur l'opération) */
	amount: z.number().min(0).optional(),
	/** Opération bancaire créditrice (mode `bancaire`) */
	transactionId: z.number().int().positive().optional(),
	/** Bien acquis en échange (mode `reprise`) */
	targetAssetAccountId: z.number().int().positive().optional(),
	label: z.string().trim().max(200).optional(),
});

/**
 * Un achat qui est un bien (véhicule, objet de valeur…) : le bien devient un compte suivi à part, estimé à son prix
 * d'achat à la date de l'opération, et l'opération passe en virement interne (l'argent a changé de forme, il n'est pas
 * dépensé). Aucune décote automatique n'est inventée : Santé des données rappelle de mettre à jour sa valeur.
 */
export const recordAssetPurchase = (db: Db, payload: unknown): {accountId: number} => {
	const input = assetPurchaseSchema.parse(payload);
	const operation = db.select().from(transactions).where(eq(transactions.id, input.transactionId)).get();
	if (!operation) {
		throw new NotFoundError(`Opération ${input.transactionId} introuvable`);
	}
	if (operation.amountCents >= 0) {
		throw new BadRequestError("Seule une sortie d'argent peut être l'achat d'un bien.");
	}
	ensureReferenceData(db);
	return db.transaction((tx) => {
		const created = tx
			.insert(accounts)
			.values({
				key: `bien-${input.transactionId}-${Date.now().toString(36)}`,
				name: input.name,
				institutionId: ensureInstitution(tx, input.name),
				assetClassId: assetClassIdOf(tx, input.assetClass),
				envelope: DEFAULT_ENVELOPE[input.assetClass as AssetClassCode],
				currency: 'EUR',
				manual: true,
			})
			.returning({id: accounts.id})
			.get();
		const valueCents = input.value === null || input.value === undefined ? -operation.amountCents : toCents(input.value);
		upsertBalance(tx, emptyReport(), {accountId: created.id, date: operation.date, valueCents, source: {label: 'saisie', kind: 'saisie'}});
		tx.update(transactions)
			.set({type: 'virement_interne', categoryId: null, assetAccountId: created.id, categoryOrigin: 'utilisateur'})
			.where(eq(transactions.id, operation.id))
			.run();
		return {accountId: created.id};
	});
};

/**
 * Rattache ou détache une ou plusieurs opérations à un bien patrimonial déjà créé (`envelope === 'bien'`).
 * Au rattachement, l'opération passe en virement interne sans catégorie (hors dépenses budgétaires) sans écraser
 * la valorisation actuelle du bien ; `assetAccountId: null` supprime le lien.
 */
export const linkTransactionsToAsset = (db: Db, payload: unknown): {updated: number; assetAccountId: number | null} => {
	const input = linkAssetSchema.parse(payload);
	if (input.assetAccountId !== null) {
		const asset = db
			.select({id: accounts.id, envelope: accounts.envelope})
			.from(accounts)
			.where(and(eq(accounts.id, input.assetAccountId), eq(accounts.envelope, 'bien')))
			.get();
		if (!asset) {
			throw new NotFoundError(`Bien patrimonial ${input.assetAccountId} introuvable`);
		}
		const rows = db
			.select({id: transactions.id, amountCents: transactions.amountCents, type: transactions.type})
			.from(transactions)
			.where(inArray(transactions.id, input.transactionIds))
			.all();
		const invalid = rows.filter((row) => row.amountCents >= 0 || row.type === 'achat_titre' || row.type === 'vente_titre');
		if (invalid.length > 0) {
			throw new BadRequestError(
				`Seules les sorties d'argent (hors ordres de titres) peuvent être rattachées à un bien (opérations refusées : ${invalid.map((r) => r.id).join(', ')})`
			);
		}
	}
	const updated = db
		.update(transactions)
		.set(
			input.assetAccountId === null
				? {assetAccountId: null}
				: {
						assetAccountId: input.assetAccountId,
						type: 'virement_interne',
						categoryId: null,
						goalId: null,
						categoryOrigin: 'utilisateur',
					}
		)
		.where(inArray(transactions.id, input.transactionIds))
		.returning({id: transactions.id})
		.all();
	return {updated: updated.length, assetAccountId: input.assetAccountId};
};

const upsertManualAssetTx = (
	tx: Tx,
	{
		accountId,
		assetAccountId,
		date,
		amountCents,
		label,
		sourceId,
	}: {accountId: number; assetAccountId: number; date: string; amountCents: number; label: string; sourceId: string}
): void => {
	tx.insert(transactions)
		.values({
			accountId,
			assetAccountId,
			date,
			amountCents,
			label: label.slice(0, 200),
			type: 'virement_interne',
			categoryId: null,
			goalId: null,
			categoryOrigin: 'utilisateur',
			source: 'saisie',
			sourceRank: SOURCE_RANK.saisie,
			sourceId,
		})
		.onConflictDoUpdate({
			target: transactions.sourceId,
			set: {date, amountCents, label: label.slice(0, 200), accountId, assetAccountId},
		})
		.run();
};

/**
 * Enregistre la cession, la reprise sur un autre bien ou la vente en espèces d'un bien patrimonial (`envelope === 'bien'`) :
 * ramène sa valeur à 0 € à la date de cession, le marque inactif et trace le produit de cession pour le calcul de
 * plus ou moins-value sans perturber les comptes bancaires ni créer de faux revenus budgétaires.
 */
export const recordAssetSale = (
	db: Db,
	payload: unknown
): {accountId: number; proceedsCents: number; active: boolean} => {
	const input = assetSaleSchema.parse(payload);
	const asset = db
		.select({id: accounts.id, name: accounts.name, envelope: accounts.envelope})
		.from(accounts)
		.where(and(eq(accounts.id, input.accountId), eq(accounts.envelope, 'bien')))
		.get();
	if (!asset) {
		throw new NotFoundError(`Bien patrimonial ${input.accountId} introuvable`);
	}

	return db.transaction((tx) => {
		let saleDate = input.date;
		let saleCents = toCents(input.amount ?? 0);

		if (input.mode === 'bancaire') {
			if (!input.transactionId) {
				throw new BadRequestError("Précisez l'opération bancaire de vente.");
			}
			const bankTx = db.select().from(transactions).where(eq(transactions.id, input.transactionId)).get();
			if (!bankTx) {
				throw new NotFoundError(`Opération ${input.transactionId} introuvable`);
			}
			if (bankTx.amountCents <= 0) {
				throw new BadRequestError("Seule une entrée d'argent peut être liée à la vente d'un bien.");
			}
			saleDate = bankTx.date;
			saleCents = bankTx.amountCents;
			tx.update(transactions)
				.set({
					assetAccountId: asset.id,
					type: 'virement_interne',
					categoryId: null,
					goalId: null,
					categoryOrigin: 'utilisateur',
				})
				.where(eq(transactions.id, bankTx.id))
				.run();
		} else if (input.mode === 'reprise') {
			if (!input.targetAssetAccountId || input.targetAssetAccountId === asset.id) {
				throw new BadRequestError('Précisez un autre bien cible pour la reprise.');
			}
			const target = tx
				.select({id: accounts.id, name: accounts.name, envelope: accounts.envelope})
				.from(accounts)
				.where(and(eq(accounts.id, input.targetAssetAccountId), eq(accounts.envelope, 'bien')))
				.get();
			if (!target) {
				throw new NotFoundError(`Bien cible ${input.targetAssetAccountId} introuvable`);
			}
			if (input.amount === undefined) {
				throw new BadRequestError('Précisez le montant de reprise.');
			}
			const outLabel = input.label?.trim() || `Cession — Reprise sur ${target.name}`;
			const inLabel = input.label?.trim() || `Reprise de ${asset.name}`;
			upsertManualAssetTx(tx, {
				accountId: asset.id,
				assetAccountId: asset.id,
				date: saleDate,
				amountCents: saleCents,
				label: outLabel,
				sourceId: `asset-sale:${asset.id}:reprise`,
			});
			upsertManualAssetTx(tx, {
				accountId: target.id,
				assetAccountId: target.id,
				date: saleDate,
				amountCents: -saleCents,
				label: inLabel,
				sourceId: `asset-sale:${asset.id}:tradein:${target.id}`,
			});
		} else {
			if (input.amount === undefined) {
				throw new BadRequestError('Précisez le montant de cession.');
			}
			const cashLabel = input.label?.trim() || 'Cession en espèces';
			upsertManualAssetTx(tx, {
				accountId: asset.id,
				assetAccountId: asset.id,
				date: saleDate,
				amountCents: saleCents,
				label: cashLabel,
				sourceId: `asset-sale:${asset.id}:especes`,
			});
		}

		upsertBalance(tx, emptyReport(), {
			accountId: asset.id,
			date: saleDate,
			valueCents: 0,
			source: {label: 'saisie', kind: 'saisie'},
		});
		tx.update(accounts).set({active: false}).where(eq(accounts.id, asset.id)).run();
		return {accountId: asset.id, proceedsCents: saleCents, active: false};
	});
};
