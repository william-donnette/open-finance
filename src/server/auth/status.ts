import 'server-only';
import type {AccountStatusDto} from '@core/interfaces/api';
import {getAuth} from '@server/auth/auth';
import {authEnabled} from '@server/tenancy/account-context';

/** État de connexion de la requête, sans jamais révéler d'information sur les autres comptes. */
export const getAccountStatus = async (headers: Headers): Promise<AccountStatusDto> => {
	if (!authEnabled()) {
		return {authEnabled: false, signedIn: true, twoFactorEnabled: false, username: null, signUpAllowed: false};
	}
	const session = await (await getAuth()).api.getSession({headers});
	const user = session?.user as {username?: string | null; twoFactorEnabled?: boolean | null} | undefined;
	return {
		authEnabled: true,
		signedIn: Boolean(session),
		twoFactorEnabled: Boolean(user?.twoFactorEnabled),
		username: user?.username ?? null,
		signUpAllowed: process.env.AUTH_ALLOW_SIGNUP === 'true',
	};
};
