import {withAccount} from '@server/http/account-route';
import {getDb} from '@server/db/client';
import {handle} from '@server/http/responses';
import {pendingProposals} from '@server/services/proposals';
import {NextResponse} from 'next/server';

export const dynamic = 'force-dynamic';

/** Propositions en attente de décision (assistants et clients MCP). */
async function handleGet(): Promise<NextResponse> {
	return handle(() => NextResponse.json(pendingProposals(getDb())));
}

export const GET = withAccount(handleGet);
