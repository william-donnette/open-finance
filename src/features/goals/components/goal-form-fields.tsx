import {GOAL_STATUSES, GOAL_TYPES} from '@core/interfaces/finance';
import {useTranslate} from '@refinedev/core';
import {Col, DatePicker, Form, Input, InputNumber, Row, Select, Slider} from 'antd';
import dayjs, {type Dayjs} from 'dayjs';
import type {FunctionComponent} from 'react';

/** Valeurs du formulaire : montants en euros et taux en pourcentage, convertis à l'envoi. */
export interface GoalFormValues {
	name: string;
	type: (typeof GOAL_TYPES)[number];
	description?: string | null;
	targetEuros?: number | null;
	targetDate: Dayjs;
	allocatedEuros?: number | null;
	priority: number;
	assumedReturnPct?: number | null;
	status: (typeof GOAL_STATUSES)[number];
}

interface GoalRecord {
	name: string;
	type: GoalFormValues['type'];
	description: string | null;
	targetCents: number | null;
	targetDate: string;
	allocatedCents: number;
	priority: number;
	assumedReturn: number;
	status: GoalFormValues['status'];
}

/** Enregistrement de l'API (centimes, décimal) → valeurs du formulaire. */
export const toGoalFormValues = (record: GoalRecord): GoalFormValues => ({
	name: record.name,
	type: record.type,
	description: record.description,
	targetEuros: record.targetCents === null ? null : record.targetCents / 100,
	targetDate: dayjs(record.targetDate),
	allocatedEuros: record.allocatedCents / 100,
	priority: record.priority,
	assumedReturnPct: Math.round(record.assumedReturn * 10000) / 100,
	status: record.status,
});

/** Valeurs du formulaire → corps attendu par `/api/goals`. */
export const toGoalPayload = (values: GoalFormValues): Record<string, unknown> => ({
	name: values.name,
	type: values.type,
	description: values.description || null,
	targetCents: values.targetEuros ? Math.round(values.targetEuros * 100) : null,
	targetDate: values.targetDate.format('YYYY-MM'),
	allocatedCents: Math.round((values.allocatedEuros ?? 0) * 100),
	priority: values.priority,
	assumedReturn: (values.assumedReturnPct ?? 0) / 100,
	status: values.status,
});

export const GOAL_FORM_DEFAULTS: Partial<GoalFormValues> = {type: 'achat', priority: 3, status: 'actif', allocatedEuros: 0, assumedReturnPct: 2};

/** Champs d'un objectif, partagés par la création et la modification. */
const GoalFormFields: FunctionComponent = () => {
	const translate = useTranslate();
	const type = Form.useWatch<GoalFormValues['type'] | undefined>('type');
	return (
		<Row gutter={16}>
			<Col xs={24} md={16}>
				<Form.Item name="name" label={translate('goals.fields.name')} rules={[{required: true, max: 120}]}>
					<Input placeholder={translate('goals.fields.namePlaceholder')} />
				</Form.Item>
			</Col>
			<Col xs={24} md={8}>
				<Form.Item name="type" label={translate('goals.fields.type')} rules={[{required: true}]}>
					<Select options={GOAL_TYPES.map((value) => ({value, label: translate(`goals.types.${value}`)}))} />
				</Form.Item>
			</Col>
			<Col xs={24} md={8}>
				<Form.Item
					name="targetEuros"
					label={translate('goals.fields.target')}
					tooltip={translate('goals.fields.targetHint')}
					rules={[{required: type !== 'retraite', message: translate('goals.fields.targetRequired')}]}
				>
					<InputNumber min={1} step={1000} suffix="€" className="w-full" />
				</Form.Item>
			</Col>
			<Col xs={24} md={8}>
				<Form.Item name="targetDate" label={translate('goals.fields.targetDate')} rules={[{required: true}]}>
					<DatePicker picker="month" format="MM/YYYY" disabledDate={(day) => day.isBefore(dayjs(), 'month')} className="w-full" />
				</Form.Item>
			</Col>
			<Col xs={24} md={8}>
				<Form.Item name="allocatedEuros" label={translate('goals.fields.allocated')} tooltip={translate('goals.fields.allocatedHint')}>
					<InputNumber min={0} step={100} suffix="€" className="w-full" />
				</Form.Item>
			</Col>
			<Col xs={24} md={8}>
				<Form.Item name="priority" label={translate('goals.fields.priority')} tooltip={translate('goals.fields.priorityHint')}>
					<Slider min={1} max={5} marks={{1: '1', 3: '3', 5: '5'}} />
				</Form.Item>
			</Col>
			<Col xs={24} md={8}>
				<Form.Item name="assumedReturnPct" label={translate('goals.fields.assumedReturn')} tooltip={translate('goals.fields.assumedReturnHint')}>
					<InputNumber min={-50} max={50} step={0.5} suffix="%" className="w-full" />
				</Form.Item>
			</Col>
			<Col xs={24} md={8}>
				<Form.Item name="status" label={translate('goals.fields.status')}>
					<Select options={GOAL_STATUSES.map((value) => ({value, label: translate(`goals.statuses.${value}`)}))} />
				</Form.Item>
			</Col>
			<Col span={24}>
				<Form.Item name="description" label={translate('goals.fields.description')}>
					<Input.TextArea rows={3} maxLength={1000} />
				</Form.Item>
			</Col>
		</Row>
	);
};

export default GoalFormFields;
