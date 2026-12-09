# Débrider le harness : ce que l'article change

> Analyse de « [Unhobbling agent harnesses](https://claude.dev/blog/unhobbling-agent-harnesses/) » (Anthropic, Lance Martin, 08/12/2026), confrontée au template et aux grilles `prompt-audit` et `harness-audit` du skill `claude-api` que l'article cite. Rédigée le 08/12/2026.

## Verdict

**La méthode est déjà la bonne ; trois décisions restées ouvertes basculent.** L'article dit ce que le harness applique depuis P8 : chaque composant compense une faiblesse du modèle, on le mesure, on le retire quand il ne sert plus ([P9](../elagage.md)). Mais il chiffre trois anti-patterns que le harness porte encore, il contredit une rule par son exemple même, et il révèle un biais dans nos evals. Rien n'est retiré sans A/B : l'article l'exige autant que P9.

```mermaid
flowchart LR
  A["Article<br/>4 familles d'anti-patterns"] --> B{"Le harness"}
  B -->|déjà aligné| K["Garder<br/>P9 · P12 · P13 · gardes déterministes · portes humaines"]
  B -->|écart| E["6 actions<br/>toutes mesurées avant retrait"]
  B -->|biais| V["Evals : noter le résultat,<br/>pas la conformité au processus"]
  V --> E
```

---

## Ce que dit l'article

| Famille | Anti-pattern | Mesure publiée (benchmark support, Opus 5.5) |
|---|---|---|
| **Combler un manque disparu** | Rituels de vérification (« revérifie ») | +23 % de coût, précision égale |
| | Relecteur à chaque étape | +89 % de coût, précision égale |
| | Échafaudages de raisonnement (`<brainstorm>`, outil « think ») | inutiles ; « écris ton raisonnement » peut être refusé sur Opus 5.5 |
| **Dire comment résoudre** | Processus fixe, règles d'ordre | Claude Code a retiré 80 % de son prompt système sans perte |
| | Outils étroits | plafond pour un modèle capable ; préférer shell, SQL |
| | Délégation obligatoire à des rôles fixes | +55 % de coût, recherches faites en double |
| **Cacher les ressources** | Budget de tokens sous-dimensionné | 41 % de tickets finis contre 100 % |
| | Pas d'horloge | travail commencé qu'il ne peut finir, ou arrêt avant de vérifier |
| | Amplificateurs (IMPORTANT, MUST, « sois très prudent ») | +11 % de coût ; régler `effort` à la place |

**Ce qu'il garde** : vérifier le travail **fini** contre des critères clairs, renvoyer les échecs précis, limiter les relances, garder les approbations humaines et les limites dures, garder un outil étroit qui pose une frontière. Pour un run sans surveillance : un outil pour **signaler** un environnement cassé.

---

## Déjà aligné

| L'article recommande | Le harness |
|---|---|
| Mesurer avant et après, score **et** coût | `evals/run.sh --without`, coût et tokens par exécution, [journal d'élagage](../elagage.md#journal) |
| Retirer ce que la plateforme fait | P13 ; changelog de Claude Code relu à chaque revue |
| Vérifier le travail fini, de façon déterministe | `hx check`, hook `Stop`, CI `hx-check`, `hx confidence` calculé en code |
| Nommer les arrêts à éviter, garder les approbations | « Ne rends pas la main » + liste fermée d'arrêts (`hx-implement`) ; porte de cadrage et livraison gardées |
| Limiter les relances | 3 tours par tâche, `ship.max_rounds` |
| Déléguer quand ça paie, pas par principe | `hx-explorer` « si l'impact n'est pas évident » ; `hx-security-reviewer` conditionnel |

---

## Écarts

| # | Anti-pattern de l'article | Où dans le harness | Ce qu'on sait déjà | Action | Priorité |
|---|---|---|---|---|---|
| 1 | Relecteur à chaque étape + délégation obligatoire | `hx-implement` : un `hx-implementer` **et** un `hx-spec-reviewer` par tâche ([SKILL.md:24-32](../../template/.claude/skills/hx-implement/SKILL.md)) | A/B Opus du 07/11 : 10/10 avec et sans `hx-implement`, coût ×2,2 ; déjà « candidat au repli » | A/B sur un change de 5 tâches liées : boucle unique, délégation seulement pour une tâche lourde ou parallélisable, **une** revue finale (`hx-review`). Signal de réouverture de [sous-agents 2026-10](sous-agents-2026-10.md) atteint par les chiffres de l'article | **Fait** le 09/12/2026 (Sonnet) |
| 2 | Relecture redondante | `hx-review --pr` relance tous les relecteurs sur un diff déjà relu par la boucle ([SKILL.md:130](../../template/.claude/skills/hx-review/SKILL.md)) | Seul le delta (base reprise, correctifs CI, archive) est neuf | Relire `git diff <dernier relu>..HEAD` ; le commentaire reprend les constats du run | **Fait** le 09/12/2026 (`hx review-delta`) |
| 3 | Comptes que le modèle doit tenir | `x-review-*` tenus à la main sur plusieurs tours ([SKILL.md:30-37](../../template/.claude/skills/hx-review/SKILL.md)) ; une bonne part des 13,7 ko de `hx-review` | `hx confidence` calcule déjà le score en code (P12) | Faire calculer les compteurs par `hx` depuis un fichier de constats structuré ; le modèle ne juge que les constats | **Fait** le 09/12/2026 (`hx review-record`) |
| 4 | Règle qui a servi d'exemple à l'article | [`comments.md`](../../template/.claude/rules/comments.md) : « par défaut, aucun » + liste fermée. Claude Code a remplacé exactement cette règle par « s'aligner sur la densité de commentaires, le nommage et l'idiome du code voisin » | Eval `ship-minors` : l'agent écarte le mineur « JSDoc qui paraphrase », il ne suit pas la règle | Garder le vrai apport (un commentaire faux est un bug, bloquant en revue) ; remplacer le défaut par « suivre le code voisin ». A/B sur un projet riche en docstrings | **Fait** le 09/12/2026 : 20/20 avec l'une ou l'autre règle (Sonnet) |
| 5 | Rituels et amplificateurs | « **Loi :** » dans `hx-verify`, `hx-tdd`, `hx-debug` ; tables « Pièges » (Pensée / Réalité) dans 7 skills ; « Un rapport sans preuve est incomplet », « N'écris jamais "devrait fonctionner" » | La preuve est déjà exigée par le code : `hx check`, hook `Stop`, `hx confidence` | Énoncer le critère une fois, sans majuscules ni tables anti-rationalisation ; si le travail paraît superficiel, monter `effort` avant d'ajouter du texte | **Fait** le 09/12/2026 : 20/20 avec et sans (Sonnet) |
| 6 | Limites invisibles, pas de canal de signalement | Evals : `EVAL_TIMEOUT` 1200 s et `--max-turns 80` jamais montrés à l'agent ([run.sh:34-35](../../evals/run.sh)) ; aucun outil pour dire « l'environnement est cassé » | Deux campagnes du 07/11 invalidées après coup par l'environnement (`EnterWorktree` impossible en `claude -p`, refus de permission) | Ajouter `hx incident` (une ligne JSON par signalement, sans secret), montré à la session suivante et enregistré par les evals. Limites **non montrées** : garde-fous jamais atteints (4 min au plus sur 258 exécutions, pour 20 min), et Desktop n'en a pas | **Fait** le 08/12/2026 |

---

## Le biais des evals

L'article mesure le **résultat** (ticket résolu) et le coût. Plusieurs de nos notations mesurent la **conformité au processus** du harness : test écrit avant le code dans le transcript (`tdd-s`), tâches cochées (`implement-m`), change OpenSpec créé. Retirer un skill fait alors échouer l'eval par construction, même si le code rendu est aussi bon.

| Eval | Échec « sans le skill » | Nature |
|---|---|---|
| `tdd-s` sans `hx-tdd` (2/10, Sonnet) | change OpenSpec créé pour un petit correctif | processus |
| `implement-m` sans `hx-implement` (0/10, Sonnet) | tâches non cochées ; en fait piège `EnterWorktree` | environnement |
| `implement-m` (Opus, prompt corrigé) | 10/10 avec et sans | résultat : égalité |

**Action** (faite le 08/12/2026, [`evals/README.md`](../../evals/README.md)) : marquer chaque assertion des correcteurs `résultat` ou `processus`. Une décision d'élagage se prend sur le résultat et le coût. Une assertion de processus ne compte que si le processus est une exigence de l'utilisateur : porte de cadrage, archive en dernier commit, trace `@scenario`. Ajouter un bras « sans le skill, `effort` plus haut » : l'article recommande d'essayer l'effort avant l'instruction.

---

## Ce qu'on garde, même si la grille le signale

| Composant | Pourquoi |
|---|---|
| Porte de cadrage, question « Livraison », garde de `/hx-ship` | Approbations humaines voulues (« keep required approvals ») |
| `hx check`, `trace`, hook `Stop`, CI | Contrôles déterministes du travail fini |
| `hx-security-reviewer` | Contrôle de sécurité : jamais retiré par les grilles |
| Revue finale indépendante (`hx-review`) | Vérification unique du travail fini, comme l'évaluateur final du harness « game-maker » |
| Contrat `hx run` au lieu de l'outil de la stack | Outil étroit qui pose une frontière (permissions, autres harness) |
| `run-log.md`, reprise après compactage | Faits que le modèle ne peut pas retrouver seul (P14), eval `resume-run` 10/10 |

---

## Ordre proposé

1. **Evals d'abord** (écarts 6 et biais) : sans elles, les A/B suivants mesurent le processus ou l'environnement.
2. **Écart 1**, le plus coûteux : A/B sur un change de 5 tâches liées, Sonnet et Opus, `--runs 10`. **Fait** le 09/12/2026 : boucle unique 10/10 à 0,75 $ contre 9/10 à 1,52 $ (Sonnet), adoptée ([journal](../elagage.md#journal)). Opus reste à mesurer (`--variant sous-agent-par-tache`).
3. **Écarts 2 à 5**, un par un, chacun avec sa mesure dans le [journal](../elagage.md#journal). **Faits** le 09/12/2026. Restent à mesurer sur Opus : écarts 1 (`--variant sous-agent-par-tache`) et 4 (`--variant commentaires-aucun`).
4. Relancer la grille à chaque nouveau modèle : `/doctor prompt-audit` dans Claude Code sur le template, `/claude-api harness-audit` sur `evals/` et les hooks.

## Sources

- Anthropic, [Unhobbling agent harnesses](https://claude.dev/blog/unhobbling-agent-harnesses/), Lance Martin, 08/12/2026
- Skill `claude-api` de Claude Code, grilles `prompt-audit` et `harness-audit` (version 2.1.339)
- Mesures du harness : [`elagage.md`](../elagage.md#journal), [`evals/results/`](../../evals/results/)
