import {API_URL} from '@config';
import {useCustom, type BaseRecord, type HttpError} from '@refinedev/core';

export interface MetricState<T> {
	readonly data: T | undefined;
	readonly isLoading: boolean;
	readonly isError: boolean;
	readonly refetch: () => void;
}

/**
 * Lecture d'un indicateur calculé (`/api/metrics/<name>` ou une autre route de lecture) via `useCustom` de Refine :
 * notifications d'erreur de Refine, relu à chaque affichage (calcul local et peu coûteux, toujours à jour après une saisie).
 * `T` peut être un objet ou une liste.
 */
export const useMetric = <T,>(path: string, query?: Record<string, string | number>): MetricState<T> => {
	const {query: result} = useCustom<BaseRecord, HttpError>({url: `${API_URL}/${path}`, method: 'get', config: {query}, queryOptions: {staleTime: 0}});
	return {
		data: result.data?.data as T | undefined,
		isLoading: result.isLoading,
		isError: result.isError,
		refetch: () => void result.refetch(),
	};
};
