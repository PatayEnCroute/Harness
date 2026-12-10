---
name: hx-tdd
description: Discipline test d'abord (rouge, vert, refactor) avec preuve d'exécution. À utiliser pour tout changement de comportement du code, nouvelle fonctionnalité ou correctif, avant d'écrire le code de production.
---

# hx-tdd : test d'abord, avec preuve

Le code de production suit un test qu'on a vu échouer : écrit après, un test valide ce que le code fait, pas ce qu'il doit faire.

## Cycle, un comportement à la fois

1. **Rouge** : écris le plus petit test qui exprime le comportement. S'il couvre un scénario de spec, tague-le `@scenario <capability>/<scénario>`. Lance `node .harness/hx.mjs run test --file <test>`. Il doit échouer pour la bonne raison : une assertion, pas une erreur d'import ou de syntaxe. S'il passe déjà, il ne prouve rien : comprends pourquoi avant d'écrire du code.
2. **Vert** : écris le minimum de code pour le faire passer. Relance.
3. **Refactor** : simplifie (noms, duplication) ; les tests restent verts. Relance les tests du composant.
4. Comportement suivant.
5. Pour finir : `node .harness/hx.mjs run test` et `node .harness/hx.mjs run lint`.

## Preuve

Dans ta réponse, montre un extrait de la sortie rouge puis de la sortie verte. Sans ces deux sorties, le cycle n'a pas eu lieu.

## Sans changement de comportement

Renommage, déplacement, refactor : pas de nouveau test. Lance les tests du composant **avant** et **après**, et montre les deux sorties vertes. Si aucun test ne couvre le code touché, écris d'abord un test de caractérisation : il passe tout de suite ; montre qu'il peut échouer par une mutation temporaire du code visé, puis restaure-le.

## Exceptions

Seulement avec l'accord explicite de l'utilisateur : prototype jetable (niveau 0), code généré, configuration pure.
