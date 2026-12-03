import {DeleteOutlined, PlusOutlined} from '@ant-design/icons';
import {CATEGORY_GROUPS, type CategoryGroup} from '@core/interfaces/finance';
import {useTable} from '@refinedev/antd';
import {useCreate, useDelete, useTranslate, useUpdate} from '@refinedev/core';
import {compareText} from '@ui/table-sorters';
import {Button, Form, Input, Popconfirm, Select, Space, Table} from 'antd';
import type {FunctionComponent} from 'react';

interface CategoryRow {
	id: number;
	name: string;
	group: CategoryGroup;
}

interface NewCategoryForm {
	name: string;
	group: CategoryGroup;
}

/** Gestion des catégories dans les Paramètres : ajout, modification du groupe et suppression si inutilisée. */
const CategoriesTable: FunctionComponent = () => {
	const translate = useTranslate();
	const [form] = Form.useForm<NewCategoryForm>();
	const {tableProps, tableQuery} = useTable<CategoryRow>({
		resource: 'categories',
		pagination: {mode: 'off'},
		sorters: {initial: [{field: 'group', order: 'asc'}, {field: 'name', order: 'asc'}]},
		syncWithLocation: false,
	});
	const {mutate: create, mutation: createMutation} = useCreate();
	const {mutate: update} = useUpdate();
	const {mutate: remove} = useDelete();

	const groupOptions = CATEGORY_GROUPS.map((group) => ({value: group, label: translate(`categoryGroups.${group}`)}));

	const add = (values: NewCategoryForm): void => {
		create(
			{
				resource: 'categories',
				values: {name: values.name.trim(), group: values.group},
				successNotification: () => ({type: 'success', message: translate('categories.created')}),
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
			{resource: 'categories', id: row.id, values, successNotification: () => ({type: 'success', message: translate('settings.saved')})},
			{onSuccess: () => void tableQuery.refetch()}
		);

	return (
		<Space orientation="vertical" size="middle" className="w-full">
			<Form<NewCategoryForm> form={form} layout="inline" onFinish={add} initialValues={{group: 'besoins'}} className="gap-y-2">
				<Form.Item name="name" rules={[{required: true, max: 100}]}>
					<Input placeholder={translate('budget.categoryPlaceholder')} />
				</Form.Item>
				<Form.Item name="group" rules={[{required: true}]}>
					<Select style={{width: 180}} options={groupOptions} aria-label={translate('categories.group')} />
				</Form.Item>
				<Form.Item>
					<Button type="primary" htmlType="submit" icon={<PlusOutlined />} loading={createMutation.isPending}>
						{translate('categories.createButton')}
					</Button>
				</Form.Item>
			</Form>

			<Table<CategoryRow> {...tableProps} rowKey="id" size="small" scroll={{x: 'max-content'}}>
				<Table.Column<CategoryRow>
					dataIndex="name"
					title={translate('categories.name')}
					sorter={(a, b) => compareText(a.name, b.name)}
					render={(value: string, row) => (
						<Input
							key={`${row.id}-${value}`}
							size="small"
							defaultValue={value}
							onBlur={(event) => {
								const next = event.target.value.trim();
								if (next && next !== value) {
									save(row, {name: next});
								}
							}}
							aria-label={translate('categories.name')}
						/>
					)}
				/>
				<Table.Column<CategoryRow>
					dataIndex="group"
					title={translate('categories.group')}
					sorter={(a, b) => compareText(translate(`categoryGroups.${a.group}`), translate(`categoryGroups.${b.group}`))}
					render={(value: CategoryGroup, row) => (
						<Select
							size="small"
							className="min-w-44"
							defaultValue={value}
							options={groupOptions}
							onChange={(next) => save(row, {group: next})}
							aria-label={translate('categories.group')}
						/>
					)}
				/>
				<Table.Column<CategoryRow>
					key="actions"
					align="right"
					render={(_, row) => (
						<Popconfirm
							title={translate('categories.deleteConfirm')}
							okText={translate('buttons.delete')}
							cancelText={translate('buttons.cancel')}
							onConfirm={() => remove({resource: 'categories', id: row.id}, {onSuccess: () => void tableQuery.refetch()})}
						>
							<Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label={translate('buttons.delete')} />
						</Popconfirm>
					)}
				/>
			</Table>
		</Space>
	);
};

export default CategoriesTable;
