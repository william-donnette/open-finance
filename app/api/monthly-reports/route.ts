import {getDb} from '@server/db/client';
import {withAccount} from '@server/http/account-route';
import {handle} from '@server/http/responses';
import {listMonthlyReports} from '@server/reports/monthly';
import {NextResponse} from 'next/server';

export const dynamic = 'force-dynamic';

/** Tous les mois disponibles en rapport (partie calculée toujours prête), avec l'état des conseils de l'assistant. */
async function handleGet(): Promise<NextResponse> {
	return handle(() => NextResponse.json(listMonthlyReports(getDb())));
}

export const GET = withAccount(handleGet);
