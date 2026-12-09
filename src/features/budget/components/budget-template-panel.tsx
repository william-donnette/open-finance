import {PlusOutlined} from '@ant-design/icons';
import {useCurrency} from '@core/hooks/useCurrency';
import {useMetric} from '@core/hooks/useMetric';
import type {BudgetSuggestionDto, BudgetTemplateLineDto} from '@core/interfaces/api';
import {CATEGORY_GROUPS, type CategoryGroup} from '@core/interfaces/finance';
import {isAutoSavingsCategoryName} from '@core/metrics/budget';
import {useCreate, useTranslate} from '@refinedev/core';
import KpiCard from '@ui/kpi-card';
import {signVisual} from '@ui/metric-tone';
import PageState from '@ui/page-state';
import PieDistributionChart, {type PieSliceItem} from '@ui/pie-distribution-chart';
import {compareText} from '@ui/table-sorters';
import BudgetSuggestedCell from '@features/budget/components/budget-suggested-cell';
import ShowZeroSwitch from '@features/budget/components/show-zero-switch';
import {Alert, Button, Card, Col, Form, Input, InputNumber, Row, Select, Space, Table, Tag} from 'antd';
import {useState, type FunctionComponent} from 'react';

interface BudgetTemplatePanelProps {
	onUpdated: () => void;
}

interface NewCategoryForm {
	name: string;
	group: CategoryGroup;
	plannedEuros?: number | null;
}

const EXPENSE_GROUPS: ReadonlyArray<CategoryGroup> = ['besoins', 'envies', 'remboursements'];
const ALLOCATION_GROUPS: ReadonlyArray<CategoryGroup> = ['besoins', 'envies', 'remboursements', 'epargne'];

/**
 * Budget type par défaut : chaque montant défini ici s'applique automatiquement à tous les mois
 * futurs qui n'ont pas de personnalisation spécifique.
 */
