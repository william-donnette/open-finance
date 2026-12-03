# SPEC — POC « Conseiller financier local » (FinPilot, nom provisoire)

> Document destiné à Claude Code. Objectif : un POC fonctionnel en **5 heures**, auto-hébergé, maintenable et facile à faire évoluer.
> Langue de l'interface et de l'assistant : **français**. Devise : **EUR**.

---

## 1. Ce qu'on construit

Une application web locale (utilisable sur téléphone) qui :

1. **Agrège** mes données financières (dans le POC, à partir de mes fichiers Excel et de CSV ; plus tard via l'API de Sure et des connecteurs).
2. **Calcule** les indicateurs classiques : patrimoine net, budget, taux d'épargne, rentabilité par compte, épargne de précaution, indépendance financière.
3. **Suit des objectifs** (acheter une voiture l'an prochain, apport immobilier dans 5 ans, retraite…) et calcule l'effort d'épargne nécessaire.
4. **Propose un assistant conversationnel local (Ollama)** qui joue le rôle de conseiller : il pose des questions pour définir mes objectifs, lit mes chiffres via des outils et me donne des conseils concrets et chiffrés.

### Principe non négociable
**Le LLM ne calcule jamais.** Tous les chiffres sont produits par du code Python testé et exposés à l'assistant via des outils (tool calling). Le LLM interroge, explique, compare et propose. S'il a besoin d'un chiffre, il appelle un outil.

---

## 2. Conventions de code : se baser sur sportup-pro

**Référence principale : le projet `sportup-pro`.** Avant d'écrire du code, lire ses skills (dossier `.claude/skills/` ou équivalent), son `CLAUDE.md` et sa façon de coder (structure des dossiers, nommage, tests, gestion des erreurs, style de commits, outillage de lint et de formatage), puis les appliquer ici. Copier ou adapter ses skills utiles dans ce projet.

En cas de conflit entre sportup-pro et la stack ci-dessous : les **conventions de code** de sportup-pro priment ; pour les **choix techniques** (langage, framework, base), me proposer l'option sportup-pro avec ses avantages et inconvénients avant de changer quoi que ce soit.

## 2 bis. Stack proposée (choisie pour être simple à maintenir et à modifier avec Claude Code)

| Besoin | Choix | Pourquoi |
|---|---|---|
| Langage | Python 3.12 | Même écosystème que woob et pytr (futurs connecteurs) |
| Gestion des dépendances | `uv` | Rapide, un seul `pyproject.toml` |
| Web | FastAPI + Jinja2 + HTMX | Pas de build front, pages rendues côté serveur, faciles à modifier |
| Style | Pico.css (CDN) | Responsive mobile sans effort |
| Graphiques | Chart.js (CDN) | Simple |
| Base | SQLite via SQLModel | Un seul fichier, sauvegarde triviale |
| Lecture Excel | pandas + openpyxl | |
| LLM | Ollama (API HTTP locale `http://ollama:11434`), client `ollama` Python | Gratuit, local |
| Modèle | Un modèle qui gère le tool calling, configurable par variable d'env `OLLAMA_MODEL` (ex. `qwen2.5:14b` ou `llama3.1:8b`, ou plus récent) | Choisir selon la RAM/GPU disponible |
| Tests | pytest | Obligatoires sur les calculs financiers |
| Déploiement | Docker Compose : `app` + `ollama`, **sur mon PC en local** pour le POC (serveur plus tard, sans changement de code) | Une commande pour lancer |
| Mobile | Plus tard : PWA (manifest + service worker minimal), accès via Tailscale | Hors POC, puisque le POC tourne en local |

Règles de code :
- Un module par responsabilité (voir arborescence). Fonctions de calcul **pures** (entrées → sorties, sans accès base) pour être testables.
- Typage partout, docstrings courtes en français.
- Toute valeur configurable (taux, modèle, seuils) dans `config.py` ou en base, jamais en dur dans les templates.
- Un fichier `CLAUDE.md` à la racine qui résume l'architecture et les conventions (à créer en premier).

---

## 3. Arborescence cible

```
finpilot/
├── CLAUDE.md
├── pyproject.toml
├── docker-compose.yml
├── Dockerfile
├── data/
│   ├── finpilot.db            # SQLite (ignoré par git)
│   └── import/                # mes Excel / CSV déposés ici (ignoré par git)
├── app/
│   ├── main.py                # FastAPI, routes
│   ├── config.py
│   ├── db.py                  # moteur SQLModel, session
│   ├── models.py              # tables
│   ├── importers/
│   │   ├── base.py            # interface Importer
│   │   ├── excel_banque.py          # Banque.xlsx (annexe A)
│   │   ├── excel_budget_annuel.py   # Budget_Annuel_2026.xlsx (annexe B)
│   │   ├── maybe.py                 # lecture de la base Maybe Finance
│   │   └── csv_generic.py           # CSV bancaire générique avec mapping de colonnes
│   ├── metrics/               # calculs purs
│   │   ├── budget.py
│   │   ├── savings.py
│   │   ├── yields.py
│   │   ├── networth.py
│   │   ├── fire.py
│   │   └── goals.py
│   ├── advisor/
│   │   ├── tools.py           # outils exposés au LLM (appellent metrics/)
│   │   ├── prompts.py         # prompt système
│   │   └── chat.py            # boucle de conversation avec tool calling
│   ├── checks/                # contrôles de cohérence des données
│   ├── connectors/            # pytr, woob, API… (interface commune)
│   ├── reports/monthly.py     # rapport mensuel (HTML)
│   ├── templates/             # Jinja2 + HTMX
│   └── static/                # manifest.json, sw.js, icônes
└── tests/
    └── test_metrics_*.py
```

---

## 4. Modèle de données (SQLite)

| Table | Champs principaux | Notes |
|---|---|---|
| `institution` | id, nom | LCL, Boursorama, Fortuneo, CIC, Trade Republic, Mutavie, eToro, Uphold, Premièrebrique |
| `asset_class` | id, nom (`comptes_courants`, `livrets`, `assurances_vie`, `actions`, `cryptomonnaies`, `etfs`, `crowdlending`, `crowdfunding`, `bien`), taux_imposition, risque (0–5), rendement_net_espere | Reprend les lignes « Imposition », « Risque », « Rdt/An Net Espéré » de la feuille Patrimoine (voir annexe A) |
| `account` | id, institution_id, asset_class_id, nom, enveloppe (`courant`, `livret`, `pea`, `cto`, `assurance_vie`, `crypto`, `crowdfunding`, `crowdlending`, `bien`), taux_annuel (nullable, pour livrets/fonds euro), actif (bool) | Un compte = une colonne d'établissement dans les feuilles de l'Excel Banque |
| `loan` | id, nom (PPE LCL2, Carrefour, Younited…), mensualite | Crédits |
| `loan_snapshot` | id, loan_id, date, capital_restant | Feuille Crédits |
| `performance_snapshot` | id, asset_class_id ou account_id, mois, gain (peut être négatif) | Colonnes « Intérêts », « Intérêts + Dividendes », « Intérêts + CashBack » de l'Excel : **gain du mois hors versements** |
| `balance_snapshot` | id, account_id, date, valeur | Solde ou valorisation à une date. Sert aussi pour voiture et logement |
| `transaction` | id, account_id, date, montant (signé), libelle, categorie_id, type (`depense`, `revenu`, `virement_interne`, `interet`, `dividende`, `saveback`, `achat_titre`, `vente_titre`, `frais`, `versement`, `retrait`), source_id (unique, anti-doublon) | Montant négatif = sortie |
| `category` | id, nom, groupe (`besoins`, `envies`, `epargne`, `revenus`) | Groupe utilisé pour la répartition 50/30/20 |
| `budget_plan` | id, mois (YYYY-MM), categorie_id, montant_prevu | Budgets prévisionnels des mois futurs |
| `goal` | id, nom, type (`achat`, `immobilier`, `retraite`, `precaution`, `autre`), montant_cible, date_cible, montant_deja_alloue, comptes_alloues (liste d'id), priorite (1–5), rendement_hypothese (taux annuel), statut | Créé par l'assistant ou via formulaire |
| `profile` | âge, revenu_net_mensuel (optionnel, sinon calculé), tolerance_risque (`prudent`, `equilibre`, `dynamique`), age_retraite_vise, taux_retrait_fi (défaut 0,04) | Une seule ligne |
| `chat_message` | id, date, role, contenu, tool_calls (json) | Historique de l'assistant |

---

## 5. Indicateurs à calculer (fonctions pures, testées)

Toutes les fonctions prennent une période et retournent des nombres + le détail.

### Budget et épargne
- **Revenus du mois** = somme des transactions `revenu` (hors virements internes).
- **Dépenses du mois** = somme des `depense` + `frais` (hors virements internes, hors achats de titres).
- **Épargne du mois** = revenus − dépenses.
- **Taux d'épargne** = épargne ÷ revenus.
- **Répartition** besoins / envies / épargne, comparée à la référence 50/30/20 (référence modifiable).
- **Réalisé vs prévu** par catégorie pour le mois en cours, et projection des mois futurs depuis `budget_plan`.
- **Moyennes glissantes** 3 et 12 mois.

### Patrimoine
- **Patrimoine net** à une date = somme des derniers `balance_snapshot` de chaque compte actif.
- **Répartition** par classe, par enveloppe, par établissement.
- **Évolution** mensuelle sur 12 mois.

### Rentabilité par compte (reprend mes Excel)
- **Revenus perçus** sur la période = intérêts + dividendes + saveback (+ plus-values réalisées si dispo).
- **Rendement simple annualisé** = revenus perçus ÷ solde moyen sur la période × (365 ÷ nb de jours).
- **Performance hors versements** (PEA, CTO, assurance-vie) : **XIRR** à partir des flux (`versement` négatifs, `retrait` positifs, valeur finale positive).
- **Comparaison** au taux de référence (ex. livret A, configurable) : gain ou manque à gagner en euros sur 12 mois.
- **Argent qui dort** : solde des comptes courants au-dessus de 1 mois de dépenses, et ce qu'il rapporterait sur un livret.

### Indicateurs repris de mon Excel (à reproduire à l'identique, voir annexe A)
- **Rendement annuel brut moyen par classe** = moyenne des gains mensuels ÷ valeur moyenne × 12 (depuis la date « début investissement sérieux »).
- **Rendement net** = brut × (1 − taux d'imposition de la classe) ; une perte reste une perte (pas d'impôt négatif).
- **Rendement net espéré du portefeuille** = moyenne des rendements espérés par classe pondérée par la valeur moyenne.
- **Score d'allocation par classe** (où placer le prochain euro) : `riskAdj = max(0, rdt / (1+risque)^1,5)` ; `cible = riskAdj / Σ riskAdj` ; `score = max(0, cible − part_actuelle) × riskAdj × (1 − valeur/total) × 1000` ; score 0 si risque = 0. Le plus haut score = classe à renforcer.
- **Patrimoine disponible** = comptes courants + livrets ; **patrimoine brut** = somme des classes ; **patrimoine réel** = brut − dettes (capital restant des crédits).
- **Capacité d'épargne du mois** = entrées + sorties (signées) + remboursements de crédit ; **taux** = capacité ÷ salaire.
- **Prévision du mois suivant** = total du mois + moyenne des variations passées + moyenne des gains passés ; **qualité de prédiction** = écart relatif avec le réel.

### Sécurité et indépendance financière
- **Épargne de précaution** en mois de dépenses = (cash disponible) ÷ dépenses mensuelles moyennes 12 mois. Cible par défaut : 3 à 6 mois.
- **Nombre FI**, deux définitions au choix dans le profil :
  - *règle des 4 %* : dépenses annuelles ÷ taux de retrait (défaut 4 % → × 25) ;
  - *définition de mon Excel* : capital dont le rendement net mensuel égale mon salaire = salaire mensuel ÷ (rendement net annuel ÷ 12).
- **Progression FI** = patrimoine investi (hors résidence principale et voiture) ÷ nombre FI.
- **Années avant FI** : résolution de `FV(r, n, PMT, PV) ≥ nombre FI` avec r = rendement hypothèse, PMT = épargne mensuelle moyenne.

### Objectifs
- **Effort mensuel nécessaire** : `PMT = (cible − PV·(1+r)^n) · r / ((1+r)^n − 1)` avec r mensuel, n mois restants ; si r = 0, `(cible − PV) / n`.
- **Probabilité d'atteinte simplifiée** : comparer l'effort nécessaire à l'épargne mensuelle réellement disponible après les autres objectifs, par ordre de priorité.
- **Support conseillé selon l'horizon** (règle simple, configurable) : < 2 ans → livrets / fonds euro ; 2 à 5 ans → mix prudent ; > 5 ans → part actions possible selon `tolerance_risque`.

Tests attendus : au moins un test par formule avec des valeurs calculées à la main (ex. PMT, XIRR sur 3 flux connus, taux d'épargne, nombre FI).

---

## 6. L'assistant « conseiller » (Ollama)

### Comportement
1. **Premier lancement** : s'il n'y a ni objectifs ni profil, il mène un entretien court, **une question à la fois** : âge, situation, tolérance au risque, puis chaque projet (quoi, combien, quand, priorité). Il enregistre via les outils `save_profile` et `create_goal`.
2. **Ensuite** : il répond à mes questions, et sur demande produit un **bilan** : situation, objectifs, et **3 à 5 actions concrètes et chiffrées** (ex. « Vire 1 800 € du compte courant LCL vers le livret Fortuneo : +54 €/an à 3 % » ; « Pour la voiture de 15 000 € en déc. 2027, mets 1 050 €/mois de côté sur un support sans risque »).
3. Il **cite toujours les chiffres renvoyés par les outils** et dit quand une donnée manque, au lieu de l'inventer.
4. Il termine un conseil important par un rappel court : ce sont des pistes, pas un conseil réglementé ; vérifier la fiscalité selon sa situation.

### Outils exposés (JSON schema pour Ollama `tools`)
| Outil | Rôle |
|---|---|
| `get_overview()` | Patrimoine net, répartition, taux d'épargne 12 mois, épargne de précaution en mois |
| `get_budget(month)` | Réalisé vs prévu par catégorie, répartition 50/30/20 |
| `get_budget_forecast(months_ahead)` | Budgets prévus des prochains mois et solde projeté |
| `get_account_yields(period)` | Rendement simple, XIRR, revenus perçus, comparaison au taux de référence, argent qui dort |
| `get_fi_status()` | Nombre FI, progression, années avant FI |
| `get_data_health()` | Alertes ouvertes sur la qualité des données |
| `list_goals()` | Objectifs et effort mensuel nécessaire pour chacun |
| `create_goal(nom, type, montant_cible, date_cible, priorite, montant_deja_alloue?)` | Crée un objectif |
| `update_goal(id, …)` | Modifie un objectif |
| `simulate_goal(montant_cible, date_cible, versement_mensuel, rendement_annuel)` | Simulation libre |
| `save_profile(…)` | Enregistre le profil |

### Boucle (`advisor/chat.py`)
- Envoie l'historique + prompt système + `tools` à `ollama.chat`.
- Si la réponse contient des `tool_calls` : exécuter, ajouter les résultats (`role: tool`), relancer ; maximum 5 tours.
- Valider les arguments (pydantic) avant exécution ; en cas d'erreur, renvoyer l'erreur au modèle.
- Streaming de la réponse finale vers la page (HTMX SSE ou polling simple).
- `temperature` basse (0,2–0,3) pour des réponses stables.

### Prompt système (base, dans `prompts.py`)
> Tu es un conseiller financier personnel bienveillant et précis, qui parle français. Tu aides l'utilisateur à atteindre ses objectifs (achats, immobilier, retraite, indépendance financière). Règles : 1) n'invente jamais un chiffre, utilise les outils ; 2) pose une seule question à la fois quand il te manque une information ; 3) propose des actions concrètes, chiffrées et datées ; 4) explique brièvement le raisonnement ; 5) signale les risques (liquidité, volatilité, fiscalité) ; 6) rappelle que ce sont des pistes et non un conseil financier réglementé. Date du jour : {date}.

