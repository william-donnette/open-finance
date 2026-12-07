import {withAccount} from '@server/http/account-route';
import {currentMonth} from '@core/metrics/months';
import {getDb} from '@server/db/client';
import {handle} from '@server/http/responses';
import {getInterestMonth, saveInterestMonth} from '@server/services/interests';
import {NextResponse, type NextRequest} from 'next/server';

export const dynamic = 'force-dynamic';

/** Intérêts d'un mois par compte : `GET /api/interests?month=AAAA-MM`. */
async function handleGet(request: NextRequest): Promise<NextResponse> {
	return handle(() => NextResponse.json(getInterestMonth(getDb(), request.nextUrl.searchParams.get('month') ?? currentMonth())));
}

/** Saisie des intérêts d'un mois : `{month, entries: [{accountId, gain}]}` (en euros, `null` efface). */
async function handlePost(request: NextRequest): Promise<NextResponse> {
	return handle(async () => NextResponse.json(saveInterestMonth(getDb(), await request.json())));
}

export const GET = withAccount(handleGet);
export const POST = withAccount(handlePost);
