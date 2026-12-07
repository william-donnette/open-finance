# Code serveur (`src/server/`)

- Ajouter `import 'server-only';` en tête de chaque module serveur exécutable (hors types purs et `schema.ts`).
- `src/server/` n'importe jamais `@features/`, `@ui/` ni `@app/`.
- Aucun calcul financier dans les services ou les routes : appeler les fonctions pures de `src/core/metrics/`.
- Base de données **vierge par défaut** : `ensureReferenceData(db)` ne crée que les 23 classes d'actifs génériques et la ligne `profile` (`id = 1`). Ne jamais y injecter de comptes ou crédits personnels.
- Provenance obligatoire (`source`, `sourceRank`, `sourceId`) et idempotence sur toute écriture d'import ou de connecteur : une source de rang inférieur n'écrase jamais une API.
- Secrets uniquement dans `data/.env` via `readSecret()`, jamais dans le code ni en base ; `BACKUP_PASSPHRASE` toujours hors de `data/`.
- Après toute modification de `src/server/db/schema.ts`, générer la migration via `npm run db:generate` (ne jamais éditer `drizzle/*.sql` à la main) et mettre à jour `TABLES` dans `src/server/backup/backup.ts`.
