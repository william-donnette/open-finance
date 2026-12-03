import {FallOutlined, RiseOutlined} from '@ant-design/icons';
import {toneColor, type MetricTone, type TrendDirection} from '@ui/metric-tone';
import type {FunctionComponent} from 'react';

interface TrendValueProps {
	value: string;
	tone?: MetricTone;
	trend?: TrendDirection;
	strong?: boolean;
}

/** Affiche un chiffre coloré (vert / orange / rouge) accompagné d'une icône de courbe montante ou descendante. */
const TrendValue: FunctionComponent<TrendValueProps> = ({value, tone = 'neutral', trend = 'none', strong = false}) => {
	const color = toneColor(tone);
	return (
		<span
			className={`inline-flex items-center gap-1 whitespace-nowrap${strong ? ' font-semibold' : ''}`}
			style={color ? {color} : undefined}
		>
			{trend === 'up' && <RiseOutlined />}
			{trend === 'down' && <FallOutlined />}
			<span>{value}</span>
		</span>
	);
};

export default TrendValue;
