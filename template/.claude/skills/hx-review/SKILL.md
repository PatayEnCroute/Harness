---
name: hx-review
description: Fait relire un changement par des sous-agents indépendants (conformité à la spec, qualité et architecture, sécurité si pertinent), vérifie chaque constat pour écarter les faux positifs, puis consolide ; si l'indice de confiance est sous le seuil mais atteignable, corrige et fait relire en boucle avant la livraison automatique. À utiliser après hx-verify et avant de livrer, à la demande sur une branche, ou avec --pr pour publier la revue d'une PR en commentaire (livraison automatique).
argument-hint: "[branche de base, par défaut main] | --pr <numéro>"
---

# hx-review : relecture indépendante

Celui qui a écrit le code ne le juge pas. Les relecteurs n'ont pas ton contexte : c'est voulu.

## Étapes

Avec `--pr <numéro>` : suis la section « Revue d'une PR », plus bas.

1. **Périmètre** : base = `$ARGUMENTS`, sinon `default_branch` de `.copier-answers.yml`, sinon `main`. Lance `git diff <base>...HEAD --stat` et identifie le change OpenSpec concerné.
2. **En parallèle**, après avoir ajouté au journal de revue la ligne du tour (voir ci-dessous) :
   - `hx-spec-reviewer`, si un change OpenSpec est concerné ;
   - `hx-code-reviewer`, toujours ;
   - `hx-security-reviewer`, si le diff touche des entrées externes, l'authentification, des données personnelles, des secrets, des dépendances, la CI ou l'infrastructure.
3. **Filtre** : les trois relecteurs emploient la même échelle (`bloquant`, `important`, `mineur`). Pour chaque constat bloquant ou important, va lire la ligne citée et confirme-le toi-même. Un test qui ne pourrait pas échouer se confirme en appliquant la mutation citée, test lancé, puis code restauré (`git diff -- <fichier muté>` vide). Écarte ce que tu ne peux pas confirmer, avec une raison d'une ligne. Chaque constat, écarté compris, devient une ligne du journal de revue, avec sa suite.
4. **Corrige** les constats bloquants et importants confirmés, en TDD (`hx-tdd`), puis relance `hx-verify`. Un important dont la correction sortirait du change (autre feature, refonte) n'est pas corrigé : il rejoint les mineurs proposés, marqué `important`, avec sa raison.
5. **Mineurs** : ne les corrige pas sans l'accord de l'utilisateur, et ne lui pose pas la question en cours de run. Liste-les dans le rapport, qui se termine par la question. Tant qu'elle n'a pas de réponse, pas d'archive ni de livraison, même si l'utilisateur a demandé la PR d'avance : un correctif commité après l'archive l'empêche d'être le dernier commit. Exceptions : la boucle de correction (ci-dessous) les applique quand `hx confidence` le demande ; la réponse de l'utilisateur les fait appliquer (« Corrections après le rapport ») ; la livraison automatique publie ceux qui restent dans la revue de la PR.

### Journal de revue

`openspec/changes/<change>/review.jsonl`, une ligne JSON par tour de relecture puis une par constat, commité avec le rapport. Tu juges les constats ; `hx review-record` les compte : ne tiens aucun compteur de tête.

```jsonl
{"round":1,"head":"<git rev-parse HEAD au lancement des relecteurs>"}
{"round":1,"severity":"bloquant","where":"src/a.js:42","what":"<constat>","outcome":"corrigé"}
{"round":1,"severity":"important","where":"src/b.js:9","what":"<constat>","outcome":"reporté","reason":"<pourquoi hors du change>"}
{"round":1,"severity":"mineur","where":"src/c.js:3","what":"<constat>","outcome":"proposé"}
```

`outcome` : `corrigé` (étape 4, après la relecture du tour), `appliqué` (avant une relecture : mineur, ou important reporté repris dans la boucle), `proposé` (mineur non appliqué), `reporté` (important hors du change, avec `reason`), `écarté` (non confirmé, avec `reason`). Quand la suite d'un constat change (mineur appliqué, reporté finalement corrigé), modifie sa ligne : un constat garde une seule ligne.

