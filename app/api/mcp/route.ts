import {accountExists} from '@server/auth/users';
import {getDb} from '@server/db/client';
import {accountIdOfKey, bearerTokenOf, verifyApiKey} from '@server/mcp/keys';
import {accountContextFor, authEnabled, isValidAccountId, localAccount, runAsAccount, type AccountContext} from '@server/tenancy/account-context';
import {handleMcpMessage, type JsonRpcRequest} from '@server/mcp/server';
import {NextResponse, type NextRequest} from 'next/server';

export const dynamic = 'force-dynamic';

/** Origines acceptées : appels locaux sans en-tête Origin (clients MCP) ou depuis la machine elle-même (anti-rebinding DNS). */
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

const unauthorized = (): NextResponse =>
	NextResponse.json({jsonrpc: '2.0', id: null, error: {code: -32001, message: 'Clé d’API absente, invalide ou révoquée'}}, {status: 401, headers: {'WWW-Authenticate': 'Bearer'}});

/**
 * Compte visé par la clé : le compte local sans authentification ; sinon l'identifiant inscrit dans la clé, à condition
 * que l'utilisateur existe et ait activé sa double authentification. La clé est ensuite vérifiée dans la base de ce compte.
 */
const accountOfRequest = async (authorization: string | null): Promise<AccountContext | null> => {
	if (!authEnabled()) {
		return localAccount();
	}
	const token = bearerTokenOf(authorization);
	const accountId = token ? accountIdOfKey(token) : null;
	if (!accountId || !isValidAccountId(accountId) || !(await accountExists(accountId))) {
		return null;
	}
	return accountContextFor(accountId);
};

/**
 * Point d'entrée MCP (`POST /api/mcp`, JSON-RPC 2.0, en-tête `Authorization: Bearer of_…`).
 * Sans état : pas de flux SSE ni de session ; un message ou un lot de messages par requête.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
	const account = await accountOfRequest(request.headers.get('authorization'));
	if (!account) {
		return unauthorized();
	}
	return runAsAccount(account, () => handleMcpRequest(request));
}

const handleMcpRequest = async (request: NextRequest): Promise<NextResponse> => {
	const origin = request.headers.get('origin');
	if (origin && !LOCAL_ORIGIN.test(origin)) {
		return NextResponse.json({message: 'Origine refusée'}, {status: 403});
	}
	const db = getDb();
	const key = verifyApiKey(db, request.headers.get('authorization'));
	if (!key) {
		return unauthorized();
	}
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return NextResponse.json({jsonrpc: '2.0', id: null, error: {code: -32700, message: 'JSON invalide'}}, {status: 400});
	}
	const messages = (Array.isArray(body) ? body : [body]) as Array<JsonRpcRequest>;
	const responses = [];
	for (const message of messages) {
		const response = await handleMcpMessage(db, key, message);
		if (response) {
			responses.push(response);
		}
	}
	if (responses.length === 0) {
		return new NextResponse(null, {status: 202});
	}
	return NextResponse.json(Array.isArray(body) ? responses : responses[0]);
};

/** Pas de flux serveur → client : ce serveur ne pousse aucune notification. */
export async function GET(): Promise<NextResponse> {
	return NextResponse.json({message: 'Flux SSE non pris en charge'}, {status: 405, headers: {Allow: 'POST'}});
}
