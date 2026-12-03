import {FallOutlined, RiseOutlined} from '@ant-design/icons';
import {toneColor, type MetricTone, type TrendDirection} from '@ui/metric-tone';
import {Card, Statistic, Typography} from 'antd';
import type {FunctionComponent, ReactNode} from 'react';

interface KpiCardProps {
	title: string;
	value: string;
	hint?: ReactNode;
	extra?: ReactNode;
	loading?: boolean;
	/** Couleur sémantique du chiffre (vert, orange, rouge ou neutre). */
	tone?: MetricTone;
	/** Icône de courbe montante ou descendante affichée devant la valeur. */
	trend?: TrendDirection;
}

/** Tuile d'indicateur : chiffre coloré, icône de tendance facultative, libellé et précision. */
const KpiCard: FunctionComponent<KpiCardProps> = ({title, value, hint, extra, loading = false, tone = 'neutral', trend = 'none'}) => {
	const color = toneColor(tone);
	const prefix = trend === 'up' ? <RiseOutlined /> : trend === 'down' ? <FallOutlined /> : undefined;

	return (
		<Card
			size="small"
			loading={loading}
			className="h-full"
			style={color ? {borderLeft: `3px solid ${color}`} : undefined}
		>
			<Statistic
				title={title}
				value={value}
				prefix={prefix}
				styles={color ? {content: {color}} : undefined}
			/>
			{hint && (
				<Typography.Text type="secondary" className="text-xs">
					{hint}
				</Typography.Text>
			)}
			{extra}
		</Card>
	);
};

export default KpiCard;