## Rapport de fin de run

C'est le dernier message du run : l'utilisateur doit pouvoir décider en quelques minutes, sans relire la conversation.

Si un change OpenSpec est concerné, le rapport survit aussi à la session :

1. Écris-le dans `openspec/changes/<change>/run-report.md` (remplacé à chaque run). `/hx-ship` le relit, `hx status` en affiche le verdict. Ses **hypothèses** viennent du journal `run-log.md` (toutes ses lignes « Hypothèse »), plus celles de la revue : jamais de mémoire, un compactage a pu effacer la conversation.
2. **Mesures** : `node .harness/hx.mjs review-record <change>` compte les constats du journal de revue dans les `x-review-*` de `.openspec.yaml` (lus par `hx stats`, `hx confidence` et `hx review-delta`), et affiche les sections « Revue » et « Mineurs proposés » du rapport : recopie-les. Ajoute toi-même `x-run-assumptions: <n>`, les hypothèses à confirmer, toutes tâches confondues (un entier, 0 compris).
3. **Livraison** : `node .harness/hx.mjs confidence <change>`. Recopie sa sortie dans la section « Livraison » du rapport. Revue non indépendante (sans sous-agents, voir `hx-implement`) : livraison par l'utilisateur, quel que soit le score.
4. Commite le rapport, `review.jsonl` et `.openspec.yaml` : `<change> : rapport de fin de run`.
5. **Sortie 0** (livraison automatique) : enchaîne `/hx-ship <change>` sans rendre la main. **Sortie 1 avec `Suite : corriger`** : boucle de correction, ci-dessous. **Sinon** : le rapport est ton dernier message, suivi de la question « Livraison » (ci-dessous) ; avec `tours de correction épuisés`, c'est la question de fin de boucle, posée de la même façon (ci-dessous).

```markdown
## <change> : Prêt à livrer | Bloqué : <raison en une ligne>

Piste X · branche <branche> · tâches N/N · <n> commits

### Vérification
hx check : <vert, ou étapes rouges> · trace : <scénarios couverts>

### Hypothèses à confirmer
- <choix que la spec ne tranchait pas> → <option retenue> (<fichier>)

### Revue
| Gravité | Fichier:ligne | Constat | Suite (corrigé, proposé, écarté et pourquoi) |
|---|---|---|---|

### Mineurs proposés (non appliqués)
- …

### Boucle de correction
| Tour | Relu jusqu'à | Mineurs appliqués | Constats confirmés · corrigés | Score |
|---|---|---|---|---|
| 1 | <sha> | — | <n> · <n> | <score> |

### Livraison
<sortie de hx confidence : score, seuil, plafond, exclusions, pénalités, suite>

### Prochaine étape
Un clic sur la question « Livraison » ; ou ce qu'il faut trancher ; ou « boucle de correction : tour <n> » ; ou « livraison automatique : /hx-ship lancé »
```

Les sections vides restent, avec « Aucune » : une absence de constat est aussi une information.

### Question « Livraison »

Rapport « Prêt à livrer », sans livraison automatique : la décision sur les mineurs et la livraison tiennent en **un seul clic**. Juste après le rapport, pose la question avec l'outil AskUserQuestion, en-tête exactement `Livraison` (le hook `PostToolUse` lit la réponse ; un choix qui dit « livrer » autorise une fois `/hx-ship`, lancé par toi). Question : « <change> : que fait-on ? Livrer confirme les hypothèses du rapport. (Autre : lesquels appliquer, ou ce qu'il faut reprendre) ». Options, la recommandée en premier :

| Situation | Options |
|---|---|
| Mineurs proposés | « Appliquer les mineurs et livrer (Recommandé) » · « Livrer sans les mineurs » · « Ne pas livrer maintenant » |
| Aucun mineur | « Livrer (Recommandé) » · « Ne pas livrer maintenant » |

Suite selon la réponse :

