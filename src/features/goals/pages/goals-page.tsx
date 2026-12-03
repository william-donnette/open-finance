'use client';

import {RobotOutlined} from '@ant-design/icons';
import {useCurrency} from '@core/hooks/useCurrency';
import {useMetric} from '@core/hooks/useMetric';
import type {GoalPlanDto, GoalsDto} from '@core/interfaces/api';
import GoalCard from '@features/goals/components/goal-card';
import {CreateButton} from '@refinedev/antd';
import {useTranslate} from '@refinedev/core';
import PageState from '@ui/page-state';
import {compareNullableNumber, compareText} from '@ui/table-sorters';
import {Alert, Button, Col, Empty, Row, Segmented, Space, Typography} from 'antd';
import Link from 'next/link';
import {useState, type FunctionComponent} from 'react';

type GoalSortKey = 'priority' | 'deadline' | 'progress' | 'target';

/** Compare deux objectifs selon le critère choisi (priorité, échéance, avancement ou cible). */
const sortGoals = (items: ReadonlyArray<GoalPlanDto>, sortBy: GoalSortKey): Array<GoalPlanDto> =>
	[...items].sort((a, b) => {
		switch (sortBy) {
			case 'priority':
				return a.priority - b.priority;
			case 'deadline':
				return compareText(a.targetDate, b.targetDate);
			case 'progress':
				return compareNullableNumber(b.progress, a.progress);
			case 'target':
				return compareNullableNumber(b.targetCents, a.targetCents);
		}
	});

/** Objectifs (stockés en base) avec leur plan de financement calculé et tri rapide. */
const GoalsPage: FunctionComponent = () => {
	const translate = useTranslate();
	const {money} = useCurrency();
	const [sortBy, setSortBy] = useState<GoalSortKey>('priority');
	const {data, isLoading, isError, refetch} = useMetric<GoalsDto>('metrics/goals');

	return (
		<Space orientation="vertical" size="middle" className="w-full">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<Typography.Title level={3} className="!m-0">
					{translate('goals.title')}
				</Typography.Title>
				<Space wrap>
					<Segmented<GoalSortKey>
						size="small"
						value={sortBy}
						onChange={setSortBy}
						options={[
							{value: 'priority', label: translate('goals.sort.priority')},
							{value: 'deadline', label: translate('goals.sort.deadline')},
							{value: 'progress', label: translate('goals.sort.progress')},
							{value: 'target', label: translate('goals.sort.target')},
						]}
					/>
					<Link href="/advisor?mode=objectifs">
						<Button icon={<RobotOutlined />}>{translate('goals.createWithAssistant')}</Button>
					</Link>
					<CreateButton resource="goals" />
				</Space>
			</div>
			<PageState isLoading={isLoading} isError={isError} errorTitle={translate('errors.loading')}>
				{data && (
					<>
						<Alert type="info" showIcon title={translate('goals.available', {amount: money(data.availableMonthlySavingsCents)})} />
						{data.goals.length === 0 ? (
							<Empty description={translate('goals.empty')} />
						) : (
							<Row gutter={[16, 16]}>
								{sortGoals(data.goals, sortBy).map((goal) => (
									<Col key={goal.id} xs={24} md={12} xl={8}>
										<GoalCard goal={goal} onDeleted={refetch} />
									</Col>
								))}
							</Row>
						)}
					</>
				)}
			</PageState>
		</Space>
	);
};

export default GoalsPage;
