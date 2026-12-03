import type {ThemeConfig} from 'antd';

/** Thème antd de l'application. */
export const ANTD_THEME: ThemeConfig = {
	token: {
		colorPrimary: '#257de0',
		borderRadius: 8,
		fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
	},
};

/**
 * Palette des graphiques temporels : palette de référence validée (créneaux dans un ordre fixe, jamais recyclés).
 * Au-delà de 3 séries sur un même graphique temporel, regrouper en « Autres » ou découper.
 */
export const CHART_SERIES = ['#257de0', '#f47230', '#00b894'] as const;

/** Palette dédiée aux camemberts de répartition (classes d'actifs, catégories, établissements). */
export const PIE_PALETTE = [
	'#257de0',
	'#00a878',
	'#f47230',
	'#7c3aed',
	'#0891b2',
	'#eab308',
	'#db2777',
	'#4f46e5',
	'#65a30d',
	'#64748b',
] as const;

/** Couleurs d'état sémantiques (vert positif, orange attention, rouge critique), toujours lisibles sur fond clair. */
export const STATUS_COLORS = {good: '#008a17', warning: '#d97706', critical: '#dc2626'} as const;
