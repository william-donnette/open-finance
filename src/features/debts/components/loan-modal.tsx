import type {LoanDto} from '@core/interfaces/api';
import {useTranslate, useUpdate} from '@refinedev/core';
import {Form, InputNumber, Modal} from 'antd';
import type {FunctionComponent} from 'react';

interface LoanModalProps {
	loan: LoanDto | null;
	onClose: () => void;
	onSaved: () => void;
}

interface LoanForm {
	/** Mensualité en euros (assurance comprise) */
	monthlyPayment: number | null;
	/** Taux annuel en pourcentage (TAEG) */
	ratePercent: number | null;
}

const PERCENT = 100;
const CENTS = 100;

/** Saisie de la mensualité et du taux d'un crédit : le taux saisi remplace le taux estimé depuis l'échéancier. */
const LoanModal: FunctionComponent<LoanModalProps> = ({loan, onClose, onSaved}) => {
	const translate = useTranslate();
	const [form] = Form.useForm<LoanForm>();
	const {mutate, mutation} = useUpdate();

	const submit = (values: LoanForm): void => {
		if (!loan) {
			return;
		}
		mutate(
			{
				resource: 'loans',
				id: loan.id,
				values: {
					monthlyPaymentCents: values.monthlyPayment === null ? null : Math.round(values.monthlyPayment * CENTS),
					annualRate: values.ratePercent === null ? null : values.ratePercent / PERCENT,
				},
				successNotification: {type: 'success', message: translate('debts.saved')},
			},
			{
				onSuccess: () => {
					onSaved();
					onClose();
				},
			}
		);
	};

	return (
		<Modal
			open={loan !== null}
			title={translate('debts.editTitle', {name: loan?.name ?? ''})}
			okText={translate('buttons.save')}
			cancelText={translate('buttons.cancel')}
			confirmLoading={mutation.isPending}
			onCancel={onClose}
			onOk={() => void form.validateFields().then(submit)}
			destroyOnHidden
		>
			<Form<LoanForm>
				form={form}
				layout="vertical"
				initialValues={{
					monthlyPayment: loan?.monthlyPaymentCents === null || !loan ? null : loan.monthlyPaymentCents / CENTS,
					ratePercent: loan?.rateSource === 'saisi' && loan.annualRate !== null ? Math.round(loan.annualRate * PERCENT * 1000) / 1000 : null,
				}}
			>
				<Form.Item name="monthlyPayment" label={translate('debts.monthlyPayment')} extra={translate('debts.monthlyPaymentHint')}>
					<InputNumber min={0} step={10} suffix="€" className="w-full" />
				</Form.Item>
				<Form.Item name="ratePercent" label={translate('debts.rate')} extra={translate('debts.rateHint')}>
					<InputNumber min={0} max={50} step={0.1} suffix="%" className="w-full" />
				</Form.Item>
			</Form>
		</Modal>
	);
};

export default LoanModal;
