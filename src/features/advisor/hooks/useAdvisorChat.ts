import {API_URL} from '@config';
import type {ChatHistoryMessageDto, ChatStreamEvent} from '@core/interfaces/api';
import type {ChatMode} from '@core/interfaces/finance';
import {useQueryClient} from '@tanstack/react-query';
import {useCallback, useEffect, useRef, useState} from 'react';

export interface ChatMessage {
	readonly key: string;
	readonly role: 'user' | 'assistant';
	readonly content: string;
	/** Outils appelés pendant la réponse (affichés comme « données consultées ») */
	readonly tools: ReadonlyArray<string>;
	readonly error?: string;
}

export interface AdvisorChat {
	readonly messages: ReadonlyArray<ChatMessage>;
	readonly isStreaming: boolean;
	readonly isLoadingHistory: boolean;
	readonly send: (text: string) => Promise<void>;
	readonly stop: () => void;
	readonly clear: () => Promise<void>;
}

/** Lit un flux SSE `data: <json>\n\n` et rend chaque évènement. */
async function* readEvents(response: Response): AsyncGenerator<ChatStreamEvent> {
	const reader = response.body?.getReader();
	if (!reader) {
		return;
	}
	const decoder = new TextDecoder();
	let buffer = '';
	for (;;) {
		const {value, done} = await reader.read();
		if (done) {
			return;
		}
		buffer += decoder.decode(value, {stream: true});
		const chunks = buffer.split('\n\n');
		buffer = chunks.pop() ?? '';
		for (const chunk of chunks) {
			const line = chunk.trim();
			if (line.startsWith('data: ')) {
				yield JSON.parse(line.slice(6)) as ChatStreamEvent;
			}
		}
	}
}

/**
 * Conversation avec l'assistant d'un mode (conseiller ou objectifs) : historique enregistré côté serveur,
 * réponse en flux. Après une réponse, le cache est invalidé (un objectif a pu être créé ou modifié).
 */
export const useAdvisorChat = (mode: ChatMode): AdvisorChat => {
	const queryClient = useQueryClient();
	const [messages, setMessages] = useState<Array<ChatMessage>>([]);
	const [isStreaming, setStreaming] = useState(false);
	const [isLoadingHistory, setLoadingHistory] = useState(true);
	const abort = useRef<AbortController | null>(null);

	useEffect(() => {
		let cancelled = false;
		setLoadingHistory(true);
		void fetch(`${API_URL}/advisor/history?mode=${mode}`)
			.then((response) => (response.ok ? (response.json() as Promise<Array<ChatHistoryMessageDto>>) : []))
			.then((rows) => {
				if (!cancelled) {
					setMessages(rows.map((row) => ({key: String(row.id), role: row.role, content: row.content, tools: []})));
				}
			})
			.finally(() => !cancelled && setLoadingHistory(false));
		return () => {
			cancelled = true;
			abort.current?.abort();
		};
	}, [mode]);

	const updateLast = (update: (message: ChatMessage) => ChatMessage): void =>
		setMessages((current) => [...current.slice(0, -1), update(current[current.length - 1] as ChatMessage)]);

	const send = useCallback(
		async (text: string) => {
			const stamp = Date.now();
			setMessages((current) => [
				...current,
				{key: `u${stamp}`, role: 'user', content: text, tools: []},
				{key: `a${stamp}`, role: 'assistant', content: '', tools: []},
			]);
			setStreaming(true);
			abort.current = new AbortController();
			try {
				const response = await fetch(`${API_URL}/advisor/chat`, {
					method: 'POST',
					headers: {'Content-Type': 'application/json'},
					body: JSON.stringify({mode, message: text}),
					signal: abort.current.signal,
				});
				if (!response.ok) {
					const body = (await response.json().catch(() => ({}))) as {message?: string};
					updateLast((message) => ({...message, error: body.message ?? response.statusText}));
					return;
				}
				for await (const event of readEvents(response)) {
					if (event.type === 'token') {
						updateLast((message) => ({...message, content: message.content + event.content}));
					} else if (event.type === 'tool') {
						updateLast((message) => ({...message, tools: [...message.tools, event.name]}));
					} else if (event.type === 'error') {
						updateLast((message) => ({...message, error: event.message}));
					}
				}
			} catch (error) {
				if (!(error instanceof DOMException && error.name === 'AbortError')) {
					updateLast((message) => ({...message, error: error instanceof Error ? error.message : String(error)}));
				}
			} finally {
				setStreaming(false);
				void queryClient.invalidateQueries();
			}
		},
		[mode, queryClient]
	);

	const clear = useCallback(async () => {
		await fetch(`${API_URL}/advisor/history?mode=${mode}`, {method: 'DELETE'});
		setMessages([]);
	}, [mode]);

	return {messages, isStreaming, isLoadingHistory, send, stop: () => abort.current?.abort(), clear};
};
