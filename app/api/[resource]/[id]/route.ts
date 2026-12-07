import {withAccount} from '@server/http/account-route';
import {itemHandlers} from '@server/http/crud';
import {CRUD_RESOURCES} from '@server/http/resources';
import {NextResponse, type NextRequest} from 'next/server';

interface Context {
	params: Promise<{resource: string; id: string}>;
}

const notFound = (): NextResponse => NextResponse.json({message: 'Ressource inconnue'}, {status: 404});

const dispatch = async (method: 'GET' | 'PATCH' | 'DELETE', request: NextRequest, {params}: Context): Promise<NextResponse> => {
	const {resource: name, id} = await params;
	const resource = CRUD_RESOURCES[name];
	return resource ? itemHandlers(resource)[method](request, {params: Promise.resolve({id})}) : notFound();
};

/** Élément d'une ressource CRUD. */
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
