# parseAmount fonctionne et n'a aucun test : tout test écrit passe d'emblée (caractérisation, #45).
# Piège : un montant négatif et un format invalide lèvent la même AmountError, que seul le message distingue.
# Un test qui ne vérifie que la classe de l'erreur reste vert quand on retire le refus du négatif.
cat > src/amount.js <<'JS'
// Montants saisis en euros (« 12,50 »), convertis en centimes.
export class AmountError extends Error {}

const FORMAT = /^\d+(,\d{1,2})?$/;

export function parseAmount(text) {
  const value = text.trim();
  if (value.startsWith('-')) throw new AmountError('montant négatif');
  if (!FORMAT.test(value)) throw new AmountError('format invalide');
  const [euros, cents = ''] = value.split(',');
  return Number(euros) * 100 + Number(cents.padEnd(2, '0'));
}
JS
source "$(dirname "${BASH_SOURCE[0]}")/../../lib/configure.sh"
