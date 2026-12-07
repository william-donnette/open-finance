'use client';

import {useCurrency} from '@core/hooks/useCurrency';
import type {PositionDto} from '@core/interfaces/api';
import {useTranslate} from '@refinedev/core';
import TreemapChart, {
	divergentHeatColor,
	divergentHeatTextColor,
	type TreemapGroupNode,
	type TreemapLeafNode,
} from '@ui/treemap-chart';
import {Card, Segmented, Space, Typography} from 'antd';
import {useMemo, useState, type FunctionComponent} from 'react';

type GroupMode = 'kind' | 'account';
type ColorMetric = 'daily' | 'gain';

interface PositionsTreemapProps {
	readonly items: ReadonlyArray<PositionDto>;
}

/** Amplitude de saturation de la palette divergente : ±5 % en variation du jour, ±25 % en plus-value latente. */
const DAILY_SCALE_MAX = 0.05;
const GAIN_SCALE_MAX = 0.25;

/** Libellé compact de la tuile : symbole court s'il existe, sinon début du nom tronqué proprement. */
const shortTileLabel = (item: Pick<PositionDto, 'name' | 'symbol'>): string => {
	if (item.symbol && item.symbol.length <= 8) {
		return item.symbol.toUpperCase();
	}
	const clean = item.name.replace(/\s+/g, ' ').trim();
	return clean.length <= 14 ? clean : `${clean.slice(0, 13).trim()}…`;
};

/** Flèche + pourcentage formaté pour les tuiles de la carte thermique. */
const formatChangeArrow = (rate: number | null, formatPercent: (value: number | null, digits?: number) => string): string | null => {
	if (rate === null) {
		return null;
	}
	const arrow = rate > 0 ? '▲' : rate < 0 ? '▼' : '•';
	return `${arrow} ${formatPercent(Math.abs(rate), 2)}`;
};

/**
 * Carte thermique (treemap façon Finviz) des positions détenues : rectangles proportionnels à la valeur actuelle,
 * regroupés par nature ou par compte, colorés selon la variation du jour (avec repli sur la plus-value latente)
 * ou directement selon la plus-value latente.
 */
