'use client';

import {
	ArrowLeftOutlined,
	CheckCircleOutlined,
	ClockCircleOutlined,
	EditOutlined,
	ExclamationCircleOutlined,
	QuestionCircleOutlined,
	SafetyOutlined,
} from '@ant-design/icons';
import {useCurrency} from '@core/hooks/useCurrency';
import {useMetric} from '@core/hooks/useMetric';
import type {LinkedDocumentDto, LoanDetailDto, LoanScheduleRowDto} from '@core/interfaces/api';
import type {LoanScheduleSource, LoanScheduleStatus, PrepaymentVerdict} from '@core/metrics/debts';
import LoanModal from '@features/debts/components/loan-modal';
import DocumentSourceTag from '@features/documents/components/document-source-tag';
import {DocumentStatusTag} from '@features/documents/components/document-status-tag';
import {useTranslate} from '@refinedev/core';
import {STATUS_COLORS} from '@theme';
import KpiCard from '@ui/kpi-card';
import PageState from '@ui/page-state';
import TimeSeriesChart from '@ui/time-series-chart';
import {Alert, Button, Card, Col, Row, Space, Table, Tag, Typography} from 'antd';
import Link from 'next/link';
import {useParams} from 'next/navigation';
import {useState, type FunctionComponent, type ReactNode} from 'react';

const VERDICT_VISUALS: Record<PrepaymentVerdict, {color: string | undefined; icon: ReactNode}> = {
	rembourser: {color: STATUS_COLORS.warning, icon: <ExclamationCircleOutlined />},
	conserver: {color: STATUS_COLORS.good, icon: <CheckCircleOutlined />},
	precaution_dabord: {color: STATUS_COLORS.warning, icon: <SafetyOutlined />},
	taux_inconnu: {color: undefined, icon: <QuestionCircleOutlined />},
	solde: {color: STATUS_COLORS.good, icon: <CheckCircleOutlined />},
};

const STATUS_VISUALS: Record<LoanScheduleStatus, {color: string | undefined; icon: ReactNode}> = {
	payee: {color: STATUS_COLORS.good, icon: <CheckCircleOutlined />},
	a_venir: {color: undefined, icon: <ClockCircleOutlined />},
};

