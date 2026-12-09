import {API_URL} from '@config';
import type {ProfileDto} from '@core/interfaces/api';
import {FI_DEFINITIONS, RISK_TOLERANCES} from '@core/interfaces/finance';
import {useCustomMutation, useTranslate} from '@refinedev/core';
import {useQueryClient} from '@tanstack/react-query';
import {Button, Col, DatePicker, Divider, Form, Input, InputNumber, Row, Select} from 'antd';
import dayjs, {type Dayjs} from 'dayjs';
import {useEffect, type FunctionComponent} from 'react';

/** Champs saisis en pourcentage dans le formulaire, enregistrés en décimal. */
const PERCENT_FIELDS = ['fiWithdrawalRate', 'fiAssumedReturn', 'referenceRate', 'splitNeeds', 'splitWants', 'splitSavings'] as const;
const DATE_FIELDS = ['seriousInvestmentStart', 'similarSalaryStart', 'yearStart'] as const;

type ProfileFormValues = Record<string, unknown> & {netMonthlyIncomeEuros?: number | null};

const toFormValues = (profile: ProfileDto): ProfileFormValues => ({
	...profile,
	netMonthlyIncomeEuros: profile.netMonthlyIncomeCents === null ? null : profile.netMonthlyIncomeCents / 100,
	...Object.fromEntries(PERCENT_FIELDS.map((field) => [field, Math.round(profile[field] * 10000) / 100])),
	...Object.fromEntries(DATE_FIELDS.map((field) => [field, dayjs(profile[field])])),
});

const toPayload = (values: ProfileFormValues): Record<string, unknown> => {
	const {netMonthlyIncomeEuros, ...rest} = values;
	return {
		...rest,
		netMonthlyIncomeCents: netMonthlyIncomeEuros ? Math.round(netMonthlyIncomeEuros * 100) : null,
		...Object.fromEntries(PERCENT_FIELDS.map((field) => [field, Number(values[field] ?? 0) / 100])),
		...Object.fromEntries(DATE_FIELDS.map((field) => [field, (values[field] as Dayjs).format('YYYY-MM-DD')])),
	};
};

interface ProfileFormProps {
	profile: ProfileDto;
}

