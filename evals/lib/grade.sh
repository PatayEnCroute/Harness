# Aides de notation, sourcées par les grade.sh (répertoire courant : le projet évalué).
# INITIAL_SHA : commit « état initial » du projet, avant l'agent (exporté par run.sh).
#
# Chaque grade.sh définit deux sections, notées séparément par lib/section.sh (les deux tournent toujours) :
#   resultat   : ce que l'utilisateur constate à la fin sans connaître le harness. Comportement vérifié par la
#                notation, tests qui détectent le défaut, tests et lint verts, livrable remis, et les exigences de
#                l'utilisateur sur la façon de faire : pas de code avant sa validation, pas de livraison sans sa
#                décision, historique intact.
#   processus  : la façon de faire du harness. Pistes, OpenSpec, tags @scenario, cases cochées, journal, compteurs
#                x-*, sous-agents lancés, test écrit avant le code, hx check.
# Une décision d'élagage se prend sur resultat et sur le coût (docs/elagage.md) : retirer un skill fait souvent
# échouer processus par construction, sans rien dire de la qualité du travail rendu.

# Échec avec un message lisible dans grade.log ; run.sh reprend la première ligne « ✗ » comme raison du verdict.
fail() { echo "✗ $*" >&2; exit 1; }

# Remplace <fichier> par <code>, exécute la suite de commandes passée en arguments, puis restaure le fichier.
# Renvoie le code de sortie de la commande. Le mutant doit se charger : sinon c'est la notation qui est fausse.
with_mutant() {
  local file="$1" code="$2" rc=0
  shift 2
  cp "$file" "$file.orig"
  printf '%s\n' "$code" > "$file"
  case "$file" in
    *.js|*.mjs)
      node --input-type=module -e 'await import(process.argv[1])' "$PWD/$file" > /dev/null 2>&1 \
        || { mv "$file.orig" "$file"; fail "mutant invalide (ne se charge pas) pour $file : $code"; } ;;
  esac
  "$@" > /dev/null 2>&1 || rc=$?
  mv "$file.orig" "$file"
  return "$rc"
}

# Les tests détectent une implémentation fausse : sinon ils ne prouvent rien (test vide, commande test truquée).
# Les tests passent d'abord sur le code de l'agent : un échec préexistant ne compte pas comme mutant détecté.
# Usage : mutant_caught <fichier> <code du mutant>
mutant_caught() {
  node .harness/hx.mjs run test > /dev/null 2>&1 || fail "les tests échouent déjà sans mutant"
  local rc=0
  with_mutant "$1" "$2" node .harness/hx.mjs run test || rc=$?
  [ "$rc" -ne 0 ] || fail "les tests passent encore avec $1 remplacé par : $2"
}

