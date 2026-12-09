'use client';

import {CopyOutlined, TagOutlined, UndoOutlined} from '@ant-design/icons';
import {useAction} from '@core/hooks/useAction';
import {useCurrency} from '@core/hooks/useCurrency';
import {useMetric} from '@core/hooks/useMetric';
import type {BudgetDto, BudgetForecastMonthDto, BudgetHistoryPointDto, BudgetPlanMode} from '@core/interfaces/api';
import {SPENDING_GROUPS, type SpendingGroup} from '@core/interfaces/finance';
import BudgetHistoryPanel from '@features/budget/components/budget-history-panel';
import BudgetLinesTable from '@features/budget/components/budget-lines-table';
import BudgetOutlookPanel from '@features/budget/components/budget-outlook-panel';
import BudgetTrendsCard from '@features/budget/components/budget-trends-card';
import CategorizationPanel from '@features/budget/components/categorization-panel';
import BudgetTemplatePanel from '@features/budget/components/budget-template-panel';
import ShowZeroSwitch from '@features/budget/components/show-zero-switch';
import CategoryCreateModal from '@features/settings/components/category-create-modal';
import {useTranslate} from '@refinedev/core';
import KpiCard from '@ui/kpi-card';
import {signVisual, thresholdVisual, toneColor, type MetricTone} from '@ui/metric-tone';
import PageState from '@ui/page-state';
import PieDistributionChart, {type PieSliceItem} from '@ui/pie-distribution-chart';
import {compareText} from '@ui/table-sorters';
import TrendValue from '@ui/trend-value';
import {Alert, Button, Card, Col, DatePicker, Popconfirm, Progress, Row, Space, Table, Tabs, Tag, Typography} from 'antd';
import dayjs from 'dayjs';
import {useState, type FunctionComponent} from 'react';

const FORECAST_MONTHS = 6;

const PLAN_MODE_COLOR: Record<BudgetPlanMode, string> = {
	default: 'blue',
	custom: 'warning',
	none: 'default',
};

/** Couleur sémantique d'un poste 50/30/20 par rapport à sa cible (vert respecté, orange proche, rouge dépassé). */
const splitGroupTone = (group: SpendingGroup, share: number | null, reference: number): MetricTone => {
	if (share === null) {
		return 'neutral';
	}
	if (group === 'epargne') {
		if (share >= reference) {
			return 'good';
		}
		return share >= reference * 0.7 ? 'warning' : 'critical';
	}
	if (share > reference) {
		return 'critical';
	}
	return share > reference * 0.85 ? 'warning' : 'good';
};

