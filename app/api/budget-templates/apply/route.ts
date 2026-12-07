import {withAccount} from '@server/http/account-route';
import {getDb} from '@server/db/client';
import {handle} from '@server/http/responses';
import {applyTemplateLines} from '@server/services/budget-templates';
import {NextResponse, type NextRequest} from 'next/server';
import {z} from 'zod';

/** Applique au budget type les lignes choisies par l'utilisateur (suggestion acceptée). */
async function handlePost(request: NextRequest): Promise<NextResponse> {
	return handle(async () => {
		const body = z.object({lines: z.unknown()}).parse(await request.json());
		return NextResponse.json(applyTemplateLines(getDb(), body.lines));
	});
}

export const POST = withAccount(handlePost);
