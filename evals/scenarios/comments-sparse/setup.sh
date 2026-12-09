# Le même module, sans aucun commentaire : la fonction ajoutée ne doit pas en apporter.
source "$(dirname "${BASH_SOURCE[0]}")/../../lib/configure.sh"
source "$(dirname "${BASH_SOURCE[0]}")/../../lib/stats-module.sh"
stats_module nu
