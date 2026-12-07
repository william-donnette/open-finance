'use client';

import {SyncOutlined} from '@ant-design/icons';
import {useAction} from '@core/hooks/useAction';
import {useCurrency} from '@core/hooks/useCurrency';
import {useMetric} from '@core/hooks/useMetric';
import type {PositionDto, PositionsDto} from '@core/interfaces/api';
import {INSTRUMENT_KINDS} from '@core/interfaces/finance';
import DocumentSourceTag from '@features/documents/components/document-source-tag';
import PortfolioGainsCard from '@features/positions/components/portfolio-gains-card';
import PortfolioHistoryChart from '@features/positions/components/portfolio-history-chart';
import PositionsTreemap from '@features/positions/components/positions-treemap';
import {useTranslate} from '@refinedev/core';
import {signVisual} from '@ui/metric-tone';
import PageState from '@ui/page-state';
import {compareNullableNumber, compareText} from '@ui/table-sorters';
import TrendValue from '@ui/trend-value';
import {Alert, Button, Card, Col, Empty, Row, Space, Statistic, Table, Tag, Typography} from 'antd';
import Link from 'next/link';
import type {FunctionComponent} from 'react';

/**
 * Positions : chaque titre, fonds ou cryptomonnaie du dernier document de chaque compte, avec sa quantité,
 * sa valeur documentée et, si le suivi des cours est activé, sa valeur au cours du jour et sa plus-value latente.
 */
