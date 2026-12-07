'use client';

import {InfoCircleOutlined, RiseOutlined, SafetyCertificateOutlined, SwapOutlined, WarningOutlined} from '@ant-design/icons';
import {useCurrency} from '@core/hooks/useCurrency';
import {useMetric} from '@core/hooks/useMetric';
import type {ClassPerformanceDto, PatrimonyDto} from '@core/interfaces/api';
import {useTranslate} from '@refinedev/core';
import ActualVsTarget from '@ui/actual-vs-target';
import KpiCard from '@ui/kpi-card';
import {signVisual, thresholdVisual} from '@ui/metric-tone';
import PageState from '@ui/page-state';
import PieDistributionChart from '@ui/pie-distribution-chart';
import {compareNullableNumber, compareText} from '@ui/table-sorters';
import TimeSeriesChart from '@ui/time-series-chart';
import TrendValue from '@ui/trend-value';
import {Card, Col, Row, Space, Switch, Table, Tag, Tooltip, Typography} from 'antd';
import Link from 'next/link';
import {useState, type FunctionComponent, type ReactNode} from 'react';

/** En-tête accompagné d'une info-bulle explicative. */
const ColumnHelp: FunctionComponent<{readonly label: string; readonly hint: string}> = ({
	label,
	hint,
}) => (
	<Tooltip title={hint}>
		<span className="inline-flex items-center gap-1">
			<span>{label}</span>
			<InfoCircleOutlined className="opacity-60 text-xs" />
		</span>
	</Tooltip>
);
ColumnHelp.displayName = 'ColumnHelp';

/** Couleur d'affichage d'un niveau de risque (0 = sans risque, 5 = très volatil). */
const riskTagColor = (risk: number): string => {
	if (risk <= 0) {
		return 'green';
	}
	if (risk <= 2) {
		return 'blue';
	}
	if (risk === 3) {
		return 'orange';
	}
	return 'volcano';
};

/**
 * Performance par classe d'actifs : répartition actuelle vs cible, rendements observés et espérés,
 * niveau de risque, priorité de renforcement et projections.
 */
