import {withAccount} from '@server/http/account-route';
import {enqueueRead} from '@server/documents/queue';
import {storeDocument} from '@server/documents/store';
import {getDb} from '@server/db/client';
import {collectionHandlers} from '@server/http/crud';
import {CRUD_RESOURCES} from '@server/http/resources';
import {BadRequestError, handle} from '@server/http/responses';
import {DOCUMENT_TYPES} from '@core/interfaces/finance';
import {NextResponse, type NextRequest} from 'next/server';
import {z} from 'zod';

export const dynamic = 'force-dynamic';

const MAX_FILES = 50;
const typeSchema = z.enum(DOCUMENT_TYPES).optional();

/** Liste des documents (format `@refinedev/simple-rest`). */
async function handleGet(request: NextRequest): Promise<NextResponse> {
	const resource = CRUD_RESOURCES.documents;
	return resource ? collectionHandlers(resource).GET(request) : NextResponse.json({message: 'Ressource inconnue'}, {status: 404});
}

/**
 * Dépôt de documents (multipart, champ `files`, type facultatif `type`) : chaque fichier est contrôlé, dédoublonné
 * par empreinte, rangé dans « Mes documents » puis lu en arrière-plan. Réponse : documents créés ou déjà présents.
 */
async function handlePost(request: NextRequest): Promise<NextResponse> {
	return handle(async () => {
		const form = await request.formData();
		const files = form.getAll('files').filter((entry): entry is File => entry instanceof File);
		if (files.length === 0 || files.length > MAX_FILES) {
			throw new BadRequestError(`Entre 1 et ${MAX_FILES} fichiers attendus`);
		}
		const type = typeSchema.parse(form.get('type') ?? undefined);
		const db = getDb();
		const results = [];
		for (const file of files) {
			const stored = storeDocument(db, {fileName: file.name, declaredMime: file.type, bytes: Buffer.from(await file.arrayBuffer()), type});
			results.push({id: stored.document.id, fileName: stored.document.fileName, type: stored.document.type, duplicate: stored.duplicate});
		}
		// Lecture en arrière-plan : la page suit l'avancement par le statut de chaque document
		enqueueRead(results.filter((result) => !result.duplicate).map((result) => result.id));
		return NextResponse.json({documents: results}, {status: 201});
	});
}

export const GET = withAccount(handleGet);
export const POST = withAccount(handlePost);
