# Conventions TypeScript

- Mode strict (`strict: true`, `noUncheckedIndexedAccess: true`) : zéro `any`, zéro `@ts-ignore`.
- Vocabulaire métier déclaré en tableaux `as const` + types dérivés dans `src/core/interfaces/finance.ts` (jamais d'`enum` TypeScript).
- Contrats d'API (`*Dto`) centralisés dans `src/core/interfaces/api.ts` avec champs `readonly`.
- Identifiants de code en anglais ; documentation, commentaires JSDoc et messages utilisateur en français.
- Utiliser les alias de chemin (`@core/*`, `@features/*`, `@ui/*`, `@server/*`, `@config`, `@theme`, `@app/*`).
- Formatter selon `.prettierrc` (tabulations, guillemets simples, largeur 100, `bracketSpacing: false`).
