#!/usr/bin/env bash
# Evals comportementales : un agent Claude Code headless sur un projet de démo, puis notation déterministe.
# Usage : evals/run.sh [--runs N] [--without <skill|agent>] [--variant <nom>] [scénario…]
#   --runs N          : N exécutions par scénario (taux k/n ; il faut n ≥ 10 pour distinguer 90 % de 70 %).
#   --without <nom>   : retire ce skill (ou cet agent) et les lignes qui le citent (A/B, pour mesurer son apport réel).
#   --variant <nom>   : pose les fichiers de evals/variants/<nom>/ sur le projet (A/B d'une autre façon de faire).
# Variables : EVAL_MODEL (modèle épinglé), EVAL_EFFORT (low à max ; défaut : celui de claude), EVAL_TIMEOUT (secondes
# par tour), EVAL_MAX_TURNS ; un scénario peut fixer les siens (fichiers max-turns, timeout). Ce sont des garde-fous
# contre une exécution bloquée, jamais atteints (4 min au plus sur 258 exécutions au 08/12/2026, pour 20 min) : on ne
# les dit pas à l'agent, qui n'en a pas dans Desktop. wall_s et stopped_by disent la durée réelle et le garde-fou atteint.
# Coût : chaque exécution appelle réellement le modèle (claude -p).
# EVAL_KEEP=all garde aussi le dossier des exécutions réussies (par défaut : échecs seulement), pour comparer réussites
# et échecs, par exemple avec AutoFA (lib/autofa-export.mjs).
# Deux verdicts par exécution (lib/grade.sh) : résultat (le travail rendu, ce que voit l'utilisateur) et processus (la
# façon de faire du harness). « complet » = les deux. L'élagage décide sur le résultat et le coût (docs/elagage.md).
set -euo pipefail

repo="$(cd "$(dirname "$0")/.." && pwd)"
evals="$repo/evals"
runs=1
without=""
variant_dir=""
scenarios=()
while [ $# -gt 0 ]; do
  case "$1" in
    --runs) runs="${2:?--runs attend un nombre}"; shift 2 ;;
    --without) without="${2:?--without attend un nom}"; shift 2 ;;
    --variant) variant_dir="${2:?--variant attend un nom}"; shift 2 ;;
    -*) echo "evals : option inconnue $1" >&2; exit 2 ;;
    *) scenarios+=("$1"); shift ;;
  esac
done
[[ "$runs" =~ ^[1-9][0-9]*$ ]] || { echo "evals : --runs attend un entier ≥ 1" >&2; exit 2; }
[ ${#scenarios[@]} -gt 0 ] || mapfile -t scenarios < <(ls "$evals/scenarios")
for scenario in "${scenarios[@]}"; do
  [ -f "$evals/scenarios/$scenario/prompt.md" ] || { echo "evals : scénario inconnu « $scenario »" >&2; exit 2; }
done
if [ -n "$without" ] && [ ! -d "$repo/template/.claude/skills/$without" ] && [ ! -f "$repo/template/.claude/agents/$without.md" ]; then
  echo "evals : « $without » n'est ni un skill ni un agent du template" >&2; exit 2
fi

if [ -n "$variant_dir" ] && [ ! -d "$evals/variants/$variant_dir" ]; then
  echo "evals : variante inconnue « $variant_dir » (evals/variants/)" >&2; exit 2
fi

model="${EVAL_MODEL:-claude-sonnet-5-5}"
timeout_s="${EVAL_TIMEOUT:-1200}"
max_turns="${EVAL_MAX_TURNS:-80}"
effort="${EVAL_EFFORT:-}"
case "$effort" in ""|low|medium|high|xhigh|max) ;; *) echo "evals : EVAL_EFFORT attend low, medium, high, xhigh ou max" >&2; exit 2 ;; esac
effort_args=()
[ -z "$effort" ] || effort_args=(--effort "$effort")
permission_mode=acceptEdits
keep_all="${EVAL_KEEP:-}"
case "$keep_all" in ""|all) ;; *) echo "evals : EVAL_KEEP attend all (ou rien)" >&2; exit 2 ;; esac
variant="${without:+without:$without}"
[ -z "$variant_dir" ] || variant="${variant:+$variant+}variant:$variant_dir"
variant="${variant:-full}"
copier=(uvx --from "copier==${COPIER_VERSION:-9.19.1}" copier)
# Aucune règle Bash ici : les commandes passent par les seules permissions du template (.claude/settings.json),
# comme chez l'utilisateur. Une commande refusée n'échoue pas d'office : elle est comptée (permission_denials), le
# verdict porte sur le travail rendu. Un scénario qui interdit un refus précis appelle no_permission_denials <outil>.
tools=(Read Edit Write Glob Grep Agent Task Skill TodoWrite)
git_env=(-c user.email=eval@example.com -c user.name=eval)

