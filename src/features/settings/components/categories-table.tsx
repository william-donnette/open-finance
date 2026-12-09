import {DeleteOutlined, LockOutlined, MergeCellsOutlined, PlusOutlined} from '@ant-design/icons';
import {useAction} from '@core/hooks/useAction';
import {CATEGORY_GROUPS, isProtectedCategoryName, type CategoryGroup} from '@core/interfaces/finance';
import {useTable} from '@refinedev/antd';
import {useCreate, useDelete, useTranslate, useUpdate} from '@refinedev/core';
import {compareText} from '@ui/table-sorters';
import {Button, Form, Input, Popconfirm, Popover, Select, Space, Table, Tag, Tooltip, Typography} from 'antd';
import {useState, type FunctionComponent} from 'react';

interface CategoryRow {
	id: number;
	name: string;
	group: CategoryGroup;
}

interface NewCategoryForm {
	name: string;
	group: CategoryGroup;
}

/**
 * Gestion des catégories dans les Paramètres : ajout, modification du groupe, fusion dans une autre catégorie (opérations,
 * règles et budgets reportés, puis suppression) et suppression si inutilisée.
 */
const CategoriesTable: FunctionComponent = () => {
	const translate = useTranslate();
	const [form] = Form.useForm<NewCategoryForm>();
	const {tableProps, tableQuery} = useTable<CategoryRow>({
		resource: 'categories',
		pagination: {mode: 'off'},
		sorters: {
			initial: [
				{field: 'group', order: 'asc'},
				{field: 'name', order: 'asc'},
			],
		},
		syncWithLocation: false,
	});
	const {mutate: create, mutation: createMutation} = useCreate();
	const {mutate: update} = useUpdate();
	const {mutate: remove} = useDelete();
	const merge = useAction('actions/merge-category', 'categories.merged');
	const [mergeTarget, setMergeTarget] = useState<number | null>(null);

	const groupOptions = CATEGORY_GROUPS.map((group) => ({
		value: group,
		label: translate(`categoryGroups.${group}`),
	}));

	const add = (values: NewCategoryForm): void => {
		create(
			{
				resource: 'categories',
				values: {name: values.name.trim(), group: values.group},
				successNotification: () => ({
					type: 'success',
					message: translate('categories.created'),
				}),
			},
			{
				onSuccess: () => {
					form.resetFields();
					void tableQuery.refetch();
				},
			}
		);
	};

	const save = (row: CategoryRow, values: Partial<CategoryRow>): void =>
		update(
			{
				resource: 'categories',
				id: row.id,
				values,
				successNotification: () => ({
					type: 'success',
					message: translate('settings.saved'),
				}),
			},
			{onSuccess: () => void tableQuery.refetch()}
		);

	return (
		<Space orientation="vertical" size="middle" className="w-full">
			<Form<NewCategoryForm>
				form={form}
				layout="inline"
				onFinish={add}
				initialValues={{group: 'besoins'}}
				className="gap-y-2"
			>
				<Form.Item name="name" rules={[{required: true, max: 100}]}>
					<Input placeholder={translate('budget.categoryPlaceholder')} />
				</Form.Item>
				<Form.Item name="group" rules={[{required: true}]}>
					<Select
						style={{width: 180}}
						options={groupOptions}
						aria-label={translate('categories.group')}
					/>
				</Form.Item>
				<Form.Item>
					<Button
						type="primary"
						htmlType="submit"
						icon={<PlusOutlined />}
						loading={createMutation.isPending}
					>
						{translate('categories.createButton')}
					</Button>
				</Form.Item>
			</Form>

			<Table<CategoryRow>
				{...tableProps}
				rowKey="id"
				size="small"
				scroll={{x: 'max-content'}}
			>
				<Table.Column<CategoryRow>
					dataIndex="name"
					title={translate('categories.name')}
					sorter={(a, b) => compareText(a.name, b.name)}
					render={(value: string, row) => {
						const locked = isProtectedCategoryName(value);
						return (
							<Space size={6} className="w-full">
								<Input
									key={`${row.id}-${value}`}
									size="small"
									defaultValue={value}
									disabled={locked}
									onBlur={(event) => {
										const next = event.target.value.trim();
										if (!locked && next && next !== value) {
											save(row, {name: next});
										}
									}}
									aria-label={translate('categories.name')}
								/>
								{locked && (
									<Tooltip title={translate('categories.protectedHint')}>
										<Tag icon={<LockOutlined />}>{translate('categories.protectedBadge')}</Tag>
									</Tooltip>
								)}
							</Space>
						);
					}}
				/>
				<Table.Column<CategoryRow>
					dataIndex="group"
					title={translate('categories.group')}
					sorter={(a, b) =>
						compareText(
							translate(`categoryGroups.${a.group}`),
							translate(`categoryGroups.${b.group}`)
						)
					}
					render={(value: CategoryGroup, row) => (
						<Select
							size="small"
							className="min-w-44"
							defaultValue={value}
							disabled={isProtectedCategoryName(row.name)}
							options={groupOptions}
							onChange={(next) => save(row, {group: next})}
							aria-label={translate('categories.group')}
						/>
					)}
				/>
				<Table.Column<CategoryRow>
					key="actions"
					align="right"
					render={(_, row) =>
						isProtectedCategoryName(row.name) ? (
							<Tooltip title={translate('categories.protectedHint')}>
								<LockOutlined className="text-gray-400" />
							</Tooltip>
						) : (
							<Space size={4}>
							<Popover
								trigger="click"
								title={translate('categories.mergeTitle', {name: row.name})}
								onOpenChange={() => setMergeTarget(null)}
								content={
									<Space orientation="vertical" size="small" className="w-72">
										<Typography.Text type="secondary" className="text-xs">
											{translate('categories.mergeHint')}
										</Typography.Text>
										<Select<number>
											showSearch
											optionFilterProp="label"
											className="w-full"
											value={mergeTarget ?? undefined}
											onChange={setMergeTarget}
											placeholder={translate('categories.mergeTarget')}
											options={(tableProps.dataSource ?? [])
												.filter((category) => category.id !== row.id)
												.map((category) => ({
													value: category.id,
													label: `${category.name} · ${translate(`categoryGroups.${category.group}`)}`,
												}))}
										/>
										<Button
											type="primary"
											danger
											block
											disabled={mergeTarget === null}
											loading={merge.isRunning}
											onClick={() =>
												void merge
													.run({fromId: row.id, toId: mergeTarget})
													.then(() => void tableQuery.refetch())
											}
										>
											{translate('categories.mergeButton')}
										</Button>
									</Space>
								}
							>
								<Button
									size="small"
									type="text"
									icon={<MergeCellsOutlined />}
									aria-label={translate('categories.mergeButton')}
								/>
							</Popover>
							<Popconfirm
								title={translate('categories.deleteConfirm')}
								okText={translate('buttons.delete')}
								cancelText={translate('buttons.cancel')}
								onConfirm={() =>
									remove(
										{resource: 'categories', id: row.id},
										{onSuccess: () => void tableQuery.refetch()}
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
						)
					}
				/>
			</Table>
		</Space>
	);
};

export default CategoriesTable;
