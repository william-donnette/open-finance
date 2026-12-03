/**
 * Contrat d'un fournisseur de LLM. L'image `open-finance-assistant` utilise Ollama (intégré à l'image) ;
 * l'image `open-finance` branchera un fournisseur à clé d'API derrière la même interface.
 */
export interface LlmToolCall {
	readonly name: string;
	readonly arguments: Record<string, unknown>;
}

export interface LlmMessage {
	readonly role: 'system' | 'user' | 'assistant' | 'tool';
	readonly content: string;
	readonly toolCalls?: ReadonlyArray<LlmToolCall>;
	/** Nom de l'outil dont ce message porte le résultat (`role: 'tool'`) */
	readonly toolName?: string;
}

export interface LlmToolDefinition {
	readonly name: string;
	readonly description: string;
	/** Schéma JSON des arguments */
	readonly parameters: Record<string, unknown>;
}

/** Morceau de réponse en flux : texte partiel, appels d'outils, ou fin. */
export interface LlmChunk {
	readonly content: string;
	readonly toolCalls: ReadonlyArray<LlmToolCall>;
	readonly done: boolean;
}

export interface LlmProvider {
	readonly name: string;
	readonly model: string;
	/** Vrai si le serveur répond et que le modèle est installé */
	readonly isAvailable: () => Promise<boolean>;
	readonly chat: (params: {
		messages: ReadonlyArray<LlmMessage>;
		tools: ReadonlyArray<LlmToolDefinition>;
		temperature: number;
	}) => AsyncIterable<LlmChunk>;
}
