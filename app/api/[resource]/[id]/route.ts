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
export async function GET(request: NextRequest, context: Context): Promise<NextResponse> {
	return dispatch('GET', request, context);
}

export async function PATCH(request: NextRequest, context: Context): Promise<NextResponse> {
	return dispatch('PATCH', request, context);
}

export async function DELETE(request: NextRequest, context: Context): Promise<NextResponse> {
	return dispatch('DELETE', request, context);
}
