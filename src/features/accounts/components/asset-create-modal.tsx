'use client';

import {
	DEFAULT_ENVELOPE,
	ESTIMATED_ASSET_CLASSES,
	type AssetClassCode,
} from '@core/interfaces/finance';
import {toCents} from '@core/metrics/money';
import {useCreate, useTranslate} from '@refinedev/core';
import {Alert, DatePicker, Form, Input, InputNumber, Modal, Select} from 'antd';
import dayjs, {type Dayjs} from 'dayjs';
import type {FunctionComponent} from 'react';

interface AssetCreateModalProps {
	readonly open: boolean;
	readonly onClose: () => void;
	readonly onCreated: () => void;
}

interface AssetCreateForm {
	name: string;
	assetClass: AssetClassCode;
	value: number;
	date: Dayjs;
}

/**
 * Modale dédiée à l'ajout d'un bien physique ou estimé (véhicule, bien immobilier, objet de valeur, métaux précieux) :
 * crée le bien et enregistre sa valeur initiale en une seule étape.
 */
const AssetCreateModal: FunctionComponent<AssetCreateModalProps> = ({open, onClose, onCreated}) => {
	const translate = useTranslate();
	const [form] = Form.useForm<AssetCreateForm>();
	const {mutate, mutation} = useCreate();

	const submit = (values: AssetCreateForm): void => {
		mutate(
			{
				resource: 'accounts',
				values: {
					name: values.name,
					institutionName: values.name,
					assetClass: values.assetClass,
					envelope: DEFAULT_ENVELOPE[values.assetClass],
					manual: true,
					initialValueCents: toCents(values.value),
					initialDate: values.date.format('YYYY-MM-DD'),
				},
				successNotification: () => ({
					type: 'success',
					message: translate('accounts.assets.created'),
				}),
			},
			{
				onSuccess: () => {
					form.resetFields();
					onCreated();
					onClose();
				},
			}
		);
	};

	return (
		<Modal
			open={open}
			title={translate('accounts.assets.createTitle')}
			okText={translate('buttons.create')}
			cancelText={translate('buttons.cancel')}
			confirmLoading={mutation.isPending}
			onCancel={onClose}
			onOk={() => void form.validateFields().then(submit)}
			destroyOnHidden
		>
			<Alert
				type="info"
				showIcon
				className="mb-4"
				title={translate('accounts.assets.reminderHint')}
			/>
			<Form<AssetCreateForm>
				form={form}
				layout="vertical"
				initialValues={{assetClass: 'vehicules', date: dayjs()}}
			>
				<Form.Item
					name="name"
					label={translate('accounts.assets.name')}
					rules={[{required: true, max: 120}]}
				>
					<Input placeholder={translate('accounts.assets.namePlaceholder')} />
				</Form.Item>
				<Form.Item
					name="assetClass"
					label={translate('accounts.assets.category')}
					rules={[{required: true}]}
				>
					<Select
						options={ESTIMATED_ASSET_CLASSES.map((code) => ({
							value: code,
							label: translate(`assetClasses.${code}`),
						}))}
					/>
				</Form.Item>
				<Form.Item
					name="value"
					label={translate('accounts.estimatedValue')}
					rules={[{required: true, type: 'number', min: 0}]}
				>
					<InputNumber min={0} step={100} precision={2} suffix="€" className="w-full" />
				</Form.Item>
				<Form.Item
					name="date"
					label={translate('accounts.assets.date')}
					rules={[{required: true}]}
				>
					<DatePicker
						format="DD/MM/YYYY"
						disabledDate={(day) => day.isAfter(dayjs(), 'day')}
						className="w-full"
					/>
				</Form.Item>
			</Form>
		</Modal>
	);
};

export default AssetCreateModal;
