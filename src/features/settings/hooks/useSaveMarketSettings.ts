import {API_URL} from '@config';
import type {MarketSettingsDto} from '@core/interfaces/api';
import {useDisplayCurrency} from '@core/providers/display-currency';
import {useState} from 'react';

export type MarketSettingsInput = Partial<Pick<MarketSettingsDto, 'displayCurrency' | 'marketDataEnabled'>>;

/** Enregistre la devise d'affichage ou l'activation du suivi des cours, puis relit les réglages partagés. */
export const useSaveMarketSettings = (): {save: (values: MarketSettingsInput) => Promise<void>; saving: boolean} => {
	const {reload} = useDisplayCurrency();
	const [saving, setSaving] = useState(false);
	return {
		saving,
		save: async (values) => {
			setSaving(true);
			try {
				await fetch(`${API_URL}/market`, {
					method: 'PUT',
					headers: {'Content-Type': 'application/json'},
					body: JSON.stringify(values),
				});
			} finally {
				setSaving(false);
				reload();
			}
		},
	};
};
