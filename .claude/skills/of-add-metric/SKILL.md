---
name: of-add-metric
description: Ajouter un nouvel indicateur financier pur dans src/core/metrics/, l'exposer dans les services et l'API.
---

# Ajouter un indicateur financier

> Règle non négociable : **le LLM ne calcule jamais**. Tout chiffre vient de `src/core/metrics/`.

1. **Formule pure** : implémenter la fonction dans `src/core/metrics/<module>.ts` (aucun accès base, réseau, `node:fs` ni `Date.now()` ; montants en centimes, taux en décimal, commentaire JSDoc en français au-dessus de la fonction).
2. **Test unitaire** : ajouter au moins un cas de test calculé à la main dans `src/core/metrics/<module>.test.ts` et lancer `npm test`.
3. **Contrat DTO** : ajouter les champs `readonly` dans `src/core/interfaces/api.ts`.
4. **Service** : brancher la fonction dans `src/server/services/analytics.ts` à partir de `FinanceData`.
5. **Route & UI** : exposer l'indicateur via `app/api/metrics/[name]/route.ts`, le consommer côté page avec `useMetric<TDto>()` et formater les valeurs via `useCurrency()`.
6. **Vérification** : `npm run typecheck`, `npm run check`, `npm test`.
