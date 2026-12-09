'use client';

import {ArrowLeftOutlined, DeleteOutlined, PlusOutlined, TagOutlined} from '@ant-design/icons';
import {useCurrency} from '@core/hooks/useCurrency';
import {useMetric} from '@core/hooks/useMetric';
import type {GoalsDto} from '@core/interfaces/api';
import {
	GOAL_LINKABLE_TRANSACTION_TYPES,
	PATRIMONY_INCOME_CATEGORY,
	PATRIMONY_INCOME_TYPES,
	TRANSACTION_TYPES,
	TRANSACTION_TYPES_WITHOUT_CATEGORY,
	type TransactionType,
} from '@core/interfaces/finance';
import CategoryCreateModal from '@features/settings/components/category-create-modal';
import {useCreate, useDelete, useList, useTranslate} from '@refinedev/core';
import {useQueryClient} from '@tanstack/react-query';
import {signVisual} from '@ui/metric-tone';
import TrendValue from '@ui/trend-value';
import {Alert, Button, Card, Col, DatePicker, Empty, Form, Input, InputNumber, Popconfirm, Row, Select, Space, Table, Tag, Typography, type InputRef} from 'antd';
import dayjs, {type Dayjs} from 'dayjs';
import Link from 'next/link';
import {useEffect, useRef, useState, type FunctionComponent} from 'react';

interface SimpleAccount {
	id: number;
	name: string;
}

interface SimpleCategory {
	id: number;
	name: string;
}

interface TransactionFormValues {
	accountId: number;
	date: Dayjs;
	label: string;
	type: TransactionType;
	categoryId?: number | null;
	goalId?: number | null;
	amountEuros: number;
}

interface CreatedSessionItem {
	readonly id: number;
	readonly date: string;
	readonly accountName: string;
	readonly label: string;
	readonly categoryName: string | null;
	readonly goalName: string | null;
	readonly type: TransactionType;
	readonly amountCents: number;
}

const OUTFLOW_TYPES: ReadonlyArray<TransactionType> = ['depense', 'frais', 'achat_titre', 'retrait', 'projet'];

/**
 * Page dédiée à la saisie continue de transactions manuelles :
 * après chaque création, l'utilisateur reste sur cette page (compte, date et type conservés,
 * libellé et montant réinitialisés avec focus automatique) et voit son récapitulatif de session.
 */
