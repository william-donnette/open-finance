import type {Db} from '@server/db/client';
import type {ApiKeyRow} from './keys';
import {handleMcpMessage} from './server';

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

	it('expose les outils de gestion des dépenses prévues sur une clé d’écriture', async () => {
		const response = await handleMcpMessage({} as Db, dummyKey, {
			jsonrpc: '2.0',
			id: 2,
			method: 'tools/list',
		});
		const names = ((response as {result: {tools: Array<{name: string}>}}).result.tools ?? []).map((tool) => tool.name);
		expect(names).toContain('list_planned_expenses');
		expect(names).toContain('add_planned_expense');
		expect(names).toContain('update_planned_expense');
		expect(names).toContain('delete_planned_expense');
	});
});
