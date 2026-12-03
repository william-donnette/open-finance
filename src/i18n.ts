import {DEFAULT_LANGUAGE, SUPPORTED_LANGUAGES} from '@config';
import en from '@locales/en/common.json';
import fr from '@locales/fr/common.json';
import i18n from 'i18next';
import LanguageDetector from 'i18next-browser-languagedetector';
import {initReactI18next} from 'react-i18next';

// Traductions embarquées : un seul namespace, chargé sans requête réseau
void i18n
	.use(LanguageDetector)
	.use(initReactI18next)
	.init({
		resources: {fr: {common: fr}, en: {common: en}},
		ns: ['common'],
		defaultNS: 'common',
		fallbackLng: DEFAULT_LANGUAGE,
		supportedLngs: [...SUPPORTED_LANGUAGES],
		interpolation: {escapeValue: false},
		detection: {order: ['localStorage', 'navigator'], caches: ['localStorage']},
	});

export default i18n;
