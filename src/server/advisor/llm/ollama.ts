import 'server-only';
import {OLLAMA_HOST, OLLAMA_MODEL} from '@server/env';
import {Ollama, type Message, type Tool} from 'ollama';
import type {LlmChunk, LlmMessage, LlmProvider, LlmToolDefinition} from './provider';

const toOllamaMessage = (message: LlmMessage): Message => ({
	role: message.role,
	content: message.content,
	tool_calls: message.toolCalls?.map((call) => ({function: {name: call.name, arguments: call.arguments}})),
	tool_name: message.toolName,
});

const toOllamaTool = (tool: LlmToolDefinition): Tool => ({
	type: 'function',
	// parameters : schéma JSON produit par zod, conforme au format attendu par Ollama
	function: {name: tool.name, description: tool.description, parameters: tool.parameters as Tool['function']['parameters']},
});

/** Fournisseur Ollama : serveur local intégré à l'image `open-finance-assistant`. */
export const createOllamaProvider = (host: string = OLLAMA_HOST, model: string = OLLAMA_MODEL): LlmProvider => {
	const client = new Ollama({host});
	return {
		name: 'ollama',
		model,
		isAvailable: async () => {
			try {
				const {models} = await client.list();
				return models.some((m) => m.name === model || m.name === `${model}:latest`);
			} catch (error) {
				console.warn(`Ollama indisponible (${host}) :`, error instanceof Error ? error.message : error);
				return false;
			}
		},
		chat: async function* ({messages, tools, temperature}): AsyncIterable<LlmChunk> {
			const stream = await client.chat({
				model,
				messages: messages.map(toOllamaMessage),
				tools: tools.map(toOllamaTool),
				stream: true,
				options: {temperature},
			});
			for await (const part of stream) {
				yield {
					content: part.message.content ?? '',
					toolCalls: (part.message.tool_calls ?? []).map((call) => ({
						name: call.function.name,
						arguments: call.function.arguments ?? {},
					})),
					done: part.done,
				};
			}
		},
	};
};
