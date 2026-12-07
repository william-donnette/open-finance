import 'server-only';
import type {ProposalKind} from '@core/interfaces/finance';
import type {Db} from '@server/db/client';
import {conversations, profile, proposals} from '@server/db/schema';
import {BadRequestError} from '@server/http/responses';
import {createGoal, goalInputSchema, goalUpdateSchema, NotFoundError, profileSchema, saveProfile, updateGoal} from '@server/services/goals-write';
import {and, desc, eq} from 'drizzle-orm';
import {z} from 'zod';

export {PROPOSAL_KINDS, type ProposalKind} from '@core/interfaces/finance';

export type ProposalRow = typeof proposals.$inferSelect;

/** Contenu attendu de chaque proposition, validé dès sa création (une proposition invalide n'est jamais montrée). */
const PAYLOAD_SCHEMAS: Record<ProposalKind, z.ZodType> = {
	creer_objectif: goalInputSchema,
	modifier_objectif: goalUpdateSchema,
	profil: profileSchema,
};

/**
 * Enregistre une proposition d'un assistant ou d'un client MCP, en attente de la décision de l'utilisateur.
 * Une nouvelle proposition remplace la précédente encore en attente du même fil et du même type.
 */
export const createProposal = (
	db: Db,
	{kind, payload, rationale, origin, conversationId = null, goalId = null}: {kind: ProposalKind; payload: Record<string, unknown>; rationale?: string | null; origin: string; conversationId?: number | null; goalId?: number | null}
): ProposalRow => {
	PAYLOAD_SCHEMAS[kind].parse(payload);
	if (kind === 'modifier_objectif' && goalId === null) {
		throw new BadRequestError('Objectif à modifier non précisé');
	}
	return db.transaction((tx) => {
		if (conversationId !== null) {
			tx.update(proposals)
				.set({status: 'remplacee', decidedAt: new Date().toISOString()})
				.where(and(eq(proposals.conversationId, conversationId), eq(proposals.kind, kind), eq(proposals.status, 'en_attente')))
				.run();
		}
		return tx.insert(proposals).values({kind, payload, rationale: rationale ?? null, origin, conversationId, goalId}).returning().get();
	});
};

/** Propositions en attente (toutes, ou celles d'un fil). */
export const pendingProposals = (db: Db, conversationId?: number): Array<ProposalRow> =>
	db
		.select()
		.from(proposals)
		.where(conversationId === undefined ? eq(proposals.status, 'en_attente') : and(eq(proposals.status, 'en_attente'), eq(proposals.conversationId, conversationId)))
		.orderBy(desc(proposals.id))
		.all();

/**
 * Décision de l'utilisateur. Acceptée, la proposition est appliquée (création ou modification de l'objectif,
 * profil et paramètres) ; un objectif créé est rattaché au fil de discussion qui l'a proposé.
 */
export const decideProposal = (db: Db, id: number, accept: boolean): ProposalRow => {
	const proposal = db.select().from(proposals).where(eq(proposals.id, id)).get();
	if (!proposal) {
		throw new NotFoundError(`Proposition ${id} introuvable`);
	}
	if (proposal.status !== 'en_attente') {
		throw new BadRequestError('Cette proposition a déjà été traitée');
	}
	return db.transaction((tx) => {
		let goalId = proposal.goalId;
		if (accept) {
			const kind = proposal.kind as ProposalKind; // valeurs écrites par createProposal uniquement
			if (kind === 'creer_objectif') {
				goalId = createGoal(tx, proposal.payload).id;
				if (proposal.conversationId !== null) {
					tx.update(conversations).set({goalId, updatedAt: new Date().toISOString()}).where(eq(conversations.id, proposal.conversationId)).run();
				}
			} else if (kind === 'modifier_objectif' && goalId !== null) {
				updateGoal(tx, goalId, proposal.payload);
			} else if (kind === 'profil') {
				saveProfile(tx, proposal.payload);
				tx.update(profile).set({riskAssessedAt: new Date().toISOString()}).where(eq(profile.id, 1)).run();
			}
		}
		return tx
			.update(proposals)
			.set({status: accept ? 'acceptee' : 'refusee', goalId, decidedAt: new Date().toISOString()})
			.where(eq(proposals.id, id))
			.returning()
			.get();
	});
};
