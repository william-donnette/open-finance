import {getLlmProvider} from '@server/advisor/chat';
import {NextResponse} from 'next/server';

export const dynamic = 'force-dynamic';

/** Disponibilité de l'assistant (serveur Ollama joignable et modèle installé). */
export async function GET(): Promise<NextResponse> {
	const provider = getLlmProvider();
	return NextResponse.json({provider: provider.name, model: provider.model, available: await provider.isAvailable()});
}
