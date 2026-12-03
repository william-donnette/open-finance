# À voir plus tard — Feuille de route Open Finance

Pistes volontairement hors périmètre du POC actuel, préparées par l'architecture pour être ajoutées sans refonte :

## 1. Image légère `open-finance` (sans Ollama embarqué)

- Aujourd'hui, seule l'image tout-en-un `open-finance-assistant` (Next.js + Ollama intégré) est construite.
- L'interface `LlmProvider` (`src/server/advisor/llm/provider.ts`) est déjà découplée d'Ollama : il suffira d'ajouter un adaptateur fournisseur à clé d'API (OpenAI-compatible, Anthropic, Gemini…) lu depuis `data/.env` et une image Docker légère `open-finance` (sans le binaire Ollama) pour hébergement sur petit serveur/VPS sans GPU ni RAM élevée.

## 2. Connecteurs bancaires & synchronisation automatique

- **Enable Banking (Open Banking DSP2)** : mis en pause pour rester 100 % manuel pour le moment ; les tables `bank_connections` / `account_links` et l'export CSV sont conservés prêts pour une réactivation ultérieure.
- **Trade Republic (`pytr`)** : récupération automatique des positions actions/ETF/crypto, dividendes et saveback.
- **Sure API** : successeur/évolution de Maybe Finance dès stabilisation de l'API publique.
- **API courtiers & crypto** : eToro, Uphold, Kraken/Binance en lecture seule.
- **Import CSV / OFX bancaire générique** : assistant de mapping de colonnes sur la page Import pour les établissements non couverts par Enable Banking.
- **Reprise manuelle par lot** : saisie rapide multi-lignes `date ; compte ; solde` pour reconstituer l'historique d'un compte sans export.

## 3. Devises & valorisation de marché

- **Conversion multi-devises (USD, GBP, CHF → EUR)** : taux de change BCE stockés par date au lieu de la simple alerte « devise non convertie ».
- **Cours en temps réel / fin de journée** : suivi des positions par ISIN (actions, ETF, obligations) et crypto avec cache local.
- **Règles automatiques de catégorisation** : assigner une catégorie aux transactions synchronisées (Enable Banking / Maybe) selon des motifs sur le libellé ou le commerçant.

## 4. Multi-utilisateurs & sécurité exposée

- **Authentification** : si l'application quitte `127.0.0.1` / Tailscale pour être exposée sur un serveur, ajouter une authentification (Passkeys / OIDC / Authelia devant le reverse proxy) et isoler les données par `user_id`.
- **Notifications** : alerte email / ntfy / Push lors de la génération du rapport mensuel ou lorsqu'un consentement Enable Banking arrive à expiration.
- **PWA mobile** : manifeste + icônes + raccourci mobile pour consultation sur téléphone via Tailscale.

## 5. Qualité & tests complémentaires

- Tests d'intégration pour les connecteurs (Enable Banking mocké, Maybe), les imports Excel, la résolution du budget par défaut et le cycle `backup` → `restore`.
- Pipeline CI (GitLab CI) lançant `npm run typecheck`, `npm run check`, `npm test` et `npm run build` à chaque merge request.
