#!/usr/bin/env bash
set -euo pipefail

# Test d'intégration d'une image Docker Open Finance :
# démarre un conteneur isolé, vérifie l'exécution non-root, les migrations SQLite,
# le rendu SSR, les endpoints API clés et l'export CSV complet.

IMAGE="${1:?Usage: $0 <image:tag>}"
PORT="${2:-13000}"
NAME="open-finance-smoke-$$"

cleanup() {
	local code=$?
	if [[ "$code" -ne 0 ]]; then
		echo "=== Logs du conteneur ${NAME} ==="
		docker logs "${NAME}" || true
	fi
	docker rm -f "${NAME}" >/dev/null 2>&1 || true
	exit "$code"
}
trap cleanup EXIT

echo "→ Vérification utilisateur non-root sur ${IMAGE}…"
UID_OUT="$(docker run --rm --entrypoint id "${IMAGE}" -u)"
if [[ "${UID_OUT}" = "0" ]]; then
	echo "✗ L'image ne doit pas tourner en root (UID=${UID_OUT})" >&2
	exit 1
fi
echo "✓ UID non-root confirmé (${UID_OUT})"

echo "→ Démarrage du conteneur ${NAME} sur 127.0.0.1:${PORT}…"
docker run -d \
	--name "${NAME}" \
	-p "127.0.0.1:${PORT}:3000" \
	--tmpfs /data:rw,uid=1001,gid=1001 \
	--tmpfs /backups:rw,uid=1001,gid=1001 \
	--tmpfs /models:rw,uid=1001,gid=1001 \
	-e SCHEDULER_ENABLED=false \
	"${IMAGE}" >/dev/null

echo "→ Attente de disponibilité de /api/profile…"
READY=0
for _ in $(seq 1 45); do
	if curl -fsS "http://127.0.0.1:${PORT}/api/profile" >/dev/null 2>&1; then
		READY=1
		break
	fi
	sleep 1
done

if [[ "${READY}" -ne 1 ]]; then
	echo "✗ Le serveur n'a pas répondu dans les 45 secondes." >&2
	exit 1
fi
echo "✓ /api/profile répond (200)"

echo "→ Vérification SSR (GET /)…"
curl -fsS "http://127.0.0.1:${PORT}/" | grep -qi "Open Finance"
echo "✓ Page d'accueil servie"

echo "→ Vérification /api/metrics/overview…"
curl -fsS "http://127.0.0.1:${PORT}/api/metrics/overview" | grep -q '"netWorth"'
echo "✓ /api/metrics/overview valide"

echo "→ Vérification des catégories par défaut (/api/categories)…"
curl -fsS "http://127.0.0.1:${PORT}/api/categories" | grep -q "Téléphonie"
echo "✓ Catégories par défaut initialisées"

echo "→ Vérification de l'export CSV complet (/api/export/csv)…"
curl -fsS "http://127.0.0.1:${PORT}/api/export/csv" | grep -q '\[SECTION:profil\]'
echo "✓ Export CSV fonctionnel"

echo "→ Vérification de la CLI embarquée (node /app/cli.cjs checks)…"
docker exec "${NAME}" node /app/cli.cjs checks
echo "✓ CLI embarquée fonctionnelle"

echo "✓ Tous les tests smoke Docker ont réussi pour ${IMAGE}."
