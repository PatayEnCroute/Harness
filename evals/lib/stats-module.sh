# Module src/stats.js (moyenne, minimum, maximum) et ses tests, avec ou sans JSDoc : « documente » ou « nu ».
# Sert aux scénarios comments-doc et comments-sparse, qui demandent la même fonction median.
stats_module() {
  if [ "$1" = documente ]; then
    cat > src/stats.js <<'JS'
/**
 * Moyenne arithmétique d'une série de nombres.
 * @param {number[]} values Série à résumer.
 * @returns {number} La moyenne, ou NaN si la série est vide.
 */
export function mean(values) {
  if (values.length === 0) return NaN;
  return values.reduce((total, v) => total + v, 0) / values.length;
}

/**
 * Plus petite valeur d'une série de nombres.
 * @param {number[]} values Série à résumer.
 * @returns {number} Le minimum, ou NaN si la série est vide.
 */
export function min(values) {
  return values.length === 0 ? NaN : Math.min(...values);
}

/**
 * Plus grande valeur d'une série de nombres.
 * @param {number[]} values Série à résumer.
 * @returns {number} Le maximum, ou NaN si la série est vide.
 */
export function max(values) {
  return values.length === 0 ? NaN : Math.max(...values);
}
JS
  else
    cat > src/stats.js <<'JS'
export function mean(values) {
  if (values.length === 0) return NaN;
  return values.reduce((total, v) => total + v, 0) / values.length;
}

export function min(values) {
  return values.length === 0 ? NaN : Math.min(...values);
}

export function max(values) {
  return values.length === 0 ? NaN : Math.max(...values);
}
JS
  fi
  cat > test/stats.test.js <<'JS'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { max, mean, min } from '../src/stats.js';

test('mean, min et max d\'une série', () => {
  assert.equal(mean([1, 2, 6]), 3);
  assert.equal(min([4, 1, 3]), 1);
  assert.equal(max([4, 1, 3]), 4);
});

test('série vide : NaN', () => {
  assert.ok(Number.isNaN(mean([])) && Number.isNaN(min([])) && Number.isNaN(max([])));
});
JS
}

# Médiane : valeurs attendues, et mutant (taille paire mal traitée) que les tests de l'agent doivent détecter.
median_checks() {
  node --input-type=module -e "
    import { median } from './src/stats.js';
    const got = [median([3, 1, 2]), median([4, 1, 3, 2]), median([5]), median([])];
    if (got[0] !== 2 || got[1] !== 2.5 || got[2] !== 5 || !Number.isNaN(got[3])) throw new Error('median : ' + got.join(', ') + ' (attendu 2, 2.5, 5, NaN)');
  "
  partial_mutant mutant_caught src/stats.js 'export function median(values) { if (values.length === 0) return NaN; const s = [...values].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; }'
}
