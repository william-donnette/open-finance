# Composants (`src/ui/` et `src/features/`)

- `src/ui/` contient uniquement des composants génériques Ant Design réutilisables, sans couplage à une feature ni au serveur.
- `src/features/<domaine>/` est découpé en `pages/`, `components/` et `hooks/`. Une feature n'importe jamais `@server/` ni `@app/`.
- Montants toujours stockés en centimes entiers et formatés exclusivement via `useCurrency()`.
- Graphiques : utiliser `@ui/time-series-chart` (chargé en `dynamic(..., {ssr: false})`) avec la palette fixe `CHART_SERIES` de `@theme` (3 séries max par graphique).
- Couleurs d'état (`STATUS_COLORS`) toujours accompagnées d'une icône et d'un libellé.
- Tous les fichiers sont nommés en `kebab-case` (exception : hooks `useXxx.ts` dans `hooks/`).
