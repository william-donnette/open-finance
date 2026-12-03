import {recordConflicts, runChecks} from '@server/checks/run-checks';
import {getDb} from '@server/db/client';
import {BadRequestError, handle} from '@server/http/responses';
import {importBanque} from '@server/importers/excel-banque';
import {importBudgetAnnuel} from '@server/importers/excel-budget-annuel';
import {NextResponse, type NextRequest} from 'next/server';

const MAX_SIZE = 20 * 1024 * 1024;

/**
 * Import d'un fichier Excel déposé sur la page Import. `dryRun=true` renvoie le bilan sans rien écrire (aperçu) ;
 * le type (Banque ou Budget annuel) est déduit du nom du fichier, ou forcé par `kind`.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
	return handle(async () => {
		const form = await request.formData();
		const file = form.get('file');
		if (!(file instanceof File) || !file.name.endsWith('.xlsx')) {
			throw new BadRequestError('Fichier .xlsx attendu');
		}
		if (file.size > MAX_SIZE) {
			throw new BadRequestError('Fichier trop volumineux (20 Mo maximum)');
		}
		const dryRun = form.get('dryRun') === 'true';
		const kind = String(form.get('kind') ?? (/budget/i.test(file.name) ? 'budget' : 'banque'));
		const input = Buffer.from(await file.arrayBuffer());
		const db = getDb();
		const report =
			kind === 'budget'
				? await importBudgetAnnuel({db, input, fileName: file.name, dryRun})
				: await importBanque({db, input, fileName: file.name, dryRun});
		if (!dryRun) {
			recordConflicts(db, report.conflicts);
			runChecks(db);
		}
		return NextResponse.json({kind, dryRun, ...report});
	});
}
