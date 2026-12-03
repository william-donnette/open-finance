'use client';

import {DeleteOutlined, EditOutlined, FileExcelOutlined, ImportOutlined, PlusOutlined, TagOutlined} from '@ant-design/icons';
import {useCurrency} from '@core/hooks/useCurrency';
import {useMetric} from '@core/hooks/useMetric';
import type {TransactionItemDto, TransactionsViewDto} from '@core/interfaces/api';
import {TRANSACTION_TYPES} from '@core/interfaces/finance';
import CategoryCreateModal from '@features/settings/components/category-create-modal';
import {useDelete, useList, useTranslate, useUpdate} from '@refinedev/core';
import KpiCard from '@ui/kpi-card';
import {signVisual} from '@ui/metric-tone';
import PageState from '@ui/page-state';
import PieDistributionChart, {type PieSliceItem} from '@ui/pie-distribution-chart';
import {compareText} from '@ui/table-sorters';
import TrendValue from '@ui/trend-value';
import {Button, Card, Col, Empty, Input, Popconfirm, Row, Select, Space, Table, Tag, Tooltip, Typography} from 'antd';
import Link from 'next/link';
import {useState, type FunctionComponent} from 'react';

interface SimpleAccount {
	id: number;
	name: string;
}

interface SimpleCategory {
	id: number;
	name: string;
}

/**
 * Journal des transactions manuelles et importées, avec répartition visuelle des dépenses
 * par catégorie et accès direct à la page de saisie continue.
 */
