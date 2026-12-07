import {getAccountStatus} from '@server/auth/status';
import {handle} from '@server/http/responses';
import {NextResponse} from 'next/server';

export const dynamic = 'force-dynamic';

/** État de connexion affiché par l'interface : mode d'authentification, session et double authentification. */
export async function GET(request: Request): Promise<NextResponse> {
	return handle(async () => NextResponse.json(await getAccountStatus(request.headers)));
}
