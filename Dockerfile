# syntax=docker/dockerfile:1.7

# Open Finance — Dockerfile multi-stage & multi-target optimisé
# Cibles disponibles :
#   - `app`       : image légère sans Ollama (~220 Mo, usage manuel ou Ollama externe)
#   - `assistant` : image tout-en-un avec Ollama embarqué (Next.js standalone + Ollama)

ARG NODE_VERSION=22-bookworm-slim
ARG OLLAMA_IMAGE=ollama/ollama:latest

# ─── Étape 0 : binaire et bibliothèques Ollama (tiré uniquement pour `--target assistant`) ───
FROM ${OLLAMA_IMAGE} AS ollama

# ─── Étape 1 : dépendances verrouillées (--ignore-scripts) + compilation native ciblée ───
FROM node:${NODE_VERSION} AS deps
WORKDIR /app

RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
	--mount=type=cache,target=/var/lib/apt/lists,sharing=locked \
	apt-get update && apt-get install -y --no-install-recommends python3 make g++

COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm \
	npm ci --ignore-scripts --no-audit --no-fund \
	&& npm rebuild better-sqlite3 esbuild

# ─── Étape 2 : build Next.js standalone + bundle autonome de la CLI ───
FROM node:${NODE_VERSION} AS builder
WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production

COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build \
	&& rm -rf /app/.next/cache \
	&& node -e "require('esbuild').buildSync({entryPoints:['scripts/cli.ts'],bundle:true,platform:'node',format:'cjs',conditions:['react-server'],external:['better-sqlite3','drizzle-orm','exceljs','luxon','zod','tar','ollama','node-cron'],outfile:'/app/cli.cjs'})"

# ─── Étape 3 : base d'exécution minimale, sans compilateurs ni install global, non-root ───
FROM node:${NODE_VERSION} AS runtime-base
WORKDIR /app

ARG APP_VERSION=0.0.0
ARG VCS_REF=unknown

LABEL org.opencontainers.image.title="Open Finance" \
	org.opencontainers.image.description="Tableau de bord de finances personnelles auto-hébergé (Next.js, SQLite, budget, patrimoine, CSV, assistant local)." \
	org.opencontainers.image.licenses="MIT" \
	org.opencontainers.image.version="${APP_VERSION}" \
	org.opencontainers.image.revision="${VCS_REF}"

RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
	--mount=type=cache,target=/var/lib/apt/lists,sharing=locked \
	apt-get update && apt-get install -y --no-install-recommends ca-certificates tini

# Utilisateur dédié non-root (UID/GID 1001) + répertoires de persistance
RUN groupadd --gid 1001 openfinance \
	&& useradd --uid 1001 --gid 1001 --shell /usr/sbin/nologin --create-home openfinance \
	&& mkdir -p /data /backups /models \
	&& chown -R openfinance:openfinance /app /data /backups /models

ENV NODE_ENV=production \
	NEXT_TELEMETRY_DISABLED=1 \
	HOSTNAME=0.0.0.0 \
	PORT=3000 \
	DATA_DIR=/data \
	BACKUP_DIR=/backups \
	TZ=Europe/Paris

# Serveur standalone Next.js + migrations Drizzle + CLI pré-compilée (aucune source brute ni tsx)
COPY --from=builder --chown=openfinance:openfinance /app/.next/standalone ./
COPY --from=builder --chown=openfinance:openfinance /app/.next/static ./.next/static
COPY --from=builder --chown=openfinance:openfinance /app/public ./public
COPY --from=builder --chown=openfinance:openfinance /app/drizzle ./drizzle
COPY --from=builder --chown=openfinance:openfinance /app/cli.cjs ./cli.cjs

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
	CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/profile').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

# ─── Cible 1 : `app` (image légère sans Ollama, cible par défaut recommandée) ───
FROM runtime-base AS app

LABEL org.opencontainers.image.title="Open Finance" \
	org.opencontainers.image.description="Open Finance (image légère sans Ollama embarqué ; fonctionne en autonome ou avec un Ollama externe)."

ENV OLLAMA_HOST=http://host.docker.internal:11434 \
	OLLAMA_MODEL=qwen2.5:7b

VOLUME ["/data", "/backups"]
USER openfinance

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "server.js"]

# ─── Cible 2 : `assistant` (image tout-en-un : Open Finance + Ollama embarqué) ───
FROM runtime-base AS assistant

LABEL org.opencontainers.image.title="Open Finance Assistant" \
	org.opencontainers.image.description="Open Finance tout-en-un avec Ollama embarqué pour l'assistant financier local."

# Binaire Ollama et bibliothèques de calcul CPU/GPU
COPY --from=ollama /bin/ollama /usr/local/bin/ollama
COPY --from=ollama /usr/lib/ollama /usr/lib/ollama
COPY --chown=openfinance:openfinance docker/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN sed -i 's/\r$//' /usr/local/bin/entrypoint.sh && chmod 755 /usr/local/bin/entrypoint.sh

ENV OLLAMA_HOST=http://127.0.0.1:11434 \
	OLLAMA_MODEL=qwen2.5:7b \
	OLLAMA_MODELS=/models \
	OLLAMA_AUTO_PULL=false

VOLUME ["/data", "/backups", "/models"]
USER openfinance

ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/entrypoint.sh"]
