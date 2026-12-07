import {withAccount} from '@server/http/account-route';
import {ASSET_CLASS_CODES, ENVELOPES} from '@core/interfaces/finance';
import {getDb} from '@server/db/client';
import {integrateDocument} from '@server/documents/integrate';
import {handle} from '@server/http/responses';
import {recategorizeTransactions} from '@server/services/categorization';
import {NextResponse, type NextRequest} from 'next/server';
import {z} from 'zod';

const choicesSchema = z.object({
	accountId: z.number().int().positive().nullable().optional(),
	newAccount: z.object({name: z.string().trim().min(1).max(120), assetClass: z.enum(ASSET_CLASS_CODES), envelope: z.enum(ENVELOPES)}).nullable().optional(),
	excludedLines: z.array(z.number().int().positive()).max(5000).optional(),
	categoryByLine: z.record(z.string().regex(/^\d+$/), z.number().int().positive().nullable()).optional(),
	learn: z.boolean().optional(),
});

/**
 * Intègre un document lu. Sans corps : « Continuer » (compte reconnu ou créé, catégorisation automatique).
 * Puis recatégorise les opérations révisables et apparie les virements entre comptes du titulaire.
 * Avec les choix de l'aperçu : « Vérifier » (compte, lignes écartées, catégories, mémorisation des corrections).
 */
async function handlePost(request: NextRequest, {params}: {params: Promise<{id: string}>}): Promise<NextResponse> {
	return handle(async () => {
		const id = z.coerce.number().int().positive().parse((await params).id);
		const body = choicesSchema.parse(await request.json().catch(() => ({})));
		const categoryByLine = body.categoryByLine ? Object.fromEntries(Object.entries(body.categoryByLine).map(([line, category]) => [Number(line), category])) : undefined;
		const db = getDb();
		const report = integrateDocument(db, id, {...body, categoryByLine});
		// Les virements entre comptes ne s'apparient qu'une fois les deux relevés intégrés
		return NextResponse.json({...report, transfers: recategorizeTransactions(db).paired});
	});
}

export const POST = withAccount(handlePost);
