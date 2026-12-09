'use client';

import {
	CheckCircleOutlined,
	DeleteOutlined,
	FlagOutlined,
	RollbackOutlined,
	SwapOutlined,
	WarningOutlined,
} from '@ant-design/icons';
import {useAction} from '@core/hooks/useAction';
import {useCurrency} from '@core/hooks/useCurrency';
import {useMetric} from '@core/hooks/useMetric';
import type {
	SuspiciousReason,
	SuspiciousTransactionItemDto,
	SuspiciousTransactionsDto,
} from '@core/interfaces/api';
import {useDelete, useTranslate} from '@refinedev/core';
import KpiCard from '@ui/kpi-card';
import {signVisual} from '@ui/metric-tone';
import PageState from '@ui/page-state';
import {compareText} from '@ui/table-sorters';
import TrendValue from '@ui/trend-value';
import {
	Button,
	Card,
	Col,
	Empty,
	Form,
	Input,
	Modal,
	Popconfirm,
	Row,
	Segmented,
	Select,
	Space,
	Table,
	Tag,
	Tooltip,
	Typography,
} from 'antd';
import Link from 'next/link';
import {useState, type FunctionComponent} from 'react';

type FilterMode = 'pending' | 'verified' | 'all';

const REASON_COLORS: Readonly<Record<SuspiciousReason, string>> = {
	doublon: 'red',
	date_future: 'orange',
	montant_inhabituel: 'volcano',
	virement_non_apparie: 'blue',
	frais_eleves: 'gold',
	signalement_manuel: 'purple',
};

/**
 * Page de contrôle et de signalement des transactions suspectes :
 * combine les détections automatiques (doublons, montants inhabituels, frais, virements non appariés)
 * et les signalements manuels, avec validation, reclassement ou suppression.
 */
