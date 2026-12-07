'use client';

import type {TreemapConfig} from '@ant-design/plots';
import {Empty, Skeleton, theme} from 'antd';
import dynamic from 'next/dynamic';
import type {ComponentType, FunctionComponent} from 'react';

/** Chargement côté client uniquement : `@ant-design/plots` repose sur Canvas/DOM. */
const Treemap = dynamic(() => import('@ant-design/plots').then((mod) => mod.Treemap as ComponentType<TreemapConfig>), {
	ssr: false,
	loading: () => <Skeleton active paragraph={{rows: 8}} />,
});

/** Feuille d'une carte thermique : surface proportionnelle à `value`, couleur divergente et textes déjà mis en forme. */
export interface TreemapLeafNode {
	/** Clé unique au sein de son groupe */
	readonly name: string;
	/** Libellé complet (infobulle) */
	readonly fullLabel: string;
	/** Libellé court affiché sur la tuile */
	readonly shortLabel: string;
	readonly value: number;
	readonly tileColor: string;
	/** Couleur du texte sur la tuile (contraste garanti sur teintes claires comme soutenues) */
	readonly textColor: string;
	readonly changeText: string | null;
	readonly valueText: string;
	readonly weightText: string;
	readonly primaryMetricText: string | null;
	readonly secondaryMetricText: string | null;
	readonly isGroup?: false;
}

/** Groupe englobant un ensemble de tuiles (secteur, nature, compte…). */
export interface TreemapGroupNode {
	readonly name: string;
	readonly headerLabel: string;
	readonly valueText: string;
	readonly weightText: string;
	readonly isGroup: true;
	readonly children: ReadonlyArray<TreemapLeafNode>;
}

export interface TreemapTooltipLabels {
	readonly value: string;
	readonly weight: string;
	readonly primaryMetric: string;
	readonly secondaryMetric: string;
}

interface TreemapChartProps {
	readonly groups: ReadonlyArray<TreemapGroupNode>;
	readonly tooltipLabels: TreemapTooltipLabels;
	readonly height?: number;
	readonly emptyText?: string;
}

interface PositionedNode {
	readonly depth: number;
	readonly x0: number;
	readonly x1: number;
	readonly y0: number;
	readonly y1: number;
	readonly data: TreemapGroupNode | TreemapLeafNode;
}

const DEFAULT_HEIGHT = 400;
const NEUTRAL_TILE = '#e2e8f0';
const NEUTRAL_TEXT = '#334155';
const POSITIVE_DARK_TEXT = '#14532d';
const NEGATIVE_DARK_TEXT = '#7f1d1d';
const LIGHT_TEXT = '#ffffff';
const DARK_TEXT_THRESHOLD = 0.45;

const mixChannel = (from: number, to: number, t: number): number => Math.round(from + (to - from) * t);

const rgbHex = (r: number, g: number, b: number): string =>
	`#${[r, g, b].map((channel) => Math.max(0, Math.min(255, channel)).toString(16).padStart(2, '0')).join('')}`;

/**
 * Couleur divergente alignée sur le thème clair de l'application (`STATUS_COLORS`) :
 * rouge clair → rouge critique (`#dc2626`) en baisse, gris clair (`#e2e8f0`) au neutre,
 * vert clair → vert positif (`#008a17`) en hausse, saturée à `±maxAbs`.
 */
export const divergentHeatColor = (rate: number | null, maxAbs = 0.05): string => {
	if (rate === null || !Number.isFinite(rate) || maxAbs <= 0) {
		return NEUTRAL_TILE;
	}
	const intensity = Math.min(1, Math.abs(rate) / maxAbs);
	if (intensity < 0.01) {
		return NEUTRAL_TILE;
	}
	if (rate > 0) {
		// Vert très clair (#dcfce7) → vert positif du thème (#008a17)
		return rgbHex(mixChannel(220, 0, intensity), mixChannel(252, 138, intensity), mixChannel(231, 23, intensity));
	}
	// Rouge très clair (#fee2e2) → rouge critique du thème (#dc2626)
	return rgbHex(mixChannel(254, 220, intensity), mixChannel(226, 38, intensity), mixChannel(226, 38, intensity));
};

/** Couleur de texte contrastée correspondant à `divergentHeatColor` (foncé sur teinte claire, blanc sur teinte soutenue). */
export const divergentHeatTextColor = (rate: number | null, maxAbs = 0.05): string => {
	if (rate === null || !Number.isFinite(rate) || maxAbs <= 0) {
		return NEUTRAL_TEXT;
	}
	const intensity = Math.min(1, Math.abs(rate) / maxAbs);
	if (intensity < 0.01) {
		return NEUTRAL_TEXT;
	}
	if (intensity >= DARK_TEXT_THRESHOLD) {
		return LIGHT_TEXT;
	}
	return rate > 0 ? POSITIVE_DARK_TEXT : NEGATIVE_DARK_TEXT;
};

