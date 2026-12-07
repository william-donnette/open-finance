import {checkRequest, parseAllowedHosts} from '@server/http/request-guard';
import {NextResponse, type NextRequest} from 'next/server';

/**
 * Garde de toutes les requêtes (pages et API) : l'application n'a pas d'authentification, elle n'accepte donc que
 * les requêtes adressées à la machine locale et, pour les écritures, émises par elle-même (voir `checkRequest`).
 */
export function proxy(request: NextRequest): NextResponse {
	const verdict = checkRequest({
		method: request.method,
		pathname: request.nextUrl.pathname,
		host: request.headers.get('host'),
		origin: request.headers.get('origin'),
		fetchSite: request.headers.get('sec-fetch-site'),
		allowedHosts: parseAllowedHosts(process.env.OPEN_FINANCE_ALLOWED_HOSTS),
	});
	if (!verdict.ok) {
		return NextResponse.json({message: `Requête refusée : ${verdict.reason}`}, {status: 403});
	}
	return NextResponse.next();
}

export const config = {
	// Fichiers statiques de Next exclus : ils ne contiennent aucune donnée
	matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
