import {NextResponse} from 'next/server';

export const dynamic = 'force-dynamic';

/** Disponibilité du serveur (contrôle de santé Docker, lanceurs) : ne lit aucune donnée, accessible sans connexion. */
export function GET(): NextResponse {
	return NextResponse.json({status: 'ok'});
}
