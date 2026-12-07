'use client';

import {CheckCircleOutlined, ClockCircleOutlined, EyeOutlined} from '@ant-design/icons';
import {useCurrency} from '@core/hooks/useCurrency';
import {useMetric} from '@core/hooks/useMetric';
import type {MonthlyReportItemDto} from '@core/interfaces/api';
import {List} from '@refinedev/antd';
import {useTranslate} from '@refinedev/core';
import {STATUS_COLORS} from '@theme';
import KpiCard from '@ui/kpi-card';
import {signVisual} from '@ui/metric-tone';
import PageState from '@ui/page-state';
import {compareText} from '@ui/table-sorters';
import TrendValue from '@ui/trend-value';
import {Button, Col, Row, Space, Table, Tag, Tooltip, Typography} from 'antd';
import Link from 'next/link';
import type {FunctionComponent} from 'react';

/**
 * Rapports mensuels : tous les mois depuis les premières données, toujours calculés et à jour, avec revenus,
 * entrées, sorties et variation du total des soldes sur le mois.
 */
const ReportsPage: FunctionComponent = () => {
	const translate = useTranslate();
	const {money, month} = useCurrency();
	const reports = useMetric<Array<MonthlyReportItemDto>>('monthly-reports');

	return (
		<List title={translate('reports.title')}>
			<Space orientation="vertical" size="middle" className="w-full">
				<Typography.Text type="secondary">{translate('reports.subtitle')}</Typography.Text>
				<PageState
					isLoading={reports.isLoading}
					isError={reports.isError}
					errorTitle={translate('errors.loading')}
				>
					{(() => {
						const rows = reports.data ?? [];
						const latest = rows.find((item) => !item.current) ?? rows[0];
						const savingsTone = latest ? signVisual(latest.savingsNetCents) : undefined;
						const changeTone = latest ? signVisual(latest.balanceChangeCents ?? 0) : undefined;
						return (
							<Space orientation="vertical" size="middle" className="w-full">
								{latest && (
									<Row gutter={[16, 16]}>
										<Col xs={24} sm={8}>
											<KpiCard
												title={translate('reports.income')}
												value={money(latest.incomeCents)}
												hint={translate('reports.latestMonth', {
													month: month(latest.month),
												})}
												tone={latest.incomeCents > 0 ? 'good' : 'neutral'}
											/>
										</Col>
										<Col xs={24} sm={8}>
											<KpiCard
												title={translate('reports.savingsNet')}
												value={`${latest.savingsNetCents > 0 ? '+' : ''}${money(latest.savingsNetCents)}`}
												hint={translate('reports.latestMonth', {
													month: month(latest.month),
												})}
												tone={savingsTone?.tone}
												trend={savingsTone?.trend}
											/>
										</Col>
										<Col xs={24} sm={8}>
											<KpiCard
												title={translate('reports.balanceChange')}
												value={
													latest.balanceChangeCents === null
														? '—'
														: `${latest.balanceChangeCents > 0 ? '+' : ''}${money(latest.balanceChangeCents)}`
												}
												hint={translate('reports.latestMonth', {
													month: month(latest.month),
												})}
												tone={changeTone?.tone}
												trend={changeTone?.trend}
											/>
										</Col>
									</Row>
								)}
								<Table<MonthlyReportItemDto>
									dataSource={rows}
									rowKey="month"
									size="small"
									scroll={{x: 'max-content'}}
									pagination={{pageSize: 24, hideOnSinglePage: true}}
								>
						<Table.Column<MonthlyReportItemDto>
							dataIndex="month"
							title={translate('reports.month')}
							sorter={(a, b) => compareText(a.month, b.month)}
							render={(key: string, row) => (
								<Space size={6}>
									<Link href={`/reports/${key}`}>{month(key)}</Link>
									{row.current && (
										<Tag
											color={STATUS_COLORS.warning}
											icon={<ClockCircleOutlined />}
										>
											{translate('reports.inProgress')}
										</Tag>
									)}
								</Space>
							)}
						/>
						<Table.Column<MonthlyReportItemDto>
							dataIndex="incomeCents"
							align="right"
							title={translate('reports.income')}
							sorter={(a, b) => a.incomeCents - b.incomeCents}
							render={(cents: number) => money(cents)}
						/>
						<Table.Column<MonthlyReportItemDto>
							dataIndex="inflowsCents"
							align="right"
							title={translate('reports.inflows')}
							sorter={(a, b) => a.inflowsCents - b.inflowsCents}
							render={(cents: number) => money(cents)}
						/>
						<Table.Column<MonthlyReportItemDto>
							dataIndex="outflowsCents"
							align="right"
							title={translate('reports.outflows')}
							sorter={(a, b) => a.outflowsCents - b.outflowsCents}
							render={(cents: number) => money(cents)}
						/>
						<Table.Column<MonthlyReportItemDto>
							dataIndex="savingsNetCents"
							align="right"
							title={translate('reports.savingsNet')}
							sorter={(a, b) => a.savingsNetCents - b.savingsNetCents}
							render={(cents: number) => {
								if (cents === 0) {
									return <Typography.Text type="secondary">—</Typography.Text>;
								}
								const visual = signVisual(cents);
								return (
									<TrendValue
										value={`${cents > 0 ? '+' : ''}${money(cents)}`}
										tone={visual.tone}
										trend={visual.trend}
										strong
									/>
								);
							}}
						/>
						<Table.Column<MonthlyReportItemDto>
							dataIndex="balanceChangeCents"
							align="right"
							title={translate('reports.balanceChange')}
							sorter={(a, b) =>
								(a.balanceChangeCents ?? 0) - (b.balanceChangeCents ?? 0)
							}
							render={(cents: number | null) => {
								if (cents === null) {
									return <Typography.Text type="secondary">—</Typography.Text>;
								}
								const visual = signVisual(cents);
								return (
									<TrendValue
										value={`${cents > 0 ? '+' : ''}${money(cents)}`}
										tone={visual.tone}
										trend={visual.trend}
									/>
								);
							}}
						/>
						<Table.Column<MonthlyReportItemDto>
							key="reachedGoals"
							title={translate('reports.reachedGoals')}
							render={(_, row) =>
								row.reachedGoals.length === 0 ? (
									<Typography.Text type="secondary">—</Typography.Text>
								) : (
									<Space size={[4, 4]} wrap>
										{row.reachedGoals.map((goal) => (
											<Tooltip
												key={goal.id}
												title={translate('reports.reachedGoalTooltip', {
													spent: money(goal.spentCents),
													target: money(goal.targetCents),
												})}
											>
												<Link href={`/transactions?goalId=${goal.id}`}>
													<Tag
														color="success"
														icon={<CheckCircleOutlined />}
														className="!m-0"
													>
														{goal.name}
													</Tag>
												</Link>
											</Tooltip>
										))}
									</Space>
								)
							}
						/>
						<Table.Column<MonthlyReportItemDto>
							key="actions"
							align="right"
							render={(_, row) => (
								<Link href={`/reports/${row.month}`}>
									<Button size="small" icon={<EyeOutlined />}>
										{translate('reports.view')}
									</Button>
								</Link>
							)}
						/>
								</Table>
							</Space>
						);
					})()}
				</PageState>
			</Space>
		</List>
	);
};

export default ReportsPage;
