import {withAccount} from '@server/http/account-route';
import {getDb} from '@server/db/client';
import {handle} from '@server/http/responses';
import {categorizeGroups, recategorizeTransactions, uncategorizedGroups} from '@server/services/categorization';
import {NextResponse, type NextRequest} from 'next/server';
import {z} from 'zod';

export const dynamic = 'force-dynamic';

/** Dépenses sans catégorie regroupées par marchand. */
async function handleGet(): Promise<NextResponse> {
	return handle(() => NextResponse.json(uncategorizedGroups(getDb())));
}

const bodySchema = z.union([z.object({action: z.literal('recategorize')}), z.object({action: z.literal('apply'), items: z.array(z.unknown())})]);

/**
 * `apply` : catégorise des marchands (une règle par motif, appliquée aux opérations existantes et futures) ;
 * `recategorize` : relance les règles et l'appariement des virements internes sur les opérations révisables.
 */
async function handlePost(request: NextRequest): Promise<NextResponse> {
	return handle(async () => {
		const body = bodySchema.parse(await request.json());
		const db = getDb();
		return NextResponse.json(body.action === 'apply' ? categorizeGroups(db, body.items) : recategorizeTransactions(db));
	});
}

export const GET = withAccount(handleGet);
export const POST = withAccount(handlePost);