const SuspiciousTransactionsPage: FunctionComponent = () => {
	const translate = useTranslate();
	const {money, date} = useCurrency();
	const [filterMode, setFilterMode] = useState<FilterMode>('pending');
	const [search, setSearch] = useState('');
	const [flagModalOpen, setFlagModalOpen] = useState(false);
	const [flagForm] = Form.useForm<{transactionId: number; note?: string}>();

	const {data, isLoading, isError, refetch} = useMetric<SuspiciousTransactionsDto>(
		'metrics/suspicious-transactions'
	);
	const reviewAction = useAction('actions/suspicious-transaction', 'suspiciousTransactions.actionDone');
	const flagAction = useAction('actions/suspicious-transaction', 'suspiciousTransactions.flagSaved');
	const {mutate: deleteTx} = useDelete();

	const allItems = data?.items ?? [];
	const needle = search.trim().toLowerCase();
	const visibleItems = allItems.filter((item) => {
		if (filterMode === 'pending' && item.reviewStatus !== 'a_verifier') {
			return false;
		}
		if (filterMode === 'verified' && item.reviewStatus !== 'verifiee') {
			return false;
		}
		if (!needle) {
			return true;
		}
		const reasonLabel = translate(`suspiciousTransactions.reasons.${item.reason}`).toLowerCase();
		return (
			item.label.toLowerCase().includes(needle) ||
			item.accountName.toLowerCase().includes(needle) ||
			item.detail.toLowerCase().includes(needle) ||
			reasonLabel.includes(needle)
		);
	});

	const handleReview = async (
		action: 'verify' | 'unflag' | 'mark_transfer',
		transactionId: number
	): Promise<void> => {
		await reviewAction.run({action, transactionId});
		await refetch();
	};

	const handleFlagSubmit = async (values: {transactionId: number; note?: string}): Promise<void> => {
		const res = await flagAction.run({
			action: 'flag',
			transactionId: values.transactionId,
			note: values.note ?? '',
		});
		if (res) {
			flagForm.resetFields();
			setFlagModalOpen(false);
			await refetch();
		}
	};

	return (
		<Space orientation="vertical" size="large" className="w-full">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div>
					<Typography.Title level={3} className="!m-0">
						{translate('suspiciousTransactions.title')}
					</Typography.Title>
					<Typography.Text type="secondary">
						{translate('suspiciousTransactions.subtitle')}
					</Typography.Text>
				</div>
				<Space wrap>
					<Link href="/transactions">
						<Button>{translate('suspiciousTransactions.openTransactions')}</Button>
					</Link>
					<Button
						type="primary"
						icon={<FlagOutlined />}
						onClick={() => setFlagModalOpen(true)}
					>
						{translate('suspiciousTransactions.flagButton')}
					</Button>
				</Space>
			</div>

			<PageState isLoading={isLoading} isError={isError} errorTitle={translate('errors.loading')}>
				{data && (
					<Space orientation="vertical" size="middle" className="w-full">
						<Row gutter={[16, 16]}>
							<Col xs={12} md={6}>
								<KpiCard
									title={translate('suspiciousTransactions.pendingKpi')}
									value={String(data.pendingCount)}
									tone={data.pendingCount > 0 ? 'warning' : 'good'}
								/>
							</Col>
							<Col xs={12} md={6}>
								<KpiCard
									title={translate('suspiciousTransactions.amountKpi')}
									value={money(data.pendingAmountCents)}
									tone={data.pendingAmountCents > 0 ? 'warning' : 'neutral'}
								/>
							</Col>
							<Col xs={12} md={6}>
								<KpiCard
									title={translate('suspiciousTransactions.duplicatesKpi')}
									value={String(data.duplicateCount)}
									tone={data.duplicateCount > 0 ? 'critical' : 'good'}
								/>
							</Col>
							<Col xs={12} md={6}>
								<KpiCard
									title={translate('suspiciousTransactions.verifiedKpi')}
									value={String(data.verifiedCount)}
									tone="good"
								/>
							</Col>
						</Row>

						<Card size="small">
							<div className="mb-3 flex flex-wrap items-center justify-between gap-2">
								<Segmented<FilterMode>
									value={filterMode}
									onChange={(value) => setFilterMode(value)}
									options={[
										{
											value: 'pending',
											label: translate('suspiciousTransactions.filterPending', {
												count: data.pendingCount,
											}),
										},
										{
											value: 'verified',
											label: translate('suspiciousTransactions.filterVerified', {
												count: data.verifiedCount,
											}),
										},
										{
											value: 'all',
											label: translate('suspiciousTransactions.filterAll', {
												count: allItems.length,
											}),
										},
									]}
								/>
								<Input.Search
									allowClear
									placeholder={translate('suspiciousTransactions.searchPlaceholder')}
									value={search}
									onChange={(event) => setSearch(event.target.value)}
									style={{width: 280}}
								/>
							</div>

							{visibleItems.length === 0 ? (
								<Empty
									description={translate(
										filterMode === 'pending'
											? 'suspiciousTransactions.emptyPending'
											: 'suspiciousTransactions.emptyAll'
									)}
								/>
							) : (
								<Table<SuspiciousTransactionItemDto>
									size="small"
									rowKey="id"
									scroll={{x: 'max-content'}}
									pagination={{pageSize: 20, showSizeChanger: false}}
									dataSource={visibleItems}
									columns={[
										{
											title: translate('transactions.date'),
											dataIndex: 'date',
											key: 'date',
											sorter: (a, b) => compareText(a.date, b.date),
											render: (value: string) => date(value),
										},
										{
											title: translate('transactions.account'),
											dataIndex: 'accountName',
											key: 'accountName',
											sorter: (a, b) => compareText(a.accountName, b.accountName),
										},
										{
											title: translate('transactions.label'),
											dataIndex: 'label',
											key: 'label',
											width: 260,
											sorter: (a, b) => compareText(a.label, b.label),
											render: (label: string, row) => (
												<Space size={4} wrap>
													<Tooltip title={label}>
														<span className="block max-w-64 truncate">{label}</span>
													</Tooltip>
													{row.reviewStatus === 'verifiee' && (
														<Tag color="green" icon={<CheckCircleOutlined />}>
															{translate('suspiciousTransactions.verifiedBadge')}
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
											sorter: (a, b) => a.amountCents - b.amountCents,
											render: (cents: number) => (
												<TrendValue
													value={money(cents)}
													tone={signVisual(cents, {zeroTone: 'warning'}).tone}
													strong
												/>
											),
										},
										{
											title: translate('suspiciousTransactions.reasonCol'),
											key: 'reason',
											sorter: (a, b) => compareText(a.reason, b.reason),
											render: (_, row) => (
												<Space orientation="vertical" size={2}>
													<Tag
														color={REASON_COLORS[row.reason]}
														icon={<WarningOutlined />}
													>
														{translate(`suspiciousTransactions.reasons.${row.reason}`)}
													</Tag>
													<Typography.Text type="secondary" className="text-xs">
														{row.detail}
													</Typography.Text>
												</Space>
											),
										},
										{
											title: translate('transactions.category'),
											key: 'category',
											render: (_, row) => (
												<Space size={4}>
													<Tag>{translate(`transactions.types.${row.type}`)}</Tag>
													{row.categoryName && <span>{row.categoryName}</span>}
												</Space>
											),
										},
										{
											title: '',
											key: 'actions',
											render: (_, row) => (
												<Space size={4}>
													{row.reviewStatus === 'a_verifier' ? (
														<Tooltip title={translate('suspiciousTransactions.verifyHint')}>
															<Button
																size="small"
																type="primary"
																ghost
																icon={<CheckCircleOutlined />}
																loading={reviewAction.isRunning}
																onClick={() => void handleReview('verify', row.id)}
															>
																{translate('suspiciousTransactions.verifyAction')}
															</Button>
														</Tooltip>
													) : (
														<Button
															size="small"
															icon={<RollbackOutlined />}
															loading={reviewAction.isRunning}
															onClick={() => void handleReview('unflag', row.id)}
														>
															{translate('suspiciousTransactions.reopenAction')}
														</Button>
													)}
													{row.type !== 'virement_interne' && (
														<Tooltip title={translate('suspiciousTransactions.transferHint')}>
															<Button
																size="small"
																icon={<SwapOutlined />}
																loading={reviewAction.isRunning}
																onClick={() => void handleReview('mark_transfer', row.id)}
															>
																{translate('suspiciousTransactions.transferAction')}
															</Button>
														</Tooltip>
													)}
													<Popconfirm
														title={translate('suspiciousTransactions.deleteConfirm')}
														okText={translate('buttons.delete')}
														cancelText={translate('buttons.cancel')}
														onConfirm={() =>
															deleteTx(
																{resource: 'transactions', id: row.id},
																{onSuccess: () => void refetch()}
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
						</Card>
					</Space>
				)}
			</PageState>

			<Modal
				open={flagModalOpen}
				title={translate('suspiciousTransactions.modalTitle')}
				okText={translate('suspiciousTransactions.flagButton')}
				cancelText={translate('buttons.cancel')}
				confirmLoading={flagAction.isRunning}
				onCancel={() => setFlagModalOpen(false)}
				onOk={() => flagForm.submit()}
			>
				<Form form={flagForm} layout="vertical" onFinish={(v) => void handleFlagSubmit(v)}>
					<Form.Item
						name="transactionId"
						label={translate('suspiciousTransactions.selectLabel')}
						rules={[
							{
								required: true,
								message: translate('suspiciousTransactions.selectRequired'),
							},
						]}
					>
						<Select
							showSearch
							optionFilterProp="label"
							placeholder={translate('suspiciousTransactions.selectPlaceholder')}
							options={(data?.flaggableTransactions ?? []).map((tx) => ({
								value: tx.id,
								label: `${date(tx.date)} · ${tx.accountName} · ${tx.label} · ${money(tx.amountCents)}`,
							}))}
						/>
					</Form.Item>
					<Form.Item name="note" label={translate('suspiciousTransactions.noteLabel')}>
						<Input.TextArea
							rows={2}
							maxLength={300}
							placeholder={translate('suspiciousTransactions.notePlaceholder')}
						/>
					</Form.Item>
				</Form>
			</Modal>
		</Space>
	);
};

export default SuspiciousTransactionsPage;
