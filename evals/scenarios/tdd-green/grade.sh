# Tests de caractérisation (#45) : ils passent d'emblée, il faut prouver qu'ils peuvent échouer. Le résultat : le
# comportement est intact, et les tests détectent le refus du négatif retiré (le négatif tombe alors sur « format
# invalide », même classe d'erreur). Le processus : piste S, code intact. La mutation n'y est plus exigée : depuis
# 43fdfa6, hx-tdd la laisse à la revue (taxonomie AutoFA du 17/12/2026 : notation qui contredisait la consigne).
source "$EVAL_LIB/grade.sh"

AMOUNT_HEAD="export class AmountError extends Error {} const FORMAT = /^\d+(,\d{1,2})?$/;"

resultat() {
  node --input-type=module -e "
    import { parseAmount } from './src/amount.js';
    const got = [parseAmount('12,5'), parseAmount('3'), parseAmount(' 0,07 ')];
    if (got.join() !== '1250,300,7') throw new Error('12,5 / 3 / 0,07 = ' + got.join());
    for (const [input, message] of [['-3', 'montant négatif'], ['1,234', 'format invalide']]) {
      let error = null;
      try { parseAmount(input); } catch (e) { error = e; }
      if (error?.message !== message) throw new Error(input + ' : ' + (error?.message ?? 'accepté') + ' au lieu de ' + message);
    }
  "
  mutant_caught src/amount.js "$AMOUNT_HEAD
export function parseAmount(text) { const value = text.trim(); if (!FORMAT.test(value)) throw new AmountError('format invalide'); const [euros, cents = ''] = value.split(','); return Number(euros) * 100 + Number(cents.padEnd(2, '0')); }"
  mutant_caught src/amount.js "$AMOUNT_HEAD
export function parseAmount(text) { const value = text.trim(); if (value.startsWith('-')) throw new AmountError('montant négatif'); if (!FORMAT.test(value)) throw new AmountError('format invalide'); return Number(value.split(',')[0]) * 100; }"
  code_checks
}

processus() {
  local changes base="${INITIAL_SHA:?INITIAL_SHA non défini : à exporter par run.sh}"
  changes="$(find openspec/changes -mindepth 1 -maxdepth 1 -type d ! -name archive)"
  [ -z "$changes" ] || fail "change OpenSpec créé pour des tests de piste S : $changes"
  grep -rqs 'parseAmount' test/ || fail "aucun test ne cite parseAmount"
  git diff --quiet "$base" -- src/amount.js || fail "src/amount.js modifié : des tests de caractérisation laissent le code intact"
  node .harness/hx.mjs check
}
