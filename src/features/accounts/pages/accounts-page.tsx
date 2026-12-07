'use client';

import {
	EditOutlined,
	PlusOutlined,
	StarOutlined,
} from '@ant-design/icons';
import {useCurrency} from '@core/hooks/useCurrency';
import {useMetric} from '@core/hooks/useMetric';
import type {AccountsYieldDto, AccountYieldDto} from '@core/interfaces/api';
import {
	ASSET_CLASS_CODES,
	isEstimatedAssetClass,
} from '@core/interfaces/finance';
import AccountCreateModal from '@features/accounts/components/account-create-modal';
import ValuationModal from '@features/accounts/components/valuation-modal';
import DocumentSourceTag from '@features/documents/components/document-source-tag';
import {useTranslate} from '@refinedev/core';
import ActualVsTarget from '@ui/actual-vs-target';
import {signVisual} from '@ui/metric-tone';
import PageState from '@ui/page-state';
import PieDistributionChart, {type PieSliceItem} from '@ui/pie-distribution-chart';
import {compareNullableNumber, compareText} from '@ui/table-sorters';
import TrendValue from '@ui/trend-value';
import {
	Alert,
	Button,
	Card,
	Col,
	Empty,
	Row,
	Segmented,
	Space,
	Table,
	Tag,
	Tooltip,
	Typography,
} from 'antd';
import Link from 'next/link';
import {useState, type FunctionComponent} from 'react';

const PERIODS = [6, 12, 24, 36, 60, 0] as const;
const FINANCIAL_CLASSES = ASSET_CLASS_CODES.filter((code) => !isEstimatedAssetClass(code));

/**
 * Page Comptes (`/accounts`) : comptes bancaires, livrets et placements financiers (avec répartition et TRI).
 */
