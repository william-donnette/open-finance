'use client';

import {ArrowLeftOutlined, RiseOutlined, StarOutlined} from '@ant-design/icons';
import {useCurrency} from '@core/hooks/useCurrency';
import {useMetric} from '@core/hooks/useMetric';
import type {AssetClassAccountDto, AssetClassDetailDto} from '@core/interfaces/api';
import {useTranslate} from '@refinedev/core';
import KpiCard from '@ui/kpi-card';
import {signVisual, thresholdVisual} from '@ui/metric-tone';
import PageState from '@ui/page-state';
import {compareNullableNumber, compareText} from '@ui/table-sorters';
import TimeSeriesChart from '@ui/time-series-chart';
import TrendValue from '@ui/trend-value';
import {Alert, Button, Card, Col, Row, Space, Table, Tag, Tooltip, Typography} from 'antd';
import Link from 'next/link';
import {useParams} from 'next/navigation';
import type {FunctionComponent} from 'react';

/** Page de détail d'une classe d'actifs : indicateurs, évolution mensuelle et comptes associés. */
const AssetClassShowPage: FunctionComponent = () => {
	const translate = useTranslate();
	const {money, moneyShort, percent, points, month, date} = useCurrency();
	const code = String(useParams<{code: string}>().code ?? '');
	const {data, isLoading, isError} = useMetric<AssetClassDetailDto>(
		'metrics/asset-class-detail',
		{code}
	);

	const cls = data?.assetClass;
	const hasGainsChart = (data?.evolution ?? []).some((item) => item.gainCents !== null && item.gainCents !== 0);

	return (
		<Space orientation="vertical" size="middle" className="w-full">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<Space wrap>
					<Link href="/patrimony">
						<Button icon={<ArrowLeftOutlined />}>
							{translate('patrimony.detail.back')}
						</Button>
					</Link>
					{data && cls && (
						<div className="flex flex-col">
							<Typography.Title level={3} className="!m-0">
								{translate(`assetClasses.${cls.code}`)}
							</Typography.Title>
							<Space size={8} wrap className="mt-1">
								<Tooltip title={translate('patrimony.riskLevel', {risk: cls.risk})}>
									<Tag className="!m-0">{`${cls.risk} / 5`}</Tag>
								</Tooltip>
								<Tag className="!m-0">
									{translate('patrimony.detail.taxTag', {
										rate: percent(data.taxRate, 1),
									})}
								</Tag>
								{!data.nonInvested && cls.allocation.score > 0 && (
									<Tag color="success" icon={<RiseOutlined />} className="!m-0">
										{translate('patrimony.reinforce')}
									</Tag>
								)}
							</Space>
						</div>
					)}
				</Space>
			</div>

			<PageState
				isLoading={isLoading}
				isError={isError}
				errorTitle={translate('errors.loading')}
			>
				{data && cls && (() => {
					const shareGap = cls.share - cls.allocation.targetShare;
					const shareTone = data.nonInvested
						? 'neutral'
						: Math.abs(shareGap) <= 0.03
							? 'good'
							: shareGap < 0
								? 'warning'
								: 'neutral';
					const returnVisual = thresholdVisual(cls.grossAnnualReturn, {
						goodMin: Math.max(0.03, cls.expectedNetReturn),
						warningMin: 0,
					});
					const gainVisual = signVisual(cls.averageMonthlyNetGainCents, {
						zeroTone: 'neutral',
					});

					return (
						<Space orientation="vertical" size="middle" className="w-full">
							{data.nonInvested && (
								<Alert
									type="info"
									showIcon
									title={translate('patrimony.detail.nonInvestedInfo')}
								/>
							)}

							<Row gutter={[16, 16]}>
								<Col xs={24} sm={12} xl={6}>
									<KpiCard
										title={translate('patrimony.value')}
										value={money(cls.valueCents)}
										hint={translate('patrimony.avgPrefix', {
											value: money(cls.averageValueCents),
										})}
									/>
								</Col>
								<Col xs={24} sm={12} xl={6}>
									<KpiCard
										title={translate('patrimony.share')}
										value={percent(cls.share)}
										tone={shareTone}
										hint={
											data.nonInvested
												? undefined
												: translate('patrimony.detail.targetWithGap', {
														target: percent(cls.allocation.targetShare),
														gap: points(shareGap, 1),
													})
										}
									/>
								</Col>
								<Col xs={24} sm={12} xl={6}>
									<KpiCard
										title={translate('patrimony.grossReturn')}
										value={percent(cls.grossAnnualReturn, 2)}
										tone={returnVisual.tone}
										trend={returnVisual.trend}
										hint={translate('patrimony.expectedPrefix', {
											value: percent(cls.expectedNetReturn, 2),
										})}
									/>
								</Col>
								<Col xs={24} sm={12} xl={6}>
									<KpiCard
										title={translate('patrimony.monthlyNetGainTitle')}
										value={money(cls.averageMonthlyNetGainCents)}
										tone={gainVisual.tone}
										trend={gainVisual.trend}
										hint={translate('patrimony.totalGainsHint', {
											amount: moneyShort(cls.totalGainsCents),
										})}
									/>
								</Col>
							</Row>

							<Row gutter={[16, 16]}>
								<Col xs={24} xl={hasGainsChart ? 14 : 24}>
									<Card
										size="small"
										title={translate('patrimony.detail.evolutionTitle')}
										className="h-full"
									>
										<TimeSeriesChart
											data={data.evolution.map((point) => ({
												period: month(point.month),
												value: point.valueCents / 100,
											}))}
											format={(value) => moneyShort(value * 100)}
											height={260}
											emptyText={translate('patrimony.detail.emptyEvolution')}
										/>
									</Card>
								</Col>
								{hasGainsChart && (
									<Col xs={24} xl={10}>
										<Card
											size="small"
											title={translate('patrimony.detail.monthlyGainsTitle')}
											className="h-full"
										>
											<TimeSeriesChart
												kind="column"
												data={data.evolution
													.filter((point) => point.gainCents !== null)
													.map((point) => ({
														period: month(point.month),
														value: (point.gainCents ?? 0) / 100,
													}))}
												format={(value) => moneyShort(value * 100)}
												height={260}
												emptyText={translate(
													'patrimony.detail.emptyEvolution'
												)}
											/>
										</Card>
									</Col>
								)}
							</Row>

							<Card size="small" title={translate('patrimony.detail.accountsTitle')}>
								<Table<AssetClassAccountDto>
									size="small"
									rowKey="id"
									pagination={false}
									scroll={{x: 'max-content'}}
									dataSource={[...data.accounts]}
									locale={{emptyText: translate('patrimony.detail.emptyAccounts')}}
									columns={[
										{
											title: translate('accounts.name'),
											dataIndex: 'name',
											sorter: (a, b) => compareText(a.name, b.name),
											render: (name: string, row) => (
												<Space size={4}>
													<Link
														href={`/accounts/${row.id}`}
														className="font-medium hover:underline"
													>
														{name}
													</Link>
													{row.bestOfClass && (
														<Tooltip
															title={translate(
																'accounts.bestOfClassHint'
															)}
														>
															<Tag
																color="success"
																icon={<StarOutlined />}
																className="!m-0"
															>
																{translate('accounts.bestOfClass')}
															</Tag>
														</Tooltip>
													)}
												</Space>
											),
										},
										{
											title: translate('accounts.institution'),
											dataIndex: 'institution',
											sorter: (a, b) =>
												compareText(a.institution, b.institution),
										},
										{
											title: translate('accounts.envelope'),
											dataIndex: 'envelope',
											render: (envelope: string) => (
												<Tag>{translate(`envelopes.${envelope}`)}</Tag>
											),
										},
										{
											title: translate('accounts.balance'),
											dataIndex: 'balanceCents',
											align: 'right',
											defaultSortOrder: 'descend',
											sorter: (a, b) =>
												compareNullableNumber(
													a.balanceCents,
													b.balanceCents
												),
											render: (cents: number | null, row) => (
												<div className="flex flex-col items-end leading-tight">
													<Typography.Text strong>
														{money(cents)}
													</Typography.Text>
													{row.balanceDate && (
														<Typography.Text
															type="secondary"
															className="text-xs"
														>
															{date(row.balanceDate)}
														</Typography.Text>
													)}
												</div>
											),
										},
										{
											title: translate('patrimony.detail.shareInClass'),
											dataIndex: 'shareInClass',
											align: 'right',
											sorter: (a, b) => a.shareInClass - b.shareInClass,
											render: (value: number) => percent(value),
										},
										{
											title: translate('accounts.xirr'),
											key: 'xirr',
											align: 'right',
											sorter: (a, b) =>
												compareNullableNumber(
													a.xirr ?? a.simpleYield,
													b.xirr ?? b.simpleYield
												),
											render: (_, row) => {
												const value = row.xirr ?? row.simpleYield;
												const visual = signVisual(value);
												return (
													<TrendValue
														value={percent(value, 2)}
														tone={visual.tone}
														trend={visual.trend}
													/>
												);
											},
										},
									]}
								/>
							</Card>
						</Space>
					);
				})()}
			</PageState>
		</Space>
	);
};

export default AssetClassShowPage;
