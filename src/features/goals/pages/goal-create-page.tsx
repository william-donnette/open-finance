'use client';

import GoalFormFields, {GOAL_FORM_DEFAULTS, toGoalPayload, type GoalFormValues} from '@features/goals/components/goal-form-fields';
import {Create, useForm} from '@refinedev/antd';
import {Form} from 'antd';
import type {FunctionComponent} from 'react';

/** Création manuelle d'un objectif (l'assistant « Objectifs » peut aussi le créer en conversation). */
const GoalCreatePage: FunctionComponent = () => {
	const {formProps, saveButtonProps} = useForm({resource: 'goals', action: 'create', redirect: 'list'});
	return (
		<Create saveButtonProps={saveButtonProps}>
			<Form
				{...formProps}
				layout="vertical"
				initialValues={GOAL_FORM_DEFAULTS}
				onFinish={(values) => formProps.onFinish?.(toGoalPayload(values as GoalFormValues))}
			>
				<GoalFormFields />
			</Form>
		</Create>
	);
};

export default GoalCreatePage;
