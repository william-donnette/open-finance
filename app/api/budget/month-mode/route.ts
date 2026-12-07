import {withAccount} from '@server/http/account-route';
import {getDb} from '@server/db/client';
import {handle} from '@server/http/responses';
import {resetMonthBudgetToDefault, saveMonthAsDefaultBudget} from '@server/services/budget-templates';
import {NextResponse, type NextRequest} from 'next/server';
import {z} from 'zod';

const bodySchema = z.object({
	action: z.enum(['reset', 'save-as-default']),
	month: z.string(),
});

/** Bascule un mois vers le budget par défaut (`reset`) ou promeut ce mois comme budget type (`save-as-default`). */
async function handlePost(request: NextRequest): Promise<NextResponse> {
	return handle(async () => {
		const input = bodySchema.parse(await request.json());
		const db = getDb();
		return NextResponse.json(
			input.action === 'reset' ? resetMonthBudgetToDefault(db, input.month) : saveMonthAsDefaultBudget(db, input.month)
		);
	});
}

export const POST = withAccount(handlePost);
