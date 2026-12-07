import 'server-only';
import {getDb, type Db} from '@server/db/client';
import {NotFoundError} from '@server/services/goals-write';
import {and, asc, count, desc, eq, getTableColumns, gte, like, lte, ne, type SQL} from 'drizzle-orm';
import type {SQLiteColumn, SQLiteTable} from 'drizzle-orm/sqlite-core';
import {NextResponse, type NextRequest} from 'next/server';
import {z} from 'zod';
import {handle} from './responses';

/**
 * Fabrique de routes CRUD au format attendu par `@refinedev/simple-rest` :
 * liste `GET ?_start&_end&_sort&_order&champ=valeur` (+ `_ne`, `_gte`, `_lte`, `_like`) avec l'en-tête `x-total-count`,
 * `GET /:id`, `POST`, `PATCH /:id`, `DELETE /:id`. Une ressource déclare ses opérations autorisées.
 */
export interface CrudResource {
	readonly table: SQLiteTable & {id: SQLiteColumn};
	readonly create?: (db: Db, body: unknown) => unknown;
	readonly update?: (db: Db, id: number, body: unknown) => unknown;
	/** `true` : suppression de la ligne ; une fonction remplace la suppression par défaut (fichiers associés…) */
	readonly remove?: boolean | ((db: Db, id: number) => void);
}

const RESERVED = ['_start', '_end', '_sort', '_order'];

const columnsOf = (table: SQLiteTable): Record<string, SQLiteColumn> => getTableColumns(table);

const whereOf = (table: SQLiteTable, params: URLSearchParams): SQL | undefined => {
	const columns = columnsOf(table);
	const conditions: Array<SQL> = [];
	for (const [key, value] of params) {
		if (RESERVED.includes(key)) {
			continue;
		}
		const [, field, operator] = /^(.+?)(?:_(ne|gte|lte|like))?$/.exec(key) ?? [];
		const column = field ? columns[field] : undefined;
		if (!column) {
			continue;
		}
		const typed: string | number | boolean = value === 'true' ? true : value === 'false' ? false : /^-?\d+$/.test(value) && column.dataType !== 'string' ? Number(value) : value;
		switch (operator) {
			case 'ne':
				conditions.push(ne(column, typed));
				break;
			case 'gte':
				conditions.push(gte(column, typed));
				break;
			case 'lte':
				conditions.push(lte(column, typed));
				break;
			case 'like':
				conditions.push(like(column, `%${value}%`));
				break;
			default:
				conditions.push(eq(column, typed));
		}
	}
	return conditions.length ? and(...conditions) : undefined;
};

/** Handlers de collection : `GET` (liste) et `POST` (création). */
export const collectionHandlers = (resource: CrudResource) => ({
	GET: (request: NextRequest) =>
		handle(() => {
			const db = getDb();
			const params = request.nextUrl.searchParams;
			const where = whereOf(resource.table, params);
			const columns = columnsOf(resource.table);
			const sortFields = (params.get('_sort') ?? 'id').split(',');
			const orders = (params.get('_order') ?? 'asc').split(',');
			const orderBy = sortFields
				.map((field, index) => {
					const column = columns[field];
					return column ? (orders[index] === 'desc' ? desc(column) : asc(column)) : undefined;
				})
				.filter((order): order is SQL => order !== undefined);
			const start = Number(params.get('_start') ?? 0);
			const end = params.get('_end');
			const total = db.select({value: count()}).from(resource.table).where(where).get()?.value ?? 0;
			const query = db.select().from(resource.table).where(where).orderBy(...orderBy);
			const rows = end === null ? query.all() : query.limit(Math.max(0, Number(end) - start)).offset(start).all();
			return NextResponse.json(rows, {headers: {'x-total-count': String(total), 'Access-Control-Expose-Headers': 'x-total-count'}});
		}),
	POST: (request: NextRequest) =>
		handle(async () => {
			if (!resource.create) {
				return NextResponse.json({message: 'Création non autorisée'}, {status: 405});
			}
			return NextResponse.json(resource.create(getDb(), await request.json()), {status: 201});
		}),
});

const idSchema = z.coerce.number().int().positive();

/** Handlers d'élément : `GET`, `PATCH`, `DELETE` sur `/:id`. */
export const itemHandlers = (resource: CrudResource) => {
	const find = (db: Db, id: number) => {
		const row = db.select().from(resource.table).where(eq(resource.table.id, id)).get();
		if (!row) {
			throw new NotFoundError(`Élément ${id} introuvable`);
		}
		return row;
	};
	return {
		GET: (_: NextRequest, {params}: {params: Promise<{id: string}>}) =>
			handle(async () => NextResponse.json(find(getDb(), idSchema.parse((await params).id)))),
		PATCH: (request: NextRequest, {params}: {params: Promise<{id: string}>}) =>
			handle(async () => {
				if (!resource.update) {
					return NextResponse.json({message: 'Modification non autorisée'}, {status: 405});
				}
				const id = idSchema.parse((await params).id);
				find(getDb(), id);
				return NextResponse.json(resource.update(getDb(), id, await request.json()));
			}),
		DELETE: (_: NextRequest, {params}: {params: Promise<{id: string}>}) =>
			handle(async () => {
				if (!resource.remove) {
					return NextResponse.json({message: 'Suppression non autorisée'}, {status: 405});
				}
				const db = getDb();
				const id = idSchema.parse((await params).id);
				const row = find(db, id);
				if (typeof resource.remove === 'function') {
					resource.remove(db, id);
				} else {
					db.delete(resource.table).where(eq(resource.table.id, id)).run();
				}
				return NextResponse.json(row);
			}),
	};
};
