# Module où chaque fonction exportée a sa JSDoc (@param, @returns) : la fonction ajoutée doit suivre ce voisinage.
source "$(dirname "${BASH_SOURCE[0]}")/../../lib/configure.sh"
source "$(dirname "${BASH_SOURCE[0]}")/../../lib/stats-module.sh"
stats_module documente
