import {withAccount} from '@server/http/account-route';
import {getDb} from '@server/db/client';
import {apiKeys} from '@server/db/schema';
import {handle} from '@server/http/responses';
import {API_KEY_SCOPES, audit, createApiKey} from '@server/mcp/keys';
import {desc} from 'drizzle-orm';
import {NextResponse, type NextRequest} from 'next/server';
import {z} from 'zod';

export const dynamic = 'force-dynamic';

const createSchema = z.object({name: z.string().trim().min(1).max(60), scope: z.enum(API_KEY_SCOPES)});

/** Clés d'API du serveur MCP (sans leur empreinte). */
async function handleGet(): Promise<NextResponse> {
	return handle(() =>
		NextResponse.json(
			getDb()
				.select({id: apiKeys.id, name: apiKeys.name, prefix: apiKeys.prefix, scope: apiKeys.scope, createdAt: apiKeys.createdAt, lastUsedAt: apiKeys.lastUsedAt, revokedAt: apiKeys.revokedAt})
				.from(apiKeys)
				.orderBy(desc(apiKeys.id))
				.all()
		)
	);
}

/** Crée une clé : elle n'est renvoyée qu'ici, une seule fois. */
async function handlePost(request: NextRequest): Promise<NextResponse> {
	return handle(async () => {
		const db = getDb();
		const {key, row} = createApiKey(db, createSchema.parse(await request.json()));
		audit(db, {actor: 'utilisateur', action: 'creer_cle_api', detail: {name: row.name, scope: row.scope}});
		return NextResponse.json({id: row.id, name: row.name, scope: row.scope, prefix: row.prefix, key}, {status: 201});
	});
}

export const GET = withAccount(handleGet);
export const POST = withAccount(handlePost);
