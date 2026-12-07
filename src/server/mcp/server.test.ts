import type {Db} from '@server/db/client';
import {openDatabase} from '@server/db/client';
import {auditLog, plannedExpenses, proposals} from '@server/db/schema';
import {seedDemo} from '@server/importers/seed-demo';
import {ensureReferenceData} from '@server/importers/writer';
import {accountIdOfKey, bearerTokenOf, createApiKey, revokeApiKey, verifyApiKey, type ApiKeyRow} from './keys';
import {handleMcpMessage} from './server';
import {runMcpTool} from './tools';
import {DateTime} from 'luxon';

const TODAY = DateTime.fromISO('2026-12-06');

const dummyKey = {id: 1, name: 'Test', prefix: 'of_test', hash: 'x', scope: 'ecriture', createdAt: '2026-01-01', lastUsedAt: null} as unknown as ApiKeyRow;

describe('serveur MCP', () => {
	it('renvoie les consignes complètes lors de la connexion initialize', async () => {
		const response = await handleMcpMessage({} as Db, dummyKey, {
			jsonrpc: '2.0',
			id: 1,
			method: 'initialize',
			params: {protocolVersion: '2025-06-18'},
		});
		expect(response).not.toBeNull();
		const result = (response as {result: {instructions: string; serverInfo: {name: string}}}).result;
		expect(result.serverInfo.name).toBe('open-finance');
		expect(result.instructions).toContain('Objectifs :');
		expect(result.instructions).toContain('Transactions :');
		expect(result.instructions).toContain('Budgets :');
		expect(result.instructions).toContain('Dépenses prévues');
		expect(result.instructions).toContain('Conseils :');
	});

	it('expose les outils de lecture seuls ou complets selon la portée et gère ping/erreurs', async () => {
		const readKey = {...dummyKey, scope: 'lecture'};
		const readList = await handleMcpMessage({} as Db, readKey, {jsonrpc: '2.0', id: 2, method: 'tools/list'});
		const readNames = ((readList as {result: {tools: Array<{name: string}>}}).result.tools ?? []).map((t) => t.name);
		expect(readNames).toContain('list_planned_expenses');
		expect(readNames).not.toContain('add_planned_expense');

		const writeList = await handleMcpMessage({} as Db, dummyKey, {jsonrpc: '2.0', id: 3, method: 'tools/list'});
		const writeNames = ((writeList as {result: {tools: Array<{name: string}>}}).result.tools ?? []).map((t) => t.name);
		expect(writeNames).toContain('list_planned_expenses');
		expect(writeNames).toContain('add_planned_expense');
		expect(writeNames).toContain('update_planned_expense');
		expect(writeNames).toContain('delete_planned_expense');

		expect(await handleMcpMessage({} as Db, dummyKey, {jsonrpc: '2.0', method: 'ping'})).toBeNull();
		expect(await handleMcpMessage({} as Db, dummyKey, {jsonrpc: '2.0', id: 4, method: 'ping'})).toEqual({
			jsonrpc: '2.0',
			id: 4,
			result: {},
		});
		const unknownMethod = (await handleMcpMessage({} as Db, dummyKey, {jsonrpc: '2.0', id: 5, method: 'nope'})) as {
			error: {code: number};
		};
		expect(unknownMethod.error.code).toBe(-32601);
	});

	it('crée, vérifie et révoque les clés d’API puis exécute outils financiers et dépenses prévues', async () => {
		const {db} = openDatabase(':memory:');
		ensureReferenceData(db);
		seedDemo(db, TODAY);

		const created = createApiKey(db, {name: 'Assistant', scope: 'ecriture'});
		expect(bearerTokenOf(`Bearer ${created.key}`)).toBe(created.key);
		expect(accountIdOfKey('of_alice.secret')).toBe('alice');
		const verified = verifyApiKey(db, `Bearer ${created.key}`);
		expect(verified?.id).toBe(created.row.id);

		const ctx = {db, today: TODAY, actor: `mcp:${created.row.name}`};
		for (const name of [
			'get_overview',
			'get_budget',
			'get_budget_forecast',
			'get_budget_insights',
			'get_budget_suggestion',
			'get_account_yields',
			'get_patrimony',
			'get_fi_status',
			'get_positions',
			'get_portfolio_at',
			'get_data_health',
			'list_goals',
			'get_profile',
			'get_debts',
			'list_categories',
			'list_uncategorized_groups',
			'list_documents',
			'get_budget_template',
		]) {
			const res = await runMcpTool(name, {}, 'ecriture', ctx);
			expect(res.ok).toBe(true);
		}

		// Mémoire des dépenses prévues : ajout, modification, consultation, suppression
		const added = await runMcpTool(
			'add_planned_expense',
			{name: 'Vacances été', month: '2027-07', amountEuros: 1500, note: 'Estimation train + hôtel'},
			'ecriture',
			ctx
		);
		expect(added.ok).toBe(true);
		const plannedId = db.select().from(plannedExpenses).all()[0]!.id;

		const updated = await runMcpTool(
			'update_planned_expense',
			{id: plannedId, amountEuros: 1750, note: 'Billets réservés'},
			'ecriture',
			ctx
		);
		expect(updated.ok).toBe(true);
		expect(db.select().from(plannedExpenses).all()[0]?.amountCents).toBe(175_000);

		const listed = await handleMcpMessage(db, created.row, {
			jsonrpc: '2.0',
			id: 10,
			method: 'tools/call',
			params: {name: 'list_planned_expenses', arguments: {}},
		});
		expect((listed as {result: {isError: boolean}}).result.isError).toBe(false);
		expect(db.select().from(auditLog).all()).toHaveLength(1);

		expect((await runMcpTool('delete_planned_expense', {id: plannedId}, 'ecriture', ctx)).ok).toBe(true);
		expect(db.select().from(plannedExpenses).all()).toHaveLength(0);

		// Propositions & catégorisation MCP
		const createdCat = await runMcpTool('create_category', {name: 'Loisirs test', group: 'envies'}, 'ecriture', ctx);
		expect(createdCat.ok).toBe(true);
		const uncat = (await runMcpTool('list_uncategorized_groups', {limit: 5}, 'ecriture', ctx)).result as Array<{pattern: string}>;
		const categoriesList = (await runMcpTool('list_categories', {}, 'ecriture', ctx)).result as Array<{id: number}>;
		if (uncat[0] && categoriesList[0]) {
			const catRes = await runMcpTool('categorize_groups', {items: [{pattern: uncat[0].pattern, categoryId: categoriesList[0].id}]}, 'ecriture', ctx);
			expect(catRes.ok).toBe(true);
		}
		const goalProp = await runMcpTool(
			'propose_goal',
			{nom: 'Tour du monde', type: 'autre', montant_cible: 5000, date_cible: '2028-06', explication: 'Projet mentionné'},
			'ecriture',
			ctx
		);
		expect(goalProp.ok).toBe(true);
		expect(db.select().from(proposals).all().length).toBeGreaterThanOrEqual(1);

		revokeApiKey(db, created.row.id);
		expect(verifyApiKey(db, `Bearer ${created.key}`)).toBeNull();
	});
});