const PositionsPage: FunctionComponent = () => {
	const translate = useTranslate();
	const {money, date} = useCurrency();
	const {data, isLoading, isError, refetch} = useMetric<PositionsDto>('metrics/positions');
	const refresh = useAction<{priced: number}>('actions/market', 'market.refreshed');
	const quantity = new Intl.NumberFormat(undefined, {maximumFractionDigits: 6});
	const price = new Intl.NumberFormat(undefined, {maximumFractionDigits: 4});

	return (
		<Space orientation="vertical" size="middle" className="w-full">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<Typography.Title level={3} className="!m-0">
					{translate('positions.title')}
				</Typography.Title>
				{data?.marketDataEnabled && (
					<Space wrap>
						<Typography.Text type="secondary">
							{translate('market.lastRefresh', {date: data.marketDataAt ? date(data.marketDataAt.slice(0, 10)) : '—'})}
						</Typography.Text>
						<Button icon={<SyncOutlined />} loading={refresh.isRunning} onClick={() => void refresh.run().then(refetch)}>
							{translate('market.refresh')}
						</Button>
					</Space>
				)}
			</div>
			<PageState isLoading={isLoading} isError={isError} errorTitle={translate('errors.loading')}>
				{data && (
					<Space orientation="vertical" size="middle" className="w-full">
						{!data.marketDataEnabled && (
							<Alert
								type="info"
								showIcon
								title={translate('positions.marketDisabled')}
								action={<Link href="/settings#cours">{translate('positions.openSettings')}</Link>}
							/>
						)}
						<Row gutter={[16, 16]}>
							<Col xs={24} md={8}>
								<Card size="small">
									<Statistic title={translate('positions.documentValue')} value={money(data.documentValueCents)} />
								</Card>
							</Col>
							<Col xs={24} md={8}>
								<Card size="small">
									<Statistic title={translate('positions.currentValue')} value={money(data.currentValueCents)} />
								</Card>
							</Col>
							<Col xs={24} md={8}>
								<Card size="small">
									<Statistic
										title={translate('positions.priced')}
										value={translate('positions.pricedCount', {priced: data.pricedCount, count: data.items.length})}
									/>
								</Card>
							</Col>
						</Row>
						{data.items.length > 0 && (
							<Row gutter={[16, 16]}>
								<Col xs={24} lg={8}>
									<PortfolioHistoryChart />
								</Col>
								<Col xs={24} lg={16}>
									<PositionsTreemap items={data.items} />
								</Col>
							</Row>
						)}
						<Card size="small">
							{data.items.length === 0 ? (
								<Empty description={translate('positions.empty')} />
							) : (
								<Table<PositionDto>
									size="small"
									rowKey={(item) => `${item.accountId}-${item.instrumentId}`}
									pagination={false}
									scroll={{x: 'max-content'}}
									dataSource={[...data.items]}
									columns={[
										{
											title: translate('positions.name'),
											dataIndex: 'name',
											fixed: 'left',
											sorter: (a, b) => compareText(a.name, b.name),
											render: (name: string, item) => (
												<div className="flex flex-col items-start leading-tight">
													<span>{name}</span>
													<Typography.Text type="secondary" className="text-xs">
														{item.isin ?? item.symbol ?? '—'}
													</Typography.Text>
												</div>
											),
										},
										{
											title: translate('positions.kind'),
											dataIndex: 'kind',
											filters: INSTRUMENT_KINDS.map((kind) => ({text: translate(`instrumentKinds.${kind}`), value: kind})),
											onFilter: (value, item) => item.kind === value,
											render: (kind: string) => <Tag className="!m-0">{translate(`instrumentKinds.${kind}`)}</Tag>,
										},
										{
											title: translate('positions.account'),
											dataIndex: 'accountName',
											sorter: (a, b) => compareText(a.accountName, b.accountName),
										},
										{
											title: translate('positions.quantity'),
											dataIndex: 'quantity',
											align: 'right',
											render: (value: number) => quantity.format(value),
										},
										{
											title: translate('positions.documentValue'),
											dataIndex: 'documentValueCents',
											align: 'right',
											sorter: (a, b) => a.documentValueCents - b.documentValueCents,
											render: (cents: number, item) => (
												<div className="flex flex-col items-end leading-tight">
													<span>{money(cents)}</span>
													{item.document ? (
														<DocumentSourceTag document={item.document} />
													) : (
														<Typography.Text type="secondary" className="text-xs">
															{date(item.documentDate)}
														</Typography.Text>
													)}
												</div>
											),
										},
										{
											title: translate('positions.lastPrice'),
											dataIndex: 'lastPrice',
											align: 'right',
											render: (value: number | null, item) =>
												value === null ? '—' : `${price.format(value)} ${item.priceCurrency ?? ''}`,
										},
										{
											title: translate('positions.unitCost'),
											dataIndex: 'unitCost',
											align: 'right',
											sorter: (a, b) => compareNullableNumber(a.unitCost, b.unitCost),
											render: (value: number | null, item) => (
												<div className="flex flex-col items-end leading-tight">
													<span>{value === null ? '—' : price.format(value)} {value === null ? '' : '€'}</span>
													<Typography.Text type="secondary" className="text-xs">
														{item.costSource ? translate(`portfolio.costSources.${item.costSource}`) : translate('portfolio.costUnknown')}
														{item.costCents === null ? '' : ` · ${money(item.costCents)}`}
													</Typography.Text>
												</div>
											),
										},
										{
											title: translate('positions.marketValue'),
											dataIndex: 'marketValueCents',
											align: 'right',
											defaultSortOrder: 'descend',
											sorter: (a, b) =>
												compareNullableNumber(a.marketValueCents ?? a.documentValueCents, b.marketValueCents ?? b.documentValueCents),
											render: (cents: number | null) => <TrendValue value={money(cents)} tone="neutral" strong={cents !== null} />,
										},
										{
											title: translate('positions.gain'),
											dataIndex: 'gainCents',
											align: 'right',
											sorter: (a, b) => compareNullableNumber(a.gainCents, b.gainCents),
											render: (cents: number | null) => {
												const visual = signVisual(cents);
												return <TrendValue value={money(cents)} tone={visual.tone} trend={visual.trend} />;
											},
										},
									]}
								/>
							)}
						</Card>
						<Typography.Text type="secondary" className="text-xs">
							{translate('positions.hint')}
						</Typography.Text>
					</Space>
				)}
			</PageState>
			<PortfolioGainsCard />
		</Space>
	);
};

export default PositionsPage;
