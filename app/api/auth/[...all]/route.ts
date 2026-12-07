import {getAuth} from '@server/auth/auth';
import {authEnabled} from '@server/tenancy/account-context';
import {NextResponse} from 'next/server';

export const dynamic = 'force-dynamic';

/**
 * Points d'entrée de l'authentification (connexion, double authentification, sessions). N'existent qu'en mode
 * multi-comptes (`AUTH_ENABLED=true`) ; sans authentification, ils répondent 404.
 */
const handle = async (request: Request): Promise<Response> => {
	if (!authEnabled()) {
		return NextResponse.json({message: 'Authentification désactivée'}, {status: 404});
	}
	return (await getAuth()).handler(request);
};

export const GET = handle;
export const POST = handle;
