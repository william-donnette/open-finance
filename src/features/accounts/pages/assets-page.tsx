'use client';

import {
	ClockCircleOutlined,
	EditOutlined,
	ExclamationCircleOutlined,
	PlusOutlined,
} from '@ant-design/icons';
import {useCurrency} from '@core/hooks/useCurrency';
import {useMetric} from '@core/hooks/useMetric';
import type {AccountsYieldDto, AccountYieldDto} from '@core/interfaces/api';
import {ESTIMATED_ASSET_CLASSES, isEstimatedAssetClass} from '@core/interfaces/finance';
import AssetCreateModal from '@features/accounts/components/asset-create-modal';
import ValuationModal from '@features/accounts/components/valuation-modal';
import {useTranslate} from '@refinedev/core';
import {STATUS_COLORS} from '@theme';
import KpiCard from '@ui/kpi-card';
import PageState from '@ui/page-state';
import {compareNullableNumber, compareText} from '@ui/table-sorters';
import {Alert, Button, Card, Col, Empty, Row, Space, Table, Tag, Tooltip, Typography} from 'antd';
import dayjs from 'dayjs';
import Link from 'next/link';
import {useState, type FunctionComponent} from 'react';

/** Indique si l'estimation d'un bien est ancienne (> 6 mois pour un véhicule, > 12 mois sinon). */
const isStaleAsset = (account: AccountYieldDto): boolean => {
	if (!account.balanceDate) {
		return true;
	}
	const limitMonths = account.assetClass === 'vehicules' ? 6 : 12;
	return dayjs(account.balanceDate).isBefore(dayjs().subtract(limitMonths, 'month'), 'day');
};

/**
 * Page Biens (`/assets`) : patrimoine matériel estimé (véhicules, immobilier, objets de valeur, métaux précieux)
 * avec suivi d'obsolescence, création et réévaluation manuelle.
 */
const AssetsPage: FunctionComponent = () => {
	const translate = useTranslate();
	const {money, date} = useCurrency();
	const [editing, setEditing] = useState<AccountYieldDto | null>(null);
	const [creatingAsset, setCreatingAsset] = useState(false);
	const {data, isLoading, isError, refetch} = useMetric<AccountsYieldDto>('metrics/accounts', {
		months: 0,
	});

	const assetAccounts = (data?.accounts ?? []).filter((a) => isEstimatedAssetClass(a.assetClass));
	const totalAssetsCents = assetAccounts.reduce((sum, a) => sum + (a.balanceCents ?? 0), 0);
	const staleAssetsCount = assetAccounts.filter(isStaleAsset).length;

	return (
		<Space orientation="vertical" size="middle" className="w-full">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<Typography.Title level={3} className="!m-0">
					{translate('menu.assets')}
				</Typography.Title>
				<Button
					type="primary"
					icon={<PlusOutlined />}
					onClick={() => setCreatingAsset(true)}
				>
					{translate('accounts.assets.createButton')}
				</Button>
			</div>

			<PageState
				isLoading={isLoading}
				isError={isError}
				errorTitle={translate('errors.loading')}
			>
				{data && (
					<Space orientation="vertical" size="middle" className="w-full">
						<Row gutter={[16, 16]}>
							<Col xs={24} sm={12} xl={8}>
								<KpiCard
									title={translate('accounts.assets.totalValue')}
									value={money(totalAssetsCents)}
									hint={translate('accounts.assets.countHint', {
										count: assetAccounts.length,
									})}
								/>
							</Col>
							<Col xs={24} sm={12} xl={8}>
								<KpiCard
									title={translate('accounts.assets.toUpdate')}
									value={String(staleAssetsCount)}
									tone={staleAssetsCount > 0 ? 'warning' : 'good'}
									hint={translate('accounts.assets.toUpdateHint')}
								/>
							</Col>
						</Row>

						<Card size="small">
							<Alert
								type="info"
								showIcon
								className="mb-3"
								title={translate('accounts.assets.reminderHint')}
							/>
							{assetAccounts.length === 0 ? (
								<Empty description={translate('accounts.assets.empty')}>
									<Button
										type="primary"
										icon={<PlusOutlined />}
										onClick={() => setCreatingAsset(true)}
									>
										{translate('accounts.assets.createButton')}
									</Button>
								</Empty>
							) : (
								<Table<AccountYieldDto>
									size="small"
									rowKey="id"
									pagination={false}
									scroll={{x: 'max-content'}}
									dataSource={[...assetAccounts]}
									columns={[
										{
											title: translate('accounts.assets.name'),
											dataIndex: 'name',
											sorter: (a, b) => compareText(a.name, b.name),
											render: (name: string, account) => (
												<Link
													href={`/accounts/${account.id}`}
													className="font-medium hover:underline"
												>
													{name}
												</Link>
											),
										},
										{
											title: translate('accounts.assets.category'),
											dataIndex: 'assetClass',
											sorter: (a, b) =>
												compareText(
													translate(`assetClasses.${a.assetClass}`),
													translate(`assetClasses.${b.assetClass}`)
												),
											filters: ESTIMATED_ASSET_CLASSES.map((code) => ({
												text: translate(`assetClasses.${code}`),
												value: code,
											})),
											onFilter: (value, account) => account.assetClass === value,
											render: (code: string) => (
												<Link href={`/patrimony/${code}`}>
													<Tag className="!m-0">
														{translate(`assetClasses.${code}`)}
													</Tag>
												</Link>
											),
										},
										{
											title: translate('accounts.assets.estimatedValue'),
											dataIndex: 'balanceCents',
											align: 'right',
											defaultSortOrder: 'descend',
											sorter: (a, b) =>
												compareNullableNumber(a.balanceCents, b.balanceCents),
											render: (cents: number | null) => (
												<Space size={6}>
													<Typography.Text strong>
														{money(cents)}
													</Typography.Text>
													<Tooltip title={translate('accounts.estimatedHint')}>
														<Tag
															color={STATUS_COLORS.warning}
															icon={<ExclamationCircleOutlined />}
															className="!m-0"
														>
															{translate('accounts.estimatedTag')}
														</Tag>
													</Tooltip>
												</Space>
											),
										},
										{
											title: translate('accounts.assets.lastUpdated'),
											dataIndex: 'balanceDate',
											sorter: (a, b) =>
												compareText(a.balanceDate, b.balanceDate),
											render: (value: string | null, account) => (
												<Space size={6}>
													<span>{value ? date(value) : '—'}</span>
													{isStaleAsset(account) && (
														<Tooltip
															title={translate('accounts.assets.staleHint')}
														>
															<Tag
																color={STATUS_COLORS.warning}
																icon={<ClockCircleOutlined />}
																className="!m-0"
															>
																{translate('accounts.assets.staleTag')}
															</Tag>
														</Tooltip>
													)}
												</Space>
											),
										},
										{
											title: '',
											key: 'actions',
											align: 'right',
											render: (_, account) => (
												<Button
													size="small"
													icon={<EditOutlined />}
													onClick={() => setEditing(account)}
												>
													{translate('accounts.valuation')}
												</Button>
											),
										},
									]}
								/>
							)}
						</Card>
					</Space>
				)}
			</PageState>

			<ValuationModal account={editing} onClose={() => setEditing(null)} onSaved={refetch} />
			<AssetCreateModal
				open={creatingAsset}
				onClose={() => setCreatingAsset(false)}
				onCreated={refetch}
			/>
		</Space>
	);
};

export default AssetsPage;
