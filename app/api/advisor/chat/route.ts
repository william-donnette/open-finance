import type {ChatStreamEvent} from '@core/interfaces/api';
import {CHAT_MODES} from '@core/interfaces/finance';
import {runChat} from '@server/advisor/chat';
import {getDb} from '@server/db/client';
import {errorResponse} from '@server/http/responses';
import {type NextRequest} from 'next/server';
import {z} from 'zod';

export const dynamic = 'force-dynamic';

const bodySchema = z.object({mode: z.enum(CHAT_MODES), message: z.string().trim().min(1).max(4000)});

/** Question à l'assistant : réponse en flux SSE (`data: <ChatStreamEvent JSON>`). */
export async function POST(request: NextRequest): Promise<Response> {
	let body: z.infer<typeof bodySchema>;
	try {
		body = bodySchema.parse(await request.json());
	} catch (error) {
		return errorResponse(error);
	}
	const encoder = new TextEncoder();
	const stream = new ReadableStream<Uint8Array>({
		start: async (controller) => {
			const emit = (event: ChatStreamEvent): void => controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
			try {
				await runChat({db: getDb(), mode: body.mode, userMessage: body.message, emit});
			} catch (error) {
				console.error('Assistant en échec :', error);
				emit({type: 'error', message: error instanceof Error ? error.message : 'Assistant indisponible'});
			} finally {
				controller.close();
			}
		},
	});
	return new Response(stream, {
		headers: {'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive'},
	});
}
