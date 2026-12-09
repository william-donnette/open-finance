import {BankOutlined, CalendarOutlined, CheckCircleFilled, ClockCircleFilled, EditOutlined, InfoCircleOutlined, TagOutlined} from '@ant-design/icons';
import {useCurrency} from '@core/hooks/useCurrency';
import type {GoalPlanDto} from '@core/interfaces/api';
import type {GoalProgressStatus} from '@core/metrics/goals';
import {DeleteButton} from '@refinedev/antd';
import {useTranslate} from '@refinedev/core';
import {ANTD_THEME, STATUS_COLORS} from '@theme';
import {thresholdVisual} from '@ui/metric-tone';
import TrendValue from '@ui/trend-value';
import {Button, Card, Descriptions, Progress, Space, Tag, Tooltip, Typography} from 'antd';
import Link from 'next/link';
import type {FunctionComponent, ReactNode} from 'react';

const STATUS_ICON: Record<GoalProgressStatus, ReactNode> = {
	passe: <CheckCircleFilled />,
	en_cours: <ClockCircleFilled />,
	futur: <CalendarOutlined />,
};

const statusColorOf = (goal: GoalPlanDto): string => {
	if (goal.status === 'passe') {
		return 'default';
	}
	if (goal.status === 'en_cours') {
		return ANTD_THEME.token?.colorPrimary ?? '#257de0';
	}
	if (goal.targetCents === null || goal.coverage === null) {
		return 'default';
	}
	return goal.coverage >= 0.999 ? STATUS_COLORS.good : STATUS_COLORS.warning;
};

interface GoalCardProps {
	goal: GoalPlanDto;
	onDeleted: () => void;
	/** Ouvre le formulaire de modification de cet objectif */
	onEdit: () => void;
}

/** Carte d'objectif : suivi des dépenses liées pour « passé » / « en cours », effort mensuel prévisionnel pour « futur ». */
const GoalCard: FunctionComponent<GoalCardProps> = ({goal, onDeleted, onEdit}) => {
	const translate = useTranslate();
	const {money, moneyShort, percent, month} = useCurrency();
	const tagColor = statusColorOf(goal);
	const coverageVisual = thresholdVisual(goal.coverage, {goodMin: 1, warningMin: 0.5});
	const isSpendingMode = goal.status === 'passe' || goal.status === 'en_cours';

	return (
		<Card
			size="small"
			className="h-full"
			style={tagColor !== 'default' ? {borderTop: `3px solid ${tagColor}`} : undefined}
			title={
				<Space orientation="vertical" size={0}>
					<Typography.Text strong>{goal.name}</Typography.Text>
					<Typography.Text type="secondary" className="text-xs">
						{translate(`goals.types.${goal.type}`)} · {translate('goals.deadline', {date: month(goal.targetDate)})}
					</Typography.Text>
				</Space>
			}
			extra={
				<Tag color={tagColor} icon={STATUS_ICON[goal.status]}>
					{translate(`goals.progressStatuses.${goal.status}`)}
				</Tag>
			}
			actions={[
				<Button key="edit" size="small" icon={<EditOutlined />} onClick={onEdit}>
					{translate('buttons.edit')}
				</Button>,
				<DeleteButton key="delete" size="small" recordItemId={goal.id} resource="goals" onSuccess={onDeleted} />,
			]}
		>
			<Progress
				percent={Math.min(100, Math.round((goal.progress ?? 0) * 100))}
				strokeColor={tagColor === 'default' ? undefined : tagColor}
				format={() => percent(goal.progress, 0)}
			/>
			<Descriptions size="small" column={1} className="mt-2">
				{isSpendingMode ? (
					<Descriptions.Item label={translate('goals.spent')}>
						<Space size={6} wrap>
							<Typography.Text strong>{money(goal.spentCents)}</Typography.Text>
							{goal.targetCents !== null && (
								<Typography.Text type="secondary">/ {moneyShort(goal.targetCents)}</Typography.Text>
							)}
							{goal.linkedTransactionCount > 0 && (
								<Link href={`/transactions?goalId=${goal.id}`} className="text-xs hover:underline">
									{translate('goals.linkedTransactions', {count: goal.linkedTransactionCount})}
								</Link>
							)}
						</Space>
					</Descriptions.Item>
				) : (
					<Descriptions.Item label={translate('goals.capitalVsTarget')}>
						<Space size={4} wrap>
							{goal.linkedAccountsCents > 0 && goal.manualAllocatedCents > 0 ? (
								<Tooltip
									title={translate('goals.capitalBreakdown', {
										accounts: money(goal.linkedAccountsCents),
										manual: money(goal.manualAllocatedCents),
									})}
								>
									<Typography.Text strong>{money(goal.allocatedCents)}</Typography.Text>
								</Tooltip>
							) : (
								<Typography.Text strong>{money(goal.allocatedCents)}</Typography.Text>
							)}
							<Typography.Text type="secondary">
								/ {goal.targetCents === null ? translate('goals.unknownTarget') : moneyShort(goal.targetCents)}
								{goal.type === 'retraite' && goal.targetCents !== null ? ` (${translate('goals.fiTarget')})` : ''}
							</Typography.Text>
						</Space>
					</Descriptions.Item>
				)}
				{goal.linkedAccountNames.length > 0 && (
					<Descriptions.Item label={translate('goals.fields.linkedAccounts')}>
						<Space size={[4, 4]} wrap>
							{goal.linkedAccountNames.map((name) => (
								<Tag key={name} icon={<BankOutlined />}>
									{name}
								</Tag>
							))}
						</Space>
					</Descriptions.Item>
				)}
				{!isSpendingMode && (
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
				)}
				{goal.categoryName && (
					<Descriptions.Item label={translate('goals.fields.category')}>
						<Tag icon={<TagOutlined />} className="!m-0">
							{goal.categoryName}
						</Tag>
					</Descriptions.Item>
				)}
				<Descriptions.Item label={translate('goals.fields.savingsSource')}>
					<Tooltip title={translate(`goals.savingsSourceHints.${goal.savingsSource}`)}>
						<Tag color={goal.savingsSource === 'patrimoine' ? 'geekblue' : 'cyan'} className="!m-0">
							<span className="inline-flex items-center gap-1">
								<span>{translate(`goals.savingsSources.${goal.savingsSource}`)}</span>
								<InfoCircleOutlined className="opacity-70" />
							</span>
						</Tag>
					</Tooltip>
				</Descriptions.Item>
				{!isSpendingMode && (
					<Descriptions.Item label={translate('goals.vehicle')}>{translate(`goals.vehicles.${goal.recommendedVehicle}`)}</Descriptions.Item>
				)}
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