/**
 * Carte thermique hiérarchique (treemap) à deux niveaux, alignée sur le thème clair Ant Design de l'application :
 * cadres de groupes sur fond clair avec en-tête et tuiles proportionnelles colorées selon une échelle divergente.
 */
const TreemapChart: FunctionComponent<TreemapChartProps> = ({groups, tooltipLabels, height = DEFAULT_HEIGHT, emptyText}) => {
	const {token} = theme.useToken();
	const nonEmpty = groups.filter((group) => group.children.length > 0);
	if (nonEmpty.length === 0) {
		return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyText} />;
	}

	const config: TreemapConfig = {
		data: {
			name: 'root',
			children: nonEmpty.map((group) => ({
				...group,
				children: [...group.children],
			})),
		},
		valueField: 'value',
		height,
		legend: false,
		layout: {
			tile: 'treemapSquarify',
			paddingTop: 24,
			paddingInner: 3,
			paddingOuter: 4,
			layer: (datum: PositionedNode) => datum.depth >= 1,
		},
		style: {
			fill: (datum: PositionedNode) =>
				datum.depth === 1 ? token.colorBgContainer : (datum.data as TreemapLeafNode).tileColor,
			stroke: (datum: PositionedNode) =>
				datum.depth === 1 ? token.colorBorderSecondary : token.colorBgContainer,
			lineWidth: (datum: PositionedNode) => (datum.depth === 1 ? 1 : 1.5),
			radius: 4,
			fillOpacity: 1,
			labelPosition: (datum: PositionedNode) => (datum.depth === 1 ? 'top-left' : 'inside'),
			labelDx: (datum: PositionedNode) => (datum.depth === 1 ? 6 : 0),
			labelDy: (datum: PositionedNode) => (datum.depth === 1 ? 5 : 0),
			labelFill: (datum: PositionedNode) =>
				datum.depth === 1 ? token.colorTextSecondary : (datum.data as TreemapLeafNode).textColor,
			labelFontWeight: (datum: PositionedNode) => (datum.depth === 1 ? 600 : 700),
			labelFontSize: (datum: PositionedNode) => {
				if (datum.depth === 1) {
					return 11;
				}
				const width = datum.x1 - datum.x0;
				const boxHeight = datum.y1 - datum.y0;
				return width > 140 && boxHeight > 80 ? 14 : width > 90 && boxHeight > 50 ? 12 : 10;
			},
			labelTextAlign: (datum: PositionedNode) => (datum.depth === 1 ? 'left' : 'center'),
			labelTextBaseline: (datum: PositionedNode) => (datum.depth === 1 ? 'top' : 'middle'),
			labelMaxLines: 2,
			labelText: (datum: PositionedNode) => {
				const width = datum.x1 - datum.x0;
				const boxHeight = datum.y1 - datum.y0;
				if (datum.depth === 1) {
					return width >= 65 ? (datum.data as TreemapGroupNode).headerLabel : '';
				}
				const leaf = datum.data as TreemapLeafNode;
				if (width < 42 || boxHeight < 22) {
					return '';
				}
				if (leaf.changeText && width >= 60 && boxHeight >= 38) {
					return `${leaf.shortLabel}\n${leaf.changeText}`;
				}
				return leaf.shortLabel;
			},
		},
		tooltip: {
			title: (datum: PositionedNode) =>
				datum.depth === 1 ? (datum.data as TreemapGroupNode).headerLabel : (datum.data as TreemapLeafNode).fullLabel,
			items: [
				(datum: PositionedNode) => ({
					name: tooltipLabels.value,
					value: datum.data.valueText,
				}),
				(datum: PositionedNode) => ({
					name: tooltipLabels.weight,
					value: datum.data.weightText,
				}),
				(datum: PositionedNode) => {
					if (datum.depth === 1) {
						return false;
					}
					const leaf = datum.data as TreemapLeafNode;
					return leaf.primaryMetricText ? {name: tooltipLabels.primaryMetric, value: leaf.primaryMetricText} : false;
				},
				(datum: PositionedNode) => {
					if (datum.depth === 1) {
						return false;
					}
					const leaf = datum.data as TreemapLeafNode;
					return leaf.secondaryMetricText ? {name: tooltipLabels.secondaryMetric, value: leaf.secondaryMetricText} : false;
				},
			],
		},
	};

	return (
		<div
			className="overflow-hidden rounded-lg p-2"
			style={{
				backgroundColor: token.colorBgLayout,
				border: `1px solid ${token.colorBorderSecondary}`,
			}}
		>
			<Treemap {...config} />
		</div>
	);
};

export default TreemapChart;
