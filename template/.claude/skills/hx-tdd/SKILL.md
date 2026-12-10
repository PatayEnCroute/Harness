---
name: hx-tdd
description: Discipline test d'abord (rouge, vert, refactor) avec preuve d'exécution. À utiliser pour tout changement de comportement du code, nouvelle fonctionnalité ou correctif, avant d'écrire le code de production.
---

# hx-tdd : test d'abord, avec preuve

Le code de production suit un test qu'on a vu échouer : écrit après, un test valide ce que le code fait, pas ce qu'il doit faire.

## Cycle, un comportement à la fois

1. **Rouge** : écris le plus petit test qui exprime le comportement. S'il couvre un scénario de spec, tague-le `@scenario <capability>/<scénario>`. Lance `node .harness/hx.mjs run test --file <test>`. Il doit échouer pour la bonne raison : une assertion, pas une erreur d'import ou de syntaxe. S'il passe déjà, comprends pourquoi avant d'écrire du code ; si le comportement existe déjà, prouve son rouge par une mutation (« Test vert d'emblée »).
2. **Vert** : écris le minimum de code pour le faire passer. Relance.
3. **Refactor** : simplifie (noms, duplication) ; les tests restent verts. Relance les tests du composant.
4. Comportement suivant.
5. Pour finir : `node .harness/hx.mjs run test` et `node .harness/hx.mjs run lint`.

## Preuve

Dans ta réponse, montre un extrait de la sortie rouge (obtenue par mutation pour un test vert d'emblée) puis de la sortie verte. Sans ces deux sorties, le cycle n'a pas eu lieu.

## Sans changement de comportement

Renommage, déplacement, refactor : pas de nouveau test. Lance les tests du composant **avant** et **après**, et montre les deux sorties vertes. Si aucun test ne couvre le code touché, écris d'abord un test de caractérisation : il passe tout de suite, et son rouge se prouve par une mutation (« Test vert d'emblée »).

## Test vert d'emblée

Un test qui passe dès son écriture (comportement codé par une tâche précédente, test de caractérisation, données générées) n'a pas montré qu'il peut échouer. Prouve-le par une mutation temporaire du code visé : ligne retirée, valeur déplacée, deux entrées rendues égales. Montre la sortie rouge, puis restaure le code (`git diff -- <fichier muté>` vide) et relance : vert.

- Une tolérance se teste à ses deux bornes, au pire cas réel.
- Un test d'unicité sur des données générées neutralise d'abord toute source pseudo-aléatoire semée par l'identifiant : sinon deux entrées égales restent différentes, et le test ne peut pas échouer.

## Exceptions

Seulement avec l'accord explicite de l'utilisateur : prototype jetable (niveau 0), code généré, configuration pure.
