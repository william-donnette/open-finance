'use client';

import {useAction} from '@core/hooks/useAction';
import {useCurrency} from '@core/hooks/useCurrency';
import {useMetric} from '@core/hooks/useMetric';
import type {AccountYieldDto, TransactionsViewDto} from '@core/interfaces/api';
import type {Envelope} from '@core/interfaces/finance';
import {useList, useTranslate} from '@refinedev/core';
import {Alert, DatePicker, Form, Input, InputNumber, Modal, Segmented, Select} from 'antd';
import dayjs, {type Dayjs} from 'dayjs';
import type {FunctionComponent} from 'react';

interface AssetOption {
	id: number;
	name: string;
	envelope: Envelope;
}

type SaleMode = 'reprise' | 'bancaire' | 'especes';

interface AssetSaleForm {
	mode: SaleMode;
	date: Dayjs;
	amount?: number;
	transactionId?: number;
	targetAssetAccountId?: number;
	label?: string;
}

interface AssetSaleModalProps {
	readonly account: AccountYieldDto | null;
	readonly open: boolean;
	readonly onClose: () => void;
	readonly onSaved: () => void;
}

/**
 * Modale de cession / vente d'un bien patrimonial : reprise contre un autre bien, vente encaissée sur compte
 * bancaire ou cession en espèces hors banque. Ramène le bien cédé à 0 € et calcule sa plus ou moins-value réelle.
 */
const AssetSaleModal: FunctionComponent<AssetSaleModalProps> = ({account, open, onClose, onSaved}) => {
	const translate = useTranslate();
	const {money, date} = useCurrency();
	const [form] = Form.useForm<AssetSaleForm>();
	const mode = (Form.useWatch('mode', form) ?? 'reprise') as SaleMode;
	const save = useAction('asset-sale');

	const accountsQuery = useList<AssetOption>({resource: 'accounts', pagination: {mode: 'off'}});
	const creditsQuery = useMetric<TransactionsViewDto>('transactions-view', {limit: 200});

	const targetAssets = (accountsQuery.result.data ?? []).filter((item) => item.envelope === 'bien' && item.id !== account?.id);
	const creditTransactions = (creditsQuery.data?.items ?? []).filter((tx) => tx.amountCents > 0);

	const submit = async (values: AssetSaleForm): Promise<void> => {
		if (!account) {
			return;
		}
		const result = await save.run({
			accountId: account.id,
			mode: values.mode,
			date: values.date.format('YYYY-MM-DD'),
			amount: values.amount,
			transactionId: values.transactionId,
			targetAssetAccountId: values.targetAssetAccountId,
			label: values.label?.trim() || undefined,
		});
		if (result) {
			form.resetFields();
			onSaved();
			onClose();
		}
	};

	return (
		<Modal
			open={open && account !== null}
			title={translate('accounts.assets.saleTitle', {name: account?.name ?? ''})}
			okText={translate('buttons.save')}
			cancelText={translate('buttons.cancel')}
			confirmLoading={save.isRunning}
			onCancel={onClose}
			onOk={() => void form.validateFields().then(submit)}
			destroyOnHidden
		>
			<Alert type="info" showIcon className="mb-4" title={translate('accounts.assets.saleHint')} />
			<Form<AssetSaleForm> form={form} layout="vertical" initialValues={{mode: 'reprise', date: dayjs()}}>
				<Form.Item name="mode" label={translate('accounts.assets.saleMode')} rules={[{required: true}]}>
					<Segmented<SaleMode>
						block
						options={[
							{value: 'reprise', label: translate('accounts.assets.saleModes.reprise')},
							{value: 'bancaire', label: translate('accounts.assets.saleModes.bancaire')},
							{value: 'especes', label: translate('accounts.assets.saleModes.especes')},
						]}
					/>
				</Form.Item>

				{mode === 'reprise' && (
					<Form.Item
						name="targetAssetAccountId"
						label={translate('accounts.assets.saleTargetAsset')}
						rules={[{required: true}]}
					>
						<Select
							placeholder={translate('accounts.assets.saleTargetPlaceholder')}
							options={targetAssets.map((item) => ({value: item.id, label: item.name}))}
						/>
					</Form.Item>
				)}

				{mode === 'bancaire' ? (
					<Form.Item
						name="transactionId"
						label={translate('accounts.assets.saleTransaction')}
						rules={[{required: true}]}
					>
						<Select
							showSearch
							optionFilterProp="label"
							placeholder={translate('accounts.assets.saleTransactionPlaceholder')}
							options={creditTransactions.map((tx) => ({
								value: tx.id,
								label: `${date(tx.date)} · ${money(tx.amountCents)} · ${tx.label}`,
							}))}
						/>
					</Form.Item>
				) : (
					<>
						<Form.Item name="date" label={translate('accounts.assets.saleDate')} rules={[{required: true}]}>
							<DatePicker format="DD/MM/YYYY" allowClear={false} className="w-full" />
						</Form.Item>
						<Form.Item name="amount" label={translate('accounts.assets.saleAmount')} rules={[{required: true}]}>
							<InputNumber min={0} step={100} precision={2} suffix="€" className="w-full" />
						</Form.Item>
					</>
				)}

				<Form.Item name="label" label={translate('accounts.assets.saleLabel')} className="!mb-0">
					<Input maxLength={200} placeholder={translate('accounts.assets.saleLabelPlaceholder')} />
				</Form.Item>
			</Form>
		</Modal>
	);
};

export default AssetSaleModal;
