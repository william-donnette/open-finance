import {getDb} from '@server/db/client';
import {withAccount} from '@server/http/account-route';
import {handle} from '@server/http/responses';
import {
	getTransactionsView,
	parseBudgetRoles,
	parseTransactionTypes,
	type SortOrder,
	type TransactionOriginFilter,
	type TransactionSortField,
} from '@server/services/transactions';
import {NextResponse, type NextRequest} from 'next/server';

export const dynamic = 'force-dynamic';

const SORT_FIELDS = new Set<string>(['date', 'account', 'label', 'category', 'type', 'amount']);

/** Liste paginée, filtrable et triable des transactions enrichies de leur provenance documentaire. */
async function handleGet(request: NextRequest): Promise<NextResponse> {
	return handle(() => {
		const params = request.nextUrl.searchParams;
		const rawOrigin = params.get('origin');
		const origin: TransactionOriginFilter =
			rawOrigin === 'document' || rawOrigin === 'manual' ? rawOrigin : 'all';
		const rawAccount = params.get('accountId');
		const accountId = rawAccount && /^\d+$/.test(rawAccount) ? Number(rawAccount) : undefined;
		const rawGoal = params.get('goalId');
		const goalId = rawGoal && /^\d+$/.test(rawGoal) ? Number(rawGoal) : undefined;
		const rawSortField = params.get('sortField');
		const sortField: TransactionSortField | undefined =
			rawSortField && SORT_FIELDS.has(rawSortField)
				? (rawSortField as TransactionSortField)
				: undefined;
		const rawSortOrder = params.get('sortOrder');
		const sortOrder: SortOrder | undefined =
			rawSortOrder === 'asc' || rawSortOrder === 'desc' ? rawSortOrder : undefined;
		const limit = params.get('limit') ? Number(params.get('limit')) : undefined;
		const offset = params.get('offset') ? Number(params.get('offset')) : undefined;
		return NextResponse.json(
			getTransactionsView(getDb(), {
				origin,
				accountId,
				goalId,
				search: params.get('search') ?? undefined,
				types: parseTransactionTypes(params.get('types')),
				budgetRoles: parseBudgetRoles(params.get('budgetRoles')),
				sortField,
				sortOrder,
				limit: Number.isFinite(limit) ? limit : undefined,
				offset: Number.isFinite(offset) ? offset : undefined,
			})
		);
	});
}

export const GET = withAccount(handleGet);
