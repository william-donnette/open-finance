# syntax=docker/dockerfile:1.7

# Open Finance — Dockerfile multi-stage léger (Next.js standalone + SQLite embarqué + serveur MCP)

ARG NODE_VERSION=22-bookworm-slim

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
	&& node -e "require('esbuild').buildSync({entryPoints:['scripts/cli.ts'],bundle:true,platform:'node',format:'cjs',conditions:['react-server'],external:['better-sqlite3','exceljs','node-cron','pdfjs-dist'],outfile:'/app/cli.cjs'})"

# ─── Étape 3 : image d'exécution minimale, sans compilateurs ni install global, non-root ───
FROM node:${NODE_VERSION} AS app
WORKDIR /app

ARG APP_VERSION=0.0.0
ARG VCS_REF=unknown

LABEL org.opencontainers.image.title="Open Finance" \
	org.opencontainers.image.description="Tableau de bord de finances personnelles auto-hébergé (Next.js, SQLite, budget, patrimoine, CSV, serveur MCP)." \
	org.opencontainers.image.licenses="MIT" \
	org.opencontainers.image.version="${APP_VERSION}" \
	org.opencontainers.image.revision="${VCS_REF}"

RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
	--mount=type=cache,target=/var/lib/apt/lists,sharing=locked \
	apt-get update && apt-get install -y --no-install-recommends ca-certificates tini

# Utilisateur dédié non-root (UID/GID 1001) + répertoires de persistance
RUN groupadd --gid 1001 openfinance \
	&& useradd --uid 1001 --gid 1001 --shell /usr/sbin/nologin --create-home openfinance \
	&& mkdir -p /data /backups \
	&& chown -R openfinance:openfinance /app /data /backups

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
	CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

VOLUME ["/data", "/backups"]
USER openfinance

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "server.js"]
