import {
	ExclamationCircleOutlined,
	InfoCircleOutlined,
	UploadOutlined,
	WarningOutlined,
} from '@ant-design/icons';
import type {DocumentAdvice} from '@core/documents/advice';
import {useCurrency} from '@core/hooks/useCurrency';
import {useTranslate} from '@refinedev/core';
import {STATUS_COLORS} from '@theme';
import {Button, List, Tag, Typography} from 'antd';
import Link from 'next/link';
import type {FunctionComponent, ReactNode} from 'react';

const PRIORITY_VISUALS: Record<DocumentAdvice['priority'], {color: string; icon: ReactNode}> = {
	haute: {color: STATUS_COLORS.critical, icon: <ExclamationCircleOutlined />},
	moyenne: {color: STATUS_COLORS.warning, icon: <WarningOutlined />},
	basse: {color: 'default', icon: <InfoCircleOutlined />},
};

/** Nombre de mois manquants cités en clair avant « … ». */
const LISTED_MONTHS = 6;

/** Conseils de documents à déposer pour compléter les données, avec la priorité et le type de document attendu. */
const DocumentAdviceList: FunctionComponent<{advice: ReadonlyArray<DocumentAdvice>}> = ({
	advice,
}) => {
	const translate = useTranslate();
	const {month} = useCurrency();
	const monthsText = (months: ReadonlyArray<string>): string =>
		months
			.slice(-LISTED_MONTHS)
			.map((value) => month(value))
			.join(', ') + (months.length > LISTED_MONTHS ? ' …' : '');

	return (
		<List
			size="small"
			dataSource={[...advice]}
			locale={{emptyText: translate('dataHealth.advice.none')}}
			renderItem={(item) => {
				const visual = PRIORITY_VISUALS[item.priority];
				return (
					<List.Item
						actions={[
							<Link key="upload" href="/documents">
								<Button size="small" icon={<UploadOutlined />}>
									{translate('dataHealth.advice.upload')}
								</Button>
							</Link>,
						]}
					>
						<List.Item.Meta
							avatar={
								<Tag color={visual.color} icon={visual.icon}>
									{translate(`dataHealth.advice.priorities.${item.priority}`)}
								</Tag>
							}
							title={translate(`dataHealth.advice.kinds.${item.kind}`, {
								subject: item.subject ?? '',
								count: item.months.length,
								year: item.year ?? '',
							})}
							description={
								<Typography.Text type="secondary">
									{translate(`dataHealth.advice.hints.${item.kind}`, {
										months: monthsText(item.months),
										year: item.year ?? '',
									})}
									{' · '}
									{translate('dataHealth.advice.expectedType', {
										type: translate(`documents.types.${item.documentType}`),
									})}
								</Typography.Text>
							}
						/>
					</List.Item>
				);
			}}
		/>
	);
};

export default DocumentAdviceList;
