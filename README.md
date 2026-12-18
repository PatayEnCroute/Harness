# Harness

[![ci](https://github.com/PatayEnCroute/Harness/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/PatayEnCroute/Harness/actions/workflows/ci.yml)

**Un cadre de travail prêt à l'emploi pour Claude Code, quelle que soit la stack. Compatible Codex, OpenCode, Antigravity, DeepSeek Harness et Mistral Vibe.**

Tu décris ce que tu veux, tu valides le cadrage une fois, et Claude livre seul : spec, code testé, revue, PR. Le harness installe dans ton projet les **skills**, **agents**, **rules**, **hooks** et **contrôles CI** qui rendent ce cycle fiable, autour d'[OpenSpec](https://github.com/Fission-AI/OpenSpec).

| | |
|---|---|
| 🎯 **Un seul arrêt** | Tu valides la spec à la porte de cadrage. Ensuite, le run va jusqu'au rapport sans te solliciter, et jusqu'à la PR relue si la confiance suffit. |
| ⚡ **En parallèle** | Chaque run tourne dans son propre worktree : tu cadres le change suivant pendant ce temps. |
| ✅ **Jamais vert sans test** | `hx check` lance les mêmes contrôles en local et en CI ([workflow `hx-check`](template/.github/workflows/hx-check.yml.jinja) installé dans ton projet), et relie chaque scénario de spec à un test. |
| 🧩 **Toute stack** | `/hx-setup` adapte les commandes (lint, tests, typecheck…) à ton projet. |
| 🔁 **Six harness, une source** | Les fichiers de Codex, OpenCode, Antigravity, DeepSeek Harness et Mistral Vibe sont générés depuis ceux de Claude Code. [La CI mesure leur parité](docs/parite.md) (job [`parité des harness`](.github/workflows/ci.yml)). |

> Pensé pour **Claude Code Desktop** : aucune commande à taper, la suite se choisit d'un clic. Le terminal reste pris en charge. Statut : éprouvé sur un vrai projet. [Présentation en schémas →](https://patayencroute.github.io/Harness/)

---

## Démarrer

**1. Installer** — dans Claude Code Desktop, ouvre une session sur le dossier du projet et dis :

> « Installe le harness github.com/PatayEnCroute/Harness en suivant son INSTALL.md »

**2. Personnaliser** — ouvre une **nouvelle** session sur le même dossier et tape `/hx-setup`. Il adapte le harness à ta stack et finit par `hx doctor`.

C'est tout.

<details>
<summary><b>Installer depuis un terminal</b> (lanceur <code>npx</code>)</summary>

Prérequis : `git` et Node ≥ 20.19. Dans le dossier du projet (vide, ou dépôt git sans changement en cours) :

```bash
npx github:PatayEnCroute/Harness
```

| Le lanceur… | Pourquoi |
|---|---|
| fait `git init` dans un dossier vide ; refuse un arbre git sale | `/hx-setup` retrouve dans git les fichiers que l'installation remplace |
| installe [uv](https://docs.astral.sh/uv/) s'il manque, après accord | uv lance Copier, le moteur du template |
| lance `uvx copier@9.19.1 copy --trust` | pose 5 questions : nom du projet, workflow CI (`ci`), branche par défaut (`default_branch`), relecteurs obligatoires (`codeowners`), autres harness (`tools`) |
| ouvre Desktop sur le dossier (`claude --desktop`), sinon dit comment faire | tu y tapes `/hx-setup` |

Options : `--vcs-ref vX.Y.Z` (version précise) · `--defaults` (sans questions) · `--terminal` (Claude Code dans le terminal au lieu de Desktop) · `--no-claude` · `--help`.

Sans le lanceur : `uvx copier@9.19.1 copy --trust gh:PatayEnCroute/Harness .`, puis `/hx-setup`.

</details>

<details>
<summary><b>Projet existant</b></summary>

L'installation remplace `CLAUDE.md`, `.claude/settings.json` et `openspec/config.yaml` s'ils existent. Accepte : `/hx-setup` récupère ensuite leur contenu utile depuis git.

</details>

<details>
<summary><b>Ce que fait <code>--trust</code></b></summary>

Il autorise les tâches post-installation : `openspec init` à l'installation, puis `openspec update` et `hx migrate` à chaque mise à jour. La CLI OpenSpec (commandes `/opsx:*`) s'installe au premier démarrage de session si elle manque. Copier 9.19.1 est la version testée en CI et le minimum exigé.

</details>

> **Agent IA** : pour installer le harness à la demande d'un utilisateur, suis [`INSTALL.md`](INSTALL.md).

---

## Travailler avec le harness

Chaque demande passe par `hx-triage`, qui choisit la piste selon sa taille.

```mermaid
flowchart LR
    D([Demande]) --> T{hx-triage}
    T -->|S| S1[hx-tdd / hx-debug] --> S2[hx-verify] --> S3([commit])
    T -->|M / L| C

    subgraph C [1 · CADRAGE — avec toi]
      C1["[hx-clarify]"] --> C2["/opsx:propose"] --> C3{{Porte de cadrage}}
    end
    subgraph R [2 · RUN — seul, dans son worktree]
      R1[hx-implement] --> R2[hx-verify] --> R3[hx-review] --> R4([rapport])
    end
    subgraph L [3 · LIVRAISON — toi, ou seul si la confiance suffit]
      L0{hx confidence} -->|non| L1["/hx-ship"]
      L0 -->|"sous le seuil,<br/>plafond atteignable"| LF["boucle de correction<br/>mineurs · relecture neuve"] --> L0
      L0 -->|oui| LA["/hx-ship auto<br/>PR brouillon · CI"] --> LR["hx-review --pr<br/>revue en commentaire"]
      L1 --> L2[hx-learn]
      LR --> L2
    end
    C --> R --> L
```

### Les trois temps d'un change M ou L

| Temps | Qui | Ce qui se passe |
|---|---|---|
| **1 · Cadrage** | toi + Claude | `hx-clarify` si la demande est floue, puis proposition OpenSpec. En M avec `design.md` et en L, un `hx-architect` neuf conteste le cadrage (garder, simplifier, retirer, changer). En L : `hx-architect` et `hx-adr`. **La porte** : tu vérifies que la spec dit ce que tu as demandé, sans plus, et tu cliques **« Valider et lancer le run ici »**. |
| **2 · Run** | Claude seul | Dans la même session, en **mode Auto** (`Cmd/Ctrl+Shift+M`). Il ne s'arrête que sur un vrai blocage (3 échecs sur une tâche, spec fausse, piste qui monte, outillage cassé). Desktop te notifie à la fin ; le rapport finit dans `run-report.md`. |
| **3 · Livraison** | toi | Un clic à la question **« Livraison »** (« Appliquer les mineurs et livrer », « Livrer sans les mineurs »…) lance `/hx-ship` : il reprend la base, vérifie, et fait de l'archive OpenSpec le dernier commit de la PR. |
| **3 bis · Livraison automatique** | Claude seul | Si tu l'as activée et que `hx confidence` l'autorise : `/hx-ship`, PR en brouillon, CI, puis une revue de PR : constats du run, plus une relecture du seul code ajouté depuis (`hx review-delta`), publiés en commentaire. Aucun bloquant : la PR passe « prête ». Tu relis et tu merges. |

### Dans Desktop : un change, une session, rien à taper

| Geste | Quand |
|---|---|
| **Nouvelle session**, option **Worktree** activée, puis décris ta demande | pour chaque change ; plusieurs sessions tournent en parallèle |
| Clic **« Valider et lancer le run ici »** | à la porte de cadrage |
| *(notification de Desktop)* | fin du run |
| Clic **« Appliquer les mineurs et livrer »** | à la question « Livraison » |
| Clic **« Capitaliser et nettoyer »** | proposé par une session sur le dossier principal, une fois la PR mergée |

Le langage naturel remplace toute commande : « go », « livre <change> », « où en sont mes changes ? », « mets à jour le harness ». À l'ouverture, chaque session affiche la prochaine action de chaque change.

> 💡 Session ouverte sur le dossier principal ? À la porte, « Valider, run dans un worktree séparé » crée le worktree et la session y entre d'elle-même pour lancer le run : rien à rouvrir.

### Livraison automatique

Désactivée par défaut. Pour l'activer : `"ship": { "auto": true, "min_confidence": 80, "max_rounds": 3 }` dans `.harness/config.json`. En fin de run, `hx confidence <change>` calcule l'indice sur les fichiers du change et sur git, jamais sur l'avis de l'agent qui a codé. Deux gardes refusent la livraison tant que ni toi ni l'indice ne l'autorisez : le hook `PreToolUse` sur `/hx-ship`, et `hx ship-gate` / `hx openspec archive`, qui valent pour tout harness.

| ✗ Exclut toujours | − Retire des points (sur 100) |
|---|---|
| piste L (ou autre que M) | 10 par hypothèse à confirmer |
| rapport de fin de run autre que « Prêt à livrer », tâches non cochées | 5 par mineur proposé |
| important reporté hors du change | 5 par constat corrigé après la dernière relecture |
| `.harness/`, `.claude/`, `.github/`, `CLAUDE.md`, `AGENTS.md`, fichiers des autres harness, specs principales modifiés | 15 si des dépendances changent |
| mesure absente de `.openspec.yaml`, ou antérieure au dernier commit de code ; arbre sale, revue sans sous-agents | |

**Boucle de correction** : score sous le seuil, mais **plafond** (le score une fois mineurs appliqués et corrections relues) au-dessus ? `hx-review` applique les mineurs, fait relire le diff par des sous-agents neufs, corrige ce qu'ils confirment, et recommence, jusqu'à `max_rounds` tours de correction après la première revue. Toujours sous le seuil au bout : il te demande la suite (livrer quand même, un tour de plus, ou reprendre la main). Hypothèses et dépendances ne se corrigent pas : seul toi les lèves.

| Tour | Ce qui se passe | Score |
|---|---|---|
| 1 | Revue : 2 constats corrigés, 3 mineurs | 75 · plafond 100 → `Suite : corriger` |
| 2 | 3 mineurs appliqués, relecture neuve : rien de nouveau | 100 → `/hx-ship` |

Le commentaire de revue donne : verdict, indice et contrôles, constats triés par gravité avec leur correction, hypothèses et mineurs à confirmer, constats écartés. Le harness ne merge jamais.

### Hors workflow, à la demande

| Skill | Usage |
|---|---|
| `/hx-security-audit` | CVE des dépendances, injections SQL. Lecture seule. |
| `/hx-explain` | Pour un non-développeur : expliquer une décision, faire le bilan de son usage, expliquer une notion. |
| `/hx-dream` | Consolider la mémoire du projet : oublier le périmé, fusionner, hiérarchiser. Plan validé avant écriture. |

---

## Autres harness

Claude Code reste la source. À l'installation, la question `tools` choisit les autres harness ; leurs fichiers sont **générés**, jamais édités.

```mermaid
flowchart LR
    S["Source<br/>CLAUDE.md · .claude/ · .harness/project.md"] -->|hx adapters| G
    subgraph G [Fichiers générés]
      A["AGENTS.md<br/>consignes + carte du projet"]
      C[".codex/ · .agents/skills/"]
      O[".opencode/"]
      Y[".agents/"]
      D[".dsh/ · .agents/skills/"]
      V[".vibe/ · .vibe/skills/"]
    end
    C --> H
    O --> H
    Y --> H
    D --> H
    V --> H
    H[".harness/hooks.mjs<br/>mêmes contrôles pour tous"]
```

| Harness | `tools` | Parité | Pour démarrer |
|---|---|---|---|
| **Codex** | `codex` | 90 % | Approuve le projet, puis les hooks (`/hooks`). Skills : `$hx-setup`. `.codex/config.toml` est généré. |
| **OpenCode** (V1 ≥ 1.18.29, V2) | `opencode` | 98 % | Rien à faire : le plugin `.opencode/plugins/hx-harness.js` se charge seul. |
| **Antigravity** (app, IDE, `agy`) | `antigravity` | 88 % | Approuve le dossier (Workspace Trust). Skills : `/hx-setup`. |
| **DeepSeek Harness** (préversion) | `dsh` | 74 % | Ajoute le pont de hooks `@deepseek-ai/dsh-hooks-claude-code` à ton profil, puis lance `dsh --patch .dsh/harness.patch.yml`. |
| **Mistral Vibe** (CLI et Desktop) | `vibe` | 98 % | Approuve le dossier (trust). Skills : `/hx-setup`. `.vibe/config.toml`, `.vibe/hooks.toml` et `.vibe/agents/` sont générés. |

| Besoin | Commande |
|---|---|
| Ajouter ou retirer un harness après coup | `node .harness/hx.mjs adapters --tools claude,codex,opencode` |
| Régénérer après un changement de `.claude/` ou de la carte du projet | `node .harness/hx.mjs adapters` |
| Vérifier que rien n'est périmé | `node .harness/hx.mjs adapters --check` (inclus dans `hx check` et `hx doctor`) |
| Savoir ce qui manque sur ton poste | `node .harness/hx.mjs doctor` : CLI absente ou trop ancienne, projet non approuvé (Codex, Antigravity), pont de hooks absent (DeepSeek Harness) |

**Ce que la parité mesure** : 21 capacités (skills, sous-agents, rules, chaque hook, permissions…), chacune notée natif, équivalent, dégradé ou absent, avec sa raison : [`docs/parite.md`](docs/parite.md). Les écarts restants viennent des harness eux-mêmes : Codex ne restreint pas un sous-agent et n'offre l'outil de question que dans certains modes ; Antigravity ne montre pas la réponse à une question ; DeepSeek Harness n'a ni sous-agents en fichiers ni règles de permission.

**Modèle des sous-agents** : `hx-explorer` demande un modèle léger (`haiku`). Pour les autres harness, nomme-le dans `.harness/config.json`, puis relance `hx adapters` : `"adapters": { "models": { "codex": { "haiku": "<modèle>" }, "opencode": { "haiku": "<fournisseur>/<modèle>" }, "vibe": { "haiku": "<alias>" } } }`. Vide : modèle de la session.

**Garde de livraison, pour tout harness** : `hx openspec archive` (et `hx ship-gate`, première étape de `/hx-ship`) refuse sans décision de l'utilisateur ni indice de confiance suffisant. Elle ne dépend d'aucun hook pour refuser.

> ⚠️ Vérifié en CI par de vrais outils : les règles Codex par la CLI Codex (`execpolicy check`), `.opencode/opencode.json` par le schéma officiel d'OpenCode, les fichiers TOML et YAML par leurs parseurs. Non vérifié sur binaire : le plugin OpenCode, les hooks Antigravity, le pont DeepSeek et les hooks Vibe (`.vibe/hooks.toml` validé par parseur TOML), rejoués seulement dans leur protocole documenté (10/11/2026).

---

## Ce qui est installé

| Composant | Contenu |
|---|---|
| **16 skills** | Workflow : `hx-setup`, `hx-triage`, `hx-clarify`, `hx-tdd`, `hx-implement`, `hx-verify`, `hx-review`, `hx-ship`, `hx-adr`, `hx-debug`, `hx-learn`, `hx-discover` · À la demande : `hx-security-audit`, `hx-explain`, `hx-dream`, `hx-update` |
| **Règles de suivi de PR** | `.claude/skills/steward/SKILL.md`, lu par le `/ship` et le `/steward` de Claude Code et par PR Steward : commandes `hx`, archive OpenSpec en dernier commit, revue automatique laissée à l'auteur |
| **7 agents** | `hx-explorer`, `hx-implementer`, `hx-spec-reviewer`, `hx-code-reviewer`, `hx-security-reviewer`, `hx-architect`, `hx-verifier` |
| **4 rules** | `openspec` · `testing` · `architecture` (feature-first, proportionnée) · `comments` (comme le code voisin ; un commentaire qui contredit le code est bloquant) |
| **5 hooks** | `SessionStart` : prochaine action de chaque change · `UserPromptSubmit` : ton « livre <change> » noté comme un clic · `PreToolUse` : rappel sur un fichier sensible, `/hx-ship` refusé à Claude sans ta décision (clic « livrer » ou « livre <change> ») ni indice suffisant · `PostToolUse` : lint du fichier édité, réponse à « Livraison » notée · `Stop` : contrôles rapides et chemins protégés avant de rendre la main |
| **Autres harness** (si `tools`) | `AGENTS.md` · `.codex/` · `.opencode/` · `.agents/` · `.dsh/` · `.vibe/`, générés par `hx adapters` ([détail](#autres-harness)) |
| **CLI `hx`** | `check` (openspec, archives, pistes, trace `@scenario`, lint, typecheck, arch, test) · `run` (une commande du contrat) · `status` (état des runs) · `confidence` (livraison automatique) · `review-record` (compteurs de revue tirés du journal des constats) · `review-delta` (ce que la revue de PR doit relire) · `ship-gate` (garde de livraison) · `incident` (environnement cassé signalé par l'agent, montré à la session suivante) · `worktree` · `doctor` · `adapters` (fichiers des autres harness) · `stats` (mesures d'élagage) · `trace` · `detect` · `migrate` · `openspec` (version épinglée) |

<details>
<summary><b>Permissions</b> : pourquoi aucune confirmation n'est imposée</summary>

Autorisés sans confirmation : `node .harness/hx.mjs`, `openspec`, git local (lecture, `add`, `commit`, `revert --no-edit`, `pull`, `branch -d`, `worktree list`), `gh pr create/checks/view/comment/ready`, lectures shell (`ls`, `cat`, `head`, `tail`, `wc`).

**Aucune règle `ask`** : une confirmation que personne ne relit ne protège rien, et elle interromprait le mode Auto. Le reste (`git push`, `git rm`, `git worktree remove`, `git bisect`, `gh issue create`…) revient au mode de permission ; en Auto, son classifieur décide. Les permissions du dossier principal (`.claude/settings.local.json`) sont reprises dans chaque worktree.

Interdit : éditer `hx.mjs`, `hooks.mjs`, `adapters.mjs` et `versions.json` (gérés par Copier). Un test vérifie que chaque commande citée par un skill est autorisée ou laissée exprès au mode.

</details>

### Générique ou spécifique ?

| 🔄 Générique — mis à jour par `copier update` | 📌 Spécifique — rempli par `/hx-setup`, jamais écrasé |
|---|---|
| `CLAUDE.md`, `.claude/`, `.harness/hx.mjs`, `.harness/hooks.mjs`, `.harness/adapters.mjs`, `openspec/config.yaml`, `.github/workflows/hx-check.yml` | `.harness/config.json`, `.harness/project.md`, `.harness/ci/setup/action.yml`, `.github/dependabot.yml`, `.github/CODEOWNERS`, `.claude/rules/stack-*.md` |

Un fichier générique s'améliore dans Harness, pas dans le projet. Les fichiers des autres harness (`AGENTS.md`, `.codex/`, `.agents/`, `.opencode/`, `.dsh/`, `.vibe/`) sont générés par `hx adapters` : ils se corrigent dans leur source.

---

## Maintenir

| Action | Comment |
|---|---|
| **Mettre à jour** | Dis « mets à jour le harness » (`/hx-update`) : Claude lance Copier (dernier tag), tranche les conflits avec toi en choix cliquables, vérifie et commite. `hx doctor` signale un projet en retard. |
| **Résoudre un conflit** | Fait par `/hx-update`. À la main : `hx doctor` liste les marqueurs `<<<<<<<` et fichiers `.rej` ; garde la version du template sauf personnalisation voulue, nettoie, relance `hx doctor`, commite. |
| **Ajouter ou retirer un harness** | `node .harness/hx.mjs adapters --tools claude,codex,…`, puis commite. `hx doctor` dit ce qui manque sur ton poste pour chacun. |
| **Protéger le harness** | Avec `codeowners`, `.github/CODEOWNERS` couvre `.harness/`, `.claude/settings.json`, `.github/`, `openspec/specs/` et, avec d'autres harness, leurs hooks et permissions (`.codex/`, `.agents/hooks.json`, `.opencode/`, `.dsh/`, `.vibe/`). À combiner avec « Require review from Code Owners ». |

<details>
<summary><b>Désinstaller</b></summary>

1. Supprime `.harness/`, `.copier-answers.yml`, les fichiers des autres harness (`node .harness/hx.mjs adapters --tools claude` les retire, à lancer avant), `.claude/skills/hx-*`, `.claude/agents/hx-*`, les rules `openspec`, `testing`, `architecture` et `comments`, `.github/workflows/hx-check.yml` (et `CODEOWNERS`, `dependabot.yml` s'ils viennent du template).
2. Dans `.claude/settings.json`, retire les hooks vers `.harness/hooks.mjs`, les permissions `hx.mjs`, `openspec` et `git` du template, et `OPENSPEC_TELEMETRY`.
3. Dans `CLAUDE.md`, retire les sections du harness.

`openspec/` reste utilisable sans le harness : garde-le si les specs servent encore.

</details>

---

## Contribuer au template

```bash
npm test                # unitaires, hermétiques
npm run test:contract   # contrat OpenSpec sur la version épinglée (réseau)
npm run parity          # parité des harness : tableau à jour, plancher, mêmes décisions de hooks
npm run sync-pins       # recopie les SHA d'actions de ci.yml dans les workflows livrés (après une PR Dependabot)
npm run e2e             # 5 stacks, cycle OpenSpec complet, copier update, lanceur npx, tous les harness
npm run evals           # agents headless notés de façon déterministe (local, sans clé d'API)
```

### La CI

Un seul workflow, [`ci.yml`](.github/workflows/ci.yml) ([dernières exécutions](https://github.com/PatayEnCroute/Harness/actions/workflows/ci.yml)), sur chaque PR et chaque push sur `main`.

| Job | Vérifie | En local | Fichiers |
|---|---|---|---|
| `unit` (Linux, macOS, Windows ; Node 22 et 20.19) | `hx`, hooks, générateur, lint du template, correcteurs des evals, lanceur | `npm test` | [`tests/*.test.mjs`](tests/) |
| `contrat OpenSpec (réseau)` | Chaque hypothèse sur la version épinglée d'OpenSpec | `npm run test:contract` | [`openspec-contract.test.mjs`](tests/openspec-contract.test.mjs) |
| `lint (shellcheck)` | Tous les scripts shell | `shellcheck -s bash -S warning` | `*.sh` |
| `e2e (node, python, dotnet, go, mixed)` | Installation, `/hx-setup` simulé, `hx doctor`, `hx check`, workflow généré | `tests/e2e.sh <stack>` | [`e2e.sh`](tests/e2e.sh), [`fixtures/`](tests/fixtures/) |
| `e2e (cycle OpenSpec)` | Change, trace, garde de livraison, archive | `tests/e2e-openspec.sh` | [`e2e-openspec.sh`](tests/e2e-openspec.sh) |
| `e2e (copier update)` | Mise à jour sans écraser le spécifique | `tests/e2e-update.sh` | [`e2e-update.sh`](tests/e2e-update.sh) |
| `e2e (lanceur npx)` | `npx github:PatayEnCroute/Harness` | `tests/e2e-launcher.sh` | [`e2e-launcher.sh`](tests/e2e-launcher.sh), [`bin/harness.mjs`](bin/harness.mjs) |
| `parité des harness` | Tableau [`docs/parite.md`](docs/parite.md) à jour et au-dessus du plancher ; niveaux prouvés ; installation avec les cinq harness ; fichiers générés validés par de vrais outils | `npm run parity`, `tests/e2e-adapters.sh` | [`scripts/parity.mjs`](scripts/parity.mjs), [`parity.test.mjs`](tests/parity.test.mjs), [`adapters.test.mjs`](tests/adapters.test.mjs), [`e2e-adapters.sh`](tests/e2e-adapters.sh), [`validate-adapters.py`](tests/validate-adapters.py) |

Le job `parité des harness` publie le tableau de parité dans le résumé de son exécution. Pas d'evals en CI : elles tournent en local, avec ta session Claude Code ([`evals/README.md`](evals/README.md)).

Les actions GitHub sont épinglées par SHA et tenues à jour par [Dependabot](.github/dependabot.yml) ; les SHA de [`hx-check.yml.jinja`](template/.github/workflows/hx-check.yml.jinja), le workflow installé dans les projets, suivent ceux de `ci.yml` (vérifié par un test) : sur une PR Dependabot en échec, `npm run sync-pins` les recopie. Les versions de Copier et de la CLI Codex utilisées en CI sont épinglées en tête de `ci.yml`.

**Publier une version** : sur `main`, la section « Non publié » de `CHANGELOG.md` devient la version, puis `git tag vX.Y.Z && git push origin vX.Y.Z`. Les projets suivent les tags.

### Pour aller plus loin

| Document | Pour… |
|---|---|
| [Page de présentation](https://patayencroute.github.io/Harness/) | comprendre le harness en schémas |
| [`docs/PLAN.md`](docs/PLAN.md) | le plan directeur : principes, architecture, roadmap |
| [`docs/adr/`](docs/adr/) | les décisions du template et leurs raisons |
| [`docs/parite.md`](docs/parite.md) | ce que chaque harness obtient, capacité par capacité |
| [`.github/workflows/ci.yml`](.github/workflows/ci.yml) | la CI du template, job par job |
| [`docs/elagage.md`](docs/elagage.md) | savoir quand retirer un composant |
| [`evals/README.md`](evals/README.md) | les evals comportementales et A/B |
| [`docs/research/`](docs/research/) | l'état de l'art sourcé (octobre et novembre 2026) |
| [`CHANGELOG.md`](CHANGELOG.md) | l'historique des versions |
