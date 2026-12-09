---
paths:
  - "**/*.ts"
  - "**/*.tsx"
  - "**/*.js"
  - "**/*.jsx"
  - "**/*.mjs"
  - "**/*.vue"
  - "**/*.svelte"
  - "**/*.py"
  - "**/*.cs"
  - "**/*.fs"
  - "**/*.go"
  - "**/*.rs"
  - "**/*.java"
  - "**/*.kt"
  - "**/*.scala"
  - "**/*.rb"
  - "**/*.php"
  - "**/*.swift"
  - "**/*.dart"
---

# Commentaires : comme le code voisin

Écris les commentaires comme le code qui entoure le tien : même densité, même forme de docstring, même langue. Un module où chaque fonction exportée a sa JSDoc reçoit des fonctions documentées de la même façon ; un module sans commentaire n'en reçoit pas. Le voisin, c'est le fichier, puis le dossier de la feature.

Sans voisin (fichier ou module nouveau) : le pourquoi que le code ne dit pas (contrainte externe, contournement, choix contre-intuitif) et le contrat d'une API exportée quand la signature ne suffit pas (préconditions, erreurs, unités).

## Toujours

- Un commentaire qui contredit le code est un bug : **bloquant** en revue (`hx-code-reviewer`).
- Modifier du code, c'est relire ses commentaires (au-dessus, dans la fonction, le docstring) et les mettre à jour ou les supprimer **dans le même diff**.
- Hors du diff, ne nettoie pas les commentaires existants (un sujet par commit) : signale-les.

## Ailleurs que dans un commentaire

| Forme | Où va l'information |
|---|---|
| Code commenté | git |
| TODO, FIXME, HACK | `tasks.md` du change, ou un ticket |
| Historique, narration (« corrigé », « avant on… ») | Message de commit |
| Exigence recopiée de la spec | OpenSpec ; le test porte `@scenario` |
| Directive qui désactive un contrôle | Gardée, avec sa raison : `eslint-disable-next-line <règle> -- <raison>` |
