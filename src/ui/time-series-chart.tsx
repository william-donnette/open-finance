'use client';

import type {ColumnConfig, LineConfig} from '@ant-design/plots';
import {CHART_SERIES} from '@theme';
import {Empty, Skeleton} from 'antd';
import dynamic from 'next/dynamic';
import type {ComponentType, FunctionComponent} from 'react';

/** Chargement côté client uniquement : `@ant-design/plots` repose sur Canvas/DOM. */
const Line = dynamic(() => import('@ant-design/plots').then((mod) => mod.Line as ComponentType<LineConfig>), {
	ssr: false,
	loading: () => <Skeleton active paragraph={{rows: 5}} />,
});
const Column = dynamic(() => import('@ant-design/plots').then((mod) => mod.Column as ComponentType<ColumnConfig>), {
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
	kind?: 'line' | 'column';
	/** Mise en forme des valeurs sur l'axe et dans l'infobulle */
	format?: (value: number) => string;
	height?: number;
	emptyText?: string;
}

const DEFAULT_HEIGHT = 280;
const BAR_RADIUS = 4;

/**
 * Série temporelle sur un seul axe : une série prend la couleur principale (le titre la nomme, pas de légende),
 * plusieurs séries suivent l'ordre fixe de la palette avec une légende. Infobulle au survol.
 */
const TimeSeriesChart: FunctionComponent<TimeSeriesChartProps> = ({data, kind = 'line', format = String, height = DEFAULT_HEIGHT, emptyText}) => {
	if (data.length === 0) {
		return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyText} />;
	}
	const hasSeries = data.some((point) => point.series);
	const config = {
		data: [...data],
		xField: 'period',
		yField: 'value',
		height,
		axis: {y: {labelFormatter: format, grid: true, gridStrokeOpacity: 0.3}, x: {labelAutoHide: true}},
		tooltip: {items: [{channel: 'y', valueFormatter: format}]},
		legend: hasSeries ? {color: {position: 'top' as const}} : false,
		...(hasSeries ? {colorField: 'series', scale: {color: {range: [...CHART_SERIES]}}} : {}),
	};
	if (kind === 'column') {
		return (
			<Column
				{...config}
				group={hasSeries}
				style={{radiusTopLeft: BAR_RADIUS, radiusTopRight: BAR_RADIUS, ...(hasSeries ? {} : {fill: CHART_SERIES[0]})}}
			/>
		);
	}
	return <Line {...config} style={{lineWidth: 2, ...(hasSeries ? {} : {stroke: CHART_SERIES[0]})}} />;
};

export default TimeSeriesChart;
