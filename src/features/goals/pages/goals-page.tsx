'use client';

import {InfoCircleOutlined, PlusOutlined} from '@ant-design/icons';
import {useCurrency} from '@core/hooks/useCurrency';
import {useMetric} from '@core/hooks/useMetric';
import type {GoalPlanDto, GoalsDto, ProposalDto} from '@core/interfaces/api';
import GoalCard from '@features/goals/components/goal-card';
import GoalFormModal from '@features/goals/components/goal-form-modal';
import ProposalCard from '@features/proposals/components/proposal-card';
import {useProposalDecision} from '@features/proposals/hooks/useProposalDecision';
import {useTranslate} from '@refinedev/core';
import PageState from '@ui/page-state';
import {compareNullableNumber, compareText} from '@ui/table-sorters';
import {Alert, Button, Card, Checkbox, Col, Empty, Row, Segmented, Space, Tooltip, Typography} from 'antd';
import {useState, type FunctionComponent} from 'react';

type GoalSortKey = 'deadline' | 'progress' | 'target';

/** Compare deux objectifs selon le critère choisi (échéance, avancement ou cible). */
const sortGoals = (items: ReadonlyArray<GoalPlanDto>, sortBy: GoalSortKey): Array<GoalPlanDto> =>
	[...items].sort((a, b) => {
		switch (sortBy) {
			case 'deadline':
				return compareText(a.targetDate, b.targetDate);
			case 'progress':
				return compareNullableNumber(b.progress, a.progress);
			case 'target':
				return compareNullableNumber(b.targetCents, a.targetCents);
		}
	});

/**
 * Objectifs avec leur plan de financement calculé, gestion directe (création, modification, rattachement de comptes)
 * et validation des éventuelles propositions soumises par un client MCP.
 */
const GoalsPage: FunctionComponent = () => {
	const translate = useTranslate();
	const {money} = useCurrency();
	const [sortBy, setSortBy] = useState<GoalSortKey>('deadline');
	const [showPast, setShowPast] = useState(false);
	const [modalOpen, setModalOpen] = useState(false);
	const [editingGoal, setEditingGoal] = useState<GoalPlanDto | null>(null);
	const {data, isLoading, isError, refetch} = useMetric<GoalsDto>('metrics/goals');
	const proposals = useMetric<Array<ProposalDto>>('proposals');
	const pendingGoalProposals = (proposals.data ?? []).filter((proposal) => proposal.kind !== 'profil' && proposal.status === 'en_attente');
	const {decide, decidingId} = useProposalDecision(() => {
		proposals.refetch();
		refetch();
	});

	const openCreate = (): void => {
		setEditingGoal(null);
		setModalOpen(true);
	};

	const openEdit = (goal: GoalPlanDto): void => {
		setEditingGoal(goal);
		setModalOpen(true);
	};

	return (
		<Space orientation="vertical" size="large" className="w-full">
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
							{value: 'deadline', label: translate('goals.sort.deadline')},
							{value: 'progress', label: translate('goals.sort.progress')},
							{value: 'target', label: translate('goals.sort.target')},
						]}
					/>
					<Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
						{translate('goals.createButton')}
					</Button>
				</Space>
			</div>

			{pendingGoalProposals.length > 0 && (
				<Card size="small" title={translate('proposals.pendingGoals')}>
					<Space orientation="vertical" className="w-full">
						{pendingGoalProposals.map((proposal) => (
							<ProposalCard key={proposal.id} proposal={proposal} isDeciding={decidingId === proposal.id} onDecide={(accept) => void decide(proposal, accept)} />
						))}
					</Space>
				</Card>
			)}

			<PageState isLoading={isLoading} isError={isError} errorTitle={translate('errors.loading')}>
				{data &&
					(() => {
						const pastCount = data.goals.filter((goal) => goal.status === 'passe').length;
						const visibleGoals = showPast ? data.goals : data.goals.filter((goal) => goal.status !== 'passe');
						return (
							<Space orientation="vertical" size="large" className="w-full">
								<Alert
									type="info"
									showIcon
									title={
										<Tooltip title={translate('goals.availableTooltip')}>
											<span className="inline-flex items-center gap-1.5">
												<span>
													{translate('goals.availableSplit', {
														projects: money(data.availableMonthlySavingsCents),
														wealth: money(data.availableWealthMonthlySavingsCents),
													})}
												</span>
												<InfoCircleOutlined className="opacity-70" />
											</span>
										</Tooltip>
									}
								/>
								{pastCount > 0 && (
									<Checkbox checked={showPast} onChange={(event) => setShowPast(event.target.checked)}>
										{translate('goals.showPast', {count: pastCount})}
									</Checkbox>
								)}
								{data.goals.length === 0 ? (
									<Empty description={translate('goals.empty')} />
								) : visibleGoals.length === 0 ? (
									<Empty description={translate('goals.emptyActive')} />
								) : (
									<Row gutter={[24, 24]}>
										{sortGoals(visibleGoals, sortBy).map((goal) => (
											<Col key={goal.id} xs={24} md={12} xl={8}>
												<GoalCard goal={goal} onDeleted={refetch} onEdit={() => openEdit(goal)} />
											</Col>
										))}
									</Row>
								)}
							</Space>
						);
					})()}
			</PageState>

			<GoalFormModal
				open={modalOpen}
				goal={editingGoal}
				accounts={data?.accounts ?? []}
				onClose={() => setModalOpen(false)}
				onSaved={refetch}
			/>
		</Space>
	);
};

export default GoalsPage;
