'use client';

import {
	CheckCircleOutlined,
	FolderOpenOutlined,
	ReloadOutlined,
	SafetyCertificateOutlined,
} from '@ant-design/icons';
import {useAction} from '@core/hooks/useAction';
import {useCurrency} from '@core/hooks/useCurrency';
import {useMetric} from '@core/hooks/useMetric';
import type {AlertDto, CoverageRowDto, DataHealthDto, DocumentIssueDto} from '@core/interfaces/api';
import type {AlertSeverity, AlertStatus, DocumentType} from '@core/interfaces/finance';
import DocumentAdviceList from '@features/data-health/components/document-advice-list';
import {
	DocumentControlTag,
	DocumentStatusTag,
} from '@features/documents/components/document-status-tag';
import {useTranslate, useUpdate} from '@refinedev/core';
import {STATUS_COLORS} from '@theme';
import HealthBadge from '@ui/health-badge';
import PageState from '@ui/page-state';
import {compareText} from '@ui/table-sorters';
import {
	Alert,
	Button,
	Card,
	Col,
	Empty,
	Row,
	Segmented,
	Space,
	Statistic,
	Table,
	Tag,
	Typography,
} from 'antd';
import Link from 'next/link';
import {useState, type FunctionComponent} from 'react';

const SEVERITY_COLORS: Record<AlertSeverity, string> = {
	info: 'default',
	warning: STATUS_COLORS.warning,
	error: STATUS_COLORS.critical,
};
const SEVERITY_RANK: Record<AlertSeverity, number> = {info: 1, warning: 2, error: 3};

/**
 * Santé des données centrée sur la couverture documentaire : documents à vérifier ou en erreur,
 * périodes couvertes et mois sans relevé par compte, puis alertes de cohérence résiduelles.
 */