---

## 7. Écrans du POC (mobile d'abord)

1. **Tableau de bord** : patrimoine net + évolution 12 mois (courbe), répartition (anneau), taux d'épargne, épargne de précaution, progression FI.
2. **Budget** : mois courant réalisé vs prévu par catégorie ; onglet « prévisions » pour saisir les budgets des prochains mois.
3. **Comptes et rentabilité** : tableau par compte (solde, rendement simple, XIRR, revenus perçus 12 mois, écart au taux de référence).
4. **Objectifs** : cartes avec barre de progression, effort mensuel nécessaire, statut (en avance / à l'heure / en retard).
5. **Conseiller** : chat.
6. **Import** : dépôt d'un fichier Excel/CSV, aperçu, mapping de colonnes, validation.
7. **Saisie rapide** : nouvelle valorisation pour un compte manuel (Mutavie, Premièrebrique, voiture, logement).

---

## 8. Import des données existantes

Trois sources, dans cet ordre :

1. **`Banque.xlsx`** → `importers/excel_banque.py` : soldes mensuels par compte, gains mensuels, crédits, historique du budget mensuel depuis 2022, paramètres par classe. Structure détaillée en annexe A.
2. **`Budget_Annuel_2026.xlsx`** → `importers/excel_budget_annuel.py` : budget détaillé par catégorie, estimé vs réel, mois futurs prévus. Structure en annexe B.
3. **Maybe Finance** (mon instance : `https://maybefinance.william-donnette.dev/`, auto-hébergée en Docker sur mon serveur) → `importers/maybe.py` : transactions détaillées. Le POC tourne sur mon PC, pas sur le serveur : **reprise ponctuelle par fichier**. Sur le serveur, je fais un dump de la base Maybe (`docker compose exec db pg_dump -Fc -U <user> <base> > maybe.dump`, noms exacts à vérifier dans mon `compose`), je copie `maybe.dump` dans `data/import/`, et `scripts/backfill/backfill_maybe.py` le restaure dans un Postgres temporaire (conteneur éphémère) puis lit les tables `accounts`, `entries`, `transactions`, `categories`, `balances` (schéma à vérifier avant d'écrire les requêtes). Aucune connexion au serveur depuis l'appli. Plus tard, quand l'appli sera sur le serveur : lecture directe ou API de Sure.

Règles communes :
- Lire les **valeurs calculées** des cellules (`openpyxl` avec `data_only=True`), jamais les formules : beaucoup de cellules contiennent des calculs manuels (`=B2+13`, `=-2228.43-934-(77-9.73)`).
- Ignorer les lignes de mois sans valeur (mois futurs vides).
- Les fichiers restent dans `data/import/` et ne sont jamais commités.
- Dédoublonnage par `source_id` = hash(compte, date, montant, libellé).
- Les virements entre mes propres comptes sont marqués `virement_interne` (règle : même montant opposé sur deux de mes comptes à ± 3 jours) pour ne pas fausser budget et épargne.
- Si aucune donnée réelle n'est prête, générer un **jeu de démonstration** réaliste (`scripts/seed_demo.py`) pour tester toutes les pages.

---

## 8 bis. Fiabilité : zéro total saisi à la main

Objectif : supprimer les erreurs du type « une formule Total qui oublie une colonne ». Les Excel ne servent qu'à **reprendre l'historique une seule fois** ; ensuite, plus aucune saisie de solde ni de total.

### Règles
1. **Aucun total n'est stocké** : patrimoine, totaux par classe, taux d'épargne… sont toujours recalculés à partir des données de base (soldes par compte, transactions). Pas de colonne « Total » en base.
2. **Les données viennent des sources automatiques** dès qu'elles existent ; la saisie manuelle est réservée aux comptes sans connecteur (Mutavie, Premièrebrique, voiture, logement) et passe par un formulaire validé (montant positif, date ≤ aujourd'hui, écart > 20 % avec la valeur précédente → demande de confirmation).
3. **Chaque donnée garde sa provenance** : champ `source` (`connecteur:pytr`, `import:banque.xlsx`, `saisie`) et date d'import. On sait toujours d'où vient un chiffre.
4. **Imports idempotents** : relancer un import ne crée jamais de doublon (`source_id` unique).

### Contrôles automatiques (`app/checks/`, lancés après chaque import ou synchro)
| Contrôle | Règle | En cas d'échec |
|---|---|---|
| Cohérence solde / transactions | solde(fin) − solde(début) = somme des transactions du mois, à 1 € près | Alerte sur le compte et le mois |
| Totaux de l'Excel | somme des comptes d'une classe = `Total Enregistré` de l'Excel | Alerte, l'appli garde la somme des comptes |
| Mois manquant | chaque compte actif a un solde pour chaque mois | Alerte « mois manquant » |
| Synchro en retard | dernière synchro d'un connecteur > 3 jours | Alerte, bandeau sur le tableau de bord |
| Valorisation manuelle ancienne | dernière saisie > 3 mois (Mutavie, Premièrebrique), > 12 mois (voiture, logement) | Rappel |
| Doublons | même compte, date, montant et libellé proche | Mise en quarantaine, à valider |
| Virements internes | sortie d'un compte = entrée sur un autre à ± 3 jours | Marqués automatiquement `virement_interne` |
| Valeurs aberrantes | variation mensuelle d'un compte > 50 % sans transaction expliquant l'écart | Alerte |

Une page **« Santé des données »** liste les alertes ouvertes ; le tableau de bord affiche un pastille verte / orange / rouge. L'assistant a un outil `get_data_health()` et doit prévenir quand un conseil repose sur des données douteuses.

### Automatisation de la collecte
- Dans le POC (si le temps le permet, dernière heure) : **un premier connecteur automatique**, de préférence **pytr** (Trade Republic), car il couvre à lui seul compte courant, actions, ETF, crypto et saveback. Lancé chaque nuit par un planificateur dans le conteneur (APScheduler).
- Ensuite, dans l'ordre : woob pour LCL, Boursorama, Fortuneo et CIC (ou open banking si disponible), API eToro et Uphold, puis Sure comme source des transactions.
- Chaque connecteur implémente la même interface : `fetch_accounts()`, `fetch_balances(since)`, `fetch_transactions(since)`, et écrit via les mêmes imports idempotents, suivis des contrôles.
- Identifiants des connecteurs dans un fichier `.env` hors du dépôt (ou un gestionnaire de secrets), jamais en base ni dans le code.

### Reprise de l'historique : ordre de préférence
Pour chaque compte, l'historique est repris **une seule fois**, en prenant la meilleure source disponible :

| Rang | Source | Fiabilité | Remarque |
|---|---|---|---|
| 1 | API officielle (open banking DSP2, API eToro, API Uphold) | Haute | L'historique accessible est souvent limité (en open banking, fréquemment 90 jours, parfois plus selon la banque) : vérifier la profondeur réelle par établissement |
| 2 | Export officiel de l'établissement (CSV, OFX, relevés PDF) | Haute | Couvre en général plusieurs années ; un importeur par format |
| 3 | Connecteur non officiel (pytr, woob) | Moyenne | Pour Trade Republic, seule façon d'avoir l'historique complet en automatique |
| 4 | Mes Excel (`Banque.xlsx`, `Budget_Annuel_2026.xlsx`) | Moyenne | Soldes mensuels et gains, sans transactions détaillées |
| 5 | Saisie manuelle | Basse | Formulaire validé, dernier recours |

Règles :
- **Priorité en cas de recouvrement** : pour un même compte et une même période, la source de rang le plus élevé gagne ; les autres servent de contrôle (écarts signalés dans « Santé des données »). Une valeur manuelle ou issue de l'Excel n'écrase jamais une valeur d'API.
- **Scripts de reprise ponctuels** dans `scripts/backfill/` (un par source : `backfill_excel.py`, `backfill_maybe.py`, `backfill_ofx.py`, `backfill_pytr.py`…), avec :
  - un mode `--dry-run` qui affiche ce qui serait importé et les écarts, sans rien écrire ;
  - un résumé final (lignes créées, ignorées car déjà présentes, en conflit) ;
  - les mêmes imports idempotents que les connecteurs, puis les contrôles.
- **Saisie manuelle de l'historique** : page « Reprise manuelle » où je colle ou saisis des lignes `date ; compte ; solde` (et optionnellement `gain`), avec aperçu et validation avant écriture. Utile pour un compte sans export ni API.
- **Tableau de couverture** sur la page « Santé des données » : pour chaque compte, la période couverte et la source utilisée par période, pour voir d'un coup d'œil les trous à combler.
- L'appli doit fonctionner dès le départ avec les seuls Excel ; les sources de meilleur rang remplacent progressivement les données de l'Excel, sans rien casser.

---

## 9. Plan des 5 heures

| Heure | Livrable | Critère de fin |
|---|---|---|
| 0:00–0:30 | Squelette : `CLAUDE.md`, `pyproject`, FastAPI, SQLModel, Docker Compose (app + ollama), page d'accueil | `docker compose up` affiche la page sur le téléphone |
| 0:30–1:30 | Modèles + import `Banque.xlsx` puis `Budget_Annuel_2026.xlsx` (Maybe si le temps le permet) | La somme des derniers `Total Enregistré` = 5 941,51 € (patrimoine brut de la feuille Patrimoine) |
| 1:30–2:45 | `metrics/` complet + tests pytest | `pytest` vert ; les indicateurs de la feuille Patrimoine recalculés correspondent aux valeurs de l'annexe A (à 1 % près) |
| 2:45–3:30 | Pages tableau de bord, budget, comptes, objectifs | Toutes les pages affichent des chiffres réels ou démo |
| 3:30–4:30 | Assistant : outils, boucle tool calling, page chat, entretien d'objectifs | Je crée un objectif « voiture » en discutant, il apparaît dans la page Objectifs |
| 4:30–5:00 | Contrôles `app/checks/` + page « Santé des données », commandes `backup` / `restore`, README ; connecteur pytr si le temps le permet | Les écarts de totaux de l'Excel apparaissent comme alertes ; README explique installation et usage |

Si le temps manque, couper dans cet ordre : connecteur pytr, PWA et rapport mensuel HTML (reportés), écran d'import (garder l'import en ligne de commande). Ne jamais couper les contrôles de cohérence ni `backup` / `restore`.

