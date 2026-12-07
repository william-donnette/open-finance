import {CheckCircleOutlined, CheckOutlined, ClockCircleOutlined, CloseCircleOutlined, CloseOutlined, SwapOutlined} from '@ant-design/icons';
import {useCurrency} from '@core/hooks/useCurrency';
import type {ProposalDto} from '@core/interfaces/api';
import type {ProposalStatus} from '@core/interfaces/finance';
import {useTranslate} from '@refinedev/core';
import {STATUS_COLORS} from '@theme';
import {Button, Card, Descriptions, Space, Tag, Typography} from 'antd';
import type {FunctionComponent, ReactNode} from 'react';

const STATUS_VISUALS: Record<ProposalStatus, {color: string; icon: ReactNode}> = {
	en_attente: {color: STATUS_COLORS.warning, icon: <ClockCircleOutlined />},
	acceptee: {color: STATUS_COLORS.good, icon: <CheckCircleOutlined />},
	refusee: {color: 'default', icon: <CloseCircleOutlined />},
	remplacee: {color: 'default', icon: <SwapOutlined />},
};

type Formatter = 'text' | 'money' | 'month' | 'percent' | 'number' | `enum:${string}`;

/** Champs affichés par type de proposition, dans l'ordre, avec leur libellé et leur format. */
const GOAL_FIELDS: ReadonlyArray<[string, string, Formatter]> = [
	['name', 'goals.fields.name', 'text'],
	['type', 'goals.fields.type', 'enum:goals.types'],
	['targetCents', 'goals.fields.target', 'money'],
	['targetDate', 'goals.fields.targetDate', 'month'],
	['allocatedCents', 'goals.fields.allocated', 'money'],
	['assumedReturn', 'goals.fields.assumedReturn', 'percent'],
	['description', 'goals.fields.description', 'text'],
];

const PROFILE_FIELDS: ReadonlyArray<[string, string, Formatter]> = [
	['riskTolerance', 'settings.riskTolerance', 'enum:settings.riskTolerances'],
	['situation', 'settings.situation', 'text'],
	['birthYear', 'settings.birthYear', 'number'],
	['retirementAge', 'settings.retirementAge', 'number'],
	['netMonthlyIncomeCents', 'settings.netMonthlyIncome', 'money'],
	['fiDefinition', 'settings.fiDefinition', 'enum:settings.fiDefinitions'],
	['fiWithdrawalRate', 'settings.fiWithdrawalRate', 'percent'],
	['fiAssumedReturn', 'settings.fiAssumedReturn', 'percent'],
	['referenceRate', 'settings.referenceRate', 'percent'],
	['emergencyTargetMonths', 'settings.emergencyTargetMonths', 'number'],
	['shortTermMonths', 'settings.shortTermMonths', 'number'],
	['mediumTermMonths', 'settings.mediumTermMonths', 'number'],
	['splitNeeds', 'categoryGroups.besoins', 'percent'],
	['splitWants', 'categoryGroups.envies', 'percent'],
	['splitSavings', 'categoryGroups.epargne', 'percent'],
];

interface ProposalCardProps {
	proposal: ProposalDto;
	/** Décision de l'utilisateur ; absente pour un simple rappel d'historique */
	onDecide?: (accept: boolean) => void;
	isDeciding?: boolean;
}

/**
 * Proposition soumise par un client MCP : ce qui serait créé ou modifié, l'explication donnée,
 * et la décision de l'utilisateur (rien n'est écrit sans son accord).
 */
const ProposalCard: FunctionComponent<ProposalCardProps> = ({proposal, onDecide, isDeciding = false}) => {
	const translate = useTranslate();
	const {money, month, percent} = useCurrency();
	const visual = STATUS_VISUALS[proposal.status];
	const fields = proposal.kind === 'profil' ? PROFILE_FIELDS : GOAL_FIELDS;

	const format = (value: unknown, formatter: Formatter): string => {
		if (value === null || value === undefined || value === '') {
			return '—';
		}
		if (formatter === 'money') {
			return money(Number(value));
		}
		if (formatter === 'month') {
			return month(String(value).slice(0, 7));
		}
		if (formatter === 'percent') {
			return percent(Number(value), 1);
		}
		if (formatter.startsWith('enum:')) {
			return translate(`${formatter.slice(5)}.${String(value)}`);
		}
		return String(value);
	};

	const rows = fields.filter(([key]) => proposal.payload[key] !== undefined);

	return (
		<Card
			size="small"
			className="border-dashed"
			title={translate(`proposals.kinds.${proposal.kind}`)}
			extra={
				<Space size={4}>
					<Tag>{proposal.origin}</Tag>
					<Tag color={visual.color} icon={visual.icon}>
						{translate(`proposals.statuses.${proposal.status}`)}
					</Tag>
				</Space>
			}
		>
			{proposal.rationale && <Typography.Paragraph className="whitespace-pre-wrap">{proposal.rationale}</Typography.Paragraph>}
			<Descriptions size="small" column={{xs: 1, md: 2}} bordered>
				{rows.map(([key, label, formatter]) => (
					<Descriptions.Item key={key} label={translate(label)}>
						{format(proposal.payload[key], formatter)}
					</Descriptions.Item>
				))}
			</Descriptions>
			{proposal.status === 'en_attente' && onDecide && (
				<Space className="mt-3">
					<Button type="primary" icon={<CheckOutlined />} loading={isDeciding} onClick={() => onDecide(true)}>
						{translate('proposals.accept')}
					</Button>
					<Button icon={<CloseOutlined />} disabled={isDeciding} onClick={() => onDecide(false)}>
						{translate('proposals.refuse')}
					</Button>
				</Space>
			)}
		</Card>
	);
};

export default ProposalCard;
