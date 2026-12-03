import {getDb} from '@server/db/client';
import {handle} from '@server/http/responses';
import {saveValuation} from '@server/services/valuations';
import {NextResponse, type NextRequest} from 'next/server';

/** Saisie rapide d'une valorisation manuelle (confirmation demandée au-delà de 20 % d'écart). */
export async function POST(request: NextRequest): Promise<NextResponse> {
	return handle(async () => NextResponse.json(saveValuation(getDb(), await request.json())));
}
