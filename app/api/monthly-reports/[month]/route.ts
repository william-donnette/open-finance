import {getDb} from '@server/db/client';
import {withAccount} from '@server/http/account-route';
import {handle} from '@server/http/responses';
import {getMonthlyReport} from '@server/reports/monthly';
import {NextResponse} from 'next/server';

export const dynamic = 'force-dynamic';

/** Rapport d'un mois : partie calculée à la lecture et conseils de l'assistant enregistrés. */
async function handleGet(_request: Request, {params}: {params: Promise<{month: string}>}): Promise<NextResponse> {
	return handle(async () => NextResponse.json(getMonthlyReport(getDb(), (await params).month)));
}

export const GET = withAccount(handleGet);
