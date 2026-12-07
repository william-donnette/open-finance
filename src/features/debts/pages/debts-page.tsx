'use client';

import {
	CheckCircleOutlined,
	EditOutlined,
	ExclamationCircleOutlined,
	QuestionCircleOutlined,
	SafetyOutlined,
} from '@ant-design/icons';
import {useCurrency} from '@core/hooks/useCurrency';
import {useMetric} from '@core/hooks/useMetric';
import type {DebtsDto, LoanDto} from '@core/interfaces/api';
import type {PrepaymentVerdict} from '@core/metrics/debts';
import LoanModal from '@features/debts/components/loan-modal';
import DocumentSourceTag from '@features/documents/components/document-source-tag';
import {useTranslate} from '@refinedev/core';
import {STATUS_COLORS} from '@theme';
import KpiCard from '@ui/kpi-card';
import PageState from '@ui/page-state';
import TimeSeriesChart from '@ui/time-series-chart';
import {Alert, Button, Card, Col, Row, Space, Table, Tag, Tooltip, Typography} from 'antd';
import Link from 'next/link';
import {useState, type FunctionComponent, type ReactNode} from 'react';

const VERDICT_VISUALS: Record<PrepaymentVerdict, {color: string | undefined; icon: ReactNode}> = {
	rembourser: {color: STATUS_COLORS.warning, icon: <ExclamationCircleOutlined />},
	conserver: {color: STATUS_COLORS.good, icon: <CheckCircleOutlined />},
	precaution_dabord: {color: STATUS_COLORS.warning, icon: <SafetyOutlined />},
	taux_inconnu: {color: undefined, icon: <QuestionCircleOutlined />},
	solde: {color: STATUS_COLORS.good, icon: <CheckCircleOutlined />},
};

/** Crédits en cours : encours, taux, fin prévue, intérêts restants, conseil de remboursement anticipé et dette prévisionnelle. */
const DebtsPage: FunctionComponent = () => {
	const translate = useTranslate();
	const {money, moneyShort, percent, month, date} = useCurrency();
	const {data, isLoading, isError, refetch} = useMetric<DebtsDto>('metrics/debts');
	const [editing, setEditing] = useState<LoanDto | null>(null);

	const adviceText = (loan: LoanDto): string =>
		translate(`debts.advice.${loan.advice.verdict}`, {
			rate: percent(loan.annualRate, 2),
			safeRate: percent(data?.safeRate ?? null, 2),
			saved: money(loan.advice.interestSavedCents),
			placement: money(loan.advice.placementGainCents),
			months: (data?.emergencyMonths ?? 0).toFixed(1),
			target: data?.emergencyTargetMonths ?? 0,
		});

	return (
		<PageState isLoading={isLoading} isError={isError} errorTitle={translate('errors.loading')}>
			{data && (
				<Space orientation="vertical" size="middle" className="w-full">
					<div>
						<Typography.Title level={3} className="!m-0">
							{translate('debts.title')}
						</Typography.Title>
						<Typography.Text type="secondary">
							{translate('debts.subtitle')}
						</Typography.Text>
					</div>
					<Row gutter={[16, 16]}>
						<Col xs={24} sm={12} xl={6}>
							<KpiCard
								title={translate('debts.total')}
								value={money(data.totalCents)}
								tone={data.totalCents > 0 ? 'warning' : 'good'}
							/>
						</Col>
						<Col xs={24} sm={12} xl={6}>
							<KpiCard
								title={translate('debts.monthlyPayments')}
								value={money(data.monthlyPaymentsCents)}
							/>
						</Col>
						<Col xs={24} sm={12} xl={6}>
							<KpiCard
								title={translate('debts.debtFree')}
								value={
									data.totalCents <= 0
										? translate('debts.none')
										: data.debtFreeMonth
											? month(data.debtFreeMonth)
											: '—'
								}
								tone={
									data.debtFreeMonth || data.totalCents <= 0 ? 'good' : 'neutral'
								}
							/>
						</Col>
						<Col xs={24} sm={12} xl={6}>
							<KpiCard
								title={translate('debts.safeRate')}
								value={percent(data.safeRate, 2)}
								hint={translate('debts.safeRateHint')}
							/>
						</Col>
					</Row>
					{data.loans.some((loan) => loan.rateSource === 'estime') && (
						<Alert type="info" showIcon title={translate('debts.estimatedInfo')} />
					)}
					<Card size="small" title={translate('debts.loans')}>
						<Table<LoanDto>
							rowKey="id"
							size="small"
							pagination={false}
							scroll={{x: true}}
							dataSource={data.loans}
							locale={{emptyText: translate('debts.empty')}}
							columns={[
								{
									title: translate('debts.name'),
									dataIndex: 'name',
									render: (name: string, loan) => (
										<Link
											href={`/debts/${loan.id}`}
											className="font-medium hover:underline"
										>
											{name}
										</Link>
									),
								},
								{
									title: translate('debts.outstanding'),
									align: 'right',
									render: (_, loan) => (
										<Space size={4}>
											{loan.asOfDocument && (
												<DocumentSourceTag document={loan.asOfDocument} />
											)}
											<Tooltip
												title={
													loan.asOf
														? translate(
																loan.scheduled
																	? 'debts.asOfScheduled'
																	: 'debts.asOf',
																{date: date(loan.asOf)}
															)
														: undefined
												}
											>
												{money(loan.outstandingCents)}
											</Tooltip>
										</Space>
									),
								},
								{
									title: translate('debts.monthlyPayment'),
									align: 'right',
									render: (_, loan) => money(loan.monthlyPaymentCents),
								},
								{
									title: translate('debts.rate'),
									align: 'right',
									render: (_, loan) => (
										<Space size={4}>
											{percent(loan.annualRate, 2)}
											{loan.rateSource === 'estime' && (
												<Tag>{translate('debts.estimated')}</Tag>
											)}
										</Space>
									),
								},
								{
									title: translate('debts.end'),
									render: (_, loan) => month(loan.endMonth),
								},
								{
									title: translate('debts.remainingInterest'),
									align: 'right',
									render: (_, loan) => money(loan.remainingInterestCents),
								},
								{
									title: translate('debts.adviceTitle'),
									render: (_, loan) => {
										const visual = VERDICT_VISUALS[loan.advice.verdict];
										return (
											<Tooltip title={adviceText(loan)}>
												<Tag color={visual.color} icon={visual.icon}>
													{translate(
														`debts.verdict.${loan.advice.verdict}`
													)}
												</Tag>
											</Tooltip>
										);
									},
								},
								{
									key: 'edit',
									render: (_, loan) => (
										<Button
											size="small"
											icon={<EditOutlined />}
											onClick={() => setEditing(loan)}
											aria-label={translate('debts.edit')}
										/>
									),
								},
							]}
							expandable={{
								expandedRowRender: (loan) => (
									<Typography.Text>{adviceText(loan)}</Typography.Text>
								),
								rowExpandable: (loan) => loan.outstandingCents > 0,
							}}
						/>
					</Card>
					<Card size="small" title={translate('debts.timeline')}>
						<TimeSeriesChart
							kind="column"
							data={data.timeline.map((point) => ({
								period: month(point.month),
								value: point.outstandingCents / 100,
							}))}
							format={(value) => moneyShort(value * 100)}
							emptyText={translate('debts.empty')}
						/>
					</Card>
				</Space>
			)}
			<LoanModal loan={editing} onClose={() => setEditing(null)} onSaved={refetch} />
		</PageState>
	);
};

export default DebtsPage;
