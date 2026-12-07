import {withAccount} from '@server/http/account-route';
import {getDb} from '@server/db/client';
import {documents} from '@server/db/schema';
import {enqueueRead} from '@server/documents/queue';
import {handle} from '@server/http/responses';
import {eq} from 'drizzle-orm';
import {NextResponse, type NextRequest} from 'next/server';
import {z} from 'zod';

/** Relance la lecture d'un document (après changement de modèle, ou d'un document en erreur). */
async function handlePost(_: NextRequest, {params}: {params: Promise<{id: string}>}): Promise<NextResponse> {
	return handle(async () => {
		const id = z.coerce.number().int().positive().parse((await params).id);
		getDb().update(documents).set({status: 'recu', error: null}).where(eq(documents.id, id)).run();
		enqueueRead([id]);
		return NextResponse.json({id, status: 'recu'});
	});
}

export const POST = withAccount(handlePost);