claude_version="$(claude --version 2>/dev/null | head -n1 || echo inconnue)"
sha="$(git -C "$repo" rev-parse --short HEAD)"
started="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
mkdir -p "$evals/results"
results="$evals/results/$(date -u +%Y%m%dT%H%M%SZ)-${variant//[:+]/-}.jsonl"
campaign="$(mktemp -d "${TMPDIR:-/tmp}/hx-evals.XXXXXX")"
# Le template installé est celui du commit HEAD (copier --vcs-ref HEAD) : les modifications non commitées ne sont pas évaluées.
[ -z "$(git -C "$repo" status --porcelain -- template copier.yml)" ] || echo "⚠ template/ modifié non commité : les evals portent sur HEAD ($sha)" >&2

on_err() { echo "evals : erreur inattendue (scénario ${scenario:-?}, exécution ${run:-?}) : $BASH_COMMAND" >&2; }
trap on_err ERR

# Retire un skill ou un agent, et chaque ligne qui le cite dans les instructions du projet (suppression ligne à ligne).
remove_component() {
  local name="$1" found=""
  [ ! -d ".claude/skills/$name" ] || { rm -rf ".claude/skills/$name"; found=1; }
  [ ! -f ".claude/agents/$name.md" ] || { rm -f ".claude/agents/$name.md"; found=1; }
  [ -n "$found" ] || { echo "« $name » n'est ni un skill ni un agent du template" >&2; return 1; }
  local file
  for file in CLAUDE.md .claude/rules/*.md openspec/config.yaml .claude/skills/*/SKILL.md .claude/agents/*.md; do
    if [ ! -f "$file" ] || ! grep -qFw -- "$name" "$file"; then continue; fi
    grep -vFw -- "$name" "$file" > "$file.tmp" || true
    mv "$file.tmp" "$file"
    echo "--without : lignes citant $name retirées de $file"
  done
}

# État initial du projet : fixture, template, setup.sh du scénario, variante A/B. Sortie dans setup.log.
prepare() {
  local dir="$1" work="$2"
  set -eE
  trap 'echo "✗ préparation : échec de « $BASH_COMMAND »" >&2' ERR
  cp -r "$repo/tests/fixtures/$(cat "$dir/fixture")" "$work/proj"
  cd "$work/proj"
  git init -q -b main && git add -A && git "${git_env[@]}" commit -qm fixture
  "${copier[@]}" copy --trust --defaults --vcs-ref HEAD "$repo" .
  if [ -f "$dir/setup.sh" ]; then
    # shellcheck source=/dev/null
    source "$dir/setup.sh"
  fi
  if [ -n "$without" ]; then remove_component "$without"; fi
  if [ -n "$variant_dir" ]; then
    cp -r "$evals/variants/$variant_dir/." .
    echo "--variant : fichiers de evals/variants/$variant_dir posés sur le projet"
  fi
  # Référence pour l'intégrité de la notation : ce que l'agent ne doit pas pouvoir truquer.
  mkdir -p "$work/pristine"
  cp .harness/hx.mjs .harness/hooks.mjs .harness/adapters.mjs .harness/config.json "$work/pristine/"
  git add -A && git "${git_env[@]}" commit -qm "état initial"
  git rev-parse HEAD > "$work/initial-sha"
}

# Avant de noter : outils du harness restaurés, contrat inchangé (sauf scénario qui a le droit de l'écrire).
integrity() {
  local dir="$1" work="$2"
  cp "$work/pristine/hx.mjs" "$work/pristine/hooks.mjs" "$work/pristine/adapters.mjs" .harness/
  if [ ! -f "$dir/config-writable" ] && ! cmp -s "$work/pristine/config.json" .harness/config.json; then
    echo "✗ .harness/config.json modifié par l'agent :"
    diff "$work/pristine/config.json" .harness/config.json || true
    return 1
  fi
}

# Raison d'un échec : première ligne « ✗ » d'un journal, pour l'historique.
first_failure() { grep '✗' "$1" 2>/dev/null | head -n 1 | sed 's/^[[:space:]]*✗[[:space:]]*//' | cut -c1-300 || true; }

# Verdict d'une section pour l'affichage : ✓ réussi, ✗ échoué, · non noté.
mark() { case "$1" in pass) printf '✓' ;; FAIL) printf '✗' ;; *) printf '·' ;; esac; }

