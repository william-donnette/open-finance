---
name: of-add-advisor-tool
description: Exposer un nouvel outil à l'assistant local Ollama pour qu'il consulte ou modifie des données validées sans calculer lui-même.
---

# Ajouter un outil à l'assistant

1. **Service métier** : s'assurer que la lecture ou l'écriture passe par `src/server/services/` et que tout calcul vient de `src/core/metrics/`.
2. **Définition de l'outil** : dans `src/server/advisor/tools.ts`, déclarer le nom, la description en français, le schéma Zod des arguments et le handler qui appelle le service (validation Zod systématique ; en cas d'erreur, renvoyer l'erreur structurée au modèle).
3. **Modes autorisés** : rattacher l'outil au(x) mode(s) pertinent(s) (`conseiller`, `objectifs`).
4. **Libellé UI** : ajouter la clé `advisor.tools.<nom_outil>` dans `public/locales/fr/common.json` et `public/locales/en/common.json` pour l'affichage dans `ChatMessageBubble`.
5. **Vérification** : `npm run typecheck` et `npm run check`.
