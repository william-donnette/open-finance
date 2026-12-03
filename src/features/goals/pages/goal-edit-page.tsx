'use client';

import GoalFormFields, {toGoalFormValues, toGoalPayload, type GoalFormValues} from '@features/goals/components/goal-form-fields';
import {Edit, useForm} from '@refinedev/antd';
import {Form} from 'antd';
import {useEffect, type FunctionComponent} from 'react';

/** Modification d'un objectif : les montants enregistrés en centimes sont présentés en euros. */
const GoalEditPage: FunctionComponent = () => {
	const {formProps, saveButtonProps, query, form} = useForm({resource: 'goals', action: 'edit', redirect: 'list'});
	const record = query?.data?.data;

	useEffect(() => {
		if (record) {
			form.setFieldsValue(toGoalFormValues(record as Parameters<typeof toGoalFormValues>[0]));
		}
	}, [record, form]);

	return (
		<Edit saveButtonProps={saveButtonProps} isLoading={query?.isLoading}>
			<Form {...formProps} initialValues={undefined} layout="vertical" onFinish={(values) => formProps.onFinish?.(toGoalPayload(values as GoalFormValues))}>
				<GoalFormFields />
			</Form>
		</Edit>
	);
};

export default GoalEditPage;