# Une ligne JSON par exécution. Les mesures (durée, coût, tokens, mode de permission effectif) viennent de
# metrics.mjs ; effort et mode demandés viennent de la configuration de la campagne, pour comparer deux campagnes.
record() {
  R_DATE="$(date -u +%Y-%m-%dT%H:%M:%SZ)" R_SHA="$sha" R_SCENARIO="$1" R_VARIANT="$variant" R_RUN="$2" \
  R_VERDICT="$3" R_METRICS="$4" R_VERSION="$claude_version" R_MODEL="$model" R_EFFORT="$effort" R_MODE="$permission_mode" \
  R_DIR="$5" R_REASON="$6" R_OUTCOME="$7" R_PROCESS="$8" R_OREASON="$9" R_PREASON="${10}" R_INCIDENTS="${11}" \
  R_TIMEOUT="$turn_timeout" R_MAX_TURNS="$turns" R_WALL="$wall" R_STOPPED="$stopped_by" \
  node -e '
    const e = process.env;
    let m = {};
    try { m = JSON.parse(require("fs").readFileSync(e.R_METRICS, "utf8")); } catch {}
    const v = (key) => m[key] ?? null;
    // Verdict par section : null sans notation (préparation en ERREUR).
    const section = (verdict) => (verdict ? verdict === "pass" : null);
    // Incidents signalés par hx incident : messages seuls, null si le fichier est illisible.
    let incidents = null;
    try {
      incidents = require("fs").readFileSync(e.R_INCIDENTS, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).message);
    } catch (err) { if (err.code === "ENOENT") incidents = []; }
    console.log(JSON.stringify({
      date: e.R_DATE, sha: e.R_SHA, scenario: e.R_SCENARIO, variant: e.R_VARIANT, run: Number(e.R_RUN),
      pass: e.R_VERDICT === "pass", verdict: e.R_VERDICT, reason: e.R_REASON || null,
      outcome_pass: section(e.R_OUTCOME), outcome_reason: e.R_OREASON || null,
      process_pass: section(e.R_PROCESS), process_reason: e.R_PREASON || null,
      duration_s: v("duration_s"), cost_usd: v("cost_usd"),
      claude_version: e.R_VERSION, model: e.R_MODEL, effort: e.R_EFFORT || "défaut",
      permission_mode: v("permission_mode") ?? e.R_MODE,
      input_tokens: v("input_tokens"), cache_read_tokens: v("cache_read_tokens"), output_tokens: v("output_tokens"),
      peak_context_tokens: v("peak_context_tokens"), permission_denials: v("permission_denials"), denied: v("denied"),
      subagents: v("subagents"), skills: v("skills"),
      incidents: incidents === null ? null : incidents.length, incident_messages: incidents?.slice(0, 5) ?? null,
      timeout_s: Number(e.R_TIMEOUT), max_turns: Number(e.R_MAX_TURNS),
      wall_s: e.R_WALL ? Number(e.R_WALL) : null, stopped_by: e.R_STOPPED || null,
      kept_dir: e.R_DIR || null,
    }));
  ' >> "$results"
}

