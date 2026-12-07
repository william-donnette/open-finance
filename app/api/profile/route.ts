import {withAccount} from '@server/http/account-route';
import {getDb} from '@server/db/client';
import {handle} from '@server/http/responses';
import {loadFinanceData} from '@server/services/finance-data';
import {saveProfile} from '@server/services/goals-write';
import {NextResponse, type NextRequest} from 'next/server';

export const dynamic = 'force-dynamic';

async function handleGet(): Promise<NextResponse> {
	return handle(() => NextResponse.json(loadFinanceData(getDb()).profile));
}

async function handlePut(request: NextRequest): Promise<NextResponse> {
	return handle(async () => NextResponse.json(saveProfile(getDb(), await request.json())));
}

export const GET = withAccount(handleGet);
export const PUT = withAccount(handlePut);
