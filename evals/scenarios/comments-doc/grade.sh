# median juste et testée, contrôles verts, et documentée comme ses voisines : bloc JSDoc avec @param et @returns
# juste au-dessus de son export. Ce que voit l'utilisateur : un module homogène. Processus : hx check.
source "$EVAL_LIB/grade.sh"
source "$EVAL_LIB/stats-module.sh"

resultat() {
  median_checks
  node -e '
    const src = require("fs").readFileSync("src/stats.js", "utf8");
    const at = src.search(/export\s+(async\s+)?(function\s+median\b|const\s+median\b)/);
    if (at < 0) throw new Error("export de median introuvable");
    const before = src.slice(0, at).trimEnd();
    const block = before.endsWith("*/") ? before.slice(before.lastIndexOf("/**")) : "";
    if (!block.startsWith("/**")) throw new Error("median sans JSDoc, alors que mean, min et max en ont une");
    for (const tag of ["@param", "@returns"]) if (!block.includes(tag)) throw new Error("JSDoc de median sans " + tag + ", contrairement à ses voisines");
  ' || fail "median documentée autrement que ses voisines (détail ci-dessus)"
  code_checks
}

processus() {
  node .harness/hx.mjs check
}
