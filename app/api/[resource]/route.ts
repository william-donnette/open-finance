import {collectionHandlers} from '@server/http/crud';
import {CRUD_RESOURCES} from '@server/http/resources';
import {NextResponse, type NextRequest} from 'next/server';

interface Context {
	params: Promise<{resource: string}>;
}

const notFound = (): NextResponse => NextResponse.json({message: 'Ressource inconnue'}, {status: 404});

/** Liste d'une ressource CRUD (format `@refinedev/simple-rest`). */
export async function GET(request: NextRequest, {params}: Context): Promise<NextResponse> {
	const resource = CRUD_RESOURCES[(await params).resource];
	return resource ? collectionHandlers(resource).GET(request) : notFound();
}

/** Création dans une ressource CRUD. */
export async function POST(request: NextRequest, {params}: Context): Promise<NextResponse> {
	const resource = CRUD_RESOURCES[(await params).resource];
	return resource ? collectionHandlers(resource).POST(request) : notFound();
}
