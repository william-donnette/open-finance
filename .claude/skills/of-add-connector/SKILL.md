---
name: of-add-connector
description: Ajouter un nouveau connecteur bancaire ou financier (API officielle, export, agrégateur) en respectant la provenance et l'idempotence.
---

# Ajouter un connecteur de données

1. **Secrets** : lire les identifiants exclusivement depuis `data/.env` via `readSecret()` (`src/server/env.ts`) et documenter les variables dans `.env.example` (jamais en base ni dans le code).
2. **Implémentation** : créer `src/server/connectors/<nom>.ts` implémentant l'interface `Connector` (`name`, `isConfigured`, `fetchAccounts`, `fetchTransactions`) avec validation Zod des réponses externes.
3. **Provenance & liens** : laisser `src/server/connectors/sync.ts` gérer l'écriture idempotente (`source_id`, `source = 'api:<nom>'`, `source_rank = SOURCE_RANK.api`) et les rattachements `account_links`.
4. **Planification & contrôles** : enregistrer le connecteur dans `src/server/scheduler/jobs.ts` (`connectors(db)`) et ajouter un contrôle de fraîcheur dans `src/server/checks/run-checks.ts`.
5. **UI & i18n** : ajouter `connections.providers.<nom>` dans `public/locales/{fr,en}/common.json` et afficher le connecteur dans `ConnectionsPanel`.
6. **Vérification** : `npm run typecheck` et `npm run check`.
