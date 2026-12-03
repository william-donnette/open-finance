import {CHAT_MODES} from '@core/interfaces/finance';
import {getDb} from '@server/db/client';
import {chatMessages} from '@server/db/schema';
import {handle} from '@server/http/responses';
import {and, asc, eq, inArray} from 'drizzle-orm';
import {NextResponse, type NextRequest} from 'next/server';
import {z} from 'zod';

export const dynamic = 'force-dynamic';

const modeOf = (request: NextRequest) => z.enum(CHAT_MODES).parse(request.nextUrl.searchParams.get('mode') ?? 'conseiller');

/** Historique visible du chat : questions et réponses, sans les échanges d'outils. */
export async function GET(request: NextRequest): Promise<NextResponse> {
	return handle(() => {
		const rows = getDb()
			.select({id: chatMessages.id, role: chatMessages.role, content: chatMessages.content, createdAt: chatMessages.createdAt})
			.from(chatMessages)
			.where(and(eq(chatMessages.mode, modeOf(request)), inArray(chatMessages.role, ['user', 'assistant'])))
			.orderBy(asc(chatMessages.id))
			.all()
			.filter((row) => row.content.trim() !== '');
		return NextResponse.json(rows);
	});
}

/** Efface la conversation d'un mode (nouvelle discussion). */
export async function DELETE(request: NextRequest): Promise<NextResponse> {
	return handle(() => {
		getDb().delete(chatMessages).where(eq(chatMessages.mode, modeOf(request))).run();
		return NextResponse.json({ok: true});
	});
}
