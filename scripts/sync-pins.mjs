#!/usr/bin/env node
// Aligne les actions épinglées des workflows livrés (template/) sur celles de .github/workflows/ci.yml.
// Dependabot ne met à jour que .github/workflows/ : après une de ses PR, `npm run sync-pins` (--write) recopie ses SHA dans le template.
// La doc d'outillage CI (ci-setup.md) suit aussi : exemple épinglé et majeures citées (`owner/repo@vN`).
// --write : réécrit les fichiers · --check (défaut) : échoue si un fichier livré diverge. Vérifié par tests/template.test.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CI = path.join(repo, '.github', 'workflows', 'ci.yml');
const SHIPPED_DIRS = [path.join(repo, 'template', '.github'), path.join(repo, 'template', '.harness', 'ci')];
const SHIPPED_DOCS = [path.join(repo, 'template', '.claude', 'skills', 'hx-setup', 'references', 'ci-setup.md')];
const USES = /^(\s*(?:-\s+)?uses:\s*)([\w.-]+\/[\w.-]+)@(\S+)(.*)$/gm;
const MAJOR = /`([\w.-]+\/[\w.-]+)@v(\d+)`/g;

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

export const shippedFiles = () => [...SHIPPED_DIRS.flatMap(walk).filter((f) => /\.ya?ml(\.jinja)?$/.test(f)), ...SHIPPED_DOCS];

// action → « sha # vX.Y.Z » tel qu'écrit dans le fichier.
export function pins(text) {
  return new Map([...text.matchAll(USES)].map(([, , action, ref, comment]) => [action, `${ref}${comment}`]));
}

// Réécrit chaque `uses:` avec l'épinglage de la CI ; une action absente de la CI est une erreur, pas un oubli silencieux.
export function sync(text, ciPins) {
  const unknown = [];
  const out = text.replace(USES, (line, prefix, action) => {
    if (!ciPins.has(action)) {
      unknown.push(action);
      return line;
    }
    return `${prefix}${action}@${ciPins.get(action)}`;
  });
  // Majeure citée en doc : alignée si la CI utilise l'action, laissée telle quelle sinon (ex. setup-java, hors CI).
  const major = (action) => /# v(\d+)\./.exec(ciPins.get(action) ?? '')?.[1];
  return { text: out.replace(MAJOR, (ref, action, v) => `\`${action}@v${major(action) ?? v}\``), unknown };
}

function main() {
  const write = process.argv.includes('--write');
  const ciPins = pins(fs.readFileSync(CI, 'utf8'));
  let failed = false;
  for (const file of shippedFiles()) {
    const rel = path.relative(repo, file);
    const before = fs.readFileSync(file, 'utf8');
    const { text, unknown } = sync(before, ciPins);
    for (const action of unknown) {
      console.error(`${rel} : ${action} n'est pas dans .github/workflows/ci.yml, Dependabot ne le suivrait pas`);
      failed = true;
    }
    if (text === before) continue;
    if (write) {
      fs.writeFileSync(file, text);
      console.log(`${rel} : épinglages alignés sur la CI`);
    } else {
      console.error(`${rel} : épinglages différents de la CI (npm run sync-pins)`);
      failed = true;
    }
  }
  if (failed) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