---

## 10. Hors périmètre du POC (étapes suivantes)

- Adaptateur **Sure API** (lecture comptes, transactions, soldes) comme source de données principale.
- Connecteurs automatiques restants : woob (LCL, Boursorama, Fortuneo, CIC), API eToro et Uphold (voir 8 bis).
- Cours en temps réel (crypto via WebSocket publics, actions/ETF via yfinance avec cache).
- Classification fine par ISIN (action, ETF, obligation…).
- Rapport mensuel automatique le 1er du mois + notification.
- Authentification forte si exposition Internet (le POC suppose un accès par VPN uniquement).

---

## 10 bis. Portabilité : changer de PC sans rien perdre

Tout ce qui m'appartient vit dans **un seul dossier `data/`** ; le code, lui, est dans le dépôt git. Changer de PC = cloner le dépôt + restaurer une sauvegarde.

| Élément | Emplacement | Sauvegardé ? |
|---|---|---|
| Base SQLite (comptes, soldes, transactions, objectifs, profil, historique du chat) | `data/finpilot.db` | Oui |
| Fichiers importés (Excel, dumps, CSV, OFX) | `data/import/` | Oui |
| Configuration et secrets (identifiants pytr, clés API) | `data/.env` | Oui, **chiffré** |
| Modèles Ollama | volume Docker `ollama` | Non : retéléchargés (`ollama pull`) |
| Code | dépôt git | Via git (GitHub privé ou autre) |

