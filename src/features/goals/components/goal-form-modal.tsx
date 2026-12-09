'use client';

import {useCurrency} from '@core/hooks/useCurrency';
import type {GoalAccountOptionDto, GoalPlanDto} from '@core/interfaces/api';
import {CATEGORY_GROUPS, GOAL_SAVINGS_SOURCES, GOAL_TYPES, type GoalSavingsSource, type GoalType} from '@core/interfaces/finance';
import {toCents} from '@core/metrics/money';
import {useCreate, useList, useTranslate, useUpdate} from '@refinedev/core';
import {Col, DatePicker, Form, Input, InputNumber, Modal, Row, Select, Typography} from 'antd';
import dayjs, {type Dayjs} from 'dayjs';
import {useEffect, type FunctionComponent} from 'react';

interface GoalFormModalProps {
	readonly open: boolean;
	/** Objectif à modifier, ou `null` pour une création */
	readonly goal: GoalPlanDto | null;
	/** Comptes financiers actifs rattachables à l'objectif */
	readonly accounts: ReadonlyArray<GoalAccountOptionDto>;
	readonly onClose: () => void;
	readonly onSaved: () => void;
}

interface GoalFormValues {
	name: string;
	type: GoalType;
	targetEuros: number | null;
	targetMonth: Dayjs;
	accountIds: Array<number>;
	manualAllocatedEuros: number;
	assumedReturnPct: number;
	savingsSource: GoalSavingsSource;
	categoryId: number | null;
	description: string;
}

interface SimpleCategory {
	readonly id: number;
	readonly name: string;
	readonly group: string;
}

/**
 * Modale de création ou d'édition directe d'un objectif financier : permet de définir la cible, l'échéance,
 * les comptes rattachés (suivi automatique de l'avancement) et un éventuel montant manuel complémentaire.
 */
