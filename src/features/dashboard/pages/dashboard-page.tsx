'use client';

import {InfoCircleOutlined} from '@ant-design/icons';
import {useCurrency} from '@core/hooks/useCurrency';
import {useMetric} from '@core/hooks/useMetric';
import type {OverviewDto} from '@core/interfaces/api';
import {normalizeZero} from '@core/metrics/money';
import RecommendationList from '@features/dashboard/components/recommendation-list';
import {useTranslate} from '@refinedev/core';
import {STATUS_COLORS} from '@theme';
import HealthBadge from '@ui/health-badge';
import KpiCard from '@ui/kpi-card';
import {signVisual, thresholdVisual, toneColor, type VisualMetricState} from '@ui/metric-tone';
import PageState from '@ui/page-state';
import PieDistributionChart from '@ui/pie-distribution-chart';
import TimeSeriesChart from '@ui/time-series-chart';
import {Alert, Card, Col, Progress, Row, Space, Tooltip, Typography} from 'antd';
import Link from 'next/link';
import type {FunctionComponent} from 'react';

/** Vue d'ensemble : patrimoine, épargne, précaution, indépendance financière, répartitions en camembert et actions conseillées. */
const DashboardPage: FunctionComponent = () => {
	const translate = useTranslate();
	const {money, moneyShort, percent, date} = useCurrency();
	const {data, isLoading, isError} = useMetric<OverviewDto>('metrics/overview');

	const netWorthVisual = (overview: OverviewDto): VisualMetricState => {
		const last = overview.evolution.at(-1);
		const prev = overview.evolution.length >= 2 ? overview.evolution.at(-2) : undefined;
		const delta = last && prev ? last.netCents - prev.netCents : overview.netWorth.netCents;
		const trend = delta > 0 ? 'up' : delta < 0 ? 'down' : 'none';
		const tone =
			overview.netWorth.netCents > 0
				? 'good'
				: overview.netWorth.netCents < 0
					? 'critical'
					: 'warning';
		return {tone, trend};
	};

	const emergencyVisual = (overview: OverviewDto): VisualMetricState => {
		switch (overview.emergency.level) {
			case 'confortable':
				return {tone: 'good', trend: 'up'};
			case 'correcte':
				return {tone: 'warning', trend: 'none'};
			case 'insuffisante':
				return {tone: 'critical', trend: 'down'};
			default:
				return {tone: 'neutral', trend: 'none'};
		}
	};

	return (
		<PageState isLoading={isLoading} isError={isError} errorTitle={translate('errors.loading')}>
			{data &&
				(() => {
					const worthState = netWorthVisual(data);
					const savingsState = thresholdVisual(data.savingsRate12m, {
						goodMin: 0.15,
						warningMin: 0,
					});
					const emergencyState = emergencyVisual(data);
					const fiState = thresholdVisual(data.fi.progress, {
						goodMin: 0.5,
						warningMin: 0.01,
					});
					const emergencyMonths =
						data.emergency.months === null
							? null
							: normalizeZero(Math.round(data.emergency.months * 10) / 10, 1);

					const hasProjectSaving =
						data.averageMonthlySavingWithoutGoalsCents !== null &&
						data.averageMonthlySavingCents !== null &&
						Math.round(data.averageMonthlySavingWithoutGoalsCents) !==
							Math.round(data.averageMonthlySavingCents);

					return (
						<Space orientation="vertical" size="middle" className="w-full">
							<div className="flex flex-wrap items-center justify-between gap-2">
								<Typography.Title level={3} className="!m-0">
									{translate('dashboard.title')}
								</Typography.Title>
								<Typography.Text type="secondary">
									{translate('dashboard.lastData', {
										date: date(data.lastDataDate),
									})}
								</Typography.Text>
							</div>
							{data.netWorth.grossCents === 0 && (
								<Alert
									type="info"
									showIcon
									title={translate('dashboard.empty')}
									action={
										<Link href="/documents">{translate('menu.documents')}</Link>
									}
								/>
							)}
							<Row gutter={[16, 16]}>
								<Col xs={24} sm={12} xl={6}>
									<KpiCard
										title={translate('dashboard.netWorth')}
										value={moneyShort(data.netWorth.netCents)}
										tone={worthState.tone}
										trend={worthState.trend}
										hint={
											data.netWorth.estimatedCents > 0
												? translate('dashboard.grossAndDebtsEstimated', {
														gross: moneyShort(data.netWorth.grossCents),
														debts: moneyShort(data.netWorth.debtsCents),
														estimated: moneyShort(
															data.netWorth.estimatedCents
														),
													})
												: translate('dashboard.grossAndDebts', {
														gross: moneyShort(data.netWorth.grossCents),
														debts: moneyShort(data.netWorth.debtsCents),
													})
										}
									/>
								</Col>
								<Col xs={24} sm={12} xl={6}>
									<KpiCard
										title={translate('dashboard.savingsRate')}
										value={percent(data.savingsRate12m)}
										tone={savingsState.tone}
										trend={savingsState.trend}
										hint={
											hasProjectSaving ? (
												<Tooltip
													title={translate(
														'dashboard.averageSavingTooltip'
													)}
												>
													<span className="inline-flex flex-col leading-snug">
														<span className="inline-flex items-center gap-1">
															<span>
																{translate(
																	'dashboard.averageSavingWealth',
																	{
																		amount: moneyShort(
																			data.averageMonthlySavingCents
																		),
																	}
																)}
															</span>
															<InfoCircleOutlined className="opacity-70" />
														</span>
														<span>
															{translate(
																'dashboard.averageSavingProjects',
																{
																	projects: moneyShort(
																		data.averageMonthlySavingWithoutGoalsCents
																	),
																}
															)}
														</span>
													</span>
												</Tooltip>
											) : (
												translate('dashboard.averageSaving', {
													amount: moneyShort(
														data.averageMonthlySavingCents
													),
												})
											)
										}
									/>
								</Col>
								<Col xs={24} sm={12} xl={6}>
									<KpiCard
										title={translate('dashboard.emergency')}
										value={
											emergencyMonths === null
												? '—'
												: translate('common.months', {
														count: emergencyMonths,
													})
										}
										tone={emergencyState.tone}
										trend={emergencyState.trend}
										hint={
											data.emergency.level
												? translate(
														`dashboard.emergencyLevels.${data.emergency.level}`,
														{target: data.emergency.targetMonths}
													)
												: undefined
										}
									/>
								</Col>
								<Col xs={24} sm={12} xl={6}>
									<KpiCard
										title={translate('dashboard.fi')}
										value={percent(data.fi.progress)}
										tone={fiState.tone}
										trend={fiState.trend}
										hint={
											data.fi.yearsToFi === null
												? translate('dashboard.fiTarget', {
														amount: moneyShort(data.fi.fiNumberCents),
													})
												: translate('dashboard.fiYears', {
														years: Math.ceil(data.fi.yearsToFi),
														amount: moneyShort(data.fi.fiNumberCents),
													})
										}
										extra={
											<Progress
												percent={Math.min(
													100,
													Math.round((data.fi.progress ?? 0) * 100)
												)}
												showInfo={false}
												size="small"
												strokeColor={toneColor(fiState.tone)}
											/>
										}
									/>
								</Col>
							</Row>
							<Row gutter={[16, 16]}>
								<Col xs={24} xl={14}>
									<Card
										size="small"
										title={translate('dashboard.netWorthEvolution')}
										className="h-full"
									>
										<TimeSeriesChart
											kind="area"
											data={data.dailyEvolution.map((point) => ({
												period: date(point.date),
												value: point.netCents / 100,
											}))}
											format={(value) => moneyShort(value * 100)}
										/>
									</Card>
								</Col>
								<Col xs={24} xl={10}>
									<Card
										size="small"
										title={translate('dashboard.allocation')}
										className="h-full"
									>
										<PieDistributionChart
											items={data.byAssetClass.map((item) => ({
												key: item.code,
												label: translate(`assetClasses.${item.code}`),
												value: item.valueCents / 100,
											}))}
											formatValue={(euros) => moneyShort(euros * 100)}
											formatShare={(share) => percent(share, 0)}
											height={280}
										/>
									</Card>
								</Col>
							</Row>
							<Row gutter={[16, 16]}>
								<Col xs={24} xl={14}>
									<Card
										size="small"
										title={translate('dashboard.recommendations')}
										className="h-full"
									>
										<RecommendationList
											recommendations={data.recommendations}
										/>
									</Card>
								</Col>
								<Col xs={24} xl={10}>
									<Space orientation="vertical" size="middle" className="w-full">
										<Card
											size="small"
											title={translate('dashboard.byInstitution')}
										>
											<PieDistributionChart
												items={data.byInstitution.map((item) => ({
													key: item.name,
													label: item.name,
													value: item.valueCents / 100,
												}))}
												formatValue={(euros) => moneyShort(euros * 100)}
												formatShare={(share) => percent(share, 0)}
												height={240}
											/>
										</Card>
										<Row gutter={[16, 16]}>
											<Col xs={24} sm={12}>
												<Card
													size="small"
													title={translate('dashboard.health')}
													extra={
														<Link href="/data-health">
															{translate('common.details')}
														</Link>
													}
													className="h-full"
												>
													<Space orientation="vertical">
														<HealthBadge
															level={data.health.level}
															label={translate(
																`health.levels.${data.health.level}`
															)}
														/>
														<Typography.Text type="secondary">
															{translate('dashboard.openAlerts', {
																count: data.health.openAlerts,
															})}
														</Typography.Text>
														{data.health.documentsInError > 0 && (
															<Typography.Text type="danger">
																{translate('dashboard.documentsInError', {
																	count: data.health.documentsInError,
																})}
															</Typography.Text>
														)}
														{data.health.documentsToReview > 0 && (
															<Typography.Text type="warning">
																{translate('dashboard.documentsToReview', {
																	count: data.health.documentsToReview,
																})}
															</Typography.Text>
														)}
														{data.health.missingPeriods > 0 && (
															<Typography.Text type="secondary">
																{translate('dashboard.missingPeriods', {
																	count: data.health.missingPeriods,
																})}
															</Typography.Text>
														)}
													</Space>
												</Card>
											</Col>
											<Col xs={24} sm={12}>
												<Card
													size="small"
													title={translate('dashboard.idleCash')}
													className="h-full"
												>
													<Typography.Text
														style={{
															color:
																signVisual(
																	data.idleCash.excessCents,
																	{invert: true}
																).tone === 'critical'
																	? STATUS_COLORS.warning
																	: STATUS_COLORS.good,
														}}
													>
														{data.idleCash.excessCents > 0
															? translate('dashboard.idleCashText', {
																	amount: money(
																		data.idleCash.excessCents
																	),
																	gain: money(
																		data.idleCash
																			.annualGainCents
																	),
																})
															: translate('dashboard.noIdleCash')}
													</Typography.Text>
												</Card>
											</Col>
										</Row>
									</Space>
								</Col>
							</Row>
						</Space>
					);
				})()}
		</PageState>
	);
};

export default DashboardPage;