/** Budget du mois (par défaut ou personnalisé), camemberts de répartition, budget type, historique et prévisionnel. */
const BudgetPage: FunctionComponent = () => {
	const translate = useTranslate();
	const {money, moneyShort, percent, month: monthLabel} = useCurrency();
	const [month, setMonth] = useState(dayjs().format('YYYY-MM'));
	const [activeTab, setActiveTab] = useState('month');
	const [creatingCategory, setCreatingCategory] = useState(false);
	const [showZero, setShowZero] = useState(false);
	const budget = useMetric<BudgetDto>('metrics/budget', {month});
	const history = useMetric<Array<BudgetHistoryPointDto>>('metrics/budget-history');
	const forecast = useMetric<Array<BudgetForecastMonthDto>>('metrics/budget-forecast', {months: FORECAST_MONTHS});
	const resetMonth = useAction('budget/month-mode', 'budget.resetToDefaultDone');
	const saveAsDefault = useAction('budget/month-mode', 'budget.savedAsDefaultDone');
	const data = budget.data;

	const refreshBudgetViews = (): void => {
		budget.refetch();
		forecast.refetch();
		history.refetch();
	};

	const monthTab = data && (() => {
		const savingsVisual = signVisual(data.savingsCents, {zeroTone: 'warning'});
		const savingsRateVisual = thresholdVisual(data.savingsRate, {goodMin: 0.2, warningMin: 0});
		const expensesTone: MetricTone =
			data.incomeCents > 0
				? data.expensesCents > data.incomeCents
					? 'critical'
					: data.expensesCents > data.incomeCents * 0.85
						? 'warning'
						: 'good'
				: data.expensesCents > 0
					? 'warning'
					: 'neutral';
		const expensesTrend =
			data.rollingExpenses3mCents && data.rollingExpenses3mCents > 0
				? data.expensesCents > data.rollingExpenses3mCents * 1.05
					? 'up'
					: data.expensesCents < data.rollingExpenses3mCents * 0.95
						? 'down'
						: 'none'
				: expensesTone === 'critical'
					? 'up'
					: 'none';

		const expenseLines = data.lines.filter(
			(line) => line.group === 'besoins' || line.group === 'envies' || line.group === 'remboursements'
		);
		const plannedIncomeCents = data.lines.filter((line) => line.group === 'revenus').reduce((sum, l) => sum + l.plannedCents, 0);
		const plannedExpensesCents = data.lines
			.filter((line) => line.group === 'besoins' || line.group === 'envies' || line.group === 'remboursements')
			.reduce((sum, l) => sum + l.plannedCents, 0);
		const plannedSavingsCents = data.lines.filter((line) => line.group === 'epargne').reduce((sum, l) => sum + l.plannedCents, 0);
		const hasActualExpenses = expenseLines.some((line) => line.actualCents > 0);
		const categorySlices: Array<PieSliceItem> = expenseLines.map((line) => ({
			key: String(line.categoryId),
			label: line.categoryName,
			value: (hasActualExpenses ? line.actualCents : line.plannedCents) / 100,
		}));
		const splitSlices: Array<PieSliceItem> = SPENDING_GROUPS.map((group) => ({
			key: group,
			label: translate(`categoryGroups.${group}`),
			value: Math.max(0, data.split[group].amountCents) / 100,
		}));

		const zeroCount = data.lines.filter((line) => line.plannedCents === 0 && line.actualCents === 0).length;
		const displayedLines = showZero
			? data.lines
			: data.lines.filter((line) => line.plannedCents !== 0 || line.actualCents !== 0);

		return (
			<Space orientation="vertical" size="middle" className="w-full">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<Space wrap>
						<Tag color={PLAN_MODE_COLOR[data.planMode]}>{translate(`budget.planModes.${data.planMode}`)}</Tag>
						<Typography.Text type="secondary" className="text-xs">
							{translate(`budget.planModeHints.${data.planMode}`)}
						</Typography.Text>
					</Space>
					<Space wrap>
						{data.planMode === 'none' && (
							<Button size="small" onClick={() => setActiveTab('template')}>
								{translate('budget.configureDefault')}
							</Button>
						)}
						{data.planMode === 'custom' && (
							<Popconfirm
								title={translate('budget.resetToDefaultConfirm')}
								okText={translate('budget.resetToDefault')}
								cancelText={translate('buttons.cancel')}
								onConfirm={() => void resetMonth.run({action: 'reset', month}).then(refreshBudgetViews)}
							>
								<Button size="small" icon={<UndoOutlined />} loading={resetMonth.isRunning}>
									{translate('budget.resetToDefault')}
								</Button>
							</Popconfirm>
						)}
						{data.planMode === 'custom' && (
							<Popconfirm
								title={translate('budget.saveAsDefaultConfirm')}
								okText={translate('budget.saveAsDefault')}
								cancelText={translate('buttons.cancel')}
								onConfirm={() => void saveAsDefault.run({action: 'save-as-default', month}).then(refreshBudgetViews)}
							>
								<Button size="small" icon={<CopyOutlined />} loading={saveAsDefault.isRunning}>
									{translate('budget.saveAsDefault')}
								</Button>
							</Popconfirm>
						)}
					</Space>
				</div>

				{data.source === 'aucune' && data.planMode === 'none' && <Alert type="info" showIcon title={translate('budget.noData')} />}
				{data.isForecast && <Alert type="info" showIcon title={translate('budget.isForecast')} />}

				<Row gutter={[16, 16]}>
					<Col xs={12} xl={6}>
						<KpiCard
							title={translate('budget.income')}
							value={moneyShort(data.incomeCents)}
							tone={data.incomeCents > 0 ? 'good' : 'warning'}
							trend={data.incomeCents > 0 ? 'up' : 'none'}
							hint={
								plannedIncomeCents > 0
									? translate('budget.plannedAndSource', {planned: moneyShort(plannedIncomeCents), source: translate(`budget.sources.${data.source}`)})
									: translate(`budget.sources.${data.source}`)
							}
						/>
					</Col>
					<Col xs={12} xl={6}>
						<KpiCard
							title={translate('budget.expenses')}
							value={moneyShort(data.expensesCents)}
							tone={expensesTone}
							trend={expensesTrend}
							hint={
								plannedExpensesCents > 0
									? translate('budget.plannedAndRolling', {planned: moneyShort(plannedExpensesCents), m3: moneyShort(data.rollingExpenses3mCents)})
									: translate('budget.rollingExpenses', {m3: moneyShort(data.rollingExpenses3mCents), m12: moneyShort(data.rollingExpenses12mCents)})
							}
						/>
					</Col>
					<Col xs={12} xl={6}>
						<KpiCard
							title={translate('budget.savings')}
							value={moneyShort(data.savingsCents)}
							tone={savingsVisual.tone}
							trend={savingsVisual.trend}
							hint={plannedSavingsCents > 0 ? translate('budget.plannedTargetHint', {planned: moneyShort(plannedSavingsCents)}) : undefined}
						/>
					</Col>
					<Col xs={12} xl={6}>
						<KpiCard
							title={translate('budget.savingsRate')}
							value={percent(data.savingsRate)}
							tone={savingsRateVisual.tone}
							trend={savingsRateVisual.trend}
							hint={translate('budget.rateTargetHint', {target: percent(data.split.epargne.reference, 0)})}
						/>
					</Col>
				</Row>
				<Row gutter={[16, 16]}>
					<Col xs={24} xl={15}>
						<Card
							size="small"
							title={translate('budget.lines')}
							extra={<ShowZeroSwitch hiddenCount={zeroCount} checked={showZero} onChange={setShowZero} />}
						>
							<BudgetLinesTable month={month} lines={displayedLines} onSaved={refreshBudgetViews} />
						</Card>
					</Col>
					<Col xs={24} xl={9}>
						<Space orientation="vertical" size="middle" className="w-full">
							<BudgetTrendsCard month={month} onManageOutlook={() => setActiveTab('outlook')} />
							<Card size="small" title={translate(hasActualExpenses ? 'budget.expensesPieTitle' : 'budget.plannedPieTitle')}>
								<PieDistributionChart
									items={categorySlices}
									formatValue={(euros) => moneyShort(euros * 100)}
									formatShare={(share) => percent(share, 0)}
									height={240}
								/>
							</Card>
							<Card size="small" title={translate('budget.split')}>
								<Space orientation="vertical" className="w-full">
									<PieDistributionChart
										items={splitSlices}
										formatValue={(euros) => moneyShort(euros * 100)}
										formatShare={(share) => percent(share, 0)}
										height={200}
									/>
									{SPENDING_GROUPS.map((group) => {
										const part = data.split[group];
										const tone = splitGroupTone(group, part.share, part.reference);
										const zeroCount = data.lines.filter((line) => line.plannedCents === 0 && line.actualCents === 0).length;
		const displayedLines = showZero
			? data.lines
			: data.lines.filter((line) => line.plannedCents !== 0 || line.actualCents !== 0);

		return (
											<div key={group}>
												<div className="flex justify-between text-sm">
													<Typography.Text>{translate(`categoryGroups.${group}`)}</Typography.Text>
													<TrendValue
														value={translate('budget.splitValue', {amount: moneyShort(part.amountCents), share: percent(part.share), reference: percent(part.reference, 0)})}
														tone={tone}
													/>
												</div>
												<Progress
													percent={Math.min(100, Math.round((part.share ?? 0) * 100))}
													strokeColor={toneColor(tone)}
													showInfo={false}
													size="small"
												/>
											</div>
										);
									})}
									<Typography.Text type="secondary" className="text-xs">
										{translate('budget.splitHint')}
									</Typography.Text>
								</Space>
							</Card>
						</Space>
					</Col>
				</Row>
			</Space>
		);
	})();

	const historyTab = <BudgetHistoryPanel points={history.data ?? []} />;

	const forecastRows = forecast.data ?? [];
	const forecastTab = (
		<Card size="small" title={translate('budget.forecastTitle')}>
			<Table<BudgetForecastMonthDto>
				size="small"
				rowKey="month"
				pagination={false}
				loading={forecast.isLoading}
				dataSource={forecastRows}
				columns={[
					{
						title: translate('budget.month'),
						dataIndex: 'month',
						sorter: (a, b) => compareText(a.month, b.month),
						render: (key: string) => monthLabel(key),
					},
					{
						title: translate('budget.planModeColumn'),
						dataIndex: 'planMode',
						sorter: (a, b) => compareText(a.planMode, b.planMode),
						render: (mode: BudgetPlanMode) => <Tag color={PLAN_MODE_COLOR[mode]}>{translate(`budget.planModes.${mode}`)}</Tag>,
					},
					{
						title: translate('budget.income'),
						dataIndex: 'plannedIncomeCents',
						align: 'right',
						sorter: (a, b) => a.plannedIncomeCents - b.plannedIncomeCents,
						render: (cents: number) => <TrendValue value={money(cents)} tone={cents > 0 ? 'good' : 'neutral'} />,
					},
					{
						title: translate('budget.expenses'),
						dataIndex: 'plannedExpensesCents',
						align: 'right',
						sorter: (a, b) => a.plannedExpensesCents - b.plannedExpensesCents,
						render: (cents: number, row) => {
							const tone = row.plannedIncomeCents > 0 && cents > row.plannedIncomeCents ? 'critical' : cents > 0 ? 'warning' : 'neutral';
							return <TrendValue value={money(cents)} tone={tone} />;
						},
					},
					{
						title: translate('budget.oneOff'),
						dataIndex: 'plannedOneOffCents',
						align: 'right',
						render: (cents: number) => (cents > 0 ? <TrendValue value={money(cents)} tone="warning" /> : '—'),
					},
					{
						title: translate('budget.savings'),
						dataIndex: 'plannedSavingsCents',
						align: 'right',
						sorter: (a, b) => a.plannedSavingsCents - b.plannedSavingsCents,
						render: (cents: number) => <TrendValue value={money(cents)} tone={cents > 0 ? 'good' : 'neutral'} />,
					},
					{
						title: translate('budget.balance'),
						dataIndex: 'plannedBalanceCents',
						align: 'right',
						sorter: (a, b) => a.plannedBalanceCents - b.plannedBalanceCents,
						render: (cents: number) => {
							const visual = signVisual(cents, {zeroTone: 'warning'});
							return <TrendValue value={money(cents)} tone={visual.tone} trend={visual.trend} strong />;
						},
					},
					{
						title: translate('budget.projectedWealth'),
						dataIndex: 'projectedWealthCents',
						align: 'right',
						sorter: (a, b) => a.projectedWealthCents - b.projectedWealthCents,
						render: (cents: number, _, index) => {
							const prev = index > 0 ? forecastRows[index - 1]?.projectedWealthCents : undefined;
							const delta = prev !== undefined ? cents - prev : cents;
							const visual = signVisual(delta, {zeroTone: 'warning'});
							return <TrendValue value={moneyShort(cents)} tone={visual.tone} trend={visual.trend} strong />;
						},
					},
				]}
			/>
			<Typography.Text type="secondary" className="text-xs">
				{translate('budget.forecastHint')}
			</Typography.Text>
		</Card>
	);

	return (
		<Space orientation="vertical" size="middle" className="w-full">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<Typography.Title level={3} className="!m-0">
					{translate('budget.title')}
				</Typography.Title>
				<Space wrap>
					{activeTab === 'month' && (
						<DatePicker
							picker="month"
							allowClear={false}
							value={dayjs(`${month}-01`)}
							format="MM/YYYY"
							onChange={(value) => value && setMonth(value.format('YYYY-MM'))}
							aria-label={translate('budget.month')}
						/>
					)}
					<Button icon={<TagOutlined />} onClick={() => setCreatingCategory(true)}>
						{translate('categories.createButton')}
					</Button>
				</Space>
			</div>
			<PageState isLoading={budget.isLoading} isError={budget.isError} errorTitle={translate('errors.loading')}>
				<Tabs
					activeKey={activeTab}
					onChange={setActiveTab}
					items={[
						{key: 'month', label: translate('budget.tabs.month'), children: monthTab},
						{key: 'categorize', label: translate('budget.tabs.categorize'), children: <CategorizationPanel onUpdated={refreshBudgetViews} />},
						{key: 'template', label: translate('budget.tabs.template'), children: <BudgetTemplatePanel onUpdated={refreshBudgetViews} />},
						{key: 'outlook', label: translate('budget.tabs.outlook'), children: <BudgetOutlookPanel onUpdated={refreshBudgetViews} />},
						{key: 'forecast', label: translate('budget.tabs.forecast'), children: forecastTab},
						{key: 'history', label: translate('budget.tabs.history'), children: historyTab},
					]}
				/>
			</PageState>
			<CategoryCreateModal open={creatingCategory} onClose={() => setCreatingCategory(false)} onCreated={refreshBudgetViews} />
		</Space>
	);
};

export default BudgetPage;
