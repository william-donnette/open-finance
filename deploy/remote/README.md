# Open Finance à distance, en multi-comptes avec double authentification

Ce dossier installe Open Finance sur **votre propre serveur** (VPS loué, NAS, mini-PC) pour y accéder depuis n'importe où, en HTTPS. L'application fonctionne en **mode multi-comptes** (`AUTH_ENABLED=true`) :

- chaque personne a **son propre compte** : base de données, documents, rapports et sauvegardes séparés ;
- la connexion demande un **mot de passe**, **puis** un code d'une application d'authentification (Aegis, 2FAS, Google Authenticator, 1Password, Bitwarden…) ;
- la double authentification est **obligatoire** : tant qu'elle n'est pas enregistrée, aucune donnée n'est accessible.

Vos données restent sur votre serveur : personne d'autre, ni l'auteur du projet ni un service tiers, n'y a accès.

```
Internet ──HTTPS──▶ Caddy ──▶ Open Finance (connexion + double authentification) ──▶ Assistant local (Ollama)
```

## Ce qu'il vous faut

- **Un serveur Linux avec Docker** installé ([guide officiel](https://docs.docker.com/engine/install/)) :
  - 2 Go de mémoire suffisent sans l'assistant ;
  - 8 Go si vous voulez l'assistant (modèle `qwen3:4b`), qui sera lent sans carte graphique.
- **Un nom de domaine** dont vous gérez les enregistrements DNS, par exemple `finance.exemple.fr`.
- **Les ports 80 et 443 ouverts** sur le serveur. Ce sont les seuls à ouvrir.

## Installation

1. **DNS** : créez un enregistrement `A` (et `AAAA` en IPv6) qui fait pointer `finance.exemple.fr` vers l'adresse IP du serveur.
2. **Récupérez le projet** sur le serveur, puis entrez dans ce dossier :

   ```bash
   git clone https://github.com/william-donnette/open-finance.git
   cd open-finance/deploy/remote
   ```

3. **Lancez la préparation** :

   ```bash
   sh setup.sh
   ```

   Le script demande le nom de domaine, une adresse e-mail (pour les certificats HTTPS), l'identifiant et le mot de passe du premier compte. Il :
   - génère le fichier `.env`, avec le secret des sessions et la phrase de passe des sauvegardes ;
   - démarre les services ;
   - crée le compte.

   Il affiche aussi la **phrase de passe des sauvegardes**. Notez-la en dehors du serveur.

4. **Téléchargez le modèle de l'assistant** (facultatif, environ 2,6 Go) :

   ```bash
   docker compose exec ollama ollama pull qwen3:4b
   ```

## Première connexion : enregistrer le second facteur

1. Ouvrez `https://finance.exemple.fr`, puis entrez votre identifiant et votre mot de passe.
2. L'application demande d'activer la double authentification : confirmez votre mot de passe, puis scannez le QR code avec votre application d'authentification.
3. **Conservez les 10 codes de secours** affichés, par exemple dans un gestionnaire de mots de passe ou sur papier. Chacun remplace une fois l'application si vous perdez votre téléphone.
4. Saisissez le premier code affiché par l'application. C'est terminé : chaque connexion demandera désormais le mot de passe **et** le code.

## Ajouter des comptes

Les comptes sont créés par l'administrateur du serveur (aucune inscription libre). Le mot de passe passe par l'entrée standard, jamais en argument :

```bash
printf '%s' 'mot-de-passe-de-12-caracteres-ou-plus' | docker compose exec -T open-finance node /app/cli.cjs user-create bob
```

Chaque nouvel utilisateur enregistre sa double authentification à sa première connexion.

## Ce qui protège votre installation

- **Double authentification obligatoire** avant toute donnée, y compris pour l'API : sans session complète, chaque requête reçoit un refus.
- **Comptes isolés** : chaque compte a sa propre base SQLite et ses propres dossiers. Une requête sans compte identifié est refusée, au lieu de retomber sur un compte par défaut.
- **Limites de tentatives** par adresse IP : 5 mots de passe et 10 codes par 5 minutes. Après 5 codes faux, le second facteur du compte est en plus bloqué 30 minutes.
- **Sessions courtes** : 12 heures au plus. Changer de mot de passe ou de codes de secours demande une connexion de moins de 15 minutes.
- **HTTPS forcé** (HSTS), avec des certificats renouvelés automatiquement.
- **Aucun port interne exposé** : seul Caddy écoute sur Internet. Open Finance refuse en plus toute requête qui ne porte pas votre nom de domaine, et toute écriture venant d'un autre site.
- **Serveur MCP fermé à distance** (bloqué par Caddy) : une clé d'API ne passe pas par la double authentification. Pour l'utiliser, connectez-vous au serveur par SSH ou par un VPN.

Côté serveur, suivez aussi les règles habituelles :
- connexion SSH par clé uniquement ;
- pare-feu limité aux ports 22, 80 et 443 (par exemple `ufw allow 22,80,443/tcp`) ;
- mises à jour automatiques du système.

## Entretien

Toutes les commandes se lancent dans ce dossier.

| Besoin | Commande |
| --- | --- |
| Mettre à jour Open Finance | `docker compose pull && docker compose up -d` |
| Voir les journaux | `docker compose logs -f open-finance` |
| Lister les comptes | `docker compose exec open-finance node /app/cli.cjs user-list` |
| Changer un mot de passe (ferme ses sessions) | `printf '%s' 'nouveau-mot-de-passe' \| docker compose exec -T open-finance node /app/cli.cjs user-set-password bob` |
| Téléphone perdu, plus de codes de secours | `docker compose exec open-finance node /app/cli.cjs user-reset-2fa bob` : la double authentification sera à réenregistrer à la prochaine connexion |
| Commande sur les données d'un compte | ajoutez `--account <identifiant>`, par exemple `node /app/cli.cjs backup --account bob` |
| Tout arrêter | `docker compose down` (les données sont conservées) |

Chaque utilisateur peut aussi changer son mot de passe, régénérer ses codes de secours et déconnecter ses autres appareils dans **Paramètres ▸ Sécurité du compte**.

Les sauvegardes chiffrées quotidiennes de chaque compte sont dans le volume `open_finance_backups`, sous `accounts/<identifiant interne>/`. Copiez-les régulièrement hors du serveur : une sauvegarde qui reste sur la même machine ne protège pas contre la perte du serveur.

## Ne jamais versionner

`setup.sh` crée `.env`, qui contient le secret des sessions et la phrase de passe des sauvegardes. Il est exclu de Git ; ne le copiez jamais dans un dépôt ni dans un message.
