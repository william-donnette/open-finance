'use client';

import {useAction} from '@core/hooks/useAction';
import type {TransactionItemDto} from '@core/interfaces/api';
import {ESTIMATED_ASSET_CLASSES, type AssetClassCode} from '@core/interfaces/finance';
import {useTranslate} from '@refinedev/core';
import {Alert, Form, Input, InputNumber, Modal, Segmented, Select} from 'antd';
import {useState, type FunctionComponent} from 'react';

interface ExistingAssetOption {
	readonly id: number;
	readonly name: string;
}

interface AssetPurchaseModalProps {
	readonly transaction: TransactionItemDto | null;
	readonly existingAssets: ReadonlyArray<ExistingAssetOption>;
	readonly onClose: () => void;
	readonly onSaved: () => void;
}

type AssetMode = 'new' | 'existing';

interface AssetPurchaseForm {
	assetAccountId?: number | null;
	name: string;
	assetClass: AssetClassCode;
	value: number | null;
}

/**
 * Modale pour transformer une sortie d'argent (véhicule, bien immobilier, objet de valeur…) en bien suivi à part
 * ou la rattacher à un bien patrimonial déjà créé : l'opération passe en virement interne hors dépenses.
 */
const AssetPurchaseModal: FunctionComponent<AssetPurchaseModalProps> = ({
	transaction,
	existingAssets,
	onClose,
	onSaved,
}) => {
	const translate = useTranslate();
	const [form] = Form.useForm<AssetPurchaseForm>();
	const [modeOverride, setModeOverride] = useState<{txId: number; mode: AssetMode} | null>(null);
	const createAsset = useAction<{accountId: number}>(
		'actions/asset-purchase',
		'transactions.assetCreated'
	);
	const linkAsset = useAction<{updated: number}>(
		'actions/link-asset',
		'transactions.assetLinked'
	);

	const defaultMode: AssetMode =
		transaction?.assetAccountId !== null || existingAssets.length > 0 ? 'existing' : 'new';
	const mode: AssetMode =
		transaction && modeOverride?.txId === transaction.id ? modeOverride.mode : defaultMode;

	const submit = async (values: AssetPurchaseForm): Promise<void> => {
		if (!transaction) {
			return;
		}
		const result =
			mode === 'existing'
				? await linkAsset.run({
						transactionIds: [transaction.id],
						assetAccountId: values.assetAccountId ?? null,
					})
				: await createAsset.run({
						transactionId: transaction.id,
						name: values.name,
						assetClass: values.assetClass,
						value: values.value,
					});
		if (result) {
			onSaved();
			onClose();
		}
	};

	const defaultValue = transaction ? Math.abs(transaction.amountCents) / 100 : 0;
	const isRunning = createAsset.isRunning || linkAsset.isRunning;

	return (
		<Modal
			open={transaction !== null}
			title={translate('transactions.assetTitle')}
			okText={translate(mode === 'existing' ? 'buttons.save' : 'transactions.assetConfirm')}
			cancelText={translate('buttons.cancel')}
			confirmLoading={isRunning}
			onCancel={onClose}
			onOk={() => void form.validateFields().then(submit)}
			destroyOnHidden
		>
			{transaction && (
				<Form<AssetPurchaseForm>
					key={transaction.id}
					form={form}
					layout="vertical"
					initialValues={{
						assetAccountId: transaction.assetAccountId ?? existingAssets[0]?.id,
						name: transaction.label.slice(0, 120),
						assetClass: 'vehicules',
						value: defaultValue,
					}}
				>
					{existingAssets.length > 0 && (
						<Segmented<AssetMode>
							block
							className="mb-4"
							value={mode}
							onChange={(next) => setModeOverride({txId: transaction.id, mode: next})}
							options={[
								{value: 'existing', label: translate('transactions.assetModeExisting')},
								{value: 'new', label: translate('transactions.assetModeNew')},
							]}
						/>
					)}
					<Alert
						type="info"
						showIcon
						className="mb-4"
						title={translate(mode === 'existing' ? 'transactions.assetLinkHint' : 'transactions.assetHint')}
					/>
					{mode === 'existing' ? (
						<Form.Item
							name="assetAccountId"
							label={translate('transactions.assetExistingLabel')}
							rules={transaction.assetAccountId === null ? [{required: true}] : []}
						>
							<Select
								allowClear={transaction.assetAccountId !== null}
								showSearch
								optionFilterProp="label"
								placeholder={translate('transactions.assetExistingPlaceholder')}
								options={existingAssets.map((asset) => ({value: asset.id, label: asset.name}))}
							/>
						</Form.Item>
					) : (
						<>
							<Form.Item
								name="name"
								label={translate('transactions.assetName')}
								rules={[{required: true, max: 120}]}
							>
								<Input placeholder={translate('transactions.assetNamePlaceholder')} />
							</Form.Item>
							<Form.Item
								name="assetClass"
								label={translate('accounts.assetClass')}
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
								label={translate('transactions.assetValue')}
								rules={[{required: true, type: 'number', min: 0}]}
							>
								<InputNumber min={0} step={100} precision={2} suffix="€" className="w-full" />
							</Form.Item>
						</>
					)}
				</Form>
			)}
		</Modal>
	);
};

export default AssetPurchaseModal;
