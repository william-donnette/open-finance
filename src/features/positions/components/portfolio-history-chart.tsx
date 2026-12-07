'use client';

import {useCurrency} from '@core/hooks/useCurrency';
import {useMetric} from '@core/hooks/useMetric';
import type {PortfolioHistoryDto} from '@core/interfaces/api';
import {useTranslate} from '@refinedev/core';
import PageState from '@ui/page-state';
import TimeSeriesChart, {type TimeSeriesPoint} from '@ui/time-series-chart';
import {Card, Segmented, Typography} from 'antd';
import dayjs from 'dayjs';
import {useMemo, useState, type FunctionComponent} from 'react';

type HistoryRange = '6m' | '1y' | 'all';

/**
 * Courbe hebdomadaire d'évolution du portefeuille : valeur totale et montant investi (prix de revient) sur un seul
 * axe, avec sélecteur d'horizon (6 mois, 1 an, tout l'historique).
 */
const PortfolioHistoryChart: FunctionComponent = () => {
	const translate = useTranslate();
	const {moneyShort, date} = useCurrency();
	const {data, isLoading, isError} = useMetric<PortfolioHistoryDto>('metrics/portfolio-history');
	const [range, setRange] = useState<HistoryRange>('1y');

	const series = useMemo<Array<TimeSeriesPoint>>(() => {
		const points = data?.points ?? [];
		if (points.length === 0) {
			return [];
		}
		const lastIso = points.at(-1)?.date;
		const cutoff =
			range === 'all' || !lastIso
				? null
				: dayjs(lastIso)
						.subtract(range === '6m' ? 6 : 12, 'month')
						.format('YYYY-MM-DD');
		const visible = cutoff ? points.filter((point) => point.date >= cutoff) : points;
		const hasCost = visible.some((point) => point.costCents > 0);
		if (!hasCost) {
			return visible.map((point) => ({period: date(point.date), value: point.valueCents / 100}));
		}
		const valueLabel = translate('positions.history.value');
		const costLabel = translate('positions.history.invested');
		return visible.flatMap((point) => {
			const period = date(point.date);
			return [
				{period, value: point.valueCents / 100, series: valueLabel},
				{period, value: point.costCents / 100, series: costLabel},
			];
		});
	}, [data, range, date, translate]);

	if (!isLoading && !isError && (data?.points.length ?? 0) < 2) {
		return null;
	}

	return (
		<Card
			size="small"
			className="h-full"
			title={translate('positions.history.title')}
			extra={
				<Segmented<HistoryRange>
					size="small"
					value={range}
					onChange={setRange}
					options={[
						{value: '6m', label: translate('positions.history.ranges.6m')},
						{value: '1y', label: translate('positions.history.ranges.1y')},
						{value: 'all', label: translate('positions.history.ranges.all')},
					]}
				/>
			}
		>
			<PageState isLoading={isLoading} isError={isError} errorTitle={translate('errors.loading')}>
				<TimeSeriesChart
					kind="area"
					data={series}
					format={(euros) => moneyShort(euros * 100)}
					height={380}
					emptyText={translate('positions.history.empty')}
				/>
				<Typography.Text type="secondary" className="mt-2 block text-xs">
					{translate('positions.history.hint')}
				</Typography.Text>
			</PageState>
		</Card>
	);
};

export default PortfolioHistoryChart;
