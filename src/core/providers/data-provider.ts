import {API_URL} from '@config';
import type {DataProvider, HttpError} from '@refinedev/core';
import simpleRestDataProvider, {axiosInstance} from '@refinedev/simple-rest';

/** Événement émis quand l'API répond 401 (session expirée ou fermée) : l'interface revérifie la connexion. */
export const SESSION_EXPIRED_EVENT = 'open-finance:session-expired';

const globalForProvider = globalThis as unknown as {openFinanceSessionInterceptor?: boolean};

/** Une seule interception par page, même après un rechargement à chaud. */
const watchSessionExpiry = (): void => {
	if (typeof window === 'undefined' || globalForProvider.openFinanceSessionInterceptor) {
		return;
	}
	globalForProvider.openFinanceSessionInterceptor = true;
	axiosInstance.interceptors.response.use(undefined, (error: HttpError) => {
		if (error.statusCode === 401) {
			window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
		}
		return Promise.reject(error instanceof Error ? error : Object.assign(new Error(error.message), error));
	});
};

/** Data provider Refine : route handlers `app/api/**` au format `@refinedev/simple-rest`. */
export const dataProviderBuilder = (): DataProvider => {
	watchSessionExpiry();
	return simpleRestDataProvider(API_URL, axiosInstance);
};
