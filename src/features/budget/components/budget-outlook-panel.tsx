import {CalendarOutlined, DeleteOutlined, FallOutlined, PlusOutlined, RiseOutlined} from '@ant-design/icons';
import {useCurrency} from '@core/hooks/useCurrency';
import {useMetric} from '@core/hooks/useMetric';
import type {BudgetInsightsDto, PlannedExpenseDto, RecurringChargeDto} from '@core/interfaces/api';
import {useCreate, useDelete, useList, useTranslate} from '@refinedev/core';
import KpiCard from '@ui/kpi-card';
import PageState from '@ui/page-state';
import {compareText} from '@ui/table-sorters';
import TrendValue from '@ui/trend-value';
import {Alert, Button, Card, Col, DatePicker, Empty, Form, Input, InputNumber, List, Popconfirm, Row, Select, Space, Table, Tag, Typography} from 'antd';
import type {Dayjs} from 'dayjs';
import dayjs from 'dayjs';
import type {FunctionComponent} from 'react';

interface SimpleCategory {
	id: number;
	name: string;
	group: string;
}

interface PlannedExpenseForm {
	name: string;
	month: Dayjs;
	amountEuros: number;
	categoryId?: number | null;
}

interface BudgetOutlookPanelProps {
	onUpdated: () => void;
}

/**
 * À prévoir : dépenses ponctuelles déclarées (voyage, cadeaux, travaux) et provision mensuelle, dépenses saisonnières
 * des prochains mois d'après les années passées, prélèvements récurrents et hausses de prix.
 */
