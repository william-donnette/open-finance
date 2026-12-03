import {getDb} from '@server/db/client';
import {handle} from '@server/http/responses';
import {getDataHealth} from '@server/services/health';
import {NextResponse} from 'next/server';

export const dynamic = 'force-dynamic';

/** Alertes ouvertes, couverture des comptes par source et dernière synchro. */
export async function GET(): Promise<NextResponse> {
	return handle(() => NextResponse.json(getDataHealth(getDb())));
}
