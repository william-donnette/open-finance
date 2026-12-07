import {API_URL} from '@config';

/** Réponse d'un point d'entrée de l'authentification : données, ou clé de traduction de l'erreur. */
export type AuthResult<T> = {readonly ok: true; readonly data: T} | {readonly ok: false; readonly errorKey: string};

/** Traduit le statut d'une réponse en message : identifiants, code, trop de tentatives, session à renouveler. */
const errorKeyOf = (status: number, code: string | undefined): string => {
	if (status === 429) {
		return 'auth.errors.tooManyAttempts';
	}
	if (code === 'SESSION_NOT_FRESH' || code === 'SESSION_EXPIRED') {
		return 'auth.errors.sessionNotFresh';
	}
	if (code?.includes('PASSWORD_TOO_SHORT')) {
		return 'auth.errors.passwordTooShort';
	}
	if (code?.includes('CODE') || code?.includes('OTP') || code?.includes('TWO_FACTOR')) {
		return 'auth.errors.invalidCode';
	}
	if (status === 401 || code?.includes('PASSWORD') || code?.includes('USERNAME')) {
		return 'auth.errors.invalidCredentials';
	}
	return 'auth.errors.generic';
};

/** Appel `POST /api/auth/<path>` (connexion, seconds facteurs, mot de passe), cookie de session compris. */
export const authPost = async <T>(path: string, body: Record<string, unknown> = {}): Promise<AuthResult<T>> => {
	try {
		const response = await fetch(`${API_URL}/auth/${path}`, {
			method: 'POST',
			headers: {'Content-Type': 'application/json'},
			credentials: 'same-origin',
			body: JSON.stringify(body),
		});
		const payload = (await response.json().catch(() => null)) as (T & {code?: string}) | null;
		if (!response.ok || payload === null) {
			return {ok: false, errorKey: errorKeyOf(response.status, payload?.code)};
		}
		return {ok: true, data: payload};
	} catch {
		return {ok: false, errorKey: 'auth.errors.generic'};
	}
};