- **« … livrer »** : mineurs retenus, s'il y en a : un tour de « Corrections après le rapport » (ci-dessous), pour que les mesures suivent le code. Puis lance `/hx-ship <change>` sans rendre la main.
- **Réponse libre** (« applique 1 et 3 ») : fais ce qu'elle demande (« Corrections après le rapport »), puis repose la question, avec les seules options « Livrer (Recommandé) » et « Ne pas livrer maintenant ».
- **« Ne pas livrer maintenant »** : rends la main. Plus tard, un message « livre <change> » de l'utilisateur vaut décision de livrer (hook `UserPromptSubmit`) : lance `/hx-ship <change>`, qui demande d'abord la décision sur les mineurs s'il en reste.

Sans l'outil AskUserQuestion (session sans interface), pose la même question en texte : l'utilisateur répond par message (« livre-le », « applique le mineur et livre », `/hx-ship <change>`), que le hook `UserPromptSubmit` consigne comme un clic.

Rapport « Bloqué » : pas de question « Livraison ». Termine par ce qu'il faut trancher, en choix cliquables quand les options sont connues.

## Boucle de correction

Quand `hx confidence` affiche `Suite : corriger` : le score est sous le seuil, mais son plafond l'atteint. La boucle efface les pénalités corrigeables, mineurs non appliqués et corrections pas encore relues, pour livrer sans l'utilisateur. Hypothèses et dépendances restent à lui. Toujours sans rendre la main.

Un tour :

1. **Mineurs** : applique chaque mineur du rapport, un commit par mineur (`<change> : mineur, <constat>`), en TDD s'il touche un comportement. Sa ligne du journal passe à `appliqué`. Garde-le `proposé`, avec sa raison, s'il sort des fichiers du change, touche le harness, la CI ou les specs principales, ou contredit la spec.
2. `hx-verify`.
3. **Relecture neuve** : étapes 2 et 3 du début, avec des sous-agents neufs, sur le seul diff depuis le dernier commit relu (`head` du dernier tour du journal) : `git diff <relu>..HEAD -- . ':!openspec/changes/<change>'`. Ne leur donne ni le rapport ni les constats précédents. La ligne du nouveau tour porte le commit relu.
4. **Corrige** les bloquants et importants confirmés (étape 4 du début), puis `hx-verify`. Les constats du tour rejoignent le journal ; les nouveaux mineurs, le rapport.
5. **Mesures** : `node .harness/hx.mjs review-record <change>`.
6. **Rapport** : réécris `run-report.md` (ligne ajoutée à « Boucle de correction », revue et mineurs à jour), relance `hx confidence`, commite rapport, journal et mesures (`<change> : rapport de fin de run, tour <n>`), et suis sa sortie (étape 5 ci-dessus).

La boucle s'arrête quand `hx confidence` ne dit plus `Suite : corriger` : score au seuil, plafond hors d'atteinte, `ship.max_rounds` tours de correction faits après la première revue (3 par défaut), ou exclusion apparue. Un `hx-verify` qui reste rouge après 3 tentatives : rapport `Bloqué`, et tu rends la main.

**Tours épuisés, score toujours sous le seuil** : après le rapport, pose la question « Livraison » (même outil, même en-tête) avec ce texte et ces options, puis attends.

> Score <score>/100 sous le seuil <seuil> après <n> tours de correction (pénalités restantes : <liste>). Que fait-on ?
> « Livrer quand même » · « Un tour de plus » · « Je reprends la main »

« Livrer quand même » : `/hx-ship <change>`. « Un tour de plus » : « Corrections après le rapport », ci-dessous.

- **Un compteur suit les constats, jamais l'inverse** : chaque constat écarté garde sa raison dans le tableau de revue. Écarter pour faire monter le score fausse la livraison.
- Aucun test affaibli, désactivé ou supprimé pour corriger.

## Corrections après le rapport

Mineurs retenus par l'utilisateur, important reporté finalement corrigé, hypothèse confirmée : le score ne remonte que si les mesures suivent le code. `hx confidence` refuse un score figé : un commit de code postérieur au dernier commit de `.openspec.yaml` l'exclut (« mesures antérieures au code »).

