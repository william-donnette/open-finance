'use client';

import type {TransactionItemDto} from '@core/interfaces/api';
import {useTranslate} from '@refinedev/core';
import {Form, Modal, Select, Typography} from 'antd';
import type {FunctionComponent} from 'react';

interface GoalOption {
	readonly id: number;
	readonly name: string;
	readonly categoryName?: string | null;
}

interface GoalLinkModalProps {
	readonly transaction: TransactionItemDto | null;
	readonly goals: ReadonlyArray<GoalOption>;
	readonly onClose: () => void;
	readonly onSave: (id: number, values: {goalId: number | null}) => void;
}

interface GoalLinkForm {
	goalId?: number | null;
}

/** Modale compacte pour lier ou délier une dépense à un objectif ; applique sa catégorie si le projet en impose une. */
const GoalLinkModal: FunctionComponent<GoalLinkModalProps> = ({
	transaction,
	goals,
	onClose,
	onSave,
}) => {
	const translate = useTranslate();
	const [form] = Form.useForm<GoalLinkForm>();
	const selectedGoalId = Form.useWatch('goalId', form);
	const selectedGoal = goals.find((g) => g.id === selectedGoalId);

	const submit = (values: GoalLinkForm): void => {
		if (!transaction) {
			return;
		}
		onSave(transaction.id, {goalId: values.goalId ?? null});
		onClose();
	};

	return (
		<Modal
			open={transaction !== null}
			title={translate('transactions.linkGoalTitle')}
			okText={translate('buttons.save')}
			cancelText={translate('buttons.cancel')}
			onCancel={onClose}
			onOk={() => void form.validateFields().then(submit)}
			destroyOnHidden
		>
			{transaction && (
				<Form<GoalLinkForm>
					key={transaction.id}
					form={form}
					layout="vertical"
					initialValues={{
						goalId: transaction.goalId ?? undefined,
					}}
				>
					<Typography.Paragraph className="mb-3">
						<Typography.Text strong>{transaction.label}</Typography.Text>
					</Typography.Paragraph>
					<Form.Item
						name="goalId"
						label={translate('transactions.goal')}
						extra={translate('transactions.goalHint')}
						className="mb-0"
					>
						<Select
							allowClear
							showSearch
							optionFilterProp="label"
							placeholder={translate('transactions.noGoal')}
							options={goals.map((g) => ({value: g.id, label: g.name}))}
						/>
					</Form.Item>
					{selectedGoal?.categoryName && (
						<Typography.Text type="secondary" className="mt-2 block text-xs">
							{translate('transactions.goalCategoryAutoNote', {category: selectedGoal.categoryName})}
						</Typography.Text>
					)}
				</Form>
			)}
		</Modal>
	);
};

export default GoalLinkModal;
