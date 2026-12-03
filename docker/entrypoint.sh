#!/bin/sh
set -eu

# Ollama écoute uniquement sur l'interface locale du conteneur (jamais exposé sur le réseau)
export OLLAMA_HOST="127.0.0.1:11434"
export OLLAMA_MODELS="${OLLAMA_MODELS:-/models}"

mkdir -p "${DATA_DIR:-/data}" "${BACKUP_DIR:-/backups}" "${OLLAMA_MODELS}"

ollama serve >/tmp/ollama.log 2>&1 &
OLLAMA_PID=$!

# Attente courte qu'Ollama réponde (sans bloquer le démarrage de l'application web)
i=0
while [ "$i" -lt 15 ]; do
	if node -e "fetch('http://127.0.0.1:11434/api/tags').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null; then
		break
	fi
	i=$((i + 1))
	sleep 1
done

# Téléchargement automatique optionnel du modèle en arrière-plan
if [ "${OLLAMA_AUTO_PULL:-false}" = "true" ] && [ -n "${OLLAMA_MODEL:-}" ]; then
	ollama pull "${OLLAMA_MODEL}" >/tmp/ollama-pull.log 2>&1 &
fi

cleanup() {
	kill "${APP_PID:-}" 2>/dev/null || true
	kill "${OLLAMA_PID}" 2>/dev/null || true
	wait 2>/dev/null || true
}
trap cleanup INT TERM

export HOSTNAME="${HOSTNAME:-0.0.0.0}"
export PORT="${PORT:-3000}"

node /app/server.js &
APP_PID=$!
wait "${APP_PID}"