const BudgetOutlookPanel: FunctionComponent<BudgetOutlookPanelProps> = ({onUpdated}) => {
	const translate = useTranslate();
	const {money, moneyShort, month: monthLabel, date, percent} = useCurrency();
	const insights = useMetric<BudgetInsightsDto>('metrics/budget-insights');
	const categoriesQuery = useList<SimpleCategory>({resource: 'categories', pagination: {mode: 'off'}});
	const {mutate: create, mutation: createMutation} = useCreate();
	const {mutate: remove} = useDelete();
	const [form] = Form.useForm<PlannedExpenseForm>();
	const data = insights.data;

	const refresh = (): void => {
		insights.refetch();
		onUpdated();
	};

	const add = (values: PlannedExpenseForm): void => {
		create(
			{
				resource: 'planned-expenses',
				values: {name: values.name, month: values.month.format('YYYY-MM'), amountCents: Math.round(values.amountEuros * 100), categoryId: values.categoryId ?? null},
				successNotification: () => ({type: 'success', message: translate('budget.outlook.added')}),
			},
			{
				onSuccess: () => {
					form.resetFields();
					refresh();
				},
			}
		);
	};

	const upcoming = (data?.planned ?? []).filter((p) => !p.past);
	const seasons = (data?.seasonal ?? []).filter((s) => s.items.length);
	const recurring = data?.recurring ?? [];
	const increases = recurring.filter((r) => r.changeRatio !== null && r.changeRatio > 0);
	const categoryOptions = (categoriesQuery.result.data ?? [])
		.filter((c) => c.group !== 'revenus')
		.map((c) => ({value: c.id, label: c.name}));

	return (
		<PageState isLoading={insights.isLoading} isError={insights.isError} errorTitle={translate('errors.loading')}>
			<Space orientation="vertical" size="middle" className="w-full">
				<Row gutter={[16, 16]}>
					<Col xs={24} md={8}>
						<KpiCard
							title={translate('budget.outlook.provision')}
							value={moneyShort(data?.provisionMonthlyCents ?? 0)}
							tone={(data?.provisionMonthlyCents ?? 0) > 0 ? 'warning' : 'neutral'}
							hint={translate('budget.outlook.provisionHint', {count: upcoming.length})}
						/>
					</Col>
					<Col xs={24} md={8}>
						<KpiCard
							title={translate('budget.outlook.seasonalTitle')}
							value={moneyShort(seasons.reduce((sum, s) => sum + Math.max(0, s.extraCents), 0))}
							tone={seasons.length ? 'warning' : 'good'}
							hint={translate('budget.outlook.seasonalHint', {count: seasons.length})}
						/>
					</Col>
					<Col xs={24} md={8}>
						<KpiCard
							title={translate('budget.outlook.recurringTitle')}
							value={moneyShort(data?.recurringMonthlyCents ?? 0)}
							tone={increases.length ? 'warning' : 'neutral'}
							hint={translate('budget.outlook.recurringHint', {count: recurring.length, increases: increases.length})}
						/>
					</Col>
				</Row>

				<Card size="small" title={translate('budget.outlook.plannedTitle')}>
					<Space orientation="vertical" className="w-full">
						<Form<PlannedExpenseForm> form={form} layout="inline" onFinish={add} className="gap-y-2">
							<Form.Item name="name" rules={[{required: true}]}>
								<Input placeholder={translate('budget.outlook.namePlaceholder')} />
							</Form.Item>
							<Form.Item name="month" rules={[{required: true}]}>
								<DatePicker picker="month" format="MM/YYYY" placeholder={translate('budget.month')} disabledDate={(day) => day.isBefore(dayjs(), 'month')} />
							</Form.Item>
							<Form.Item name="amountEuros" rules={[{required: true}]}>
								<InputNumber min={1} step={50} suffix="€" placeholder={translate('budget.outlook.amount')} />
							</Form.Item>
							<Form.Item name="categoryId">
								<Select allowClear showSearch optionFilterProp="label" style={{width: 180}} options={categoryOptions} placeholder={translate('budget.category')} />
							</Form.Item>
							<Form.Item>
								<Button type="primary" htmlType="submit" icon={<PlusOutlined />} loading={createMutation.isPending}>
									{translate('buttons.create')}
								</Button>
							</Form.Item>
						</Form>
						<Table<PlannedExpenseDto>
							size="small"
							rowKey="id"
							pagination={false}
							dataSource={[...(data?.planned ?? [])]}
							locale={{emptyText: translate('budget.outlook.plannedEmpty')}}
							columns={[
								{title: translate('budget.outlook.name'), dataIndex: 'name', sorter: (a, b) => compareText(a.name, b.name)},
								{title: translate('budget.month'), dataIndex: 'month', defaultSortOrder: 'ascend', sorter: (a, b) => compareText(a.month, b.month), render: (value: string) => monthLabel(value)},
								{title: translate('budget.category'), dataIndex: 'categoryName', render: (name: string | null) => name ?? '—'},
								{title: translate('budget.outlook.amount'), dataIndex: 'amountCents', align: 'right', sorter: (a, b) => a.amountCents - b.amountCents, render: (cents: number) => money(cents)},
								{
									title: translate('budget.outlook.monthly'),
									dataIndex: 'monthlyProvisionCents',
									align: 'right',
									render: (cents: number, line) =>
										line.past ? (
											<Tag>{translate('budget.outlook.past')}</Tag>
										) : (
											<TrendValue value={translate('budget.outlook.monthlyValue', {amount: money(cents), count: line.monthsLeft})} tone="warning" />
										),
								},
								{
									key: 'delete',
									align: 'right',
									render: (_, line) => (
										<Popconfirm
											title={translate('budget.outlook.deleteConfirm')}
											okText={translate('buttons.delete')}
											cancelText={translate('buttons.cancel')}
											onConfirm={() => remove({resource: 'planned-expenses', id: line.id}, {onSuccess: refresh})}
										>
											<Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label={translate('buttons.delete')} />
										</Popconfirm>
									),
								},
							]}
						/>
					</Space>
				</Card>

				<Card size="small" title={translate('budget.outlook.seasonalTitle')}>
					{seasons.length ? (
						<List
							size="small"
							dataSource={seasons}
							renderItem={(season) => (
								<List.Item>
									<Space orientation="vertical" size={2} className="w-full">
										<Space wrap>
											<Tag icon={<CalendarOutlined />} color="orange">
												{monthLabel(season.month)}
											</Tag>
											<Typography.Text>
												{translate('budget.outlook.seasonLine', {expected: money(season.expectedCents), extra: money(season.extraCents), years: season.years})}
											</Typography.Text>
										</Space>
										<Typography.Text type="secondary" className="text-xs">
											{season.items
												.slice(0, 4)
												.map((item) => translate('budget.outlook.seasonItem', {name: item.categoryName ?? translate('budget.outlook.uncategorized'), extra: money(item.extraCents)}))
												.join(' · ')}
										</Typography.Text>
									</Space>
								</List.Item>
							)}
						/>
					) : (
						<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={translate('budget.outlook.seasonalEmpty')} />
					)}
				</Card>

				<Card size="small" title={translate('budget.outlook.recurringTitle')}>
					{increases.length > 0 && <Alert className="!mb-3" type="warning" showIcon title={translate('budget.outlook.increases', {count: increases.length})} />}
					<Table<RecurringChargeDto>
						size="small"
						rowKey="key"
						dataSource={[...recurring]}
						pagination={{pageSize: 15, hideOnSinglePage: true}}
						columns={[
							{title: translate('budget.outlook.charge'), dataIndex: 'label', sorter: (a, b) => compareText(a.label, b.label)},
							{
								title: translate('budget.outlook.cadence'),
								dataIndex: 'cadence',
								render: (cadence: string) => <Tag>{translate(`budget.outlook.cadences.${cadence}`)}</Tag>,
							},
							{
								title: translate('budget.outlook.lastAmount'),
								dataIndex: 'lastAmountCents',
								align: 'right',
								render: (cents: number, charge) => (
									<Space>
										{money(cents)}
										{charge.changeRatio !== null && (
											<Tag icon={charge.changeRatio > 0 ? <RiseOutlined /> : <FallOutlined />} color={charge.changeRatio > 0 ? 'red' : 'green'}>
												{translate('budget.outlook.change', {ratio: percent(charge.changeRatio, 0), previous: money(charge.previousAmountCents)})}
											</Tag>
										)}
									</Space>
								),
							},
							{
								title: translate('budget.outlook.monthlyCost'),
								dataIndex: 'monthlyCostCents',
								align: 'right',
								defaultSortOrder: 'descend',
								sorter: (a, b) => a.monthlyCostCents - b.monthlyCostCents,
								render: (cents: number) => money(cents),
							},
							{title: translate('budget.outlook.nextDate'), dataIndex: 'nextDate', render: (value: string) => date(value)},
						]}
					/>
				</Card>
			</Space>
		</PageState>
	);
};

export default BudgetOutlookPanel;
