import {useAction} from '@core/hooks/useAction';
import {useMetric, type MetricState} from '@core/hooks/useMetric';
import type {UncategorizedGroupDto} from '@core/interfaces/api';

export interface CategorizationState {
	readonly groups: MetricState<Array<UncategorizedGroupDto>>;
	/** Catégorise des marchands : une règle par motif, appliquée aux opérations existantes et futures */
	readonly apply: (items: ReadonlyArray<{pattern: string; categoryId: number}>) => Promise<void>;
	readonly applying: boolean;
	/** Relance les règles et l'appariement des virements internes */
	readonly recategorize: () => Promise<void>;
	readonly recategorizing: boolean;
}

/** Dépenses à catégoriser regroupées par marchand et application des règles automatiques. */
export const useCategorization = (): CategorizationState => {
	const groups = useMetric<Array<UncategorizedGroupDto>>('categorization');
	const applyAction = useAction('categorization', 'categorization.applied');
	const recategorizeAction = useAction('categorization', 'categorization.recategorized');

	return {
		groups,
		apply: async (items) => {
			await applyAction.run({action: 'apply', items});
			groups.refetch();
		},
		applying: applyAction.isRunning,
		recategorize: async () => {
			await recategorizeAction.run({action: 'recategorize'});
			groups.refetch();
		},
		recategorizing: recategorizeAction.isRunning,
	};
};
