import {
	ASSET_CLASS_CODES,
	DEFAULT_ENVELOPE,
	ENVELOPES,
	isEstimatedAssetClass,
	type AssetClassCode,
	type Envelope,
} from '@core/interfaces/finance';
import {useCreate, useTranslate} from '@refinedev/core';
import {Alert, Form, Input, InputNumber, Modal, Select, Switch} from 'antd';
import type {FunctionComponent} from 'react';

interface AccountCreateModalProps {
	open: boolean;
	onClose: () => void;
	onCreated: () => void;
}

interface AccountCreateForm {
	name: string;
	institutionName: string;
	assetClass: AssetClassCode;
	envelope: Envelope;
	annualRatePct?: number | null;
	manual: boolean;
}

/** Modale de création d'un compte local (indispensable sur une base vierge ou pour un compte manuel). */
const AccountCreateModal: FunctionComponent<AccountCreateModalProps> = ({
	open,
	onClose,
	onCreated,
}) => {
	const translate = useTranslate();
	const [form] = Form.useForm<AccountCreateForm>();
	const {mutate, mutation} = useCreate();
	const assetClass = Form.useWatch('assetClass', form);
	const estimated = assetClass !== undefined && isEstimatedAssetClass(assetClass);

	const submit = (values: AccountCreateForm): void => {
		mutate(
			{
				resource: 'accounts',
				values: {
					name: values.name,
					institutionName: values.institutionName,
					assetClass: values.assetClass,
					envelope: values.envelope,
					annualRate: values.annualRatePct ? values.annualRatePct / 100 : null,
					// Un bien physique n'a pas de relevé : sa valeur est toujours saisie à la main
					manual: isEstimatedAssetClass(values.assetClass) ? true : values.manual,
				},
				successNotification: () => ({
					type: 'success',
					message: translate('accounts.created'),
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
			title={translate('accounts.createTitle')}
			okText={translate('buttons.create')}
			cancelText={translate('buttons.cancel')}
			confirmLoading={mutation.isPending}
			onCancel={onClose}
			onOk={() => void form.validateFields().then(submit)}
			destroyOnHidden
		>
			<Form<AccountCreateForm>
				form={form}
				layout="vertical"
				initialValues={{assetClass: 'comptes_courants', envelope: 'courant', manual: true}}
				onValuesChange={(changed: Partial<AccountCreateForm>) => {
					if (changed.assetClass) {
						form.setFieldValue('envelope', DEFAULT_ENVELOPE[changed.assetClass]);
						if (isEstimatedAssetClass(changed.assetClass)) {
							form.setFieldValue('manual', true);
						}
					}
				}}
			>
				<Form.Item
					name="name"
					label={translate('accounts.name')}
					rules={[{required: true, max: 120}]}
				>
					<Input placeholder={translate('accounts.namePlaceholder')} />
				</Form.Item>
				<Form.Item
					name="institutionName"
					label={translate('accounts.institution')}
					rules={[{required: true, max: 120}]}
				>
					<Input placeholder={translate('accounts.institutionPlaceholder')} />
				</Form.Item>
				<Form.Item
					name="assetClass"
					label={translate('accounts.assetClass')}
					rules={[{required: true}]}
				>
					<Select
						options={ASSET_CLASS_CODES.map((code) => ({
							value: code,
							label: translate(`assetClasses.${code}`),
						}))}
					/>
				</Form.Item>
				{estimated && (
					<Alert
						type="warning"
						showIcon
						className="mb-4"
						title={translate('accounts.estimatedTitle')}
						description={translate('accounts.estimatedHint')}
					/>
				)}
				<Form.Item
					name="envelope"
					label={translate('accounts.envelope')}
					rules={[{required: true}]}
				>
					<Select
						options={ENVELOPES.map((value) => ({
							value,
							label: translate(`envelopes.${value}`),
						}))}
					/>
				</Form.Item>
				<Form.Item name="annualRatePct" label={translate('accounts.annualRate')}>
					<InputNumber min={0} max={50} step={0.1} suffix="%" className="w-full" />
				</Form.Item>
				<Form.Item
					name="manual"
					label={translate('accounts.manualValuation')}
					valuePropName="checked"
				>
					<Switch disabled={estimated} />
				</Form.Item>
			</Form>
		</Modal>
	);
};

export default AccountCreateModal;
