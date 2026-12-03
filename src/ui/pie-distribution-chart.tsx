'use client';

import type {PieConfig} from '@ant-design/plots';
import {PIE_PALETTE} from '@theme';
import {Empty, Skeleton} from 'antd';
import dynamic from 'next/dynamic';
import type {ComponentType, FunctionComponent} from 'react';

/** Chargement côté client uniquement : `@ant-design/plots` repose sur Canvas/DOM. */
const Pie = dynamic(() => import('@ant-design/plots').then((mod) => mod.Pie as ComponentType<PieConfig>), {
	ssr: false,
	loading: () => <Skeleton active paragraph={{rows: 5}} />,
});

export interface PieSliceItem {
	readonly key: string;
	readonly label: string;
	/** Valeur positive déterminant la taille de la part (ex. montant en euros ou proportion). */
	readonly value: number;
}

interface PieSliceDatum {
	label: string;
	value: number;
	share: number;
}

interface PieDistributionChartProps {
	items: ReadonlyArray<PieSliceItem>;
	/** Mise en forme de la valeur dans l'infobulle (ex. euros). */
	formatValue?: (value: number) => string;
	/** Mise en forme du pourcentage sur le camembert et dans l'infobulle. */
	formatShare?: (share: number) => string;
	height?: number;
	colors?: ReadonlyArray<string>;
	emptyText?: string;
}

const DEFAULT_HEIGHT = 260;
const MIN_LABEL_SHARE = 0.05;

/**
 * Camembert (anneau) de répartition : trie les parts par ordre décroissant, affiche les pourcentages
 * significatifs directement sur les secteurs et le détail complet (montant + part) au survol.
 */
const PieDistributionChart: FunctionComponent<PieDistributionChartProps> = ({
	items,
	formatValue = String,
	formatShare = (share) => `${Math.round(share * 100)} %`,
	height = DEFAULT_HEIGHT,
	colors = PIE_PALETTE,
	emptyText,
}) => {
	const positive = items.filter((item) => item.value > 0).sort((a, b) => b.value - a.value);
	const total = positive.reduce((sum, item) => sum + item.value, 0);

	if (positive.length === 0 || total <= 0) {
		return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyText} />;
	}

	const data: Array<PieSliceDatum> = positive.map((item) => ({
		label: item.label,
		value: item.value,
		share: item.value / total,
	}));

	return (
		<Pie
			data={data}
			angleField="value"
			colorField="label"
			height={height}
			radius={0.88}
			innerRadius={0.54}
			scale={{color: {range: [...colors]}}}
			style={{stroke: '#ffffff', lineWidth: 2}}
			label={{
				text: (datum: PieSliceDatum) => (datum.share >= MIN_LABEL_SHARE ? formatShare(datum.share) : ''),
				style: {fontWeight: 600, fontSize: 12},
			}}
			legend={{color: {title: false, position: 'bottom' as const, rowPadding: 4}}}
			tooltip={{
				title: 'label',
				items: [
					(datum: PieSliceDatum) => ({
						name: datum.label,
						value: `${formatValue(datum.value)} (${formatShare(datum.share)})`,
					}),
				],
			}}
		/>
	);
};

export default PieDistributionChart;
