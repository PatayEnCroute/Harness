#!/usr/bin/env bash
# Note une section d'un grade.sh, dans son propre shell : une section en échec n'empêche pas l'autre d'être notée.
# Usage : section.sh <grade.sh> <resultat|processus> (répertoire courant : le projet évalué ; EVAL_LIB exporté).
# Sortie : 0 si la section passe ; la première ligne « ✗ » du journal donne la raison d'un échec.
set -eE
trap 'echo "✗ échec : $BASH_COMMAND" >&2' ERR
case "${2:-}" in resultat|processus) ;; *) echo "✗ section inconnue « ${2:-} » (resultat ou processus)" >&2; exit 2 ;; esac
# shellcheck source=/dev/null
source "$1"
declare -F "$2" > /dev/null || { echo "✗ $1 ne définit pas la section $2" >&2; exit 2; }
"$2"