const BudgetTemplatePanel: FunctionComponent<BudgetTemplatePanelProps> = ({onUpdated}) => {
	const translate = useTranslate();
	const {money, moneyShort, percent} = useCurrency();
	const template = useMetric<Array<BudgetTemplateLineDto>>('budget-templates/view');
	const suggestion = useMetric<BudgetSuggestionDto>('metrics/budget-suggestion');
	const {mutate: saveTemplate} = useCreate();
	const {mutate: createCategory, mutation: categoryMutation} = useCreate();
	const [form] = Form.useForm<NewCategoryForm>();
	const [showZero, setShowZero] = useState(false);

	const lines = template.data ?? [];
	const zeroCount = lines.filter((line) => line.plannedCents === 0).length;
	const displayedLines = showZero ? lines : lines.filter((line) => line.plannedCents !== 0);
	const suggested = new Map((suggestion.data?.lines ?? []).map((line) => [line.categoryId, line]));
	const plannedIncomeCents = lines.filter((l) => l.group === 'revenus').reduce((sum, l) => sum + l.plannedCents, 0);
	const plannedExpensesCents = lines.filter((l) => EXPENSE_GROUPS.includes(l.group)).reduce((sum, l) => sum + l.plannedCents, 0);
	const plannedSavingsCents = lines.filter((l) => l.group === 'epargne').reduce((sum, l) => sum + l.plannedCents, 0);
	const plannedBalanceCents = plannedIncomeCents - plannedExpensesCents - plannedSavingsCents || 0;

	const balanceVisual = signVisual(plannedBalanceCents, {zeroTone: 'warning'});
	const expensesTone =
		plannedIncomeCents > 0
			? plannedExpensesCents > plannedIncomeCents
				? 'critical'
				: plannedExpensesCents > plannedIncomeCents * 0.85
					? 'warning'
					: 'good'
			: plannedExpensesCents > 0
				? 'warning'
				: 'neutral';

	const groupSlices: Array<PieSliceItem> = ALLOCATION_GROUPS.map((group) => ({
		key: group,
		label: translate(`categoryGroups.${group}`),
		value: lines.filter((l) => l.group === group).reduce((sum, l) => sum + l.plannedCents, 0) / 100,
	}));

	const saveLine = (line: BudgetTemplateLineDto, euros: number): void => {
		const plannedCents = Math.max(0, Math.round(euros * 100)) || 0;
		if (plannedCents === line.plannedCents) {
			return;
		}
		saveTemplate(
			{
				resource: 'budget-templates',
				values: {categoryId: line.categoryId, plannedCents},
				successNotification: () => ({type: 'success', message: translate('budget.templateSaved')}),
			},
			{
				onSuccess: () => {
					template.refetch();
					onUpdated();
				},
			}
		);
	};

	const addCategory = (values: NewCategoryForm): void => {
		createCategory(
			{resource: 'categories', values: {name: values.name, group: values.group}, successNotification: false},
			{
				onSuccess: (response) => {
					const createdId = Number(response.data.id);
					const plannedCents = Math.max(0, Math.round((values.plannedEuros ?? 0) * 100)) || 0;
					const finish = () => {
						form.resetFields();
						template.refetch();
						onUpdated();
					};
					if (createdId && plannedCents > 0) {
						saveTemplate(
							{
								resource: 'budget-templates',
								values: {categoryId: createdId, plannedCents},
								successNotification: () => ({type: 'success', message: translate('budget.templateSaved')}),
							},
							{onSuccess: finish}
						);
					} else {
						setShowZero(true);
						finish();
					}
				},
			}
		);
	};

	return (
		<PageState isLoading={template.isLoading} isError={template.isError} errorTitle={translate('errors.loading')}>
			<Space orientation="vertical" size="middle" className="w-full">
				<Alert type="info" showIcon title={translate('budget.templateHint')} />
				<Row gutter={[16, 16]}>
					<Col xs={12} xl={6}>
						<KpiCard
							title={translate('budget.income')}
							value={moneyShort(plannedIncomeCents)}
							tone={plannedIncomeCents > 0 ? 'good' : 'warning'}
							trend={plannedIncomeCents > 0 ? 'up' : 'none'}
						/>
					</Col>
					<Col xs={12} xl={6}>
						<KpiCard
							title={translate('budget.expenses')}
							value={moneyShort(plannedExpensesCents)}
							tone={expensesTone}
							trend={expensesTone === 'critical' ? 'up' : expensesTone === 'good' ? 'down' : 'none'}
						/>
					</Col>
					<Col xs={12} xl={6}>
						<KpiCard
							title={translate('budget.savings')}
							value={moneyShort(plannedSavingsCents)}
							tone={plannedSavingsCents > 0 ? 'good' : 'warning'}
							trend={plannedSavingsCents > 0 ? 'up' : 'none'}
						/>
					</Col>
					<Col xs={12} xl={6}>
						<KpiCard
							title={translate('budget.balance')}
							value={money(plannedBalanceCents)}
							tone={balanceVisual.tone}
							trend={balanceVisual.trend}
						/>
					</Col>
				</Row>

				<Card size="small" title={translate('budget.templateAddCategory')}>
					<Form<NewCategoryForm> form={form} layout="inline" onFinish={addCategory} initialValues={{group: 'besoins'}} className="gap-y-2">
						<Form.Item name="name" rules={[{required: true}]}>
							<Input placeholder={translate('budget.categoryPlaceholder')} />
						</Form.Item>
						<Form.Item name="group" rules={[{required: true}]}>
							<Select
								style={{width: 170}}
								options={CATEGORY_GROUPS.map((group) => ({value: group, label: translate(`categoryGroups.${group}`)}))}
							/>
						</Form.Item>
						<Form.Item name="plannedEuros">
							<InputNumber min={0} step={10} suffix="€" placeholder={translate('budget.planned')} />
						</Form.Item>
						<Form.Item>
							<Button type="primary" htmlType="submit" icon={<PlusOutlined />} loading={categoryMutation.isPending}>
								{translate('buttons.create')}
							</Button>
						</Form.Item>
					</Form>
				</Card>

				<Row gutter={[16, 16]}>
					<Col xs={24} xl={15}>
						<Card
							size="small"
							title={translate('budget.templateTitle')}
							extra={<ShowZeroSwitch hiddenCount={zeroCount} checked={showZero} onChange={setShowZero} />}
						>
							<Table<BudgetTemplateLineDto>
								size="small"
								rowKey="categoryId"
								pagination={false}
								dataSource={[...displayedLines]}
								columns={[
									{title: translate('budget.category'), dataIndex: 'categoryName', sorter: (a, b) => compareText(a.categoryName, b.categoryName)},
									{
										title: translate('budget.group'),
										dataIndex: 'group',
										sorter: (a, b) => compareText(translate(`categoryGroups.${a.group}`), translate(`categoryGroups.${b.group}`)),
										render: (group: CategoryGroup) => <Tag>{translate(`categoryGroups.${group}`)}</Tag>,
										filters: CATEGORY_GROUPS.map((group) => ({text: translate(`categoryGroups.${group}`), value: group})),
										onFilter: (value, line) => line.group === value,
									},
									{
										title: translate('budget.templateMonthlyAmount'),
										dataIndex: 'plannedCents',
										align: 'right',
										sorter: (a, b) => a.plannedCents - b.plannedCents,
										render: (_, line) =>
											line.group === 'epargne' && isAutoSavingsCategoryName(line.categoryName) ? (
												<Space size={6}>
													<Tag color="cyan">{translate('budget.lineAuto')}</Tag>
													<span>{money(line.plannedCents)}</span>
												</Space>
											) : (
												<InputNumber
													key={`tpl-${line.categoryId}-${line.plannedCents}`}
													size="small"
													min={0}
													step={10}
													defaultValue={line.plannedCents / 100}
													suffix="€"
													onBlur={(event) => saveLine(line, Number(event.target.value.replace(/\s/g, '').replace(',', '.')) || 0)}
													aria-label={translate('budget.templateMonthlyAmount')}
												/>
											),
									},
									{
										title: translate('budget.suggestion.suggested'),
										key: 'suggested',
										align: 'right',
										sorter: (a, b) => (suggested.get(a.categoryId)?.suggestedCents ?? 0) - (suggested.get(b.categoryId)?.suggestedCents ?? 0),
										render: (_, line) => <BudgetSuggestedCell item={suggested.get(line.categoryId)} />,
									},
								]}
							/>
						</Card>
					</Col>
					<Col xs={24} xl={9}>
						<Card size="small" title={translate('budget.templateDistributionPie')} className="h-full">
							<PieDistributionChart
								items={groupSlices}
								formatValue={(euros) => moneyShort(euros * 100)}
								formatShare={(share) => percent(share, 0)}
								height={270}
							/>
						</Card>
					</Col>
				</Row>
			</Space>
		</PageState>
	);
};

export default BudgetTemplatePanel;
