'use client';

import type {AreaConfig, BarConfig, ColumnConfig, LineConfig} from '@ant-design/plots';
import {CHART_SERIES} from '@theme';
import {Empty, Skeleton} from 'antd';
import dynamic from 'next/dynamic';
import type {ComponentType, FunctionComponent} from 'react';

/** Chargement côté client uniquement : `@ant-design/plots` repose sur Canvas/DOM. */
const Line = dynamic(() => import('@ant-design/plots').then((mod) => mod.Line as ComponentType<LineConfig>), {
	ssr: false,
	loading: () => <Skeleton active paragraph={{rows: 5}} />,
});
const Area = dynamic(() => import('@ant-design/plots').then((mod) => mod.Area as ComponentType<AreaConfig>), {
	ssr: false,
	loading: () => <Skeleton active paragraph={{rows: 5}} />,
});
const Column = dynamic(() => import('@ant-design/plots').then((mod) => mod.Column as ComponentType<ColumnConfig>), {
	ssr: false,
	loading: () => <Skeleton active paragraph={{rows: 5}} />,
});
const Bar = dynamic(() => import('@ant-design/plots').then((mod) => mod.Bar as ComponentType<BarConfig>), {
	ssr: false,
	loading: () => <Skeleton active paragraph={{rows: 5}} />,
});

/** Point d'une série temporelle ; `series` distingue jusqu'à 3 courbes (au-delà, découper le graphique). */
export interface TimeSeriesPoint {
	period: string;
	value: number;
	series?: string;
}

interface TimeSeriesChartProps {
	data: ReadonlyArray<TimeSeriesPoint>;
	kind?: 'line' | 'area' | 'column' | 'bar';
	/** Mise en forme des valeurs sur l'axe et dans l'infobulle */
	format?: (value: number) => string;
	height?: number;
	emptyText?: string;
	/** Affiche les libellés sur l'axe horizontal (masqués par défaut pour les séries de dates). */
	showXLabels?: boolean;
}

const DEFAULT_HEIGHT = 280;
const BAR_RADIUS = 4;
const SINGLE_AREA_GRADIENT = 'linear-gradient(-90deg, rgba(37, 125, 224, 0.02) 0%, rgba(37, 125, 224, 0.28) 100%)';

/**
 * Série temporelle ou comparaison par catégorie : une série prend la couleur principale (le titre la nomme,
 * pas de légende), plusieurs séries suivent l'ordre fixe de la palette avec une légende. Courbes lissées
 * (`smooth`), variante aire avec dégradé discret, colonnes ou barres horizontales (`bar`) pour les libellés longs.
 */
const TimeSeriesChart: FunctionComponent<TimeSeriesChartProps> = ({
	data,
	kind = 'line',
	format = String,
	height = DEFAULT_HEIGHT,
	emptyText,
	showXLabels = false,
}) => {
	if (data.length === 0) {
		return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyText} />;
	}
	const hasSeries = data.some((point) => point.series);
	const xAxis =
		kind === 'bar'
			? {labelAutoHide: false, labelAutoEllipsis: true}
			: showXLabels
				? {labelAutoHide: true}
				: false;
	const config = {
		data: [...data],
		xField: 'period',
		yField: 'value',
		height,
		axis: {
			y: {labelFormatter: format, grid: true, gridStrokeOpacity: 0.28},
			x: xAxis,
		},
		tooltip: {items: [{channel: 'y', valueFormatter: format}]},
		legend: hasSeries ? {color: {position: 'top' as const}} : false,
		...(hasSeries ? {colorField: 'series', scale: {color: {range: [...CHART_SERIES]}}} : {}),
	};
	if (kind === 'bar') {
		return (
			<Bar
				{...config}
				group={hasSeries}
				style={{radiusTopLeft: BAR_RADIUS, radiusTopRight: BAR_RADIUS, ...(hasSeries ? {} : {fill: CHART_SERIES[0]})}}
			/>
		);
	}
	if (kind === 'column') {
		return (
			<Column
				{...config}
				group={hasSeries}
				style={{radiusTopLeft: BAR_RADIUS, radiusTopRight: BAR_RADIUS, ...(hasSeries ? {} : {fill: CHART_SERIES[0]})}}
			/>
		);
	}
	if (kind === 'area') {
		return (
			<Area
				{...config}
				shapeField="smooth"
				style={hasSeries ? {fillOpacity: 0.16} : {fill: SINGLE_AREA_GRADIENT}}
				line={{
					shapeField: 'smooth',
					style: {lineWidth: hasSeries ? 2 : 2.5, ...(hasSeries ? {} : {stroke: CHART_SERIES[0]})},
				}}
			/>
		);
	}
	return <Line {...config} shapeField="smooth" style={{lineWidth: 2.5, ...(hasSeries ? {} : {stroke: CHART_SERIES[0]})}} />;
};

export default TimeSeriesChart;