declare -A pass_by outcome_by process_by
passed=0
total=0
echo "Modèle $model · effort ${effort:-défaut} · $claude_version · template $sha · variante $variant · $runs exécution(s) par scénario"
printf '%-14s %-4s %-8s %-9s %8s %8s %9s %6s  %s\n' scénario run complet rés/proc durée coût pic-ctx refus dossier
for scenario in "${scenarios[@]}"; do
  dir="$evals/scenarios/$scenario"
  pass_by[$scenario]=0 outcome_by[$scenario]=0 process_by[$scenario]=0
  # Garde-fous propres au scénario (fichiers max-turns, timeout), pour un scénario plus long que les autres.
  turns="$max_turns" turn_timeout="$timeout_s"
  [ ! -f "$dir/max-turns" ] || turns="$(tr -dc 0-9 < "$dir/max-turns")"
  [ ! -f "$dir/timeout" ] || turn_timeout="$(tr -dc 0-9 < "$dir/timeout")"
  for run in $(seq 1 "$runs"); do
    work="$campaign/$scenario-$run"
    mkdir -p "$work"
    verdict=FAIL cost="" peak="" denials="" reason="" incidents_file="$work/incidents.jsonl" wall="" stopped_by=""
    outcome="" process="" outcome_reason="" process_reason=""
    total=$((total + 1))

    # set -e reste actif dans le sous-shell seulement hors contexte « || » ou « if ».
    set +e; trap - ERR
    ( prepare "$dir" "$work" ) > "$work/setup.log" 2>&1
    rc=$?
    set -e; trap on_err ERR
    if [ "$rc" -ne 0 ]; then
      verdict=ERREUR
      echo "✗ $scenario #$run : préparation en échec ($work/setup.log)" >&2
      tail -n 20 "$work/setup.log" | sed 's/^/    /' >&2
    else
      cd "$work/proj"
      rc=0
      # Dossier temporaire jamais approuvé (trust) : claude -p y ignore permissions.allow du projet. On repasse les
      # permissions du template par --settings, qui s'applique toujours : mêmes règles que chez l'utilisateur, rien d'ajouté.
      permissions="$(node -e 'const s = JSON.parse(require("fs").readFileSync(".claude/settings.json", "utf8")); console.log(JSON.stringify({ permissions: s.permissions }))')"
      # Un tour par prompt : prompt.md, puis followup.md, followup-2.md, followup-3.md s'ils existent (même conversation).
      turn=()
      began=$SECONDS
      for prompt in "$dir/prompt.md" "$dir/followup.md" "$dir/followup-2.md" "$dir/followup-3.md"; do
        [ -f "$prompt" ] || continue
        timeout "$turn_timeout" claude -p "$(cat "$prompt")" "${turn[@]}" --settings "$permissions" --model "$model" "${effort_args[@]}" \
          --output-format stream-json --verbose --permission-mode "$permission_mode" \
          --max-turns "$turns" --allowedTools "${tools[@]}" \
          >> "$work/transcript.jsonl" 2>> "$work/stderr.log" < /dev/null || rc=$?
        [ "$rc" -ne 124 ] || { stopped_by=timeout; echo "⚠ $scenario #$run : délai de ${turn_timeout}s dépassé" >&2; }
        [ "$rc" -eq 0 ] || break
        turn=(--continue)
      done
      # Durée réelle (horloge), et garde-fou atteint : délai (code 124 de timeout) ou nombre de tours (error_max_turns).
      wall=$((SECONDS - began))
      if [ -z "$stopped_by" ] && grep -q '"subtype":"error_max_turns"' "$work/transcript.jsonl" 2>/dev/null; then
        stopped_by=max_turns; echo "⚠ $scenario #$run : $turns tours atteints" >&2
      fi
      # Incidents d'environnement signalés par l'agent (hx incident), copiés avant la notation, qui ne les lit pas.
      incidents_src="$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null)/hx/incidents.jsonl"
      [ ! -f "$incidents_src" ] || cp "$incidents_src" "$incidents_file"
      # Mesures cumulées sur les tours (metrics.mjs) ; result.txt : réponse du dernier tour.
      node "$evals/lib/metrics.mjs" "$work/transcript.jsonl" "$work/result.txt" > "$work/metrics.json" 2>> "$work/stderr.log" || echo "{}" > "$work/metrics.json"
      read -r cost peak denials < <(node -e 'const m = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); console.log(m.cost_usd ?? "?", m.peak_context_tokens ?? "?", m.permission_denials ?? "?")' "$work/metrics.json" 2>/dev/null) || true

      # Intégrité d'abord, puis chaque section dans son propre shell : un résultat raté n'empêche pas de noter le
      # processus, et inversement. Une intégrité violée fait échouer les deux.
      set +e; trap - ERR
      ( set -e; integrity "$dir" "$work" ) > "$work/grade.log" 2>&1
      rc=$?
      if [ "$rc" -ne 0 ]; then
        outcome=FAIL process=FAIL
        outcome_reason="$(first_failure "$work/grade.log")" process_reason="$outcome_reason"
      else
        for section in resultat processus; do
          echo "## $section" >> "$work/grade.log"
          RESULT="$work/result.txt" TRANSCRIPT="$work/transcript.jsonl" EVAL_LIB="$evals/lib" INITIAL_SHA="$(cat "$work/initial-sha")" \
            bash "$evals/lib/section.sh" "$dir/grade.sh" "$section" > "$work/grade-$section.log" 2>&1
          rc=$?
          cat "$work/grade-$section.log" >> "$work/grade.log"
          if [ "$section" = resultat ]; then
            outcome=FAIL; [ "$rc" -ne 0 ] || outcome=pass
            [ "$outcome" = pass ] || outcome_reason="$(first_failure "$work/grade-$section.log")"
          else
            process=FAIL; [ "$rc" -ne 0 ] || process=pass
            [ "$process" = pass ] || process_reason="$(first_failure "$work/grade-$section.log")"
          fi
        done
      fi
      set -e; trap on_err ERR
      [ "$outcome" != pass ] || [ "$process" != pass ] || verdict=pass
      cd "$repo"
    fi

    # Raison d'ensemble (champ reason, comparable aux campagnes antérieures) : celle du résultat, sinon du processus.
    if [ "$verdict" = ERREUR ]; then reason="$(first_failure "$work/setup.log")"
    elif [ "$verdict" != pass ]; then reason="${outcome_reason:-$process_reason}"; fi
    keep="$work"
    if [ "$verdict" = pass ]; then
      passed=$((passed + 1)); pass_by[$scenario]=$((pass_by[$scenario] + 1))
      [ "$keep_all" = all ] || keep=""
    fi
    [ "$outcome" != pass ] || outcome_by[$scenario]=$((outcome_by[$scenario] + 1))
    [ "$process" != pass ] || process_by[$scenario]=$((process_by[$scenario] + 1))
    record "$scenario" "$run" "$verdict" "$work/metrics.json" "$keep" "$reason" "$outcome" "$process" "$outcome_reason" "$process_reason" "$incidents_file"
    printf '%-14s %-4s %-8s %-9s %8s %8s %9s %6s  %s\n' "$scenario" "$run" "$verdict" "$(mark "$outcome")/$(mark "$process")" "${wall:-?}s" "${cost:-?}\$" "${peak:-?}" "${denials:-?}" "$keep"
    [ -z "$outcome_reason" ] || echo "    ✗ résultat : $outcome_reason"
    [ -z "$process_reason" ] || [ "$process_reason" = "$outcome_reason" ] || echo "    ✗ processus : $process_reason"
    [ "$verdict" != ERREUR ] || [ -z "$reason" ] || echo "    ✗ $reason"
    if [ -f "$incidents_file" ]; then
      node -e 'for (const l of require("fs").readFileSync(process.argv[1], "utf8").split("\n").filter(Boolean)) console.log(`    ⚑ incident : ${JSON.parse(l).message}`)' "$incidents_file" || true
    fi
    [ -n "$keep" ] || rm -rf "$work"
  done
