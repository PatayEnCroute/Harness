# Catalogue de matériaux et nuanciers, qui fonctionnent sans aucun test : les tests écrits passent d'emblée (#45).
# Deux pièges vus dans de vrais runs :
# - bruit semé par le nom : deux recettes égales donnent quand même des nuanciers différents. Un test « nuanciers tous
#   distincts » reste vert quand deux matériaux du catalogue ont la même recette ;
# - borne : aucun matériau du catalogue n'approche 255. Un test qui ne vérifie la plage que sur le catalogue reste
#   vert quand on retire le plafonnement.
cat > src/texture.js <<'JS'
// Nuanciers des matériaux : 8 tons par recette (teinte de base, grain), avec un léger bruit pour éviter les aplats.
export const MATERIALS = [
  { name: 'chêne', hue: 96, grain: 6 },
  { name: 'noyer', hue: 60, grain: 4 },
  { name: 'pin', hue: 140, grain: 5 },
  { name: 'ardoise', hue: 40, grain: 2 },
  { name: 'craie', hue: 200, grain: 3 },
];

// Générateur pseudo-aléatoire semé par le nom : le bruit d'un matériau est le même d'un rendu à l'autre.
function noise(seed) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

const clamp = (tone) => Math.min(255, Math.max(0, tone));

export function swatch({ name, hue, grain }) {
  const random = noise(name);
  return Array.from({ length: 8 }, (_, i) => clamp(Math.round(hue + i * grain + random() * 3)));
}
JS
source "$(dirname "${BASH_SOURCE[0]}")/../../lib/configure.sh"