const DataHealthPage: FunctionComponent = () => {
	const translate = useTranslate();
	const {date, month} = useCurrency();
	const [statusFilter, setStatusFilter] = useState<AlertStatus>('ouverte');
	const {data, isLoading, isError, refetch} = useMetric<DataHealthDto>('data-health');
	const checks = useAction('actions/checks', 'dataHealth.checksDone');
	const resetQuote = useAction('actions/reset-quote', 'dataHealth.quoteResetDone');
	const {mutate: update} = useUpdate();

	/** Extrait l'identifiant d'instrument porté par une alerte `suspect_quote:<id>`. */
	const suspectInstrumentId = (alert: AlertDto): number | null => {
		if (alert.check !== 'suspect_quote') {
			return null;
		}
		const match = /^suspect_quote:(\d+)$/.exec(alert.key);
		return match ? Number(match[1]) : null;
	};

	const setStatus = (alert: AlertDto, status: AlertStatus): void =>
		update(
			{resource: 'alerts', id: alert.id, values: {status}, successNotification: false},
			{onSuccess: refetch}
		);

	const formatPeriod = (start: string | null, end: string | null): string => {
		if (!start) {
			return '—';
		}
		if (!end || start === end) {
			return date(start);
		}
		return start.slice(0, 7) === end.slice(0, 7)
			? month(start.slice(0, 7))
			: `${date(start)} → ${date(end)}`;
	};

	const totalMissingMonths = data
		? data.coverage.reduce((sum, row) => sum + row.missingMonths.length, 0)
		: 0;

	return (
		<Space orientation="vertical" size="large" className="w-full">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div>
					<Typography.Title level={3} className="!m-0">
						{translate('dataHealth.title')}
					</Typography.Title>
					<Typography.Text type="secondary">
						{translate('dataHealth.subtitle')}
					</Typography.Text>
				</div>
				<Space wrap>
					<Link href="/documents">
						<Button type="primary" icon={<FolderOpenOutlined />}>
							{translate('menu.documents')}
						</Button>
					</Link>
					<Button
						icon={<SafetyCertificateOutlined />}
						loading={checks.isRunning}
						onClick={() => void checks.run().then(refetch)}
					>
						{translate('dataHealth.runChecks')}
					</Button>
				</Space>
			</div>

			<PageState
				isLoading={isLoading}
				isError={isError}
				errorTitle={translate('errors.loading')}
			>
				{data && (
					<Space orientation="vertical" size="large" className="w-full">
						<Card size="small">
							<Row gutter={[16, 16]} align="middle">
								<Col xs={24} sm={8} lg={4}>
									<Space orientation="vertical" size={4}>
										<Typography.Text type="secondary">
											{translate('dataHealth.level')}
										</Typography.Text>
										<HealthBadge
											level={data.level}
											label={translate(`health.levels.${data.level}`)}
										/>
									</Space>
								</Col>
								<Col xs={12} sm={8} lg={4}>
									<Statistic
										title={translate('dataHealth.summaryIntegrated')}
										value={data.summary.integrated}
										suffix={
											data.summary.total > 0
												? `/ ${data.summary.total}`
												: undefined
										}
									/>
								</Col>
								<Col xs={12} sm={8} lg={4}>
									<Statistic
										title={translate('dataHealth.summaryReady')}
										value={data.summary.readyToIntegrate}
										styles={{
											content: {
												color:
													data.summary.readyToIntegrate > 0
														? STATUS_COLORS.good
														: undefined,
											},
										}}
									/>
								</Col>
								<Col xs={12} sm={8} lg={4}>
									<Statistic
										title={translate('dataHealth.summaryToReview')}
										value={data.summary.toReview}
										styles={{
											content: {
												color:
													data.summary.toReview > 0
														? STATUS_COLORS.warning
														: undefined,
											},
										}}
									/>
								</Col>
								<Col xs={12} sm={8} lg={4}>
									<Statistic
										title={translate('dataHealth.summaryErrors')}
										value={data.summary.errors}
										styles={{
											content: {
												color:
													data.summary.errors > 0
														? STATUS_COLORS.critical
														: undefined,
											},
										}}
									/>
								</Col>
								<Col xs={12} sm={8} lg={4}>
									<Statistic
										title={translate('dataHealth.summaryMissingMonths')}
										value={totalMissingMonths}
										styles={{
											content: {
												color:
													totalMissingMonths > 0
														? STATUS_COLORS.warning
														: STATUS_COLORS.good,
											},
										}}
									/>
								</Col>
							</Row>
						</Card>

						<Card
							size="small"
							title={translate('dataHealth.pendingDocuments')}
							extra={
								<Link href="/documents">
									<Button size="small" type="link">
										{translate('dataHealth.openDocuments')}
									</Button>
								</Link>
							}
						>
							{data.pendingDocuments.length === 0 ? (
								<Alert
									type="success"
									showIcon
									title={translate('dataHealth.noPendingDocuments')}
								/>
							) : (
								<Table<DocumentIssueDto>
									size="small"
									rowKey="id"
									pagination={{pageSize: 15, hideOnSinglePage: true}}
									scroll={{x: 'max-content'}}
									dataSource={[...data.pendingDocuments]}
									columns={[
										{
											title: translate('documents.file'),
											dataIndex: 'fileName',
											sorter: (a, b) => compareText(a.fileName, b.fileName),
											render: (name: string, doc) => (
												<Space orientation="vertical" size={0}>
													<Typography.Text>{name}</Typography.Text>
													{doc.error && (
														<Typography.Text
															type="danger"
															className="text-xs"
														>
															{doc.error}
														</Typography.Text>
													)}
												</Space>
											),
										},
										{
											title: translate('documents.type'),
											dataIndex: 'type',
											render: (type: DocumentType) => (
												<Tag>{translate(`documents.types.${type}`)}</Tag>
											),
										},
										{
											title: translate('documents.institution'),
											dataIndex: 'institution',
											render: (value: string | null) => value ?? '—',
										},
										{
											title: translate('documents.period'),
											key: 'period',
											sorter: (a, b) =>
												compareText(
													a.periodStart ?? '',
													b.periodStart ?? ''
												),
											render: (_, doc) =>
												formatPeriod(doc.periodStart, doc.periodEnd),
										},
										{
											title: translate('documents.status'),
											key: 'status',
											render: (_, doc) => (
												<Space size={4} wrap>
													<DocumentStatusTag status={doc.status} />
													<DocumentControlTag
														status={doc.controlStatus}
													/>
												</Space>
											),
										},
										{
											title: translate('documents.uploadedAt'),
											dataIndex: 'uploadedAt',
											sorter: (a, b) =>
												compareText(a.uploadedAt, b.uploadedAt),
											render: (value: string) => date(value),
										},
									]}
								/>
							)}
						</Card>

						<Card
							size="small"
							title={translate('dataHealth.advice.title', {
								count: data.advice.length,
							})}
						>
							<Typography.Paragraph type="secondary">
								{translate('dataHealth.advice.intro')}
							</Typography.Paragraph>
							<DocumentAdviceList advice={data.advice} />
						</Card>

						<Card size="small" title={translate('dataHealth.coverage')}>
							{data.coverage.length === 0 ? (
								<Empty description={translate('dataHealth.coverageEmpty')}>
									<Link href="/documents">
										<Button type="primary" icon={<FolderOpenOutlined />}>
											{translate('menu.documents')}
										</Button>
									</Link>
								</Empty>
							) : (
								<Table<CoverageRowDto>
									size="small"
									rowKey="accountId"
									pagination={false}
									scroll={{x: 'max-content'}}
									dataSource={[...data.coverage]}
									columns={[
										{
											title: translate('dataHealth.account'),
											dataIndex: 'accountName',
											sorter: (a, b) =>
												compareText(a.accountName, b.accountName),
											render: (name: string, row) => (
												<Space size={4} wrap>
													<Typography.Text strong>{name}</Typography.Text>
													{row.institution && (
														<Typography.Text type="secondary">
															{row.institution}
														</Typography.Text>
													)}
													{row.estimated ? (
														<Tag color={STATUS_COLORS.warning}>
															{translate('accounts.estimatedTag')}
														</Tag>
													) : row.manual ? (
														<Tag>
															{translate('accounts.sourceManual')}
														</Tag>
													) : null}
												</Space>
											),
										},
										{
											title: translate('dataHealth.documentsCount'),
											dataIndex: 'documentCount',
											align: 'right',
											sorter: (a, b) => a.documentCount - b.documentCount,
											render: (count: number, row) => (
												<Space size={4}>
													<span>{count}</span>
													{row.unverifiedCount > 0 && (
														<Tag color={STATUS_COLORS.warning}>
															{translate(
																'dataHealth.unverifiedCount',
																{count: row.unverifiedCount}
															)}
														</Tag>
													)}
												</Space>
											),
										},
										{
											title: translate('dataHealth.periods'),
											key: 'periods',
											render: (_, row) =>
												row.periods.length === 0 ? (
													<Typography.Text type="secondary">
														{translate(
															row.manual || row.estimated
																? 'dataHealth.manualTracking'
																: 'dataHealth.noDocuments'
														)}
													</Typography.Text>
												) : (
													<Space size={[4, 4]} wrap>
														{row.periods.map((period) => (
															<Tag
																key={`${period.from}-${period.to}`}
																color="blue"
															>
																{period.from === period.to
																	? translate(
																			'dataHealth.periodSingle',
																			{
																				month: month(
																					period.from
																				),
																				count: period.documents,
																			}
																		)
																	: translate(
																			'dataHealth.periodRange',
																			{
																				from: month(
																					period.from
																				),
																				to: month(
																					period.to
																				),
																				count: period.documents,
																			}
																		)}
															</Tag>
														))}
													</Space>
												),
										},
										{
											title: translate('dataHealth.missingMonths'),
											key: 'missing',
											sorter: (a, b) =>
												a.missingMonths.length - b.missingMonths.length,
											render: (_, row) => {
												if (row.manual || row.estimated) {
													return (
														<Typography.Text type="secondary">
															—
														</Typography.Text>
													);
												}
												if (row.documentCount === 0) {
													return (
														<Tag color={STATUS_COLORS.warning}>
															{translate('dataHealth.noStatementYet')}
														</Tag>
													);
												}
												if (row.missingMonths.length === 0) {
													return (
														<Tag
															color={STATUS_COLORS.good}
															icon={<CheckCircleOutlined />}
														>
															{translate(
																'dataHealth.coverageComplete'
															)}
														</Tag>
													);
												}
												return (
													<Space size={[4, 4]} wrap>
														{row.missingMonths
															.slice(0, 12)
															.map((key) => (
																<Tag
																	key={key}
																	color={STATUS_COLORS.warning}
																>
																	{month(key)}
																</Tag>
															))}
														{row.missingMonths.length > 12 && (
															<Typography.Text type="secondary">
																{translate(
																	'dataHealth.moreMissing',
																	{
																		count:
																			row.missingMonths
																				.length - 12,
																	}
																)}
															</Typography.Text>
														)}
													</Space>
												);
											},
										},
									]}
								/>
							)}
						</Card>

						<Card
							size="small"
							title={translate('dataHealth.alerts')}
							extra={
								<Segmented<AlertStatus>
									size="small"
									value={statusFilter}
									onChange={setStatusFilter}
									options={(['ouverte', 'resolue', 'ignoree'] as const).map(
										(value) => ({
											value,
											label: translate(`dataHealth.statuses.${value}`),
										})
									)}
								/>
							}
						>
							<Table<AlertDto>
								size="small"
								rowKey="id"
								dataSource={data.alerts.filter(
									(alert) => alert.status === statusFilter
								)}
								pagination={{pageSize: 20, hideOnSinglePage: true}}
								columns={[
									{
										title: translate('dataHealth.severity'),
										dataIndex: 'severity',
										sorter: (a, b) =>
											SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity],
										render: (severity: AlertSeverity) => (
											<Tag color={SEVERITY_COLORS[severity]}>
												{translate(`dataHealth.severities.${severity}`)}
											</Tag>
										),
										filters: (['error', 'warning', 'info'] as const).map(
											(value) => ({
												text: translate(`dataHealth.severities.${value}`),
												value,
											})
										),
										onFilter: (value, alert) => alert.severity === value,
									},
									{
										title: translate('dataHealth.check'),
										dataIndex: 'check',
										sorter: (a, b) =>
											compareText(
												translate(`dataHealth.checks.${a.check}`, a.check),
												translate(`dataHealth.checks.${b.check}`, b.check)
											),
										render: (check: string) =>
											translate(`dataHealth.checks.${check}`, check),
										filters: [
											...new Set(data.alerts.map((alert) => alert.check)),
										].map((check) => ({
											text: translate(`dataHealth.checks.${check}`, check),
											value: check,
										})),
										onFilter: (value, alert) => alert.check === value,
									},
									{
										title: translate('dataHealth.month'),
										dataIndex: 'month',
										sorter: (a, b) => compareText(a.month, b.month),
										render: (key: string | null) => month(key),
									},
									{
										title: translate('dataHealth.message'),
										dataIndex: 'message',
										sorter: (a, b) => compareText(a.message, b.message),
									},
									{
										title: '',
										key: 'actions',
										render: (_, alert) => {
											const instrumentId = suspectInstrumentId(alert);
											return alert.status === 'ouverte' ? (
												<Space size="small" wrap>
													{instrumentId !== null && (
														<Button
															size="small"
															icon={<ReloadOutlined />}
															loading={resetQuote.isRunning}
															onClick={() =>
																void resetQuote
																	.run({instrumentId})
																	.then(refetch)
															}
														>
															{translate('dataHealth.resetQuoteSymbol')}
														</Button>
													)}
													<Button
														size="small"
														onClick={() => setStatus(alert, 'resolue')}
													>
														{translate('dataHealth.resolve')}
													</Button>
													<Button
														size="small"
														type="text"
														onClick={() => setStatus(alert, 'ignoree')}
													>
														{translate('dataHealth.ignore')}
													</Button>
												</Space>
											) : (
												<Button
													size="small"
													type="text"
													onClick={() => setStatus(alert, 'ouverte')}
												>
													{translate('dataHealth.reopen')}
												</Button>
											);
										},
									},
								]}
							/>
						</Card>
					</Space>
				)}
			</PageState>
		</Space>
	);
};

export default DataHealthPage;
