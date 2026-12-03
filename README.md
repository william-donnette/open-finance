# Open Finance

Tableau de bord de finances personnelles **auto-hébergé**, open-source (licence MIT) et respectueux de votre vie privée : base vierge prête à l'emploi, suivi de patrimoine et budget (avec budget type par défaut), saisie continue de transactions, répartitions visuelles en camemberts, export/réimport complet en CSV, sauvegardes chiffrées et assistant financier local optionnel (**Ollama**).

> **Principe fondamental** : le LLM ne calcule jamais. Tous les indicateurs (patrimoine, budget, rendements, TRI/XIRR, épargne de précaution, indépendance financière, planification d'objectifs) sont calculés par du code TypeScript pur testé (`src/core/metrics/`) et exposés à l'assistant via des outils.

---

## Fonctionnalités

- **Base vierge prête pour tous** : au premier démarrage, seules les 9 classes d'actifs génériques, 3 catégories de base et un profil vide sont créés. Aucune donnée personnelle embarquée.
- **Tableau de bord & répartitions visuelles (`/`)** : patrimoine net, taux d'épargne, épargne de précaution, indépendance financière, évolution dans le temps, camemberts par classe d'actifs et par établissement, code couleur vert/orange/rouge et courbes de tendance.
- **Comptes & valorisations (`/accounts`)** : création de comptes, mise à jour rapide des soldes (confirmation au-delà de ±20 %), rendements réels face aux références, TRI (XIRR), camemberts par enveloppe et établissement, colonnes entièrement triables.
- **Transactions & saisie continue (`/transactions`, `/transactions/create`)** : journal triable et filtrable avec camembert des dépenses par catégorie, et page dédiée permettant d'enchaîner rapidement plusieurs saisies sans quitter la page.
- **Budget & budget type par défaut (`/budget`)** :
  - **Budget par défaut** appliqué automatiquement à tous les mois futurs ;
  - **Personnalisation par mois** réversible en 1 clic, suivi prévu vs réel, répartition 50/30/20 en camembert, prévisionnel et historique.
- **Patrimoine & projections (`/patrimony`)** : rendement brut/net face à l'espéré, part actuelle vs cible, score d'allocation, prévision du mois suivant et projection à 20 ans.
- **Objectifs (`/goals`)** : suivi capital actuel / cible, effort mensuel financé / nécessaire, tri rapide et création manuelle ou guidée par l'assistant.
- **Export & réimport complet CSV + imports historiques (`/imports`)** :
  - Export intégral des 22 tables dans un CSV UTF-8 lisible sous Excel (séparateur `;`, montants en euros) et réimport complet (aperçu, fusion ou remplacement) ;
  - Imports ponctuels Excel (`Banque.xlsx`, `Budget Annuel AAAA.xlsx`) et reprise ponctuelle Maybe Finance.
- **Assistant local Ollama (`/advisor`)** : 100 % local, zéro donnée envoyée dans le cloud (fonctionne avec un Ollama externe ou l'image tout-en-un `open-finance-assistant`).
- **Santé des données (`/data-health`), rapports mensuels (`/reports`) & sauvegardes chiffrées (`*.ofbak`)** : contrôles de cohérence, rapport HTML mensuel automatique et sauvegarde AES-256-GCM quotidienne.

---

## Démarrage rapide avec Docker (recommandé)

Deux variantes multi-architecture (`linux/amd64` et `linux/arm64`, exécutées en utilisateur non-root `1001:1001`) sont publiées sur le dépôt Docker Hub [`willdonn/open-finance`](https://hub.docker.com/r/willdonn/open-finance) :

| Tags | Contenu | Usage conseillé |
| --- | --- | --- |
| `latest`, `X.Y.Z`, `develop` | Application Next.js + SQLite (~220 Mo) | Usage quotidien léger, Raspberry Pi / NAS / VPS, ou avec un Ollama externe |
| `assistant-latest`, `assistant-X.Y.Z`, `assistant-develop` | Application + Ollama embarqué | Installation tout-en-un avec assistant IA local intégré |

### Lancer directement depuis Docker Hub

```bash
# Variante légère (recommandée)
docker run -d \
  --name open-finance \
  -p 127.0.0.1:3000:3000 \
  -v open_finance_data:/data \
  -v open_finance_backups:/backups \
  -e TZ=Europe/Paris \
  willdonn/open-finance:latest

# Ou variante tout-en-un avec Ollama embarqué
docker run -d \
  --name open-finance-assistant \
  -p 127.0.0.1:3000:3000 \
  -v open_finance_data:/data \
  -v open_finance_backups:/backups \
  -v ollama_models:/models \
  -e TZ=Europe/Paris \
  willdonn/open-finance:assistant-latest
```

Puis ouvrir [http://127.0.0.1:3000](http://127.0.0.1:3000).

### Lancer avec Docker Compose

```bash
cp .env.example .env
# Renseignez BACKUP_PASSPHRASE (≥ 12 caractères) dans .env pour activer les sauvegardes chiffrées

# Variante légère (sans Ollama embarqué)
docker compose up -d

# Variante tout-en-un avec Ollama embarqué
docker compose --profile assistant up -d
```

Pour télécharger le modèle dans le conteneur `open-finance-assistant` (une seule fois) :

```bash
docker compose exec open-finance-assistant ollama pull qwen2.5:7b
```

*(Vous pouvez aussi définir `OLLAMA_AUTO_PULL=true` dans `.env`.)*

> **Sécurité** : Open Finance est conçu pour un usage personnel mono-utilisateur **sans authentification intégrée**. Le `docker-compose.yml` publie le port **uniquement sur `127.0.0.1:3000`**. Pour y accéder à distance, passez par un VPN privé (Tailscale, WireGuard) ou un reverse proxy authentifié (Authelia, Authentik, Cloudflare Access).

---

## Démarrage en local (Node.js)

Prérequis : **Node.js ≥ 22.18** (et Ollama installé localement si vous souhaitez utiliser l'assistant).

```bash
npm install
cp .env.example .env
npm run dev
```

Ouvrir [http://127.0.0.1:3000](http://127.0.0.1:3000). La base `data/open-finance.db` est créée et migrée automatiquement.

---

## CI/CD GitHub Actions & publication Docker Hub

Deux workflows GitHub Actions sont fournis dans `.github/workflows/` :

### 1. CI & Publication `develop` (`.github/workflows/ci.yml`)

- Sur **Pull Request vers `main`** : exécute `typecheck`, `check` (traductions fr/en, textes JSX, architecture, ESLint), `npm test`, l'analyse **SonarQube Cloud** (avec remontée de `coverage/lcov.info` si `SONAR_TOKEN` est configuré), `npm run build`, puis construit l'image Docker et exécute le smoke test réel ([docker/smoke-test.sh](docker/smoke-test.sh)).
- Sur **push sur `main`** : après réussite complète des tests et du smoke test Docker :
  1. Crée/met à jour le **tag Git `develop`** sur le commit validé ;
  2. Construit et publie les deux variantes multi-arch (`amd64` + `arm64`) sur `willdonn/open-finance` avec les tags **`develop`**, **`sha-<court>`**, **`assistant-develop`** et **`assistant-sha-<court>`** (+ SBOM et provenance).

### 2. Release SemVer (`patch` / `minor` / `major`) (`.github/workflows/release.yml`)

Déclenchement manuel depuis l'onglet **Actions ▸ Release & Publication Docker Hub ▸ Run workflow** :

- Choisissez le niveau de montée de version : **`patch`**, **`minor`** ou **`major`** (option `dry_run` disponible pour simuler sans rien écrire).
- Le workflow vérifie la qualité, les tests unitaires et les smoke tests Docker avant de :
  1. Incrémenter la version dans `package.json` / `package-lock.json` et créer le tag annoté `vX.Y.Z` ;
  2. Publier la **GitHub Release `vX.Y.Z`** avec notes de version auto-générées ;
  3. Construire et publier les variantes multi-arch (`amd64` + `arm64`) sur `willdonn/open-finance` avec les tags **`X.Y.Z`**, **`X.Y`**, **`X`** *(pour `>= 1.0.0`)*, **`latest`** et leurs équivalents **`assistant-*`**, puis synchroniser la description Docker Hub depuis `README.md`.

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
| `import-excel [fichier.xlsx] [--dry-run]` | Importe un ou plusieurs fichiers Excel (idempotent). |
| `import-maybe [--dry-run]` | Import ponctuel depuis Maybe Finance (`MAYBE_API_URL` / `MAYBE_API_KEY` dans `data/.env`). |
| `migrate-personal [--dry-run]` | Reprise par lot depuis `data/personal-catalog.json` (voir [personal-catalog.example.json](personal-catalog.example.json)) et `data/import/`. |
| `checks` | Relance les contrôles de cohérence (« Santé des données »). |
| `report [--month AAAA-MM]` | Génère le rapport mensuel HTML. |
| `backup [--passphrase …] [--to dossier]` | Crée une sauvegarde chiffrée `.ofbak`. |
| `restore <archive.ofbak> [--passphrase …]` | Déchiffre et restaure une sauvegarde `.ofbak`. |
| `export-json` / `import-json` | Export et réimport complet au format JSON. |
| `seed-demo` | Remplit un jeu de démonstration générique (aucune donnée personnelle). |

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
