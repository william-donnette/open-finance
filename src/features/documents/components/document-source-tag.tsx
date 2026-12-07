import {FileTextOutlined} from '@ant-design/icons';
import {API_URL} from '@config';
import {useCurrency} from '@core/hooks/useCurrency';
import type {DocumentRefDto} from '@core/interfaces/api';
import {useTranslate} from '@refinedev/core';
import {Tag, Tooltip} from 'antd';
import type {FunctionComponent} from 'react';

/** Provenance d'une donnée : le document d'origine (type, période, établissement), ouvert dans un nouvel onglet. */
const DocumentSourceTag: FunctionComponent<{document: DocumentRefDto}> = ({document}) => {
	const translate = useTranslate();
	const {date} = useCurrency();
	const period = document.periodStart && document.periodEnd ? translate('documents.sourcePeriod', {from: date(document.periodStart), to: date(document.periodEnd)}) : '';
	return (
		<Tooltip title={[translate(`documents.types.${document.type}`), document.institution, period, document.fileName].filter(Boolean).join(' · ')}>
			<a href={`${API_URL}/documents/${document.id}/file`} target="_blank" rel="noreferrer">
				<Tag icon={<FileTextOutlined />} className="max-w-48 truncate">
					{document.fileName}
				</Tag>
			</a>
		</Tooltip>
	);
};

export default DocumentSourceTag;
