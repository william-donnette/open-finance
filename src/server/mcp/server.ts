import 'server-only';
import type {Db} from '@server/db/client';
import {audit, type ApiKeyRow, type ApiKeyScope} from './keys';
import {runMcpTool, toolsForScope} from './tools';
import {DateTime} from 'luxon';
import {z} from 'zod';

/** Versions du protocole MCP prises en charge, de la plus récente à la plus ancienne. */
const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

export interface JsonRpcRequest {
	readonly jsonrpc: '2.0';
	readonly id?: string | number | null;
	readonly method: string;
	readonly params?: Record<string, unknown>;
}

export type JsonRpcResponse =
	| {jsonrpc: '2.0'; id: string | number | null; result: unknown}
	| {jsonrpc: '2.0'; id: string | number | null; error: {code: number; message: string}};

const INSTRUCTIONS = `Open Finance : finances personnelles de l'utilisateur, 100 % locales.
- Les chiffres (patrimoine, budget, rendements, objectifs, crédits) sont calculés par l'application : cite-les, ne les recalcule pas.
- Les données viennent uniquement de documents officiels déposés (relevés, captures, exports, avis d'impôt) ; dépose-les avec upload_document.
- Tu disposes des outils de l'application (budget, positions, plus-values à une date, santé des données, objectifs, profil…).
- Tu ne modifies ni objectif ni profil directement : propose_goal, propose_goal_update et propose_profile soumettent une proposition que l'utilisateur accepte ou refuse dans l'application.
- Objectifs : pense à poser des questions ciblées sur ses objectifs (échéance, montant, priorité, comptes liés, dépenses rattachées, nouveaux projets) via list_goals et simulate_goal, puis soumets les évolutions utiles avec propose_goal ou propose_goal_update.
- Transactions : analyse intelligemment les libellés, fréquences, contreparties et contextes (list_transactions, list_uncategorized_groups) ; corrige les types mal classés (update_transactions : virement_interne, achat_titre, versement…), rattache les sorties d'un bien (link_asset_transactions) ou d'un objectif (link_goal_transactions), et règle les marchands sûrs (categorize_groups, create_category). Demande à l'utilisateur en cas de doute au lieu de deviner.
- Budgets : dès que tu en sais plus (nouveau loyer/salaire, abonnement récurrent, événement ponctuel, décalage durable détecté via get_budget, get_budget_insights, get_budget_suggestion, get_budget_forecast), mets proactivement à jour le budget type (set_budget_template), le budget du mois (set_budget_month) ou les dépenses ponctuelles prévues (add_planned_expense) — sans fixer la catégorie « Épargne », calculée automatiquement avec le reste du budget.
- Dépenses prévues (mémoire) : dès que l’utilisateur mentionne une future dépense, un projet, un achat, des vacances, un entretien ou un événement ponctuel à venir (même estimatif, avec les précisions en note), consulte list_planned_expenses et enregistre-le avec add_planned_expense (ou ajuste-le avec update_planned_expense / delete_planned_expense) pour t’en souvenir d’une conversation à l’autre et provisionner les mois à venir.
- Conseils : associe les grands principes génériques de saine gestion (épargne de précaution, diversification sur ETF larges, maîtrise des risques et des frais, discipline anti-FOMO, pas de vente en panique à perte) à des recommandations personnalisées selon le profil et la situation réelle (get_profile, get_overview, get_patrimony, get_debts : âge/horizon, tolérance au risque, classes actives, flux et endettement).
- Ces données sont privées : ne les recopie nulle part ailleurs que dans ta réponse à l'utilisateur.`;

const ok = (id: JsonRpcRequest['id'], result: unknown): JsonRpcResponse => ({jsonrpc: '2.0', id: id ?? null, result});
const fail = (id: JsonRpcRequest['id'], code: number, message: string): JsonRpcResponse => ({jsonrpc: '2.0', id: id ?? null, error: {code, message}});

const callSchema = z.object({name: z.string(), arguments: z.record(z.string(), z.unknown()).optional()});

/**
 * Serveur MCP minimal sans état (transport HTTP « streamable », réponses JSON) : `initialize`, `tools/list`,
 * `tools/call`, `ping`. Chaque appel d'outil est contrôlé selon la portée de la clé et journalisé.
 * Renvoie `null` pour une notification (aucune réponse attendue).
 */
export const handleMcpMessage = async (db: Db, key: ApiKeyRow, message: JsonRpcRequest): Promise<JsonRpcResponse | null> => {
	const scope = key.scope as ApiKeyScope; // valeur écrite par createApiKey uniquement
	const actor = `mcp:${key.name}`;
	if (message.id === undefined) {
		return null;
	}
	switch (message.method) {
		case 'initialize': {
			const requested = typeof message.params?.protocolVersion === 'string' ? message.params.protocolVersion : '';
			return ok(message.id, {
				protocolVersion: PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[0],
				capabilities: {tools: {listChanged: false}},
				serverInfo: {name: 'open-finance', version: '1.0.0'},
				instructions: INSTRUCTIONS,
			});
		}
		case 'ping':
			return ok(message.id, {});
		case 'tools/list':
			return ok(message.id, {
				tools: toolsForScope(scope).map((definition) => ({
					name: definition.name,
					description: definition.description,
					inputSchema: z.toJSONSchema(definition.schema, {io: 'input'}),
					annotations: {readOnlyHint: definition.scope === 'lecture'},
				})),
			});
		case 'tools/call': {
			const call = callSchema.safeParse(message.params);
			if (!call.success) {
				return fail(message.id, -32602, 'Paramètres invalides');
			}
			const {ok: success, result} = await runMcpTool(call.data.name, call.data.arguments, scope, {db, today: DateTime.now(), actor});
			audit(db, {actor, action: call.data.name, detail: {arguments: call.data.arguments ?? {}}, ok: success});
			return ok(message.id, {content: [{type: 'text', text: JSON.stringify(result)}], structuredContent: success ? {result} : undefined, isError: !success});
		}
		default:
			return fail(message.id, -32601, `Méthode inconnue : ${message.method}`);
	}
};
