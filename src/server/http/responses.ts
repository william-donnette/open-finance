import 'server-only';
import {NotFoundError} from '@server/services/goals-write';
import {NoAccountError} from '@server/tenancy/account-context';
import {NextResponse} from 'next/server';
import {ZodError, z} from 'zod';

/**
 * Réponses d'erreur des routes : `{message}` lisible (affiché en notification par Refine),
 * 400 pour une entrée invalide, 404 pour une ressource absente, 500 sans trace pour le reste.
 */
export const errorResponse = (error: unknown): NextResponse => {
	if (error instanceof ZodError) {
		return NextResponse.json({message: z.prettifyError(error), errors: error.issues}, {status: 400});
	}
	if (error instanceof NotFoundError) {
		return NextResponse.json({message: error.message}, {status: 404});
	}
	if (error instanceof NoAccountError) {
		return NextResponse.json({message: error.message, code: 'AUTH_REQUIRED'}, {status: 401});
	}
	if (error instanceof BadRequestError) {
		return NextResponse.json({message: error.message}, {status: 400});
	}
	const sqliteCode = typeof error === 'object' && error !== null && 'code' in error ? String((error as {code?: unknown}).code) : '';
	if (sqliteCode === 'SQLITE_CONSTRAINT_UNIQUE') {
		return NextResponse.json({message: 'Cet élément existe déjà'}, {status: 400});
	}
	if (sqliteCode === 'SQLITE_CONSTRAINT_FOREIGNKEY') {
		return NextResponse.json({message: 'Suppression impossible : cet élément est encore utilisé'}, {status: 400});
	}
	console.error(error);
	return NextResponse.json({message: 'Erreur interne'}, {status: 500});
};

export class BadRequestError extends Error {}

/** Exécute un handler et convertit ses erreurs en réponse HTTP. */
export const handle = async (run: () => Promise<NextResponse> | NextResponse): Promise<NextResponse> => {
	try {
		return await run();
	} catch (error) {
		return errorResponse(error);
	}
};