const PatrimonyPage: FunctionComponent = () => {
	const translate = useTranslate();
	const {money, moneyShort, moneyDelta, percent, points} = useCurrency();
	const [showEmpty, setShowEmpty] = useState(false);
	const {data, isLoading, isError} = useMetric<PatrimonyDto>('metrics/patrimony');

	const cardTitle = (label: string, hint: string): ReactNode => (
		<ColumnHelp label={label} hint={hint} />
	);

	return (
		<PageState isLoading={isLoading} isError={isError} errorTitle={translate('errors.loading')}>
			{data &&
				(() => {
					const hasActivity = (row: ClassPerformanceDto) =>
						row.valueCents !== 0 ||
						row.averageValueCents !== 0 ||
						row.totalGainsCents !== 0;
					const hasActiveActions = data.classes.some(
						(row) => row.code === 'actions' && row.enabled !== false
					);
					const visibleClasses = data.classes.filter(
						(row) =>
							!(row.code === 'etfs' && !hasActivity(row) && hasActiveActions) &&
							(row.enabled !== false || hasActivity(row))
					);
					const activeClasses = visibleClasses.filter(
						(row) => hasActivity(row) || row.allocation.targetShare > 0
					);
					const displayedClasses = showEmpty ? visibleClasses : activeClasses;
					const emptyCount = visibleClasses.length - activeClasses.length;
					const comparisonClasses = activeClasses
						.filter((row) => row.share > 0 || row.allocation.targetShare > 0)
						.sort(
							(a, b) =>
								Math.max(b.share, b.allocation.targetShare) -
									Math.max(a.share, a.allocation.targetShare) ||
								b.share - a.share
						);
					const netVsExpectedGap =
						data.portfolio.netAnnualReturn !== null &&
						data.portfolio.expectedNetReturn !== null
							? data.portfolio.netAnnualReturn - data.portfolio.expectedNetReturn
							: null;
					const netState = thresholdVisual(data.portfolio.netAnnualReturn, {
						goodMin: data.portfolio.expectedNetReturn ?? 0.03,
						warningMin: 0,
					});
					const grossState = thresholdVisual(data.portfolio.grossAnnualReturn, {
						goodMin: 0.03,
						warningMin: 0,
					});
					const gainState = signVisual(data.portfolio.averageMonthlyNetGainCents, {
						zeroTone: 'warning',
					});
					const currentTotalCents = data.classes.reduce(
						(sum, row) => sum + row.valueCents,
						0
					);
					const forecastDeltaCents =
						data.nextMonthForecastCents !== null
							? data.nextMonthForecastCents - currentTotalCents
							: null;
					const forecastState = signVisual(
						forecastDeltaCents ?? data.portfolio.averageMonthlyNetGainCents,
						{zeroTone: 'warning'}
					);

					return (
						<Space orientation="vertical" size="middle" className="w-full">
							<div>
								<Typography.Title level={3} className="!m-0">
									{translate('patrimony.title')}
								</Typography.Title>
								<Typography.Text type="secondary">
									{translate('patrimony.subtitle')}
								</Typography.Text>
							</div>
							<Row gutter={[16, 16]}>
								<Col xs={24} sm={12} xl={6}>
									<KpiCard
										title={translate('patrimony.netVsExpected')}
										value={percent(data.portfolio.netAnnualReturn, 2)}
										tone={netState.tone}
										trend={netState.trend}
										hint={translate('patrimony.expectedWithGap', {
											expected: percent(data.portfolio.expectedNetReturn, 2),
											gap: points(netVsExpectedGap, 2),
										})}
									/>
								</Col>
								<Col xs={24} sm={12} xl={6}>
									<KpiCard
										title={translate('patrimony.grossReturn')}
										value={percent(data.portfolio.grossAnnualReturn, 2)}
										tone={grossState.tone}
										trend={grossState.trend}
										hint={translate('patrimony.totalGainsHint', {
											amount: moneyShort(data.portfolio.totalGainsCents),
										})}
									/>
								</Col>
								<Col xs={24} sm={12} xl={6}>
									<KpiCard
										title={translate('patrimony.monthlyNetGainTitle')}
										value={money(data.portfolio.averageMonthlyNetGainCents)}
										tone={gainState.tone}
										trend={gainState.trend}
										hint={translate('patrimony.monthlyNetGainHint')}
									/>
								</Col>
								<Col xs={24} sm={12} xl={6}>
									<KpiCard
										title={translate('patrimony.nextMonth')}
										value={moneyShort(data.nextMonthForecastCents)}
										tone={forecastState.tone}
										trend={forecastState.trend}
										hint={translate('patrimony.forecastVsCurrent', {
											current: moneyShort(currentTotalCents),
											delta: moneyDelta(forecastDeltaCents),
										})}
									/>
								</Col>
							</Row>
							<Row gutter={[16, 16]}>
								<Col xs={24} lg={8}>
									<Card
										size="small"
										title={translate('patrimony.currentAllocationPie')}
										className="h-full"
									>
										<PieDistributionChart
											items={activeClasses.map((row) => ({
												key: row.code,
												label: translate(`assetClasses.${row.code}`),
												value: row.valueCents / 100,
											}))}
											formatValue={(euros) => moneyShort(euros * 100)}
											formatShare={(share) => percent(share, 0)}
										/>
									</Card>
								</Col>
								<Col xs={24} lg={8}>
									<Card
										size="small"
										title={cardTitle(
											translate('patrimony.projectionTitle', {
												amount: moneyShort(
													data.projection.monthlySavingCents
												),
											}),
											translate('patrimony.projectionHelp')
										)}
										className="h-full"
									>
										<TimeSeriesChart
											height={260}
											showXLabels
											data={data.projection.observed.flatMap(
												(point, index) => [
													{
														period: translate('patrimony.yearTick', {
															year: point.year,
														}),
														value: point.savingsOnlyCents / 100,
														series: translate('patrimony.savingsOnly'),
													},
													{
														period: translate('patrimony.yearTick', {
															year: point.year,
														}),
														value: point.compoundedCents / 100,
														series: translate('patrimony.atObserved', {
															rate: percent(
																data.projection.observedReturn
															),
														}),
													},
													...(data.projection.expected[index]
														? [
																{
																	period: translate(
																		'patrimony.yearTick',
																		{year: point.year}
																	),
																	value:
																		data.projection.expected[
																			index
																		].compoundedCents / 100,
																	series: translate(
																		'patrimony.atExpected',
																		{
																			rate: percent(
																				data.projection
																					.expectedReturn
																			),
																		}
																	),
																},
															]
														: []),
												]
											)}
											format={(value) => moneyShort(value * 100)}
										/>
									</Card>
								</Col>
								<Col xs={24} lg={8}>
									<Card
										size="small"
										title={cardTitle(
											translate('patrimony.actualVsTargetChart'),
											translate('patrimony.targetExplain')
										)}
										className="h-full"
									>
										<TimeSeriesChart
											kind="bar"
											height={Math.max(260, comparisonClasses.length * 32)}
											showXLabels
											data={comparisonClasses.flatMap((row) => [
												{
													period: translate(`assetClasses.${row.code}`),
													value: row.share,
													series: translate('patrimony.actual'),
												},
												{
													period: translate(`assetClasses.${row.code}`),
													value: row.allocation.targetShare,
													series: translate('patrimony.targetSeries'),
												},
											])}
											format={(value) => percent(value, 0)}
										/>
									</Card>
								</Col>
							</Row>
							<Card
								size="small"
								title={cardTitle(
									translate('patrimony.rebalancingTitle'),
									translate('patrimony.rebalancingHelp')
								)}
							>
								{(data.wealthAdvices && data.wealthAdvices.length > 0) ||
								(data.rebalancingAdvices && data.rebalancingAdvices.length > 0) ? (
									<Space orientation="vertical" size="small" className="w-full">
										{(data.wealthAdvices ?? []).map((advice, idx) => {
											const tagColor =
												advice.tone === 'warning'
													? 'warning'
													: advice.tone === 'good'
														? 'success'
														: 'blue';
											const tagIcon =
												advice.tone === 'warning' ? (
													<WarningOutlined />
												) : (
													<SafetyCertificateOutlined />
												);
											const headline = (() => {
												switch (advice.kind) {
													case 'epargne_precaution':
														return translate('patrimony.advice.precaution', {
															months: (advice.emergencyMonths ?? 0).toFixed(1),
															target: advice.emergencyTargetMonths ?? 3,
														});
													case 'alerte_crowdlending':
														return translate('patrimony.advice.crowdlending', {
															share: percent(advice.share ?? 0, 1),
														});
													case 'risque_speculatif':
														return translate('patrimony.advice.speculativeRisk', {
															share: percent(advice.share ?? 0, 1),
															cap: percent(advice.capShare ?? 0, 0),
															profile: translate(`settings.riskTolerances.${advice.riskTolerance ?? 'equilibre'}`),
														});
													case 'rendement_sous_livret':
														return translate('patrimony.advice.belowSafeRate', {
															assetClass: translate(`assetClasses.${advice.assetClass ?? 'assurances_vie'}`),
															rate: percent(advice.observedRate ?? 0, 2),
															safe: percent(advice.referenceRate ?? 0, 2),
														});
													case 'diversification_coeur':
														return advice.horizonYears !== null && advice.horizonYears !== undefined
															? translate('patrimony.advice.diversificationHorizon', {
																	share: percent(advice.share ?? 0, 0),
																	target: percent(advice.targetShare ?? 0, 0),
																	profile: translate(`settings.riskTolerances.${advice.riskTolerance ?? 'equilibre'}`),
																	years: advice.horizonYears,
																})
															: translate('patrimony.advice.diversification', {
																	share: percent(advice.share ?? 0, 0),
																	target: percent(advice.targetShare ?? 0, 0),
																	profile: translate(`settings.riskTolerances.${advice.riskTolerance ?? 'equilibre'}`),
																});
													case 'anti_fomo':
														return translate('patrimony.advice.antiFomo');
													case 'pistes_diversification':
														return translate('patrimony.advice.diversificationLeads', {
															classes: (advice.candidateClasses ?? [])
																.map((code) => translate(`assetClasses.${code}`))
																.join(', '),
														});
												}
											})();
											return (
												<div
													key={`wealth-${advice.kind}-${advice.assetClass ?? idx}`}
													className="flex flex-wrap items-center gap-2 rounded border border-[var(--ant-color-border-secondary)] px-3 py-2"
												>
													<Tag color={tagColor} icon={tagIcon} className="!m-0">
														{translate(`patrimony.adviceTag.${advice.kind}`)}
													</Tag>
													<Typography.Text>{headline}</Typography.Text>
												</div>
											);
										})}
										{(data.rebalancingAdvices ?? []).map((advice) => {
											const fromLabel = translate(`assetClasses.${advice.fromClass}`);
											const toLabel = translate(`assetClasses.${advice.toClass}`);
											const headline = translate('patrimony.rebalancingTrimLabel', {
												amount: moneyShort(advice.amountCents),
												from: fromLabel,
												share: percent(advice.fromPlacementShare, 0),
												target: percent(advice.fromTargetShare, 0),
											});
											const destination = advice.toAccountName
												? translate('patrimony.rebalancingTargetWithAccount', {
														to: toLabel,
														account: advice.toAccountName,
														rate: percent(advice.toNetReturn, 2),
													})
												: translate('patrimony.rebalancingTarget', {
														to: toLabel,
														rate: percent(advice.toNetReturn, 2),
													});
											return (
												<div
													key={`${advice.kind}-${advice.fromClass}-${advice.toClass}`}
													className="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--ant-color-border-secondary)] px-3 py-2"
												>
													<Space wrap size={8}>
														<Tag
															color="warning"
															icon={<SwapOutlined />}
															className="!m-0"
														>
															{translate('patrimony.trim')}
														</Tag>
														<Typography.Text strong>{headline}</Typography.Text>
														<Typography.Text type="secondary">→</Typography.Text>
														<Typography.Text>{destination}</Typography.Text>
													</Space>
													{advice.estimatedAnnualGainCents !== null &&
														advice.estimatedAnnualGainCents > 0 && (
															<Tag color="success" className="!m-0">
																{translate('patrimony.rebalancingGain', {
																	gain: moneyShort(advice.estimatedAnnualGainCents),
																})}
															</Tag>
														)}
												</div>
											);
										})}
									</Space>
								) : (
									<Typography.Text type="secondary">
										{translate('patrimony.rebalancingEmpty')}
									</Typography.Text>
								)}
							</Card>
							<Card
								size="small"
								title={translate('patrimony.classes')}
								extra={
									emptyCount > 0 && (
										<Space size={8}>
											<Typography.Text type="secondary" className="text-xs">
												{translate('patrimony.showEmpty', {
													count: emptyCount,
												})}
											</Typography.Text>
											<Switch
												size="small"
												checked={showEmpty}
												onChange={setShowEmpty}
												aria-label={translate('patrimony.showEmpty', {
													count: emptyCount,
												})}
											/>
										</Space>
									)
								}
							>
								<Table<ClassPerformanceDto>
									size="small"
									rowKey="code"
									pagination={false}
									scroll={{x: 'max-content'}}
									dataSource={[...displayedClasses]}
									columns={[
										{
											title: translate('patrimony.class'),
											dataIndex: 'code',
											sorter: (a, b) =>
												compareText(
													translate(`assetClasses.${a.code}`),
													translate(`assetClasses.${b.code}`)
												),
											render: (code: string) => (
												<Link
													href={`/patrimony/${code}`}
													className="font-medium hover:underline"
												>
													{translate(`assetClasses.${code}`)}
												</Link>
											),
										},
										{
											title: cardTitle(
												translate('patrimony.valueAndAverage'),
												translate('patrimony.valueHelp')
											),
											dataIndex: 'valueCents',
											align: 'right',
											defaultSortOrder: 'descend',
											sorter: (a, b) => a.valueCents - b.valueCents,
											render: (cents: number, row) => (
												<ActualVsTarget
													actual={money(cents)}
													target={translate('patrimony.avgPrefix', {
														value: money(row.averageValueCents),
													})}
												/>
											),
										},
										{
											title: cardTitle(
												translate('patrimony.shareVsTarget'),
												translate('patrimony.targetExplain')
											),
											dataIndex: 'share',
											align: 'right',
											sorter: (a, b) => a.share - b.share,
											render: (share: number, row) => {
												if (row.risk === 0) {
													return (
														<Tooltip
															title={translate(
																'patrimony.cashExcludedHint'
															)}
														>
															<span>{percent(share)}</span>
														</Tooltip>
													);
												}
												const targetShare = row.allocation.targetShare;
												const gap = share - targetShare;
												const deltaTone =
													Math.abs(gap) <= 0.03
														? 'good'
														: gap < 0
															? 'warning'
															: 'neutral';
												return (
													<ActualVsTarget
														actual={percent(share)}
														target={translate(
															'patrimony.targetPrefix',
															{value: percent(targetShare)}
														)}
														delta={points(gap, 1)}
														deltaTone={deltaTone}
													/>
												);
											},
										},
										{
											title: cardTitle(
												translate('patrimony.monthlyGross'),
												translate('patrimony.monthlyGrossHelp')
											),
											dataIndex: 'averageMonthlyGrossGainCents',
											align: 'right',
											sorter: (a, b) =>
												a.averageMonthlyGrossGainCents -
												b.averageMonthlyGrossGainCents,
											render: (cents: number) => {
												const visual = signVisual(cents);
												return (
													<TrendValue
														value={money(cents)}
														tone={visual.tone}
														trend={visual.trend}
													/>
												);
											},
										},
										{
											title: cardTitle(
												translate('patrimony.returnVsExpected'),
												translate('patrimony.returnHelp')
											),
											dataIndex: 'grossAnnualReturn',
											align: 'right',
											sorter: (a, b) =>
												compareNullableNumber(
													a.grossAnnualReturn,
													b.grossAnnualReturn
												),
											render: (value: number | null, row) => {
												const visual = thresholdVisual(value, {
													goodMin: Math.max(0.03, row.expectedNetReturn),
													warningMin: 0,
												});
												const gap =
													value === null
														? null
														: value - row.expectedNetReturn;
												const gapTone =
													gap === null
														? 'neutral'
														: gap >= 0
															? 'good'
															: gap >= -0.02
																? 'warning'
																: 'critical';
												return (
													<ActualVsTarget
														actual={percent(value, 2)}
														target={translate(
															'patrimony.expectedPrefix',
															{value: percent(row.expectedNetReturn, 2)}
														)}
														delta={
															gap === null
																? undefined
																: points(gap, 2)
														}
														tone={visual.tone}
														trend={visual.trend}
														deltaTone={gapTone}
													/>
												);
											},
										},
										{
											title: cardTitle(
												translate('patrimony.risk'),
												translate('patrimony.riskHelp')
											),
											dataIndex: 'risk',
											sorter: (a, b) => a.risk - b.risk,
											render: (risk: number) => (
												<Tooltip
													title={translate('patrimony.riskLevel', {risk})}
												>
													<Tag color={riskTagColor(risk)}>
														{`${risk} / 5`}
													</Tag>
												</Tooltip>
											),
										},
										{
											title: cardTitle(
												translate('patrimony.priority'),
												translate('patrimony.priorityHelp')
											),
											key: 'score',
											align: 'right',
											sorter: (a, b) =>
												a.allocation.score - b.allocation.score,
											render: (_, row) => {
												if (row.enabled === false) {
													return (
														<Tooltip title={translate('patrimony.disabledClassHint')}>
															<Tag className="!m-0">{translate('patrimony.disabledClass')}</Tag>
														</Tooltip>
													);
												}
												if (row.risk === 0) {
													return (
														<Tooltip
															title={translate(
																'patrimony.cashExcludedHint'
															)}
														>
															<Typography.Text type="secondary">
																—
															</Typography.Text>
														</Tooltip>
													);
												}
												if (row.allocation.score > 0) {
													return (
														<Tooltip
															title={translate(
																'patrimony.reinforceHint',
																{
																	share: percent(row.share),
																	target: percent(
																		row.allocation.targetShare
																	),
																}
															)}
														>
															<Tag
																color="success"
																icon={<RiseOutlined />}
																className="!m-0"
															>
																{translate('patrimony.reinforce')}
															</Tag>
														</Tooltip>
													);
												}
												const advice = data.rebalancingAdvices?.find(
													(item) => item.fromClass === row.code
												);
												if (advice) {
													return (
														<Tooltip
															title={translate('patrimony.trimHint', {
																share: percent(advice.fromPlacementShare),
																target: percent(advice.fromTargetShare),
															})}
														>
															<Tag color="warning" icon={<SwapOutlined />} className="!m-0">
																{translate('patrimony.trim')}
															</Tag>
														</Tooltip>
													);
												}
												return (
													<Tooltip
														title={translate(
															row.allocation.targetShare > 0
																? 'patrimony.aboveTargetHint'
																: 'patrimony.noPositiveReturnHint'
														)}
													>
														<Typography.Text type="secondary">
															—
														</Typography.Text>
													</Tooltip>
												);
											},
										},
										{
											title: cardTitle(
												translate('patrimony.bestAccount'),
												translate('patrimony.bestAccountColumnHelp')
											),
											key: 'bestAccount',
											render: (_, row) =>
												row.bestAccount &&
												row.bestAccount.annualYield > 0 ? (
													<Tooltip
														title={translate(
															'patrimony.bestAccountHint',
															{
																net: percent(
																	row.bestAccount.netAnnualYield,
																	2
																),
															}
														)}
													>
														<span>
															<Link
																href={`/accounts/${row.bestAccount.accountId}`}
																className="hover:underline"
															>
																{row.bestAccount.name}
															</Link>{' '}
															<Typography.Text type="secondary">
																{percent(
																	row.bestAccount.annualYield,
																	2
																)}
															</Typography.Text>
														</span>
													</Tooltip>
												) : (
													<Typography.Text type="secondary">
														—
													</Typography.Text>
												),
										},
									]}
								/>
								<Typography.Text type="secondary" className="mt-2 block text-xs">
									{translate('patrimony.tableHint')}
								</Typography.Text>
							</Card>
						</Space>
					);
				})()}
		</PageState>
	);
};

export default PatrimonyPage;