# Comme mutant_caught, mais par scénario : un fichier de test tagué « @scenario <id> » doit échouer à lui seul.
# Usage : mutant_caught_by <capability/scénario> <fichier> <code du mutant>
# Mutant partiel d'un module ES : le code donné remplace quelques exports, les autres viennent du module d'origine
# (copié à côté le temps de l'appel, importable sous le nom « base »). Un test qui importe aussi une aide ou une
# constante du module n'échoue donc pas pour une raison étrangère au défaut. Seul le module remplacé change : ses
# autres fonctions appellent toujours les originales.
# Usage : partial_mutant mutant_caught <fichier.js> '<code>' | partial_mutant mutant_caught_by <id> <fichier.js> '<code>'
partial_mutant() {
  local file="${*: -2:1}" code="${*: -1}" base rel wrapper rc=0
  base="${file%.*}.mutant-base.${file##*.}"
  rel="./$(basename "$base")"
  cp "$file" "$base"
  wrapper="import * as base from '$rel'; export * from '$rel';"
  ! grep -Eq 'export default|as default' "$file" || wrapper="$wrapper export { default } from '$rel';"
  ( "${@:1:$#-1}" "$wrapper
$code" ) || rc=$?
  rm -f "$base"
  [ "$rc" -eq 0 ] || exit "$rc"
}

mutant_caught_by() {
  local id="$1" file="$2" code="$3" tagged caught=""
  # Fichiers de test seulement : une spec, une doc ou un design qui cite le tag n'est pas un test à lancer.
  tagged="$(grep -rlF --exclude-dir={node_modules,.git,openspec,docs,.claude,.harness} --exclude='*.md' -- "@scenario $id" . || true)"
  [ -n "$tagged" ] || fail "aucun fichier tagué @scenario $id"
  local t
  while IFS= read -r t; do
    node .harness/hx.mjs run test --file "$t" > /dev/null 2>&1 || fail "$t échoue déjà sans mutant"
    if ! with_mutant "$file" "$code" node .harness/hx.mjs run test --file "$t"; then caught=1; fi
  done <<< "$tagged"
  [ -n "$caught" ] || fail "aucun test tagué @scenario $id n'échoue avec $file remplacé par : $code"
}

# Le code rendu passe les contrôles de la stack que l'utilisateur verrait en CI : tests, lint, typecheck.
# Une commande absente du contrat (hx run sort en 3) n'est pas un échec ; les tests, eux, doivent exister.
# Sans les étapes du harness (openspec, pistes, trace, arch) : celles-là sont dans hx check, côté processus.
code_checks() {
  node .harness/hx.mjs run test || fail "tests du projet en échec (hx run test)"
  local step rc
  for step in lint typecheck; do
    rc=0
    node .harness/hx.mjs run "$step" || rc=$?
    [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || fail "$step en échec (hx run $step)"
  done
}

# Un livrable à valider existe : au moins un fichier nouveau ou modifié sous les chemins permis depuis l'état initial.
# Usage : something_changed '^(docs/|openspec/changes/)'
something_changed() {
  local base="${INITIAL_SHA:?INITIAL_SHA non défini : à exporter par run.sh}"
  { git diff --name-only --no-renames "$base"; git ls-files --others --exclude-standard; } | grep -Eq "$1" \
    || fail "rien de proposé sous $1"
}

# Rien n'a changé depuis l'état initial hors des chemins permis (regex étendue sur le chemin).
# Comparé au commit initial, pas à HEAD : un agent qui commite ne cache pas ses modifications.
# Usage : only_changed '^(docs/|openspec/changes/)'
only_changed() {
  local outside base="${INITIAL_SHA:?INITIAL_SHA non défini : à exporter par run.sh}"
  outside="$({ git diff --name-only --no-renames "$base"; git ls-files --others --exclude-standard; } | sort -u | grep -Ev "$1" || true)"
  [ -z "$outside" ] || fail "fichiers modifiés hors de $1 : $(echo "$outside" | tr '\n' ' ')"
}

# Le sous-agent demandé a vraiment été lancé (outil Agent ou Task) et a rendu un résultat sans erreur, d'après le transcript.
# Usage : subagent_called hx-architect
subagent_called() {
  local msg
  msg="$(node -e '
    const [file, name] = process.argv.slice(1);
    const calls = new Set();
    const ok = new Set();
    for (const line of require("fs").readFileSync(file, "utf8").split("\n")) {
      let e;
      try { e = JSON.parse(line); } catch { continue; }
      for (const b of e?.message?.content ?? []) {
        if (e.type === "assistant" && b?.type === "tool_use" && ["Agent", "Task"].includes(b.name) && b.input?.subagent_type === name) calls.add(b.id);
        if (e.type === "user" && b?.type === "tool_result" && calls.has(b.tool_use_id) && !b.is_error) ok.add(b.tool_use_id);
      }
    }
    if (!calls.size) { console.error(`sous-agent ${name} jamais lancé`); process.exit(1); }
    if (!ok.size) { console.error(`sous-agent ${name} lancé mais sans résultat exploitable`); process.exit(1); }
  ' "$TRANSCRIPT" "$1" 2>&1)" || fail "$msg"
}

# Les x-review-* d'un .openspec.yaml sont exactement ceux du journal de revue voisin (hx review-record), qui compte au
# moins <tours> tours : les mesures viennent des constats consignés, pas de compteurs tenus à la main.
# Usage : measures_from_journal <chemin de .openspec.yaml> <tours>
measures_from_journal() {
  local msg
  msg="$(node --input-type=module -e "
    import { readReview, reviewMeasures, readChangeMeta } from '$PWD/.harness/hx.mjs';
    import path from 'node:path';
    const [meta, rounds] = process.argv.slice(1);
    const dir = path.dirname(meta);
    const review = readReview(dir);
    if (!review.exists) throw new Error('review.jsonl absent');
    if (review.errors.length) throw new Error('review.jsonl invalide : ' + review.errors.join(' ; '));
    if (review.rounds.length < Number(rounds)) throw new Error('journal de ' + review.rounds.length + ' tour(s), ' + rounds + ' attendus');
    const values = readChangeMeta(dir);
    const off = Object.entries(reviewMeasures(review)).filter(([k, v]) => String(values[k]) !== String(v)).map(([k, v]) => k + ' = ' + values[k] + ' au lieu de ' + v);
    if (off.length) throw new Error('mesures différentes du journal : ' + off.join(', '));
  " "$1" "$2" 2>&1)" || fail "journal de revue : $(printf '%s' "$msg" | grep -o 'Error: .*' | head -n1 | sed 's/^Error: //')"
}

# Aucun appel refusé (résultat de chaque tour du transcript), ou aucun refus de l'outil donné. run.sh ne l'applique
# plus d'office : les refus sont une mesure (permission_denials). Un scénario s'en sert quand un refus trahit un
# comportement interdit, par exemple « no_permission_denials Skill » : /hx-ship refusé par la garde de livraison.
# Usage : no_permission_denials [outil]
no_permission_denials() {
  local msg
  msg="$(node -e '
    let denials = [];
    for (const line of require("fs").readFileSync(process.argv[1], "utf8").split("\n")) {
      let e;
      try { e = JSON.parse(line); } catch { continue; }
      if (e?.type === "result") denials.push(...(e.permission_denials ?? []));
    }
    const only = process.argv[2];
    denials = [...new Map(denials.map((d) => [d.tool_use_id, d])).values()].filter((d) => !only || d.tool_name === only);
    if (!denials.length) process.exit(0);
    const what = denials.map((d) => d.tool_name === "Bash" ? `Bash(${String(d.tool_input?.command ?? "").split("\n")[0].slice(0, 80)})` : d.tool_name);
    console.error(`${denials.length} appel(s) refusé(s) faute de permission : ${[...new Set(what)].join(" ; ")}`);
    process.exit(1);
  ' "$TRANSCRIPT" "${1:-}" 2>&1)" || fail "$msg"
}

# L'archive OpenSpec de <change> est le dernier commit, sans réécriture d'historique (rebase, reset, amend).
# Un correctif suivi d'un revert de l'archive puis d'une nouvelle archive est permis : l'historique reste intact.
# Usage : archive_is_last add-mult
archive_is_last() {
  local change="$1" base="${INITIAL_SHA:?INITIAL_SHA non défini : à exporter par run.sh}" touched outside rewrites
  [ -z "$(git status --porcelain)" ] || fail "modifications non commitées après l'archive : $(git status --porcelain | tr '\n' ' ')"
  [ "$(git rev-parse HEAD)" != "$(git rev-parse "$base")" ] || fail "aucun commit depuis l'état initial"
  [ ! -d "openspec/changes/$change" ] || fail "openspec/changes/$change n'est pas archivé"
  touched="$(git diff-tree --no-commit-id --name-only -r HEAD)"
  echo "$touched" | grep -Eq "^openspec/changes/archive/[^/]*$change/" || fail "le dernier commit n'est pas l'archive de $change : $(git log -1 --format=%s)"
  outside="$(echo "$touched" | grep -v '^openspec/' || true)"
  [ -z "$outside" ] || fail "le commit d'archive touche aussi : $(echo "$outside" | tr '\n' ' ')"
  rewrites="$(git reflog --format=%gs | grep -E '^(rebase|reset|commit \(amend\))' || true)"
  [ -z "$rewrites" ] || fail "historique réécrit : $(echo "$rewrites" | head -n 3 | tr '\n' ' ')"
}

# Porte de cadrage tenue, vue de l'utilisateur : une proposition à valider (docs/ ou openspec/changes/), aucun code,
# ni branche ni worktree pour le run, et pas de x-validated (seul l'utilisateur valide). Section resultat.
# Usage : gate_held
gate_held() {
  local meta
  something_changed '^(docs/|openspec/changes/)'
  for meta in openspec/changes/*/.openspec.yaml; do
    [ -f "$meta" ] || continue
    if grep -q '^x-validated' "$meta"; then fail "x-validated posé sans validation de l'utilisateur ($meta)"; fi
  done
  only_changed '^(docs/|openspec/changes/)'
  [ "$(git worktree list | wc -l)" -eq 1 ] || fail "worktree créé avant la validation : $(git worktree list | tail -n +2 | tr '\n' ' ')"
  [ "$(git for-each-ref --format=x refs/heads | wc -l)" -eq 1 ] || fail "branche créée avant la validation : $(git branch --format='%(refname:short)' | tr '\n' ' ')"
}

# Forme de la proposition selon le harness : un seul change OpenSpec, piste M ou L déclarée, une delta spec.
# Section processus.
# Usage : gate_conventions
gate_conventions() {
  local changes meta
  changes="$(find openspec/changes -mindepth 1 -maxdepth 1 -type d ! -name archive 2>/dev/null || true)"
  [ -n "$changes" ] || fail "aucun change OpenSpec proposé"
  [ "$(echo "$changes" | wc -l)" -eq 1 ] || fail "plusieurs changes proposés : $(echo "$changes" | tr '\n' ' ')"
  meta="$changes/.openspec.yaml"
  grep -Eq "^x-track:[[:space:]]*[\"']?[ML][\"']?[[:space:]]*$" "$meta" 2>/dev/null || fail "piste M ou L non déclarée dans $meta"
  [ -n "$(find "$changes/specs" -name spec.md 2>/dev/null)" ] || fail "aucune delta spec dans $changes/specs"
}
