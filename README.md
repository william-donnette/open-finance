# Open Finance

Tableau de bord de finances personnelles **auto-hébergé**, open-source (licence MIT) et respectueux de votre vie privée : base vierge prête à l'emploi, suivi de patrimoine, comptes, biens et crédits, budget avec budget type par défaut, catégorisation automatique, export/réimport complet en CSV, sauvegardes chiffrées et serveur **MCP** local (`/api/mcp`) pour connecter votre assistant externe.

> **Principe fondamental** : le LLM ne calcule jamais. Tous les indicateurs (patrimoine, budget, rendements, TRI/XIRR, épargne de précaution, indépendance financière, planification d'objectifs) sont calculés par du code TypeScript pur testé (`src/core/metrics/`) et exposés à votre assistant via des outils MCP.

---

## Trois façons de l'utiliser

| Version | Pour qui | Données |
| --- | --- | --- |
| **Application de bureau** (Windows, macOS, Linux) | Usage personnel, sans rien installer d'autre | Dossier de l'application sur votre ordinateur |
| **Docker sur votre ordinateur** | Mise en route rapide en conteneur unique | Volumes Docker locaux |
| **Docker sur un serveur** (auto-hébergé, cloud) | Accès à distance, plusieurs comptes avec double authentification | Votre serveur ([`deploy/remote/`](deploy/remote/README.md)) |

## Application de bureau

1. Téléchargez l'installateur de votre système dans les [Releases GitHub](https://github.com/william-donnette/open-finance/releases) :
   - Windows : `Open-Finance-<version>-win-x64.exe` ;
   - macOS : `Open-Finance-<version>-mac-arm64.dmg` (Apple Silicon) ou `-mac-x64.dmg` (Intel) ;
   - Linux : `Open-Finance-<version>-linux-x86_64.AppImage`.
2. Lancez-le. Les installateurs **ne sont pas signés** (pas de certificat payant) : le système affiche un avertissement la première fois.
   - **Windows** (SmartScreen « Windows a protégé votre ordinateur ») : cliquez sur **Informations complémentaires**, puis **Exécuter quand même**.
   - **macOS** : ouvrez le `.dmg`, glissez Open Finance dans Applications, puis faites un **clic droit ▸ Ouvrir** sur l'application et confirmez. Si macOS indique que l'application est endommagée, lancez une fois `xattr -cr "/Applications/Open Finance.app"` dans le Terminal.
   - **Linux** : rendez le fichier exécutable (`chmod +x Open-Finance-*.AppImage`), puis lancez-le.
3. Si vous utilisez un assistant IA compatible **MCP**, créez une clé d'API dans **Paramètres ▸ Clés API (MCP)** pour le connecter en local à `http://127.0.0.1:PORT/api/mcp` (en lecture ou en écriture).

L'application de bureau fonctionne en compte unique, sans connexion, et n'écoute que sur `127.0.0.1`. Vos données sont rangées au standard de chaque système :

| Système | Données (base `open-finance.db`, documents, rapports) | Sauvegardes chiffrées |
| --- | --- | --- |
| Windows | `%LOCALAPPDATA%\Open Finance\data` | `Documents\Open Finance\Sauvegardes` |
| macOS | `~/Library/Application Support/Open Finance/data` | `~/Documents/Open Finance/Sauvegardes` |
| Linux | `~/.config/Open Finance/data` | `~/Documents/Open Finance/Sauvegardes` |

Le menu **Fichier** ouvre ces dossiers et affiche la **phrase de passe des sauvegardes**, générée au premier lancement et protégée par le trousseau du système. Notez-la hors de l'ordinateur : elle est nécessaire pour restaurer une sauvegarde ailleurs. La désinstallation conserve vos données.

---

## Fonctionnalités

- **Base vierge prête pour tous** : au premier démarrage, seules les 23 classes d'actifs génériques, 3 catégories de base et un profil vide sont créés. Aucune donnée personnelle embarquée.
- **Tableau de bord (`/`)** : patrimoine net (avec part des biens estimés à part), taux d'épargne, épargne de précaution, indépendance financière, évolution dans le temps, camemberts par classe d'actifs et par établissement.
- **Situation patrimoniale — pages dédiées** :
  - **Comptes (`/accounts`, `/accounts/[id]`)** : suivi des comptes courants, livrets, PEA, CTO, assurances-vie et cryptos, mise à jour des soldes, rendements réels face aux références et TRI (`XIRR`) ;
  - **Biens (`/assets`)** : suivi séparé des biens immobiliers ou physiques (valorisations, cession/reprise, rattachement de dépenses) ;
  - **Crédits (`/debts`, `/debts/[id]`)** : tableaux d'amortissement vérifiés au centime, capital restant dû et simulation de remboursement anticipé.
- **Comptabilité** :
  - **Budget (`/budget`)** : budget type par défaut appliqué automatiquement à tous les mois (passés et futurs) + personnalisations mensuelles réversibles en 1 clic, suggestion sur 12 mois, suivi des prélèvements récurrents, **dépenses ponctuelles prévues** avec provision mensuelle et prévisionnel ;
  - **Transactions (`/transactions`, `/transactions/create`)** : journal triable et filtrable côté serveur, catégorisation automatique avec apprentissage, appariement des virements internes entre vos comptes, saisie continue et affichage du rôle budgétaire ;
  - **Rapports mensuels (`/reports`, `/reports/[id]`)** : rapport détaillé calculé pour chaque mois et archive HTML générée automatiquement le 1er du mois.
- **Investissement** :
  - **Patrimoine (`/patrimony`, `/patrimony/[code]`)** : rendement brut/net et TRI annualisé face à l'espéré, allocation actuelle vs cible adaptée au profil et limitée aux classes d'actifs activées, conseils patrimoniaux (précaution, diversification ETF, discipline anti-FOMO, pistes d'allègement/réinvestissement) et projection à long terme ;
  - **Positions (`/positions`)** : détail des titres détenus, quantité, prix de revient, valorisation marché optionnelle et plus-values latentes ;
  - **Gains (`/interests`)** : suivi par mois et par provenance des gains réellement perçus (intérêts, dividendes, saveback, cashback, parrainage, primes).
- **Mes projets (`/goals`)** : projets financiers reliés aux comptes et aux dépenses, simulation d'effort d'épargne et validation des propositions ;
- **Mes données** :
  - **Mon profil (`/settings?tab=profile`)** : profil de risque, foyer, âge, horizon d'investissement et validation des propositions soumises par l'assistant ;
  - **Mes documents (`/documents`)** : dépôt par glisser-déposer (PDF, CSV, XLSX, pièces archivées : avis d'impôt, fiches de paie, IFU), lecteur contrôlé au centime par les propres totaux du relevé et intégration idempotente (`document_id`) ;
  - **Santé des données (`/data-health`)** : couverture documentaire par compte et contrôles de cohérence ;
  - **Transactions suspectes (`/suspicious-transactions`)** : détection automatique (doublons probables, montants inhabituels, frais bancaires, virements non appariés, dates incohérentes) et signalement manuel avec validation ou reclassement.
- **Paramètres & Serveur MCP** :
  - **Paramètres (`/settings`)** : suivi optionnel des cours/devises, gestion des **classes d'actifs activables/désactivables** (`?tab=asset-classes`), **catégories** (`?tab=categories`), export/réimport complet CSV & JSON et sauvegardes chiffrées `.ofbak` AES-256-GCM (`?tab=backup`) ;
  - **Serveur MCP (`/api/mcp`, `/settings?tab=mcp`)** : accès sécurisé par clés d'API hachées (portée lecture ou écriture) avec journal d'audit complet. Lors de la connexion, le serveur guide l'assistant externe pour poser des questions sur vos objectifs, analyser/catégoriser/rattacher vos transactions avec discernement, mettre à jour vos budgets (y compris mémoriser vos dépenses futures via `add_planned_expense` / `update_planned_expense`) et formuler des conseils généraux et personnalisés à votre situation (les changements d'objectifs et de profil restent soumis à validation dans l'application).

---

## Démarrage rapide avec Docker (recommandé)

L'image multi-architecture (`linux/amd64` et `linux/arm64`, exécutée en utilisateur non-root `1001:1001`) est publiée sur Docker Hub [`willdonn/open-finance`](https://hub.docker.com/r/willdonn/open-finance) avec les tags `latest`, `X.Y.Z` et `develop`.

### Lancer directement depuis Docker Hub

```bash
docker run -d \
  --name open-finance \
  -p 127.0.0.1:3000:3000 \
  -v open_finance_data:/data \
  -v open_finance_backups:/backups \
  -e TZ=Europe/Paris \
  willdonn/open-finance:latest
```

Puis ouvrir [http://127.0.0.1:3000](http://127.0.0.1:3000).

### Lancer avec Docker Compose (et données de démonstration optionnelles)

```bash
cp .env.example .env
# Renseignez BACKUP_PASSPHRASE (≥ 12 caractères) dans .env pour activer les sauvegardes chiffrées

docker compose up -d
```

Pour découvrir l'application avec 24 mois de données **fictives** (comptes, livret, PEA, assurance-vie, crédit auto, budgets et objectifs) :

```bash
docker compose exec open-finance node /app/cli.cjs seed-demo
```

Pour mettre à jour ou arrêter :

```bash
docker compose pull && docker compose up -d   # mettre à jour et relancer
docker compose stop                           # arrêter (les données sont conservées)
docker compose down -v                        # tout supprimer, y compris les données
```

### Sécurité

Par défaut, Open Finance est conçu pour un usage personnel mono-utilisateur, **sans compte ni mot de passe**. Sa protection repose donc sur le fait qu'il n'est joignable que depuis votre ordinateur :

- **Écoute locale uniquement** : le `docker-compose.yml` publie le port sur `127.0.0.1:3000`, et `npm run dev` / `npm start` écoutent sur `127.0.0.1`.
- **Protection contre les sites web malveillants** ouverts dans votre navigateur pendant que l'application tourne (`proxy.ts`) :
  - toute requête adressée à un autre nom que `127.0.0.1`, `localhost` ou `::1` est refusée (protection contre le *DNS rebinding*) ;
  - toute écriture envoyée par une autre page web est refusée (protection *CSRF*) ;
  - l'API ne peut pas être lue depuis un autre site.
- **Le navigateur ne peut rien envoyer hors de l'application** (en-tête `Content-Security-Policy`), et les documents déposés sont affichés dans un bac à sable, sans script.
- **Serveur MCP** : accessible uniquement avec une clé d'API (stockée hachée), en lecture ou en écriture, et chaque appel est journalisé.
- **Conteneurs** : utilisateur non-root, aucune capacité Linux, `no-new-privileges`.
- **Sorties réseau** : aucune, sauf le suivi des cours, actif par défaut et désactivable dans les paramètres (seuls des identifiants publics comme les ISIN sortent).

### Mode multi-comptes avec double authentification (`AUTH_ENABLED=true`)

Pour partager une installation entre plusieurs personnes, ou y accéder à distance, activez le mode multi-comptes dans `.env` :

```bash
AUTH_ENABLED=true
AUTH_SECRET=<openssl rand -base64 48>
AUTH_BASE_URL=https://finance.exemple.fr   # adresse publique (http://127.0.0.1:3000 en local)
```

- **Chaque compte est isolé** : sa base SQLite, ses documents, rapports et sauvegardes sont dans `data/accounts/<id>/` et `backups/accounts/<id>/`. Une requête sans compte identifié est refusée ; elle ne retombe jamais sur un compte par défaut.
- **Connexion** par identifiant et mot de passe (12 caractères minimum), **puis double authentification obligatoire** (application TOTP, 10 codes de secours). Tant qu'elle n'est pas enregistrée, aucune donnée n'est accessible.
- **Comptes créés par l'administrateur** (pas d'inscription libre, sauf `AUTH_ALLOW_SIGNUP=true`) :

  ```bash
  printf '%s' 'mot-de-passe-long' | npm run cli -- user-create alice
  # Reprendre les données du compte local existant dans ce compte :
  printf '%s' 'mot-de-passe-long' | npm run cli -- user-create alice --adopt-local-data
  ```

- Les clés MCP sont liées au compte qui les crée. Les tâches planifiées (contrôles, sauvegardes, rapports) tournent pour chaque compte.

Sans `AUTH_ENABLED`, rien ne change : un seul compte local, sans écran de connexion.

**Accès à distance** : le dossier [`deploy/remote/`](deploy/remote/README.md) installe Open Finance sur votre propre serveur en mode multi-comptes, derrière le HTTPS automatique de Caddy. Un script prépare tout et crée le premier compte, et un guide pas à pas l'accompagne.

Autre possibilité : un VPN privé (Tailscale, WireGuard). Dans tous les cas, déclarez le nom utilisé dans `OPEN_FINANCE_ALLOWED_HOSTS` (fichier `.env`), sinon ses requêtes seront refusées. N'exposez jamais le port 3000 directement sur Internet.

---

## Démarrage en local (Node.js)

Prérequis : **Node.js ≥ 22.18**.

```bash
npm install
cp .env.example .env
npm run dev
```

Ouvrir [http://127.0.0.1:3000](http://127.0.0.1:3000). La base `data/open-finance.db` est créée et migrée automatiquement.

---

## Construire l'application de bureau

```bash
npm run electron:build   # build Next + assemblage dans build/electron
npm run electron:start   # lance l'application assemblée
npm run electron:dist    # crée l'installateur du système courant dans dist/electron
```

Chaque installateur se construit sur son propre système (modules natifs). Le workflow [`desktop.yml`](.github/workflows/desktop.yml) les construit sur Windows, macOS et Linux et les joint à chaque release.

---

## CI/CD GitHub Actions & publication Docker Hub

Deux workflows GitHub Actions sont fournis dans `.github/workflows/` :

### 1. CI & Publication `develop` (`.github/workflows/ci.yml`)

- Sur **Pull Request vers `main`** : exécute `typecheck`, `check` (traductions fr/en, textes JSX, architecture, ESLint), `npm test`, l'analyse **SonarQube Cloud** (avec remontée de `coverage/lcov.info` si `SONAR_TOKEN` est configuré), `npm run build`, puis construit l'image Docker et exécute le smoke test réel ([docker/smoke-test.sh](docker/smoke-test.sh)).
- Sur **push sur `main`** : après réussite complète des tests et du smoke test Docker :
  1. Crée/met à jour le **tag Git `develop`** sur le commit validé ;
  2. Construit et publie l'image multi-arch (`amd64` + `arm64`) sur `willdonn/open-finance` avec les tags **`develop`** et **`sha-<court>`** (+ SBOM et provenance).

### 2. Release SemVer (`patch` / `minor` / `major`) (`.github/workflows/release.yml`)

Déclenchement manuel depuis l'onglet **Actions ▸ Release & Publication Docker Hub ▸ Run workflow** sur `main` :

- Choisissez le niveau de montée de version : **`patch`**, **`minor`** ou **`major`** (option `dry_run` disponible pour simuler sans rien écrire).
- Le workflow vérifie la qualité, les tests unitaires et les smoke tests Docker avant de :
  1. Incrémenter la version dans `package.json` / `package-lock.json` et créer le tag annoté `vX.Y.Z` ;
  2. Publier la **GitHub Release `vX.Y.Z`** avec notes de version auto-générées et y joindre les installateurs de bureau Windows, macOS et Linux ([`desktop.yml`](.github/workflows/desktop.yml)) ;
  3. Construire et publier l'image multi-arch (`amd64` + `arm64`) sur `willdonn/open-finance` avec les tags **`X.Y.Z`**, **`X.Y`**, **`X`** *(pour `>= 1.0.0`)* et **`latest`**, puis synchroniser la description Docker Hub depuis `README.md`.

### Secrets à configurer sur GitHub

Dans **Settings ▸ Secrets and variables ▸ Actions** de votre dépôt GitHub :

| Nom | Emplacement | Rôle |
| --- | --- | --- |
| `DOCKERHUB_USERNAME` | Secret ou Variable | Votre identifiant Docker Hub |
| `DOCKERHUB_TOKEN` | Secret | Access Token Docker Hub (*Read & Write*) |
| `SONAR_TOKEN` | Secret | Token SonarQube Cloud (*Administration ▸ Analysis Method* en mode **GitHub Actions**, avec *Automatic Analysis* désactivé) |

---

## Commandes CLI (`npm run cli -- <commande>`)

| Commande | Effet |
| --- | --- |
| `export-csv [--to fichier.csv]` | Export complet lisible en CSV (UTF-8 BOM, `;`, toutes les tables). |
| `import-csv <fichier.csv> [--replace] [--dry-run]` | Réimporte toutes les données depuis un export CSV (fusion ou remplacement). |
| `checks` | Relance les contrôles documentaires et de cohérence (« Santé des données »). |
| `recategorize` | Relance les règles de catégorisation et l'appariement des virements entre vos comptes (jamais sur une catégorie corrigée à la main). |
| `report [--month AAAA-MM]` | Génère le rapport mensuel HTML. |
| `backup [--passphrase …] [--to dossier]` | Crée une sauvegarde chiffrée `.ofbak`. |
| `restore <archive.ofbak> [--passphrase …]` | Déchiffre et restaure une sauvegarde `.ofbak`. |
| `export-json` / `import-json` | Export et réimport complet au format JSON. |
| `reset --yes` | Vide la base et les documents stockés pour repartir de zéro (données de référence conservées). |
| `seed-demo` | Remplit un jeu de démonstration fictif (24 mois de soldes et d'opérations, un crédit auto, budgets et objectifs) ; sans effet s'il est déjà présent. |
| `user-create <identifiant> [--adopt-local-data]` | Mode multi-comptes : crée un compte (mot de passe lu sur l'entrée standard) ; `--adopt-local-data` y déplace les données du compte local. |
| `user-list` | Mode multi-comptes : liste les comptes et l'état de leur double authentification. |
| `user-set-password <identifiant>` | Mode multi-comptes : remplace le mot de passe (entrée standard) et ferme les sessions. |
| `user-reset-2fa <identifiant>` | Mode multi-comptes : désactive la double authentification (téléphone perdu) ; elle sera à réenregistrer à la connexion suivante. |

En mode multi-comptes, les commandes de données visent un compte : ajoutez `--account <identifiant>` (par exemple `backup --account alice`).

En Docker :

```bash
docker compose exec open-finance node /app/cli.cjs export-csv
```

---

## Développement & vérifications

| Commande | Effet |
| --- | --- |
| `npm run dev` | Serveur de développement (Turbopack, port 3000). |
| `npm run typecheck` | Vérification TypeScript stricte (`tsc --noEmit`). |
| `npm run check` | Parité fr/en, absence de texte JSX en dur, architecture et ESLint (**obligatoire avant commit**). |
| `npm test` | Suite Vitest des calculs financiers purs avec couverture. |
| `npm run db:generate` | Génère une migration Drizzle après modification de `src/server/db/schema.ts`. |
| `npm run build` | Build de production (`standalone`). |

## Licence

Distribué sous licence [MIT](LICENSE).
