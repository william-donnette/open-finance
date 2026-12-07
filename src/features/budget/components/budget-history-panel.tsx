'use client';

import {useCurrency} from '@core/hooks/useCurrency';
import type {BudgetHistoryPointDto} from '@core/interfaces/api';
import {useTranslate} from '@refinedev/core';
import {signVisual} from '@ui/metric-tone';
import TimeSeriesChart from '@ui/time-series-chart';
import TrendValue from '@ui/trend-value';
import {Card, Col, Row, Segmented, Space, Statistic, Typography} from 'antd';
import {useMemo, useState, type FunctionComponent} from 'react';

type HistoryWindow = 6 | 12 | 24 | 36;

interface BudgetHistoryPanelProps {
	readonly points: ReadonlyArray<BudgetHistoryPointDto>;
}

/**
 * Onglet Historique du budget : comparaison dédiée Revenus vs Dépenses en colonnes groupées mois par mois
 * (hors virements internes et épargne) suivie de la courbe lissée d'évolution avec la capacité d'épargne.
 */
const BudgetHistoryPanel: FunctionComponent<BudgetHistoryPanelProps> = ({points}) => {
	const translate = useTranslate();
	const {moneyShort, month: monthLabel} = useCurrency();
	const [windowMonths, setWindowMonths] = useState<HistoryWindow>(12);

	const visible = useMemo(() => points.slice(-windowMonths), [points, windowMonths]);

	const summary = useMemo(() => {
		if (visible.length === 0) {
			return null;
		}
		const count = visible.length;
		const avgIncomeCents = Math.round(visible.reduce((sum, p) => sum + p.incomeCents, 0) / count);
		const avgExpensesCents = Math.round(visible.reduce((sum, p) => sum + p.expensesCents, 0) / count);
		return {
			avgIncomeCents,
			avgExpensesCents,
			avgBalanceCents: avgIncomeCents - avgExpensesCents,
		};
	}, [visible]);

	const comparisonData = useMemo(() => {
		const incomeLabel = translate('budget.income');
		const expensesLabel = translate('budget.expenses');
		return visible.flatMap((point) => {
			const period = monthLabel(point.month);
			return [
				{period, value: point.incomeCents / 100, series: incomeLabel},
				{period, value: point.expensesCents / 100, series: expensesLabel},
			];
		});
	}, [visible, monthLabel, translate]);

	const trendData = useMemo(() => {
		const incomeLabel = translate('budget.income');
		const expensesLabel = translate('budget.expenses');
		const capacityLabel = translate('budget.capacity');
		return visible.flatMap((point) => {
			const period = monthLabel(point.month);
			return [
				{period, value: point.incomeCents / 100, series: incomeLabel},
				{period, value: point.expensesCents / 100, series: expensesLabel},
				{period, value: point.capacityCents / 100, series: capacityLabel},
			];
		});
	}, [visible, monthLabel, translate]);

	return (
		<Space orientation="vertical" size="middle" className="w-full">
			<Card
				size="small"
				title={translate('budget.incomeVsExpensesTitle')}
				extra={
					<Segmented<HistoryWindow>
						size="small"
						value={windowMonths}
						onChange={setWindowMonths}
						options={[6, 12, 24, 36].map((count) => ({
							value: count as HistoryWindow,
							label: translate('common.months', {count}),
						}))}
					/>
				}
			>
				<Space orientation="vertical" size="middle" className="w-full">
					{summary && (
						<Row gutter={[16, 16]}>
							<Col xs={24} sm={8}>
								<Statistic
									title={translate('budget.avgMonthlyIncome')}
									value={moneyShort(summary.avgIncomeCents)}
								/>
							</Col>
							<Col xs={24} sm={8}>
								<Statistic
									title={translate('budget.avgMonthlyExpenses')}
									value={moneyShort(summary.avgExpensesCents)}
								/>
							</Col>
							<Col xs={24} sm={8}>
								<Statistic
									title={translate('budget.avgMonthlyBalance')}
									valueRender={() => {
										const visual = signVisual(summary.avgBalanceCents);
										return (
											<TrendValue
												value={moneyShort(summary.avgBalanceCents)}
												tone={visual.tone}
												trend={visual.trend}
												strong
											/>
										);
									}}
								/>
							</Col>
						</Row>
					)}
					<TimeSeriesChart
						kind="column"
						data={comparisonData}
						format={(value) => moneyShort(value * 100)}
						height={300}
					/>
					<Typography.Text type="secondary" className="text-xs">
						{translate('budget.incomeVsExpensesHint')}
					</Typography.Text>
				</Space>
			</Card>
			<Card size="small" title={translate('budget.historyTitle')}>
				<TimeSeriesChart
					kind="area"
					data={trendData}
					format={(value) => moneyShort(value * 100)}
					height={280}
				/>
			</Card>
		</Space>
	);
};

export default BudgetHistoryPanel;
