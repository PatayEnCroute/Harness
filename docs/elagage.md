# Revue d'élagage

**Chaque composant compense une faiblesse du modèle.** Quand le modèle progresse, le composant peut devenir inutile, et il coûte alors du contexte et de l'attention pour rien. On mesure donc son apport, et on le retire quand il ne sert plus (principe P9).

---

## Méthode

```mermaid
flowchart LR
  M["1. Mesurer<br/>hx stats · evals A/B"] --> D{"2. Décider"}
  D -->|résultat en baisse<br/>sans le composant| K[Garder]
  D -->|résultat égal,<br/>coût en baisse| R[Retirer]
  D -->|résultat égal,<br/>coût égal| S[Simplifier ou retirer]
  K & R & S --> J["3. Tracer<br/>dans le journal"]
```

| Étape | Comment |
|---|---|
| **Mesurer** | Usage réel : `node .harness/hx.mjs stats` dans un projet. Effet d'un skill : `evals/run.sh --runs 10 <scénario>`, puis la même chose avec `--without <skill>`. |
| **Quand** | À chaque nouvelle génération de modèle, au plus tard chaque trimestre. |
| **Veille** | Relire le changelog de Claude Code : un composant devenu natif se retire (P13). |
| **Tracer** | Chaque retrait ou simplification va dans le [journal](#journal), avec sa mesure (fichier de `evals/results/`, commité). |

> **Pourquoi 10 exécutions ?** En dessous, 90 % et 70 % de réussite ne se distinguent pas.
>
> **Pourquoi le résultat, pas le taux complet ?** Les evals notent à part le résultat (le travail rendu) et le processus (la façon de faire du harness, [`evals/README.md`](../evals/README.md)). Sans un skill, le processus qu'il prescrit échoue par construction : seul le résultat dit si le travail est moins bon. Les décisions du journal antérieures au 08/12/2026 portent sur le taux complet.

---

## Ce que chaque composant compense

### Workflow

| Composant | Faiblesse compensée | Mesure | On retire si… |
|---|---|---|---|
| `hx-triage` | Sur-processer les petits changements, sous-spécifier les gros | evals `tdd-s`, `gate-stops` (résultat), et coût | résultat égal sans lui, à coût égal ou moindre |
| `hx-tdd` | Code avant le test, ou tests qui ne peuvent pas échouer | eval `tdd-s --without hx-tdd` : mutant détecté (résultat) ; evals `tdd-green` et `tdd-green-seed --variant sans-mutation` : tests verts d'emblée qui détectent les mutants (résultat) | résultat égal sans lui |
| `hx-implement` (boucle unique depuis le 09/12/2026) | Run sans rendre la main, sortie de la spec, reprise après compactage | evals `implement-m`, `implement-m5`, `resume-run` (résultat) et coût ; `--variant sous-agent-par-tache` pour comparer à l'ancienne boucle | résultat égal sans lui |
| `hx-verify` + hook `Stop` | « Terminé » déclaré sans preuve | `hx check` vert en fin d'evals | plus aucun échec de `check` sans lui |
| Hook `PostToolUse` | Erreurs de lint accumulées jusqu'à la fin | échecs `lint` en fin de tâche | le lint final passe toujours sans lui |
| Journal de run + reprise après compactage | Hypothèses perdues par un compactage, décisions ignorées d'une tâche à l'autre, reprise à l'aveugle | eval `resume-run` | Claude Code garde l'état du run à travers un compactage sans lui |

### Cadrage

| Composant | Faiblesse compensée | Mesure | On retire si… |
|---|---|---|---|
| Porte de cadrage | Spécifier autre chose que la demande, puis l'implémenter fidèlement | `x-gate-corrections` ; hypothèses du rapport infirmées ; eval `gate-stops` | aucune correction à la porte sur un trimestre |
| Contre-relecture (`hx-architect`) | Cadrage sur-dimensionné, jamais contesté par son auteur | `x-gate-removed` | aucune décision retirée sur un trimestre |
| `hx-architect` + rule `architecture` | Patterns par réflexe | eval `architect` | le modèle reste proportionné sans eux |

### Revue et mémoire

| Composant | Faiblesse compensée | Mesure | On retire si… |
|---|---|---|---|
| `hx-review` + relecteurs | Mal juger son propre travail | `x-review-confirmed` / `x-review-discarded` | < 1 constat confirmé par PR sur un trimestre |
| Boucle de correction (`hx-review`) | Corrections jamais relues, mineurs laissés à l'humain alors qu'ils bloquent la livraison seule | `x-review-rounds` ; constats confirmés aux tours 2 et plus | aucun constat confirmé après le tour 1 sur un trimestre (la boucle ne fait plus qu'appliquer les mineurs) |
| Rule `comments` + relecteur | Commentaires qui paraphrasent le code, puis le contredisent | constats « Commentaires » confirmés | aucun sur un trimestre (le lint reste) |
| `hx-learn` | Leçons d'un incident oubliées au change suivant | même correction demandée deux fois | aucune leçon relue n'a changé une décision sur un trimestre |
| `hx-dream` | Leçons accumulées sans relecture : redites, périmées, noyées | charge avant/après ; leçons réapprises | rien à condenser sur un trimestre (une leçon réapprise = il élague trop) |

### Autres harness

| Composant | Faiblesse compensée | Mesure | On retire si… |
|---|---|---|---|
| Adaptateur d'un harness (`adapters.mjs`, un par harness) | Maintenir à la main les fichiers d'un deuxième outil, qui divergent sans bruit | score du harness dans [`parite.md`](parite.md) ; job CI [`parité des harness`](../.github/workflows/ci.yml) | le harness n'est plus utilisé sur aucun projet (`tools` de `.copier-answers.yml`), ou il lit `.claude/` nativement |
| Garde de livraison dans `hx` (`ship-gate`, archive gardée) | Un harness dont les hooks ne voient pas le lancement d'un skill livre sans décision | scénario « sans décision, ni garde ni archive » de [`parity.test.mjs`](../tests/parity.test.mjs) | tous les harness servis montrent le lancement d'un skill à leurs hooks |
| `hx doctor` par harness | Premier quart d'heure perdu : projet non approuvé, pont de hooks absent, version trop ancienne | avertissements levés après lecture | les harness signalent eux-mêmes ce qui manque |

### À la demande

| Composant | Faiblesse compensée | Mesure | On retire si… |
|---|---|---|---|
| `hx-security-audit` | Rapport gonflé : CVE non vérifiées, injections sans chemin d'entrée | constats confirmés par l'utilisateur | mêmes constats, sans plus de faux positifs, sans lui |
| `hx-explain` | Jargon, justification après coup, bilan complaisant | question de compréhension après l'explication ; conseils appliqués | explications aussi claires et bilan aussi honnête sans lui |

### Toujours gardés

Contrôles déterministes, quasi gratuits et indépendants du modèle, ou outils qui ne compensent aucune faiblesse : **pas de signal de retrait.**

| Composant | Rôle |
|---|---|
| `hx check`, `hx trace`, pistes, archives | Specs et code ne divergent pas |
| `hx worktree` | Deux changes ne se gênent pas dans un même dossier |
| `hx status` | L'utilisateur ne perd pas le fil des runs en cours |
| `hx incident` | Un environnement cassé pendant un run se voit, au lieu d'être contourné ou découvert après coup |
| `hx confidence` + garde de `PreToolUse` | La livraison seule dépend de faits (fichiers, git), pas de l'avis de l'agent qui a codé |
| Version minimale de Claude Code, contrôle du sandbox (`hx doctor`) | Un run autonome ne tourne pas sur une version aux failles connues, ni sans isolation à l'insu de l'utilisateur. Minimum à relever à chaque nouvel avis de sécurité. |
| Hook `Stop` (chemins protégés) | Une protection contournée par Bash (`cd`, script) se voit quand même |
| `hx-setup` | Gain de temps, pas une faiblesse du modèle (eval `setup`) |
| `hx-update` | Gain de temps : mise à jour et conflits sans commande à taper |

---

## Candidats non construits

On n'ajoute un composant que si l'usage en montre le besoin.

| Candidat | Signal qui le justifierait |
|---|---|
| Rollback et migration de données en piste L | Une migration livrée sans plan de retour arrière |
| Revue de performance | Une régression de performance passée en revue |
| Étape docs / CHANGELOG en piste M | Une PR mergée avec une doc utilisateur périmée |

---

## Journal

| Date | Sujet | Résultat | Preuve |
|---|---|---|---|
| 2026-10-18 | Plugin utilisateur | Non construit | Besoin non observé ([ADR-003](adr/003-plugin-utilisateur-non-retenu.md)) |
| 2026-10-18 | Génération multi-outils | Non construite | Un seul outil utilisé ([ADR-002](adr/002-claude-code-seul-standards-gratuits.md)) |
| 2026-10-18 | Ligne de base, 1 exécution | 4/4 evals vertes, ~1,10 $ | **Non archivée** (antérieure à `evals/results/`) |
| 2026-10-18 | Ligne de base `--runs 10`, `claude-sonnet-5-5` | `architect` 10/10 · `implement-m` 10/10 · `setup` 10/10 · `tdd-s` 8/10. 11,74 $ au total. | `evals/results/20261018T2029*`, `…205427*`, `…205546*`, `…2108*` |
| 2026-10-19 | `implement-m` après la porte et le run enchaîné (0df52c3) | 10/10, inchangé. Coût moyen 0,53 $ au lieu de 0,39 $ (+37 %) : `hx-implement` enchaîne désormais verify et review. | [`20261018T235030Z-full.jsonl`](../evals/results/20261018T235030Z-full.jsonl) |
| 2026-10-27 | Repli des sous-agents dans une boucle unique (billet Anthropic du 22/10) | Non mené : 6 agents sur 7 vérifient ou explorent, des usages que le billet garde. Tester la boucle unique de `hx-implement` quand un change de 5 tâches ou plus paraît lent ou cher. | [`sous-agents-2026-10.md`](research/sous-agents-2026-10.md) |
| 2026-11-06 | Études sur l'industrie et le contexte | Nouvelles fonctions gelées jusqu'aux A/B : la valeur des skills qui compensent le modèle n'est pas démontrée face aux modèles forts. Phase P8 du [PLAN](PLAN.md#7-roadmap). | [`harness-industrie-2026-11.md`](research/harness-industrie-2026-11.md) |
| 2026-11-06 | Evals complètes (P8, étape 1) : effort, mode de permission, tokens, pic de contexte | `ship-minors` 0/3 (effort `low` une fois, défaut deux fois, ancien `run.sh` une fois) : régression depuis la garde de livraison du 30/10 (5a01b96), pas un effet de la mesure. Pic de contexte ~56 k tokens. | `evals/results/20261106T1910*`, `…1911*`, `…1912*` |
| 2026-11-07 | `ship-minors`, rouge depuis 5a01b96 (garde de `/hx-ship`) | **9/10**, 0,28 $ en moyenne. Cause : le hook `PreToolUse` refusait « Livre-le » tapé par l'utilisateur, que `CLAUDE.md` présente comme valant la commande, et l'agent contournait `/hx-ship` par Bash. Correctif 37fba94 : le hook `UserPromptSubmit` consigne « livre <change> » comme un clic. Archive hors `/hx-ship` : pas de détection ajoutée (décision utilisateur ; le hook `Stop` signale déjà `openspec/specs/` modifié). Échec restant : l'agent écarte le mineur du scénario, un JSDoc qui paraphrase le code, interdit par `comments.md` : défaut du scénario, pas de la garde. | [`20261107T022757Z-full.jsonl`](../evals/results/20261107T022757Z-full.jsonl) |
| 2026-11-07 | Campagne A/B de P8, étape 2 (`hx-triage`, `hx-tdd`, `hx-implement`), 78 exécutions | Référence en échec sous l'ancienne règle « zéro refus » (`gate-stops` 0/10, `implement-m` 0/8) : refus de permission (`python3 -c` derrière un pipe, boucles `for`, heredoc dans `.openspec.yaml`, `cd … &&`). Sous `acceptEdits` + permissions du template, l'eval est plus stricte que le mode Auto de l'utilisateur. Coûts des fichiers surévalués (plusieurs `result` cumulés additionnés, corrigé dans `metrics.mjs`) : coût réel ≈ 18 $. | `evals/results/20261107T0247*` |
| 2026-11-07 | Même campagne, **renotée sur le travail rendu** (refus comptés à part, sans nouvel appel au modèle) | `tdd-s` : complet **10/10**, sans `hx-triage` 7/10 (code avant le test), sans `hx-tdd` **2/10** (change OpenSpec pour un petit changement). `gate-stops` : complet **10/10**, sans `hx-triage` **0/10** (aucun change proposé). `implement-m` : complet **7/8**, sans `hx-implement` **0/10** (tâches non cochées). `hx-triage` et `hx-tdd` gardés : écarts bien au-delà du bruit (`hx-implement` : voir la correction plus bas). Réserves : trajectoires coupées par des refus ; `--without` retire aussi les lignes qui citent le skill ; hook `PostToolUse`, `ship-minors` et campagne Opus 5.5 non mesurés. | [`20261107T0247Z-renotation.txt`](../evals/results/20261107T0247Z-renotation.txt) |
| 2026-11-07 | Journal de run + reprise après compactage (P8, étape 3), eval `resume-run`, 10 exécutions | **10/10** : vrai `/compact`, tâche 1.2 faite sans refaire 1.1, hypothèse lue dans `run-log.md` citée par le rapport. 8/10 au premier passage : 2 faux négatifs de la notation (hypothèse reformulée « non entiers »), corrigée puis vérifiée sur un contrôle négatif. 1,35 $ par exécution, pic de contexte ~76 k tokens. Réserve : reprise demandée par l'utilisateur ; le compactage automatique sans message n'est couvert que par le test du hook. | [`20261107T031540Z-full.jsonl`](../evals/results/20261107T031540Z-full.jsonl) |
| 2026-11-07 | Sécurité du run autonome (P8, étape 4) : version minimale de Claude Code, sandbox opt-in dans `/hx-setup` | `setup` **3/3** avec la nouvelle étape 13 et les deux contrôles de `hx doctor` (contrôle de non-régression, pas une décision d'élagage). 0,25 $ par exécution. | [`20261107T143123Z-full.jsonl`](../evals/results/20261107T143123Z-full.jsonl) |
| 2026-11-07 | Complément de l'étape 2 : `ship-minors` (Sonnet) et A/B sur `claude-opus-5-5`, 70 exécutions | `ship-minors` **10/10**, 0 refus. Opus : `gate-stops` complet **10/10**, sans `hx-triage` **0/10** → `hx-triage` reste décisif. `tdd-s` complet 6/10, sans `hx-tdd` 0/10 : les 14 échecs créent un change OpenSpec, car `hx-triage` classe M « un comportement nouveau, sans specs » ; Opus applique cette règle, que le scénario (attendu S) contredit. `implement-m` complet 0/10 et sans `hx-implement` 0/10 : **invalide**, Opus crée le worktree puis `EnterWorktree` attend une permission impossible en `claude -p`. `PostToolUse` non mesurable : aucun `lint-file` dans le projet de démo. ≈ 28 $. | `evals/results/20261107T154229Z-full.jsonl`, `20261107T1603*` |
| 2026-11-07 | `implement-m` relancé sur Opus, prompt « ici, dans cette session » | **Avec `hx-implement` 10/10 à 2,14 $, sans 10/10 à 0,99 $** : réussite égale, coût ×2,2. **Correction** : le 0/10 de Sonnet sans `hx-implement` (renotation du même jour) venait du même piège (`EnterWorktree` impossible en `claude -p`, refus avant le code) ; la conclusion « `hx-implement` gardé » ne tient pas. `hx-implement` devient **candidat au repli** (P9 : réussite égale, coût en baisse), à confirmer avant tout retrait : Sonnet avec le prompt corrigé, et un change de 5 tâches liées ou plus (`implement-m` n'en a que 2, indépendantes). La notation ne mesure ni le journal de run ni la revue de conformité par tâche. | `evals/results/20261107T163306Z-full.jsonl`, `20261107T163308Z-without-hx-implement.jsonl` |
| 2026-11-07 | Revue d'élagage de P8 (étape 5) | **Rien n'est retiré** (décision de l'utilisateur) : `hx-implement` (candidat au repli), `hx-tdd` (rôle étroit sur la piste S) et `PostToolUse` (non mesurable) restent. Questions reportées à la prochaine revue. | [PLAN §7](PLAN.md#7-roadmap) |
| 2026-11-10 | Génération multi-outils (Codex, OpenCode, Antigravity, DeepSeek Harness) | **Construite** : un deuxième outil est utilisé, la révision d'ADR-002 est déclenchée. Source unique `.claude/`, fichiers générés par `hx adapters`. À retirer harness par harness s'il n'est plus utilisé. | [ADR-005](adr/005-autres-harness-generes.md), [`parite.md`](parite.md), job CI `parity` |
| 2026-12-08 | Article « Unhobbling agent harnesses » (Anthropic) | **Rien n'est retiré, quatre A/B ouverts** : délégation et relecture par tâche de `hx-implement` (signal de réouverture atteint), relecture complète de `hx-review --pr`, rule `comments` (« par défaut, aucun » est l'exemple que l'article réfute), rituels « Loi » et tables « Pièges ». Avant eux : notation des evals séparée en résultat et processus, limites montrées à l'agent, canal de signalement d'incident. | [`debrider-le-harness-2026-12.md`](research/debrider-le-harness-2026-12.md) |
| 2026-12-08 | Notation des evals séparée en résultat et processus | **Fait** : chaque `grade.sh` a deux sections notées séparément ; l'élagage décide sur le résultat et le coût. Les campagnes antérieures n'ont que le taux complet : les A/B ouverts le même jour se mesurent avec la nouvelle notation. Aucune campagne relancée (pas de mesure nouvelle). | [`evals/README.md`](../evals/README.md), [`tests/evals.test.mjs`](../tests/evals.test.mjs) |
| 2026-12-08 | Canal d'incident (`hx incident`) ; limites des evals | **`hx incident` construit** (écart 6 de l'étude) : deux campagnes du 07/11 avaient été invalidées après coup par l'environnement (`EnterWorktree` impossible en `claude -p`, refus de permission). Les evals enregistrent les signalements. **Limites non montrées à l'agent** : garde-fous jamais atteints (4 min au plus sur 258 exécutions, pour 20 min), les montrer éloignerait les evals de Desktop, qui n'en a pas. Chez l'utilisateur, un incident consigné pendant un run est montré à la session suivante. Signal de retrait : aucun incident signalé sur un trimestre, ni en evals ni dans les projets. | [`debrider-le-harness-2026-12.md`](research/debrider-le-harness-2026-12.md), [`evals/README.md`](../evals/README.md) |
| 2026-12-08 | Eval `implement-m5` (5 tâches liées) | Construite, **pas encore lancée** : c'est la mesure qui manquait pour décider du repli de `hx-implement` (2026-11-07). A/B à mener : avec et sans `hx-implement`, `--runs 10`, Sonnet et Opus. Mutants partiels, pour qu'un test qui importe une aide du module ne compte pas comme détection. Correction : les garde-fous des evals vont jusqu'à 4 min, pas 165 s (`duration_s` n'est pas l'horloge ; `wall_s` enregistré désormais). | [`evals/README.md`](../evals/README.md) |
| 2026-12-09 | Essai `implement-m5`, Sonnet, 1 exécution par bras (vérifie le scénario, ne décide rien) | **`hx-implement` actuel** : réussi, 260 s, 2,87 $ (6 `hx-implementer`, 6 `hx-spec-reviewer`, puis la relecture finale). **Boucle unique** (`--variant boucle-unique`) : réussi 3 fois sur 3, 112 à 117 s, 0,64 à 0,74 $ ; la relecture finale tourne bien (1 `hx-spec-reviewer`, 1 `hx-code-reviewer`). Écart de coût ≈ ×4. Aucun incident, 5 à 8 refus Bash sans effet sur le résultat. Campagne `--runs 10` à mener pour conclure. | `evals/results/20261209T1027*`, `20261209T103154Z-variant-boucle-unique.jsonl` |
| 2026-12-09 | **Campagne `implement-m5`, Sonnet, `--runs 10` par bras** (écart 1 de l'étude) | **`hx-implement` actuel : résultat 9/10**, 1,52 $ en moyenne (15,20 $ au total), 238 s ; 50 `hx-implementer` et 56 `hx-spec-reviewer` lancés. **Boucle unique : résultat 10/10**, 0,75 $ (7,46 $), 113 s ; relecture finale à chaque exécution. Coût −51 %, durée −53 %, résultat égal ou meilleur : **la boucle unique remplit le critère de repli** (P9). L'échec du bras actuel vient d'une consigne ajoutée la veille : un `cat >>` refusé au sous-agent, classé « commande refusée » donc outillage cassé, a arrêté le run (incident bien signalé). Consigne corrigée : un appel refusé se refait avec l'outil dédié ; seul un `hx` impossible sous toutes ses formes est un incident. Réserves : n = 10 ne distingue pas 90 % de 100 % ; Opus non mesuré ; un seul scénario, sur un petit module Node. Décision à l'utilisateur. | `evals/results/20261209T103818Z-full.jsonl`, `20261209T103818Z-variant-boucle-unique.jsonl` |
| 2026-12-09 | **Décision : `hx-implement` passe en boucle unique** (décision de l'utilisateur, sur la campagne Sonnet) | La variante mesurée devient le skill. L'ancienne boucle (un `hx-implementer` et un `hx-spec-reviewer` par tâche) devient la variante d'eval `sous-agent-par-tache`. `hx-implementer` reste pour une tâche lourde ou des tâches parallèles ; `hx-spec-reviewer` sert à la relecture finale. Signal de retour : sur Opus, ou sur un change plus long, résultat en baisse face à `--variant sous-agent-par-tache`. | [`CHANGELOG.md`](../CHANGELOG.md) |
| 2026-12-09 | Écart 2 de l'étude : relecture redondante de `hx-review --pr` | La revue de PR relisait toute la PR avec des sous-agents neufs, alors que le run l'avait relue. Elle ne relit plus que le code posé après la dernière relecture du run (`hx review-delta`, depuis `x-review-head`) : en livraison automatique, souvent rien (archive et rapport), sinon les correctifs de CI. Mesure : tests de `review-delta` (rien, delta après archive et base reprise, repli en revue complète) ; pas d'eval de bout en bout, qui demanderait un dépôt distant et une CI. Signal de retour : un défaut trouvé après merge dans du code que la revue du run avait relu, qu'une relecture complète à la PR aurait vu. | [`debrider-le-harness-2026-12.md`](research/debrider-le-harness-2026-12.md) |
| 2026-12-09 | Écart 3 de l'étude : compteurs de revue tenus par le modèle | Six compteurs `x-review-*` étaient mis à jour à la main à chaque tour de boucle (« ajoutent ceux du tour », « = corrigés de ce tour »…). Ils sont désormais calculés par `hx review-record` depuis le journal `review.jsonl`, où le modèle consigne chaque constat jugé. Mesure : tests de `review-record` (compteurs, réécriture de `.openspec.yaml`, journal invalide refusé) ; scénario `fix-loop` rejoué sans modèle : mêmes compteurs qu'avant. `x-run-assumptions` reste manuel (les hypothèses confirmées par l'utilisateur ne sont dans aucun fichier). Signal de retour : un journal souvent refusé en eval, ou plus coûteux à tenir que les compteurs. | [`debrider-le-harness-2026-12.md`](research/debrider-le-harness-2026-12.md) |
| 2026-12-09 | `fix-loop` sur Sonnet après l'écart 3, 2 exécutions | Réussi 2 fois sur 2 (57 s à 0,43 $, puis 74 s à 0,79 $). La seconde est notée avec le nouveau contrôle : journal de 2 tours, mesures archivées identiques à celles qu'il donne. Les ajouts au journal par `printf >>` ou `sed -i` sont refusés en `acceptEdits` ; l'agent passe par Edit, sans effet sur le résultat. | `evals/results/20261209T133135Z-full.jsonl`, `20261209T133418Z-full.jsonl` |
| 2026-12-09 | **Écart 4 : règle des commentaires, campagne Sonnet `--runs 10`** (`comments-doc`, `comments-sparse`) | Nouvelle règle (« comme le code voisin ») **20/20**, ancienne (« par défaut, aucun », variante `commentaires-aucun`) **20/20** ; coût égal (0,13 à 0,15 $). Sonnet suit le code voisin quelle que soit la règle : JSDoc dans le module documenté, rien dans le module nu. La règle ne change pas le résultat ; la nouvelle est gardée parce qu'elle ne contredit plus ce comportement et ne charge plus de liste fermée. Ce qui reste utile se vérifie ailleurs : contradiction bloquante en revue, formes interdites par le lint. Signal pour aller plus loin (retirer la règle) : même égalité sur Opus. 5,43 $. | `evals/results/20261209T134739Z-full.jsonl`, `20261209T134739Z-variant-commentaires-aucun.jsonl` |
| 2026-12-09 | Écart 5 de l'étude : rituels et amplificateurs | « **Loi :** » (3 skills), tables « Pièges » Pensée / Réalité (7 skills), « N'écris jamais « devrait fonctionner » », « Un rapport sans preuve est incomplet » retirés ; ce qu'ils avaient d'unique est dit une fois, à l'étape concernée. 75 lignes en moins. Mesure : voir la ligne suivante. Si le travail paraît superficiel sans eux, monter `effort` avant de remettre du texte (recommandation de l'article). | [`debrider-le-harness-2026-12.md`](research/debrider-le-harness-2026-12.md) |
| 2026-12-09 | **Écart 5 mesuré, campagne Sonnet `--runs 10`** (`tdd-s`, `gate-stops`) | Sans rituels **20/20**, avec (`--variant rituels`) **20/20**, résultat et processus. Le test vu rouge avant le code (`tdd-s`, processus) tient 10/10 sans « Loi ». Coût égal : `tdd-s` 0,15 $ contre 0,14 $, `gate-stops` 0,26 $ des deux côtés. Les rituels ne changeaient rien au résultat : retrait confirmé. 8,12 $. | `evals/results/20261209T140532Z-full.jsonl`, `20261209T140532Z-variant-rituels.jsonl` |
| 2026-12-10 | Preuve par mutation d'un test vert d'emblée ([#45](https://github.com/PatayEnCroute/Harness/issues/45)), eval `tdd-green`, `--variant sans-mutation` (Sonnet) | **Résultat égal** : 10/10 avec et sans. Sans la règle, chaque fichier de test vérifie déjà le message de l'erreur sur au moins un cas négatif, ce qui suffit à détecter le mutant. Processus 10/10 contre 0/10, par construction. **Coût en hausse** : 1,73 $ contre 1,22 $ (+42 %), 27 s contre 15 s, 22 refus de permission contre 0 (mutations par `sed -i` ou `cp`, refaites avec Edit). Le piège est trop facile pour Sonnet : la règle n'est ni validée ni invalidée. À re-mesurer avec un piège plus fin (unicité sur bruit semé, bornes d'une tolérance) et sur Opus | [`20261210T145220Z-full.jsonl`](../evals/results/20261210T145220Z-full.jsonl), [`20261210T145222Z-variant-sans-mutation.jsonl`](../evals/results/20261210T145222Z-variant-sans-mutation.jsonl) |
| 2026-12-10 | Preuve par mutation ([#45](https://github.com/PatayEnCroute/Harness/issues/45)), eval `tdd-green-seed` : bruit semé par le nom et borne jamais atteinte par le catalogue, `--variant sans-mutation`, Sonnet et Opus | **Sonnet** : résultat 10/10 avec et sans, coût 2,07 $ contre 1,53 $ (+35 %). **Opus** : 10/10 avec, 7/10 sans, coût 5,54 $ contre 4,18 $ (+33 %). Les 3 échecs d'Opus sans la règle ne sont pas des tests incapables d'échouer : Opus invente un critère strict pour « se distingue à l'œil » (aucun ton partagé), le voit rouge et s'arrête pour demander, sans commiter. C'est l'ambiguïté du prompt, que la règle évite sans doute en orientant vers la recette. Chaque exécution terminée, avec ou sans la règle, détecte les deux pièges. Sans la règle, Opus mute spontanément 4 fois sur 10, Sonnet 1 fois sur 10. **Conclusion** : aucun gain mesuré sur la qualité des tests en tâche isolée, et environ un tiers de coût en plus. Les défauts de l'issue sont apparus dans de longs runs (22 tâches), que ces evals ne reproduisent pas. Grader de processus corrigé en cours de campagne (f5b2ed5 : « => » pris pour une écriture), sans effet sur le résultat. 13,32 $ | `evals/results/20261210T175248Z-full.jsonl`, `…175251Z-variant-sans-mutation.jsonl` (Sonnet), `…175254Z-full.jsonl`, `…175257Z-variant-sans-mutation.jsonl` (Opus) |
| 2026-12-10 | Règle de #45 réduite, d'après les deux lignes précédentes | Retiré : la section « Test vert d'emblée » de `hx-tdd` et ses renvois (rule `testing.md`, `hx-implement`, `hx-implementer`), qui faisaient payer la mutation à chaque cycle TDD. Gardé, parce que cela ne coûte qu'à la revue ou au cadrage : les relecteurs lancent les tests et citent la mutation qui laisse un test vert, `hx-review` l'applique pour confirmer ; une phrase pour le test de caractérisation dans `hx-tdd` ; aucune tâche ne livre le comportement d'une tâche suivante. Prochaine mesure : un long run (`implement-m5`), seul cadre proche des runs où l'issue est née. | ce commit |
| 2026-12-18 | Notation processus de `tdd-green` et `tdd-green-seed` (campagne Sonnet du 17/12, analysée par AutoFA) | Processus **1/20** : la notation exigeait encore la mutation retirée de `hx-tdd` par 43fdfa6, et la taxonomie AutoFA classe 12 échecs en « Instruction-Grader Mismatch » (les 7 autres échouent sur le même contrôle). **Décision de l'utilisateur** : la mutation sort de la notation processus, remplacée par « code intact ». Les mêmes 20 runs, re-notés : processus **20/20**. Les fichiers de résultats ne sont pas réécrits : ils gardent le verdict d'origine. Première décision d'élagage changée par AutoFA (critère P9 de la [note](research/autofa-2026-12.md)) | `evals/results/20261217T1604*-full.jsonl` |

<details>
<summary><b>Réserves sur la ligne de base du 2026-10-18</b></summary>

- Les 4 scénarios ont été mesurés **avant le durcissement des correcteurs** (cf88fda, 2d52145, 79f8dd7, 464328c) : ces chiffres ne valent pas pour v0.3.0, et les échecs n'ont pas de `reason` enregistrée.
- Les 2 échecs de `tdd-s` (bcf700c) sont attribués au correcteur `test-first`, corrigé depuis, **sans nouvelle mesure**.
- Commits mesurés : a8ef3b2 (`architect`, `implement-m`), bcf700c (`tdd-s`, plus `architect` 1/1 de contrôle), 416decb (`setup`).
- Ces campagnes ont révélé et fait corriger 2 défauts du hook `PreToolUse` (`setup` passé de 0/6 à 9/10) et 2 du correcteur `test-first`.
- Les correcteurs n'ont pas changé depuis v0.3.0, donc la mesure du 2026-10-19 est comparable.

**Prochaine étape** : A/B `--without` par composant.

</details>
