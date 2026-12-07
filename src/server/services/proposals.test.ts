import {openDatabase} from '@server/db/client';
import {goals, profile, proposals} from '@server/db/schema';
import {ensureReferenceData} from '@server/importers/writer';
import {deleteGoal} from './goals-write';
import {createProposal, decideProposal} from './proposals';
import {eq} from 'drizzle-orm';

const setup = () => {
	const {db} = openDatabase(':memory:');
	ensureReferenceData(db);
	return db;
};

const goalPayload = {name: 'Apport immobilier', type: 'immobilier', targetCents: 3_000_000, targetDate: '2027-06-01'};

describe('propositions MCP', () => {
	it('ne crée l’objectif qu’à l’acceptation et refuse une seconde décision', () => {
		const db = setup();
		const proposal = createProposal(db, {kind: 'creer_objectif', payload: goalPayload, origin: 'mcp:Claude'});
		expect(db.select().from(goals).all()).toHaveLength(0);

		decideProposal(db, proposal.id, true);
		const [goal] = db.select().from(goals).all();
		expect(goal?.name).toBe('Apport immobilier');
		expect(() => decideProposal(db, proposal.id, true)).toThrow('déjà été traitée');
	});

	it('refuse une proposition sans rien écrire en base', () => {
		const db = setup();
		const proposal = createProposal(db, {kind: 'creer_objectif', payload: goalPayload, origin: 'mcp:Claude'});
		decideProposal(db, proposal.id, false);
		expect(db.select().from(goals).all()).toHaveLength(0);
	});

	it('refuse une proposition invalide dès sa création', () => {
		const db = setup();
		expect(() => createProposal(db, {kind: 'creer_objectif', payload: {name: 'Sans type'}, origin: 'mcp:Claude'})).toThrow();
		expect(() => createProposal(db, {kind: 'modifier_objectif', payload: {targetCents: 3_500_000}, origin: 'mcp:Claude'})).toThrow('non précisé');
	});

	it('applique le profil accepté et date l’évaluation du risque', () => {
		const db = setup();
		const proposal = createProposal(db, {kind: 'profil', payload: {riskTolerance: 'prudent', retirementAge: 64, interviewDone: true}, origin: 'mcp:Claude'});
		decideProposal(db, proposal.id, true);
		const row = db.select().from(profile).get();
		expect(row?.riskTolerance).toBe('prudent');
		expect(row?.retirementAge).toBe(64);
		expect(row?.riskAssessedAt).not.toBeNull();
	});

	it('refuse les propositions en attente quand un objectif est supprimé', () => {
		const db = setup();
		const created = createProposal(db, {kind: 'creer_objectif', payload: goalPayload, origin: 'mcp:Claude'});
		const decided = decideProposal(db, created.id, true);
		const goalId = decided.goalId as number;
		const pending = createProposal(db, {kind: 'modifier_objectif', payload: {targetCents: 3_500_000}, origin: 'mcp:Claude', goalId});

		deleteGoal(db, goalId);
		expect(db.select().from(proposals).where(eq(proposals.id, pending.id)).get()?.status).toBe('refusee');
	});
});
