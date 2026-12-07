'use client';

import {
	ArrowLeftOutlined,
	EditOutlined,
	ExclamationCircleOutlined,
	StarOutlined,
	SwapOutlined,
} from '@ant-design/icons';
import {useCurrency} from '@core/hooks/useCurrency';
import {useMetric} from '@core/hooks/useMetric';
import type {
	AccountBalancePointDto,
	AccountDetailDto,
	LinkedDocumentDto,
	PositionDto,
	ReceivedGainDto,
	TransactionItemDto,
} from '@core/interfaces/api';
import {isEstimatedAssetClass, type GainKind} from '@core/interfaces/finance';
import AssetSaleModal from '@features/accounts/components/asset-sale-modal';
import ValuationModal from '@features/accounts/components/valuation-modal';
import DocumentSourceTag from '@features/documents/components/document-source-tag';
import {DocumentStatusTag} from '@features/documents/components/document-status-tag';
import {useTranslate} from '@refinedev/core';
import {STATUS_COLORS} from '@theme';
import KpiCard from '@ui/kpi-card';
import {signVisual} from '@ui/metric-tone';
import PageState from '@ui/page-state';
import {compareNullableNumber, compareText} from '@ui/table-sorters';
import TimeSeriesChart from '@ui/time-series-chart';
import TrendValue from '@ui/trend-value';
import {
	Button,
	Card,
	Col,
	Row,
	Segmented,
	Space,
	Table,
	Tabs,
	Tag,
	Tooltip,
	Typography,
} from 'antd';
import Link from 'next/link';
import {useParams} from 'next/navigation';
import {useState, type FunctionComponent} from 'react';

const PERIODS = [6, 12, 24, 36, 60, 0] as const;

/**
 * Page de détail d'un compte : historique du solde, positions détenues, gains reçus, dernières opérations,
 * TRI et documents sources.
 */
