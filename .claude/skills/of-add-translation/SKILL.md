---
name: of-add-translation
description: Ajouter ou modifier des textes d'interface en garantissant la parité stricte fr/en et zéro texte en dur.
---

# Ajouter des traductions

1. Ajouter la clé dans `public/locales/fr/common.json` (français naturel, typographie française : espace avant `:`, `?`, `!`, guillemets `« »`).
2. Ajouter **exactement la même clé** et **exactement les mêmes variables `{{...}}`** dans `public/locales/en/common.json`.
3. Pour les pluriels, fournir systématiquement `<cle>_one` et `<cle>_other` dans les deux langues.
4. Utiliser `translate('cle', {var})` côté composants Refine (ou `t('cle')` dans `resources-provider.tsx`).
5. Vérifier avec `npm run check` (parité fr/en, variables, clés utilisées et détection de textes en dur dans le JSX).