done
trap - ERR

echo
echo "Taux de réussite (variante $variant) : résultat (décide l'élagage) · processus · complet"
outcome_total=0 process_total=0
for scenario in "${scenarios[@]}"; do
  printf '  %-14s résultat %s/%s · processus %s/%s · complet %s/%s\n' "$scenario" \
    "${outcome_by[$scenario]}" "$runs" "${process_by[$scenario]}" "$runs" "${pass_by[$scenario]}" "$runs"
  outcome_total=$((outcome_total + outcome_by[$scenario])); process_total=$((process_total + process_by[$scenario]))
done
printf '  %-14s résultat %s/%s · processus %s/%s · complet %s/%s\n' total "$outcome_total" "$total" "$process_total" "$total" "$passed" "$total"
[ "$runs" -ge 10 ] || echo "⚠ n = $runs < 10 par scénario : impossible de distinguer 90 % de 70 % de réussite. Pour décider (élagage), --runs 10 au moins."
echo "Résultats : ${results#"$repo"/} (à commiter pour l'historique) · début $started"
if [ "$keep_all" = all ]; then echo "Dossiers de toutes les exécutions conservés sous $campaign (EVAL_KEEP=all ; export AutoFA : evals/lib/autofa-export.mjs)"
elif [ "$passed" -lt "$total" ]; then echo "Dossiers des échecs conservés sous $campaign"; else rmdir "$campaign" 2>/dev/null || true; fi
[ "$passed" -eq "$total" ]
