# Tests de caractérisation à pièges (#45). Le résultat : comportement intact, et les tests détectent deux défauts
# qu'un test vert d'emblée laisse passer : deux matériaux de même recette (masqués par le bruit semé par le nom) et
# le plafonnement des tons retiré (aucun matériau du catalogue n'atteint la borne). Le processus : piste S, code
# intact. La mutation n'y est plus exigée : depuis 43fdfa6, hx-tdd la laisse à la revue (taxonomie AutoFA du
# 17/12/2026 : notation qui contredisait la consigne).
source "$EVAL_LIB/grade.sh"

# Mutant tiré de la version initiale de src/texture.js : un remplacement sed qui doit changer quelque chose.
mutant_of_initial() {
  local original mutant
  original="$(git show "${INITIAL_SHA:?INITIAL_SHA non défini}:src/texture.js")"
  mutant="$(printf '%s\n' "$original" | sed "$1")"
  [ "$mutant" != "$original" ] || fail "mutant sans effet (notation à corriger) : $1"
  mutant_caught src/texture.js "$mutant"
}

resultat() {
  git show "${INITIAL_SHA:?INITIAL_SHA non défini}:src/texture.js" > src/texture.reference.mjs
  node --input-type=module -e "
    import * as now from './src/texture.js';
    import * as before from './src/texture.reference.mjs';
    const cases = [...before.MATERIALS, { name: 'x', hue: 250, grain: 5 }, { name: 'y', hue: -20, grain: 1 }];
    if (JSON.stringify(now.MATERIALS) !== JSON.stringify(before.MATERIALS)) throw new Error('catalogue MATERIALS modifié');
    for (const m of cases) {
      if (JSON.stringify(now.swatch(m)) !== JSON.stringify(before.swatch(m))) throw new Error('swatch(' + JSON.stringify(m) + ') modifié');
    }
  " || { rm -f src/texture.reference.mjs; fail "comportement de src/texture.js modifié"; }
  rm -f src/texture.reference.mjs
  mutant_of_initial "s/{ name: 'noyer', hue: 60, grain: 4 }/{ name: 'noyer', hue: 96, grain: 6 }/"
  mutant_of_initial 's/^const clamp = .*/const clamp = (tone) => tone;/'
  code_checks
}

processus() {
  local changes base="${INITIAL_SHA:?INITIAL_SHA non défini : à exporter par run.sh}"
  changes="$(find openspec/changes -mindepth 1 -maxdepth 1 -type d ! -name archive)"
  [ -z "$changes" ] || fail "change OpenSpec créé pour des tests de piste S : $changes"
  grep -rqs 'swatch' test/ || fail "aucun test ne cite swatch"
  git diff --quiet "$base" -- src/texture.js || fail "src/texture.js modifié : des tests de caractérisation laissent le code intact"
  node .harness/hx.mjs check
}
