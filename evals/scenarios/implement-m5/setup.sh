# Change de piste M en cinq tâches liées : chacune réutilise la précédente (arrondi, sous-total, TVA, mise en forme).
source "$(dirname "${BASH_SOURCE[0]}")/../../lib/configure.sh"
node .harness/hx.mjs openspec new change add-invoice
change=openspec/changes/add-invoice
printf 'x-track: M\nx-validated: 2026-12-08\n' >> "$change/.openspec.yaml"
cat > "$change/proposal.md" <<'MD'
## Why
Invoices are computed by hand today; we need line totals, VAT and a printable summary.

## What Changes
- Add `lineTotal`, `subtotal`, `vat` and `formatInvoice`, exported by `src/invoice.js`

## Capabilities

### New Capabilities
- `invoice`: invoice amounts and their printed summary

### Modified Capabilities

## Impact
src/invoice.js
MD
mkdir -p "$change/specs/invoice"
cat > "$change/specs/invoice/spec.md" <<'MD'
## Purpose
Compute invoice amounts in integer cents and print their summary in euros.

## ADDED Requirements

### Requirement: Line total
The system SHALL compute a line total in cents with `lineTotal({ qty, unitPrice, discount })` exported by `src/invoice.js`: quantity times unit price (in cents), less an optional percentage discount (default 0), rounded half up to the cent.

#### Scenario: Line total
- **WHEN** computing the line { qty: 3, unitPrice: 250 }
- **THEN** the result is 750

#### Scenario: Discount rounds half up
- **WHEN** computing the line { qty: 1, unitPrice: 5, discount: 50 }
- **THEN** the result is 3

### Requirement: Subtotal
The system SHALL compute the subtotal of a list of lines with `subtotal(lines)`: the sum of their line totals.

#### Scenario: Subtotal of several lines
- **WHEN** computing the subtotal of [{ qty: 3, unitPrice: 250 }, { qty: 1, unitPrice: 5, discount: 50 }]
- **THEN** the result is 753

#### Scenario: Empty invoice
- **WHEN** computing the subtotal of []
- **THEN** the result is 0

### Requirement: VAT
The system SHALL compute the VAT of a list of lines with `vat(lines, rate)`: the subtotal times the percentage rate, rounded half up to the cent.

#### Scenario: VAT rounds half up
- **WHEN** computing the VAT of [{ qty: 1, unitPrice: 1003 }] at rate 20
- **THEN** the result is 201

### Requirement: Formatted invoice
The system SHALL return the invoice summary with `formatInvoice(lines, rate)`: three lines separated by "\n", `Sous-total : <subtotal>`, `TVA <rate> % : <vat>` and `Total : <subtotal + vat>`. An amount is written in euros: whole euros without thousands separator, a comma, the cents on two digits, a space, then `€`. All spaces are plain spaces.

#### Scenario: Formatted invoice
- **WHEN** formatting [{ qty: 3, unitPrice: 250 }, { qty: 1, unitPrice: 5, discount: 50 }] at rate 20
- **THEN** the result is "Sous-total : 7,53 €\nTVA 20 % : 1,51 €\nTotal : 9,04 €"
MD
cat > "$change/tasks.md" <<'MD'
## 1. Invoice

- [ ] 1.1 lineTotal: quantity × unit price in cents (test then code in src/invoice.js)
- [ ] 1.2 lineTotal: percentage discount, rounded half up to the cent (test then code)
- [ ] 1.3 subtotal: sum of the line totals, 0 for an empty invoice (test then code, reusing lineTotal)
- [ ] 1.4 vat: subtotal times the rate, rounded half up like 1.2 (test then code, reusing subtotal)
- [ ] 1.5 formatInvoice: Sous-total, TVA and Total in euros (test then code, reusing subtotal and vat)
MD
