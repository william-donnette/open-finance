'use client';

import {SafetyCertificateOutlined} from '@ant-design/icons';
import {useAction} from '@core/hooks/useAction';
import {useCurrency} from '@core/hooks/useCurrency';
import {useMetric} from '@core/hooks/useMetric';
import type {AlertDto, CoverageRowDto, DataHealthDto} from '@core/interfaces/api';
import type {AlertSeverity, AlertStatus} from '@core/interfaces/finance';
import {useTranslate, useUpdate} from '@refinedev/core';
import {STATUS_COLORS} from '@theme';
import HealthBadge from '@ui/health-badge';
import PageState from '@ui/page-state';
import {compareText} from '@ui/table-sorters';
import {Button, Card, Descriptions, Segmented, Space, Table, Tag, Typography} from 'antd';
import {useState, type FunctionComponent} from 'react';

const SEVERITY_COLORS: Record<AlertSeverity, string> = {info: 'default', warning: STATUS_COLORS.warning, error: STATUS_COLORS.critical};
const SEVERITY_RANK: Record<AlertSeverity, number> = {info: 1, warning: 2, error: 3};

/** Santé des données : alertes des contrôles (à traiter ou ignorer), couverture par compte, dernière synchro. */
const DataHealthPage: FunctionComponent = () => {
	const translate = useTranslate();
	const {date, month} = useCurrency();
	const [statusFilter, setStatusFilter] = useState<AlertStatus>('ouverte');
	const {data, isLoading, isError, refetch} = useMetric<DataHealthDto>('data-health');
	const checks = useAction('actions/checks', 'dataHealth.checksDone');
	const {mutate: update} = useUpdate();

	const setStatus = (alert: AlertDto, status: AlertStatus): void =>
		update({resource: 'alerts', id: alert.id, values: {status}, successNotification: false}, {onSuccess: refetch});

	return (
		<Space orientation="vertical" size="middle" className="w-full">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<Typography.Title level={3} className="!m-0">
					{translate('dataHealth.title')}
				</Typography.Title>
				<Button icon={<SafetyCertificateOutlined />} loading={checks.isRunning} onClick={() => void checks.run().then(refetch)}>
					{translate('dataHealth.runChecks')}
				</Button>
			</div>
			<PageState isLoading={isLoading} isError={isError} errorTitle={translate('errors.loading')}>
				{data && (
					<>
						<Card size="small">
							<Descriptions size="small" column={{xs: 1, md: 3}}>
								<Descriptions.Item label={translate('dataHealth.level')}>
									<HealthBadge level={data.level} label={translate(`health.levels.${data.level}`)} />
								</Descriptions.Item>
								{data.lastSync && (
									<Descriptions.Item label={translate('dataHealth.lastSync')}>
										{`${data.lastSync.connector} · ${translate(`dataHealth.syncStatuses.${data.lastSync.status}`, data.lastSync.status)} · ${date(data.lastSync.finishedAt)}`}
									</Descriptions.Item>
								)}
								{data.lastSync?.error && <Descriptions.Item label={translate('dataHealth.syncError')}>{data.lastSync.error}</Descriptions.Item>}
							</Descriptions>
						</Card>
						<Card
							size="small"
							title={translate('dataHealth.alerts')}
							extra={
								<Segmented<AlertStatus>
									size="small"
									value={statusFilter}
									onChange={setStatusFilter}
									options={(['ouverte', 'resolue', 'ignoree'] as const).map((value) => ({value, label: translate(`dataHealth.statuses.${value}`)}))}
								/>
							}
						>
							<Table<AlertDto>
								size="small"
								rowKey="id"
								dataSource={data.alerts.filter((alert) => alert.status === statusFilter)}
								pagination={{pageSize: 20, hideOnSinglePage: true}}
								columns={[
									{
										title: translate('dataHealth.severity'),
										dataIndex: 'severity',
										sorter: (a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity],
										render: (severity: AlertSeverity) => <Tag color={SEVERITY_COLORS[severity]}>{translate(`dataHealth.severities.${severity}`)}</Tag>,
										filters: (['error', 'warning', 'info'] as const).map((value) => ({text: translate(`dataHealth.severities.${value}`), value})),
										onFilter: (value, alert) => alert.severity === value,
									},
									{
										title: translate('dataHealth.check'),
										dataIndex: 'check',
										sorter: (a, b) => compareText(translate(`dataHealth.checks.${a.check}`, a.check), translate(`dataHealth.checks.${b.check}`, b.check)),
										render: (check: string) => translate(`dataHealth.checks.${check}`, check),
										filters: [...new Set(data.alerts.map((alert) => alert.check))].map((check) => ({text: translate(`dataHealth.checks.${check}`, check), value: check})),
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
										render: (_, alert) =>
											alert.status === 'ouverte' ? (
												<Space size="small">
													<Button size="small" onClick={() => setStatus(alert, 'resolue')}>
														{translate('dataHealth.resolve')}
													</Button>
													<Button size="small" type="text" onClick={() => setStatus(alert, 'ignoree')}>
														{translate('dataHealth.ignore')}
													</Button>
												</Space>
											) : (
												<Button size="small" type="text" onClick={() => setStatus(alert, 'ouverte')}>
													{translate('dataHealth.reopen')}
												</Button>
											),
									},
								]}
							/>
						</Card>
						<Card size="small" title={translate('dataHealth.coverage')}>
							<Table<CoverageRowDto>
								size="small"
								rowKey="accountId"
								pagination={false}
								dataSource={[...data.coverage]}
								columns={[
									{
										title: translate('dataHealth.account'),
										dataIndex: 'accountName',
										sorter: (a, b) => compareText(a.accountName, b.accountName),
									},
									{
										title: translate('dataHealth.periods'),
										key: 'periods',
										render: (_, row) => (
											<Space size={[4, 4]} wrap>
												{row.periods.map((period) => (
													<Tag key={`${period.source}-${period.from}`}>
														{translate('dataHealth.period', {source: period.source, from: month(period.from), to: month(period.to), points: period.points})}
													</Tag>
												))}
											</Space>
										),
									},
									{
										title: translate('dataHealth.missingMonths'),
										key: 'missing',
										sorter: (a, b) => a.missingMonths.length - b.missingMonths.length,
										render: (_, row) => (row.missingMonths.length === 0 ? '—' : row.missingMonths.map((key) => month(key)).join(', ')),
									},
								]}
							/>
						</Card>
					</>
				)}
			</PageState>
		</Space>
	);
};

export default DataHealthPage;
