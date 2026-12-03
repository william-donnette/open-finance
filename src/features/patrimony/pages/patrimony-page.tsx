'use client';

import {useCurrency} from '@core/hooks/useCurrency';
import {useMetric} from '@core/hooks/useMetric';
import type {ClassPerformanceDto, PatrimonyDto} from '@core/interfaces/api';
import type {ForecastPoint} from '@core/metrics/forecast';
import {useTranslate} from '@refinedev/core';
import ActualVsTarget from '@ui/actual-vs-target';
import KpiCard from '@ui/kpi-card';
import {signVisual, thresholdVisual} from '@ui/metric-tone';
import PageState from '@ui/page-state';
import PieDistributionChart from '@ui/pie-distribution-chart';
import {compareNullableNumber, compareText} from '@ui/table-sorters';
import TimeSeriesChart from '@ui/time-series-chart';
import TrendValue from '@ui/trend-value';
import {Card, Col, Rate, Row, Segmented, Space, Table, Tooltip, Typography} from 'antd';
import {useState, type FunctionComponent} from 'react';

type ScoreVariant = 'spec' | 'excel';

/** Performance par classe d'actifs : réel face à l'espéré/cible, camembert, colonnes triables et projections. */
const PatrimonyPage: FunctionComponent = () => {
	const translate = useTranslate();
	const {money, moneyShort, moneyDelta, percent, points, month} = useCurrency();
	const [variant, setVariant] = useState<ScoreVariant>('spec');
	const {data, isLoading, isError} = useMetric<PatrimonyDto>('metrics/patrimony');

	return (
		<PageState isLoading={isLoading} isError={isError} errorTitle={translate('errors.loading')}>
			{data && (() => {
				const allocationOf = (row: ClassPerformanceDto) => (variant === 'spec' ? row.allocation : row.allocationExcel);
				const netVsExpectedGap =
					data.portfolio.netAnnualReturn !== null && data.portfolio.expectedNetReturn !== null
						? data.portfolio.netAnnualReturn - data.portfolio.expectedNetReturn
						: null;
				const netState = thresholdVisual(data.portfolio.netAnnualReturn, {
					goodMin: data.portfolio.expectedNetReturn ?? 0.03,
					warningMin: 0,
				});
				const grossState = thresholdVisual(data.portfolio.grossAnnualReturn, {goodMin: 0.03, warningMin: 0});
				const gainState = signVisual(data.portfolio.averageMonthlyNetGainCents, {zeroTone: 'warning'});
				const currentTotalCents = data.classes.reduce((sum, row) => sum + row.valueCents, 0);
				const forecastDeltaCents = data.nextMonthForecastCents !== null ? data.nextMonthForecastCents - currentTotalCents : null;
				const forecastState = signVisual(forecastDeltaCents ?? data.portfolio.averageMonthlyNetGainCents, {zeroTone: 'warning'});

				return (
					<Space orientation="vertical" size="middle" className="w-full">
						<Typography.Title level={3} className="!m-0">
							{translate('patrimony.title')}
						</Typography.Title>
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
									hint={translate('patrimony.totalGainsHint', {amount: moneyShort(data.portfolio.totalGainsCents)})}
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
							<Col xs={24} xl={10}>
								<Card size="small" title={translate('patrimony.currentAllocationPie')} className="h-full">
									<PieDistributionChart
										items={data.classes.map((row) => ({
											key: row.code,
											label: translate(`assetClasses.${row.code}`),
											value: row.valueCents / 100,
										}))}
										formatValue={(euros) => moneyShort(euros * 100)}
										formatShare={(share) => percent(share, 0)}
									/>
								</Card>
							</Col>
							<Col xs={24} xl={14}>
								<Card size="small" title={translate('patrimony.actualVsTargetChart')} className="h-full">
									<TimeSeriesChart
										kind="column"
										height={260}
										data={data.classes
											.filter((row) => row.share > 0 || allocationOf(row).targetShare > 0)
											.flatMap((row) => [
												{period: translate(`assetClasses.${row.code}`), value: row.share, series: translate('patrimony.actual')},
												{period: translate(`assetClasses.${row.code}`), value: allocationOf(row).targetShare, series: translate('patrimony.targetSeries')},
											])}
										format={(value) => percent(value, 0)}
									/>
								</Card>
							</Col>
						</Row>
						<Card
							size="small"
							title={translate('patrimony.classes')}
							extra={
								<Segmented<ScoreVariant>
									size="small"
									value={variant}
									onChange={setVariant}
									options={[
										{value: 'spec', label: translate('patrimony.scoreSpec')},
										{value: 'excel', label: translate('patrimony.scoreExcel')},
									]}
								/>
							}
						>
							<Table<ClassPerformanceDto>
								size="small"
								rowKey="code"
								pagination={false}
								scroll={{x: 'max-content'}}
								dataSource={[...data.classes]}
								columns={[
									{
										title: translate('patrimony.class'),
										dataIndex: 'code',
										sorter: (a, b) => compareText(translate(`assetClasses.${a.code}`), translate(`assetClasses.${b.code}`)),
										render: (code: string) => translate(`assetClasses.${code}`),
									},
									{
										title: translate('patrimony.valueAndAverage'),
										dataIndex: 'valueCents',
										align: 'right',
										defaultSortOrder: 'descend',
										sorter: (a, b) => a.valueCents - b.valueCents,
										render: (cents: number, row) => (
											<ActualVsTarget
												actual={money(cents)}
												target={translate('patrimony.avgPrefix', {value: money(row.averageValueCents)})}
											/>
										),
									},
									{
										title: translate('patrimony.shareVsTarget'),
										dataIndex: 'share',
										align: 'right',
										sorter: (a, b) => a.share - b.share,
										render: (share: number, row) => {
											const targetShare = allocationOf(row).targetShare;
											const gap = share - targetShare;
											const deltaTone = Math.abs(gap) <= 0.03 ? 'good' : gap < 0 ? 'warning' : 'neutral';
											return (
												<ActualVsTarget
													actual={percent(share)}
													target={translate('patrimony.targetPrefix', {value: percent(targetShare)})}
													delta={points(gap, 1)}
													deltaTone={deltaTone}
												/>
											);
										},
									},
									{
										title: translate('patrimony.monthlyGross'),
										dataIndex: 'averageMonthlyGrossGainCents',
										align: 'right',
										sorter: (a, b) => a.averageMonthlyGrossGainCents - b.averageMonthlyGrossGainCents,
										render: (cents: number) => {
											const visual = signVisual(cents);
											return <TrendValue value={money(cents)} tone={visual.tone} trend={visual.trend} />;
										},
									},
									{
										title: translate('patrimony.returnVsExpected'),
										dataIndex: 'grossAnnualReturn',
										align: 'right',
										sorter: (a, b) => compareNullableNumber(a.grossAnnualReturn, b.grossAnnualReturn),
										render: (value: number | null, row) => {
											const visual = thresholdVisual(value, {goodMin: Math.max(0.03, row.expectedNetReturn), warningMin: 0});
											const gap = value === null ? null : value - row.expectedNetReturn;
											const gapTone = gap === null ? 'neutral' : gap >= 0 ? 'good' : gap >= -0.02 ? 'warning' : 'critical';
											return (
												<ActualVsTarget
													actual={percent(value, 2)}
													target={translate('patrimony.expectedPrefix', {value: percent(row.expectedNetReturn, 2)})}
													delta={gap === null ? undefined : points(gap, 2)}
													tone={visual.tone}
													trend={visual.trend}
													deltaTone={gapTone}
												/>
											);
										},
									},
									{
										title: translate('patrimony.risk'),
										dataIndex: 'risk',
										sorter: (a, b) => a.risk - b.risk,
										// Convention d'affichage : 5 étoiles grises pour un risque de 5, 0 étoile grise (5 dorées) pour un risque de 0
										render: (risk: number) => (
											<Tooltip title={`${risk} / 5`}>
												<Rate disabled count={5} value={Math.max(0, Math.min(5, 5 - risk))} className="text-xs" />
											</Tooltip>
										),
									},
									{
										title: translate('patrimony.score'),
										key: 'score',
										align: 'right',
										sorter: (a, b) => allocationOf(a).score - allocationOf(b).score,
										render: (_, row) => {
											const score = allocationOf(row).score;
											const tone = score >= 0.25 ? 'good' : score > 0 ? 'warning' : 'neutral';
											return <TrendValue value={percent(score, 0)} tone={tone} trend={score >= 0.25 ? 'up' : 'none'} strong={score > 0} />;
										},
									},
								]}
							/>
							<Typography.Text type="secondary" className="text-xs">
								{translate(variant === 'spec' ? 'patrimony.scoreSpecHint' : 'patrimony.scoreExcelHint')}
							</Typography.Text>
						</Card>
						<Row gutter={[16, 16]}>
							<Col xs={24} xl={12}>
								<Card size="small" title={translate('patrimony.forecastTitle')}>
									<TimeSeriesChart
										data={data.forecastHistory.flatMap((point: ForecastPoint) => [
											{period: month(point.month), value: point.actualCents / 100, series: translate('patrimony.actual')},
											...(point.forecastCents === null ? [] : [{period: month(point.month), value: point.forecastCents / 100, series: translate('patrimony.forecast')}]),
										])}
										format={(value) => moneyShort(value * 100)}
									/>
								</Card>
							</Col>
							<Col xs={24} xl={12}>
								<Card size="small" title={translate('patrimony.projectionTitle', {amount: moneyShort(data.projection.monthlySavingCents)})}>
									<TimeSeriesChart
										data={data.projection.observed.flatMap((point, index) => [
											{period: String(point.year), value: point.savingsOnlyCents / 100, series: translate('patrimony.savingsOnly')},
											{
												period: String(point.year),
												value: point.compoundedCents / 100,
												series: translate('patrimony.atObserved', {rate: percent(data.projection.observedReturn)}),
											},
											...(data.projection.expected[index]
												? [
														{
															period: String(point.year),
															value: data.projection.expected[index].compoundedCents / 100,
															series: translate('patrimony.atExpected', {rate: percent(data.projection.expectedReturn)}),
														},
													]
												: []),
										])}
										format={(value) => moneyShort(value * 100)}
									/>
								</Card>
							</Col>
						</Row>
					</Space>
				);
			})()}
		</PageState>
	);
};

export default PatrimonyPage;
