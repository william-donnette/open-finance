import {CheckOutlined, SyncOutlined} from '@ant-design/icons';
import {useCurrency} from '@core/hooks/useCurrency';
import type {UncategorizedGroupDto} from '@core/interfaces/api';
import {useCategorization} from '@features/budget/hooks/useCategorization';
import {useList, useTranslate} from '@refinedev/core';
import PageState from '@ui/page-state';
import {compareText} from '@ui/table-sorters';
import {Alert, Button, Card, Select, Space, Table, Tooltip, Typography} from 'antd';
import {useState, type FunctionComponent} from 'react';

interface SimpleCategory {
	id: number;
	name: string;
	group: string;
}

interface CategorizationPanelProps {
	onUpdated: () => void;
}

/**
 * Catégorisation en masse : les dépenses sans catégorie sont regroupées par marchand ; l'utilisateur choisit une
 * catégorie et la règle s'applique à toutes les opérations du marchand et aux relevés suivants.
 */
const CategorizationPanel: FunctionComponent<CategorizationPanelProps> = ({onUpdated}) => {
	const translate = useTranslate();
	const {money, date} = useCurrency();
	const state = useCategorization();
	const categoriesQuery = useList<SimpleCategory>({resource: 'categories', pagination: {mode: 'off'}});
	const [choices, setChoices] = useState<Record<string, number>>({});

	const categoryOptions = (categoriesQuery.result.data ?? [])
		.filter((category) => category.group !== 'revenus')
		.map((category) => ({value: category.id, label: category.name}));
	const groups = state.groups.data ?? [];
	const ready = groups.flatMap((group) => {
		const categoryId = choices[group.pattern];
		return categoryId ? [{pattern: group.pattern, categoryId}] : [];
	});
	const totalCents = groups.reduce((sum, group) => sum + group.totalCents, 0);

	const apply = async (items: ReadonlyArray<{pattern: string; categoryId: number}>): Promise<void> => {
		await state.apply(items);
		setChoices((current) => Object.fromEntries(Object.entries(current).filter(([pattern]) => !items.some((item) => item.pattern === pattern))));
		onUpdated();
	};

	return (
		<PageState isLoading={state.groups.isLoading} isError={state.groups.isError} errorTitle={translate('errors.loading')}>
			<Space orientation="vertical" size="middle" className="w-full">
				<Alert type="info" showIcon title={translate('categorization.hint')} />
				<Card
					size="small"
					title={translate('categorization.title', {count: groups.length, amount: money(totalCents)})}
					extra={
						<Space wrap>
							<Button icon={<SyncOutlined />} loading={state.recategorizing} onClick={() => void state.recategorize().then(onUpdated)}>
								{translate('categorization.recategorize')}
							</Button>
							<Button type="primary" icon={<CheckOutlined />} loading={state.applying} disabled={!ready.length} onClick={() => void apply(ready)}>
								{translate('categorization.applyAll', {count: ready.length})}
							</Button>
						</Space>
					}
				>
					<Table<UncategorizedGroupDto>
						size="small"
						rowKey="pattern"
						dataSource={groups}
						pagination={{pageSize: 20, hideOnSinglePage: true}}
						columns={[
							{
								title: translate('categorization.merchant'),
								dataIndex: 'pattern',
								sorter: (a, b) => compareText(a.pattern, b.pattern),
								render: (pattern: string, group) => (
									<Tooltip title={group.examples.join(' — ')}>
										<Typography.Text>{pattern}</Typography.Text>
									</Tooltip>
								),
							},
							{
								title: translate('categorization.count'),
								dataIndex: 'count',
								align: 'right',
								sorter: (a, b) => a.count - b.count,
							},
							{
								title: translate('categorization.total'),
								dataIndex: 'totalCents',
								align: 'right',
								defaultSortOrder: 'descend',
								sorter: (a, b) => a.totalCents - b.totalCents,
								render: (cents: number) => money(cents),
							},
							{
								title: translate('categorization.lastDate'),
								dataIndex: 'lastDate',
								sorter: (a, b) => compareText(a.lastDate, b.lastDate),
								render: (value: string) => date(value),
							},
							{
								title: translate('categorization.category'),
								key: 'category',
								render: (_, group) => (
									<Select
										showSearch
										allowClear
										optionFilterProp="label"
										style={{width: 200}}
										size="small"
										value={choices[group.pattern]}
										options={categoryOptions}
										placeholder={translate('categorization.choose')}
										onChange={(value: number | undefined) =>
											setChoices((current) => {
												const next = {...current};
												if (value === undefined) {
													delete next[group.pattern];
												} else {
													next[group.pattern] = value;
												}
												return next;
											})
										}
										aria-label={translate('categorization.category')}
									/>
								),
							},
							{
								key: 'apply',
								align: 'right',
								render: (_, group) => {
									const categoryId = choices[group.pattern];
									return (
										<Button
											size="small"
											icon={<CheckOutlined />}
											disabled={!categoryId}
											loading={state.applying}
											onClick={() => categoryId && void apply([{pattern: group.pattern, categoryId}])}
										>
											{translate('categorization.apply')}
										</Button>
									);
								},
							},
						]}
					/>
				</Card>
			</Space>
		</PageState>
	);
};

export default CategorizationPanel;