const TransactionsPage: FunctionComponent = () => {
	const translate = useTranslate();
	const {money, moneyShort, percent, date} = useCurrency();
	const [accountId, setAccountId] = useState<number | undefined>(undefined);
	const [search, setSearch] = useState('');
	const [creatingCategory, setCreatingCategory] = useState(false);

	const queryParams: Record<string, string | number> = {origin: 'all', limit: 200};
	if (accountId !== undefined) {
		queryParams.accountId = accountId;
	}
	if (search.trim()) {
		queryParams.search = search.trim();
	}

	const feed = useMetric<TransactionsViewDto>('transactions-view', queryParams);
	const accountsQuery = useList<SimpleAccount>({resource: 'accounts', pagination: {mode: 'off'}});
	const categoriesQuery = useList<SimpleCategory>({resource: 'categories', pagination: {mode: 'off'}});
	const {mutate: updateTx} = useUpdate();
	const {mutate: deleteTx} = useDelete();

	const accountOptions = accountsQuery.result.data ?? [];
	const categoryOptions = categoriesQuery.result.data ?? [];

	const renderOriginBadge = (row: TransactionItemDto) => {
		const tooltip = translate('transactions.sourceDetail', {source: row.source, date: date(row.importedAt)});
		if (row.source === 'import:maybe' || row.source === 'api:maybe') {
			return (
				<Tooltip title={tooltip}>
					<Tag color="default" icon={<ImportOutlined />}>
						{translate('transactions.originMaybeBadge')}
					</Tag>
				</Tooltip>
			);
		}
		if (row.source.startsWith('excel:')) {
			return (
				<Tooltip title={tooltip}>
					<Tag color="default" icon={<FileExcelOutlined />}>
						{translate('transactions.originExcelBadge')}
					</Tag>
				</Tooltip>
			);
		}
		return (
			<Tooltip title={tooltip}>
				<Tag color="default" icon={<EditOutlined />}>
					{translate('transactions.originManualBadge')}
				</Tag>
			</Tooltip>
		);
	};

	const data = feed.data;
	const items = data?.items ?? [];

	let inflowsCents = 0;
	let outflowsCents = 0;
	const expenseByCategory = new Map<string, number>();
	for (const item of items) {
		if (item.type === 'virement_interne') {
			continue;
		}
		if (item.amountCents > 0) {
			inflowsCents += item.amountCents;
		} else if (item.amountCents < 0) {
			const abs = Math.abs(item.amountCents);
			outflowsCents += abs;
			if (item.type === 'depense' || item.type === 'frais') {
				const label = item.categoryName ?? translate('transactions.uncategorized');
				expenseByCategory.set(label, (expenseByCategory.get(label) ?? 0) + abs);
			}
		}
	}
	const netCents = inflowsCents - outflowsCents || 0;
	const netVisual = signVisual(netCents, {zeroTone: 'warning'});
	const expenseSlices: Array<PieSliceItem> = [...expenseByCategory.entries()].map(([label, cents]) => ({
		key: label,
		label,
		value: cents / 100,
	}));

	return (
		<Space orientation="vertical" size="middle" className="w-full">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<Typography.Title level={3} className="!m-0">
					{translate('transactions.title')}
				</Typography.Title>
				<Space wrap>
					<Button icon={<TagOutlined />} onClick={() => setCreatingCategory(true)}>
						{translate('categories.createButton')}
					</Button>
					<Link href="/transactions/create">
						<Button type="primary" icon={<PlusOutlined />}>
							{translate('transactions.createButton')}
						</Button>
					</Link>
				</Space>
			</div>

			{items.length > 0 && (
				<Row gutter={[16, 16]}>
					<Col xs={24} xl={10}>
						<Row gutter={[12, 12]}>
							<Col xs={24} sm={8} xl={24}>
								<KpiCard
									title={translate('transactions.summaryInflows')}
									value={money(inflowsCents)}
									tone={inflowsCents > 0 ? 'good' : 'warning'}
									trend={inflowsCents > 0 ? 'up' : 'none'}
								/>
							</Col>
							<Col xs={24} sm={8} xl={24}>
								<KpiCard
									title={translate('transactions.summaryOutflows')}
									value={money(outflowsCents)}
									tone={outflowsCents > 0 ? 'critical' : 'good'}
									trend={outflowsCents > 0 ? 'down' : 'none'}
								/>
							</Col>
							<Col xs={24} sm={8} xl={24}>
								<KpiCard
									title={translate('transactions.summaryNet')}
									value={money(netCents)}
									tone={netVisual.tone}
									trend={netVisual.trend}
								/>
							</Col>
						</Row>
					</Col>
					<Col xs={24} xl={14}>
						<Card size="small" title={translate('transactions.expensesByCategory')} className="h-full">
							<PieDistributionChart
								items={expenseSlices}
								formatValue={(euros) => moneyShort(euros * 100)}
								formatShare={(share) => percent(share, 0)}
								height={230}
								emptyText={translate('transactions.noExpensesPie')}
							/>
						</Card>
					</Col>
				</Row>
			)}

			<Card size="small">
				<div className="mb-3 flex flex-wrap items-center justify-between gap-2">
					<Typography.Text type="secondary">
						{translate('transactions.countLabel', {count: data?.total ?? 0})}
					</Typography.Text>
					<Space wrap>
						<Select
							allowClear
							className="min-w-48"
							placeholder={translate('transactions.allAccounts')}
							value={accountId}
							onChange={setAccountId}
							options={accountOptions.map((acc) => ({value: acc.id, label: acc.name}))}
						/>
						<Input.Search
							allowClear
							placeholder={translate('transactions.searchPlaceholder')}
							value={search}
							onChange={(event) => setSearch(event.target.value)}
							style={{width: 220}}
						/>
					</Space>
				</div>

				<PageState isLoading={feed.isLoading} isError={feed.isError} errorTitle={translate('errors.loading')}>
					{data && data.items.length === 0 ? (
						<Empty description={translate('transactions.empty')}>
							<Link href={accountOptions.length === 0 ? '/accounts' : '/transactions/create'}>
								<Button type="primary" icon={<PlusOutlined />}>
									{translate(accountOptions.length === 0 ? 'accounts.createButton' : 'transactions.createButton')}
								</Button>
							</Link>
						</Empty>
					) : (
						<Table<TransactionItemDto>
							size="small"
							rowKey="id"
							scroll={{x: 'max-content'}}
							pagination={{pageSize: 25, hideOnSinglePage: true}}
							dataSource={data ? [...data.items] : []}
							columns={[
								{
									title: translate('transactions.date'),
									dataIndex: 'date',
									defaultSortOrder: 'descend',
									sorter: (a, b) => compareText(a.date, b.date),
									render: (value: string) => date(value),
								},
								{
									title: translate('transactions.account'),
									dataIndex: 'accountName',
									sorter: (a, b) => compareText(a.accountName, b.accountName),
								},
								{
									title: translate('transactions.label'),
									dataIndex: 'label',
									sorter: (a, b) => compareText(a.label, b.label),
									render: (label: string, row) => (
										<Space size={4}>
											<span>{label}</span>
											{row.quarantined && <Tag color="warning">{translate('transactions.quarantined')}</Tag>}
										</Space>
									),
								},
								{
									title: translate('transactions.category'),
									key: 'category',
									sorter: (a, b) => compareText(a.categoryName, b.categoryName),
									render: (_, row) => (
										<Select
											size="small"
											allowClear
											className="min-w-40"
											value={row.categoryId ?? undefined}
											placeholder={translate('transactions.uncategorized')}
											options={categoryOptions.map((cat) => ({value: cat.id, label: cat.name}))}
											onChange={(next) =>
												updateTx(
													{resource: 'transactions', id: row.id, values: {categoryId: next ?? null}, successNotification: false},
													{onSuccess: feed.refetch}
												)
											}
										/>
									),
								},
								{
									title: translate('transactions.type'),
									dataIndex: 'type',
									sorter: (a, b) => compareText(translate(`transactions.types.${a.type}`, a.type), translate(`transactions.types.${b.type}`, b.type)),
									filters: TRANSACTION_TYPES.map((type) => ({text: translate(`transactions.types.${type}`), value: type})),
									onFilter: (value, row) => row.type === value,
									render: (type: string) => <Tag>{translate(`transactions.types.${type}`, type)}</Tag>,
								},
								{
									title: translate('transactions.origin'),
									key: 'origin',
									sorter: (a, b) => compareText(a.source, b.source),
									render: (_, row) => renderOriginBadge(row),
								},
								{
									title: translate('transactions.amount'),
									dataIndex: 'amountCents',
									align: 'right',
									sorter: (a, b) => a.amountCents - b.amountCents,
									render: (cents: number) => {
										const visual = signVisual(cents, {zeroTone: 'warning'});
										return <TrendValue value={money(cents)} tone={visual.tone} trend={visual.trend} strong />;
									},
								},
								{
									title: '',
									key: 'actions',
									render: (_, row) => (
										<Popconfirm
											title={translate('transactions.deleteConfirm')}
											okText={translate('buttons.delete')}
											cancelText={translate('buttons.cancel')}
											onConfirm={() => deleteTx({resource: 'transactions', id: row.id}, {onSuccess: feed.refetch})}
										>
											<Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label={translate('buttons.delete')} />
										</Popconfirm>
									),
								},
							]}
						/>
					)}
				</PageState>
			</Card>

			<CategoryCreateModal
				open={creatingCategory}
				onClose={() => setCreatingCategory(false)}
				onCreated={() => void categoriesQuery.query.refetch()}
			/>
		</Space>
	);
};

export default TransactionsPage;