Fais un tour de la boucle de correction, livraison automatique ou non, et même `ship.max_rounds` atteint :

- étape 1 avec les seuls mineurs retenus, et les importants reportés que l'utilisateur fait corriger ;
- la relecture neuve (étape 3) est ce qui efface la pénalité : un correctif non relu reste compté dans `x-review-unreviewed` ;
- un important reporté que l'utilisateur fait corriger passe à `appliqué` dans le journal ; étape 5, en plus : `x-run-assumptions` − hypothèses confirmées par l'utilisateur ;
- étape 6 : rapport réécrit, `hx confidence` relancé, commit.

## Revue d'une PR (`--pr <numéro>`)

Lancée par `/hx-ship` en livraison automatique, une fois la CI verte, ou à la demande. Personne n'a lu le rapport de fin de run : ce commentaire est ce que le relecteur humain lira en premier.

1. **Périmètre** : la PR doit être la branche courante (`gh pr view <numéro> --json number,headRefName,baseRefName,url`), sinon arrête-toi. Puis `node .harness/hx.mjs review-delta <change>` : le run a déjà relu son code, seul ce qui a été posé après se relit.
   - `rien` (archive, rapport, base reprise) : aucun relecteur. Le commentaire reprend la revue du run.
   - `delta` (correctifs de CI, corrections non relues) : les relecteurs relisent ces seuls commits (la commande donne le diff), avec les scénarios du change.
   - `complet` (pas de relecture du run consignée, revue à la demande) : les relecteurs relisent `git diff <baseRefName>...HEAD`.
2. **Relecteurs et filtre** : étapes 2 et 3 ci-dessus, avec des sous-agents neufs. Ne leur donne ni le rapport de fin de run ni ses constats : la revue du run ne doit pas orienter celle-ci.
3. **Rien n'est corrigé** : la PR est publiée, un correctif passe par l'utilisateur (« Correctif après l'archive » de `/hx-ship`).
4. **Commentaire** : écris-le dans un fichier temporaire hors du dépôt, au format ci-dessous, puis `gh pr comment <numéro> --body-file <fichier>`.
5. **Rends** à `/hx-ship` le nombre de bloquants confirmés.

```markdown
## Revue automatique · <change>

> **<✅ Prête pour relecture humaine | ⛔ Changements demandés : N bloquant(s)>**
> <une phrase : ce que la PR fait, et le point qui mérite le plus l'œil du relecteur>

| Confiance | Piste | Tâches | `hx check` | Trace | Revue |
|---|---|---|---|---|---|
| <score>/100 (seuil <seuil>) | M | N/N | vert | X/Y scénarios | run jusqu'à `<sha>` · <rien de neuf, ou n commits relus après, ou PR relue en entier> · spec · code · sécurité <si lancé> |

### Constats sur la PR
Constats de la revue du run encore ouverts, puis ceux de la relecture de la PR (`delta` ou `complet`).

| # | Gravité | Fichier:ligne | Constat | Correction proposée |
|---|---|---|---|---|
| 1 | 🔴 bloquant | `src/x.ts:42` | … | … |
| 2 | 🟠 important | … | … | … |
| 3 | 🟡 mineur | … | … | … |

### À confirmer par le relecteur
- **Hypothèse** <choix que la spec ne tranchait pas> → <option retenue> (`<fichier>`)
- **Mineur du run, non appliqué** <constat> (`<fichier:ligne>`)

### Historique du run
<n> tours de revue · <n> constats corrigés pendant le run · <n> mineurs appliqués · <n> écartés · pénalités de confiance : <liste, ou aucune>

<details><summary>Constats écartés (<n>)</summary>

- `<fichier:ligne>` <constat> : <raison d'une ligne>

</details>

---
<sub>Relecteurs indépendants du harness, constats confirmés ligne à ligne. Ne remplace pas l'approbation humaine. Corriger : « Correctif après l'archive » de /hx-ship.</sub>
```

Une section sans contenu garde son titre avec « Aucun ». Tableau des constats trié par gravité ; pas de constat sans ligne précise.
