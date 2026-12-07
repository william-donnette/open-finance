import {withAccount} from '@server/http/account-route';
import {importAllFromCsv} from '@server/backup/csv-export';
import {getDb} from '@server/db/client';
import {BadRequestError, handle} from '@server/http/responses';
import {NextResponse, type NextRequest} from 'next/server';

const MAX_SIZE = 50 * 1024 * 1024;

/** Réimporte un fichier CSV complet Open Finance (`dryRun=true` pour aperçu, `replace=true` pour remplacement complet). */
async function handlePost(request: NextRequest): Promise<NextResponse> {
	return handle(async () => {
		const form = await request.formData();
		const file = form.get('file');
		if (!(file instanceof File) || !file.name.toLowerCase().endsWith('.csv')) {
			throw new BadRequestError('Fichier .csv attendu');
		}
		if (file.size > MAX_SIZE) {
			throw new BadRequestError('Fichier trop volumineux (50 Mo maximum)');
		}
		const dryRun = form.get('dryRun') === 'true';
		const replace = form.get('replace') === 'true';
		const content = await file.text();
		return NextResponse.json(importAllFromCsv(getDb(), content, {dryRun, replace}));
	});
}

export const POST = withAccount(handlePost);