const TransactionCreatePage: FunctionComponent = () => {
	const translate = useTranslate();
	const {money, date} = useCurrency();
	const queryClient = useQueryClient();
	const [form] = Form.useForm<TransactionFormValues>();
	const selectedType = Form.useWatch('type', form) ?? 'depense';
	const selectedGoalId = Form.useWatch('goalId', form);
	const isExpenseType = GOAL_LINKABLE_TRANSACTION_TYPES.includes(selectedType);
	const hideCategory = TRANSACTION_TYPES_WITHOUT_CATEGORY.includes(selectedType);
	const labelInputRef = useRef<InputRef>(null);
	const [creatingCategory, setCreatingCategory] = useState(false);
	const [sessionItems, setSessionItems] = useState<Array<CreatedSessionItem>>([]);

	const accountsQuery = useList<SimpleAccount>({resource: 'accounts', pagination: {mode: 'off'}});
	const categoriesQuery = useList<SimpleCategory>({resource: 'categories', pagination: {mode: 'off'}});
	const goalsQuery = useMetric<GoalsDto>('metrics/goals');
	const {mutate: createTx, mutation: createMutation} = useCreate();
	const {mutate: deleteTx} = useDelete();

	const accountOptions = accountsQuery.result.data ?? [];
	const categoryOptions = categoriesQuery.result.data ?? [];
	const goalOptions = (goalsQuery.data?.goals ?? []).filter((g) => g.status !== 'passe');
	const selectedGoal = isExpenseType ? goalOptions.find((g) => g.id === selectedGoalId) : undefined;
	const lockedGoalCategoryId = selectedGoal?.categoryId ?? null;
	const isPatrimonyIncome = PATRIMONY_INCOME_TYPES.includes(selectedType);
	const firstAccountId = accountOptions[0]?.id;

	useEffect(() => {
		if (firstAccountId !== undefined && form.getFieldValue('accountId') === undefined) {
			form.setFieldValue('accountId', firstAccountId);
		}
	}, [firstAccountId, form]);

	const submit = (values: TransactionFormValues): void => {
		const rawCents = Math.round(values.amountEuros * 100) || 0;
		const amountCents = OUTFLOW_TYPES.includes(values.type) ? -Math.abs(rawCents) : Math.abs(rawCents);
		const isoDate = values.date.format('YYYY-MM-DD');

		createTx(
			{
				resource: 'transactions',
				values: {
					accountId: values.accountId,
					date: isoDate,
					label: values.label.trim(),
					type: values.type,
					categoryId: hideCategory ? null : (values.categoryId ?? null),
					goalId: values.goalId ?? null,
					amountCents,
				},
				successNotification: () => ({type: 'success', message: translate('transactions.created')}),
			},
			{
				onSuccess: (response) => {
					const createdId = Number(response.data.id);
					const resolvedCategoryId =
						typeof response.data.categoryId === 'number'
							? response.data.categoryId
							: (values.categoryId ?? null);
					const accountName = accountOptions.find((acc) => acc.id === values.accountId)?.name ?? '';
					const categoryName = resolvedCategoryId
						? (categoryOptions.find((cat) => cat.id === resolvedCategoryId)?.name ??
							(PATRIMONY_INCOME_TYPES.includes(values.type) ? PATRIMONY_INCOME_CATEGORY.name : null))
						: null;
					const goalName = values.goalId ? (goalOptions.find((g) => g.id === values.goalId)?.name ?? null) : null;
					setSessionItems((prev) => [
						{id: createdId, date: isoDate, accountName, label: values.label.trim(), categoryName, goalName, type: values.type, amountCents},
						...prev,
					]);
					// Conserve compte, date et type pour enchaîner rapidement ; vide libellé, catégorie, objectif et montant
					form.setFieldsValue({label: '', categoryId: undefined, goalId: undefined, amountEuros: undefined});
					void queryClient.invalidateQueries();
					labelInputRef.current?.focus();
				},
			}
		);
	};

	const removeSessionItem = (item: CreatedSessionItem): void => {
		deleteTx(
			{resource: 'transactions', id: item.id},
			{
				onSuccess: () => {
					setSessionItems((prev) => prev.filter((row) => row.id !== item.id));
					void queryClient.invalidateQueries();
				},
			}
		);
	};

	const sessionNetCents = sessionItems.reduce((sum, item) => sum + item.amountCents, 0) || 0;
	const sessionNetVisual = signVisual(sessionNetCents, {zeroTone: 'warning'});

	return (
		<Space orientation="vertical" size="middle" className="w-full">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<Space wrap>
					<Link href="/transactions">
						<Button icon={<ArrowLeftOutlined />}>{translate('transactions.backToList')}</Button>
					</Link>
					<Typography.Title level={3} className="!m-0">
						{translate('transactions.createTitle')}
					</Typography.Title>
				</Space>
				<Button icon={<TagOutlined />} onClick={() => setCreatingCategory(true)}>
					{translate('categories.createButton')}
				</Button>
			</div>

			{!accountsQuery.query.isLoading && accountOptions.length === 0 && (
				<Alert
					type="warning"
					showIcon
					title={translate('transactions.noAccountWarning')}
					action={
						<Link href="/accounts">
							<Button size="small" type="primary">
								{translate('accounts.createButton')}
							</Button>
						</Link>
					}
				/>
			)}

			<Row gutter={[16, 16]}>
				<Col xs={24} lg={11}>
					<Card size="small" title={translate('transactions.createFormTitle')}>
						<Form<TransactionFormValues>
							form={form}
							layout="vertical"
							initialValues={{date: dayjs(), type: 'depense'}}
							onFinish={submit}
						>
							<Row gutter={12}>
								<Col xs={24} sm={12}>
									<Form.Item name="accountId" label={translate('transactions.account')} rules={[{required: true}]}>
										<Select options={accountOptions.map((acc) => ({value: acc.id, label: acc.name}))} />
									</Form.Item>
								</Col>
								<Col xs={24} sm={12}>
									<Form.Item name="date" label={translate('transactions.date')} rules={[{required: true}]}>
										<DatePicker format="DD/MM/YYYY" allowClear={false} className="w-full" />
									</Form.Item>
								</Col>
							</Row>
							<Row gutter={12}>
								<Col xs={24} sm={12}>
									<Form.Item name="type" label={translate('transactions.type')} rules={[{required: true}]}>
										<Select
											options={TRANSACTION_TYPES.map((value) => ({value, label: translate(`transactions.types.${value}`)}))}
											onChange={(next) => {
												if (!GOAL_LINKABLE_TRANSACTION_TYPES.includes(next)) {
													form.setFieldValue('goalId', undefined);
												}
												if (TRANSACTION_TYPES_WITHOUT_CATEGORY.includes(next)) {
													form.setFieldValue('categoryId', undefined);
												} else if (PATRIMONY_INCOME_TYPES.includes(next)) {
													const patrimonyCat = categoryOptions.find(
														(cat) => cat.name === PATRIMONY_INCOME_CATEGORY.name
													);
													if (patrimonyCat) {
														form.setFieldValue('categoryId', patrimonyCat.id);
													}
												}
											}}
										/>
									</Form.Item>
								</Col>
								{!hideCategory && (
									<Col xs={24} sm={12}>
										<Form.Item
											name="categoryId"
											label={translate('transactions.category')}
											extra={
												isPatrimonyIncome
													? translate('transactions.patrimonyCategoryLockedTooltip')
													: selectedGoal?.categoryName
														? translate('transactions.goalCategoryAutoNote', {category: selectedGoal.categoryName})
														: undefined
											}
										>
											<Select
												allowClear
												showSearch
												disabled={lockedGoalCategoryId !== null || isPatrimonyIncome}
												optionFilterProp="label"
												placeholder={translate('transactions.uncategorized')}
												options={categoryOptions.map((cat) => ({value: cat.id, label: cat.name}))}
											/>
										</Form.Item>
									</Col>
								)}
							</Row>
							{isExpenseType && (
								<Form.Item
									name="goalId"
									label={translate('transactions.goal')}
									extra={translate('transactions.goalHint')}
								>
									<Select
										allowClear
										showSearch
										optionFilterProp="label"
										placeholder={translate('transactions.noGoal')}
										options={goalOptions.map((g) => ({value: g.id, label: g.name}))}
										onChange={(nextGoalId) => {
											const chosen = goalOptions.find((g) => g.id === nextGoalId);
											if (chosen) {
												form.setFieldValue('type', 'projet');
												if (chosen.categoryId !== null) {
													form.setFieldValue('categoryId', chosen.categoryId);
												}
											}
										}}
									/>
								</Form.Item>
							)}
							<Form.Item name="label" label={translate('transactions.label')} rules={[{required: true, max: 200}]}>
								<Input ref={labelInputRef} placeholder={translate('transactions.labelPlaceholder')} />
							</Form.Item>
							<Form.Item name="amountEuros" label={translate('transactions.amount')} rules={[{required: true}]}>
								<InputNumber min={0.01} step={10} suffix="€" className="w-full" />
							</Form.Item>
							<Space orientation="vertical" size="small" className="w-full">
								<Button
									type="primary"
									htmlType="submit"
									icon={<PlusOutlined />}
									loading={createMutation.isPending}
									disabled={accountOptions.length === 0}
									block
								>
									{translate('transactions.createAndStay')}
								</Button>
								<Typography.Text type="secondary" className="text-xs">
									{translate('transactions.stayOnPageHint')}
								</Typography.Text>
							</Space>
						</Form>
					</Card>
				</Col>

				<Col xs={24} lg={13}>
					<Card
						size="small"
						className="h-full"
						title={translate('transactions.sessionAddedTitle', {count: sessionItems.length})}
						extra={
							sessionItems.length > 0 && (
								<TrendValue value={money(sessionNetCents)} tone={sessionNetVisual.tone} trend={sessionNetVisual.trend} strong />
							)
						}
					>
						{sessionItems.length === 0 ? (
							<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={translate('transactions.sessionEmpty')} />
						) : (
							<Table<CreatedSessionItem>
								size="small"
								rowKey="id"
								pagination={false}
								scroll={{x: 'max-content'}}
								dataSource={sessionItems}
								columns={[
									{title: translate('transactions.date'), dataIndex: 'date', render: (value: string) => date(value)},
									{title: translate('transactions.account'), dataIndex: 'accountName'},
									{title: translate('transactions.label'), dataIndex: 'label'},
									{
										title: translate('transactions.category'),
										dataIndex: 'categoryName',
										render: (value: string | null) => (value ? <Tag>{value}</Tag> : <Typography.Text type="secondary">—</Typography.Text>),
									},
									{
										title: translate('transactions.goal'),
										dataIndex: 'goalName',
										render: (value: string | null) => (value ? <Tag color="blue">{value}</Tag> : <Typography.Text type="secondary">—</Typography.Text>),
									},
									{
										title: translate('transactions.amount'),
										dataIndex: 'amountCents',
										align: 'right',
										render: (cents: number) => {
											const visual = signVisual(cents, {zeroTone: 'warning'});
											return <TrendValue value={money(cents)} tone={visual.tone} strong />;
										},
									},
									{
										title: '',
										key: 'actions',
										render: (_, item) => (
											<Popconfirm
												title={translate('transactions.deleteConfirm')}
												okText={translate('buttons.delete')}
												cancelText={translate('buttons.cancel')}
												onConfirm={() => removeSessionItem(item)}
											>
												<Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label={translate('buttons.delete')} />
											</Popconfirm>
										),
									},
								]}
							/>
						)}
					</Card>
				</Col>
			</Row>

			<CategoryCreateModal
				open={creatingCategory}
				onClose={() => setCreatingCategory(false)}
				onCreated={() => void categoriesQuery.query.refetch()}
			/>
		</Space>
	);
};

export default TransactionCreatePage;