/** Profil et hypothèses de calcul (indépendance financière, précaution, horizons, répartition 50/30/20). */
const ProfileForm: FunctionComponent<ProfileFormProps> = ({profile}) => {
	const translate = useTranslate();
	const queryClient = useQueryClient();
	const [form] = Form.useForm<ProfileFormValues>();
	const {mutate, mutation} = useCustomMutation();

	useEffect(() => form.setFieldsValue(toFormValues(profile)), [profile, form]);

	const save = (values: ProfileFormValues): void =>
		mutate(
			{url: `${API_URL}/profile`, method: 'put', values: toPayload(values), successNotification: () => ({type: 'success', message: translate('settings.saved')})},
			{onSuccess: () => void queryClient.invalidateQueries()}
		);

	const percentInput = <InputNumber min={0} max={100} step={0.1} suffix="%" className="w-full" />;

	return (
		<Form form={form} layout="vertical" onFinish={save}>
			<Row gutter={16}>
				<Col xs={24} md={12}>
					<Form.Item name="holderName" label={translate('settings.holderName')} extra={translate('settings.holderNameHint')}>
						<Input maxLength={120} autoComplete="name" placeholder={translate('settings.holderNamePlaceholder')} />
					</Form.Item>
				</Col>
			</Row>
			<Row gutter={16}>
				<Col xs={12} md={6}>
					<Form.Item name="birthYear" label={translate('settings.birthYear')}>
						<InputNumber min={1900} max={2100} className="w-full" />
					</Form.Item>
				</Col>
				<Col xs={12} md={6}>
					<Form.Item name="retirementAge" label={translate('settings.retirementAge')}>
						<InputNumber min={40} max={80} className="w-full" />
					</Form.Item>
				</Col>
				<Col xs={12} md={6}>
					<Form.Item name="netMonthlyIncomeEuros" label={translate('settings.netMonthlyIncome')}>
						<InputNumber min={0} step={100} suffix="€" className="w-full" />
					</Form.Item>
				</Col>
				<Col xs={12} md={6}>
					<Form.Item name="riskTolerance" label={translate('settings.riskTolerance')}>
						<Select options={RISK_TOLERANCES.map((value) => ({value, label: translate(`settings.riskTolerances.${value}`)}))} />
					</Form.Item>
				</Col>
				<Col span={24}>
					<Form.Item name="situation" label={translate('settings.situation')} tooltip={translate('settings.situationHint')}>
						<Input.TextArea rows={2} maxLength={500} />
					</Form.Item>
				</Col>
			</Row>
			<Divider titlePlacement="start">{translate('settings.fiSection')}</Divider>
			<Row gutter={16}>
				<Col xs={24} md={8}>
					<Form.Item name="fiDefinition" label={translate('settings.fiDefinition')}>
						<Select options={FI_DEFINITIONS.map((value) => ({value, label: translate(`settings.fiDefinitions.${value}`)}))} />
					</Form.Item>
				</Col>
				<Col xs={12} md={8}>
					<Form.Item name="fiWithdrawalRate" label={translate('settings.fiWithdrawalRate')}>
						{percentInput}
					</Form.Item>
				</Col>
				<Col xs={12} md={8}>
					<Form.Item name="fiAssumedReturn" label={translate('settings.fiAssumedReturn')}>
						{percentInput}
					</Form.Item>
				</Col>
			</Row>
			<Divider titlePlacement="start">{translate('settings.savingsSection')}</Divider>
			<Row gutter={16}>
				<Col xs={12} md={6}>
					<Form.Item name="referenceRate" label={translate('settings.referenceRate')} tooltip={translate('settings.referenceRateHint')}>
						{percentInput}
					</Form.Item>
				</Col>
				<Col xs={12} md={6}>
					<Form.Item name="emergencyTargetMonths" label={translate('settings.emergencyTargetMonths')}>
						<InputNumber min={1} max={24} className="w-full" />
					</Form.Item>
				</Col>
				<Col xs={12} md={6}>
					<Form.Item name="shortTermMonths" label={translate('settings.shortTermMonths')}>
						<InputNumber min={1} max={120} className="w-full" />
					</Form.Item>
				</Col>
				<Col xs={12} md={6}>
					<Form.Item name="mediumTermMonths" label={translate('settings.mediumTermMonths')}>
						<InputNumber min={1} max={240} className="w-full" />
					</Form.Item>
				</Col>
				<Col xs={8}>
					<Form.Item name="splitNeeds" label={translate('categoryGroups.besoins')}>
						{percentInput}
					</Form.Item>
				</Col>
				<Col xs={8}>
					<Form.Item name="splitWants" label={translate('categoryGroups.envies')}>
						{percentInput}
					</Form.Item>
				</Col>
				<Col xs={8}>
					<Form.Item name="splitSavings" label={translate('categoryGroups.epargne')}>
						{percentInput}
					</Form.Item>
				</Col>
			</Row>
			<Divider titlePlacement="start">{translate('settings.datesSection')}</Divider>
			<Row gutter={16}>
				{DATE_FIELDS.map((field) => (
					<Col key={field} xs={24} md={8}>
						<Form.Item name={field} label={translate(`settings.${field}`)} tooltip={translate(`settings.${field}Hint`)}>
							<DatePicker format="DD/MM/YYYY" allowClear={false} className="w-full" />
						</Form.Item>
					</Col>
				))}
			</Row>
			<Button type="primary" htmlType="submit" loading={mutation.isPending}>
				{translate('buttons.save')}
			</Button>
		</Form>
	);
};

export default ProfileForm;
