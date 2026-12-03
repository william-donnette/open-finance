# Calculs financiers purs (`src/core/metrics/`)

- **Principe non négociable** : le LLM ne calcule jamais ; toute formule financière vit dans `src/core/metrics/`.
- Fonctions **100 % pures** : entrées explicites → sorties typées, aucun accès à SQLite, au système de fichiers, au réseau, à `Date.now()` (passer `today` en paramètre) ni à `@server/`.
- Tous les montants sont en **centimes entiers** (`*Cents`), les taux en décimal (`0.04` pour 4 %), les mois au format `YYYY-MM` et les dates au format ISO `YYYY-MM-DD`.
- Aucun total n'est stocké en base : recalculer depuis les soldes par compte et les transactions.
- Documenter chaque formule en français au-dessus de la fonction et accompagner chaque nouvelle formule d'un test unitaire Vitest avec valeurs vérifiées à la main.
