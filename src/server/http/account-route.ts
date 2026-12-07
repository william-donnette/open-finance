import 'server-only';
import {getAuth} from '@server/auth/auth';
import {accountContextFor, authEnabled, localAccount, runAsAccount, type AccountContext} from '@server/tenancy/account-context';
import {NextResponse} from 'next/server';

/** Codes renvoyés à l'interface pour afficher la connexion ou l'enregistrement du second facteur. */
export const AUTH_REQUIRED = 'AUTH_REQUIRED';
export const TWO_FACTOR_SETUP_REQUIRED = 'TWO_FACTOR_SETUP_REQUIRED';

export type AccountResolution = {readonly ok: true; readonly context: AccountContext} | {readonly ok: false; readonly response: NextResponse};

/**
 * Compte d'une requête : le compte local sans authentification ; sinon la session doit exister et l'utilisateur avoir
 * activé sa double authentification (obligatoire avant tout accès aux données).
 */
export const resolveAccount = async (headers: Headers): Promise<AccountResolution> => {
	if (!authEnabled()) {
		return {ok: true, context: localAccount()};
	}
	const session = await (await getAuth()).api.getSession({headers});
	if (!session) {
		return {ok: false, response: NextResponse.json({message: 'Connexion requise', code: AUTH_REQUIRED}, {status: 401})};
	}
	if (!session.user.twoFactorEnabled) {
		return {ok: false, response: NextResponse.json({message: 'Activez la double authentification pour accéder à vos données', code: TWO_FACTOR_SETUP_REQUIRED}, {status: 403})};
	}
	return {ok: true, context: accountContextFor(session.user.id)};
};

/**
 * Enveloppe obligatoire de toute route `app/api/**` qui lit ou écrit des données : la route s'exécute dans le compte
 * de l'utilisateur connecté (base, documents, rapports, sauvegardes). Contrôlé par `npm run check`.
 */
export const withAccount =
	<Q extends Request, A extends Array<unknown>, R extends Response>(handler: (request: Q, ...rest: A) => Promise<R> | R) =>
	async (request: Q, ...rest: A): Promise<Response> => {
		const resolution = await resolveAccount(request.headers);
		if (!resolution.ok) {
			return resolution.response;
		}
		return runAsAccount(resolution.context, () => handler(request, ...rest));
	};
