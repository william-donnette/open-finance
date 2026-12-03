# Open Finance — Guide agents

> Langue : documentation, commentaires et interface en **français** ; identifiants de code en **anglais**. Devise : EUR.
> Architecture modulaire Next.js App Router + Refine + SQLite conçue pour un auto-hébergement personnel mono-utilisateur.

Tableau de bord de finances personnelles auto-hébergé : agrège les comptes (synchronisation bancaire Open Banking via Enable Banking API, imports ponctuels Excel et Maybe Finance), calcule patrimoine, budget (avec budget type par défaut pour les mois futurs), rendements, épargne de précaution et indépendance financière, suit des objectifs (« préparer ma retraite pour juin 2058 », « apport immobilier pour juin 2027 ») et propose un assistant local (Ollama) qui conseille et aide à créer les objectifs.
Actualisation quotidienne (synchro + contrôles + sauvegarde) et rapport mensuel le 1er du mois.

Stack : Next.js 16 App Router, React 19, Refine 5, Ant Design 6, `@refinedev/simple-rest` sur les route handlers `app/api/`, SQLite (better-sqlite3 + Drizzle ORM et ses migrations), Ollama (`ollama` JS, tool calling), node-cron (`instrumentation.ts`), i18next, Luxon, Tailwind 4, Vitest.

Images Docker : `open-finance-assistant` (application + Ollama intégré, seule image construite aujourd'hui) et, plus tard, `open-finance` (sans LLM local, fournisseur à clé d'API) : voir `A_VOIR_PLUS_TARD.md`.

## Principe non négociable

**Le LLM ne calcule jamais.** Tout chiffre vient de `src/core/metrics/` (fonctions pures testées), exposé à l'assistant par des outils (`src/server/advisor/tools.ts`). Le LLM interroge, explique, compare et propose.

## Commandes

| Commande | Effet |
| --- | --- |
| `npm run dev` | Serveur de dev (port 3000). |
| `npm run build`, `npm start` | Production (`standalone`). |
| `npm run typecheck` | `tsc --noEmit`. |
| `npm run check` | Traductions (parité fr/en, texte en dur), architecture, ESLint. **Obligatoire avant commit**. |
| `npm test` | Vitest avec couverture. |
| `npm run db:generate` | Génère une migration Drizzle après modification de `src/server/db/schema.ts`. |
| `npm run cli -- <commande>` | `migrate-personal`, `import-excel`, `import-maybe`, `sync`, `checks`, `report`, `backup`, `restore`, `export-json`, `import-json`, `seed-demo` (voir `README.md`). |

## Architecture

```
app/                       Routes Next (page.tsx serveur, 5 à 20 lignes), app/api/** (route handlers), _context.tsx (Refine)
instrumentation.ts         Démarrage serveur : migrations puis planificateur (synchro quotidienne, rapport mensuel)
drizzle/                   Migrations SQL générées (jamais éditées à la main)
scripts/cli.ts             Commandes en ligne (import, synchro, sauvegarde…)
src/
├── config.ts              Configuration publique (nom, langue, chemins)
├── core/                  Code sans dépendance serveur, partagé pages ↔ serveur
│   ├── metrics/           Calculs financiers PURS (entrées → sorties, montants en centimes), un test par formule
│   ├── interfaces/        Vocabulaire métier (`as const`) et contrats d'API (DTO)
│   ├── providers/         Providers Refine (data, i18n, resources, notifications)
│   └── hooks/             Hooks techniques (useApi, useCurrency…)
├── ui/                    Composants génériques antd sans type métier
├── features/<domaine>/    pages/, components/, hooks/ : dashboard, budget, accounts, transactions, goals, advisor, reports, data-health, imports, settings
└── server/                Code serveur uniquement (`import 'server-only'`)
    ├── env.ts             Variables d'environnement (requireEnv) et secrets de data/.env
    ├── db/                Client SQLite, schéma Drizzle, migrations
    ├── services/          Lecture base → appel des metrics → DTO (seule porte d'entrée des routes et de l'assistant)
    ├── migrations/        Migration optionnelle des données personnelles (`migrate-personal`), hors démarrage vierge
    ├── importers/         Excel Banque, Excel Budget annuel, reprise ponctuelle Maybe Finance ; écriture idempotente (source_id)
    ├── connectors/        Interface commune + Enable Banking (API v2 DSP2, synchro automatique) + client lecture Maybe
    ├── checks/            Contrôles de cohérence → alertes « Santé des données »
    ├── advisor/           llm/ (fournisseur Ollama derrière une interface), tools, prompts, boucle de chat
    ├── reports/           Rapport mensuel HTML
    ├── backup/            Sauvegarde chiffrée, restauration, export/import JSON
    ├── scheduler/         Tâches planifiées
    └── http/              Fabrique CRUD compatible simple-rest, réponses d'erreur
public/locales/{fr,en}/    common.json
data/                      Données personnelles (ignoré par git) : open-finance.db, import/, .env, reports/
```

Sens des dépendances : `app/` → `features/` → `core/`, `ui/` ; `app/api/` → `server/` → `core/`. Une page n'importe jamais `server/`. Fichiers en kebab-case. Alias `@app/*` vers `app/*`, `@*` vers `src/*`.

## À retenir

- Montants en **centimes entiers** partout (base, metrics, API) ; affichage via `useCurrency`. Taux en décimal (0,03).
- **Aucun total stocké** : patrimoine, totaux par classe, taux d'épargne sont recalculés depuis les soldes par compte et les transactions. Les « Total Enregistré » de l'Excel ne servent que de contrôle (`control_value`).
- **Base vierge par défaut** : au démarrage, seules les 9 classes d'actifs génériques et un profil vide sont créés (aucun compte personnel). La reprise personnelle historique passe par `npm run cli -- migrate-personal` (`src/server/migrations/`).
- Chaque donnée garde sa **provenance** (`source`, `source_rank`, `imported_at`) ; un import est **idempotent** (`source_id` unique). Seules les vraies synchronisations bancaires (`api:enable_banking`…) sont marquées comme synchronisées ; les reprises ponctuelles (`import:maybe`, `excel:*`) et saisies (`saisie`) sont clairement distinctes et n'écrasent jamais une valeur d'API Open Banking.
- Le **budget type par défaut** (`budget_templates`) s'applique automatiquement à tous les mois futurs sans surcharge ; toute modification d'un mois donné crée une personnalisation (`budget_plans`) réversible.
- Lecture des Excel : valeurs mises en cache (jamais les formules), mois vides ignorés.
- Secrets (Enable Banking, clé Maybe…) dans `data/.env`, jamais dans le code ni en base ; phrase de passe des sauvegardes hors de `data/`.
- L'application écoute sur `127.0.0.1` uniquement ; pas d'authentification dans le POC (accès local ou VPN).
- Écritures : `useForm` / `useCreate` / `useUpdate` de Refine vers les ressources CRUD ; actions métier (synchro, import, rapport, chat) via `useCustomMutation` ou `fetch` dans un hook de feature.

## Skills de ce repo

| Scénario | Skill |
| --- | --- |
| Nouvelle ressource (table, API CRUD, menu, pages) | `of-create-resource` |
| Nouvel indicateur financier | `of-add-metric` |
| Nouvel outil de l'assistant | `of-add-advisor-tool` |
| Nouvelle source de données (connecteur, importeur) | `of-add-connector` |
| Textes | `of-add-translation` |
| Commit | `of-commit` |
| Vérifications avant de rendre la main | `of-quality-check` |

Rules : `.claude/rules/` (`routes`, `components`, `server`, `metrics`, `typescript`, `react`, `i18n`).

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
