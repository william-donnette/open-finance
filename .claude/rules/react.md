# Conventions React & Refine

- React 19 + Next.js 16 App Router : directive `'use client';` uniquement sur les pages/composants interactifs.
- Ne jamais appeler `setState` de manière synchrone dans le corps d'un `useEffect` (dériver l'état ou déclencher dans les handlers/callbacks).
- Lecture d'indicateurs calculés via `useMetric<TDto>(path, query)` ; actions métier (synchro, contrôles, rapport, sauvegarde) via `useAction(path, successKey)`.
- Écritures CRUD via `useForm`, `useCreate`, `useUpdate`, `useDelete` de `@refinedev/core` / `@refinedev/antd`.
- Toujours envelopper les pages d'indicateurs avec `@ui/page-state` pour gérer chargement et erreur.
- Toujours fournir un `displayName` ou éviter les fonctions anonymes retournant du JSX dans des helpers (règle `react/display-name`).
