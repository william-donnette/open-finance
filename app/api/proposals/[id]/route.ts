import {withAccount} from '@server/http/account-route';
import {getDb} from '@server/db/client';
import {handle} from '@server/http/responses';
import {audit} from '@server/mcp/keys';
import {decideProposal} from '@server/services/proposals';
import {NextResponse, type NextRequest} from 'next/server';
import {z} from 'zod';

/** Décision de l'utilisateur sur une proposition : acceptée (appliquée) ou refusée. */
async function handlePost(request: NextRequest, {params}: {params: Promise<{id: string}>}): Promise<NextResponse> {
	return handle(async () => {
		const id = z.coerce.number().int().positive().parse((await params).id);
		const {accept} = z.object({accept: z.boolean()}).parse(await request.json());
		const db = getDb();
		const proposal = decideProposal(db, id, accept);
		audit(db, {actor: 'utilisateur', action: accept ? 'accepter_proposition' : 'refuser_proposition', detail: {id, kind: proposal.kind, goalId: proposal.goalId}});
		return NextResponse.json(proposal);
	});
}

export const POST = withAccount(handlePost);
