'use client';

import {API_URL} from '@config';
import type {AccountStatusDto} from '@core/interfaces/api';
import {SESSION_EXPIRED_EVENT} from '@core/providers/data-provider';
import {createContext, useCallback, useContext, useEffect, useState} from 'react';
import {authPost} from './useAuthApi';

export interface AccountStatusState {
	/** `null` tant que l'état n'est pas connu */
	readonly status: AccountStatusDto | null;
	readonly isError: boolean;
	readonly refresh: () => Promise<void>;
	readonly signOut: () => Promise<void>;
}

/** Fréquence de vérification de la session (expiration, déconnexion depuis un autre onglet). */
const STATUS_REFRESH_MS = 5 * 60_000;

const fetchStatus = async (): Promise<AccountStatusDto> => {
	const response = await fetch(`${API_URL}/account/status`, {credentials: 'same-origin', cache: 'no-store'});
	if (!response.ok) {
		throw new Error(String(response.status));
	}
	return (await response.json()) as AccountStatusDto;
};

/** État de connexion : chargé au démarrage, puis revérifié au retour sur l'onglet et toutes les 5 minutes. */
export const useAccountStatusLoader = (): AccountStatusState => {
	const [status, setStatus] = useState<AccountStatusDto | null>(null);
	const [isError, setIsError] = useState(false);

	const refresh = useCallback(
		(): Promise<void> =>
			fetchStatus().then(
				(next) => {
					setStatus(next);
					setIsError(false);
				},
				() => setIsError(true)
			),
		[]
	);

	const signOut = useCallback(async (): Promise<void> => {
		await authPost('sign-out');
		// Rechargement complet : aucune donnée du compte ne reste en mémoire (cache des requêtes)
		window.location.reload();
	}, []);

	useEffect(() => {
		void refresh();
		const onFocus = (): void => void refresh();
		window.addEventListener('focus', onFocus);
		// Une requête de données refusée (session expirée) ramène aussitôt à l'écran de connexion
		window.addEventListener(SESSION_EXPIRED_EVENT, onFocus);
		const timer = window.setInterval(onFocus, STATUS_REFRESH_MS);
		return () => {
			window.removeEventListener('focus', onFocus);
			window.removeEventListener(SESSION_EXPIRED_EVENT, onFocus);
			window.clearInterval(timer);
		};
	}, [refresh]);

	return {status, isError, refresh, signOut};
};

export const AccountStatusContext = createContext<AccountStatusState | null>(null);

/** État de connexion partagé (menu du compte, sécurité dans les paramètres). */
export const useAccountStatus = (): AccountStatusState => {
	const state = useContext(AccountStatusContext);
	if (!state) {
		throw new Error('useAccountStatus hors de AuthGate');
	}
	return state;
};
