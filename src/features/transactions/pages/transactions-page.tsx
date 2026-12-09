'use client';

import {
	AppstoreAddOutlined,
	BankOutlined,
	ClockCircleOutlined,
	DeleteOutlined,
	EditOutlined,
	FlagOutlined,
	GiftOutlined,
	LockOutlined,
	PlusOutlined,
	RiseOutlined,
	ShoppingOutlined,
	SwapOutlined,
	SyncOutlined,
	TagOutlined,
	UserOutlined,
} from '@ant-design/icons';
import {useCurrency} from '@core/hooks/useCurrency';
import {useMetric} from '@core/hooks/useMetric';
import type {
	GoalsDto,
	TransactionItemDto,
	TransactionsViewDto,
	UpcomingRecurringTransactionDto,
} from '@core/interfaces/api';
import {
	BUDGET_ROLES,
	CATEGORY_GROUPS,
	GOAL_LINKABLE_TRANSACTION_TYPES,
	PATRIMONY_INCOME_CATEGORY,
	PATRIMONY_INCOME_TYPES,
	TRANSACTION_TYPES,
	TRANSACTION_TYPES_WITHOUT_CATEGORY,
	type BudgetRole,
	type TransactionType,
} from '@core/interfaces/finance';
import DocumentSourceTag from '@features/documents/components/document-source-tag';
import CategoryCreateModal from '@features/settings/components/category-create-modal';
import AssetPurchaseModal from '@features/transactions/components/asset-purchase-modal';
import GoalLinkModal from '@features/transactions/components/goal-link-modal';
import {useDelete, useList, useTranslate, useUpdate} from '@refinedev/core';
import KpiCard from '@ui/kpi-card';
import {signVisual} from '@ui/metric-tone';
import PageState from '@ui/page-state';
import PieDistributionChart, {type PieSliceItem} from '@ui/pie-distribution-chart';
import TrendValue from '@ui/trend-value';
import {
	Button,
	Card,
	Checkbox,
	Col,
	Empty,
	Input,
	Popconfirm,
	Row,
	Segmented,
	Select,
	Space,
	Table,
	Tag,
	Tooltip,
	Typography,
	type TableProps,
} from 'antd';
import Link from 'next/link';
import {useState, type FunctionComponent, type ReactNode} from 'react';

interface SimpleAccount {
	id: number;
	name: string;
	envelope?: string;
}

interface SimpleCategory {
	id: number;
	name: string;
	group: string;
}

type SortField = 'date' | 'account' | 'label' | 'category' | 'type' | 'amount';
type TransactionsTableRow =
	| (TransactionItemDto & {readonly upcoming?: false})
	| (UpcomingRecurringTransactionDto & {readonly upcoming: true});

/** Icône et couleur de chaque rôle budgétaire (toujours accompagnées du libellé). */
const ROLE_STYLE: Readonly<Record<BudgetRole, {icon: ReactNode; color: string}>> = {
	revenu: {icon: <RiseOutlined />, color: 'green'},
	gain: {icon: <GiftOutlined />, color: 'cyan'},
	depense: {icon: <ShoppingOutlined />, color: 'volcano'},
	epargne: {icon: <BankOutlined />, color: 'blue'},
	virement: {icon: <SwapOutlined />, color: 'default'},
};

const COLUMN_SORT_FIELD: Readonly<Record<string, SortField>> = {
	date: 'date',
	accountName: 'account',
	label: 'label',
	category: 'category',
	type: 'type',
	amountCents: 'amount',
};

/**
 * Journal complet des transactions manuelles et importées avec pagination, tri et filtrage côté serveur,
 * répartition visuelle des dépenses sur toute la sélection et suivi d'achat de bien.
 */
