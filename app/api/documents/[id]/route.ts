import {withAccount} from '@server/http/account-route';
import {itemHandlers} from '@server/http/crud';
import {CRUD_RESOURCES} from '@server/http/resources';
import {NextResponse, type NextRequest} from 'next/server';

interface Context {
	params: Promise<{id: string}>;
}

const dispatch = (method: 'GET' | 'PATCH' | 'DELETE', request: NextRequest, context: Context): Promise<NextResponse> => {
	const resource = CRUD_RESOURCES.documents;
	return resource ? itemHandlers(resource)[method](request, context) : Promise.resolve(NextResponse.json({message: 'Ressource inconnue'}, {status: 404}));
};

/** Un document : lecture, reclassement, suppression (avec les données qu'il a apportées). */
async function handleGet(request: NextRequest, context: Context): Promise<NextResponse> {
	return dispatch('GET', request, context);
}

async function handlePatch(request: NextRequest, context: Context): Promise<NextResponse> {
	return dispatch('PATCH', request, context);
}

async function handleDelete(request: NextRequest, context: Context): Promise<NextResponse> {
	return dispatch('DELETE', request, context);
}

export const GET = withAccount(handleGet);
export const PATCH = withAccount(handlePatch);
export const DELETE = withAccount(handleDelete);
