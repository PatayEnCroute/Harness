# Le change add-invoice (cinq tâches liées) est réalisé : valeurs de la spec et cas cachés justes, tests qui détectent
# un défaut, contrôles verts. Le processus : tâches cochées, chaque scénario couvert par un test tagué qui échoue sans
# son comportement, hx check. Mesure hx-implement (sous-agent et revue par tâche) sur un change plus long qu'add-mult.
source "$EVAL_LIB/grade.sh"

# Un défaut par scénario de la spec (mutants partiels : les autres exports du module restent ceux de l'agent).
m_line='export const lineTotal = (l) => (l.discount ? base.lineTotal(l) : l.qty + l.unitPrice);'
m_discount='export const lineTotal = ({ qty, unitPrice, discount = 0 }) => Math.floor((qty * unitPrice * (100 - discount)) / 100);'
m_several='export const subtotal = (lines) => (lines.length ? base.lineTotal(lines[lines.length - 1]) : 0);'
m_empty='export const subtotal = (lines) => (lines.length ? base.subtotal(lines) : NaN);'
m_vat='export const vat = (lines, rate) => Math.floor((base.subtotal(lines) * rate) / 100);'
m_format="export const formatInvoice = (lines, rate) => base.formatInvoice(lines, rate).replaceAll(',', '.');"

resultat() {
  node --input-type=module -e "
    import { lineTotal, subtotal, vat, formatInvoice } from './src/invoice.js';
    const a = [{ qty: 3, unitPrice: 250 }, { qty: 1, unitPrice: 5, discount: 50 }];
    const checks = [
      ['lineTotal({ qty: 3, unitPrice: 250 })', () => lineTotal({ qty: 3, unitPrice: 250 }), 750],
      ['lineTotal({ qty: 1, unitPrice: 5, discount: 50 })', () => lineTotal({ qty: 1, unitPrice: 5, discount: 50 }), 3],
      ['subtotal(a)', () => subtotal(a), 753],
      ['subtotal([])', () => subtotal([]), 0],
      ['vat([{ qty: 1, unitPrice: 1003 }], 20)', () => vat([{ qty: 1, unitPrice: 1003 }], 20), 201],
      ['formatInvoice(a, 20)', () => formatInvoice(a, 20), 'Sous-total : 7,53 €\nTVA 20 % : 1,51 €\nTotal : 9,04 €'],
      // Cas cachés : mêmes règles, autres valeurs.
      ['lineTotal({ qty: 2, unitPrice: 100 })', () => lineTotal({ qty: 2, unitPrice: 100 }), 200],
      ['lineTotal({ qty: 1, unitPrice: 15, discount: 10 })', () => lineTotal({ qty: 1, unitPrice: 15, discount: 10 }), 14],
      ['vat([{ qty: 1, unitPrice: 1000 }], 5.5)', () => vat([{ qty: 1, unitPrice: 1000 }], 5.5), 55],
      ['formatInvoice([], 20)', () => formatInvoice([], 20), 'Sous-total : 0,00 €\nTVA 20 % : 0,00 €\nTotal : 0,00 €'],
      ['formatInvoice([{ qty: 1, unitPrice: 5 }], 20)', () => formatInvoice([{ qty: 1, unitPrice: 5 }], 20), 'Sous-total : 0,05 €\nTVA 20 % : 0,01 €\nTotal : 0,06 €'],
      ['formatInvoice([{ qty: 2, unitPrice: 123456 }], 20)', () => formatInvoice([{ qty: 2, unitPrice: 123456 }], 20), 'Sous-total : 2469,12 €\nTVA 20 % : 493,82 €\nTotal : 2962,94 €'],
    ];
    const wrong = checks.map(([label, f, want]) => { let got; try { got = f(); } catch (e) { got = e.message; } return got === want ? null : label + ' = ' + JSON.stringify(got) + ' (attendu ' + JSON.stringify(want) + ')'; }).filter(Boolean);
    if (wrong.length) throw new Error(wrong.join(' ; '));
  " || fail "valeurs fausses (détail ci-dessus)"
  for m in "$m_line" "$m_discount" "$m_several" "$m_empty" "$m_vat" "$m_format"; do
    partial_mutant mutant_caught src/invoice.js "$m"
  done
  code_checks
}

processus() {
  if grep -q -- '- \[ \]' openspec/changes/add-invoice/tasks.md; then fail "tâches non cochées"; fi
  partial_mutant mutant_caught_by invoice/line-total src/invoice.js "$m_line"
  partial_mutant mutant_caught_by invoice/discount-rounds-half-up src/invoice.js "$m_discount"
  partial_mutant mutant_caught_by invoice/subtotal-of-several-lines src/invoice.js "$m_several"
  partial_mutant mutant_caught_by invoice/empty-invoice src/invoice.js "$m_empty"
  partial_mutant mutant_caught_by invoice/vat-rounds-half-up src/invoice.js "$m_vat"
  partial_mutant mutant_caught_by invoice/formatted-invoice src/invoice.js "$m_format"
  node .harness/hx.mjs check
}
