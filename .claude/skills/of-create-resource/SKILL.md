---
name: of-create-resource
description: Ajouter une nouvelle ressource complète (table SQLite, migration Drizzle, CRUD API simple-rest, entrée de menu Refine, pages et traductions fr/en).
---

# Créer une ressource Open Finance

1. **Schéma SQLite** : ajouter la table dans `src/server/db/schema.ts` (montants en centimes `*_cents`, dates ISO `YYYY-MM-DD`, provenance si importée).
2. **Migration Drizzle** : exécuter `npm run db:generate` (ne jamais éditer `drizzle/*.sql` à la main) et ajouter la table dans `TABLES` de `src/server/backup/backup.ts` (ordre des clés étrangères).
3. **API CRUD** : déclarer la ressource et ses schémas Zod (`create`, `update`, `remove`) dans `CRUD_RESOURCES` de `src/server/http/resources.ts`.
4. **Menu Refine** : enregistrer la ressource dans `src/core/providers/resources-provider.tsx` avec libellé `t('menu.<nom>')` et icône Ant Design.
5. **Pages et composants** : créer la route fine `app/<nom>/page.tsx` (5 à 20 lignes) qui rend `@features/<nom>/pages/<nom>-page.tsx`.
6. **Traductions** : ajouter toutes les clés dans `public/locales/fr/common.json` et `public/locales/en/common.json`.
7. **Vérification** : exécuter `npm run typecheck` puis `npm run check`.
