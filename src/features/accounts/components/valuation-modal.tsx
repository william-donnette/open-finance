import {useAction} from '@core/hooks/useAction';
import {useCurrency} from '@core/hooks/useCurrency';
import type {AccountYieldDto, ValuationResultDto} from '@core/interfaces/api';
import {isEstimatedAssetClass} from '@core/interfaces/finance';
import {useTranslate} from '@refinedev/core';
import {App, Alert, DatePicker, Form, InputNumber, Modal} from 'antd';
import dayjs, {type Dayjs} from 'dayjs';
import type {FunctionComponent} from 'react';

interface ValuationModalProps {
	account: AccountYieldDto | null;
	onClose: () => void;
	onSaved: () => void;
}

interface ValuationForm {
	date: Dayjs;
	value: number;
}

/** Saisie rapide de la valeur d'un compte manuel (véhicule, bien…) ; un écart de plus de 20 % est confirmé. */
const ValuationModal: FunctionComponent<ValuationModalProps> = ({account, onClose, onSaved}) => {
	const translate = useTranslate();
	const {money, percent, date} = useCurrency();
	const {modal} = App.useApp();
	const [form] = Form.useForm<ValuationForm>();
	const save = useAction<ValuationResultDto>('valuations');

	const submit = async (values: ValuationForm, confirm = false): Promise<void> => {
		if (!account) {
			return;
		}
		const result = await save.run({
			accountId: account.id,
			date: values.date.format('YYYY-MM-DD'),
			value: values.value,
			confirm,
		});
		if (result?.status === 'a_confirmer') {
			modal.confirm({
				title: translate('accounts.confirmTitle'),
				content: translate('accounts.confirmChange', {
					change: percent(result.change, 0),
					previous: money(result.previousCents),
					date: date(result.previousDate),
				}),
				onOk: () => submit(values, true),
			});
			return;
		}
		if (result?.status === 'enregistre') {
			form.resetFields();
			onSaved();
			onClose();
		}
	};

	return (
		<Modal
			open={account !== null}
			title={translate('accounts.valuationTitle', {name: account?.name ?? ''})}
			okText={translate('buttons.save')}
			cancelText={translate('buttons.cancel')}
			confirmLoading={save.isRunning}
			onCancel={onClose}
			onOk={() => void form.validateFields().then((values) => submit(values))}
			destroyOnHidden
		>
			{account && isEstimatedAssetClass(account.assetClass) && (
				<Alert
					type="warning"
					showIcon
					className="mb-4"
					title={translate('accounts.estimatedTitle')}
					description={translate('accounts.estimatedHint')}
				/>
			)}
			<Form<ValuationForm> form={form} layout="vertical" initialValues={{date: dayjs()}}>
				<Form.Item
					name="date"
					label={translate('accounts.valuationDate')}
					rules={[{required: true}]}
				>
					<DatePicker
						format="DD/MM/YYYY"
						disabledDate={(day) => day.isAfter(dayjs(), 'day')}
						className="w-full"
					/>
				</Form.Item>
				<Form.Item
					name="value"
					label={translate(
						account && isEstimatedAssetClass(account.assetClass)
							? 'accounts.estimatedValue'
							: 'accounts.valuationValue'
					)}
					rules={[{required: true}]}
				>
					<InputNumber min={0} step={100} suffix="€" className="w-full" />
				</Form.Item>
			</Form>
		</Modal>
	);
};

export default ValuationModal;
