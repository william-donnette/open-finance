'use client';

import {useCurrency} from '@core/hooks/useCurrency';
import {useMetric} from '@core/hooks/useMetric';
import type {PortfolioAccountDto, PortfolioAtDto, PortfolioPositionDto, PortfolioTotalsDto} from '@core/interfaces/api';
import {useTranslate} from '@refinedev/core';
import {signVisual} from '@ui/metric-tone';
import PageState from '@ui/page-state';
import {compareNullableNumber, compareText} from '@ui/table-sorters';
import TrendValue from '@ui/trend-value';
import {Alert, Card, Col, DatePicker, Empty, Row, Space, Statistic, Table, Tag, Tooltip, Typography} from 'antd';
import dayjs from 'dayjs';
import {useState, type FunctionComponent, type ReactNode} from 'react';

/** Plus-value colorée, avec son taux s'il est connu. */
const GainValue: FunctionComponent<{readonly cents: number | null; readonly rate?: number | null}> = ({cents, rate}) => {
	const {money, percent} = useCurrency();
	const visual = signVisual(cents);
	const text = cents === null ? money(null) : rate === null || rate === undefined ? money(cents) : `${money(cents)} (${percent(rate)})`;
	return <TrendValue value={text} tone={visual.tone} trend={visual.trend} />;
};
GainValue.displayName = 'GainValue';

/**
 * Plus-values latentes et réalisées du portefeuille à une date choisie : quantités des relevés et des ordres, prix de
 * revient imprimé ou reconstitué depuis les ordres, valeur au cours de clôture du jour (ou au relevé du jour).
 */
