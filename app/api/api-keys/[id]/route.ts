import {withAccount} from '@server/http/account-route';
import {getDb} from '@server/db/client';
import {handle} from '@server/http/responses';
import {audit, revokeApiKey} from '@server/mcp/keys';
import {NextResponse, type NextRequest} from 'next/server';
import {z} from 'zod';

/** Révoque une clé : tout appel MCP qui l'utilise est refusé immédiatement. */
async function handleDelete(_: NextRequest, {params}: {params: Promise<{id: string}>}): Promise<NextResponse> {
	return handle(async () => {
		const id = z.coerce.number().int().positive().parse((await params).id);
		const db = getDb();
		revokeApiKey(db, id);
		audit(db, {actor: 'utilisateur', action: 'revoquer_cle_api', detail: {id}});
		return NextResponse.json({id, revoked: true});
	});
}

export const DELETE = withAccount(handleDelete);
