import {useCurrency} from '@core/hooks/useCurrency';
import {AVERAGE_WINDOWS} from '@core/interfaces/finance';
import {useTable} from '@refinedev/antd';
import {useTranslate, useUpdate} from '@refinedev/core';
import {compareText} from '@ui/table-sorters';
import {InputNumber, Select, Switch, Table} from 'antd';
import type {FunctionComponent} from 'react';

interface AssetClassRow {
	id: number;
	code: string;
	taxRate: number;
	risk: number;
	expectedNetReturn: number;
	valueAverageWindow: string;
	gainAverageWindow: string;
	enabled: boolean;
}

/** Paramètres des classes d'actifs (fiscalité, risque, rendement espéré, fenêtres de moyenne), modifiables sur place. */
const AssetClassesTable: FunctionComponent = () => {
	const translate = useTranslate();
	const {percent} = useCurrency();
	const {tableProps} = useTable<AssetClassRow>({resource: 'asset-classes', pagination: {mode: 'off'}, syncWithLocation: false});
	const {mutate} = useUpdate();

	const save = (row: AssetClassRow, values: Partial<AssetClassRow>): void =>
		mutate({resource: 'asset-classes', id: row.id, values, successNotification: () => ({type: 'success', message: translate('settings.saved')})});

	/** Cellule éditable en pourcentage (saisie en %, enregistrée en décimal). */
	const renderPercentCell = (field: 'taxRate' | 'expectedNetReturn', value: number, row: AssetClassRow) => (
		<InputNumber
			size="small"
			step={0.1}
			suffix="%"
			defaultValue={Math.round(value * 10000) / 100}
			onBlur={(event) => {
				const next = Number(event.target.value.replace(',', '.')) / 100;
				if (!Number.isNaN(next) && next !== value) {
					save(row, {[field]: next});
				}
			}}
			aria-label={percent(value)}
		/>
	);
	const windowOptions = AVERAGE_WINDOWS.map((value) => ({value, label: translate(`settings.windows.${value}`)}));

	return (
		<Table<AssetClassRow> {...tableProps} rowKey="id" size="small" scroll={{x: 'max-content'}}>
			<Table.Column<AssetClassRow>
				dataIndex="enabled"
				title={translate('settings.classEnabled')}
				sorter={(a, b) => Number(a.enabled) - Number(b.enabled)}
				render={(value: boolean, row) => (
					<Switch
						size="small"
						checked={value}
						onChange={(next) => save(row, {enabled: next})}
						aria-label={translate(`assetClasses.${row.code}`)}
					/>
				)}
			/>
			<Table.Column<AssetClassRow> dataIndex="code" title={translate('patrimony.class')} sorter={(a, b) => compareText(translate(`assetClasses.${a.code}`), translate(`assetClasses.${b.code}`))} render={(code: string) => translate(`assetClasses.${code}`)} />
			<Table.Column<AssetClassRow> dataIndex="taxRate" title={translate('settings.taxRate')} sorter={(a, b) => a.taxRate - b.taxRate} render={(value: number, row) => renderPercentCell('taxRate', value, row)} />
			<Table.Column<AssetClassRow>
				dataIndex="risk"
				title={translate('patrimony.risk')}
				sorter={(a, b) => a.risk - b.risk}
				render={(value: number, row) => <InputNumber size="small" min={0} max={5} defaultValue={value} onChange={(next) => next !== null && save(row, {risk: next})} />}
			/>
			<Table.Column<AssetClassRow> dataIndex="expectedNetReturn" title={translate('patrimony.expectedReturn')} sorter={(a, b) => a.expectedNetReturn - b.expectedNetReturn} render={(value: number, row) => renderPercentCell('expectedNetReturn', value, row)} />
			<Table.Column<AssetClassRow>
				dataIndex="valueAverageWindow"
				title={translate('settings.valueWindow')}
				render={(value: string, row) => <Select size="small" className="min-w-56" defaultValue={value} options={windowOptions} onChange={(next) => save(row, {valueAverageWindow: next})} />}
			/>
			<Table.Column<AssetClassRow>
				dataIndex="gainAverageWindow"
				title={translate('settings.gainWindow')}
				render={(value: string, row) => <Select size="small" className="min-w-56" defaultValue={value} options={windowOptions} onChange={(next) => save(row, {gainAverageWindow: next})} />}
			/>
		</Table>
	);
};

export default AssetClassesTable;
