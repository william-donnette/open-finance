'use client';

import {useCurrency} from '@core/hooks/useCurrency';
import {useMetric} from '@core/hooks/useMetric';
import type {GainSourceDto, GainsDto, MonthGainsDto, ReceivedGainDto} from '@core/interfaces/api';
import {GAIN_KINDS, type GainKind} from '@core/interfaces/finance';
import {useTranslate} from '@refinedev/core';
import PageState from '@ui/page-state';
import {compareText} from '@ui/table-sorters';
import TimeSeriesChart from '@ui/time-series-chart';
import {Alert, Card, Col, Row, Select, Space, Statistic, Table, Tag, Tooltip, Typography} from 'antd';
import {useState, type FunctionComponent} from 'react';

/** Compte d'où vient un gain, avec son établissement. */
const Origin: FunctionComponent<{readonly name: string; readonly institution: string}> = ({name, institution}) => (
	<div className="flex flex-col leading-tight">
		<Typography.Text>{name}</Typography.Text>
		<Typography.Text type="secondary" className="text-xs">
			{institution}
		</Typography.Text>
	</div>
);
Origin.displayName = 'Origin';

/**
 * Gains réellement reçus, mois par mois : intérêts, dividendes, saveback, cashback, parrainage et primes, avec leur
 * provenance. Aucune plus-value latente (elles sont sur la page Positions).
 */
const InterestsPage: FunctionComponent = () => {
	const translate = useTranslate();
	const {money, moneyShort, month, date} = useCurrency();
	const [year, setYear] = useState<number>(() => new Date().getFullYear());
	const {data, isLoading, isError} = useMetric<GainsDto>('metrics/gains', {year});
	// Seules les natures reçues cette année ont une colonne
	const kinds = GAIN_KINDS.filter((kind) => (data?.byKind[kind] ?? 0) !== 0);
	const kindTag = (kind: GainKind) => <Tag>{translate(`gains.kinds.${kind}`)}</Tag>;

	return (
		<Space orientation="vertical" size="middle" className="w-full">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div>
					<Typography.Title level={3} className="!m-0">
						{translate('gains.title')}
					</Typography.Title>
					<Typography.Text type="secondary">{translate('gains.subtitle')}</Typography.Text>
				</div>
				<Select<number>
					value={year}
					onChange={setYear}
					options={(data?.years ?? [year]).map((value) => ({value, label: String(value)}))}
					aria-label={translate('gains.year')}
					className="!w-28"
				/>
			</div>
			<PageState isLoading={isLoading} isError={isError} errorTitle={translate('errors.loading')}>
				{data && (
					<Space orientation="vertical" size="middle" className="w-full">
						<Row gutter={[16, 16]}>
							<Col xs={24} md={8} xl={4}>
								<Card size="small">
									<Statistic title={translate('gains.total', {year: data.year})} value={money(data.totalCents)} />
								</Card>
							</Col>
							{kinds.map((kind) => (
								<Col key={kind} xs={12} md={8} xl={4}>
									<Card size="small">
										<Statistic title={translate(`gains.kinds.${kind}`)} value={money(data.byKind[kind])} />
									</Card>
								</Col>
							))}
						</Row>
						<Card size="small" title={translate('gains.byMonth')}>
							<TimeSeriesChart
								kind="column"
								data={[...data.months].reverse().map((point) => ({period: month(point.month), value: point.totalCents / 100}))}
								format={(value) => moneyShort(value * 100)}
								height={220}
								emptyText={translate('gains.empty')}
							/>
						</Card>
						<Card size="small" title={translate('gains.monthly')}>
							<Space orientation="vertical" size="small" className="w-full">
								<Alert type="info" showIcon title={translate('gains.help')} />
								<Table<MonthGainsDto>
									rowKey="month"
									size="small"
									pagination={false}
									scroll={{x: true}}
									dataSource={[...data.months]}
									expandable={{
										rowExpandable: (row) => row.items.length > 0,
										expandedRowRender: (row) => (
											<Table<ReceivedGainDto>
												rowKey="id"
												size="small"
												pagination={false}
												dataSource={[...row.items]}
												columns={[
													{title: translate('gains.date'), dataIndex: 'date', render: (value: string) => date(value)},
													{title: translate('gains.kind'), dataIndex: 'kind', render: kindTag},
													{
														title: translate('gains.source'),
														key: 'source',
														render: (_, item) => <Origin name={item.accountName} institution={item.institution} />,
													},
													{
														title: translate('gains.label'),
														dataIndex: 'label',
														width: 280,
														render: (label: string) => (
															<Tooltip title={label}>
																<span className="block max-w-64 truncate">
																	{label}
																</span>
															</Tooltip>
														),
													},
													{title: translate('gains.amount'), dataIndex: 'amountCents', align: 'right', render: (cents: number) => money(cents)},
												]}
											/>
										),
									}}
									columns={[
										{
											title: translate('gains.month'),
											dataIndex: 'month',
											render: (value: string, row) => (
												<Space size={6}>
													<Typography.Text>{month(value)}</Typography.Text>
													{row.items.length > 0 && (
														<Typography.Text type="secondary" className="text-xs">
															{translate('gains.count', {count: row.items.length})}
														</Typography.Text>
													)}
												</Space>
											),
										},
										...kinds.map((kind: GainKind) => ({
											title: translate(`gains.kinds.${kind}`),
											key: kind,
											align: 'right' as const,
											render: (_: unknown, row: MonthGainsDto) => (row.byKind[kind] === 0 ? '—' : money(row.byKind[kind])),
										})),
										{
											title: translate('gains.monthTotal'),
											dataIndex: 'totalCents',
											align: 'right',
											render: (cents: number) => (cents === 0 ? <Typography.Text type="secondary">{money(0)}</Typography.Text> : <Typography.Text strong>{money(cents)}</Typography.Text>),
										},
									]}
								/>
							</Space>
						</Card>
						<Card size="small" title={translate('gains.bySource')}>
							<Table<GainSourceDto>
								rowKey="accountId"
								size="small"
								pagination={false}
								scroll={{x: true}}
								dataSource={[...data.sources]}
								locale={{emptyText: translate('gains.empty')}}
								columns={[
									{
										title: translate('gains.source'),
										key: 'source',
										sorter: (a, b) => compareText(a.accountName, b.accountName),
										render: (_, row) => <Origin name={row.accountName} institution={row.institution} />,
									},
									{title: translate('gains.payments'), dataIndex: 'count', align: 'right', sorter: (a, b) => a.count - b.count},
									...kinds.map((kind: GainKind) => ({
										title: translate(`gains.kinds.${kind}`),
										key: kind,
										align: 'right' as const,
										sorter: (a: GainSourceDto, b: GainSourceDto) => a.byKind[kind] - b.byKind[kind],
										render: (_: unknown, row: GainSourceDto) => (row.byKind[kind] === 0 ? '—' : money(row.byKind[kind])),
									})),
									{
										title: translate('gains.accountTotal'),
										dataIndex: 'totalCents',
										align: 'right',
										defaultSortOrder: 'descend',
										sorter: (a, b) => a.totalCents - b.totalCents,
										render: (cents: number) => <Typography.Text strong>{money(cents)}</Typography.Text>,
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

export default InterestsPage;