const GoalFormModal: FunctionComponent<GoalFormModalProps> = ({open, goal, accounts, onClose, onSaved}) => {
	const translate = useTranslate();
	const {money} = useCurrency();
	const [form] = Form.useForm<GoalFormValues>();
	const {mutate: createGoal, mutation: createMutation} = useCreate();
	const {mutate: updateGoal, mutation: updateMutation} = useUpdate();
	const categoriesQuery = useList<SimpleCategory>({resource: 'categories', pagination: {mode: 'off'}});
	const categorySelectOptions = CATEGORY_GROUPS.map((group) => ({
		label: translate(`categoryGroups.${group}`),
		options: (categoriesQuery.result.data ?? [])
			.filter((cat) => cat.group === group)
			.map((cat) => ({value: cat.id, label: cat.name})),
	})).filter((group) => group.options.length > 0);

	const watchedType = Form.useWatch('type', form);
	const watchedAccountIds = Form.useWatch('accountIds', form) ?? [];
	const watchedManualEuros = Form.useWatch('manualAllocatedEuros', form) ?? 0;

	useEffect(() => {
		if (!open) {
			return;
		}
		if (goal) {
			form.setFieldsValue({
				name: goal.name,
				type: goal.type,
				targetEuros: goal.targetCents === null ? null : goal.targetCents / 100,
				targetMonth: dayjs(goal.targetDate),
				accountIds: [...goal.accountIds],
				manualAllocatedEuros: goal.manualAllocatedCents / 100,
				assumedReturnPct: Math.round(goal.assumedReturn * 1000) / 10,
				savingsSource: goal.savingsSource,
				categoryId: goal.categoryId ?? null,
				description: goal.description ?? '',
			});
		} else {
			form.setFieldsValue({
				name: '',
				type: 'achat',
				targetEuros: null,
				targetMonth: dayjs().add(1, 'year').startOf('month'),
				accountIds: [],
				manualAllocatedEuros: 0,
				assumedReturnPct: 2,
				savingsSource: 'projets',
				categoryId: null,
				description: '',
			});
		}
	}, [open, goal, form]);

	const linkedPreviewCents = accounts
		.filter((account) => watchedAccountIds.includes(account.id) && (account.balanceCents ?? 0) > 0)
		.reduce((sum, account) => sum + (account.balanceCents ?? 0), 0);
	const totalPreviewCents = linkedPreviewCents + toCents(Math.max(0, watchedManualEuros || 0));

	const isSaving = createMutation.isPending || updateMutation.isPending;

	const submit = (values: GoalFormValues): void => {
		const payload = {
			name: values.name.trim(),
			type: values.type,
			targetCents: values.targetEuros && values.targetEuros > 0 ? toCents(values.targetEuros) : null,
			targetDate: values.targetMonth.format('YYYY-MM'),
			accountIds: values.accountIds ?? [],
			allocatedCents: toCents(Math.max(0, values.manualAllocatedEuros ?? 0)),
			assumedReturn: Math.round((values.assumedReturnPct ?? 0) * 100) / 10_000,
			savingsSource: values.savingsSource,
			categoryId: values.categoryId ?? null,
			description: values.description.trim() || null,
		};
		const onSuccess = (): void => {
			onSaved();
			onClose();
		};
		if (goal) {
			updateGoal(
				{
					resource: 'goals',
					id: goal.id,
					values: payload,
					successNotification: () => ({type: 'success', message: translate('goals.form.updated')}),
				},
				{onSuccess}
			);
		} else {
			createGoal(
				{
					resource: 'goals',
					values: payload,
					successNotification: () => ({type: 'success', message: translate('goals.form.created')}),
				},
				{onSuccess}
			);
		}
	};

	const isRetirement = watchedType === 'retraite';

	return (
		<Modal
			open={open}
			title={translate(goal ? 'goals.form.editTitle' : 'goals.form.createTitle')}
			okText={translate(goal ? 'buttons.save' : 'buttons.create')}
			cancelText={translate('buttons.cancel')}
			confirmLoading={isSaving}
			onCancel={onClose}
			onOk={() => void form.validateFields().then(submit)}
			width={600}
			destroyOnHidden
		>
			<Form<GoalFormValues> form={form} layout="vertical">
				<Row gutter={12}>
					<Col xs={24} sm={14}>
						<Form.Item name="name" label={translate('goals.fields.name')} rules={[{required: true, max: 120}]}>
							<Input placeholder={translate('goals.form.namePlaceholder')} />
						</Form.Item>
					</Col>
					<Col xs={24} sm={10}>
						<Form.Item name="type" label={translate('goals.fields.type')} rules={[{required: true}]}>
							<Select options={GOAL_TYPES.map((type) => ({value: type, label: translate(`goals.types.${type}`)}))} />
						</Form.Item>
					</Col>
				</Row>

				<Row gutter={12}>
					<Col xs={24} sm={12}>
						<Form.Item
							name="targetEuros"
							label={translate('goals.fields.target')}
							extra={isRetirement ? translate('goals.form.retirementTargetHint') : undefined}
							rules={isRetirement ? [{type: 'number', min: 1}] : [{required: true, type: 'number', min: 1}]}
						>
							<InputNumber min={1} step={500} precision={2} suffix="€" className="w-full" />
						</Form.Item>
					</Col>
					<Col xs={24} sm={12}>
						<Form.Item name="targetMonth" label={translate('goals.fields.targetDate')} rules={[{required: true}]}>
							<DatePicker picker="month" format="MM/YYYY" className="w-full" />
						</Form.Item>
					</Col>
				</Row>

				<Form.Item
					name="savingsSource"
					label={translate('goals.fields.savingsSource')}
					extra={translate('goals.form.savingsSourceHint')}
					rules={[{required: true}]}
				>
					<Select
						options={GOAL_SAVINGS_SOURCES.map((source) => ({
							value: source,
							label: translate(`goals.savingsSources.${source}`),
						}))}
					/>
				</Form.Item>

				<Form.Item
					name="categoryId"
					label={translate('goals.fields.category')}
					extra={translate('goals.form.categoryHint')}
				>
					<Select
						allowClear
						showSearch
						optionFilterProp="label"
						placeholder={translate('goals.form.categoryPlaceholder')}
						options={categorySelectOptions}
					/>
				</Form.Item>

				<Form.Item
					name="accountIds"
					label={translate('goals.fields.linkedAccounts')}
					extra={translate('goals.form.linkedAccountsHint')}
				>
					<Select
						mode="multiple"
						allowClear
						optionFilterProp="label"
						placeholder={translate('goals.form.linkedAccountsPlaceholder')}
						options={accounts.map((account) => ({
							value: account.id,
							label:
								account.balanceCents === null
									? `${account.name} (${account.institution})`
									: `${account.name} — ${money(account.balanceCents)}`,
						}))}
					/>
				</Form.Item>

				<Row gutter={12}>
					<Col xs={24} sm={12}>
						<Form.Item
							name="manualAllocatedEuros"
							label={translate('goals.fields.manualAllocated')}
							extra={translate('goals.form.totalPreview', {amount: money(totalPreviewCents)})}
							rules={[{type: 'number', min: 0}]}
						>
							<InputNumber min={0} step={100} precision={2} suffix="€" className="w-full" />
						</Form.Item>
					</Col>
					<Col xs={24} sm={12}>
						<Form.Item name="assumedReturnPct" label={translate('goals.fields.assumedReturn')} rules={[{type: 'number', min: -50, max: 50}]}>
							<InputNumber min={-50} max={50} step={0.5} precision={1} suffix="%" className="w-full" />
						</Form.Item>
					</Col>
				</Row>

				<Form.Item name="description" label={translate('goals.fields.description')} className="!mb-0">
					<Input.TextArea rows={2} maxLength={1000} placeholder={translate('goals.form.descriptionPlaceholder')} />
				</Form.Item>
				{watchedAccountIds.length > 0 && (
					<Typography.Text type="secondary" className="mt-2 block text-xs">
						{translate('goals.form.linkedAccountsAutoNote')}
					</Typography.Text>
				)}
			</Form>
		</Modal>
	);
};

export default GoalFormModal;
