import 'server-only';
import type {ChatStreamEvent} from '@core/interfaces/api';
import type {ChatMode} from '@core/interfaces/finance';
import type {Db} from '@server/db/client';
import {chatMessages, goals, profile} from '@server/db/schema';
import {OLLAMA_TEMPERATURE} from '@server/env';
import {asc, eq} from 'drizzle-orm';
import {DateTime} from 'luxon';
import {createOllamaProvider} from './llm/ollama';
import type {LlmMessage, LlmProvider, LlmToolCall} from './llm/provider';
import {systemPromptFor} from './prompts';
import {executeTool, toolDefinitions} from './tools';

/** Au plus 5 tours d'appels d'outils avant la réponse finale (spec). */
const MAX_TOOL_ROUNDS = 5;
/** Messages d'historique renvoyés au modèle : au-delà, le contexte d'un petit modèle sature. */
const HISTORY_LIMIT = 30;

let defaultProvider: LlmProvider | undefined;
export const getLlmProvider = (): LlmProvider => {
	defaultProvider ??= createOllamaProvider();
	return defaultProvider;
};

const loadHistory = (db: Db, mode: ChatMode): Array<LlmMessage> =>
	db
		.select()
		.from(chatMessages)
		.where(eq(chatMessages.mode, mode))
		.orderBy(asc(chatMessages.id))
		.all()
		.slice(-HISTORY_LIMIT)
		.map((row) => ({
			role: row.role as LlmMessage['role'], // rôles écrits par cette boucle uniquement
			content: row.content,
			toolCalls: row.toolCalls ?? undefined,
			toolName: row.toolName ?? undefined,
		}));

const saveMessage = (db: Db, mode: ChatMode, message: LlmMessage): void => {
	db.insert(chatMessages)
		.values({
			mode,
			role: message.role,
			content: message.content,
			toolCalls: message.toolCalls ? [...message.toolCalls] : null,
			toolName: message.toolName ?? null,
		})
		.run();
};

const needsInterview = (db: Db): boolean => {
	const row = db.select({done: profile.interviewDone, birthYear: profile.birthYear}).from(profile).where(eq(profile.id, 1)).get();
	const hasGoals = db.select({id: goals.id}).from(goals).limit(1).all().length > 0;
	return !row?.done && !row?.birthYear && !hasGoals;
};

/**
 * Une question de l'utilisateur : envoie historique + prompt système + outils au modèle ; exécute les appels
 * d'outils (résultats en `role: tool`) et relance, au plus 5 fois ; la réponse finale est diffusée morceau par morceau.
 */
export const runChat = async ({
	db,
	mode,
	userMessage,
	emit,
	provider = getLlmProvider(),
	today = DateTime.now(),
}: {
	db: Db;
	mode: ChatMode;
	userMessage: string;
	emit: (event: ChatStreamEvent) => void;
	provider?: LlmProvider;
	today?: DateTime;
}): Promise<void> => {
	const system: LlmMessage = {
		role: 'system',
		content: systemPromptFor(mode, {today: today.setLocale('fr').toFormat('cccc d LLLL yyyy'), needsInterview: needsInterview(db)}),
	};
	const user: LlmMessage = {role: 'user', content: userMessage};
	saveMessage(db, mode, user);
	const conversation: Array<LlmMessage> = [...loadHistory(db, mode)];
	const tools = toolDefinitions(mode);

	for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
		let content = '';
		const toolCalls: Array<LlmToolCall> = [];
		// Au dernier tour, plus d'outils : le modèle doit conclure avec ce qu'il a
		const offeredTools = round === MAX_TOOL_ROUNDS ? [] : tools;
		for await (const chunk of provider.chat({messages: [system, ...conversation], tools: offeredTools, temperature: OLLAMA_TEMPERATURE})) {
			if (chunk.content) {
				content += chunk.content;
				emit({type: 'token', content: chunk.content});
			}
			toolCalls.push(...chunk.toolCalls);
		}

		if (toolCalls.length === 0) {
			saveMessage(db, mode, {role: 'assistant', content});
			emit({type: 'done'});
			return;
		}

		const assistant: LlmMessage = {role: 'assistant', content, toolCalls};
		conversation.push(assistant);
		saveMessage(db, mode, assistant);
		for (const call of toolCalls) {
			emit({type: 'tool', name: call.name, arguments: call.arguments});
			const {ok, result} = executeTool(call.name, call.arguments, {db, today});
			emit({type: 'tool_result', name: call.name, ok});
			const toolMessage: LlmMessage = {role: 'tool', content: JSON.stringify(result), toolName: call.name};
			conversation.push(toolMessage);
			saveMessage(db, mode, toolMessage);
		}
	}
	emit({type: 'done'});
};

/**
 * Réponse unique sans flux (rapport mensuel) : même boucle, texte final renvoyé.
 * La question n'est pas enregistrée dans l'historique du chat.
 */
export const askOnce = async ({db, prompt, provider = getLlmProvider(), today = DateTime.now()}: {db: Db; prompt: string; provider?: LlmProvider; today?: DateTime}): Promise<string> => {
	const messages: Array<LlmMessage> = [
		{role: 'system', content: systemPromptFor('conseiller', {today: today.toISODate() ?? '', needsInterview: false})},
		{role: 'user', content: prompt},
	];
	const tools = toolDefinitions('conseiller');
	for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
		let content = '';
		const toolCalls: Array<LlmToolCall> = [];
		for await (const chunk of provider.chat({messages, tools: round === MAX_TOOL_ROUNDS ? [] : tools, temperature: OLLAMA_TEMPERATURE})) {
			content += chunk.content;
			toolCalls.push(...chunk.toolCalls);
		}
		if (toolCalls.length === 0) {
			return content;
		}
		messages.push({role: 'assistant', content, toolCalls});
		for (const call of toolCalls) {
			messages.push({role: 'tool', content: JSON.stringify(executeTool(call.name, call.arguments, {db, today}).result), toolName: call.name});
		}
	}
	return '';
};
