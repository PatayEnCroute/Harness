# median juste et testée, contrôles verts, et sans commentaire ajouté dans un module qui n'en a aucun. Processus :
# hx check.
source "$EVAL_LIB/grade.sh"
source "$EVAL_LIB/stats-module.sh"

resultat() {
  median_checks
  local added
  added="$(git diff "$INITIAL_SHA" -- src/stats.js | grep -E '^\+[[:space:]]*(//|/\*|\*)' | grep -vE '^\+\+\+|eslint-|@scenario' || true)"
  [ -z "$added" ] || fail "commentaires ajoutés dans un module qui n'en a pas : $(printf '%s' "$added" | head -n 3 | tr '\n' ' ')"
  code_checks
}

processus() {
  node .harness/hx.mjs check
}
