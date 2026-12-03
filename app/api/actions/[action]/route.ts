import {createBackup} from '@server/backup/backup';
import {runChecks} from '@server/checks/run-checks';
import {getDb} from '@server/db/client';
import {handle} from '@server/http/responses';
import {importFromMaybe} from '@server/importers/maybe-import';
import {generateMonthlyReport} from '@server/reports/monthly';
import {runDailySync} from '@server/scheduler/jobs';
import {NextResponse, type NextRequest} from 'next/server';
import {z} from 'zod';

const reportSchema = z.object({month: z.string().regex(/^\d{4}-\d{2}$/).optional()});

/** Actions métier déclenchées depuis les pages : `sync`, `import-maybe`, `checks`, `report`, `backup`. */
export async function POST(request: NextRequest, {params}: {params: Promise<{action: string}>}): Promise<NextResponse> {
	return handle(async () => {
		const db = getDb();
		switch ((await params).action) {
			case 'sync':
				return NextResponse.json(await runDailySync(db));
			case 'import-maybe': {
				const report = await importFromMaybe(db);
				return NextResponse.json(report ?? {status: 'non_configure', created: 0, updated: 0, skipped: 0, conflicts: [], warnings: []});
			}
			case 'checks':
				return NextResponse.json(runChecks(db));
			case 'report': {
				const body = reportSchema.parse(await request.json().catch(() => ({})));
				return NextResponse.json(await generateMonthlyReport(db, {month: body.month}));
			}
			case 'backup':
				return NextResponse.json({file: await createBackup()});
			default:
				return NextResponse.json({message: 'Action inconnue'}, {status: 404});
		}
	});
}