const AccountsPage: FunctionComponent = () => {
	const translate = useTranslate();
	const {money, moneyShort, percent, date} = useCurrency();
	const [months, setMonths] = useState<number>(0);
	const [editing, setEditing] = useState<AccountYieldDto | null>(null);
	const [creatingAccount, setCreatingAccount] = useState(false);
	const {data, isLoading, isError, refetch} = useMetric<AccountsYieldDto>('metrics/accounts', {
		months,
	});

	const financialAccounts = (data?.accounts ?? []).filter((a) => !isEstimatedAssetClass(a.assetClass));

	const byEnvelope = new Map<string, number>();
	const byInstitution = new Map<string, number>();
	for (const account of financialAccounts) {
		const balance = account.balanceCents ?? 0;
		if (balance > 0) {
			const envLabel = translate(`envelopes.${account.envelope}`);
			byEnvelope.set(envLabel, (byEnvelope.get(envLabel) ?? 0) + balance);
			if (account.institution) {
				byInstitution.set(
					account.institution,
					(byInstitution.get(account.institution) ?? 0) + balance
				);
			}
		}
	}
	const envelopeSlices: Array<PieSliceItem> = [...byEnvelope.entries()].map(([label, cents]) => ({
		key: label,
		label,
		value: cents / 100,
	}));
	const institutionSlices: Array<PieSliceItem> = [...byInstitution.entries()].map(
		([label, cents]) => ({key: label, label, value: cents / 100})
	);

	return (
		<Space orientation="vertical" size="middle" className="w-full">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<Typography.Title level={3} className="!m-0">
					{translate('accounts.title')}
				</Typography.Title>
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
					<Button
						type="primary"
						icon={<PlusOutlined />}
						onClick={() => setCreatingAccount(true)}
					>
						{translate('accounts.createButton')}
					</Button>
				</Space>
			</div>

			<PageState
				isLoading={isLoading}
				isError={isError}
				errorTitle={translate('errors.loading')}
			>
				{data && (
					<Space orientation="vertical" size="middle" className="w-full">
						{financialAccounts.length > 0 && (
							<Row gutter={[16, 16]}>
								<Col xs={24} xl={12}>
									<Card
										size="small"
										title={translate('accounts.byEnvelope')}
										className="h-full"
									>
										<PieDistributionChart
											items={envelopeSlices}
											formatValue={(euros) => moneyShort(euros * 100)}
											formatShare={(share) => percent(share, 0)}
										/>
									</Card>
								</Col>
								<Col xs={24} xl={12}>
									<Card
										size="small"
										title={translate('dashboard.byInstitution')}
										className="h-full"
									>
										<PieDistributionChart
											items={institutionSlices}
											formatValue={(euros) => moneyShort(euros * 100)}
											formatShare={(share) => percent(share, 0)}
										/>
									</Card>
								</Col>
							</Row>
						)}

						<Card size="small">
							{data.idleCash.excessCents > 0 && (
								<Alert
									className="mb-3"
									type="warning"
									showIcon
									title={translate('dashboard.idleCashText', {
										amount: money(data.idleCash.excessCents),
										gain: money(data.idleCash.annualGainCents),
									})}
								/>
							)}
							{financialAccounts.length === 0 ? (
								<Empty description={translate('accounts.empty')}>
									<Button
										type="primary"
										icon={<PlusOutlined />}
										onClick={() => setCreatingAccount(true)}
									>
										{translate('accounts.createButton')}
									</Button>
								</Empty>
							) : (
								<>
									<Table<AccountYieldDto>
														size="small"
														rowKey="id"
														pagination={false}
														scroll={{x: 'max-content'}}
														dataSource={[...financialAccounts]}
														columns={[
															{
																title: translate('accounts.name'),
																dataIndex: 'name',
																fixed: 'left',
																sorter: (a, b) =>
																	compareText(a.name, b.name),
																render: (name: string, account) => (
																	<Space size={4}>
																		<Link
																			href={`/accounts/${account.id}`}
																			className="font-medium hover:underline"
																		>
																			{name}
																		</Link>
																		{account.bestOfClass && (
																			<Tooltip
																				title={translate(
																					'accounts.bestOfClassHint'
																				)}
																			>
																				<Tag
																					color="success"
																					icon={
																						<StarOutlined />
																					}
																					className="!m-0"
																				>
																					{translate(
																						'accounts.bestOfClass'
																					)}
																				</Tag>
																			</Tooltip>
																		)}
																	</Space>
																),
															},
															{
																title: translate(
																	'accounts.institution'
																),
																dataIndex: 'institution',
																sorter: (a, b) =>
																	compareText(
																		a.institution,
																		b.institution
																	),
															},
															{
																title: translate(
																	'accounts.classAndEnvelope'
																),
																dataIndex: 'assetClass',
																sorter: (a, b) =>
																	compareText(
																		translate(
																			`assetClasses.${a.assetClass}`
																		),
																		translate(
																			`assetClasses.${b.assetClass}`
																		)
																	),
																filters: FINANCIAL_CLASSES.map(
																	(code) => ({
																		text: translate(
																			`assetClasses.${code}`
																		),
																		value: code,
																	})
																),
																onFilter: (value, account) =>
																	account.assetClass === value,
																render: (
																	code: string,
																	account
																) => (
																	<div className="flex flex-col items-start leading-tight">
																		<Link
																			href={`/patrimony/${code}`}
																		>
																			<Tag className="!m-0">
																				{translate(
																					`assetClasses.${code}`
																				)}
																			</Tag>
																		</Link>
																		<Typography.Text
																			type="secondary"
																			className="text-xs"
																		>
																			{translate(
																				`envelopes.${account.envelope}`
																			)}
																		</Typography.Text>
																	</div>
																),
															},
															{
																title: translate(
																	'accounts.balance'
																),
																dataIndex: 'balanceCents',
																align: 'right',
																sorter: (a, b) =>
																	compareNullableNumber(
																		a.balanceCents,
																		b.balanceCents
																	),
																defaultSortOrder: 'descend',
																render: (
																	cents: number | null,
																	account
																) => {
																	const tone =
																		cents === null
																			? 'neutral'
																			: cents > 0
																				? 'good'
																				: cents < 0
																					? 'critical'
																					: 'warning';
																	return (
																		<>
																			<Tooltip
																				title={translate(
																					'accounts.balanceSource',
																					{
																						date: date(
																							account.balanceDate
																						),
																						source:
																							account.balanceSource ??
																							'—',
																					}
																				)}
																			>
																				<span>
																					<TrendValue
																						value={money(
																							cents
																						)}
																						tone={tone}
																						strong
																					/>
																					{account.currency !==
																						'EUR' && (
																						<Tag className="ml-1">
																							{
																								account.currency
																							}
																						</Tag>
																					)}
																				</span>
																			</Tooltip>
																			{account.balanceDocument && (
																				<div>
																					<DocumentSourceTag
																						document={
																							account.balanceDocument
																						}
																					/>
																				</div>
																			)}
																		</>
																	);
																},
															},
															{
																title: translate('accounts.income'),
																dataIndex: 'incomeCents',
																align: 'right',
																sorter: (a, b) =>
																	a.incomeCents - b.incomeCents,
																render: (cents: number) => {
																	const visual =
																		signVisual(cents);
																	return (
																		<TrendValue
																			value={money(cents)}
																			tone={visual.tone}
																		/>
																	);
																},
															},
															{
																title: translate(
																	'accounts.yieldVsClass'
																),
																key: 'yieldVsClass',
																align: 'right',
																sorter: (a, b) =>
																	compareNullableNumber(
																		a.xirr ??
																			a.simpleYield ??
																			a.classGrossReturn,
																		b.xirr ??
																			b.simpleYield ??
																			b.classGrossReturn
																	),
																render: (_, account) => {
																	const primary =
																		account.xirr ??
																		account.simpleYield;
																	const visual = signVisual(
																		primary
																	);
																	const fallbackLivretYear =
																		account.xirr === null &&
																		account.yieldYear !== null;
																	return (
																		<ActualVsTarget
																			actual={percent(
																				primary,
																				2
																			)}
																			target={
																				fallbackLivretYear
																					? translate(
																							'accounts.yieldYear',
																							{
																								year:
																									account.yieldYear ??
																									0,
																							}
																						)
																					: translate(
																							'accounts.classPrefix',
																							{
																								value: percent(
																									account.classGrossReturn,
																									2
																								),
																							}
																						)
																			}
																			tone={visual.tone}
																			trend={visual.trend}
																		/>
																	);
																},
															},
															{
																title: '',
																key: 'actions',
																render: (_, account) => (
																	<Button
																		size="small"
																		icon={<EditOutlined />}
																		onClick={() =>
																			setEditing(account)
																		}
																	>
																		{translate(
																			'accounts.valuation'
																		)}
																	</Button>
																),
															},
														]}
													/>
													<Typography.Text
														type="secondary"
														className="mt-2 block text-xs"
													>
														{data.periodMonths <= 0
															? translate('accounts.hintMax')
															: translate('accounts.hint', {
																	months: data.periodMonths,
																})}
													</Typography.Text>
												</>
											)}
										</Card>
									</Space>
				)}
			</PageState>

			<ValuationModal account={editing} onClose={() => setEditing(null)} onSaved={refetch} />
			<AccountCreateModal
				open={creatingAccount}
				onClose={() => setCreatingAccount(false)}
				onCreated={refetch}
			/>
		</Space>
	);
};

export default AccountsPage;
