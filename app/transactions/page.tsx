import TransactionsPage from '@features/transactions/pages/transactions-page';

interface TransactionsRouteProps {
	readonly searchParams: Promise<{goalId?: string}>;
}

export default async function TransactionsRoute({searchParams}: TransactionsRouteProps) {
	const rawGoal = (await searchParams).goalId;
	const initialGoalId = rawGoal && /^\d+$/.test(rawGoal) ? Number(rawGoal) : undefined;
	return <TransactionsPage initialGoalId={initialGoalId} />;
}
