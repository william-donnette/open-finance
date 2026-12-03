import {toneColor, type MetricTone, type TrendDirection} from '@ui/metric-tone';
import TrendValue from '@ui/trend-value';
import {Typography} from 'antd';
import type {FunctionComponent} from 'react';

interface ActualVsTargetProps {
	/** Valeur réelle / observée (affichée en principal). */
	actual: string;
	/** Libellé complet de la valeur espérée / cible / de référence. */
	target: string;
	/** Écart optionnel affiché entre parenthèses à côté de la cible. */
	delta?: string;
	tone?: MetricTone;
	trend?: TrendDirection;
	deltaTone?: MetricTone;
	align?: 'left' | 'right';
}

/**
 * Rassemble une valeur réelle et sa référence espérée/cible dans une même cellule,
 * afin de lire immédiatement l'écart sans parcourir plusieurs colonnes.
 */
const ActualVsTarget: FunctionComponent<ActualVsTargetProps> = ({
	actual,
	target,
	delta,
	tone = 'neutral',
	trend = 'none',
	deltaTone = 'neutral',
	align = 'right',
}) => {
	const deltaColor = toneColor(deltaTone);
	return (
		<div className={`flex flex-col leading-tight ${align === 'right' ? 'items-end' : 'items-start'}`}>
			<TrendValue value={actual} tone={tone} trend={trend} strong />
			<span className="whitespace-nowrap text-xs">
				<Typography.Text type="secondary" className="text-xs">
					{target}
				</Typography.Text>
				{delta && (
					<span className="ml-1 font-medium" style={deltaColor ? {color: deltaColor} : undefined}>
						({delta})
					</span>
				)}
			</span>
		</div>
	);
};

export default ActualVsTarget;
