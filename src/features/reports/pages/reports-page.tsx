'use client';

import {FileAddOutlined} from '@ant-design/icons';
import {useAction} from '@core/hooks/useAction';
import {useCurrency} from '@core/hooks/useCurrency';
import {List, ShowButton, useTable} from '@refinedev/antd';
import {useTranslate} from '@refinedev/core';
import {compareText} from '@ui/table-sorters';
import {Button, Table} from 'antd';
import type {FunctionComponent} from 'react';

interface ReportRow {
	id: number;
	month: string;
	advice: string | null;
	createdAt: string;
}

/** Rapports mensuels générés le 1er du mois (ou à la demande pour le mois écoulé). */
const ReportsPage: FunctionComponent = () => {
	const translate = useTranslate();
	const {month, date} = useCurrency();
	const generate = useAction('actions/report', 'reports.generated');
	const {tableProps, tableQuery} = useTable<ReportRow>({resource: 'reports', sorters: {initial: [{field: 'month', order: 'desc'}]}, syncWithLocation: false});

	return (
		<List
			title={translate('reports.title')}
			headerButtons={
				<Button type="primary" icon={<FileAddOutlined />} loading={generate.isRunning} onClick={() => void generate.run().then(() => tableQuery.refetch())}>
					{translate('reports.generate')}
				</Button>
			}
		>
			<Table<ReportRow> {...tableProps} rowKey="id" size="small">
				<Table.Column<ReportRow> dataIndex="month" title={translate('reports.month')} sorter={(a, b) => compareText(a.month, b.month)} render={(key: string) => month(key)} />
				<Table.Column<ReportRow> dataIndex="createdAt" title={translate('reports.createdAt')} sorter={(a, b) => compareText(a.createdAt, b.createdAt)} render={(value: string) => date(value)} />
				<Table.Column<ReportRow> dataIndex="advice" title={translate('reports.advice')} sorter={(a, b) => Number(Boolean(a.advice)) - Number(Boolean(b.advice))} render={(advice: string | null) => translate(advice ? 'reports.withAdvice' : 'reports.withoutAdvice')} />
				<Table.Column<ReportRow> key="actions" render={(_, row) => <ShowButton hideText size="small" recordItemId={row.id} />} />
			</Table>
		</List>
	);
};

export default ReportsPage;
