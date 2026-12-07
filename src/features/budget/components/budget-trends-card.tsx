import {CalendarOutlined, FallOutlined, RiseOutlined, StarOutlined} from '@ant-design/icons';
import {useCurrency} from '@core/hooks/useCurrency';
import {useMetric} from '@core/hooks/useMetric';
import type {BudgetInsightsDto, CategoryTrendDto} from '@core/interfaces/api';
import {useTranslate} from '@refinedev/core';
import {Button, Card, Empty, List, Space, Tag, Typography} from 'antd';
import type {FunctionComponent, ReactNode} from 'react';

const KIND_VISUAL: Record<CategoryTrendDto['kind'], {color: string; icon: ReactNode}> = {
	hausse: {color: 'red', icon: <RiseOutlined />},
	nouveau: {color: 'orange', icon: <StarOutlined />},
	baisse: {color: 'green', icon: <FallOutlined />},
};

/**
 * Synthèse des évolutions du mois et des éléments « À prévoir » (provisions, dépenses saisonnières,
 * prélèvements récurrents) depuis les mêmes données calculées.
 */
const BudgetTrendsCard: FunctionComponent<{month: string; onManageOutlook?: () => void}> = ({
	month,
	onManageOutlook,
}) => {
	const translate = useTranslate();
	const {money, moneyShort, month: monthLabel, percent} = useCurrency();
	const insights = useMetric<BudgetInsightsDto>('metrics/budget-insights', {month});
	const data = insights.data;
	const trends = data?.trends ?? [];
	const upcoming = (data?.planned ?? []).filter((p) => !p.past);
	const seasons = (data?.seasonal ?? []).filter((s) => s.items.length > 0);
	const recurring = data?.recurring ?? [];
	const increases = recurring.filter((r) => r.changeRatio !== null && r.changeRatio > 0);

	return (
		<Space orientation="vertical" size="middle" className="w-full">
			<Card
				size="small"
				title={translate('budget.tabs.outlook')}
				loading={insights.isLoading}
				extra={
					onManageOutlook && (
						<Button type="link" size="small" onClick={onManageOutlook}>
							{translate('buttons.edit')}
						</Button>
					)
				}
			>
				<Space orientation="vertical" size="small" className="w-full">
					<div className="flex items-center justify-between gap-2 text-sm">
						<Typography.Text type="secondary">
							{translate('budget.outlook.provision')} ({upcoming.length})
						</Typography.Text>
						<Typography.Text strong>{moneyShort(data?.provisionMonthlyCents ?? 0)}</Typography.Text>
					</div>
					{upcoming.slice(0, 3).map((item) => (
						<div key={item.id} className="flex items-center justify-between gap-2 text-xs">
							<Space size={6}>
								<CalendarOutlined className="opacity-60" />
								<Typography.Text>{item.name}</Typography.Text>
								<Typography.Text type="secondary">({monthLabel(item.month)})</Typography.Text>
							</Space>
							<Typography.Text type="secondary">
								{translate('budget.outlook.monthlyValue', {
									amount: money(item.monthlyProvisionCents),
									count: item.monthsLeft,
								})}
							</Typography.Text>
						</div>
					))}
					<div className="flex items-center justify-between gap-2 text-sm">
						<Typography.Text type="secondary">
							{translate('budget.outlook.recurringTitle')}
						</Typography.Text>
						<Typography.Text>
							{moneyShort(data?.recurringMonthlyCents ?? 0)} ({translate('budget.outlook.recurringHint', {count: recurring.length, increases: increases.length})})
						</Typography.Text>
					</div>
					{seasons.length > 0 ? (
						seasons.slice(0, 2).map((season) => (
							<div key={season.month} className="text-xs">
								<Tag color="orange">{monthLabel(season.month)}</Tag>
								<Typography.Text type="secondary">
									{season.items
										.slice(0, 2)
										.map((item) =>
											translate('budget.outlook.seasonItem', {
												name: item.categoryName ?? translate('budget.outlook.uncategorized'),
												extra: moneyShort(item.extraCents),
											})
										)
										.join(' · ')}
								</Typography.Text>
							</div>
						))
					) : (
						<Typography.Text type="secondary" className="text-xs">
							{translate('budget.outlook.seasonalEmpty')}
						</Typography.Text>
					)}
				</Space>
			</Card>
			<Card size="small" title={translate('budget.trends.title')} loading={insights.isLoading}>
				{trends.length ? (
					<List
						size="small"
						dataSource={[...trends]}
						renderItem={(trend) => {
							const visual = KIND_VISUAL[trend.kind];
							return (
								<List.Item>
									<Space wrap>
										<Tag color={visual.color} icon={visual.icon}>
											{translate(`budget.trends.kinds.${trend.kind}`)}
										</Tag>
										<Typography.Text strong>{trend.categoryName ?? translate('budget.outlook.uncategorized')}</Typography.Text>
										<Typography.Text type="secondary">
											{translate('budget.trends.line', {
												current: money(trend.currentCents),
												average: money(trend.averageCents),
												gap: money(trend.gapCents),
												ratio: trend.gapRatio === null ? '—' : percent(trend.gapRatio, 0),
											})}
										</Typography.Text>
									</Space>
								</List.Item>
							);
						}}
					/>
				) : (
					<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={translate('budget.trends.empty', {count: insights.data?.referenceMonths ?? 0})} />
				)}
			</Card>
		</Space>
	);
};

export default BudgetTrendsCard;
