---
name: of-commit
description: Rédiger un message de commit conforme aux conventions du projet (français, Conventional Commits + gitmoji).
---

# Commit Open Finance

1. Lancer `npm run typecheck` et `npm run check` avant de commiter.
2. Vérifier `git status` : ne jamais commiter `data/`, `.env`, `.ofbak` ou des fichiers temporaires.
3. Format obligatoire du message de commit :
   `<type>(<scope>): <gitmoji> <description en français à l'impératif>`
   - `feat` ✨ · `fix` 🐛 · `refactor` ♻️ · `perf` ⚡️ · `test` ✅ · `docs` 📝 · `style` 🎨 · `chore` 🔧 · `build` 📦️ · `ci` 👷
   - Exemple : `feat(budget): ✨ ajoute le budget type par défaut pour les mois futurs`
4. Ne jamais écrire de message de commit en anglais ni omettre le gitmoji.
