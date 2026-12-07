# Routes Next.js (`app/`)

- Chaque `app/**/page.tsx` reste fin (5 à 20 lignes) : il importe et rend uniquement le composant de page depuis `@features/<domaine>/pages/`.
- Aucune page ni layout sous `app/` (hors `app/api/`) n'importe quoi que ce soit depuis `@server/`.
- Les route handlers vivent sous `app/api/` : validation Zod des entrées, délégation immédiate à `@server/services/` ou `@server/http/crud.ts`, gestion des erreurs via `handle()` de `@server/http/responses.ts`.
- Toujours exporter `export const dynamic = 'force-dynamic';` sur les routes `GET` lisant SQLite ou un service externe.
- Toute méthode exportée d'une route `app/api/**` est enveloppée par `withAccount` de `@server/http/account-route` (`export const GET = withAccount(handleGet);`) : elle s'exécute dans le compte connecté (mode multi-comptes). Exceptions contrôlées par `npm run check` : `auth/[...all]`, `account/status`, `health`, `mcp`.
