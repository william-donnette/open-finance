import {normalizeZero} from '@core/metrics/money';
import {useDisplayCurrency} from '@core/providers/display-currency';
import {DateTime} from 'luxon';
import {useTranslation} from 'react-i18next';

export interface CurrencyFormatters {
	/** Centimes → « 1 583,73 € » ; tiret pour une valeur absente (jamais « -0,00 € ») */
	readonly money: (cents: number | null | undefined) => string;
	/** Centimes → « 1 584 € », sans décimales (cartes et graphiques, jamais « -0 € ») */
	readonly moneyShort: (cents: number | null | undefined) => string;
	/** Centimes signés → « +250 € » / « -120 € » / « 0 € » (jamais « -0 € ») */
	readonly moneyDelta: (cents: number | null | undefined) => string;
	/** Décimal → « 5,8 % » (jamais « -0 % » ou « -0,0 % ») */
	readonly percent: (value: number | null | undefined, digits?: number) => string;
	/** Écart de taux en points de pourcentage → « +1,8 pts » / « -2,4 pts » / « 0 pts » */
	readonly points: (diff: number | null | undefined, digits?: number) => string;
	/** `2026-11` → « nov. 2026 » */
	readonly month: (key: string | null | undefined) => string;
	/** Date ISO → « 03/12/2026 » */
	readonly date: (iso: string | null | undefined) => string;
}

/**
 * Formats monétaires, pourcentages et dates dans la langue de l'interface (sans jamais afficher `-0`).
 * Les montants, calculés en euros, sont affichés dans la devise choisie dans les paramètres au dernier taux connu.
 */
export const useCurrency = (): CurrencyFormatters => {
	const {i18n} = useTranslation();
	const {currency: CURRENCY, rate} = useDisplayCurrency();
	const display = (cents: number): number => (cents * rate) / 100;
	const locale = i18n.language === 'en' ? 'en-GB' : 'fr-FR';
	const full = new Intl.NumberFormat(locale, {style: 'currency', currency: CURRENCY});
	const short = new Intl.NumberFormat(locale, {style: 'currency', currency: CURRENCY, maximumFractionDigits: 0});
	return {
		money: (cents) => (cents === null || cents === undefined ? '—' : full.format(normalizeZero(display(cents), 2))),
		moneyShort: (cents) => (cents === null || cents === undefined ? '—' : short.format(normalizeZero(display(cents), 0))),
		moneyDelta: (cents) => {
			if (cents === null || cents === undefined) {
				return '—';
			}
			const euros = normalizeZero(display(cents), 0);
			return new Intl.NumberFormat(locale, {
				style: 'currency',
				currency: CURRENCY,
				maximumFractionDigits: 0,
				signDisplay: euros === 0 ? 'never' : 'always',
			}).format(euros);
		},
		percent: (value, digits = 1) =>
			value === null || value === undefined
				? '—'
				: new Intl.NumberFormat(locale, {style: 'percent', maximumFractionDigits: digits}).format(normalizeZero(value * 100, digits) / 100),
		points: (diff, digits = 1) => {
			if (diff === null || diff === undefined) {
				return '—';
			}
			const clean = normalizeZero(diff * 100, digits);
			const formatted = new Intl.NumberFormat(locale, {
				maximumFractionDigits: digits,
				signDisplay: clean === 0 ? 'never' : 'always',
			}).format(clean);
			return `${formatted} pts`;
		},
		month: (key) => (key ? DateTime.fromISO(`${key.slice(0, 7)}-01`).setLocale(locale).toFormat('LLL yyyy') : '—'),
		date: (iso) => (iso ? DateTime.fromISO(iso.replace(' ', 'T')).setLocale(locale).toLocaleString(DateTime.DATE_SHORT) : '—'),
	};
};