Commandes à fournir (`python -m app.cli …`, aussi accessibles depuis une page « Sauvegarde ») :
- `backup` : crée `finpilot-AAAA-MM-JJ.tar.age`, contenant une copie cohérente de la base (`sqlite3 .backup`, jamais une copie du fichier pendant l'écriture), `data/import/`, `data/.env` et un **export JSON complet** (une liste par entité, avec `schema_version`). Chiffrement par **phrase de passe** (age ou zip AES-256). Destination configurable, par exemple un dossier synchronisé (Nextcloud, Google Drive, OneDrive) ou une clé USB.
- `restore <archive>` : déchiffre, vérifie `schema_version`, applique les migrations si l'archive est plus ancienne, restaure.
- `export-json` / `import-json` : format ouvert, lisible sans l'appli, utile si je change d'outil un jour.
- **Sauvegarde automatique** : une fois par jour au démarrage ou chaque nuit si le PC est allumé, en gardant les 7 dernières quotidiennes et les 12 dernières mensuelles.
- **Test de restauration** : un test pytest qui fait `backup` puis `restore` dans un dossier temporaire et compare les données.

Procédure nouveau PC (à mettre dans le README) : installer Docker → `git clone` → `docker compose up -d` → `python -m app.cli restore <archive>` → `docker compose exec ollama ollama pull $OLLAMA_MODEL`.

Migrations de schéma avec **Alembic** dès le départ, pour qu'une vieille sauvegarde reste restaurable après des évolutions du code.

---

## 11. Sécurité minimale dès le POC

- Aucun identifiant bancaire dans le POC.
- `data/` et `.env` dans `.gitignore`.
- L'application écoute uniquement sur `127.0.0.1` (ports publiés en `127.0.0.1:8000:8000` dans le Compose) ; pas d'accès depuis le réseau ni Internet.
- Ollama n'est pas exposé hors du réseau Docker.
- Sauvegardes toujours chiffrées ; la phrase de passe n'est jamais stockée dans `data/`.

### À faire à côté, sur l'instance Maybe actuellement exposée sur Internet (hors code du POC)
1. Tout de suite : mot de passe long et unique ; activer la double authentification si la version le propose.
2. Mettre un filtre d'accès devant le site (Cloudflare Access, ou Authelia/Authentik derrière le reverse proxy) pour que la page de connexion ne soit pas publique.
3. À terme : retirer l'exposition publique et passer par Tailscale.

---

## 12. Premier message à donner à Claude Code

> Lis `SPEC_POC_conseiller_finances.md`, en particulier la section 2 (base-toi sur les skills et la manière de coder de sportup-pro) et les annexes A et B qui décrivent mes Excel. Résume-moi en quelques lignes les conventions de sportup-pro que tu vas appliquer. Commence par créer `CLAUDE.md` et le squelette (étape 0:00–0:30). Avant d'écrire les imports, vérifie rapidement que la structure des fichiers de `data/import/` correspond aux annexes et signale-moi tout écart. Respecte la règle : le LLM ne calcule jamais, tous les chiffres viennent de `app/metrics/`, avec des tests. Fais des commits à chaque étape du plan.


---

## Annexe A — Structure de `Banque.xlsx`

Fichier de suivi patrimonial, une ligne par mois (date au 1er du mois). 13 feuilles.

### Feuilles de suivi par classe (une ligne par mois)
Format commun : `Date` | une colonne par établissement (solde du mois) | colonne de gain du mois | `Total` (formule) | `Total Enregistré` (valeur réelle saisie).

| Feuille | Colonnes d'établissement | Colonne de gain | Première / dernière ligne |
|---|---|---|---|
| Comptes Courants | LCL, TradeRepublic, Boursorama | `Intérêts + CashBack` | 2023-01 → 2026-10 |
| Livrets | LEP, LDDS, Fortuneo | `Intérêts` | 2023-01 → 2026-10 |
| Assurances Vie | Mutavie | `Intérêts` | 2021-01 → … |
| Actions | TradeRepublic, Fortuneo | `Intérêts + Dividendes` | 2024-03 → 2026-10 |
| Cryptomonnaies | Uphold, TradeRepublic | `Intérêts` | 2024-03 → 2026-10 |
| ETFs | EToro, TradeRepublic, Fortuneo, Trade Non Coté | `Intérêts + Dividendes` | 2023-06 → 2026-10 |
| Crowdlending | October | `Intérêts` | 2023-08 → … |
| Crowdfunding | LaPremiereBrique | `Intérêts` | 2024-02 → … |
| Crédits | PPE LCL2, Carrefour, Younited (capital restant dû) | — | 2023-01 → 2027-06 (mois futurs = projection) |

Points d'attention :
- **La valeur de référence est `Total Enregistré`**, pas `Total` : la formule `Total` oublie parfois des colonnes (ex. Comptes Courants `=SUM(B:C)` n'inclut pas Boursorama ; ETFs `=SUM(B:C)` n'inclut pas Fortuneo ni Trade Non Coté). Importer chaque colonne d'établissement comme `balance_snapshot` de son compte, et `Total Enregistré` comme contrôle de cohérence par classe ; signaler les écarts.
- **La colonne « gain » est le gain du mois hors versements** (intérêts, dividendes, cashback/saveback, variation de cours). Elle peut être négative (ex. ETFs 2023-06 : −0,97). Import → `performance_snapshot`.
- Lignes de mois futurs vides à ignorer ; pour Crédits, les mois futurs sont des projections (marquer `projection=True`).

### Feuille `Patrimoine` (paramètres + synthèse)
Colonnes B→I = 8 classes (Comptes Courants, Livrets, Assurances Vie, Actions, Cryptomonnaies, ETFs, Crowdlending, Crowdfunding).

| Ligne | Contenu | Valeurs actuelles (B→I) |
|---|---|---|
| 2 Imposition | taux d'imposition des gains | 0,30 · 0 · 0,24 · 0,27 · 0,30 · 0,27 · 0,30 · 0,30 |
| 3 Risque | 0 à 5 | 0 · 1 · 1 · 4 · 5 · 3 · 5 · 4 |
| 4 Valeur | dernier `Total Enregistré` | |
| 5 Valeur Moy | moyenne depuis la date de référence | |
| 6 Intérêts/Mois Brut Moy | moyenne des gains mensuels | |
| 7 Intérêts/Mois Net Moy | brut × (1 − imposition), sauf si négatif | |
| 8 Intérêts Totaux | somme des gains | |
| 9 Rdt/An Brut Moy | ligne 6 ÷ ligne 5 × 12 | |
| 10 Rdt/An Net Espéré | hypothèse saisie | 0,01 · 0,03 · 0,01 · 0,09 · 0,14 · 0,05 · 0,075 · 0,084 |
| 11 Quantité | part de la classe dans le patrimoine brut | |
| 12 Score | score d'allocation (formule en section 5) | |

Synthèse (colonne B) : patrimoine disponible (comptes courants + livrets), dettes, investissements, patrimoine brut, patrimoine réel (brut − dettes), rendement brut et net moyens, rendement net espéré pondéré, épargne moyenne, taux d'épargne moyen (épargne ÷ salaire), salaire moyen.

Indépendance (lignes 35-38) : objectif = rendement mensuel égal au salaire ; patrimoine nécessaire = salaire ÷ (rdt net ÷ 12) ; années restantes via `NPER`.

Objectif (lignes 41-46) : patrimoine cible 100 000 € en 5 ans ; épargne nécessaire via `PMT((1+r)^(1/12)−1, années×12, patrimoine actuel, −cible)` ; mois nécessaires au rythme actuel via `NPER`. **Cet objectif doit être importé comme premier `goal`.**

Simulation (lignes 50-70) : projection sur 20 ans de l'épargne seule, avec le rendement moyen observé, et avec le rendement espéré.

Valeurs de contrôle au 2026-10-01 (pour les tests) : patrimoine brut 5 941,51 € (feuille Patrimoine) ; total Bilan 5 954,11 € (le Bilan lit la colonne `Total` et non `Total Enregistré` pour certaines classes, d'où l'écart de 12,60 € : à signaler, pas à reproduire) ; dettes 1 034,02 € ; rdt brut moyen 8,03 % ; rdt net moyen 5,81 % ; rdt net espéré 5,05 %.

### Feuille `Budget` (historique mensuel depuis 2022-01)
`Date` | `Salaire` | `Sorties` (négatif) | `Entrées` | `Encours` = sorties + entrées | `Epargné` (versements vers l'épargne, peut être négatif = retrait) | `Remboursé` (mensualités de crédit, 106,40 €) | `Capacité d'épargne` = encours + épargné + remboursé | `Taux Capacité` = capacité ÷ salaire.
Les cellules contiennent des ajustements manuels : lire les valeurs calculées. Import → un agrégat mensuel (`monthly_summary`) ; pas de transactions détaillées dans ce fichier.

### Feuille `Bilan` (consolidation mensuelle)
Paramètres : B1 date « début investissement sérieux » (2024-05-01), B2 date « début salaire similaire » (2024-12-01), B3 début d'année (2026-01-01). Ces dates bornent les moyennes : les reprendre dans `profile`.
À partir de la ligne 8 : par mois, gain et total de chaque classe, total des gains, total enregistré, taux de gain, `Encours` (variation du total), `Prévision` (total précédent + moyenne des variations + moyenne des gains) et `Qualité de prédiction`.

### Feuille `Prévision`
Patrimoine au 31/12 de 2023 à 2026 (dernier mois disponible), puis extrapolation jusqu'en 2054 avec un taux de croissance qui décroît. À remplacer dans l'appli par une projection plus classique (épargne mensuelle + rendement espéré), en gardant cette méthode comme variante affichable.

---

## Annexe B — Structure de `Budget_Annuel_2026.xlsx`

Modèle de budget mensuel en anglais (issu de Google Sheets : certaines formules `__xludf.DUMMYFUNCTION` ne se recalculent pas dans Excel, lire les valeurs en cache). 12 feuilles mensuelles `JAN` → `DEC` de structure identique + feuilles de synthèse.

### Feuille mensuelle (ex. `JAN`)
| Bloc | Plage | Colonnes | Groupe budget proposé |
|---|---|---|---|
| Income | lignes 21-45 | C description, D jour de paie, G estimé, H réel | revenus |
| Bills (factures fixes) | lignes 13-45 | J payé (booléen), K description, L échéance, O estimé, P réel | besoins |
| Expenses (dépenses variables) | lignes 13-45 | S description, V estimé, W réel | besoins ou envies selon catégorie |
| Debts (crédits) | lignes 13-25 | Z description, AA échéance, AD estimé, AE réel | remboursements |
| Savings (épargne) | lignes 30-45 | Z description, AD estimé, AE réel | épargne |

Totaux : G13:H17 (estimé / réel pour Income, Bills, Expenses, Debts, Savings) ; P6 = solde disponible du mois = revenus − (factures + dépenses + dettes + épargne).

- **Mois passés** : estimé et réel renseignés → import en `budget_plan` (estimé) + agrégats réels par catégorie.
- **Mois futurs** (ex. NOV, DEC) : estimé = réel, ce sont des **prévisions** → import en `budget_plan` uniquement.
- Seules les lignes avec un montant non nul sont importées.

Catégories à traduire en français et à rattacher à un groupe (table de correspondance dans `importers/excel_budget_annuel.py`, modifiable) :
- Bills → besoins : Electricity, Gas, Water, Home insurance, Auto insurance, Health insurance, Mobile, Internet, Housing Costs, Gym memberships (→ envies), Streaming services (→ envies)…
- Expenses : Groceries, Housing Costs, Transportation, Healthcare → besoins ; Clothing, Entertainment, Personal Allowances, Dining Out/Takeout, Electronics, Gifts and Celebrations → envies ; Unexpected Costs → besoins.
- Debts : Auto Loan, Personal Loans, Student Loans…
- Savings : Emergency Fund, Short-term Savings, Long-term Savings, Retirement Savings, Vacation Fund, Home Purchase Fund, Vehicle Purchase Fund, Investment Portfolio… → ces fonds correspondent naturellement à des **objectifs** (`goal`) : proposer de les créer.

### Feuilles de synthèse
- `ANNUAL TOTALS` : totaux par mois et par bloc (lignes 4-9) puis par catégorie ; sert de contrôle (ex. revenus réels cumulés 2026 = 27 624,96 €, solde annuel = −859,24 €).
- `BILLS CALENDAR` : calendrier des échéances (informatif, non importé dans le POC).
- `BALANCE`, `CHARTS`, `Sheet4` : feuilles techniques de graphiques, non importées.

### Recoupement entre les deux fichiers
`Banque.xlsx / Budget` donne un agrégat mensuel depuis 2022 ; `Budget_Annuel_2026.xlsx` donne le détail par catégorie pour 2026. Pour 2026, utiliser le détail du budget annuel et contrôler la cohérence avec l'agrégat (revenus et sorties du mois à ±5 %) ; avant 2026, utiliser l'agrégat seul.
