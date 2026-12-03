import {getDb} from '@server/db/client';
import {handle} from '@server/http/responses';
import {getTransactionsView, type TransactionOriginFilter} from '@server/services/transactions';
import {NextResponse, type NextRequest} from 'next/server';

export const dynamic = 'force-dynamic';

/** Liste des transactions avec indicateur de synchronisation (`synced`, `provider`), filtrable par origine et compte. */
export async function GET(request: NextRequest): Promise<NextResponse> {
	return handle(() => {
		const params = request.nextUrl.searchParams;
		const rawOrigin = params.get('origin');
		const origin: TransactionOriginFilter = rawOrigin === 'synced' || rawOrigin === 'manual' ? rawOrigin : 'all';
		const rawAccount = params.get('accountId');
		const accountId = rawAccount && /^\d+$/.test(rawAccount) ? Number(rawAccount) : undefined;
		const limit = params.get('limit') ? Number(params.get('limit')) : undefined;
		const offset = params.get('offset') ? Number(params.get('offset')) : undefined;
		return NextResponse.json(
			getTransactionsView(getDb(), {
				origin,
				accountId,
				search: params.get('search') ?? undefined,
				limit: Number.isFinite(limit) ? limit : undefined,
				offset: Number.isFinite(offset) ? offset : undefined,
			})
		);
	});
}
