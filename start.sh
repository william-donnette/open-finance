#!/bin/sh
# Lance Open Finance avec son assistant local (macOS et Linux) : sh start.sh [--demo] [--ollama-natif] [--modele NOM]
#   --demo          charge des données fictives pour découvrir l'application (sans effet si elles sont déjà là)
#   --ollama-natif  utilise l'application Ollama installée sur l'ordinateur (bien plus rapide sur Mac, puce Apple)
#   --modele NOM    modèle de l'assistant (par défaut qwen3:4b, 2,6 Go ; qwen3:8b si 16 Go de mémoire ou plus)
set -eu

cd "$(dirname "$0")"

DEMO=0
NATIVE=0
MODEL="${OLLAMA_MODEL:-qwen3:4b}"
while [ $# -gt 0 ]; do
	case "$1" in
		--demo) DEMO=1 ;;
		--ollama-natif) NATIVE=1 ;;
		--modele) shift; MODEL="${1:?Nom de modèle attendu après --modele}" ;;
		*) echo "Option inconnue : $1" >&2; exit 1 ;;
	esac
	shift
done

if ! command -v docker >/dev/null 2>&1; then
	echo "Docker n'est pas installé : installez Docker Desktop (https://www.docker.com/products/docker-desktop/) puis relancez." >&2
	exit 1
fi
if ! docker info >/dev/null 2>&1; then
	echo "Docker ne répond pas : ouvrez Docker Desktop, attendez qu'il soit démarré, puis relancez." >&2
	exit 1
fi

export OLLAMA_MODEL="$MODEL"
if [ "$NATIVE" = 1 ]; then
	if ! command -v ollama >/dev/null 2>&1; then
		echo "Ollama n'est pas installé : téléchargez-le sur https://ollama.com/download puis relancez." >&2
		exit 1
	fi
	export OPEN_FINANCE_OLLAMA_HOST="http://host.docker.internal:11434"
	echo "→ Téléchargement des images Docker…"
	docker compose pull open-finance
	echo "→ Démarrage d'Open Finance…"
	docker compose up -d --no-build --no-deps open-finance
	echo "→ Modèle de l'assistant $MODEL (téléchargé une seule fois)…"
	ollama pull "$MODEL"
else
	echo "→ Téléchargement des images Docker…"
	docker compose pull open-finance ollama
	echo "→ Démarrage d'Open Finance et de l'assistant…"
	docker compose up -d --no-build open-finance ollama
	echo "→ Modèle de l'assistant $MODEL (téléchargé une seule fois)…"
	until docker compose exec -T ollama ollama list >/dev/null 2>&1; do sleep 2; done
	docker compose exec -T ollama ollama pull "$MODEL"
fi

echo "→ Attente de l'application…"
i=0
until docker compose exec -T open-finance node -e "fetch('http://127.0.0.1:3000/api/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1; do
	i=$((i + 1))
	if [ "$i" -gt 60 ]; then
		echo "L'application ne répond pas. Journal : docker compose logs open-finance" >&2
		exit 1
	fi
	sleep 2
done

if [ "$DEMO" = 1 ]; then
	echo "→ Chargement des données de démonstration…"
	docker compose exec -T open-finance node cli.cjs seed-demo
fi

URL="http://127.0.0.1:3000"
echo "✓ Open Finance est prêt : $URL"
if command -v open >/dev/null 2>&1; then
	open "$URL"
elif command -v xdg-open >/dev/null 2>&1; then
	xdg-open "$URL" >/dev/null 2>&1 || true
fi
