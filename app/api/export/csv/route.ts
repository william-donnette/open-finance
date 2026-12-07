import {withAccount} from '@server/http/account-route';
import {exportAllToCsv} from '@server/backup/csv-export';
import {getDb} from '@server/db/client';
import {handle} from '@server/http/responses';
import {DateTime} from 'luxon';
import {NextResponse} from 'next/server';

export const dynamic = 'force-dynamic';

/** Télécharge l'export complet de la base au format CSV (UTF-8 BOM, séparateur ';', réimportable). */
async function handleGet(): Promise<NextResponse> {
	return handle(() => {
		const {csv} = exportAllToCsv(getDb());
		const filename = `open-finance-${DateTime.now().toISODate()}.csv`;
		return new NextResponse(csv, {
			status: 200,
			headers: {
				'Content-Type': 'text/csv; charset=utf-8',
				'Content-Disposition': `attachment; filename="${filename}"`,
				'Cache-Control': 'no-store',
			},
		});
	});
}

export const GET = withAccount(handleGet);
