'use client';

import {useCurrency} from '@core/hooks/useCurrency';
import {Show} from '@refinedev/antd';
import {useShow, useTranslate} from '@refinedev/core';
import type {FunctionComponent} from 'react';

interface ReportRecord {
	id: number;
	month: string;
	html: string;
}

/** Rapport mensuel affiché tel qu'il a été généré (HTML autonome, isolé dans un cadre sans script). */
const ReportShowPage: FunctionComponent = () => {
	const translate = useTranslate();
	const {month} = useCurrency();
	const {query} = useShow<ReportRecord>({resource: 'reports'});
	const record = query.data?.data;

	return (
		<Show isLoading={query.isLoading} title={translate('reports.showTitle', {month: month(record?.month)})} canEdit={false} canDelete={false}>
			{record && <iframe title={record.month} srcDoc={record.html} sandbox="" className="w-full rounded border-0" style={{height: 'calc(100vh - 220px)'}} />}
		</Show>
	);
};

export default ReportShowPage;
