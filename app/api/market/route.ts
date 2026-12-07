import {withAccount} from '@server/http/account-route';
import {getDb} from '@server/db/client';
import {handle} from '@server/http/responses';
import {getMarketSettings, marketSettingsSchema, saveMarketSettings} from '@server/services/market';
import {NextResponse, type NextRequest} from 'next/server';

export const dynamic = 'force-dynamic';

/** Devise d'affichage et suivi des cours en ligne (désactivé par défaut). */
async function handleGet(): Promise<NextResponse> {
	return handle(() => NextResponse.json(getMarketSettings(getDb())));
}

async function handlePut(request: NextRequest): Promise<NextResponse> {
	return handle(async () =>
		NextResponse.json(saveMarketSettings(getDb(), marketSettingsSchema.parse(await request.json())))
	);
}

export const GET = withAccount(handleGet);
export const PUT = withAccount(handlePut);
