import {CheckCircleFilled, CloseCircleFilled, ExclamationCircleFilled} from '@ant-design/icons';
import type {HealthLevel} from '@core/interfaces/finance';
import {STATUS_COLORS} from '@theme';
import {Tag} from 'antd';
import type {FunctionComponent, ReactNode} from 'react';

interface HealthBadgeProps {
	level: HealthLevel;
	label: string;
}

const LEVELS: Record<HealthLevel, {color: string; icon: ReactNode}> = {
	vert: {color: STATUS_COLORS.good, icon: <CheckCircleFilled />},
	orange: {color: STATUS_COLORS.warning, icon: <ExclamationCircleFilled />},
	rouge: {color: STATUS_COLORS.critical, icon: <CloseCircleFilled />},
};

/** Pastille verte / orange / rouge, toujours avec icône et libellé (jamais la couleur seule). */
const HealthBadge: FunctionComponent<HealthBadgeProps> = ({level, label}) => (
	<Tag color={LEVELS[level].color} icon={LEVELS[level].icon} className="m-0">
		{label}
	</Tag>
);

export default HealthBadge;
