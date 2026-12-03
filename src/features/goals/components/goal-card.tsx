import {CheckCircleFilled, ClockCircleFilled, ExclamationCircleFilled, MinusCircleFilled, QuestionCircleFilled} from '@ant-design/icons';
import {useCurrency} from '@core/hooks/useCurrency';
import type {GoalPlanDto} from '@core/interfaces/api';
import type {GoalProgressStatus} from '@core/metrics/goals';
import {DeleteButton, EditButton} from '@refinedev/antd';
import {useTranslate} from '@refinedev/core';
import {STATUS_COLORS} from '@theme';
import {thresholdVisual} from '@ui/metric-tone';
import TrendValue from '@ui/trend-value';
import {Card, Descriptions, Progress, Space, Tag, Typography} from 'antd';
import type {FunctionComponent, ReactNode} from 'react';

const PROGRESS_STATUS: Record<GoalProgressStatus, {color: string; icon: ReactNode}> = {
	atteint: {color: STATUS_COLORS.good, icon: <CheckCircleFilled />},
	a_l_heure: {color: STATUS_COLORS.good, icon: <ClockCircleFilled />},
	en_retard: {color: STATUS_COLORS.warning, icon: <ExclamationCircleFilled />},
	echeance_depassee: {color: STATUS_COLORS.critical, icon: <ExclamationCircleFilled />},
	cible_inconnue: {color: 'default', icon: <QuestionCircleFilled />},
	inactif: {color: 'default', icon: <MinusCircleFilled />},
};

interface GoalCardProps {
	goal: GoalPlanDto;
	onDeleted: () => void;
}

/** Carte d'objectif : avancement, effort mensuel nécessaire et financé, support conseillé. */
const GoalCard: FunctionComponent<GoalCardProps> = ({goal, onDeleted}) => {
	const translate = useTranslate();
	const {money, moneyShort, percent, month} = useCurrency();
	const status = PROGRESS_STATUS[goal.status];
	const coverageVisual = thresholdVisual(goal.coverage, {goodMin: 1, warningMin: 0.5});

	return (
		<Card
			size="small"
			className="h-full"
			style={status.color !== 'default' ? {borderTop: `3px solid ${status.color}`} : undefined}
			title={
				<Space orientation="vertical" size={0}>
					<Typography.Text strong>{goal.name}</Typography.Text>
					<Typography.Text type="secondary" className="text-xs">
						{translate(`goals.types.${goal.type}`)} · {translate('goals.deadline', {date: month(goal.targetDate)})} · {translate('goals.priority', {priority: goal.priority})}
					</Typography.Text>
				</Space>
			}
			extra={
				<Tag color={status.color} icon={status.icon}>
					{translate(`goals.progressStatuses.${goal.status}`)}
				</Tag>
			}
			actions={[
				<EditButton key="edit" size="small" recordItemId={goal.id} resource="goals" />,
				<DeleteButton key="delete" size="small" recordItemId={goal.id} resource="goals" onSuccess={onDeleted} />,
			]}
		>
			<Progress
				percent={Math.min(100, Math.round((goal.progress ?? 0) * 100))}
				strokeColor={status.color === 'default' ? undefined : status.color}
				format={() => percent(goal.progress, 0)}
			/>
			<Descriptions size="small" column={1} className="mt-2">
				<Descriptions.Item label={translate('goals.capitalVsTarget')}>
					<Space size={4} wrap>
						<Typography.Text strong>{money(goal.allocatedCents)}</Typography.Text>
						<Typography.Text type="secondary">
							/ {goal.targetCents === null ? translate('goals.unknownTarget') : moneyShort(goal.targetCents)}
							{goal.type === 'retraite' && goal.targetCents !== null ? ` (${translate('goals.fiTarget')})` : ''}
						</Typography.Text>
					</Space>
				</Descriptions.Item>
				<Descriptions.Item label={translate('goals.monthlyVsRequired')}>
					<Space size={6} wrap>
						<Typography.Text strong>{translate('goals.perMonth', {amount: money(goal.fundedMonthlyCents)})}</Typography.Text>
						<Typography.Text type="secondary">
							/ {goal.requiredMonthlyCents === null ? '—' : translate('goals.perMonth', {amount: money(goal.requiredMonthlyCents)})}
						</Typography.Text>
						{goal.coverage !== null && (
							<TrendValue
								value={`(${translate('goals.coverage', {coverage: percent(goal.coverage, 0)})})`}
								tone={coverageVisual.tone}
								trend={coverageVisual.trend}
							/>
						)}
					</Space>
				</Descriptions.Item>
				<Descriptions.Item label={translate('goals.vehicle')}>{translate(`goals.vehicles.${goal.recommendedVehicle}`)}</Descriptions.Item>
			</Descriptions>
			{goal.description && (
				<Typography.Paragraph type="secondary" className="!mb-0 text-xs" ellipsis={{rows: 2}}>
					{goal.description}
				</Typography.Paragraph>
			)}
		</Card>
	);
};

export default GoalCard;