/** Page de détail d'un prêt : synthèse, conseil, courbe d'amortissement, échéancier complet et documents. */
const LoanShowPage: FunctionComponent = () => {
	const translate = useTranslate();
	const {money, moneyShort, percent, month, date} = useCurrency();
	const id = String(useParams<{id: string}>().id ?? '');
	const [editing, setEditing] = useState(false);
	const {data, isLoading, isError, refetch} = useMetric<LoanDetailDto>('metrics/loan-detail', {
		id,
	});

	const loan = data?.loan;
	const verdictVisual = loan ? VERDICT_VISUALS[loan.advice.verdict] : null;
	const adviceText =
		data && loan
			? translate(`debts.advice.${loan.advice.verdict}`, {
					rate: percent(loan.annualRate, 2),
					safeRate: percent(data.safeRate, 2),
					saved: money(loan.advice.interestSavedCents),
					placement: money(loan.advice.placementGainCents),
					months: (data.emergencyMonths ?? 0).toFixed(1),
					target: data.emergencyTargetMonths,
				})
			: '';

	return (
		<Space orientation="vertical" size="middle" className="w-full">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<Space wrap>
					<Link href="/debts">
						<Button icon={<ArrowLeftOutlined />}>
							{translate('debts.detail.back')}
						</Button>
					</Link>
					{loan && verdictVisual && (
						<Space size={8} wrap>
							<Typography.Title level={3} className="!m-0">
								{loan.name}
							</Typography.Title>
							<Tag color={verdictVisual.color} icon={verdictVisual.icon}>
								{translate(`debts.verdict.${loan.advice.verdict}`)}
							</Tag>
						</Space>
					)}
				</Space>
				{loan && (
					<Button icon={<EditOutlined />} onClick={() => setEditing(true)}>
						{translate('debts.edit')}
					</Button>
				)}
			</div>

			<PageState
				isLoading={isLoading}
				isError={isError}
				errorTitle={translate('errors.loading')}
			>
				{data && loan && (
					<Space orientation="vertical" size="middle" className="w-full">
						<Row gutter={[16, 16]}>
							<Col xs={24} sm={12} xl={6}>
								<KpiCard
									title={translate('debts.outstanding')}
									value={money(loan.outstandingCents)}
									tone={loan.outstandingCents > 0 ? 'warning' : 'good'}
									hint={
										loan.asOf
											? translate(
													loan.scheduled
														? 'debts.asOfScheduled'
														: 'debts.asOf',
													{date: date(loan.asOf)}
												)
											: undefined
									}
								/>
							</Col>
							<Col xs={24} sm={12} xl={6}>
								<KpiCard
									title={translate('debts.monthlyPayment')}
									value={money(loan.monthlyPaymentCents)}
									hint={translate('debts.detail.rateSummary', {
										rate: percent(loan.annualRate, 2),
									})}
								/>
							</Col>
							<Col xs={24} sm={12} xl={6}>
								<KpiCard
									title={translate('debts.detail.installments')}
									value={translate('debts.detail.paidOfTotal', {
										paid: data.paidCount,
										total: data.paidCount + data.remainingCount,
									})}
									hint={
										loan.endMonth
											? translate('debts.detail.endHint', {
													month: month(loan.endMonth),
												})
											: translate('debts.verdict.solde')
									}
								/>
							</Col>
							<Col xs={24} sm={12} xl={6}>
								<KpiCard
									title={translate('debts.detail.repaid')}
									value={money(data.repaidCents)}
									tone={data.repaidCents > 0 ? 'good' : 'neutral'}
									hint={translate('debts.detail.remainingInterestHint', {
										amount: money(loan.remainingInterestCents),
									})}
								/>
							</Col>
						</Row>

						<Alert
							type={
								loan.advice.verdict === 'conserver' ||
								loan.advice.verdict === 'solde'
									? 'success'
									: 'info'
							}
							showIcon
							title={translate('debts.adviceTitle')}
							description={adviceText}
						/>

						<Card size="small" title={translate('debts.detail.chartTitle')}>
							<TimeSeriesChart
								data={data.schedule.map((row) => ({
									period: date(row.date),
									value: row.outstandingCents / 100,
								}))}
								format={(value) => moneyShort(value * 100)}
								height={240}
								emptyText={translate('debts.detail.emptySchedule')}
							/>
						</Card>

						<Card size="small" title={translate('debts.detail.scheduleTitle')}>
							<Table<LoanScheduleRowDto>
								size="small"
								rowKey="date"
								scroll={{x: 'max-content'}}
								pagination={{pageSize: 24, hideOnSinglePage: true}}
								dataSource={[...data.schedule]}
								locale={{emptyText: translate('debts.detail.emptySchedule')}}
								columns={[
									{
										title: translate('accounts.valuationDate'),
										dataIndex: 'date',
										render: (value: string) => date(value),
									},
									{
										title: translate('debts.detail.status'),
										dataIndex: 'status',
										render: (status: LoanScheduleStatus) => {
											const visual = STATUS_VISUALS[status];
											return (
												<Tag color={visual.color} icon={visual.icon}>
													{translate(`debts.detail.statuses.${status}`)}
												</Tag>
											);
										},
									},
									{
										title: translate('debts.detail.source'),
										dataIndex: 'source',
										render: (source: LoanScheduleSource, row) => (
											<Space size={4}>
												<Tag>
													{translate(`debts.detail.sources.${source}`)}
												</Tag>
												{row.document && (
													<DocumentSourceTag document={row.document} />
												)}
											</Space>
										),
									},
									{
										title: translate('debts.monthlyPayment'),
										dataIndex: 'paymentCents',
										align: 'right',
										render: (cents: number | null) =>
											cents === null ? '—' : money(cents),
									},
									{
										title: translate('debts.detail.principal'),
										dataIndex: 'principalCents',
										align: 'right',
										render: (cents: number | null) =>
											cents === null ? '—' : money(cents),
									},
									{
										title: translate('debts.detail.interest'),
										dataIndex: 'interestCents',
										align: 'right',
										render: (cents: number | null) =>
											cents === null ? '—' : money(cents),
									},
									{
										title: translate('debts.outstanding'),
										dataIndex: 'outstandingCents',
										align: 'right',
										render: (cents: number) => (
											<Typography.Text strong>{money(cents)}</Typography.Text>
										),
									},
								]}
							/>
						</Card>

						{data.documents.length > 0 && (
							<Card size="small" title={translate('debts.detail.documentsTitle')}>
								<Table<LinkedDocumentDto>
									size="small"
									rowKey="id"
									pagination={false}
									scroll={{x: 'max-content'}}
									dataSource={[...data.documents]}
									columns={[
										{
											title: translate('documents.file'),
											dataIndex: 'fileName',
											render: (_, row) => (
												<DocumentSourceTag document={row} />
											),
										},
										{
											title: translate('documents.type'),
											dataIndex: 'type',
											render: (type: string) => (
												<Tag>{translate(`documents.types.${type}`)}</Tag>
											),
										},
										{
											title: translate('documents.status'),
											dataIndex: 'status',
											render: (status: LinkedDocumentDto['status']) => (
												<DocumentStatusTag status={status} />
											),
										},
									]}
								/>
							</Card>
						)}
					</Space>
				)}
			</PageState>

			<LoanModal
				loan={editing ? (loan ?? null) : null}
				onClose={() => setEditing(false)}
				onSaved={refetch}
			/>
		</Space>
	);
};

export default LoanShowPage;