const AccountShowPage: FunctionComponent = () => {
	const translate = useTranslate();
	const {money, moneyShort, percent, date} = useCurrency();
	const id = String(useParams<{id: string}>().id ?? '');
	const [months, setMonths] = useState<number>(0);
	const [editing, setEditing] = useState(false);
	const [selling, setSelling] = useState(false);
	const {data, isLoading, isError, refetch} = useMetric<AccountDetailDto>(
		'metrics/account-detail',
		{id, months}
	);
	const quantityFormat = new Intl.NumberFormat(undefined, {maximumFractionDigits: 6});

	const account = data?.account;
	const assetSummary = data?.assetSummary ?? null;
	const balanceVisual = signVisual(account?.balanceCents ?? null, {zeroTone: 'warning'});
	const assetGainVisual = signVisual(assetSummary?.gainCents ?? null);
	const yieldVisual = signVisual(account?.simpleYield ?? null);
	const xirrVisual = signVisual(account?.xirr ?? null);

	return (
		<Space orientation="vertical" size="middle" className="w-full">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<Space wrap>
					<Link href="/accounts">
						<Button icon={<ArrowLeftOutlined />}>
							{translate('accounts.detail.back')}
						</Button>
					</Link>
					{account && (
						<div className="flex flex-col">
							<Space size={6} wrap>
								<Typography.Title level={3} className="!m-0">
									{account.name}
								</Typography.Title>
								{account.bestOfClass && (
									<Tooltip title={translate('accounts.bestOfClassHint')}>
										<Tag color="success" icon={<StarOutlined />}>
											{translate('accounts.bestOfClass')}
										</Tag>
									</Tooltip>
								)}
								{isEstimatedAssetClass(account.assetClass) && (
									<Tooltip title={translate('accounts.estimatedHint')}>
										<Tag
											color={STATUS_COLORS.warning}
											icon={<ExclamationCircleOutlined />}
										>
											{translate('accounts.estimatedTag')}
										</Tag>
									</Tooltip>
								)}
							</Space>
							<Space size={6} wrap className="mt-1">
								<Typography.Text type="secondary">
									{account.institution}
								</Typography.Text>
								<Link href={`/patrimony/${account.assetClass}`}>
									<Tag className="!m-0">
										{translate(`assetClasses.${account.assetClass}`)}
									</Tag>
								</Link>
								<Tag className="!m-0">
									{translate(`envelopes.${account.envelope}`)}
								</Tag>
								{account.currency !== 'EUR' && (
									<Tag className="!m-0">{account.currency}</Tag>
								)}
								{data?.annualRate !== null && data?.annualRate !== undefined && (
									<Tag color="blue" className="!m-0">
										{translate('accounts.detail.annualRateTag', {
											rate: percent(data.annualRate, 2),
										})}
									</Tag>
								)}
								{data?.iban && (
									<Typography.Text type="secondary" className="text-xs">
										{data.iban}
									</Typography.Text>
								)}
							</Space>
						</div>
					)}
				</Space>
				<Space wrap>
					<Segmented<number>
						value={months}
						onChange={setMonths}
						options={PERIODS.map((period) => ({
							value: period,
							label:
								period === 0
									? translate('accounts.periodMax')
									: translate('common.months', {count: period}),
						}))}
					/>
					{account && (
						<Button icon={<EditOutlined />} onClick={() => setEditing(true)}>
							{translate('accounts.valuation')}
						</Button>
					)}
					{account && account.envelope === 'bien' && data?.active && (
						<Button icon={<SwapOutlined />} onClick={() => setSelling(true)}>
							{translate('accounts.assets.sellButton')}
						</Button>
					)}
				</Space>
			</div>

			<PageState
				isLoading={isLoading}
				isError={isError}
				errorTitle={translate('errors.loading')}
			>
				{data && account && (
					<Space orientation="vertical" size="middle" className="w-full">
						<Row gutter={[16, 16]}>
							<Col xs={24} sm={12} xl={6}>
								<KpiCard
									title={translate('accounts.balance')}
									value={money(account.balanceCents)}
									tone={balanceVisual.tone}
									hint={
										account.balanceDate
											? translate('accounts.balanceSource', {
													date: date(account.balanceDate),
													source: account.balanceSource ?? '—',
												})
											: undefined
									}
								/>
							</Col>
							<Col xs={24} sm={12} xl={6}>
								<KpiCard
									title={translate('accounts.detail.gainsTotal')}
									value={money(data.gainsTotalCents)}
									tone={data.gainsTotalCents > 0 ? 'good' : 'neutral'}
									trend={data.gainsTotalCents > 0 ? 'up' : 'none'}
									hint={translate('gains.count', {count: data.gains.length})}
								/>
							</Col>
							<Col xs={24} sm={12} xl={6}>
								<KpiCard
									title={translate('accounts.xirr')}
									value={percent(account.xirr ?? account.simpleYield, 2)}
									tone={
										account.xirr !== null ? xirrVisual.tone : yieldVisual.tone
									}
									trend={
										account.xirr !== null
											? xirrVisual.trend
											: yieldVisual.trend
									}
									hint={
										account.xirr === null && account.yieldYear !== null
											? translate('accounts.yieldYear', {
													year: account.yieldYear,
												})
											: translate('accounts.classPrefix', {
													value: percent(account.classGrossReturn, 2),
												})
									}
								/>
							</Col>
							<Col xs={24} sm={12} xl={6}>
								<KpiCard
									title={translate('accounts.simpleYield')}
									value={percent(account.simpleYield, 2)}
									tone={yieldVisual.tone}
									trend={yieldVisual.trend}
									hint={translate('accounts.detail.averageBalance', {
										value: money(account.averageBalanceCents),
									})}
								/>
							</Col>
						</Row>

						{assetSummary && (
							<Row gutter={[16, 16]}>
								<Col xs={24} sm={8}>
									<KpiCard
										title={translate('accounts.assets.acquisitionCost')}
										value={money(assetSummary.acquisitionCents)}
										tone="neutral"
									/>
								</Col>
								<Col xs={24} sm={8}>
									<KpiCard
										title={translate(
											assetSummary.sold
												? 'accounts.assets.saleProceeds'
												: 'accounts.assets.currentEstimate'
										)}
										value={money(
											assetSummary.sold
												? assetSummary.proceedsCents
												: account.balanceCents
										)}
										tone="neutral"
									/>
								</Col>
								<Col xs={24} sm={8}>
									<KpiCard
										title={translate('accounts.assets.realizedOrLatentGain')}
										value={money(assetSummary.gainCents)}
										tone={assetGainVisual.tone}
									/>
								</Col>
							</Row>
						)}

						<Card size="small" title={translate('accounts.detail.balanceHistory')}>
							<TimeSeriesChart
								data={data.balanceHistory.map((point) => ({
									period: date(point.date),
									value: point.valueCents / 100,
								}))}
								format={(value) => moneyShort(value * 100)}
								height={260}
								emptyText={translate('accounts.detail.emptyBalances')}
							/>
						</Card>

						{data.positions.length > 0 && (
							<Card size="small" title={translate('accounts.detail.positions')}>
								<Table<PositionDto>
									size="small"
									rowKey="instrumentId"
									pagination={false}
									scroll={{x: 'max-content'}}
									dataSource={[...data.positions]}
									columns={[
										{
											title: translate('positions.name'),
											dataIndex: 'name',
											sorter: (a, b) => compareText(a.name, b.name),
											render: (name: string, row) => (
												<div className="flex flex-col leading-tight">
													<Typography.Text>{name}</Typography.Text>
													{(row.isin || row.symbol) && (
														<Typography.Text
															type="secondary"
															className="text-xs"
														>
															{row.isin ?? row.symbol}
														</Typography.Text>
													)}
												</div>
											),
										},
										{
											title: translate('positions.quantity'),
											dataIndex: 'quantity',
											align: 'right',
											render: (value: number) => quantityFormat.format(value),
										},
										{
											title: translate('positions.currentValue'),
											key: 'value',
											align: 'right',
											defaultSortOrder: 'descend',
											sorter: (a, b) =>
												(a.marketValueCents ?? a.documentValueCents) -
												(b.marketValueCents ?? b.documentValueCents),
											render: (_, row) =>
												money(row.marketValueCents ?? row.documentValueCents),
										},
										{
											title: translate('positions.gain'),
											dataIndex: 'gainCents',
											align: 'right',
											sorter: (a, b) =>
												compareNullableNumber(a.gainCents, b.gainCents),
											render: (cents: number | null, row) => {
												const visual = signVisual(cents);
												const text =
													cents === null
														? money(null)
														: row.gainRate === null
															? money(cents)
															: `${money(cents)} (${percent(row.gainRate)})`;
												return (
													<TrendValue
														value={text}
														tone={visual.tone}
														trend={visual.trend}
													/>
												);
											},
										},
										{
											title: translate('positions.treemap.metricDaily'),
											dataIndex: 'dailyChangeRate',
											align: 'right',
											sorter: (a, b) =>
												compareNullableNumber(
													a.dailyChangeRate,
													b.dailyChangeRate
												),
											render: (rate: number | null) => {
												const visual = signVisual(rate);
												return (
													<TrendValue
														value={percent(rate, 2)}
														tone={visual.tone}
														trend={visual.trend}
													/>
												);
											},
										},
									]}
								/>
							</Card>
						)}

						<Card size="small">
							<Tabs
								items={[
									{
										key: 'transactions',
										label: translate('accounts.detail.transactionsTab', {
											count: data.transactionCount,
										}),
										children: (
											<Table<TransactionItemDto>
												size="small"
												rowKey="id"
												scroll={{x: 'max-content'}}
												pagination={{pageSize: 20, hideOnSinglePage: true}}
												dataSource={[...data.transactions]}
												locale={{
													emptyText: translate(
														'accounts.detail.emptyTransactions'
													),
												}}
												columns={[
													{
														title: translate('transactions.date'),
														dataIndex: 'date',
														render: (value: string) => date(value),
													},
													{
														title: translate('transactions.label'),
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
													{
														title: translate('transactions.category'),
														dataIndex: 'categoryName',
														render: (name: string | null) =>
															name ??
															translate('transactions.uncategorized'),
													},
													{
														title: translate('transactions.type'),
														dataIndex: 'type',
														render: (type: string) => (
															<Tag>
																{translate(
																	`transactions.types.${type}`
																)}
															</Tag>
														),
													},
													{
														title: translate('transactions.origin'),
														key: 'origin',
														render: (_, row) =>
															row.document ? (
																<DocumentSourceTag
																	document={row.document}
																/>
															) : (
																<Tag>
																	{translate(
																		'transactions.originManualBadge'
																	)}
																</Tag>
															),
													},
													{
														title: translate('transactions.amount'),
														dataIndex: 'amountCents',
														align: 'right',
														render: (cents: number) => {
															const visual = signVisual(cents, {
																zeroTone: 'warning',
															});
															return (
																<TrendValue
																	value={money(cents)}
																	tone={visual.tone}
																	trend={visual.trend}
																	strong
																/>
															);
														},
													},
												]}
											/>
										),
									},
									{
										key: 'gains',
										label: translate('accounts.detail.gainsTab', {
											count: data.gains.length,
										}),
										children: (
											<Table<ReceivedGainDto>
												size="small"
												rowKey="id"
												scroll={{x: 'max-content'}}
												pagination={{pageSize: 20, hideOnSinglePage: true}}
												dataSource={[...data.gains]}
												locale={{
													emptyText: translate(
														'accounts.detail.emptyGains'
													),
												}}
												columns={[
													{
														title: translate('gains.date'),
														dataIndex: 'date',
														render: (value: string) => date(value),
													},
													{
														title: translate('gains.kind'),
														dataIndex: 'kind',
														render: (kind: GainKind) => (
															<Tag>
																{translate(`gains.kinds.${kind}`)}
															</Tag>
														),
													},
													{
														title: translate('gains.label'),
														dataIndex: 'label',
														ellipsis: true,
													},
													{
														title: translate('gains.amount'),
														dataIndex: 'amountCents',
														align: 'right',
														render: (cents: number) => (
															<TrendValue
																value={money(cents)}
																tone="good"
																trend="up"
																strong
															/>
														),
													},
												]}
											/>
										),
									},
									{
										key: 'balances',
										label: translate('accounts.detail.balancesTab', {
											count: data.statementBalances.length,
										}),
										children: (
											<Table<AccountBalancePointDto>
												size="small"
												rowKey="date"
												scroll={{x: 'max-content'}}
												pagination={{pageSize: 20, hideOnSinglePage: true}}
												dataSource={[...data.statementBalances]}
												locale={{
													emptyText: translate(
														'accounts.detail.emptyBalances'
													),
												}}
												columns={[
													{
														title: translate('accounts.valuationDate'),
														dataIndex: 'date',
														render: (value: string) => date(value),
													},
													{
														title: translate('accounts.balance'),
														dataIndex: 'valueCents',
														align: 'right',
														render: (cents: number) => (
															<Typography.Text strong>
																{money(cents)}
															</Typography.Text>
														),
													},
													{
														title: translate('transactions.origin'),
														key: 'source',
														render: (_, row) =>
															row.document ? (
																<DocumentSourceTag
																	document={row.document}
																/>
															) : (
																<Tag>{row.source}</Tag>
															),
													},
												]}
											/>
										),
									},
									{
										key: 'documents',
										label: translate('accounts.detail.documentsTab', {
											count: data.documents.length,
										}),
										children: (
											<Table<LinkedDocumentDto>
												size="small"
												rowKey="id"
												scroll={{x: 'max-content'}}
												pagination={{pageSize: 20, hideOnSinglePage: true}}
												dataSource={[...data.documents]}
												locale={{
													emptyText: translate(
														'accounts.detail.emptyDocuments'
													),
												}}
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
															<Tag>
																{translate(
																	`documents.types.${type}`
																)}
															</Tag>
														),
													},
													{
														title: translate('documents.period'),
														key: 'period',
														render: (_, row) =>
															row.periodStart && row.periodEnd
																? `${date(row.periodStart)} — ${date(row.periodEnd)}`
																: row.periodEnd
																	? date(row.periodEnd)
																	: '—',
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
										),
									},
								]}
							/>
						</Card>
					</Space>
				)}
			</PageState>

			<ValuationModal
				account={editing ? (account ?? null) : null}
				onClose={() => setEditing(false)}
				onSaved={refetch}
			/>
			<AssetSaleModal
				account={account ?? null}
				open={selling}
				onClose={() => setSelling(false)}
				onSaved={refetch}
			/>
		</Space>
	);
};

export default AccountShowPage;
