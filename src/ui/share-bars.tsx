import {CHART_SERIES} from '@theme';
import {Empty, Progress, Tooltip, Typography} from 'antd';
import type {FunctionComponent} from 'react';

export interface ShareBarItem {
	key: string;
	label: string;
	/** Part entre 0 et 1 */
	share: number;
	/** Valeur affichée à droite (montant formaté) */
	value: string;
}

interface ShareBarsProps {
	items: ReadonlyArray<ShareBarItem>;
	formatShare: (share: number) => string;
}

/** Barres horizontales d'une seule teinte, triées par part décroissante, libellées directement. */
const ShareBars: FunctionComponent<ShareBarsProps> = ({items, formatShare}) => {
	if (items.length === 0) {
		return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />;
	}
	return (
		<div className="flex flex-col gap-2">
			{[...items]
				.sort((a, b) => b.share - a.share)
				.map((item) => (
					<Tooltip key={item.key} title={`${item.label} : ${item.value} (${formatShare(item.share)})`}>
						<div>
							<div className="flex justify-between text-sm">
								<Typography.Text>{item.label}</Typography.Text>
								<Typography.Text type="secondary">
									{item.value} · {formatShare(item.share)}
								</Typography.Text>
							</div>
							<Progress percent={Math.round(item.share * 1000) / 10} showInfo={false} strokeColor={CHART_SERIES[0]} size="small" />
						</div>
					</Tooltip>
				))}
		</div>
	);
};

export default ShareBars;
