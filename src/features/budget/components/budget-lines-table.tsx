import {useCurrency} from '@core/hooks/useCurrency';
import {useMetric} from '@core/hooks/useMetric';
import type {BudgetLineDto, BudgetSuggestionDto} from '@core/interfaces/api';
import {isAutoSavingsCategoryName} from '@core/metrics/budget';
import BudgetSuggestedCell from '@features/budget/components/budget-suggested-cell';
import {useCreate, useTranslate} from '@refinedev/core';
import {consumptionTone, signVisual, toneColor} from '@ui/metric-tone';
import {compareNullableNumber, compareText} from '@ui/table-sorters';
import TrendValue from '@ui/trend-value';
import {InputNumber, Progress, Space, Table, Tag} from 'antd';
import type {FunctionComponent} from 'react';

interface BudgetLinesTableProps {
	month: string;
	lines: ReadonlyArray<BudgetLineDto>;
	onSaved: () => void;
}

/** Prévu / réel par catégorie : toutes les colonnes sont triables, écarts et jauges colorés en vert / orange / rouge. */
const BudgetLinesTable: FunctionComponent<BudgetLinesTableProps> = ({month, lines, onSaved}) => {
	const translate = useTranslate();
	const {money, percent} = useCurrency();
	const {mutate} = useCreate();
	const suggestion = useMetric<BudgetSuggestionDto>('metrics/budget-suggestion');
	const suggested = new Map((suggestion.data?.lines ?? []).map((line) => [line.categoryId, line]));

	const savePlan = (line: BudgetLineDto, euros: number | null): void => {
		const plannedCents = Math.round((euros ?? 0) * 100) || 0;
		if (plannedCents === line.plannedCents) {
			return;
		}
		mutate(
			{resource: 'budget-plans', values: {month, categoryId: line.categoryId, plannedCents}, successNotification: () => ({type: 'success', message: translate('budget.planSaved')})},
			{onSuccess: onSaved}
		);
	};

	return (
		<Table<BudgetLineDto>
			size="small"
			rowKey="categoryId"
			pagination={false}
			scroll={{x: 'max-content'}}
			dataSource={[...lines]}
			columns={[
				{
					title: translate('budget.category'),
					dataIndex: 'categoryName',
					sorter: (a, b) => compareText(a.categoryName, b.categoryName),
				},
				{
					title: translate('budget.group'),
					dataIndex: 'group',
					sorter: (a, b) => compareText(translate(`categoryGroups.${a.group}`), translate(`categoryGroups.${b.group}`)),
					render: (group: string) => <Tag>{translate(`categoryGroups.${group}`)}</Tag>,
					filters: ['besoins', 'envies', 'epargne', 'revenus', 'remboursements'].map((group) => ({text: translate(`categoryGroups.${group}`), value: group})),
					onFilter: (value, line) => line.group === value,
				},
				{
					title: translate('budget.planned'),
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
							<Space size={6}>
								<Tag color={line.isCustom ? 'warning' : 'blue'}>
									{translate(line.isCustom ? 'budget.lineCustom' : 'budget.lineDefault')}
								</Tag>
								<InputNumber
									key={`${month}-${line.categoryId}-${line.plannedCents}-${line.isCustom ? 'c' : 'd'}`}
									size="small"
									min={0}
									step={10}
									defaultValue={line.plannedCents / 100}
									suffix="€"
									onBlur={(event) => savePlan(line, Number(event.target.value.replace(/\s/g, '').replace(',', '.')) || 0)}
									aria-label={translate('budget.planned')}
								/>
							</Space>
						),
				},
				{
					title: translate('budget.suggestion.suggested'),
					key: 'suggested',
					align: 'right',
					sorter: (a, b) =>
						(suggested.get(a.categoryId)?.suggestedCents ?? 0) -
						(suggested.get(b.categoryId)?.suggestedCents ?? 0),
					render: (_, line) => <BudgetSuggestedCell item={suggested.get(line.categoryId)} />,
				},
				{
					title: translate('budget.actual'),
					dataIndex: 'actualCents',
					align: 'right',
					sorter: (a, b) => a.actualCents - b.actualCents,
					render: (cents: number) => money(cents),
				},
				{
					title: translate('budget.gap'),
					dataIndex: 'gapCents',
					align: 'right',
					sorter: (a, b) => a.gapCents - b.gapCents,
					render: (cents: number, line) => {
						const higherIsBetter = line.group === 'revenus' || line.group === 'epargne';
						const visual = signVisual(cents, {invert: !higherIsBetter});
						return <TrendValue value={money(cents)} tone={visual.tone} strong={cents !== 0} />;
					},
				},
				{
					title: translate('budget.consumption'),
					dataIndex: 'consumption',
					width: 160,
					sorter: (a, b) => compareNullableNumber(a.consumption, b.consumption),
					render: (consumption: number | null, line) => {
						if (consumption === null) {
							return '—';
						}
						const higherIsBetter = line.group === 'revenus' || line.group === 'epargne';
						const tone = consumptionTone(consumption, higherIsBetter);
						return (
							<Progress
								percent={Math.min(100, Math.round(consumption * 100))}
								size="small"
								strokeColor={toneColor(tone)}
								format={() => <TrendValue value={percent(consumption, 0)} tone={tone} />}
							/>
						);
					},
				},
			]}
		/>
	);
};

export default BudgetLinesTable;
