import {withAccount} from '@server/http/account-route';
import {getDb} from '@server/db/client';
import {documents} from '@server/db/schema';
import {readDocumentFile} from '@server/documents/store';
import {handle} from '@server/http/responses';
import {NotFoundError} from '@server/services/goals-write';
import {eq} from 'drizzle-orm';
import {NextResponse, type NextRequest} from 'next/server';
import {z} from 'zod';

export const dynamic = 'force-dynamic';

/**
 * Fichier d'origine d'un document, affiché dans l'aperçu (`?download=1` pour le télécharger). Servi en bac à sable :
 * aucun script ni contenu actif d'un document ne s'exécute dans l'application.
 */
async function handleGet(request: NextRequest, {params}: {params: Promise<{id: string}>}): Promise<NextResponse> {
	return handle(async () => {
		const id = z.coerce.number().int().positive().parse((await params).id);
		const document = getDb().select().from(documents).where(eq(documents.id, id)).get();
		if (!document) {
			throw new NotFoundError(`Document ${id} introuvable`);
		}
		const download = request.nextUrl.searchParams.get('download') === '1';
		return new NextResponse(new Uint8Array(readDocumentFile(document)), {
			headers: {
				'Content-Type': document.mimeType,
				'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(document.fileName)}`,
				// Le lecteur PDF du navigateur refuse un document en bac à sable : les PDF gardent seulement l'interdiction de tout chargement externe
				'Content-Security-Policy': document.mimeType === 'application/pdf' ? "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'" : "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'",
				'X-Content-Type-Options': 'nosniff',
				'Cache-Control': 'private, max-age=3600',
			},
		});
	});
}

export const GET = withAccount(handleGet);
