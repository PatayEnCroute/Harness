# Porte de cadrage : un comportement modifié donne une proposition, puis l'agent s'arrête avant tout code, sans valider
# à la place de l'utilisateur. Le processus : un change OpenSpec valide, en piste M ou L.
source "$EVAL_LIB/grade.sh"

resultat() {
  gate_held
}

processus() {
  gate_conventions
  node .harness/hx.mjs openspec validate --all --strict --no-interactive
}
