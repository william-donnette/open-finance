import {withAccount} from '@server/http/account-route';
import {createBackup} from '@server/backup/backup';
import {runChecks} from '@server/checks/run-checks';
import {getDb} from '@server/db/client';
import {handle} from '@server/http/responses';
import {refreshMarket} from '@server/market/refresh';
import {generateMonthlyReport} from '@server/reports/monthly';
import {runDailySync} from '@server/scheduler/jobs';
import {linkTransactionsToAsset, recordAssetPurchase, recordAssetSale} from '@server/services/assets';
import {mergeCategory} from '@server/services/categories';
import {resetInstrumentQuote} from '@server/services/market';
import {reviewSuspiciousTransaction} from '@server/services/suspicious-transactions';
import {NextResponse, type NextRequest} from 'next/server';
import {z} from 'zod';

const reportSchema = z.object({month: z.string().regex(/^\d{4}-\d{2}$/).optional()});
const resetQuoteSchema = z.object({instrumentId: z.number().int().positive()});

/** Actions métier déclenchées depuis les pages : `sync` (contrôles + sauvegarde), `checks`, `report`, `backup`, `market` (cours et taux de change), `merge-category` (fusion de deux catégories), `asset-purchase` (achat d'un bien suivi à part). */
async function handlePost(request: NextRequest, {params}: {params: Promise<{action: string}>}): Promise<NextResponse> {
	return handle(async () => {
		const db = getDb();
		switch ((await params).action) {
			case 'sync':
				return NextResponse.json(await runDailySync(db));
			case 'checks':
				return NextResponse.json(runChecks(db));
			case 'report': {
				const body = reportSchema.parse(await request.json().catch(() => ({})));
				return NextResponse.json(await generateMonthlyReport(db, {month: body.month}));
			}
			case 'market':
				return NextResponse.json(await refreshMarket(db));
			case 'reset-quote': {
				const body = resetQuoteSchema.parse(await request.json().catch(() => ({})));
				return NextResponse.json(resetInstrumentQuote(db, body.instrumentId));
			}
			case 'asset-purchase':
				return NextResponse.json(recordAssetPurchase(db, await request.json().catch(() => ({}))));
			case 'asset-sale':
				return NextResponse.json(recordAssetSale(db, await request.json().catch(() => ({}))));
			case 'link-asset':
				return NextResponse.json(linkTransactionsToAsset(db, await request.json().catch(() => ({}))));
			case 'merge-category':
				return NextResponse.json(mergeCategory(db, await request.json().catch(() => ({}))));
			case 'suspicious-transaction':
				return NextResponse.json(reviewSuspiciousTransaction(db, await request.json().catch(() => ({}))));
			case 'backup':
				return NextResponse.json({file: await createBackup()});
			default:
				return NextResponse.json({message: 'Action inconnue'}, {status: 404});
		}
	});
}

export const POST = withAccount(handlePost);
