import type {I18nProvider} from '@refinedev/core';
import type {i18n as I18n, TFunction} from 'i18next';
import {Settings} from 'luxon';

/** Provider i18n de Refine branché sur i18next ; la langue pilote aussi le format des dates Luxon. */
export const i18nProviderBuilder = (t: TFunction, i18n: I18n): I18nProvider => ({
	translate: (key: string, options?: Record<string, unknown>) => String(options ? t(key, options) : t(key)),
	changeLocale: (lang: string) => {
		Settings.defaultLocale = lang;
		return i18n.changeLanguage(lang);
	},
	getLocale: () => i18n.resolvedLanguage ?? i18n.language,
});
