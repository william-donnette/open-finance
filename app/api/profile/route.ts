import {withAccount} from '@server/http/account-route';
import {getDb} from '@server/db/client';
import {handle} from '@server/http/responses';
import {recategorizeTransactions} from '@server/services/categorization';
import {loadFinanceData} from '@server/services/finance-data';
import {saveProfile} from '@server/services/goals-write';
import {NextResponse, type NextRequest} from 'next/server';

export const dynamic = 'force-dynamic';

async function handleGet(): Promise<NextResponse> {
	return handle(() => NextResponse.json(loadFinanceData(getDb()).profile));
}

async function handlePut(request: NextRequest): Promise<NextResponse> {
	return handle(async () => {
		const db = getDb();
		const previousHolder = loadFinanceData(db).profile.holderName;
		const saved = saveProfile(db, await request.json());
		if (saved.holderName !== previousHolder) {
			recategorizeTransactions(db);
		}
		return NextResponse.json(saved);
	});
}

export const GET = withAccount(handleGet);
export const PUT = withAccount(handlePut);
