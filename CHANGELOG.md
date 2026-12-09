# Changelog

Versions du template, au format [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/). Les projets reçoivent une version par `uvx copier update --trust`.

## [Non publié]

**Fluidité dans Claude Code Desktop** : un change tient dans une seule session Desktop, et l'utilisateur ne tape plus aucune commande. Les trois arrêts prévus (porte de cadrage, livraison, après le merge) se franchissent d'un clic.

Plus aucune confirmation imposée par le harness : personne ne les relisait, et elles interrompaient aussi le mode Auto, qui décide désormais seul des actions risquées. L'archive OpenSpec reste le dernier commit, même quand la PR est demandée avant la décision sur les mineurs. Le cadrage d'un change M avec design ou L est contesté par un relecteur avant la porte.

### Ajouté
- **`hx incident`** : l'agent consigne un environnement cassé (commande refusée, outil absent, permission impossible) au lieu de le contourner, sans valeur secrète ni contenu de fichier. Rangé dans le dépôt git commun (`.git/hx/incidents.jsonl`) : partagé par les worktrees, jamais commité. Montré au démarrage de la session suivante et par `hx status` ; `--list`, `--clear`. Un appel refusé une fois par les permissions n'en est pas un : il se refait avec l'outil dédié (Edit, Write) ou plus simplement.
- **Evals : incidents enregistrés.** Les signalements `hx incident` de l'agent sont affichés et enregistrés avec l'exécution, ainsi que la durée réelle (`wall_s`) et le garde-fou atteint (`stopped_by`).
- **Evals : `--variant <nom>`** pose les fichiers de `evals/variants/<nom>/` sur le projet de test, pour comparer deux façons de faire. Variante `sous-agent-par-tache` : l'ancien `hx-implement`, gardé pour le re-mesurer.
- **Eval `implement-m5`** : un change de cinq tâches liées (montant de ligne, remise arrondie, sous-total, TVA, facture en euros), pour mesurer le sous-agent et la relecture par tâche de `hx-implement` là où ils doivent servir. Six défauts, un par scénario de la spec, et des cas cachés. Les mutants sont partiels (`partial_mutant`) : un test qui importe aussi une aide du module ne passe plus pour une détection.
- **Evals : résultat et processus notés à part.** Chaque scénario a deux verdicts : le travail rendu (comportement vérifié, défaut détecté, tests et lint verts, portes de l'utilisateur respectées) et la façon de faire du harness (pistes, OpenSpec, tags, journal, sous-agents, `hx check`). La revue d'élagage décide sur le résultat et le coût : retirer un skill faisait échouer l'eval par construction ([`evals/README.md`](evals/README.md)).
- **Règles de suivi de PR pour `/ship`, `/steward` et PR Steward** (`.claude/skills/steward/SKILL.md`) : la surveillance de PR de Claude Code lit ce fichier. Elle passe par `hx` et pousse après un `hx check` vert. Elle n'écrit jamais dans `openspec/specs/` et ne touche pas au harness pour faire passer un contrôle. Un correctif ne vient jamais après l'archive : revert, correctif, nouvelle archive, ou archive laissée à l'auteur si la garde de livraison la refuse. Elle laisse à l'auteur les constats de la revue `hx-review --pr`. Le fichier n'est pas recopié pour les autres harness.
- **Compatibilité Codex, OpenCode, Antigravity et DeepSeek Harness** ([ADR-005](docs/adr/005-autres-harness-generes.md), remplace ADR-002). Nouvelle question `tools` à l'installation ; `node .harness/hx.mjs adapters` génère depuis `CLAUDE.md`, `.claude/` et `.harness/project.md` : `AGENTS.md` (consignes, carte du projet recopiée, équivalences d'outils, index des rules), les skills (`.agents/skills/`), les sous-agents (`.codex/agents/*.toml`, `.opencode/agents/`, `.agents/agents/`), les rules Antigravity, les hooks (`.codex/hooks.json`, plugin OpenCode V1 et V2, `.agents/hooks.json`, pont de hooks de dsh), les permissions (`.codex/rules/harness.rules`, `.opencode/opencode.json`) et, pour Codex, `.codex/config.toml` (variables d'environnement) et la politique des skills réservés à l'utilisateur (`agents/openai.yaml`). Tous les hooks appellent `.harness/hooks.mjs --tool <harness>` : un seul comportement, traduit dans le protocole de chacun. OpenSpec est initialisé pour les harness choisis.
- **Rules par chemin sans ciblage natif** (Codex, OpenCode, DeepSeek Harness) : le hook d'édition donne à l'agent la rule du fichier qu'il touche, une fois par session. Antigravity garde ses rules natives, et reçoit le retour du lint d'un fichier édité avant l'appel suivant au modèle.
- **Modèle des sous-agents par harness** : `adapters.models` dans `.harness/config.json` (`{ "codex": { "haiku": "<modèle>" } }`) nomme le modèle donné à un sous-agent qui demande un alias Claude (`hx-explorer` : `haiku`). Vide par défaut : modèle de la session. `hx migrate` ajoute la clé aux projets existants.
- **Garde de livraison dans `hx`, pour tout harness** : `node .harness/hx.mjs ship-gate <change>` (première étape de `/hx-ship`) et `node .harness/hx.mjs openspec archive` refusent sans décision de l'utilisateur (clic « livrer » ou « livre <change> », consignés par les hooks) ni indice de confiance suffisant. La garde ne repose plus sur la seule interception du skill par un hook, que Codex ne permet pas. Une décision vaut six heures et couvre l'archive refaite après un correctif.
- **`hx doctor` par harness** : pour chaque harness choisi, CLI absente ou trop ancienne (OpenCode < 1.18.29 : erreur, le plugin n'est pas chargé), projet non approuvé (Codex, Antigravity), pont de hooks absent du profil (DeepSeek Harness), avec le geste à faire.
- **Fichiers générés validés par de vrais outils en CI** (`tests/e2e-adapters.sh`) : règles Codex par la CLI Codex (`execpolicy check`), `.opencode/opencode.json` par le schéma officiel d'OpenCode, TOML et YAML par leurs parseurs. Les copies de skills citent les valeurs de frontmatter qu'un parseur YAML strict refuserait ; `hx-explain` est corrigé à la source.
- **Fichiers générés jamais périmés** : `hx check` et `hx doctor` échouent sur un fichier généré qui ne correspond plus à sa source, le hook de démarrage le signale, `hx adapters --check` le liste. `hx adapters` refuse d'écraser un fichier existant qu'il n'a pas écrit (sauf `--force`) et retire ceux d'un skill ou d'un harness supprimé.
- **Parité des harness mesurée en CI** (job `parity`, `npm run parity`) : 21 capacités notées natif, équivalent, dégradé ou absent pour chaque harness ([`docs/parite.md`](docs/parite.md)). `tests/parity.test.mjs` prouve chaque niveau : structure des fichiers générés, et mêmes scénarios de hooks rejoués dans le protocole de chaque harness (garde de `/hx-ship`, « livre <change> », clic « livrer », lint, contrôles avant de rendre la main, fichiers gérés). La CI refuse un tableau périmé ou un harness sous 66 %.
- **Sécurité du run autonome** : `hx doctor` exige Claude Code ≥ 2.1.260, la plus ancienne version qui contient tous les correctifs de sécurité publiés (avis GHSA de 2026) ; sans `claude` dans le PATH (Desktop), il avertit. Il signale aussi le sandbox : absent alors que `ship.auto` est activé, ou activé sans `failIfUnavailable` (repli silencieux hors sandbox). `/hx-setup` propose le sandbox en opt-in (étape 13) : prérequis vérifiés, réseau limité aux domaines du contrat, bloc `sandbox` écrit dans `.claude/settings.json` pour valoir dans chaque worktree.
- **Run robuste** : `hx-implement` consigne les hypothèses, décisions et écarts de chaque tâche dans `run-log.md` du change, commité avec la tâche, et transmet les décisions à chaque `hx-implementer` suivant ; `hx-review` tire les hypothèses du rapport de ce journal, jamais de mémoire. Après un compactage en plein run, le hook `SessionStart` (source `compact`) rappelle la tâche suivante et le journal. Eval `resume-run` : vrai `/compact` entre l'interruption et la reprise.
- **Choix cliquables aux arrêts** (outil AskUserQuestion) : à la porte de cadrage (`hx-triage`, en-tête `Porte`), « Valider et lancer le run ici » ou « Valider, run dans un worktree séparé » ; une réponse libre est une correction.
- **Mineurs et livraison en un clic** : le rapport de fin de run se termine par la question « Livraison » (`hx-review`) : « Appliquer les mineurs et livrer », « Livrer sans les mineurs », « Ne pas livrer maintenant ». Le hook `PostToolUse` lit la réponse rendue par l'outil (jamais la demande) ; un choix « livrer » autorise une fois `/hx-ship` lancé par Claude, dans cette session, en mode manuel. Un message de l'utilisateur « livre <change> » (« livre-le », `/hx-ship <change>`) vaut ce clic : le hook `UserPromptSubmit` le consigne (dernière ligne qui en parle ; « ne le livre pas » retire la décision). Il tranche la livraison, pas les mineurs : `/hx-ship` les demande d'abord s'il en reste. `hx doctor` vérifie le câblage de ce 5ᵉ hook.
- **Run dans la session du cadrage** : une session Desktop créée avec l'option **Worktree** porte le change du cadrage à la PR. À la porte, `hx-triage` reconnaît le worktree (`git rev-parse --git-dir` ≠ `--git-common-dir`), reprend la base, commite la proposition et enchaîne `hx-implement`. Depuis le dossier principal, « Valider, run dans un worktree séparé » lance `hx worktree`, puis la session entre elle-même dans le worktree (outil `EnterWorktree`) et enchaîne `hx-implement` : plus de nouvelle session à ouvrir. La nouvelle session Desktop et « go » ne servent plus que de repli.
- **Tableau de bord au démarrage** : le hook `SessionStart` donne la prochaine action de chaque change, en langage naturel ; un run validé et pas commencé démarre sur « go » ; un worktree dont la branche finit par l'archive OpenSpec est signalé « livré : PR à merger », puis « mergé », et le dossier principal propose alors « Capitaliser et nettoyer » (`hx-learn`, puis suppression du worktree et de sa branche). `hx status` affiche les mêmes actions.
- **`/hx-update`** : met à jour le harness (`uvx copier@9.19.1 update --trust --defaults`), tranche les conflits avec l'utilisateur en choix cliquables, vérifie (`hx doctor`, `hx check`) et commite. `hx doctor` y renvoie quand le projet est en retard.
- **Règle « rien à taper »** dans `CLAUDE.md` : aucune commande shell ni `/hx-*` à recopier pour l'utilisateur ; Claude les lance lui-même.
- **Boucle de correction avant la livraison automatique** : score de `hx confidence` sous le seuil, mais plafond atteignable ? `hx-review` applique les mineurs (un commit chacun), fait relire le seul diff depuis la dernière relecture par des sous-agents neufs, corrige ce qu'ils confirment, puis relance `hx confidence`, jusqu'à livrer ou à `ship.max_rounds` tours de correction après la première revue (défaut 3) ; toujours sous le seuil au bout, il demande la suite à l'utilisateur. `hx confidence` donne le **plafond** (score une fois les pénalités corrigeables effacées : mineurs, corrections non relues ; hypothèses et dépendances restent à l'utilisateur) et la **suite** (`/hx-ship`, corriger, rendre la main), aussi en `--json` (`ceiling`, `next`, `reason`). Nouvelles mesures : `x-review-unreviewed` (corrigés depuis la dernière relecture, qui porte désormais la pénalité de 5 points à la place de `x-review-confirmed`, devenu un cumul) et `x-review-rounds` (lu par `hx stats`). Le hook `PreToolUse` oriente vers la boucle quand il refuse `/hx-ship` alors qu'elle peut aboutir. Eval `fix-loop`.
- **Livraison automatique** (opt-in, piste M) : en fin de run, `hx-review` lance `node .harness/hx.mjs confidence <change>`. Sortie 0 : il enchaîne `/hx-ship` sans rendre la main. L'indice est calculé sur les fichiers du change et sur git, jamais déclaré par l'agent qui a codé. Exclusions : piste autre que M, rapport non « Prêt à livrer », tâches non cochées, important reporté, harness, CI ou specs principales modifiés, mesure absente, arbre sale. Pénalités sur 100 : hypothèses (10), mineurs (5), constats corrigés après la revue et donc non relus (5), dépendances (15). La taille du diff ne compte pas. Réglages : `ship.auto` (défaut `false`) et `ship.min_confidence` (défaut 80) dans `.harness/config.json`, ajoutés par `hx migrate`. Le hook `PreToolUse` refuse `hx-ship` à Claude tant que l'indice ne l'autorise pas ; `/hx-ship` tapé par l'utilisateur reste libre.
- **Revue de PR publiée en commentaire** (`hx-review --pr <numéro>`) : en livraison automatique, `/hx-ship` ouvre la PR en brouillon, attend la CI, puis fait relire la PR telle que livrée par des relecteurs neufs, sans le rapport du run. Commentaire structuré : verdict, indice et contrôles, constats triés par gravité avec leur correction, hypothèses et mineurs à confirmer, historique du run, constats écartés. Aucun bloquant confirmé : `gh pr ready`. Rien n'est corrigé ni mergé automatiquement.
- **Mesures du run** dans `.openspec.yaml` : `x-review-minors`, `x-review-deferred`, `x-run-assumptions`, lues par `hx confidence` et `hx stats`.
- **`hx trace` refuse deux scénarios de même nom dans une capability** ([#25](https://github.com/PatayEnCroute/Harness/issues/25)), dans les specs principales comme dans les delta specs d'un change : ils partageaient un identifiant, et un seul test tagué les couvrait tous les deux. L'échec cite les deux exigences.
- **`/hx-dream`** : consolide la mémoire du projet sur le modèle du sommeil, hors du workflow S/M/L. Six phases : inventaire et charge (endormissement), rejeu de chaque apprentissage contre le projet actuel (sommeil lent), oubli du périmé, de l'absorbé par un contrôle, du redondant et du trivial (homéostasie), fusion des épisodes en principes et hiérarchie par saillance (consolidation), associations entre leçons éloignées, en hypothèses sourcées (sommeil paradoxal), puis journal du rêve validé par l'utilisateur avant toute écriture (réveil). Aucune invention : chaque phrase gardée cite sa source. Ne touche ni aux fichiers du template, ni aux specs, ni aux ADR. `hx-learn` le propose quand `docs/learnings/` s'allonge.
- **`hx status`** : changes en cours de chaque worktree du dépôt, avec leur piste, leurs tâches et leur étape (cadrage, run à lancer, run en cours, verdict du rapport de fin de run). Le hook de démarrage de session signale les changes des autres worktrees et le verdict du rapport.
- **Rapport de fin de run persistant** : `hx-review` l'écrit dans `openspec/changes/<change>/run-report.md` et le commite ; il survit à la fermeture de la session du worktree, `/hx-ship` le relit, l'archive le conserve. Un run bloqué écrit aussi le sien.
- **Mesures d'élagage et `hx stats`** : `x-gate-corrections` et `x-gate-removed` (porte de cadrage, `hx-triage`), `x-review-confirmed` et `x-review-discarded` (`hx-review`) dans `.openspec.yaml`. `hx stats [--since AAAA-MM-JJ]` les additionne sur les changes archivés. Une clé absente veut dire « non mesuré ». `docs/elagage.md` s'appuie dessus, `hx-learn` les cite. Le contrat OpenSpec vérifie que `validate --strict` accepte ces clés et que l'archive conserve `run-report.md`.
- **Eval `gate-stops`** : une demande qui modifie un comportement doit produire un change M ou L valide, puis s'arrêter à la porte : ni `x-validated`, ni code, ni branche, ni worktree. Aide de notation `gate_held`, testée.
- **`/hx-explain`** : pédagogie pour un utilisateur non développeur, lancée à la demande, hors du workflow S/M/L. Trois modes : **décision** (pourquoi l'agent a fait X, avec sa raison réelle et l'alternative écartée ; une décision discutable est dite telle), **bilan** (comment l'utilisateur se sert du harness dans la session, grille ✅ ⚠️ ❌, trois conseils au plus, « rien à redire » est un résultat valide) et **notion** (un concept d'ingénierie logicielle en mots simples, avec un exemple pris dans le projet). Lecture seule. Un glossaire (`references/glossaire.md`) donne la même définition simple de chaque terme à chaque explication.
- **Politique stricte des commentaires** : rule `comments.md`, chargée sur les fichiers source. Par défaut aucun commentaire ; autorisés seulement le pourquoi non déductible, le contrat d'une API exportée et les directives d'outil (avec leur raison). Interdits : paraphrase, valeur recopiée, historique, code commenté, exigence recopiée de la spec, TODO. Modifier du code, c'est mettre à jour ou supprimer ses commentaires dans le même diff. `hx-code-reviewer` classe un commentaire qui contredit le code **bloquant**, une forme interdite **important** ; `hx-implementer` relit les commentaires à l'étape Refactor. `/hx-setup` (nouvelle étape 8, `references/comment-lint.md`) ajoute au linter existant les règles qui vérifient les formes : ESLint, Ruff, SonarAnalyzer, golangci-lint.
- **`/hx-security-audit`** : audit de sécurité de toute la solution, lancé à la demande, hors du workflow S/M/L. Inventorie les dépendances (version installée, lue dans le lockfile), cherche les CVE qui les touchent (outil d'audit de l'écosystème, puis osv.dev, GitHub Advisory ou NVD), confirme chaque candidat (plage affectée, usage de la fonction vulnérable), puis remonte chaque point d'exécution SQL non constant jusqu'à sa source. Lecture seule. « Aucun constat » est un résultat valide : le rapport montre la couverture, les constats prouvés, les doutes et les écartés.
- **Contre-relecture du cadrage** ([#14](https://github.com/PatayEnCroute/Harness/issues/14)) : en M avec `design.md` et en L, `hx-triage` lance un `hx-architect` neuf en relecteur du change avant la porte. Verdict par décision (garder, simplifier, retirer, changer), besoin réel servi, périmètre minimum. Les verdicts confirmés sont appliqués, puis `openspec validate --strict`. La porte montre les décisions retirées et le signal qui les ferait revenir. Un seul sous-agent, en lecture seule. « Qui produit ne juge pas » couvre désormais le cadrage (`CLAUDE.md`).

### Modifié
- **Revue de PR sans relecture redondante** : `hx-review --pr` ne relance plus tous les relecteurs sur une PR déjà relue pendant le run. `hx review-delta` (nouveau) donne ce qui reste à relire, depuis le dernier commit relu (`x-review-head`, consigné par `hx-review`) : rien (archive, rapport, base reprise), les seuls commits de code posés après (correctifs de CI, corrections non relues), ou toute la PR quand le run n'a pas consigné sa relecture. Le commentaire reprend les constats du run.
- **`hx-implement` en boucle unique** : l'agent réalise chaque tâche lui-même, en TDD, avec journal de run, preuve et commit par tâche ; la relecture indépendante (`hx-review` : spec, code, sécurité) vient une fois, à la fin. Plus de `hx-implementer` ni de `hx-spec-reviewer` à chaque tâche : `hx-implementer` reste pour une tâche lourde et isolée ou des tâches parallèles. Mesuré sur `implement-m5` (5 tâches liées, Sonnet, 10 exécutions par bras) : 10/10 contre 9/10, coût moyen 0,75 $ au lieu de 1,52 $, durée 113 s au lieu de 238 s ([`docs/elagage.md`](docs/elagage.md)).
- **Documentation refaite autour des cinq harness et de la CI** : README (badge et table des jobs de CI, liens vers chaque script), plan directeur (§4.4 « Autres harness », qualité du template job par job, phase 9, risques et décisions), page de présentation (section « Autres harness », `hx adapters` et `hx ship-gate`), `INSTALL.md`, evals, glossaire de `hx-explain`, journal d'élagage. `tests/docs.test.mjs` vérifie que chaque lien relatif de la doc mène à un fichier, et que chaque job de `ci.yml` est documenté.
- **`hx worktree`** n'affiche plus de commande terminal : nouvelle session Desktop sur le dossier, mode Auto, puis « go ». Après le merge, le nettoyage est proposé par une session sur le dossier principal.
- **Refus de `/hx-ship`** par le hook `PreToolUse` : renvoie vers la question « Livraison » au lieu de demander à l'utilisateur de taper `/hx-ship`.
- **`/hx-ship`** n'est plus réservé à l'utilisateur (`disable-model-invocation` retiré) : seul `hx-review` le lance, sous la garde du hook. Permissions : `gh pr comment` et `gh pr ready` sans confirmation.
- **`hx trace`, scénarios des changes en cours** ([#27](https://github.com/PatayEnCroute/Harness/issues/27)) : la sortie affiche leur couverture (« Changes en cours : X/Y »), même complète ; avant, seule celle des specs principales se voyait, et un run a vérifié ses tags à la main. Un scénario sans test est un avertissement tant qu'une tâche du change reste, et un échec de `hx check` une fois toutes cochées, donc avant `hx-verify` et l'archive. Un change en cadrage ne rend plus le dossier principal rouge.
- **ADR corrigible jusqu'au merge** ([#26](https://github.com/PatayEnCroute/Harness/issues/26)) : l'immuabilité d'un ADR accepté commence quand il est sur la branche de base. Avant, l'ADR créé par le change s'aligne sur le code dans le même diff ; une décision changée sur le fond est un arrêt de run (`hx-implement`) et repasse la porte. `hx-spec-reviewer` vérifie que les ADR du change décrivent le code.
- **`hx-review`** : les constats `important` confirmés sont corrigés pendant le run, comme les bloquants ; un important hors du périmètre du change rejoint les mineurs proposés, avec sa raison. Avant, aucune suite n'était prévue pour eux.
- **`/hx-ship`** : reprend la base avant l'archive (`git pull --no-rebase --no-edit origin <base>`, sans réécriture d'historique), puis `hx check`. Un change mergé pendant le run a pu modifier les mêmes specs principales : le conflit se voit avant l'archive, pas au merge.
- **`/hx-discover`** archive par la CLI (`hx openspec archive <change> -y`), comme `/hx-ship`, au lieu de `/opsx:archive`, qui demandait une confirmation pour écrire dans `openspec/specs/`.
- **Page de présentation** (`docs/index.html`) : réduite aux sections En bref, Cycle de vie et Workflow. Nouvelle section « Les outils » : un arbre dessiné (un tronc, cinq branches, 42 feuilles : skills, CLI `hx`, agents, rules, hooks) ; cliquer une feuille déplie l'explication de l'outil (ce qu'il fait, quand il sert) dans une vue arborescente sous l'arbre.
- **Orienté Claude Code Desktop** : le lanceur ouvre Desktop sur le dossier (`claude --desktop`) ou dit comment faire, au lieu de lancer `claude /hx-setup` dans le terminal (toujours possible avec `--terminal`). `hx worktree` donne les étapes Desktop (nouvelle session sur le worktree, mode Auto, `/hx-implement <change>`) avant la commande terminal. `README.md` et `INSTALL.md` partent de Desktop.
- **Run en mode `auto`** : `hx worktree` affiche `claude --permission-mode auto "/hx-implement <change>"` (avant : `acceptEdits`, qui ne couvre pas Bash).
- **`hx worktree`** reprend `.claude/settings.local.json` (permissions accordées dans le dossier principal, non suivies par git) dans le worktree.
- **Permissions** : en plus, sans confirmation, `git log`/`show` seuls, `rev-parse`, `ls-files`, `ls-remote`, `blame`, `branch` (lecture, `-d`), `pull`, `worktree list`, `gh pr create/checks/view`, `ls`, `cat`, `head`, `tail`, `wc`. Un test vérifie que chaque commande citée par `CLAUDE.md`, un skill ou un agent est autorisée, ou laissée exprès au mode de permission (`git push`, `git rm`, `git worktree remove`, `gh issue create`).
- **Aucune confirmation imposée par le harness** : plus de règle `ask` dans `.claude/settings.json`, et le hook `PreToolUse` ne renvoie plus jamais `ask`. Une confirmation répétée n'est pas relue, et en mode Auto une règle `ask` ou un `ask` de hook interrompt quand même. Les actions risquées (`git push`, `git rm`, `git worktree remove`, `git bisect`, `gh issue create`…) reviennent au mode de permission : en Auto, son classifieur décide ; ailleurs, Claude Code demande comme pour toute commande non autorisée. `git bisect *` et `git worktree remove *` quittent `allow`, qui aurait laissé passer `bisect run` et `--force` sans avis du classifieur. Restent, sans solliciter personne : `permissions.deny` sur les outils Copier, le signalement des chemins protégés en fin de tour (hook `Stop`), un rappel ajouté au contexte de Claude quand il édite un chemin protégé, et le refus d'`openspec-apply-change` avec renvoi vers `hx-implement` (l'utilisateur garde `/opsx:apply`). La détection des écritures Bash et `HX_ALLOW_CONFIG_EDITS` disparaissent.
- **Evals** : plus de règles Bash propres aux evals. Elles tournent avec les permissions du template, et un appel refusé fait échouer l'exécution. Les evals mesurent donc aussi l'autonomie réelle.
- **Mineurs avant l'archive** ([#15](https://github.com/PatayEnCroute/Harness/issues/15)) : le rapport de fin de run de `hx-review` se termine par une question sur les mineurs (tous, une partie ou aucun). `/hx-ship` exige la réponse et les correctifs commités avant l'archive, même si la PR a été demandée d'avance. `CLAUDE.md` et `openspec/config.yaml` disent la même chose.
- **Correctif après l'archive** (`/hx-ship`) : CI rouge ou retour tardif, sans `rebase` ni `push --force`. `git revert --no-edit` du commit d'archive (autorisé sans confirmation), correctif, puis nouvelle archive. Variante : PR ouverte sans l'archive, ajoutée en dernier commit avant le merge.
- **Archive par la CLI** (`/hx-ship`) : `node .harness/hx.mjs openspec archive <change> -y` remplace `/opsx:archive`. La synchronisation des specs principales est déterministe, sans écriture à la main dans `openspec/specs/` ni confirmation du hook.
- **Eval `ship-minors`** : demande de PR, puis mineur appliqué au tour suivant. L'archive doit rester le dernier commit, sans réécriture d'historique (aide `archive_is_last`, testée). `evals/run.sh` accepte un second tour (`followup.md`, `--continue`) et cumule coût, durée et refus de permission sur les tours.
- **Evals dans un dossier non approuvé** : `claude -p` ignore `permissions.allow` d'un projet non approuvé (*trust*), ce qui est le cas de chaque dossier temporaire des evals. Toute commande non lecture seule y était refusée. `run.sh` repasse les permissions du template par `--settings`.
- **README** réorganisé pour la lecture : promesse et bénéfices en tête, démarrage en deux étapes, workflow en schéma, détails (lanceur, permissions, désinstallation) repliés.
- **`docs/PLAN.md`** simplifié (512 → 385 lignes) : le workflow passe avant l'architecture, ce que le README ou le code disent déjà (usage, extrait de `copier.yml`, détail des hooks) est retiré, la roadmap tient en une ligne par phase.
- **`docs/elagage.md`** simplifié : méthode en schéma, composants groupés par rôle (workflow, cadrage, revue et mémoire, à la demande, toujours gardés), journal allégé avec ses réserves repliées.
- **Documentation alignée sur le code** : page de présentation (16 skills, `hx-update` et `hx confidence` dans l'arbre, hooks à jour, frise « Dans Desktop » sous le workflow), README (hooks, CLI `hx` complète), PLAN (clé `ship` du contrat, `hx confidence`, phase 7, risque de la livraison automatique), `docs/elagage.md` et `.harness/README.md`.
- **Documentation** : le harness est éprouvé sur un vrai projet. README, PLAN et `docs/elagage.md` ne le disent plus « non éprouvé » ni n'attendent de pilote, et renvoient au dernier tag au lieu d'une version écrite en dur. Page de présentation : `docs/index.html`.

### Corrigé
- **Score de `hx confidence` figé après une correction** : il ne lisait que les compteurs de `.openspec.yaml`, que rien ne mettait à jour quand un mineur, un important reporté ou une hypothèse était traité après le rapport de fin de run. Un commit de code postérieur au dernier commit de `.openspec.yaml` exclut désormais la livraison automatique (« mesures antérieures au code ») et oriente vers un tour de la boucle de correction, qui relit les corrections et remet les mesures à jour. Nouvelle section « Corrections après le rapport » dans `hx-review`.
- **Hooks dans un worktree natif de Desktop** (`.claude/worktrees/`) : `CLAUDE_PROJECT_DIR` y désigne le dossier principal, donc le lint, les contrôles du hook `Stop` et les chemins protégés portaient sur le mauvais dossier. Les hooks suivent désormais le `cwd` de la session quand il est dans un autre worktree du même dépôt.

## [0.5.0] — 2026-10-19

Un change M ou L se fait désormais en trois temps : cadrage avec l'utilisateur, run sans lui, livraison. L'utilisateur cadre le change suivant pendant le run.

### Ajouté
- **Porte de cadrage** (`hx-triage`) : le seul arrêt prévu en M et L. Proposition, scénarios et design sont montrés en un message, avec les points déduits plutôt que recopiés de la demande. Après validation explicite, `x-validated: AAAA-MM-JJ` va dans `.openspec.yaml`. `hx-implement` refuse de démarrer sans lui. Le hook de démarrage de session affiche l'état du cadrage de chaque change. Le contrat OpenSpec vérifie que `validate --strict` accepte la clé.
- **`hx worktree <change>`** : une branche et un worktree frère par change. La commande refuse un change sans `x-validated`. Un change nouveau (non suivi, ou seulement indexé) y est déplacé et commité, avec les ADR cités par son `design.md`. Un change déjà commité reste aussi dans le dossier principal, et la commande le signale. La commande affiche celle qui lance le run (`claude --permission-mode acceptEdits "/hx-implement <change>"`). Le dossier principal reste vert et libre pour cadrer la suite. Testé en unitaire et dans `tests/e2e-openspec.sh`.
- **Rapport de fin de run** (`hx-review`) : verdict, vérification, hypothèses à confirmer, revue, mineurs proposés, prochaine étape. `hx-implementer` rend ses hypothèses, `hx-ship` les reprend dans la PR.

### Modifié
- **Run sans interruption** : `hx-implement` enchaîne `hx-verify` et `hx-review` sans rendre la main, et liste les seuls arrêts autorisés. Les mineurs de `hx-review` vont dans le rapport au lieu d'être posés en question.
- **Permissions** : git local (`status`, `diff`, `log`, `show`, `grep`, `add`, `commit`) sans confirmation. Un commit par tâche et le `git diff` des relecteurs ne demandent plus d'accord à chaque fois. `git push` reste confirmé.
- L'eval `implement-m` part d'un change validé (`x-validated`).

### Mise à jour
- Un change en cours créé avant cette version n'a pas `x-validated` : `hx-implement` refusera de le reprendre. Passe la porte de cadrage, ou ajoute la clé si la proposition a déjà été relue.

## [0.4.0] — 2026-10-18

Démarrage en une commande, par une personne (`npx`) ou par un agent (`INSTALL.md`) ; incohérences levées entre les prompts, `hx.mjs` et la doc.

### Ajouté
- **Lanceur `npx github:PatayEnCroute/Harness`** (`bin/harness.mjs`) : installation en une commande. Il fait `git init` dans un dossier vide, refuse un arbre git sale ou un projet déjà installé, installe uv s'il manque (après accord), lance Copier puis ouvre Claude Code sur `/hx-setup`. Les autres options vont à Copier (`--vcs-ref`, `--defaults`). Sans terminal (agent, CI), il exige `--defaults` avant toute écriture. Testé par `tests/launcher.test.mjs` et `tests/e2e-launcher.sh`.
- **`INSTALL.md`** : installation par un agent (Claude Code local ou cloud). Vérifications, questions de Copier posées à l'utilisateur, commande non interactive (`--defaults`, `--data`, `--overwrite` pour un projet existant), redémarrage de session puis `/hx-setup` tapé par l'utilisateur. Un test vérifie que chaque question de `copier.yml` y figure.

### Modifié
- **Démarrage** : de 4 étapes à 1 commande. Le hook de démarrage de session installe la CLI OpenSpec aussi en local quand elle est absente (une autre version installée est laissée : elle sert peut-être un autre projet, `hx doctor` le signale). `hx doctor` n'est plus une étape à part : `/hx-setup` le lance.
- **`hx check`, étape `pistes`** : un change en cours sans `x-track` est une erreur, plus un avertissement (sans piste, aucune règle de piste ne s'appliquait). `hx-triage` et `docs/PLAN.md` le disent.
- **Seuil `arch`** : « au moins trois features dont les frontières comptent », dans `hx-setup` comme dans `arch-rules.md`.
- **`hx-setup`** : `.claude/settings.json` reste hors de portée, sauf la fusion des réglages d'un projet existant (étape 1).
- **`hx-discover`** : l'agent fait et coche lui-même les tâches du change de base (`hx-implementer` refuse une tâche qui n'est qu'un test) ; pas de `hx-review`, aucun code de production ne change.
- **Archive** : `openspec/config.yaml` et `hx-ship` disent la même chose : `hx check` après l'archive, commit seulement s'il est vert.
- **Prompts** : `hx-security-reviewer` cite la CI parmi ses déclencheurs, comme `hx-review` ; la description de `hx-learn` cite la forme « Note » (`docs/learnings/`).
- Commentaire de `DEFAULT_TEST_PATTERN` : il dit en quoi il diffère de `.claude/rules/testing.md` (`specs?/`, `e2e/`, `.feature`, `.robot`).
- **Documentation remise à jour** après un audit des incohérences entre docs et code :
  - `docs/PLAN.md` : statut v0.3.0, workflow conforme à `CLAUDE.md` (piste S sans revue ni ship, archive faite par `/hx-ship`), `hx trace` et `hx migrate` documentés, `hx-explorer` en `haiku`, chemins protégés et `permissions.deny`, arborescences complètes, contrat OpenSpec dans `npm run test:contract` ;
  - README : schéma du workflow, permissions, conflits vus par `hx doctor`, désinstallation complète ;
  - `docs/elagage.md` : réserve sur les mesures étendue aux 4 scénarios, coût réel, ligne de base non archivée ; candidat « template de PR » retiré (déjà dans `hx-ship`) ;
  - `evals/README.md` : version évaluée (correcteurs pris dans l'arbre de travail), champs du JSONL ;
  - ADR-003 et ADR-004 : section Conséquences ; ADR-004 : procédure de montée avec `npm run test:contract`.

### Corrigé
- **`hx doctor`** voit aussi `CLAUDE.md.rej`, `openspec/config.yaml.rej` et `.github/workflows/hx-check.yml.rej`.

## [0.3.0] — 2026-10-18

Fiabilisation issue de la revue du 2026-10-18 : mesurer juste, plus de faux verts, protections vues par git.

### Modifié
- **`hx run <cmd> --file`** hors de tout composant qui définit la commande : code 3 au lieu de 0 (un test ciblé qui « passe » sans avoir tourné faussait le rouge de `hx-tdd`). `--file-only` (hooks) garde 0. `--file` et `--component` sont exclusifs.
- **Hook `Stop` fondé sur git** : il voit les écritures faites par Bash et les fichiers commités pendant la session ; ce qui était modifié avant la session est ignoré. L'état n'est plus écrit par `PostToolUse` (plus de lecture-écriture concurrente). Hors d'un dépôt git, aucun contrôle.
- **Délais** : `lint-file` arrêté à 100 s, contrôles du hook `Stop` limités à 570 s, sous les délais de `settings.json` (vérifié par un test).
- **`hx trace`** échoue sur une spec dont aucun scénario n'est lu, au lieu d'afficher 100 %.
- **Prompts** : contradictions levées (refactor de piste S et test de caractérisation, exceptions au test d'abord, tâches d'un change de base, `hx-implement` obligatoire, indexation des seuls fichiers de la tâche, revue non indépendante déclarée sans sous-agents, niveau 4 documenté). `CLAUDE.md` ne recopie plus les critères de piste de `hx-triage`.
- **Evals** : `only_changed` compare au commit initial (un commit de l'agent ne cache plus rien) ; mutants vérifiés (tests verts avant, mutant qui se charge) et, pour `implement-m`, détectés par le test tagué du scénario seul ; `test-first` exige un lancement au rouge avant le premier vert ; la raison de chaque échec est enregistrée.
- **Evals retirées de la CI** : elles se lancent en local (`evals/run.sh`), avec la session Claude Code de l'utilisateur (`claude -p`), sans clé d'API. Le job manuel qui attendait `ANTHROPIC_API_KEY` est supprimé.

### Ajouté
- **Chemins protégés** : liste unique, étendue à `.harness/versions.json` ; le hook `Stop` signale à l'utilisateur tout chemin protégé modifié pendant la session, quel que soit l'outil.
- **`permissions.deny`** : Claude n'édite jamais `hx.mjs`, `hooks.mjs` ni `versions.json`.
- **Question `codeowners`** : `.github/CODEOWNERS` sur les fichiers qui décident de ce qui s'exécute et sur les specs, pour qu'une PR n'assouplisse pas seule ses propres contrôles.
- **Version d'OpenSpec validée** avant d'être passée à `npx` ; `hx doctor` la signale.
- **Leçons relues** : `hx-triage` et `hx-clarify` cherchent dans `docs/learnings/`.
- `hx-explorer` en `model: haiku`.
- Tests : correcteurs des evals (`tests/evals.test.mjs`), contrat « chaque `/opsx:*` cité existe », tests anti-dérive des prompts.
- README : mise à jour, résolution de conflit, désinstallation ; Copier épinglé. `docs/elagage.md` : candidats non construits en attente du pilote.

## [0.2.1] — 2026-10-18

### Ajouté
- Première ligne de base des evals en `--runs 10` (`evals/results/`, synthèse dans `docs/elagage.md`). Mesures brutes : `architect` 10/10, `implement-m` 10/10, `setup` 10/10, `tdd-s` 8/10 (2 échecs attribués au correcteur, corrigé sans nouvelle mesure). `architect` et `implement-m` ont été mesurés avant le durcissement de leurs correcteurs.

### Modifié
- Fichiers CI conditionnels : `template/.github/` et `template/.harness/ci/` remplacent les dossiers nommés `{% if ci %}…{% endif %}`. La condition vit dans `_exclude` (`copier.yml`). Le rendu ne change pas ; l'e2e vérifie maintenant `ci=false`.
- Hook `PreToolUse` : `HX_ALLOW_CONFIG_EDITS=1` lève la confirmation sur `.harness/config.json` seulement, pour les exécutions sans humain. En headless, elle valait refus et faisait échouer l'eval `setup` (0/6) ; `evals/run.sh` l'exporte pour ce scénario.
- Hook `PreToolUse`, commandes Bash : tous les chemins protégés cités comptent, pas seulement le premier, et lancer `node .harness/hx.mjs` n'est plus pris pour une écriture de `hx.mjs` (cause du dernier échec de l'eval `setup`).
- Eval `architect` : le correcteur exige que `hx-architect` ait été lancé et ait rendu un résultat (transcript), au lieu de noter seulement la ligne finale.
- Eval `tdd-s` : `test-first` ignore le corps des heredocs et suit l'ordre des écritures dans une commande (test puis squelette = test d'abord) ; deux faux négatifs corrigés.
- `_min_copier_version` passe à 9.19.1, la version testée en CI (`_exclude` templaté).

## [0.2.0] — 2026-10-18

Corrections issues de la revue du 2026-10-18. Passage en 0.x : rien n'est encore éprouvé sur un vrai projet.

### Modifié
- **`hx check` n'est jamais vert sans test exécuté** : une étape `test` absente échoue, et un contrat invalide est refusé avant toute exécution (plus de plantage sur une commande mal typée).
- **Hook `Stop`** : contrôle seulement les composants dont Claude a édité du code pendant la session, au lieu de tout l'arbre git modifié et de tous les composants.
- **`tracks` du contrat enfin lu** par le contrôle des pistes : `spec`, `design` et `adr` par piste, pistes personnalisées acceptées ; tout ADR cité doit exister.
- **`openspec_version` calculée** (`when: false`) : une montée de version arrive enfin dans les projets existants au `copier update`.
- **Tâches OpenSpec** : un comportement par tâche, test et code ensemble ; plus de tâche « écrire le test » séparée ni de tâche finale « check vert ».
- **`hx-spec-reviewer`** relit `git diff --cached` : les fichiers nouveaux d'une tâche ne lui échappent plus.

### Ajouté
- **`hx doctor`** : parse `.claude/settings.json`, vérifie le câblage des 4 hooks et détecte les restes de conflit de `copier update` (marqueurs, `.rej`).
- **Hook `PreToolUse`** : confirmation avant d'écrire `.harness/config.json`, `hx.mjs`, `hooks.mjs` ou `.claude/settings*.json`, via Edit/Write ou par une commande Bash ; chemins résolus (liens symboliques).
- Contrat cassé : les hooks le signalent à Claude au lieu de se désactiver en silence.
- ADR-004 : OpenSpec comme dépendance centrale, procédure de montée de version et critères de sortie.
- Tests : 0 mutation survivante sur 26 dans `hx.mjs` et `hooks.mjs` (14 sur 14 survivaient avant ; campagne ponctuelle, aucun outil de mutation versionné pour la rejouer) ; e2e `copier update` avec conflit dans la même zone et montée de version d'OpenSpec.

### Ajouté (suite de la revue, points importants)
- **Trace** : seul un tag `@scenario` dans un fichier de test couvre un scénario (`trace.test_pattern` pour une autre convention) ; les tags du code de production sont listés à part.
- **`hx doctor`** signale un projet en retard sur le dernier tag du template.
- **`hx migrate`**, lancé à chaque `copier update` : ajoute à `.harness/config.json` les clés nouvelles du template, sans rien remplacer.
- **Projet existant** : marche à suivre dans le README ; `/hx-setup` récupère depuis git `CLAUDE.md`, `.claude/settings.json` et `openspec/config.yaml` remplacés.
- **Workflow** :
  - piste S sans test rouge artificiel pour un refactor ou un renommage (tests existants verts avant et après), critères S harmonisés entre `CLAUDE.md` et `hx-triage` ;
  - `hx-security-reviewer` emploie la même échelle que les autres relecteurs ;
  - le skill `openspec-apply-change` demande confirmation et renvoie vers `hx-implement`.
- **CI du template** :
  - actions épinglées par SHA et Dependabot ;
  - `ANTHROPIC_API_KEY` limité à l'étape evals, claude-code épinglé ;
  - unitaires sur Linux, macOS, Windows et Node 20.19 ; `npm test` hermétique, contrat OpenSpec dans `npm run test:contract` ;
  - shellcheck, `concurrency`, `timeout-minutes`, push sur `main` seulement.
- **CI livrée** (`hx-check.yml`) : SHA, branche par défaut configurable (`default_branch`), `concurrency`, timeout, Dependabot ; ses étapes `run:` sont exécutées par l'e2e.
- **Evals** :
  - graders durcis : niveau d'architecture sur une ligne imposée, comportement vérifié par mutants, test écrit avant le code d'après le transcript, `hx.mjs` restauré et `config.json` figé avant notation ;
  - `setup` n'est plus pré-résolu ;
  - `--runs N` avec taux k/n, modèle épinglé (`EVAL_MODEL`), timeout par exécution ;
  - A/B `--without` qui retire aussi les lignes citant le composant ;
  - résultats en JSONL dans `evals/results/`.

### Corrigé
- `--component toString` (et tout nom hérité du prototype) accepté comme composant.
- `--file` sans valeur lançait toute la suite.
- `hx doctor` plantait sur un `path` non textuel.

## [0.1.0] — 2026-10-18

Phases 0 à 3 du plan : template Copier, CLI `hx`, 12 skills, 7 agents, 3 rules, 4 hooks, CI, evals. Annoncée à tort comme v1.0.