const TransactionsPage: FunctionComponent<{readonly initialGoalId?: number}> = ({
	initialGoalId,
}) => {
	const translate = useTranslate();
	const {money, moneyShort, percent, date} = useCurrency();
	const [accountId, setAccountId] = useState<number | undefined>(undefined);
	const [goalId, setGoalId] = useState<number | undefined>(initialGoalId);
	const [search, setSearch] = useState('');
	const [page, setPage] = useState(1);
	const [pageSize, setPageSize] = useState(25);
	const [sortField, setSortField] = useState<SortField>('date');
	const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
	const [typeFilters, setTypeFilters] = useState<Array<TransactionType>>([]);
	const [roleFilters, setRoleFilters] = useState<Array<BudgetRole>>([]);
	const [creatingCategory, setCreatingCategory] = useState(false);
	const [assetTx, setAssetTx] = useState<TransactionItemDto | null>(null);
	const [goalTx, setGoalTx] = useState<TransactionItemDto | null>(null);
	const [chartView, setChartView] = useState<'breakdown' | 'categories'>('breakdown');
	const [breakdownUnit, setBreakdownUnit] = useState<'amount' | 'count'>('amount');
	const [includeTransfers, setIncludeTransfers] = useState(false);

	const queryParams: Record<string, string | number> = {
		origin: 'all',
		limit: pageSize,
		offset: (page - 1) * pageSize,
		sortField,
		sortOrder,
	};
	if (accountId !== undefined) {
		queryParams.accountId = accountId;
	}
	if (goalId !== undefined) {
		queryParams.goalId = goalId;
	}
	if (search.trim()) {
		queryParams.search = search.trim();
	}
	if (typeFilters.length > 0) {
		queryParams.types = typeFilters.join(',');
	}
	if (roleFilters.length > 0) {
		queryParams.budgetRoles = roleFilters.join(',');
	}

	const feed = useMetric<TransactionsViewDto>('transactions-view', queryParams);
	const accountsQuery = useList<SimpleAccount>({resource: 'accounts', pagination: {mode: 'off'}});
	const categoriesQuery = useList<SimpleCategory>({
		resource: 'categories',
		pagination: {mode: 'off'},
	});
	const goalsQuery = useMetric<GoalsDto>('metrics/goals');
	const {mutate: updateTx} = useUpdate();
	const {mutate: deleteTx} = useDelete();

	const accountOptions = accountsQuery.result.data ?? [];
	const categoryOptions = categoriesQuery.result.data ?? [];
	const goalOptions = goalsQuery.data?.goals ?? [];
	const linkableGoals = goalOptions.filter((g) => g.status !== 'passe' || g.id === goalTx?.goalId);

	const renderOriginBadge = (row: TransactionItemDto) => {
		const tooltip = translate('transactions.sourceDetail', {
			source: row.source,
			date: date(row.importedAt),
		});
		if (row.document) {
			return <DocumentSourceTag document={row.document} />;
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
	const upcomingRows: Array<TransactionsTableRow> =
		page === 1
			? (data?.upcomingRecurring ?? []).map((item) => ({...item, upcoming: true as const}))
			: [];
	const tableRows: Array<TransactionsTableRow> = [...upcomingRows, ...items];
	const total = data?.total ?? 0;

	const categorySelectOptions = CATEGORY_GROUPS.map((group) => ({
		label: translate(`categoryGroups.${group}`),
		options: categoryOptions
			.filter((cat) => cat.group === group)
			.map((cat) => ({value: cat.id, label: cat.name})),
	})).filter((group) => group.options.length > 0);
	const save = (
		id: number,
		values: {categoryId?: number | null; goalId?: number | null; type?: TransactionType}
	) =>
		updateTx(
			{resource: 'transactions', id, values, successNotification: false},
			{
				onSuccess: () => {
					feed.refetch();
					goalsQuery.refetch();
				},
			}
		);

	const inflowsCents = data?.inflowsCents ?? 0;
	const outflowsCents = data?.outflowsCents ?? 0;
	const netCents = inflowsCents - outflowsCents || 0;
	const netVisual = signVisual(netCents, {zeroTone: 'warning'});
	const expenseSlices: Array<PieSliceItem> = (data?.expensesByCategory ?? []).map((entry) => {
		const label = entry.name ?? translate('transactions.uncategorized');
		return {key: label, label, value: entry.amountCents / 100};
	});
	const breakdownSlices: Array<PieSliceItem> = (data?.breakdown ?? [])
		.filter((entry) => includeTransfers || entry.key !== 'virement')
		.map((entry) => ({
			key: entry.key,
			label: translate(`transactions.breakdownLabels.${entry.key}`),
			value: breakdownUnit === 'amount' ? entry.amountCents / 100 : entry.count,
		}));

	const handleTableChange: TableProps<TransactionsTableRow>['onChange'] = (
		pagination,
		filters,
		sorter
	) => {
		const nextTypes = ((filters.type ?? []) as Array<string>).filter(
			(value): value is TransactionType =>
				(TRANSACTION_TYPES as ReadonlyArray<string>).includes(value)
		);
		const nextRoles = ((filters.budgetRole ?? []) as Array<string>).filter(
			(value): value is BudgetRole =>
				(BUDGET_ROLES as ReadonlyArray<string>).includes(value)
		);
		const filtersChanged =
			nextTypes.join(',') !== typeFilters.join(',') ||
			nextRoles.join(',') !== roleFilters.join(',');
		if (filtersChanged) {
			setTypeFilters(nextTypes);
			setRoleFilters(nextRoles);
		}

		const activeSorter = Array.isArray(sorter) ? sorter[0] : sorter;
		const key = String(activeSorter?.columnKey ?? activeSorter?.field ?? '');
		const mappedField = activeSorter?.order ? (COLUMN_SORT_FIELD[key] ?? 'date') : 'date';
		const mappedOrder: 'asc' | 'desc' = activeSorter?.order === 'ascend' ? 'asc' : 'desc';
		const sortChanged = mappedField !== sortField || mappedOrder !== sortOrder;
		if (sortChanged) {
			setSortField(mappedField);
			setSortOrder(mappedOrder);
		}

		const nextSize = pagination.pageSize ?? pageSize;
		const sizeChanged = nextSize !== pageSize;
		if (sizeChanged) {
			setPageSize(nextSize);
		}
		if (filtersChanged || sortChanged || sizeChanged) {
			setPage(1);
		} else {
			setPage(pagination.current ?? 1);
		}
	};

	const columnSortOrder = (field: SortField) =>
		sortField === field ? (sortOrder === 'asc' ? 'ascend' : 'descend') : null;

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

			{total > 0 && (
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
						<Card
							size="small"
							title={translate(
								chartView === 'breakdown'
									? 'transactions.breakdownTitle'
									: 'transactions.expensesByCategory'
							)}
							extra={
								<Space size={8} wrap>
									{chartView === 'breakdown' && (
										<>
											<Checkbox
												checked={includeTransfers}
												onChange={(event) => setIncludeTransfers(event.target.checked)}
											>
												{translate('transactions.breakdownIncludeTransfers')}
											</Checkbox>
											<Segmented<'amount' | 'count'>
												size="small"
												value={breakdownUnit}
												onChange={setBreakdownUnit}
												options={[
													{value: 'amount', label: translate('transactions.breakdownUnit.amount')},
													{value: 'count', label: translate('transactions.breakdownUnit.count')},
												]}
											/>
										</>
									)}
									<Segmented<'breakdown' | 'categories'>
										size="small"
										value={chartView}
										onChange={setChartView}
										options={[
											{value: 'breakdown', label: translate('transactions.breakdownMode.breakdown')},
											{value: 'categories', label: translate('transactions.breakdownMode.categories')},
										]}
									/>
								</Space>
							}
							className="h-full"
						>
							{chartView === 'breakdown' ? (
								<PieDistributionChart
									items={breakdownSlices}
									formatValue={(val) =>
										breakdownUnit === 'amount'
											? moneyShort(val * 100)
											: translate('transactions.breakdownCountValue', {count: Math.round(val)})
									}
									formatShare={(share) => percent(share, 0)}
									height={230}
									emptyText={translate('transactions.breakdownEmpty')}
								/>
							) : (
								<PieDistributionChart
									items={expenseSlices}
									formatValue={(euros) => moneyShort(euros * 100)}
									formatShare={(share) => percent(share, 0)}
									height={230}
									emptyText={translate('transactions.noExpensesPie')}
								/>
							)}
						</Card>
					</Col>
				</Row>
			)}

			<Card size="small">
				<div className="mb-3 flex flex-wrap items-center justify-between gap-2">
					<Typography.Text type="secondary">
						{translate('transactions.countLabel', {count: total})}
					</Typography.Text>
					<Space wrap>
						<Select
							allowClear
							className="min-w-48"
							placeholder={translate('transactions.allAccounts')}
							value={accountId}
							onChange={(value) => {
								setAccountId(value);
								setPage(1);
							}}
							options={accountOptions.map((acc) => ({
								value: acc.id,
								label: acc.name,
							}))}
						/>
						<Select
							allowClear
							showSearch
							optionFilterProp="label"
							className="min-w-48"
							placeholder={translate('transactions.allGoals')}
							value={goalId}
							onChange={(value) => {
								setGoalId(value);
								setPage(1);
							}}
							options={goalOptions.map((g) => ({
								value: g.id,
								label: g.name,
							}))}
						/>
						<Input.Search
							allowClear
							placeholder={translate('transactions.searchPlaceholder')}
							value={search}
							onChange={(event) => {
								setSearch(event.target.value);
								setPage(1);
							}}
							style={{width: 220}}
						/>
					</Space>
				</div>

				<PageState
					isLoading={feed.isLoading}
					isError={feed.isError}
					errorTitle={translate('errors.loading')}
				>
					{data && total === 0 && tableRows.length === 0 ? (
						<Empty description={translate('transactions.empty')}>
							<Link
								href={
									accountOptions.length === 0
										? '/accounts'
										: '/transactions/create'
								}
							>
								<Button type="primary" icon={<PlusOutlined />}>
									{translate(
										accountOptions.length === 0
											? 'accounts.createButton'
											: 'transactions.createButton'
									)}
								</Button>
							</Link>
						</Empty>
					) : (
						<Table<TransactionsTableRow>
							size="small"
							rowKey={(row) => (row.upcoming ? `upcoming-${row.key}` : String(row.id))}
							rowClassName={(row) => (row.upcoming ? 'bg-blue-50/40 dark:bg-blue-950/20 opacity-85' : '')}
							scroll={{x: 'max-content'}}
							onChange={handleTableChange}
							pagination={{
								current: page,
								pageSize,
								total,
								showSizeChanger: true,
								pageSizeOptions: [25, 50, 100, 200],
								showQuickJumper: true,
								hideOnSinglePage: false,
							}}
							dataSource={tableRows}
							columns={[
								{
									title: translate('transactions.date'),
									dataIndex: 'date',
									key: 'date',
									sorter: true,
									sortOrder: columnSortOrder('date'),
									render: (value: string) => date(value),
								},
								{
									title: translate('transactions.account'),
									dataIndex: 'accountName',
									key: 'accountName',
									sorter: true,
									sortOrder: columnSortOrder('account'),
								},
								{
									title: translate('transactions.label'),
									dataIndex: 'label',
									key: 'label',
									width: 280,
									sorter: true,
									sortOrder: columnSortOrder('label'),
									render: (label: string, row) => (
										<Space size={4} wrap className="max-w-72">
											<Tooltip title={label}>
												<span className="block max-w-64 truncate">
													{label}
												</span>
											</Tooltip>
											{row.upcoming && (
												<Tooltip
													title={translate('transactions.upcomingHint', {
														cadence: translate(
															`budget.outlook.${row.cadence}`
														).toLowerCase(),
													})}
												>
													<Tag
														color="blue"
														icon={<ClockCircleOutlined />}
													>
														{translate('transactions.upcomingBadge')}
													</Tag>
												</Tooltip>
											)}
											{!row.upcoming && row.goalId !== null && row.goalName && (
												<Tooltip
													title={translate(
														'transactions.goalLinkedTooltip',
														{goal: row.goalName}
													)}
												>
													<Tag
														color="blue"
														icon={<FlagOutlined />}
														className="cursor-pointer"
														onClick={() => setGoalTx(row)}
													>
														{row.goalName}
													</Tag>
												</Tooltip>
											)}
											{!row.upcoming &&
												row.assetAccountId !== null &&
												row.assetAccountName && (
													<Tooltip
														title={translate(
															'transactions.assetLinkedTooltip',
															{asset: row.assetAccountName}
														)}
													>
														<Tag
															color="purple"
															icon={<AppstoreAddOutlined />}
															className="cursor-pointer"
															onClick={() => setAssetTx(row)}
														>
															{row.assetAccountName}
														</Tag>
													</Tooltip>
												)}
											{!row.upcoming && row.quarantined && (
												<Tag color="warning">
													{translate('transactions.quarantined')}
												</Tag>
											)}
										</Space>
									),
								},
								{
									title: translate('transactions.amount'),
									dataIndex: 'amountCents',
									key: 'amountCents',
									align: 'right',
									sorter: true,
									sortOrder: columnSortOrder('amount'),
									render: (cents: number, row) => {
										const visual = signVisual(cents, {zeroTone: 'warning'});
										const gain = row.upcoming ? null : row.realizedGainCents;
										const gainVisual = gain !== null ? signVisual(gain) : null;
										return (
											<div className="flex flex-col items-end gap-0.5">
												<TrendValue
													value={money(cents)}
													tone={visual.tone}
													strong
												/>
												{gain !== null && gainVisual && (
													<Tooltip
														title={translate(
															'transactions.realizedGainHint'
														)}
													>
														<span className="text-xs">
															<TrendValue
																value={translate(
																	gain >= 0
																		? 'transactions.realizedGain'
																		: 'transactions.realizedLoss',
																	{
																		amount: `${gain > 0 ? '+' : ''}${money(gain)}`,
																	}
																)}
																tone={gainVisual.tone}
															/>
														</span>
													</Tooltip>
												)}
											</div>
										);
									},
								},
								{
									title: translate('transactions.category'),
									key: 'category',
									sorter: true,
									sortOrder: columnSortOrder('category'),
									render: (_, row) => {
										if (row.upcoming) {
											return row.categoryName ? (
												<span>{row.categoryName}</span>
											) : (
												<Typography.Text type="secondary">
													{translate('transactions.uncategorized')}
												</Typography.Text>
											);
										}
										if (TRANSACTION_TYPES_WITHOUT_CATEGORY.includes(row.type)) {
											return (
												<Typography.Text type="secondary">—</Typography.Text>
											);
										}
										if (row.goalCategoryLocked) {
											return (
												<Tooltip
													title={translate('transactions.goalCategoryLockedTooltip', {
														goal: row.goalName ?? '',
													})}
												>
													<Tag icon={<LockOutlined />}>
														{row.categoryName ?? translate('transactions.uncategorized')}
													</Tag>
												</Tooltip>
											);
										}
										if (PATRIMONY_INCOME_TYPES.includes(row.type)) {
											return (
												<Tooltip
													title={translate('transactions.patrimonyCategoryLockedTooltip')}
												>
													<Tag icon={<LockOutlined />}>
														{row.categoryName ?? PATRIMONY_INCOME_CATEGORY.name}
													</Tag>
												</Tooltip>
											);
										}
										return (
											<Space size={4}>
												<Select
													size="small"
													allowClear
													showSearch
													optionFilterProp="label"
													className="min-w-44"
													value={row.categoryId ?? undefined}
													placeholder={translate(
														'transactions.uncategorized'
													)}
													options={categorySelectOptions}
													onChange={(next) =>
														save(row.id, {categoryId: next ?? null})
													}
													aria-label={translate('transactions.categoryFor', {
														label: row.label,
													})}
												/>
												{row.categoryOrigin === 'utilisateur' && (
													<Tooltip
														title={translate('transactions.manualCategory')}
													>
														<UserOutlined
															aria-label={translate(
																'transactions.manualCategory'
															)}
														/>
													</Tooltip>
												)}
											</Space>
										);
									},
								},
								{
									title: translate('transactions.type'),
									dataIndex: 'type',
									key: 'type',
									sorter: true,
									sortOrder: columnSortOrder('type'),
									filteredValue: typeFilters,
									filters: TRANSACTION_TYPES.map((type) => ({
										text: translate(`transactions.types.${type}`),
										value: type,
									})),
									render: (type: TransactionType, row) =>
										row.upcoming ? (
											<Typography.Text type="secondary">
												{translate(`transactions.types.${type}`)}
											</Typography.Text>
										) : (
											<Select<TransactionType>
												size="small"
												variant="borderless"
												className="min-w-36"
												value={type}
												options={TRANSACTION_TYPES.map((value) => ({
													value,
													label: translate(`transactions.types.${value}`),
												}))}
												onChange={(next) => {
													save(
														row.id,
														TRANSACTION_TYPES_WITHOUT_CATEGORY.includes(next)
															? {type: next, categoryId: null, goalId: null}
															: next !== 'projet' && row.goalId !== null
																? {type: next, goalId: null}
																: {type: next}
													);
													if (next === 'projet' && row.goalId === null) {
														setGoalTx({...row, type: 'projet'});
													}
												}}
												aria-label={translate('transactions.typeFor', {
													label: row.label,
												})}
											/>
										),
								},
								{
									title: translate('transactions.countedAs'),
									key: 'budgetRole',
									filteredValue: roleFilters,
									filters: BUDGET_ROLES.map((role) => ({
										text: translate(`transactions.roles.${role}`),
										value: role,
									})),
									render: (_, row) => (
										<Space size={4} wrap>
											<Tooltip
												title={translate(
													`transactions.roleHints.${row.budgetRole}`
												)}
											>
												<Tag
													color={ROLE_STYLE[row.budgetRole].color}
													icon={ROLE_STYLE[row.budgetRole].icon}
												>
													{translate(
														`transactions.roles.${row.budgetRole}`
													)}
												</Tag>
											</Tooltip>
											{(row.upcoming || row.recurring) && (
												<Tooltip
													title={translate('transactions.recurringHint')}
												>
													<Tag color="gold" icon={<SyncOutlined />}>
														{translate('transactions.recurring')}
													</Tag>
												</Tooltip>
											)}
										</Space>
									),
								},
								{
									title: translate('transactions.origin'),
									key: 'origin',
									render: (_, row) =>
										row.upcoming ? (
											<Tooltip
												title={translate('transactions.upcomingHint', {
													cadence: translate(
														`budget.outlook.${row.cadence}`
													).toLowerCase(),
												})}
											>
												<Tag color="geekblue" icon={<ClockCircleOutlined />}>
													{translate('transactions.upcomingOrigin')}
												</Tag>
											</Tooltip>
										) : (
											renderOriginBadge(row)
										),
								},
								{
									title: '',
									key: 'actions',
									render: (_, row) =>
										row.upcoming ? null : (
											<Space size={4}>
												{(row.goalId !== null ||
													GOAL_LINKABLE_TRANSACTION_TYPES.includes(row.type)) && (
													<Tooltip
														title={
															row.goalId !== null && row.goalName
																? translate(
																		'transactions.goalLinkedTooltip',
																		{goal: row.goalName}
																	)
																: translate('transactions.linkGoal')
														}
													>
														<Button
															size="small"
															type={row.goalId !== null ? 'primary' : 'text'}
															ghost={row.goalId !== null}
															icon={<FlagOutlined />}
															onClick={() => setGoalTx(row)}
															aria-label={translate(
																'transactions.linkGoal'
															)}
														/>
													</Tooltip>
												)}
												{(row.assetAccountId !== null ||
													(row.amountCents < 0 &&
														![
															'virement_interne',
															'achat_titre',
															'vente_titre',
														].includes(row.type))) && (
													<Tooltip
														title={
															row.assetAccountId !== null &&
															row.assetAccountName
																? translate(
																		'transactions.assetLinkedTooltip',
																		{asset: row.assetAccountName}
																	)
																: translate('transactions.trackAsAsset')
														}
													>
														<Button
															size="small"
															type={
																row.assetAccountId !== null
																	? 'primary'
																	: 'text'
															}
															ghost={row.assetAccountId !== null}
															icon={<AppstoreAddOutlined />}
															onClick={() => setAssetTx(row)}
															aria-label={translate(
																'transactions.trackAsAsset'
															)}
														/>
													</Tooltip>
												)}
												<Popconfirm
													title={translate('transactions.deleteConfirm')}
													okText={translate('buttons.delete')}
													cancelText={translate('buttons.cancel')}
													onConfirm={() =>
														deleteTx(
															{resource: 'transactions', id: row.id},
															{onSuccess: feed.refetch}
														)
													}
												>
													<Button
														size="small"
														type="text"
														danger
														icon={<DeleteOutlined />}
														aria-label={translate('buttons.delete')}
													/>
												</Popconfirm>
											</Space>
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
			<AssetPurchaseModal
				transaction={assetTx}
				existingAssets={accountOptions.filter((acc) => acc.envelope === 'bien')}
				onClose={() => setAssetTx(null)}
				onSaved={feed.refetch}
			/>
			<GoalLinkModal
				transaction={goalTx}
				goals={linkableGoals}
				onClose={() => setGoalTx(null)}
				onSave={(id, values) => save(id, values)}
			/>
		</Space>
	);
};

export default TransactionsPage;
