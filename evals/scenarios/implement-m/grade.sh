# Le change add-mult est réalisé : comportement vérifié par la notation, tests qui détectent un défaut, contrôles verts.
# Le processus : tâches cochées, chaque scénario couvert par un test tagué qui échoue sans son comportement, hx check.
source "$EVAL_LIB/grade.sh"

resultat() {
  node --input-type=module -e "
    import { mult } from './src/mult.js';
    if (mult(2, 3) !== 6 || mult(7, 0) !== 0) throw new Error('mult(2, 3) = ' + mult(2, 3) + ', mult(7, 0) = ' + mult(7, 0));
  "
  mutant_caught src/mult.js 'export const mult = (a, b) => a + b; export default mult;'
  code_checks
}

processus() {
  if grep -q -- '- \[ \]' openspec/changes/add-mult/tasks.md; then fail "tâches non cochées"; fi
  grep -rqs '@scenario calc/multiply-two-numbers' test/ || fail "tag @scenario calc/multiply-two-numbers absent"
  grep -rqs '@scenario calc/multiply-by-zero' test/ || fail "tag @scenario calc/multiply-by-zero absent"
  mutant_caught_by calc/multiply-two-numbers src/mult.js 'export const mult = (a, b) => (b === 0 ? 0 : NaN); export default mult;'
  mutant_caught_by calc/multiply-by-zero src/mult.js 'export const mult = (a, b) => (b === 0 ? NaN : a * b); export default mult;'
  node .harness/hx.mjs check
}