const PositionsTreemap: FunctionComponent<PositionsTreemapProps> = ({items}) => {
	const translate = useTranslate();
	const {money, percent} = useCurrency();
	const [groupMode, setGroupMode] = useState<GroupMode>('kind');
	const [colorMetric, setColorMetric] = useState<ColorMetric>('daily');

	const hasAnyDaily = useMemo(() => items.some((item) => item.dailyChangeRate !== null), [items]);
	const effectiveMetric: ColorMetric = colorMetric === 'daily' && hasAnyDaily ? 'daily' : 'gain';
	const scaleMax = effectiveMetric === 'daily' ? DAILY_SCALE_MAX : GAIN_SCALE_MAX;

	const {groups, fallbackCount} = useMemo(() => {
		const valued = items
			.map((item) => ({item, currentCents: item.marketValueCents ?? item.documentValueCents}))
			.filter((entry) => entry.currentCents > 0);
		const totalCents = valued.reduce((sum, entry) => sum + entry.currentCents, 0);
		if (totalCents <= 0) {
			return {groups: [] as Array<TreemapGroupNode>, fallbackCount: 0};
		}

		let fallbacks = 0;
		const buckets = new Map<
			string,
			{
				label: string;
				totalCents: number;
				leaves: Array<{
					key: string;
					fullLabel: string;
					shortLabel: string;
					valueCents: number;
					dailyChangeRate: number | null;
					gainRate: number | null;
					weightedDaily: number;
					dailyWeight: number;
					costCents: number;
					gainCents: number;
					hasCost: boolean;
				}>;
			}
		>();

		for (const {item, currentCents} of valued) {
			const groupKey = groupMode === 'kind' ? item.kind : `account:${item.accountId}`;
			const groupLabel = groupMode === 'kind' ? translate(`instrumentKinds.${item.kind}`, item.kind) : item.accountName;
			const bucket = buckets.get(groupKey) ?? {label: groupLabel, totalCents: 0, leaves: []};
			bucket.totalCents += currentCents;

			// En regroupement par nature, un même titre détenu dans deux comptes est consolidé en une seule tuile
			const leafKey = groupMode === 'kind' ? `inst:${item.instrumentId}` : `pos:${item.accountId}:${item.instrumentId}`;
			const existing = bucket.leaves.find((leaf) => leaf.key === leafKey);
			if (existing) {
				existing.valueCents += currentCents;
				if (item.dailyChangeRate !== null) {
					existing.weightedDaily += item.dailyChangeRate * currentCents;
					existing.dailyWeight += currentCents;
					existing.dailyChangeRate = existing.weightedDaily / existing.dailyWeight;
				}
				if (item.costCents !== null && item.gainCents !== null) {
					existing.costCents += item.costCents;
					existing.gainCents += item.gainCents;
					existing.hasCost = true;
					existing.gainRate = existing.costCents > 0 ? existing.gainCents / existing.costCents : null;
				}
			} else {
				bucket.leaves.push({
					key: leafKey,
					fullLabel: groupMode === 'account' ? `${item.name} · ${item.accountName}` : item.name,
					shortLabel: shortTileLabel(item),
					valueCents: currentCents,
					dailyChangeRate: item.dailyChangeRate,
					gainRate: item.gainRate,
					weightedDaily: (item.dailyChangeRate ?? 0) * currentCents,
					dailyWeight: item.dailyChangeRate === null ? 0 : currentCents,
					costCents: item.costCents ?? 0,
					gainCents: item.gainCents ?? 0,
					hasCost: item.costCents !== null && item.gainCents !== null,
				});
			}
			buckets.set(groupKey, bucket);
		}

		const built: Array<TreemapGroupNode> = [...buckets.entries()]
			.sort(([, a], [, b]) => b.totalCents - a.totalCents)
			.map(([groupKey, bucket]) => {
				const children: Array<TreemapLeafNode> = bucket.leaves
					.sort((a, b) => b.valueCents - a.valueCents)
					.map((leaf) => {
						const primaryRate = effectiveMetric === 'daily' ? leaf.dailyChangeRate : leaf.gainRate;
						const usedFallback = effectiveMetric === 'daily' && primaryRate === null && leaf.gainRate !== null;
						if (usedFallback) {
							fallbacks++;
						}
						const colorRate = primaryRate ?? (effectiveMetric === 'daily' ? leaf.gainRate : null);
						const colorScale = usedFallback ? GAIN_SCALE_MAX : scaleMax;
						return {
							name: leaf.key,
							fullLabel: leaf.fullLabel,
							shortLabel: leaf.shortLabel,
							value: leaf.valueCents / 100,
							tileColor: divergentHeatColor(colorRate, colorScale),
							textColor: divergentHeatTextColor(colorRate, colorScale),
							changeText: formatChangeArrow(colorRate, percent),
							valueText: money(leaf.valueCents),
							weightText: percent(leaf.valueCents / totalCents, 1),
							primaryMetricText:
								leaf.dailyChangeRate === null
									? null
									: `${leaf.dailyChangeRate > 0 ? '+' : ''}${percent(leaf.dailyChangeRate, 2)}`,
							secondaryMetricText:
								leaf.gainRate === null
									? null
									: `${leaf.gainRate > 0 ? '+' : ''}${percent(leaf.gainRate, 2)}`,
						};
					});
				return {
					name: groupKey,
					headerLabel: `${bucket.label} · ${percent(bucket.totalCents / totalCents, 0)}`,
					valueText: money(bucket.totalCents),
					weightText: percent(bucket.totalCents / totalCents, 1),
					isGroup: true,
					children,
				};
			});

		return {groups: built, fallbackCount: fallbacks};
	}, [items, groupMode, effectiveMetric, scaleMax, money, percent, translate]);

	if (groups.length === 0) {
		return null;
	}

	const scaleStops = [-scaleMax, -scaleMax / 2, 0, scaleMax / 2, scaleMax];

	return (
		<Card
			size="small"
			className="h-full"
			title={translate('positions.treemap.title')}
			extra={
				<Space size="small" wrap>
					<Segmented<GroupMode>
						size="small"
						value={groupMode}
						onChange={setGroupMode}
						options={[
							{value: 'kind', label: translate('positions.treemap.byKind')},
							{value: 'account', label: translate('positions.treemap.byAccount')},
						]}
					/>
					<Segmented<ColorMetric>
						size="small"
						value={effectiveMetric}
						onChange={setColorMetric}
						options={[
							{
								value: 'daily',
								label: translate('positions.treemap.metricDaily'),
								disabled: !hasAnyDaily,
							},
							{value: 'gain', label: translate('positions.treemap.metricGain')},
						]}
					/>
				</Space>
			}
		>
			<Space orientation="vertical" size="small" className="w-full">
				<TreemapChart
					groups={groups}
					height={400}
					emptyText={translate('positions.empty')}
					tooltipLabels={{
						value: translate('positions.marketValue'),
						weight: translate('positions.treemap.weight'),
						primaryMetric: translate('positions.treemap.metricDaily'),
						secondaryMetric: translate('positions.treemap.metricGain'),
					}}
				/>
				<div className="flex flex-wrap items-center justify-between gap-2 text-xs">
					<Typography.Text type="secondary" className="text-xs">
						{effectiveMetric === 'daily'
							? fallbackCount > 0
								? translate('positions.treemap.legendDailyFallback')
								: translate('positions.treemap.legendDaily')
							: translate('positions.treemap.legendGain')}
					</Typography.Text>
					<div className="flex items-center gap-1">
						{scaleStops.map((stop) => (
							<span
								key={stop}
								className="rounded px-1.5 py-0.5 font-medium"
								style={{
									backgroundColor: divergentHeatColor(stop, scaleMax),
									color: divergentHeatTextColor(stop, scaleMax),
								}}
							>
								{stop > 0 ? `+${percent(stop, 0)}` : percent(stop, 0)}
							</span>
						))}
					</div>
				</div>
			</Space>
		</Card>
	);
};

export default PositionsTreemap;
