import {useCurrency} from '@core/hooks/useCurrency';
import type {BudgetSuggestionLineDto} from '@core/interfaces/api';
import {useTranslate} from '@refinedev/core';
import {Typography} from 'antd';
import type {FunctionComponent} from 'react';

interface BudgetSuggestedCellProps {
	readonly item: BudgetSuggestionLineDto | undefined;
}

/** Affiche le montant mensuel suggéré d'une catégorie (part récurrente + total conseillé), ou « — ». */
const BudgetSuggestedCell: FunctionComponent<BudgetSuggestedCellProps> = ({item}) => {
	const translate = useTranslate();
	const {money} = useCurrency();

	if (!item) {
		return <>—</>;
	}
	return (
		<div className="flex flex-col items-end leading-tight">
			{item.recurringCents > 0 && (
				<Typography.Text type="secondary" className="text-xs">
					{translate('budget.suggestion.recurring', {amount: money(item.recurringCents)})}
				</Typography.Text>
			)}
			<span>{translate('budget.suggestion.total', {amount: money(item.suggestedCents)})}</span>
		</div>
	);
};

export default BudgetSuggestedCell;
