import {API_URL} from '@config';
import {useCustomMutation, useTranslate, type BaseRecord, type HttpError} from '@refinedev/core';
import {useQueryClient} from '@tanstack/react-query';

export interface ActionState<TResult> {
	readonly run: (values?: Record<string, unknown>) => Promise<TResult | undefined>;
	readonly isRunning: boolean;
}

/**
 * Déclenche une action métier (`POST /api/<path>`) : synchro, contrôles, rapport, sauvegarde, saisie rapide.
 * Notifie le succès avec la clé `successKey` et invalide le cache Refine pour rafraîchir les indicateurs.
 */
export const useAction = <TResult extends BaseRecord>(path: string, successKey?: string): ActionState<TResult> => {
	const translate = useTranslate();
	const queryClient = useQueryClient();
	const {mutateAsync, mutation} = useCustomMutation<TResult, HttpError>();
	return {
		isRunning: mutation.isPending,
		run: async (values = {}) => {
			try {
				const response = await mutateAsync({
					url: `${API_URL}/${path}`,
					method: 'post',
					values,
					successNotification: successKey ? () => ({type: 'success', message: translate(successKey)}) : false,
				});
				await queryClient.invalidateQueries();
				return response.data;
			} catch {
				// L'échec est déjà notifié par Refine (notification d'erreur du data provider)
				return undefined;
			}
		},
	};
};
