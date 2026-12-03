import {CATEGORY_GROUPS, type CategoryGroup} from '@core/interfaces/finance';
import {useCreate, useTranslate} from '@refinedev/core';
import {useQueryClient} from '@tanstack/react-query';
import {Form, Input, Modal, Select} from 'antd';
import type {FunctionComponent} from 'react';

interface CategoryCreateModalProps {
	open: boolean;
	onClose: () => void;
	onCreated: () => void;
}

interface CategoryFormValues {
	name: string;
	group: CategoryGroup;
}

/** Modale de création d'une catégorie de budget / transaction avec son groupe 50/30/20. */
const CategoryCreateModal: FunctionComponent<CategoryCreateModalProps> = ({open, onClose, onCreated}) => {
	const translate = useTranslate();
	const queryClient = useQueryClient();
	const [form] = Form.useForm<CategoryFormValues>();
	const {mutate, mutation} = useCreate();

	const submit = (values: CategoryFormValues): void => {
		mutate(
			{
				resource: 'categories',
				values: {name: values.name.trim(), group: values.group},
				successNotification: () => ({type: 'success', message: translate('categories.created')}),
			},
			{
				onSuccess: () => {
					form.resetFields();
					void queryClient.invalidateQueries();
					onCreated();
					onClose();
				},
			}
		);
	};

	return (
		<Modal
			open={open}
			title={translate('categories.createTitle')}
			okText={translate('buttons.create')}
			cancelText={translate('buttons.cancel')}
			confirmLoading={mutation.isPending}
			onCancel={onClose}
			onOk={() => void form.validateFields().then(submit)}
			destroyOnHidden
		>
			<Form<CategoryFormValues> form={form} layout="vertical" initialValues={{group: 'besoins'}}>
				<Form.Item name="name" label={translate('categories.name')} rules={[{required: true, max: 100}]}>
					<Input placeholder={translate('budget.categoryPlaceholder')} />
				</Form.Item>
				<Form.Item name="group" label={translate('categories.group')} rules={[{required: true}]}>
					<Select options={CATEGORY_GROUPS.map((group) => ({value: group, label: translate(`categoryGroups.${group}`)}))} />
				</Form.Item>
			</Form>
		</Modal>
	);
};

export default CategoryCreateModal;
