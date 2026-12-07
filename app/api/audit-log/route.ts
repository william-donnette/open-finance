import {withAccount} from '@server/http/account-route';
import {getDb} from '@server/db/client';
import {auditLog} from '@server/db/schema';
import {handle} from '@server/http/responses';
import {desc} from 'drizzle-orm';
import {NextResponse} from 'next/server';

export const dynamic = 'force-dynamic';

const LIMIT = 100;

/** Dernières actions des assistants et des clients MCP. */
async function handleGet(): Promise<NextResponse> {
	return handle(() => NextResponse.json(getDb().select().from(auditLog).orderBy(desc(auditLog.id)).limit(LIMIT).all()));
}

export const GET = withAccount(handleGet);
