#!/bin/sh
# Prépare l'accès à distance d'Open Finance sur un serveur Linux : sh setup.sh
# Demande le nom de domaine et le premier compte, génère .env (secrets compris), démarre les services et crée le compte.
# Ne touche à rien d'existant : relancez-le seulement pour une première installation.
set -eu

cd "$(dirname "$0")"

if [ -f .env ]; then
	echo "Déjà configuré (.env présent). Ajoutez des comptes avec : docker compose exec -T open-finance node /app/cli.cjs user-create <identifiant>" >&2
	exit 1
fi
for tool in docker openssl; do
	command -v "$tool" >/dev/null 2>&1 || { echo "$tool est requis." >&2; exit 1; }
done

printf "Nom de domaine d'Open Finance (ex. finance.exemple.fr) : "
read -r OPEN_FINANCE_DOMAIN
printf 'Adresse e-mail pour les certificats HTTPS : '
read -r ACME_EMAIL
printf 'Identifiant du premier compte : '
read -r USERNAME
case "$USERNAME" in
	''|*[!a-z0-9._-]*) echo "Identifiant : lettres minuscules, chiffres, point, tiret ou souligné uniquement." >&2; exit 1 ;;
esac
stty -echo 2>/dev/null || true
printf 'Mot de passe (12 caractères minimum) : '
read -r PASSWORD
printf '\n'
stty echo 2>/dev/null || true
if [ "${#PASSWORD}" -lt 12 ]; then
	echo 'Mot de passe trop court.' >&2
	exit 1
fi

umask 077
AUTH_SECRET=$(openssl rand -base64 48 | tr -d '\n')
BACKUP_PASSPHRASE=$(openssl rand -base64 32 | tr -d '\n')

cat > .env <<EOF
OPEN_FINANCE_DOMAIN=${OPEN_FINANCE_DOMAIN}
ACME_EMAIL=${ACME_EMAIL}
OLLAMA_MODEL=qwen3:4b
TZ=Europe/Paris
AUTH_SECRET=${AUTH_SECRET}
BACKUP_PASSPHRASE=${BACKUP_PASSPHRASE}
EOF

echo '→ Démarrage des services…'
docker compose up -d

echo '→ Création du compte…'
# Le mot de passe passe par l'entrée standard : il n'apparaît ni dans les arguments ni dans l'historique
for attempt in 1 2 3 4 5 6 7 8 9 10; do
	if printf '%s' "$PASSWORD" | docker compose exec -T open-finance node /app/cli.cjs user-create "$USERNAME"; then
		break
	fi
	[ "$attempt" = 10 ] && { echo 'Création du compte impossible : relancez la commande ci-dessus à la main.' >&2; exit 1; }
	sleep 3
done

echo
echo "✓ Open Finance est prêt."
echo "  1. Faites pointer ${OPEN_FINANCE_DOMAIN} vers l'adresse IP de ce serveur (enregistrements DNS A/AAAA)."
echo "  2. Ouvrez https://${OPEN_FINANCE_DOMAIN}, connectez-vous et enregistrez votre double authentification."
echo "  3. Téléchargez le modèle de l'assistant : docker compose exec ollama ollama pull qwen3:4b"
echo
echo 'Phrase de passe des sauvegardes (notez-la hors du serveur, elle est aussi dans .env) :'
echo "  ${BACKUP_PASSPHRASE}"
