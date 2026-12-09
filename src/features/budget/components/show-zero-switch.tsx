import {useTranslate} from '@refinedev/core';
import {Space, Switch, Typography} from 'antd';
import type {FunctionComponent} from 'react';

interface ShowZeroSwitchProps {
	hiddenCount: number;
	checked: boolean;
	onChange: (checked: boolean) => void;
}

/** Interrupteur permettant d'afficher ou masquer les catégories budgétaires dont le montant est nul. */
const ShowZeroSwitch: FunctionComponent<ShowZeroSwitchProps> = ({hiddenCount, checked, onChange}) => {
	const translate = useTranslate();
	if (hiddenCount <= 0) {
		return null;
	}
	const label = translate('budget.showZero', {count: hiddenCount});
	return (
		<Space size={8}>
			<Typography.Text type="secondary" className="text-xs">
				{label}
			</Typography.Text>
			<Switch size="small" checked={checked} onChange={onChange} aria-label={label} />
		</Space>
	);
};

export default ShowZeroSwitch;
