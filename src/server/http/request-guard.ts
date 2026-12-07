import 'server-only';

/** Noms sous lesquels l'application locale est joignable sans configuration. */
const LOOPBACK_HOSTS = ['127.0.0.1', 'localhost', '[::1]', '::1'];

const SAFE_METHODS = ['GET', 'HEAD', 'OPTIONS'];

export interface GuardedRequest {
	readonly method: string;
	readonly pathname: string;
	/** En-tête `Host` (avec le port) */
	readonly host: string | null;
	/** En-tête `Origin`, envoyé par les navigateurs (absent pour la CLI, les clients MCP, curl…) */
	readonly origin: string | null;
	/** En-tête `Sec-Fetch-Site` des navigateurs récents : `same-origin`, `same-site`, `cross-site` ou `none` */
	readonly fetchSite: string | null;
	/** Noms d'hôte supplémentaires autorisés (accès par VPN ou proxy inverse) */
	readonly allowedHosts: ReadonlyArray<string>;
}

export type GuardVerdict = {readonly ok: true} | {readonly ok: false; readonly reason: string};

/** Nom d'hôte sans le port, en minuscules : `127.0.0.1:3000` → `127.0.0.1`, `[::1]:3000` → `[::1]`. */
export const hostnameOf = (host: string): string => {
	const value = host.trim().toLowerCase();
	if (value.startsWith('[')) {
		return value.slice(0, value.indexOf(']') + 1);
	}
	return value.split(':')[0] ?? '';
};

/** Liste `OPEN_FINANCE_ALLOWED_HOSTS` (« nas.example.ts.net, 100.64.0.2 ») en noms d'hôte normalisés. */
export const parseAllowedHosts = (value: string | undefined): Array<string> =>
	(value ?? '')
		.split(',')
		.map((host) => hostnameOf(host))
		.filter(Boolean);

/**
 * Protège une application sans authentification qui n'écoute qu'en local, contre les sites web ouverts dans le
 * navigateur de l'utilisateur :
 * - DNS rebinding : un domaine piégé qui pointe vers 127.0.0.1 arrive avec son propre nom dans `Host` → refusé ;
 * - requêtes intersites (CSRF) : un formulaire ou un `fetch` d'un autre site qui écrit (import CSV, documents…) porte
 *   un `Origin` étranger → refusé ; sans `Origin` (CLI, client MCP), la requête vient d'un programme local → acceptée ;
 * - lecture de l'API depuis un autre site, signalée par `Sec-Fetch-Site` → refusée.
 */
export const checkRequest = (request: GuardedRequest): GuardVerdict => {
	if (!request.host) {
		return {ok: false, reason: 'En-tête Host manquant'};
	}
	const hostname = hostnameOf(request.host);
	if (!LOOPBACK_HOSTS.includes(hostname) && !request.allowedHosts.includes(hostname)) {
		return {ok: false, reason: `Hôte non autorisé : ${hostname} (voir OPEN_FINANCE_ALLOWED_HOSTS)`};
	}
	const unsafe = !SAFE_METHODS.includes(request.method.toUpperCase());
	const isApi = request.pathname.startsWith('/api/') || request.pathname === '/api';
	if ((unsafe || isApi) && (request.fetchSite === 'cross-site' || request.fetchSite === 'same-site')) {
		return {ok: false, reason: 'Requête venant d’un autre site'};
	}
	if (unsafe && request.origin !== null) {
		let originHost: string | null = null;
		try {
			originHost = new URL(request.origin).host.toLowerCase();
		} catch {
			originHost = null;
		}
		if (originHost !== request.host.trim().toLowerCase()) {
			return {ok: false, reason: 'Origine de la requête différente de l’application'};
		}
	}
	return {ok: true};
};
