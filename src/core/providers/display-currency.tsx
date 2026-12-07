'use client';

import {API_URL, CURRENCY} from '@config';
import type {MarketSettingsDto} from '@core/interfaces/api';
import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useState,
	type FunctionComponent,
	type PropsWithChildren,
} from 'react';

export interface DisplayCurrencyState {
	/** Devise affichée : celle des paramètres si un taux est connu, sinon l'euro */
	readonly currency: string;
	/** Unités de la devise affichée pour 1 € (1 pour l'euro) */
	readonly rate: number;
	readonly settings: MarketSettingsDto | null;
	readonly reload: () => void;
}

const DisplayCurrencyContext = createContext<DisplayCurrencyState>({
	currency: CURRENCY,
	rate: 1,
	settings: null,
	reload: () => undefined,
});

/** Devise d'affichage choisie dans les paramètres : les montants calculés en euros sont convertis au dernier taux connu. */
export const DisplayCurrencyProvider: FunctionComponent<PropsWithChildren> = ({children}) => {
	const [settings, setSettings] = useState<MarketSettingsDto | null>(null);
	const reload = useCallback(() => {
		fetch(`${API_URL}/market`)
			.then((response) => (response.ok ? (response.json() as Promise<MarketSettingsDto>) : null))
			.then((data) => setSettings(data))
			.catch(() => setSettings(null));
	}, []);
	useEffect(() => {
		reload();
	}, [reload]);
	const value = useMemo<DisplayCurrencyState>(() => {
		const usable = settings?.displayRate !== null && settings?.displayRate !== undefined;
		return {
			currency: usable ? settings.displayCurrency : CURRENCY,
			rate: usable ? (settings.displayRate ?? 1) : 1,
			settings,
			reload,
		};
	}, [settings, reload]);
	return <DisplayCurrencyContext.Provider value={value}>{children}</DisplayCurrencyContext.Provider>;
};

export const useDisplayCurrency = (): DisplayCurrencyState => useContext(DisplayCurrencyContext);
