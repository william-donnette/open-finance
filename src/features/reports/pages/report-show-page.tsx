'use client';

import {useCurrency} from '@core/hooks/useCurrency';
import {useMetric} from '@core/hooks/useMetric';
import type {MonthlyReportDto} from '@core/interfaces/api';
import {Show} from '@refinedev/antd';
import {useTranslate} from '@refinedev/core';
import PageState from '@ui/page-state';
import {useParams} from 'next/navigation';
import type {FunctionComponent} from 'react';

/** Rapport d'un mois : entièrement calculé et à jour à chaque affichage (HTML autonome, isolé sans script). */
const ReportShowPage: FunctionComponent = () => {
	const translate = useTranslate();
	const {month} = useCurrency();
	const key = String(useParams<{id: string}>().id ?? '');
	const report = useMetric<MonthlyReportDto>(`monthly-reports/${key}`);

	return (
		<Show
			title={translate('reports.showTitle', {month: month(key)})}
			canEdit={false}
			canDelete={false}
		>
			<PageState
				isLoading={report.isLoading}
				isError={report.isError}
				errorTitle={translate('errors.loading')}
			>
				{report.data && (
					<iframe
						title={key}
						srcDoc={report.data.html}
						sandbox=""
						className="w-full rounded border-0"
						style={{height: 'calc(100vh - 220px)'}}
					/>
				)}
			</PageState>
		</Show>
	);
};

export default ReportShowPage;
