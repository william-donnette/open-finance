import {withAccount} from '@server/http/account-route';
import {collectionHandlers} from '@server/http/crud';
import {CRUD_RESOURCES} from '@server/http/resources';
import {NextResponse, type NextRequest} from 'next/server';

interface Context {
	params: Promise<{resource: string}>;
}

const notFound = (): NextResponse => NextResponse.json({message: 'Ressource inconnue'}, {status: 404});

/** Liste d'une ressource CRUD (format `@refinedev/simple-rest`). */
async function handleGet(request: NextRequest, {params}: Context): Promise<NextResponse> {
	const resource = CRUD_RESOURCES[(await params).resource];
	return resource ? collectionHandlers(resource).GET(request) : notFound();
}

/** Création dans une ressource CRUD. */
async function handlePost(request: NextRequest, {params}: Context): Promise<NextResponse> {
	const resource = CRUD_RESOURCES[(await params).resource];
	return resource ? collectionHandlers(resource).POST(request) : notFound();
}

export const GET = withAccount(handleGet);
export const POST = withAccount(handlePost);