const PortfolioGainsCard: FunctionComponent = () => {
	const translate = useTranslate();
	const {money, date} = useCurrency();
	const [day, setDay] = useState<string>(() => dayjs().format('YYYY-MM-DD'));
	const {data, isLoading, isError} = useMetric<PortfolioAtDto>('metrics/portfolio', {date: day});
	const quantity = new Intl.NumberFormat(undefined, {maximumFractionDigits: 6});

	const totals = (value: PortfolioTotalsDto): ReactNode => (
		<Row gutter={[16, 16]}>
			<Col xs={12} md={6}>
				<Statistic title={translate('portfolio.value')} value={money(value.valueCents)} />
			</Col>
			<Col xs={12} md={6}>
				<Statistic title={translate('portfolio.cost')} value={money(value.costCents)} />
			</Col>
			<Col xs={12} md={6}>
				<Statistic title={translate('portfolio.latentGain')} valueRender={() => <GainValue cents={value.gainCents} rate={value.gainRate} />} />
			</Col>
			<Col xs={12} md={6}>
				<Statistic title={translate('portfolio.realizedGain')} valueRender={() => <GainValue cents={value.realizedGainCents} />} />
			</Col>
		</Row>
	);

	const valueCell = (position: PortfolioPositionDto): ReactNode => (
		<div className="flex flex-col items-end leading-tight">
			<span>{money(position.valueCents)}</span>
			{position.valueSource && (
				<Typography.Text type={position.valueSource === 'document_ancien' ? 'warning' : 'secondary'} className="text-xs">
					{translate(`portfolio.valueSources.${position.valueSource}`, {date: position.valueDate ? date(position.valueDate) : '—'})}
				</Typography.Text>
			)}
		</div>
	);

	const positionsTable = (account: PortfolioAccountDto): ReactNode => (
		<Table<PortfolioPositionDto>
			size="small"
			rowKey="instrumentId"
			pagination={false}
			scroll={{x: 'max-content'}}
			dataSource={[...account.positions]}
			columns={[
				{
					title: translate('positions.name'),
					dataIndex: 'name',
					sorter: (a, b) => compareText(a.name, b.name),
					render: (name: string, position) => (
						<div className="flex flex-col items-start leading-tight">
							<span>{name}</span>
							<Typography.Text type="secondary" className="text-xs">
								{position.isin ?? translate(`instrumentKinds.${position.kind}`)}
							</Typography.Text>
						</div>
					),
				},
				{
					title: translate('positions.quantity'),
					dataIndex: 'quantity',
					align: 'right',
					render: (value: number, position) => (
						<Space size={4}>
							<span>{quantity.format(value)}</span>
							{position.estimated && (
								<Tooltip title={translate('portfolio.estimatedHint')}>
									<Tag className="!m-0">{translate('portfolio.estimated')}</Tag>
								</Tooltip>
							)}
						</Space>
					),
				},
				{
					title: translate('portfolio.cost'),
					dataIndex: 'costCents',
					align: 'right',
					sorter: (a, b) => compareNullableNumber(a.costCents, b.costCents),
					render: (cents: number | null, position) => (
						<div className="flex flex-col items-end leading-tight">
							<span>{money(cents)}</span>
							<Typography.Text type="secondary" className="text-xs">
								{position.costSource ? translate(`portfolio.costSources.${position.costSource}`) : translate('portfolio.costUnknown')}
							</Typography.Text>
						</div>
					),
				},
				{
					title: translate('portfolio.value'),
					dataIndex: 'valueCents',
					align: 'right',
					defaultSortOrder: 'descend',
					sorter: (a, b) => compareNullableNumber(a.valueCents, b.valueCents),
					render: (_: number | null, position) => valueCell(position),
				},
				{
					title: translate('portfolio.latentGain'),
					dataIndex: 'gainCents',
					align: 'right',
					sorter: (a, b) => compareNullableNumber(a.gainCents, b.gainCents),
					render: (cents: number | null, position) => <GainValue cents={cents} rate={position.gainRate} />,
				},
				{
					title: translate('portfolio.realizedGain'),
					dataIndex: 'realizedGainCents',
					align: 'right',
					sorter: (a, b) => a.realizedGainCents - b.realizedGainCents,
					render: (cents: number) => <GainValue cents={cents} />,
				},
			]}
		/>
	);

	return (
		<Card
			size="small"
			title={translate('portfolio.title')}
			extra={
				<DatePicker
					allowClear={false}
					value={dayjs(day)}
					format="DD/MM/YYYY"
					disabledDate={(current) => current.isAfter(dayjs(), 'day')}
					onChange={(value) => value && setDay(value.format('YYYY-MM-DD'))}
					aria-label={translate('portfolio.date')}
				/>
			}
		>
			<PageState isLoading={isLoading} isError={isError} errorTitle={translate('errors.loading')}>
				{data &&
					(data.accounts.length === 0 ? (
						<Empty description={translate('portfolio.empty')} />
					) : (
						<Space orientation="vertical" size="middle" className="w-full">
							{totals(data.totals)}
							{data.totals.withGainCount < data.totals.heldCount && (
								<Typography.Text type="secondary" className="text-xs">
									{translate('portfolio.coverage', {count: data.totals.withGainCount, total: data.totals.heldCount})}
								</Typography.Text>
							)}
							{!data.marketDataEnabled && <Alert type="info" showIcon title={translate('portfolio.marketDisabled')} />}
							<Table<PortfolioAccountDto>
								size="small"
								rowKey="accountId"
								pagination={false}
								scroll={{x: 'max-content'}}
								dataSource={[...data.accounts]}
								expandable={{expandedRowRender: positionsTable}}
								columns={[
									{
										title: translate('positions.account'),
										dataIndex: 'accountName',
										render: (name: string, account) => (
											<div className="flex flex-col items-start leading-tight">
												<span>{name}</span>
												<Typography.Text type="secondary" className="text-xs">
													{account.institution}
												</Typography.Text>
											</div>
										),
									},
									{
										title: translate('portfolio.value'),
										align: 'right',
										render: (_, account) => money(account.totals.valueCents),
									},
									{
										title: translate('portfolio.cost'),
										align: 'right',
										render: (_, account) => money(account.totals.costCents),
									},
									{
										title: translate('portfolio.latentGain'),
										align: 'right',
										render: (_, account) => <GainValue cents={account.totals.gainCents} rate={account.totals.gainRate} />,
									},
									{
										title: translate('portfolio.realizedGain'),
										align: 'right',
										render: (_, account) => <GainValue cents={account.totals.realizedGainCents} />,
									},
								]}
							/>
							<Typography.Text type="secondary" className="text-xs">
								{translate('portfolio.hint')}
							</Typography.Text>
						</Space>
					))}
			</PageState>
		</Card>
	);
};

export default PortfolioGainsCard;
