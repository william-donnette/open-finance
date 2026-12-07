# Open Finance — Guide agents

> Langue : documentation, commentaires et interface en **français** ; identifiants de code en **anglais**. Devise : EUR.
> Architecture modulaire Next.js App Router + Refine + SQLite conçue pour un auto-hébergement personnel mono-utilisateur.

Tableau de bord de finances personnelles auto-hébergé : agrège les comptes à partir de **documents officiels** (relevés bancaires, exports, avis d'impôt, bilans annuels, offres de prêt), calcule patrimoine, budget (avec budget type par défaut pour tous les mois), rendements, épargne de précaution et indépendance financière, suit des objectifs reliés aux comptes et propose un serveur MCP local (`/api/mcp`) pour connecter un assistant externe.
Maintenance quotidienne (contrôles documentaires + sauvegarde chiffrée) et rapport mensuel le 1er du mois.

Stack : Next.js 16 App Router, React 19, Refine 5, Ant Design 6, `@refinedev/simple-rest` sur les route handlers `app/api/`, SQLite (better-sqlite3 + Drizzle ORM et ses migrations), node-cron (`instrumentation.ts`), i18next, Luxon, Tailwind 4, Vitest.

Distribution : Docker (auto-hébergé, serveur, `deploy/remote`, image unique `open-finance`) **et** application de bureau Electron (`electron/`, compte local unique ; données dans le dossier d'application du système, sauvegardes dans `Documents/Open Finance/Sauvegardes`, phrase de passe protégée par le trousseau du système).

## Principe non négociable

**Le LLM ne calcule jamais.** Tout chiffre vient de `src/core/metrics/` (fonctions pures testées), exposé aux assistants externes par le serveur MCP (`src/server/mcp/finance-tools.ts`, `src/server/mcp/tools.ts`). Un client MCP interroge, explique, compare et soumet des propositions validées dans l'application.

## Commandes

| Commande | Effet |
| --- | --- |
| `npm run dev` | Serveur de dev (port 3000). |
| `npm run build`, `npm start` | Production (`standalone`). |
| `npm run typecheck` | `tsc --noEmit`. |
| `npm run check` | Traductions (parité fr/en, texte en dur), architecture, ESLint. **Obligatoire avant commit**. |
| `npm test` | Vitest avec couverture. |
| `npm run db:generate` | Génère une migration Drizzle après modification de `src/server/db/schema.ts`. |
| `npm run electron:build`, `electron:start`, `electron:dist` | Version de bureau : assemblage (`build/electron`), lancement, installateur non signé du système courant (`dist/electron`). |
| `npm run cli -- <commande>` | `sync`, `checks`, `recategorize`, `report`, `backup`, `restore`, `export-json`, `import-json`, `export-csv`, `import-csv`, `reset --yes`, `seed-demo` (voir `README.md`). |

## Architecture

```
app/                       Routes Next (page.tsx serveur, 5 à 20 lignes), app/api/** (route handlers), _context.tsx (Refine)
instrumentation.ts         Démarrage serveur : migrations puis planificateur (synchro quotidienne, rapport mensuel)
drizzle/                   Migrations SQL générées (jamais éditées à la main)
scripts/cli.ts             Commandes en ligne (import, synchro, sauvegarde…)
scripts/electron/build.ts  Assemblage et installateurs de la version de bureau
electron/                  Processus principal Electron : serveur Next autonome lancé en processus utilitaire, dossiers de données du système, fenêtre verrouillée
src/
├── config.ts              Configuration publique (nom, langue, chemins)
├── core/                  Code sans dépendance serveur, partagé pages ↔ serveur
│   ├── metrics/           Calculs financiers PURS (entrées → sorties, montants en centimes), un test par formule
│   ├── interfaces/        Vocabulaire métier (`as const`) et contrats d'API (DTO)
│   ├── providers/         Providers Refine (data, i18n, resources, notifications)
│   └── hooks/             Hooks techniques (useApi, useCurrency…)
├── ui/                    Composants génériques antd sans type métier
├── features/<domaine>/    pages/, components/, hooks/ : dashboard, documents, budget, accounts, transactions, patrimony, debts, interests, goals, proposals, reports, data-health, settings
└── server/                Code serveur uniquement (`import 'server-only'`)
    ├── env.ts             Variables d'environnement et secrets de data/.env
    ├── db/                Client SQLite, schéma Drizzle, migrations
    ├── services/          Lecture base → appel des metrics → DTO (seule porte d'entrée des routes et de l'assistant)
    ├── documents/         Coffre de documents, lecteur unique par mise en page (layout/ : relevés, portefeuilles, poches, documents archivés), file de lecture, intégration (comptes, positions)
    ├── market/            Cours et taux de change en ligne (actif par défaut, désactivable ; identifiants publics seulement), valeur de marché des comptes
    ├── importers/         Référentiels génériques (`account-catalog.ts`), écriture idempotente (`writer.ts`), `seed-demo.ts`
    ├── mcp/               Serveur MCP local (`/api/mcp`), outils financiers (`finance-tools.ts`), clés d'API hachées et journal d'audit
    ├── checks/            Couverture documentaire et contrôles de cohérence → « Santé des données »
    ├── reports/           Rapport mensuel HTML
    ├── backup/            Sauvegarde chiffrée, restauration, export/import JSON et CSV, réinitialisation
    ├── scheduler/         Tâches planifiées
    └── http/              Fabrique CRUD compatible simple-rest, réponses d'erreur
public/locales/{fr,en}/    common.json
data/                      Données personnelles (ignoré par git) : open-finance.db, documents/, .env, reports/
```

Sens des dépendances : `app/` → `features/` → `core/`, `ui/` ; `app/api/` → `server/` → `core/`. Une page n'importe jamais `server/`. Fichiers en kebab-case. Alias `@app/*` vers `app/*`, `@*` vers `src/*`.

## À retenir

- Montants en **centimes entiers** partout (base, metrics, API) ; affichage via `useCurrency`. Taux en décimal (0,03).
- **Aucun total stocké** : patrimoine, totaux par classe, taux d'épargne sont recalculés depuis les soldes par compte et les transactions.
- **Base vierge par défaut** : au démarrage, seules les 23 classes d'actifs génériques, 3 catégories initiales et un profil vide sont créés (aucun compte personnel).
- Chaque donnée garde sa **provenance** (`source`, `source_rank`, `document_id`, `imported_at`) ; chaque intégration est **idempotente** (`source_id` unique) et les documents officiels (`document:*`, rang 0) priment sur les saisies manuelles (`saisie`).
- **Catégorisation** : une opération porte `category_origin` (`auto` ou `utilisateur`). La recatégorisation (`recategorizeTransactions`, relancée après chaque intégration) ne touche que les opérations `auto` : sans catégorie, en « Autres revenus », ou dont une règle (apprise ou standard corrigée) désigne désormais une autre catégorie. Elle apparie les virements entre comptes du titulaire (même montant, sens opposé, ≤ 4 jours, jamais un paiement par carte : `isCardPaymentLabel`) en `virement_interne`, et libère un virement reconnu par seul appariement dont la contrepartie ne s'apparie plus. Une correction manuelle n'est jamais écrasée.
- **Analyse du budget** (`src/core/metrics/spending.ts`) : suggestion de budget type, tendances du mois, dépenses saisonnières, prélèvements récurrents et provisions des dépenses prévues (`planned_expenses`). Le rapport mensuel et l'assistant (`get_budget_insights`, `get_budget_suggestion`) en commentent les résultats sans recalculer.
- **Revenus et gains** : intérêts, dividendes et bonus (saveback, cashback, parrainage : type `saveback`) comptent dans les revenus du budget. Chaque opération a un rôle (`budgetRoleOf` : revenu, gain, dépense, épargne, virement, titres) affiché sur la page Transactions. La page **Gains** (`/interests`, `src/core/metrics/gains.ts`) ne montre que les gains réellement reçus, mois par mois, par type (`receivedGainKind` : intérêts, dividendes, saveback, cashback, parrainage, primes) et par provenance (dividende rattaché au compte qui détient le titre) ; aucune plus-value latente (page Positions), aucune saisie manuelle. Le rapport mensuel reprend les gains reçus du mois.
- **TRI d'un compte** (`accountXirrFlows`) : apports = opérations hors rendements et frais, plus les ordres payés depuis un compte espèces et rattachés au compte-titres ; un titre sans ordre connu a ses achats et ventes déduits de ses relevés (`inferredSnapshotTrades`). Pas de TRI pour un compte courant ; les livrets sont mesurés sur la dernière année civile complète.
- **Rapports mensuels** : entièrement calculés à chaque lecture pour tous les mois depuis les premières données (`getMonthlyReport`, `listMonthlyReports`), sans génération de texte par l'assistant ; la tâche du 1er du mois archive une copie HTML.
- Les règles apprises génériques (« VIR SEPA », « AVOIR », « CHQ »…) ne s'appliquent jamais (`isUsableRulePattern`) et sont purgées à la recatégorisation.
- Le **budget type par défaut** (`budget_templates`) s'applique automatiquement à tous les mois, passés et futurs, sans surcharge ; toute modification d'un mois donné crée une personnalisation (`budget_plans`) réversible.
- Phrase de passe des sauvegardes (`BACKUP_PASSPHRASE`) toujours hors de `data/`.
- **Accès disque à chemin dynamique** (dossier du compte, sauvegardes) : marquer l'appel `/* turbopackIgnore: true */`, sinon Turbopack trace tout le projet (données personnelles comprises) dans le build autonome ; `npm run build` échoue alors (`scripts/clean-standalone.mjs`).
- **Lecteur unique** : aucun format de banque codé en dur ; un document n'est intégré sans relecture que s'il est contrôlé au centime par ses propres totaux. Les avis d'impôt, fiches de paie et IFU sont seulement archivés ; d'un document de prêt, seul le tableau d'amortissement est intégré, s'il se vérifie au centime (`layout/amortization.ts`).
- **Sorties réseau** : aucune, sauf le suivi des cours, actif par défaut et désactivable (Paramètres → Cours et devises) : seuls ISIN, symboles et paires de devises sortent, jamais un montant ni une identité. La devise d'affichage convertit au dernier taux ; les calculs restent en euros.
- L'application écoute sur `127.0.0.1` uniquement ; sans authentification par défaut (un seul compte local ; accès MCP protégé par clé d'API hachée). `proxy.ts` (`src/server/http/request-guard.ts`) refuse tout hôte hors boucle locale et `OPEN_FINANCE_ALLOWED_HOSTS` (DNS rebinding), toute écriture d'une autre origine (CSRF) et toute lecture de l'API depuis un autre site ; `next.config.mjs` pose la CSP et les en-têtes de sécurité. Ne jamais ajouter d'en-tête CORS.
- **Mode multi-comptes** (`AUTH_ENABLED=true`, `src/server/auth/`, Better Auth) : identifiant + mot de passe puis TOTP obligatoire ; un dossier par compte (`DATA_DIR/accounts/<id>/` : base, documents, rapports ; sauvegardes dans `BACKUP_DIR/accounts/<id>/`), comptes et sessions dans `DATA_DIR/auth.db`. Le compte courant vient de `currentAccount()` (`src/server/tenancy/account-context.ts`, AsyncLocalStorage) : en mode multi-comptes, tout accès hors `runAsAccount` lève `NoAccountError`. **Toute route `app/api/**` exporte ses méthodes via `withAccount(...)`** (`src/server/http/account-route.ts`, contrôlé par `npm run check`), sauf `auth/[...all]`, `account/status`, `health` et `mcp` (clé `of_<compte>.<secret>`). Tâches de fond (file de lecture, planificateur) : capturer le compte à la demande ou boucler sur `accountsWithData()`.
- Écritures : `useForm` / `useCreate` / `useUpdate` de Refine vers les ressources CRUD ; actions métier (documents, contrôles, rapport, chat, propositions) via `useCustomMutation` ou `fetch` dans un hook de feature.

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
