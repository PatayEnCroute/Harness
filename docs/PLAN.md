# Harness — Plan directeur

Le **pourquoi** et le **comment** du template. Pour l'installer et s'en servir, voir le [`README`](../README.md).

> **Statut** : phases 0 à 6 publiées, éprouvées sur un vrai projet ; phase 7 sur `main`, non publiée ; phase 8 (mesurer avant d'ajouter) et phase 9 (autres harness) faites, non publiées (§7). Version courante : le dernier tag ; historique : [`CHANGELOG.md`](../CHANGELOG.md).
> **Cadre** : Claude Code en source ; Codex, OpenCode, Antigravity, DeepSeek Harness et Mistral Vibe générés · projets solo · GitHub Actions · agnostique de la stack · OpenSpec 1.14.x
> **Sources** : [état de l'art d'octobre 2026](research/etat-de-l-art-2026-10.md), [état de l'industrie de novembre 2026](research/harness-industrie-2026-11.md), [ingénierie de contexte](research/ingenierie-de-contexte-2026-11.md)

---

## 0. En bref

| | |
|---|---|
| **Quoi** | Un template personnel qui installe dans un projet une couche de *harness* autour d'OpenSpec : skills, agents, rules, hooks, contrôles CI. |
| **Agnostique** | Le générique ignore la stack. Le spécifique tient dans quelques fichiers isolés, remplis par `/hx-setup`. |
| **Moteur** | [Copier](https://copier.readthedocs.io) : installation **et mise à jour** par fusion à 3 voies. |
| **Règle d'or** | Tout contrôle existe en CI ; les hooks locaux ne font qu'accélérer le retour. |
| **Une source, six harness** | Claude Code est la source ; les fichiers des autres harness en sont générés, et leur parité est mesurée en CI (§4.4). |
| **Anti-lourdeur** | Pistes S / M / L : un petit correctif n'a pas besoin de spec. |

```mermaid
flowchart LR
  H["<b>Repo Harness</b><br/>template versionné (tags)"]
  H -->|"copier copy"| S["<b>/hx-setup</b><br/>détecte la stack<br/>propose · vérifie"]
  S --> P["<b>Projet prêt</b>"]
  H -.->|"copier update"| P
  P -->|"hx-learn : amélioration générique"| H
```

---

## 1. Principes

| # | Principe | Conséquence concrète | Source |
|---|---|---|---|
| P1 | **Générique et spécifique séparés** | Skills, agents et hooks n'écrivent jamais `npm` ou `dotnet` : ils passent par `hx run <commande>`. | Böckeler |
| P2 | **OpenSpec = registre de l'intention** | On l'étend sans le forker : `config.yaml`, skills voisins, clés `x-*`, CI. | OpenSpec |
| P3 | **Contrôles déterministes > prose** | Une règle importante devient un lint, un test ou un check. | Böckeler, OpenAI |
| P4 | **Le contexte est un budget** | `CLAUDE.md` est une carte (≤ 100 lignes) ; rules ciblées par chemin. | Anthropic, ETH |
| P5 | **Qui produit n'évalue pas** | Relecteurs indépendants, pour le code comme pour le cadrage. | Anthropic, superpowers |
| P6 | **Pas de « terminé » sans preuve** | `hx-verify` exige une sortie de commande fraîche. | superpowers |
| P7 | **Processus proportionné** | Pistes S/M/L. | Böckeler, Marmelab |
| P8 | **Boucle de pilotage** | Une erreur récurrente devient une rule, un contrôle ou un skill, remonté dans Harness. | Hashimoto |
| P9 | **Élaguer** | Un composant sans gain mesurable est retiré ([`elagage.md`](elagage.md)). | Anthropic |
| P10 | **Architecture proportionnée** | Feature-first ; une couche seulement pour un besoin nommé (§5). | Clean Arch., YAGNI |
| P11 | **Standard quand c'est gratuit, généré quand il ne l'est pas** | Skills au format `SKILL.md`, portables sans effort. Le reste (sous-agents, hooks, permissions) est généré par harness depuis une seule source, jamais écrit deux fois (§4.4). | Agent Skills, [ADR-005](adr/005-autres-harness-generes.md) |
| P12 | **Le durable est déterministe** | La valeur du harness tient à ce qui rend le travail de l'agent vérifiable et rapide à valider (`hx check`, `hx trace`, porte, `hx confidence`, rapport), pas à l'aide au codage, que chaque modèle rend moins utile. L'effort va d'abord là. | [industrie 2026-11](research/harness-industrie-2026-11.md) §10 |
| P13 | **Ne pas refaire la plateforme** | Ce que Claude Code fait nativement (worktrees, revue, orchestration, mémoire) ne se reconstruit pas ; un composant devenu natif se retire. Le harness garde ce que Claude Code ne fera pas : contrat `hx`, OpenSpec, pistes, livraison fondée sur des faits. | [industrie 2026-11](research/harness-industrie-2026-11.md) §2, §9 |
| P14 | **Rien d'utile ne vit seulement dans la conversation** | Hypothèses, décisions, état du run : dans des fichiers du change. Un run interrompu ou compacté reprend depuis eux. | [contexte 2026-11](research/ingenierie-de-contexte-2026-11.md) |

**Non-objectifs** : forker OpenSpec ou modifier ses skills `openspec-*` · écrire à la main les fichiers d'un autre harness que Claude Code : ils sont générés ([ADR-005](adr/005-autres-harness-generes.md)) · des « packs » de stack précâblés · une spec pour un correctif d'une ligne.

---

## 2. Workflow

```mermaid
flowchart LR
  I([Intention]) --> T{hx-triage}
  T -->|S : correctif| TDD["hx-tdd<br/>(ou hx-debug)"]
  TDD --> VS[hx-verify] --> CM([commit])
  T -->|M / L| C["hx-clarify<br/>si la demande est floue"] --> P["/opsx:propose<br/>(L : hx-architect + hx-adr)"]
  P --> G{{"Porte de cadrage<br/>contre-relecture · x-validated<br/>hx worktree"}}
  G --> IM["hx-implement<br/>boucle unique, TDD / tâche"]
  IM --> V["hx-verify<br/>preuves"]
  V --> RV["hx-review<br/>relecteurs indépendants"]
  RV --> HC{"hx confidence<br/>M · ship.auto · score ≥ seuil"}
  HC -->|"sous le seuil, plafond atteignable"| FX["boucle de correction<br/>mineurs · relecture neuve"] --> HC
  HC -->|non : rapport, l'utilisateur décide| SH["/hx-ship<br/>archive (dernier commit) · PR"]
  HC -->|oui : livraison automatique| SH
  SH -.->|automatique| PR["hx-review --pr<br/>revue en commentaire"]
  SH --> L[hx-learn]
  L -.->|générique| HX[(Harness)]
```

| Piste | Quand | Artefacts OpenSpec | Contrôles en plus |
|---|---|---|---|
| **S** | Diff descriptible en une phrase, aucun comportement spécifié ne change | aucun | `hx check` |
| **M** | Fonctionnalité ou changement de comportement | proposal + delta specs + tasks | `validate --strict`, traçabilité |
| **L** | Archi, contrat d'API, migration | + `design.md` + ADR | design et ADR validés **avant** le run |

**En M et L, trois temps :**

1. **Cadrage** (avec l'utilisateur) — jusqu'à la porte, **seul arrêt prévu**. L'utilisateur y vérifie que la spec dit ce qu'il a demandé (`x-validated`). En M avec `design.md` et en L, un `hx-architect` neuf conteste d'abord le cadrage.
2. **Run** (sans lui) — `hx-implement` → `hx-verify` → `hx-review`, dans le worktree du change. Arrêt seulement sur un blocage listé. Finit par un rapport : hypothèses à confirmer, revue, mineurs.
3. **Livraison** (l'utilisateur) — un clic à la question « Livraison » : mineurs et livraison en un geste, puis `/hx-ship`. L'archive reste le dernier commit. **Livraison automatique** (piste M, `ship.auto`) : si `hx confidence` l'autorise, le run enchaîne `/hx-ship`, ouvre la PR en brouillon, attend la CI, puis `hx-review --pr` publie en commentaire les constats du run et une relecture du seul code ajouté depuis (`hx review-delta`). Score sous le seuil mais plafond atteignable : **boucle de correction** d'abord (mineurs appliqués, diff relu par des sous-agents neufs, au plus `ship.max_rounds` tours). Jamais de merge.

> **Pourquoi un worktree par run ?** `trace` et `pistes` portent sur tous les changes d'un dossier : deux changes au même endroit se gêneraient. Le dossier principal reste libre pour cadrer le suivant.
>
> **Dans Desktop : un change, une session.** Une session créée avec l'option **Worktree** porte le change du cadrage à la PR : pas de changement de session, aucune commande à taper. Depuis le dossier principal, `hx worktree` crée le worktree et la session y entre (outil `EnterWorktree`) : le run part sans nouvelle session.

Les critères de piste vivent dans `hx-triage` seul. Sur un projet existant sans specs, `hx-discover` dérive d'abord des specs depuis le code.

---

## 3. Architecture du harness

### 3.1 Générique ou spécifique

| | **Générique** | **Spécifique** |
|---|---|---|
| Source | le template, mis à jour par `copier update` | `/hx-setup`, une fois par projet |
| Fichiers | `CLAUDE.md`, `.claude/` (skills, agents, rules, settings), `.harness/hx.mjs`, `hooks.mjs`, `adapters.mjs`, `config.schema.json`, `versions.json`, `openspec/config.yaml`, `hx-check.yml` | `.harness/config.json`, `project.md`, `ci/setup/action.yml`, `.claude/rules/stack-*.md`, `dependabot.yml`, `CODEOWNERS`, config `arch` et lint des commentaires |
| Conflits à la mise à jour | fusion à 3 voies | **aucun** : absents du template ou `_skip_if_exists` |

**Troisième catégorie : le généré.** `AGENTS.md`, `.codex/`, `.agents/`, `.opencode/`, `.dsh/` et `.vibe/` ne viennent ni du template ni de `/hx-setup` : `hx adapters` les tire du générique et du spécifique du projet (§4.4). Ils sont commités, jamais édités ; `.harness/adapters.json` en tient la liste.

### 3.2 Le contrat de commandes

`.harness/config.json` est **la seule interface entre le harness et la stack**. Il gère le multi-stack par composants ; chaque commande s'exécute dans le dossier de son composant.

```jsonc
{
  "version": 1,
  "components": {
    "api": { "path": "src/Api", "stack": "dotnet",
             "commands": { "test": "dotnet test", "lint": "dotnet format --verify-no-changes", "arch": "dotnet test ../../tests/Architecture" } },
    "web": { "path": "web", "stack": "node",
             "commands": { "test": "npm run test", "test-file": "npx vitest run {file}", "lint": "npm run lint", "typecheck": "npm run typecheck" } }
  },
  "architecture": { "style": "feature-first", "level": 1, "features": { "facturation": 2 } },
  "trace": { "min_coverage": 100 },
  "tracks": { "S": { "spec": false }, "M": { "spec": true, "design": "optional" }, "L": { "spec": true, "design": "required", "adr": "required" } },
  "ship": { "auto": false, "min_confidence": 80, "max_rounds": 3 },
  "adapters": { "models": { "codex": { "haiku": "<modèle léger>" } } }
}
```

JSON plutôt que YAML : `hx` n'a aucune dépendance et Node le lit nativement.


| Commande `hx` | Rôle |
|---|---|
| `check [--fast]` | Tous les contrôles (§4.3). **Jamais vert sans test exécuté.** |
| `run <cmd> [--file]` | Une commande du contrat, sur tous les composants ou celui du fichier |
| `doctor` | Installation saine, commandes qui passent, retard sur le dernier tag ; par autre harness : CLI, approbation du projet, pont de hooks |
| `detect [--write]` | Propose composants et commandes depuis les manifestes |
| `worktree <change>` | Branche + worktree pour le run d'un change validé |
| `status` · `stats` | État des runs · mesures d'élagage des changes archivés |
| `confidence <change>` | Indice de confiance d'un run terminé : sortie 0 si `/hx-ship` peut partir seul ; plafond atteignable et suite |
| `ship-gate [<change>]` | Garde de livraison : sortie 0 sur décision de l'utilisateur ou si `hx confidence` l'autorise. `openspec archive` l'applique aussi |
| `adapters [--tools …] [--check]` | Génère les fichiers des autres harness ; `--check` : 1 si l'un est périmé ; `--parity` : tableau de parité |
| `trace` · `migrate` · `openspec` | Scénarios ↔ tests · clés nouvelles du contrat · OpenSpec épinglé (archive gardée) |

Détail complet : `node .harness/hx.mjs help`.

### 3.3 `/hx-setup`

```mermaid
flowchart LR
  D["1. Détecter<br/>manifestes"] --> C["2. Proposer<br/>composants + commandes"]
  C --> X["3. Exécuter<br/>chaque commande<br/>(preuve)"]
  X --> R["4. Rédiger<br/>rules stack · lint · carte · CI"]
  R --> V["5. Valider<br/>tu relis le diff"]
```

Projet existant : les rules de stack viennent des conventions observées dans le code. Projet neuf : conventions par défaut. Relançable à tout moment (nouveau composant…).

### 3.4 Copier et OpenSpec

**Copier** installe dans un projet nouveau ou existant, met à jour par fusion à 3 voies, et marche en session cloud car tout est commité ([ADR-001](adr/001-copier-moteur-de-template.md)). Pas de plugin utilisateur en complément ([ADR-003](adr/003-plugin-utilisateur-non-retenu.md)). `copier.yml` reste minimal : la source fait foi.

`copier.yml` pose cinq questions, dont `tools` (autres harness, vide par défaut). Ses tâches lancent `openspec init` pour Claude Code et les harness choisis, `hx migrate` à la mise à jour, puis `hx adapters`.

**OpenSpec** est une dépendance centrale assumée, épinglée, au contrat testé ([ADR-004](adr/004-openspec-dependance-centrale.md)). Points d'accroche, sans fork :

| Point | Usage |
|---|---|
| `config.yaml` | Contexte (renvoi vers `CLAUDE.md`), règles d'écriture par artefact, `apply` renvoyé vers `hx-implement` |
| `.openspec.yaml › x-*` | `x-track`, `x-validated`, mesures `x-gate-*`, `x-review-*` (comptés par `hx review-record` depuis le journal `review.jsonl`, dont `x-review-unreviewed`, `x-review-rounds` et `x-review-head`) et `x-run-assumptions` (lues par `hx stats` et `hx confidence`) |
| Markdown des specs et changes | Lu directement par `hx trace`, les pistes et les hooks : rapide, hors ligne |
| CLI `--json` | Utilisée par les skills ; chaque hypothèse est vérifiée par le test de contrat |
| Schéma custom | **Non** : pas d'héritage de schéma, un fork serait à maintenir |

---

## 4. Composants

### 4.1 Skills et agents

| Skill | Rôle |
|---|---|
| `hx-setup` | Personnalisation assistée à la stack (§3.3) |
| `hx-triage` | Classer en S/M/L ; porte de cadrage (choix cliquable) ; run dans la session si elle est dans un worktree |
| `hx-clarify` | ≤ 5 questions avant la proposition |
| `hx-tdd` · `hx-debug` | Rouge → vert → refactor · reproduire → isoler → corriger |
| `hx-implement` | Boucle unique, TDD et commit par tâche, relecture indépendante à la fin (`hx-review`) ; exige `x-validated` ; enchaîne le run |
| `hx-verify` | Aucune fin déclarée sans preuve fraîche |
| `hx-review` | Relecteurs en parallèle, filtre des faux positifs, rapport `run-report.md`, boucle de correction si le score est sous le seuil mais atteignable ; constats consignés dans `review.jsonl`, compteurs par `hx review-record` ; `--pr` : seul le code ajouté depuis la revue du run est relu (`hx review-delta`), publié en commentaire de PR |
| `hx-ship` | Base reprise, archive en dernier commit, PR, suivi CI ; lancé par un clic « livrer » de l'utilisateur, ou seul si `hx confidence` l'autorise |
| `hx-update` | Mise à jour du harness (`copier update`), conflits tranchés en choix cliquables, sans commande à taper |
| `hx-adr` · `hx-learn` · `hx-discover` | ADR « besoin d'abord » · capitaliser une leçon · specs depuis le code existant |
| `hx-security-audit` · `hx-explain` · `hx-dream` | **À la demande** : CVE et injections SQL · pédagogie pour non-développeur · consolider la mémoire du projet |

| Agent | Rôle | Écrit ? |
|---|---|---|
| `hx-explorer` | Cartographier le code et l'impact (modèle `haiku`) | non |
| `hx-implementer` | Réaliser **une** tâche lourde, isolée ou parallèle en TDD, à la demande de `hx-implement` | oui |
| `hx-spec-reviewer` | Le code respecte-t-il les scénarios ? | non |
| `hx-code-reviewer` | Qualité, simplicité, sur-ingénierie, règle de dépendance | non |
| `hx-security-reviewer` | Secrets, injection, dépendances | non |
| `hx-verifier` | Exécuter et prouver | non |
| `hx-architect` | Décisions besoin d'abord (§5) | non |

Seul `hx-explorer` fixe son modèle ; les autres héritent de la session. Hors de Claude Code, ce modèle se nomme dans `adapters.models` (§3.2). « Non » = lecture + shell, sans Edit ni Write.

### 4.2 Rules et hooks

| Rule | S'applique à | Contenu |
|---|---|---|
| `CLAUDE.md` | toujours | Carte : principes, workflow, contrat. Importe `.harness/project.md`. ≤ 100 lignes. |
| `openspec` | `openspec/**` | SHALL/MUST, scénarios WHEN/THEN testables |
| `testing` | fichiers de test | Tag `@scenario`, un comportement par test |
| `architecture` | fichiers source | Feature-first, règle de dépendance, « pas de besoin, pas de couche » |
| `comments` | fichiers source | Comme le code voisin ; un commentaire qui contredit le code est bloquant |
| `stack-*` | globs de la stack | Idiomes et conventions, rédigés par `/hx-setup` |

| Hook | Action |
|---|---|
| `SessionStart` | Affiche les changes en cours (tous worktrees) et la prochaine action de chacun ; « go » lance un run validé ; propose « Capitaliser et nettoyer » pour un worktree mergé ; installe la CLI OpenSpec si absente |
| `PreToolUse` | Rappel à Claude quand il édite une spec principale ou un fichier qui décide de ce qui s'exécute ; refuse `openspec-apply-change` au profit de `hx-implement` ; refuse `/hx-ship` lancé par Claude sans choix « livrer » de l'utilisateur ni livraison automatique permise. **Ne demande jamais confirmation.** |
| `PostToolUse` | Lint du fichier édité ; contrat cassé → retour à Claude ; réponse à la question « Livraison » consignée pour `PreToolUse` |
| `UserPromptSubmit` | Note « livre <change> » (ou un refus) comme une décision de livraison, au même titre qu'un clic |
| `Stop` | D'après git : lint + typecheck des composants modifiés ; signale les chemins protégés modifiés, quel que soit l'outil |

**Pas de confirmation imposée** : personne ne relit une confirmation répétée, et elle interromprait le mode Auto. Les actions risquées reviennent au mode de permission. `permissions.deny` interdit d'éditer `hx.mjs`, `hooks.mjs`, `adapters.mjs` et `versions.json`.

**Le mode Auto ne garde pas tout.** Son classifieur juge les commandes, pas les éditions de fichiers dans le projet : une évaluation indépendante en trouve 36,8 % hors de son périmètre ([étude](research/harness-industrie-2026-11.md#11-sécurité-incidents-et-gouvernance)). Le sandbox de Claude Code, lui, ne couvre que les commandes shell, ni Edit, ni Write, ni les hooks. Les gardes du harness ne reposent donc sur aucun des deux et restent déterministes :

| Garde | Ce qu'elle tient |
|---|---|
| `permissions.deny` | outils du harness non modifiables |
| Hook `PreToolUse` | `/hx-ship` sans décision de l'utilisateur, `openspec-apply-change` |
| `hx ship-gate`, `hx openspec archive` | pas d'archive sans décision de l'utilisateur ni indice suffisant, **quel que soit le harness** (un hook ne voit pas toujours le lancement d'un skill) |
| Hook `Stop` | chemins protégés modifiés, quel que soit l'outil (Bash compris) |
| `hx confidence` | aucune livraison seule d'un change qui touche `.harness/`, `.claude/`, `.github/`, `CLAUDE.md`, `AGENTS.md` ou les fichiers d'un autre harness |
| `hx doctor` | Claude Code ≥ 2.1.260 (tous les correctifs de sécurité publiés) ; sandbox signalé s'il manque à la livraison automatique ou s'il peut repasser hors sandbox en silence |

Le sandbox reste **opt-in** (`/hx-setup`, étape 13) : désactivé par défaut dans Claude Code, absent sous Windows natif, réseau à ouvrir domaine par domaine. Activé, il exige `failIfUnavailable`.

### 4.3 Contrôles (`hx check`, identiques en local et en CI)

| Étape | Vérifie |
|---|---|
| `openspec` · `archives` | Specs et changes valides (`--strict`) ; tâches des changes archivés toutes faites |
| `pistes` | `x-track` présent et valide sur chaque change ; artefacts exigés par la piste ; ADR cités existants |
| `trace` | Chaque scénario a un test tagué `@scenario` (échec une fois les tâches cochées) ; couverture des specs ≥ seuil ; pas de scénarios homonymes ni de tag orphelin |
| `adapters` | Avec d'autres harness : aucun fichier généré périmé par rapport à sa source |
| `lint` · `typecheck` · `arch` · `test` | Commandes du contrat, par composant |

Dans un projet, ces contrôles tournent par le workflow [`hx-check`](../template/.github/workflows/hx-check.yml.jinja), installé avec le template.

### 4.4 Autres harness

Claude Code reste la source. `hx adapters` génère pour Codex, OpenCode, Antigravity, DeepSeek Harness et Mistral Vibe ce que chacun sait lire ([ADR-005](adr/005-autres-harness-generes.md)).

```mermaid
flowchart LR
  S["Source<br/>CLAUDE.md · .claude/ · project.md"] -->|hx adapters| G["Généré<br/>AGENTS.md · .codex/ · .opencode/ · .agents/ · .dsh/"]
  G -->|hook du harness| T["adapters.mjs<br/>traduit entrée et sortie"]
  T --> H["hooks.mjs<br/>les handlers de Claude Code"]
  S -.->|hx check · hx doctor| D{{périmé ?}}
  G -.-> D
```

| Pièce | Claude Code | Codex | OpenCode | Antigravity | DeepSeek Harness |
|---|---|---|---|---|---|
| Consignes | `CLAUDE.md` | `AGENTS.md` | `AGENTS.md` | `AGENTS.md` | `AGENTS.md` |
| Skills | `.claude/skills/` | `.agents/skills/` | lit `.claude/skills/` | `.agents/skills/` | `.agents/skills/` |
| Sous-agents | `.claude/agents/*.md` | `.codex/agents/*.toml` | `.opencode/agents/*.md` | `.agents/agents/*.md` | outil `subagent` |
| Rules | `.claude/rules/` | injectées par hook | injectées par plugin | `.agents/rules/` | injectées par hook |
| Hooks | `settings.json` | `.codex/hooks.json` | plugin `hx-harness.js` | `.agents/hooks.json` | pont + `.dsh/hooks.json` |
| Permissions | `settings.json` | `.codex/rules/` | `.opencode/opencode.json` | hook `PreToolUse` | préréglages |

Trois règles tiennent l'ensemble :

- **Un seul comportement.** Chaque harness appelle `.harness/hooks.mjs --tool <harness>` ; `adapters.mjs` traduit son protocole vers celui de Claude Code, puis la réponse dans l'autre sens. La logique n'existe qu'une fois.
- **Pas de dérive.** Un fichier généré périmé fait échouer `hx check` et `hx doctor` ; le hook de démarrage le signale.
- **Pas de recul silencieux.** Chaque capacité a un niveau par harness (natif, équivalent, dégradé, absent), déclaré dans `adapters.mjs` et publié dans [`parite.md`](parite.md). Le job CI [`parité des harness`](../.github/workflows/ci.yml) prouve chaque niveau et refuse un harness sous 66 %.

---

## 5. Architecture des projets

> **Feature-first** (code rangé par fonctionnalité) + **règle de dépendance** de la Clean Architecture (le métier ne dépend ni du framework ni des I/O). Au niveau que le besoin justifie, **pas plus**.

### 5.1 Le besoin d'abord

```mermaid
flowchart LR
  B["1. Besoin<br/>quel problème ?"] --> Q{"Besoin réel<br/>aujourd'hui ?"}
  Q -->|non| N["Ne rien ajouter<br/>+ noter le signal<br/>qui changerait l'avis"]
  Q -->|oui| O["2. Options<br/>dont « ne rien changer »"]
  O --> T["3. Compromis<br/>coût · réversibilité"]
  T --> D["4. Décision minimale<br/>+ déclencheur de révision"]
```

- **Pas de besoin, pas de couche** : toute abstraction cite le besoin qu'elle sert.
- Toujours présenter « ne rien changer » et l'option la plus simple.
- Proposer le niveau minimal, et le **signal** qui ferait passer au suivant.
- Réserver les ADR aux **portes à sens unique** : schéma de données, API publique, découpage en services.
- Aucun pattern par réflexe (CQRS, event sourcing, microservices, repository générique…).

### 5.2 Échelle de niveaux

| Niveau | Forme | Quand | Coût |
|---|---|---|---|
| **0 · Simple** | Un module | Script, POC | nul |
| **1 · Feature-first** *(défaut)* | Un dossier par feature, tranche verticale complète, sans abstraction | La plupart des projets solo | faible |
| **2 · + domaine isolé** | Domaine pur, ports et adaptateurs aux seules frontières qui en ont besoin | Métier non trivial, I/O à isoler, plusieurs points d'entrée | moyen |
| **3 · Monolithe modulaire** | Modules à contrats publics, ports et adaptateurs systématiques | Plusieurs sous-domaines, longue durée de vie | élevé |
| *4 · Distribué* | Services séparés | Besoin **prouvé** : quasi jamais en solo | très élevé |

Le niveau se décide **par feature**, sur un signal observé, jamais par anticipation.

### 5.3 Forme du code

```
src/
├── features/
│   ├── facturation/            # niveau 2 : le métier le justifie
│   │   ├── creer-facture/      # tranche : entrée + logique + tests
│   │   ├── domain/             # règles pures, sans dépendance externe
│   │   └── adapters/           # BDD, API externes
│   └── clients/                # niveau 1
│       └── lister-clients/
├── shared/                     # noyau minimal et nommé, pas de « utils »
└── app/                        # composition : injection, routes, config
```

| Règle de dépendance (vérifiée par `hx run arch`) |
|---|
| Une feature n'importe que le contrat public d'une autre |
| `domain/` ne dépend ni du framework, ni des I/O, ni de `adapters/` |
| Aucune feature ne dépend de `app/` ; `shared/` ne dépend d'aucune feature |

Outils de `hx run arch`, choisis par `/hx-setup` : dependency-cruiser (TS), import-linter (Python), NetArchTest (.NET), go-arch-lint (Go), ArchUnit (Java). `hx-code-reviewer` signale aussi la **sur-ingénierie**.

**Gabarit ADR** (`hx-adr`) : Besoin → Contexte → Options (dont « ne rien changer ») → Décision minimale → Conséquences → Révision (réversible ou sens unique, signal de réouverture).

---

## 6. Qualité du template

Un seul workflow, [`ci.yml`](../.github/workflows/ci.yml) ([exécutions](https://github.com/PatayEnCroute/Harness/actions/workflows/ci.yml)), sur chaque PR et chaque push sur `main`.

| Test | Vérifie | Commande | Job CI | Fichiers |
|---|---|---|---|---|
| Unitaires | `hx`, hooks, générateur des autres harness, correcteurs des evals, lanceur | `npm test` | `unit` (Linux, macOS, Windows) | [`tests/*.test.mjs`](../tests/) |
| Lint du template | Format `SKILL.md` et YAML strict, agents en lecture seule, budgets, références `hx-*`, Unicode invisible, actions épinglées | `npm test` | `unit` | [`template.test.mjs`](../tests/template.test.mjs) |
| Lint shell | Tous les scripts `*.sh` | `shellcheck` | `lint (shellcheck)` | — |
| Contrat OpenSpec | Chaque hypothèse sur la version épinglée | `npm run test:contract` | `contrat OpenSpec (réseau)` | [`openspec-contract.test.mjs`](../tests/openspec-contract.test.mjs) |
| E2E | 5 stacks · cycle OpenSpec complet (garde de livraison comprise) · `copier update` · lanceur `npx` | `npm run e2e` | `e2e (<stack>)`, `e2e (cycle OpenSpec)`, `e2e (copier update)`, `e2e (lanceur npx)` | [`e2e.sh`](../tests/e2e.sh), [`e2e-openspec.sh`](../tests/e2e-openspec.sh), [`e2e-update.sh`](../tests/e2e-update.sh), [`e2e-launcher.sh`](../tests/e2e-launcher.sh) |
| Parité des harness | Tableau à jour, plancher de 66 % ; structure des fichiers générés ; mêmes décisions de hooks dans le protocole de chaque harness | `npm run parity` | `parité des harness` | [`parity.mjs`](../scripts/parity.mjs), [`parity.test.mjs`](../tests/parity.test.mjs), [`adapters.test.mjs`](../tests/adapters.test.mjs) |
| E2E des harness | Installation avec les cinq harness, dérive, retrait ; fichiers validés par la CLI Codex, le schéma officiel d'OpenCode, les parseurs TOML et YAML | `tests/e2e-adapters.sh` | `parité des harness` | [`e2e-adapters.sh`](../tests/e2e-adapters.sh), [`validate-adapters.py`](../tests/validate-adapters.py) |
| Evals | Agents headless notés de façon déterministe ; A/B `--without <skill>` pour l'élagage | `npm run evals` | aucun : en local | [`evals/`](../evals/README.md) |

**Limite assumée** : le plugin OpenCode, les hooks Antigravity et le pont DeepSeek ne tournent sur aucun binaire en CI ; ils sont rejoués dans leur protocole documenté. Les evals ne couvrent que Claude Code.

<details>
<summary><b>Arborescences</b> : repo Harness et projet installé</summary>

<table><tr><td>

```
Harness/
├── bin/harness.mjs       # lanceur npx
├── INSTALL.md            # installation par un agent
├── copier.yml
├── template/             # ce qui atterrit dans le projet
│   ├── CLAUDE.md
│   ├── .claude/          # 16 skills, règles steward, 7 agents, 4 rules, settings
│   ├── .harness/         # hx.mjs, hooks.mjs, adapters.mjs, config…
│   ├── openspec/config.yaml
│   └── .github/          # si ci
├── scripts/parity.mjs    # tableau de parité des harness
├── scripts/sync-pins.mjs # SHA d'actions du template alignés sur ci.yml
├── tests/                # unit, contrat, parité, e2e (5 stacks, 5 harness)
├── evals/
└── docs/                 # PLAN, ADR, parité, élagage, research
```

</td><td>

```
mon-projet/
├── .copier-answers.yml   # version du template
├── CLAUDE.md             # importe project.md
├── AGENTS.md  .codex/  .opencode/  .agents/  .dsh/   # générés, si tools
├── .claude/              # hx-* + openspec-*, stack-*.md
├── .harness/
│   ├── config.json       # ← personnalisé
│   ├── project.md        # ← personnalisé
│   ├── ci/setup/         # ← personnalisé
│   ├── adapters.json     # harness choisis, fichiers générés
│   └── hx.mjs  hooks.mjs  adapters.mjs …
├── openspec/             # config, specs, changes
├── .github/
└── docs/                 # adr, learnings
```

</td></tr></table>

Les scripts `hx` sont en `.mjs` sans dépendance (OpenSpec impose déjà Node ≥ 20.19), et jamais dans un dossier `bin/` côté projet : les `.gitignore` .NET l'ignorent.

</details>

---

## 7. Roadmap

| Phase | Apport | Version |
|---|---|---|
| **P0 Socle** ✅ | Copier, contrat de commandes, `/hx-setup`, CI du template | — |
| **P1 Boucle de base** ✅ | Triage, TDD, implement, verify, review, ship ; agents, rules, hooks | — |
| **P2 Qualité** ✅ | `hx trace`, relecteurs sécurité et vérif, evals, contrat OpenSpec | — |
| **P3 Extensions** ✅ | `hx-discover`, revue d'élagage, ADR 001 à 003 (ADR-004 en v0.2.0) | — |
| **P4 Fiabilité** ✅ | Plus de faux verts, hook `Stop` fondé sur git, chemins protégés | v0.3.0 |
| **P5 Démarrage** ✅ | Lanceur `npx`, `INSTALL.md` | v0.4.0 |
| **P6 Runs sans interruption** ✅ | Porte de cadrage, `hx worktree`, rapport de fin de run | v0.5.0 |
| **P7 Desktop et livraison** ✅ | Un change par session, choix cliquables, `/hx-update`, livraison automatique (`hx confidence`, boucle de correction, revue de PR) | non publiée |
| **P8 Mesurer avant d'ajouter** ✅ | Voir ci-dessous | non publiée |
| **P9 Autres harness** ✅ | Codex, OpenCode, Antigravity, DeepSeek Harness et Mistral Vibe générés depuis la source Claude Code ; parité mesurée en CI ; garde de livraison dans `hx` ; `hx doctor` par harness (§4.4) | non publiée |

**P8 : mesurer avant d'ajouter.** Le harness a grossi plus vite qu'il n'a été mesuré : aucun A/B `--without` n'a été mené ([`elagage.md`](elagage.md)). **Aucune nouvelle fonction avant la fin des étapes 1 et 2.** Dans l'ordre :

| # | Étape | Contenu | Fini quand |
|---|---|---|---|
| 1 ✅ | **Evals complètes** | Chaque résultat enregistre aussi l'effort, le mode de permission et les tokens (entrée, pic de contexte) | colonnes présentes dans `evals/results/` |
| 2 ✅ | **A/B des composants fragiles** | `--runs 10 --without` sur `hx-triage`, `hx-tdd`, `hx-implement`, hook `PostToolUse` ; puis une campagne sur Opus 5.5. Bruit ~6 points : seul un grand écart de réussite ou de coût décide | une ligne par composant dans le journal d'élagage |
| 3 ✅ | **Run robuste** (P14) | Journal de run (`run-log.md` : hypothèses, décisions par tâche), que les tâches suivantes respectent et dont `hx-review` tire les hypothèses du rapport ; hook qui réinjecte l'état après un compactage | eval avec compactage forcé : le run va au rapport, hypothèses intactes |
| 4 ✅ | **Sécurité du run autonome** | `hx doctor` exige une version minimale de Claude Code ; `/hx-setup` propose le sandbox en option ; PLAN §4.2 : l'auto mode ne juge pas les éditions de fichiers, les gardes du harness restent déterministes | `hx doctor` le vérifie |
| 5 ✅ | **Élaguer** | Retirer ce que l'étape 2 ou Claude Code rend inutile (P9, P13) | journal d'élagage à jour |

**Bilan de l'étape 2** (Sonnet 5.5 et Opus 5.5, [journal](elagage.md#journal)) :

| Composant | Verdict | Suite (étape 5) |
|---|---|---|
| `hx-triage` | **Gardé** : sans lui, 0/10 sur `gate-stops` avec les deux modèles | — |
| `hx-tdd` | Gardé sur l'ancien `tdd-s` ; sur la piste S, les bugs vont à `hx-debug` et le comportement nouveau en M | re-mesurer sur le nouveau `tdd-s` (correctif) |
| `hx-implement` | **Replié en boucle unique le 09/12/2026** : `implement-m5` Sonnet, 10/10 contre 9/10, coût −51 % | mesurer Opus (`--variant sous-agent-par-tache`) |
| Hook `PostToolUse` | Non mesurable : aucun `lint-file` dans les projets de démo | scénario avec un vrai linter |

**Décision (07/11/2026)** : rien n'est retiré. L'utilisateur garde `hx-implement`, `hx-tdd` et le hook `PostToolUse` malgré les questions ouvertes ci-dessus ; elles reviendront à la prochaine revue d'élagage (nouvelle génération de modèles, ou au plus tard dans un trimestre). Le gel des nouvelles fonctions est levé.

À ignorer tant qu'aucun besoin n'est observé : agent teams, Agent Plugins, A2A, serveur MCP `hx`, evals par harness, mémoire automatique, `/goal` comme fin de run (juge sans outils, contraire à P6).

**Leçons de la réalisation**, désormais encodées :

- **Ne pas bloquer `openspec/specs/`** : l'archive y écrit légitimement. Rappel à Claude, signalement en fin de tour.
- **Pas de confirmation imposée** : personne ne la relit, et elle casse le mode Auto.
- **`Purpose` ≥ 50 caractères** pour une nouvelle capability, sinon `validate --strict` la refuse après l'archive.
- **`state` décide, pas `missingPrerequisites`** : bug révélé par l'eval `implement-m`, couvert par le contrat.
- **Une garde qui compte ne vit pas que dans un hook** : Codex ne montre pas aux hooks le lancement d'un skill. La garde de livraison est dans `hx` (`ship-gate`, `openspec archive`).
- **YAML strict dans les frontmatters** : Claude Code tolère une valeur non citée qui contient « : » ; les parseurs des autres harness refusent le skill. Un test l'interdit.
- **Jamais de dossier `bin/`** pour les scripts du harness ; `hx doctor` vérifie qu'aucun n'est ignoré par git.

---

## 8. Risques

| Risque | Mitigation |
|---|---|
| OpenSpec évolue vite | Version épinglée, tests de contrat, critères de sortie ([ADR-004](adr/004-openspec-dependance-centrale.md)) |
| Le run s'écarte de l'intention | Spec validée à la porte avant tout code ; choix non tranchés remontés en hypothèses dans le rapport |
| `/hx-setup` se trompe de commande | Il exécute chaque commande avant de l'écrire ; `hx doctor` revérifie |
| L'architecte sur-conçoit | Besoin d'abord, option la plus simple obligatoire ; `hx-code-reviewer` signale l'abstraction sans besoin |
| Conflits ou projets en retard | Spécifique hors template ; `hx doctor` détecte conflits et retard ; `hx migrate` complète le contrat |
| Stack exotique, monorepo | Toute commande shell acceptée ; composants multi-stack |
| Un autre harness change de format (hooks, sous-agents) | Une seule couche à corriger (`adapters.mjs`) ; fichiers validés en CI par de vrais outils là où c'est possible ; `hx doctor` par harness ; sinon, vu à l'usage (§6) |
| Un harness prend du retard sur Claude Code | Niveaux de parité prouvés en CI, plancher de 66 %, tableau publié ([`parite.md`](parite.md)) |
| Fichier généré édité à la main, ou périmé | `hx check`, `hx doctor` et le hook de démarrage le signalent ; `hx adapters` régénère |
| Livraison automatique d'un mauvais change | Opt-in, piste M seule ; indice calculé sur les fichiers et git, pas sur l'avis de l'agent ; PR en brouillon, revue en commentaire (constats du run + code ajouté depuis) ; jamais de merge |
| Lourdeur | Pistes S/M/L ; élagage mesuré |
| Valeur du harness non démontrée face aux modèles forts | P12 ; A/B de P8 avant toute nouvelle fonction |
| Claude Code rend un composant natif | P13 ; changelog de Claude Code relu à chaque revue d'élagage |
| Run interrompu ou compacté : hypothèses perdues, reprise à l'aveugle | P14 ; journal de run et réinjection par hook (P8, étape 3) |
| Dépôt piégé pendant un run autonome (config, hooks, git) ; auto mode aveugle aux éditions | Version minimale de Claude Code, sandbox en option, gardes déterministes (P8, étape 4) |

---

## 9. Décisions

| Question | Décision |
|---|---|
| Outil IA | **Claude Code** en source ; Codex, OpenCode, Antigravity, DeepSeek Harness et Mistral Vibe générés ([ADR-005](adr/005-autres-harness-generes.md), [parité](parite.md)) |
| Moteur de template | **Copier** ([ADR-001](adr/001-copier-moteur-de-template.md)) |
| Usage | **Projets solo**, fichiers commités dans le projet |
| Plugin utilisateur | **Non** : les skills dépendent des fichiers du projet ([ADR-003](adr/003-plugin-utilisateur-non-retenu.md)) |
| CI | **GitHub Actions** |
| Stack | **Agnostique** : contrat de commandes + `/hx-setup` |
| OpenSpec | **Dépendance centrale**, épinglée, contrat testé ([ADR-004](adr/004-openspec-dependance-centrale.md)) |
| Archive OpenSpec | **Dernier commit de la PR** : `main` a toujours code et specs cohérents |
| Architecture | **Feature-first + règle de dépendance**, niveau proportionné au besoin (§5) |
| Hook sur `openspec/specs/` | **Rappel**, ni blocage ni confirmation |
| Modèle des agents | **Hérité de la session**, sauf `hx-explorer` (`haiku`) ; pour les autres harness, `adapters.models` de `.harness/config.json`, vide par défaut |
| Garde de livraison | **Dans `hx`** (`ship-gate`, `openspec archive`), en plus du hook : valable pour tout harness |
| Parité des harness | **Mesurée, pas promise** : niveau par capacité, prouvé en CI, plancher de 66 % |
| Nouvelles fonctions | Gel levé le 07/11/2026, après les étapes 1 et 2 de P8 |
| Place de l'humain en M/L | **Une porte, au cadrage**, puis run sans interruption et livraison par l'utilisateur (ou seule si `hx confidence` l'autorise, merge toujours humain). Le but n'est pas un agent sans humain : l'utilisateur cadre le change suivant pendant le run. |
