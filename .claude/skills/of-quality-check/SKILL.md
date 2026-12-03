---
name: of-quality-check
description: Exécuter l'ensemble des vérifications qualité obligatoires avant de commiter ou de rendre la main.
---

# Vérifications qualité avant commit

Exécuter dans l'ordre et corriger toute erreur :

1. `npm run typecheck` (`tsc --noEmit`) — zéro erreur TypeScript.
2. `npm run check` (`node checks/run-all.ts`) — parité fr/en, zéro texte en dur dans le JSX, respect du sens des dépendances, ESLint sans erreur ni avertissement.
3. `npm test` — tous les tests Vitest des calculs financiers au vert.
4. Vérifier `git status` afin qu'aucun fichier personnel (`data/`, `.env`, `*.ofbak`) ne soit suivi par git.
