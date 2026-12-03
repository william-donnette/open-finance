import {getDb} from '@server/db/client';
import {handle} from '@server/http/responses';
import {getBudgetTemplateView} from '@server/services/budget-templates';
import {NextResponse} from 'next/server';

export const dynamic = 'force-dynamic';

/** Liste des catégories avec leur montant prévu par défaut (budget type appliqué aux mois futurs). */
export async function GET(): Promise<NextResponse> {
	return handle(() => NextResponse.json(getBudgetTemplateView(getDb())));
}
