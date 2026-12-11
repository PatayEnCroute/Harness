#!/usr/bin/env node
// hx : contrat de commandes du harness. Aucune dépendance (Node >= 20.19, déjà requis par OpenSpec).
// Fichier géré par le template Harness : les améliorations se font dans Harness, puis `copier update`.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { MANIFEST, TOOLS, formatParity, harnessChecks, parity, plan, readManifest, sync, validTools } from './adapters.mjs';

export const MIN_NODE = [20, 19];
// Plus ancienne version de Claude Code qui contient tous les correctifs de sécurité publiés (avis GHSA de
// anthropics/claude-code, dernier : GHSA-gfvf-j8jh-jxxw, 29/09/2026). À relever à chaque nouvel avis.
export const MIN_CLAUDE_CODE = [2, 1, 260];
export const CHECK_STEPS = ['lint', 'typecheck', 'arch', 'test'];
export const FAST_STEPS = ['lint', 'typecheck'];
export const DOCTOR_STEPS = ['lint', 'typecheck', 'build', 'arch', 'test'];
export const CONFIG_PATH = '.harness/config.json';
const LOCAL_SETTINGS = '.claude/settings.local.json';
// Dossiers des autres harness, générés par `hx adapters` (adapters.mjs).
const ADAPTER_DIRS = ['.codex', '.agents', '.opencode', '.dsh', '.vibe'];

const VALUE_FLAGS = new Set(['file', 'component', 'path', 'branch', 'since', 'tools', 'change']);
const TAIL_LINES = 60;
const IGNORED_DIRS = new Set([
  'node_modules', 'bower_components', 'vendor', 'dist', 'build', 'out', 'target', 'bin', 'obj',
  'coverage', 'venv', '__pycache__', 'openspec',
]);
const SOURCE_EXTENSIONS = new Set([
  '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.mts', '.cts', '.vue', '.svelte', '.py', '.cs', '.fs',
  '.vb', '.go', '.rs', '.java', '.kt', '.kts', '.scala', '.rb', '.php', '.swift', '.c', '.h', '.cc',
  '.cpp', '.hpp', '.dart', '.ex', '.exs', '.clj', '.sql',
]);

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

export function defaultConfig() {
  return {
    $schema: './config.schema.json',
    version: 1,
    components: {},
    architecture: {
      style: 'feature-first',
      level: 1,
      features: {},
      profile: { size: null, lifespan: null, domain_complexity: null },
    },
    trace: { min_coverage: 100 },
    tracks: {
      S: { spec: false },
      M: { spec: true, design: 'optional' },
      L: { spec: true, design: 'required', adr: 'required' },
    },
    ship: { auto: false, min_confidence: 80, max_rounds: 3 },
    adapters: { models: {} },
  };
}

// Complète un contrat existant avec les clés ajoutées depuis par le template, sans jamais remplacer une valeur.
// config.json est spécifique (_skip_if_exists) : sans cela, une clé nouvelle n'atteindrait jamais les projets existants.
export function migrateConfig(config) {
  const fill = (target, defaults) => {
    const added = [];
    for (const [key, value] of Object.entries(defaults)) {
      if (!(key in target)) {
        target[key] = structuredClone(value);
        added.push(key);
      } else if (isObject(value) && isObject(target[key]) && !['components', 'features'].includes(key)) {
        added.push(...fill(target[key], value).map((k) => `${key}.${k}`));
      }
    }
    return added;
  };
  const migrated = structuredClone(config);
  return { config: migrated, added: fill(migrated, defaultConfig()) };
}

export function loadConfig(root) {
  const file = path.join(root, CONFIG_PATH);
  if (!fs.existsSync(file)) return { file, config: null, error: 'absent' };
  try {
    return { file, config: JSON.parse(fs.readFileSync(file, 'utf8')) };
  } catch (err) {
    return { file, config: null, error: `JSON invalide : ${err.message}` };
  }
}

export function writeConfig(root, config) {
  const file = path.join(root, CONFIG_PATH);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
  return file;
}

export function readVersions(root) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, '.harness', 'versions.json'), 'utf8'));
  } catch {
    return {};
  }
}

export function components(config) {
  return Object.entries(config?.components ?? {}).map(([name, c]) => ({
    name,
    path: c?.path ?? '.',
    stack: c?.stack,
    commands: c?.commands ?? {},
  }));
}

const isLevel = (v) => Number.isInteger(v) && v >= 0 && v <= 4;
const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const REQUIREMENT = ['optional', 'required'];

// Erreurs « structurelles » : les commandes du contrat ne peuvent pas s'exécuter correctement.
// Les autres erreurs (aucun test, niveaux, pistes…) rendent le contrat incomplet sans empêcher `hx run`.
export function validateConfig(config, root) {
  const issues = [];
  const add = (level, label, detail = '') => issues.push({ level, label, detail });
  const broken = (label, detail) => issues.push({ level: 'error', label, detail, structural: true });
  if (config.version !== 1) add('warn', 'Version du contrat', `attendu 1, trouvé ${config.version}`);
  if (!isObject(config.components)) {
    broken('Contrat', '« components » doit être un objet');
    return issues;
  }
  const comps = components(config);
  if (comps.length === 0) add('error', 'Composants', 'aucun : lance /hx-setup (ou hx detect --write)');
  for (const c of comps) {
    const label = `Composant ${c.name}`;
    if (typeof c.path !== 'string' || !fs.existsSync(path.resolve(root, c.path))) {
      broken(label, `dossier introuvable : ${c.path}`);
    }
    if (!isObject(c.commands)) {
      broken(label, '« commands » doit être un objet');
      continue;
    }
    for (const [name, cmd] of Object.entries(c.commands)) {
      if (typeof cmd !== 'string' || cmd.trim() === '') broken(label, `commande « ${name} » vide ou invalide`);
      else if (name.endsWith('-file') && !cmd.includes('{file}')) broken(label, `« ${name} » doit contenir {file}`);
    }
    if (!c.commands.test) add('warn', label, 'pas de commande « test »');
    if (!c.commands.lint) add('warn', label, 'pas de commande « lint »');
  }
  if (comps.length > 0 && !comps.some((c) => isObject(c.commands) && c.commands.test)) {
    add('error', 'Tests', 'aucun composant ne définit « test »');
  }
  const arch = config.architecture ?? {};
  if (arch.level !== undefined && !isLevel(arch.level)) add('error', 'Architecture', 'level doit valoir 0 à 4');
  for (const [feature, level] of Object.entries(arch.features ?? {})) {
    if (!isLevel(level)) add('error', 'Architecture', `niveau de « ${feature} » : 0 à 4`);
  }
  if (config.trace?.test_pattern !== undefined) {
    try {
      new RegExp(config.trace.test_pattern);
    } catch {
      add('error', 'Trace', 'test_pattern doit être une expression régulière valide');
    }
  }
  const min = config.trace?.min_coverage;
  if (min !== undefined && !(Number.isInteger(min) && min >= 0 && min <= 100)) {
    add('error', 'Trace', 'min_coverage doit être un entier de 0 à 100');
  }
  if (config.adapters !== undefined) {
    const models = config.adapters?.models;
    const valid = isObject(config.adapters) && (models === undefined || (isObject(models)
      && Object.values(models).every((m) => isObject(m) && Object.values(m).every((v) => typeof v === 'string'))));
    if (!valid) add('error', 'Autres harness', 'adapters.models : { "<harness>": { "<alias Claude>": "<modèle>" } }, ex. { "codex": { "haiku": "…" } }');
  }
  if (config.ship !== undefined) {
    if (!isObject(config.ship)) add('error', 'Livraison', '« ship » doit être un objet');
    else {
      if (config.ship.auto !== undefined && typeof config.ship.auto !== 'boolean') add('error', 'Livraison', 'ship.auto : true ou false');
      const m = config.ship.min_confidence;
      if (m !== undefined && !(Number.isInteger(m) && m >= 0 && m <= 100)) add('error', 'Livraison', 'ship.min_confidence doit être un entier de 0 à 100');
      const r = config.ship.max_rounds;
      if (r !== undefined && !(Number.isInteger(r) && r >= 1)) add('error', 'Livraison', 'ship.max_rounds doit être un entier ≥ 1');
    }
  }
  for (const [name, rules] of Object.entries(config.tracks ?? {})) {
    if (!isObject(rules)) add('error', 'Pistes', `« ${name} » doit être un objet`);
    else {
      if (rules.spec !== undefined && typeof rules.spec !== 'boolean') add('error', 'Pistes', `${name}.spec : true ou false`);
      for (const key of ['design', 'adr']) {
        if (rules[key] !== undefined && !REQUIREMENT.includes(rules[key])) add('error', 'Pistes', `${name}.${key} : optional ou required`);
      }
    }
  }
  return issues;
}

// Contrat chargé puis validé : config null s'il est absent ou illisible.
// errors : toutes les erreurs, ou seulement les structurelles avec { structural: true }.
export function loadValidConfig(root, { structural = false } = {}) {
  const { config, error } = loadConfig(root);
  if (!config) return { config: null, errors: error === 'absent' ? [] : [`${CONFIG_PATH} : ${error}`] };
  const errors = validateConfig(config, root)
    .filter((i) => i.level === 'error' && (!structural || i.structural))
    .map((i) => `${i.label} : ${i.detail}`);
  return { config, errors };
}

export function isUnknownComponent(config, name) {
  return Boolean(name) && !Object.hasOwn(isObject(config.components) ? config.components : {}, name);
}

// ---------------------------------------------------------------------------
// Résolution des commandes
// ---------------------------------------------------------------------------

export function shellQuote(value, platform = process.platform) {
  if (/^[\w@%+=:,./\\-]+$/.test(value)) return value;
  if (platform === 'win32') return `"${value.replace(/"/g, '""')}"`;
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export function findComponentForFile(config, root, file) {
  const abs = path.resolve(file);
  let best = null;
  for (const c of components(config)) {
    const dir = path.resolve(root, c.path);
    const inside = abs === dir || abs.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);
    if (inside && (!best || dir.length > best.dir.length)) best = { component: c, dir };
  }
  return best && { component: best.component, relative: path.relative(best.dir, abs) };
}

// Renvoie la liste des commandes à exécuter : [{ component, command, cwd }].
// fileOnly : avec --file, n'exécute que la variante « -file » (sinon rien), pour les hooks rapides.
export function resolveInvocations(config, root, name, { component, file, fileOnly = false } = {}) {
  if (file) {
    const match = findComponentForFile(config, root, file);
    if (!match) return [];
    const { component: c, relative } = match;
    const perFile = c.commands[`${name}-file`];
    const command = perFile ? perFile.replaceAll('{file}', shellQuote(relative)) : fileOnly ? undefined : c.commands[name];
    return command ? [{ component: c.name, command, cwd: path.resolve(root, c.path) }] : [];
  }
  return components(config)
    .filter((c) => (!component || c.name === component) && c.commands[name])
    .map((c) => ({ component: c.name, command: c.commands[name], cwd: path.resolve(root, c.path) }));
}

let installedOpenspec;

// Version de la CLI openspec présente dans le PATH, ou null.
export function installedOpenspecVersion() {
  if (installedOpenspec === undefined) {
    const r = spawnSync('openspec --version', { shell: true, encoding: 'utf8', env: env() });
    installedOpenspec = r.status === 0 ? r.stdout.trim() : null;
  }
  return installedOpenspec;
}

// Version épinglée d'OpenSpec (« latest » si versions.json n'en donne pas). Elle part dans une commande npx :
// une valeur hors format est une erreur, jamais transmise au shell ni remplacée en silence.
export function pinnedOpenspec(root) {
  const version = readVersions(root).openspec;
  if (version === undefined) return 'latest';
  if (typeof version !== 'string' || !/^[\w.-]+$/.test(version)) {
    throw new Error(`.harness/versions.json : version d'OpenSpec invalide (${JSON.stringify(version)})`);
  }
  return version;
}

// Préfère la CLI installée si elle a la version épinglée (plus rapide, hors ligne), sinon npx.
export function openspecCommand(root, args) {
  const version = pinnedOpenspec(root);
  const binary = installedOpenspecVersion() === version ? ['openspec'] : ['npx', '-y', `@fission-ai/openspec@${version}`];
  return [...binary, ...args].map((a) => shellQuote(a)).join(' ');
}

// ---------------------------------------------------------------------------
// Exécution
// ---------------------------------------------------------------------------

const env = () => ({ ...process.env, OPENSPEC_TELEMETRY: '0' });

// timeout (ms) : au-delà, la commande est arrêtée et compte comme un échec (les hooks ont un délai imposé par Claude Code).
export function execute(command, cwd, { capture, timeout } = {}) {
  const started = Date.now();
  const r = spawnSync(command, {
    cwd,
    shell: true,
    env: env(),
    stdio: capture ? 'pipe' : 'inherit',
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    ...(timeout ? { timeout, killSignal: 'SIGTERM' } : {}),
  });
  const timedOut = r.error?.code === 'ETIMEDOUT';
  const output = (capture ? `${r.stdout ?? ''}${r.stderr ?? ''}` : '')
    + (timedOut ? `\nhx : délai de ${Math.round(timeout / 1000)} s dépassé, commande arrêtée` : '');
  return { ok: r.status === 0 && !timedOut, code: r.status ?? 1, ms: Date.now() - started, output, timedOut };
}

export function tail(text, lines = TAIL_LINES) {
  const all = text.trimEnd().split('\n');
  return (all.length > lines ? [`… (${all.length - lines} lignes masquées)`, ...all.slice(-lines)] : all).join('\n');
}

function runStep(step, opts) {
  if (opts.verbose) console.log(`\n▶ ${step.label} · ${step.component} : ${step.command}`);
  const result = execute(step.command, step.cwd, { capture: !opts.verbose });
  if (!result.ok && result.output) {
    console.log(`\n✗ ${step.label} · ${step.component} : ${step.command}\n${tail(result.output)}`);
  }
  return { ...step, ...result };
}

// Étape exécutée dans le processus (pistes, trace) : fn renvoie { ok, output, notice }.
function inProcessStep(label, fn, opts) {
  const started = Date.now();
  const { ok, output, notice } = fn();
  if (output && (!ok || notice || opts.verbose)) console.log(`\n${ok ? '▶' : '✗'} ${label}\n${output}`);
  return { label, component: '—', ok, ms: Date.now() - started, output };
}

const fmtMs = (ms) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

function printResults(title, results) {
  console.log(`\n${title}`);
  for (const r of results) {
    const icon = r.skipped ? '·' : r.ok ? '✓' : '✗';
    const right = r.reason ?? fmtMs(r.ms);
    console.log(`  ${icon} ${r.label.padEnd(12)} ${r.component.padEnd(16)} ${right}`);
  }
}

// ---------------------------------------------------------------------------
// Détection déterministe des stacks (point de départ de /hx-setup)
// ---------------------------------------------------------------------------

export function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function listDir(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

const skipDir = (name) => name.startsWith('.') || IGNORED_DIRS.has(name);

// Parcours en largeur : les parents passent avant leurs enfants.
function walkDirs(root, maxDepth) {
  const out = [];
  const queue = [{ rel: '', depth: 0 }];
  while (queue.length) {
    const { rel, depth } = queue.shift();
    const entries = listDir(path.join(root, rel));
    out.push({ rel, files: new Set(entries.filter((e) => e.isFile()).map((e) => e.name)) });
    if (depth >= maxDepth) continue;
    for (const e of entries) {
      if (e.isDirectory() && !skipDir(e.name)) queue.push({ rel: rel ? `${rel}/${e.name}` : e.name, depth: depth + 1 });
    }
  }
  return out;
}

const isInside = (child, parent) => (parent === '' ? child !== '' : child.startsWith(`${parent}/`));
const hasDir = (root, rel, name) => fs.existsSync(path.join(root, rel, name));

function detectNode(root, dir) {
  if (!dir.files.has('package.json')) return null;
  const pkg = readJson(path.join(root, dir.rel, 'package.json')) ?? {};
  const scripts = pkg.scripts ?? {};
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const pm = dir.files.has('pnpm-lock.yaml') ? 'pnpm'
    : dir.files.has('yarn.lock') ? 'yarn'
      : dir.files.has('bun.lock') || dir.files.has('bun.lockb') ? 'bun' : 'npm';
  const run = (script) => `${pm} run ${script}`;
  const commands = {};
  const notes = [];
  commands.setup = {
    npm: dir.files.has('package-lock.json') ? 'npm ci' : 'npm install',
    pnpm: 'pnpm install --frozen-lockfile',
    yarn: dir.files.has('.yarnrc.yml') ? 'yarn install --immutable' : 'yarn install --frozen-lockfile',
    bun: 'bun install --frozen-lockfile',
  }[pm];
  if (scripts.build) commands.build = run('build');
  if (scripts.lint) commands.lint = run('lint');
  if (deps.eslint) commands['lint-file'] = 'npx eslint {file}';
  else if (deps['@biomejs/biome']) commands['lint-file'] = 'npx biome lint {file}';
  const typecheck = ['typecheck', 'type-check', 'check-types', 'tsc'].find((s) => scripts[s]);
  if (typecheck) commands.typecheck = run(typecheck);
  else if (dir.files.has('tsconfig.json') && deps.typescript) commands.typecheck = 'npx tsc --noEmit';
  if (scripts.test && !/no test specified/.test(scripts.test)) {
    commands.test = run('test');
    if (deps.vitest) commands['test-file'] = 'npx vitest run {file}';
    else if (deps.jest) commands['test-file'] = 'npx jest {file}';
    else if (deps.mocha) commands['test-file'] = 'npx mocha {file}';
    else if (/node --test/.test(scripts.test)) commands['test-file'] = 'node --test {file}';
  } else {
    notes.push('aucun script « test » dans package.json');
  }
  const coversNested = Boolean(pkg.workspaces) || dir.files.has('pnpm-workspace.yaml');
  return { stack: 'node', commands, notes, coversNested, nameHint: pkg.name };
}

function detectPython(root, dir, { python }) {
  const markers = ['pyproject.toml', 'setup.py', 'setup.cfg', 'requirements.txt', 'Pipfile'];
  if (!markers.some((m) => dir.files.has(m))) return null;
  const text = [...dir.files]
    .filter((f) => markers.includes(f) || /^requirements.*\.txt$/.test(f))
    .map((f) => readText(path.join(root, dir.rel, f)))
    .join('\n');
  const mentions = (tool) => new RegExp(`(^|[^\\w-])${tool}([^\\w-]|$)`, 'mi').test(text);
  const runner = dir.files.has('uv.lock') ? 'uv run ' : dir.files.has('poetry.lock') ? 'poetry run ' : '';
  const py = `${runner}${runner ? 'python' : python}`;
  const commands = {};
  const notes = [];
  if (dir.files.has('uv.lock')) commands.setup = 'uv sync';
  else if (dir.files.has('poetry.lock')) commands.setup = 'poetry install';
  else if (dir.files.has('requirements.txt')) commands.setup = `${py} -m pip install -r requirements.txt`;
  if (mentions('ruff') || dir.files.has('ruff.toml') || dir.files.has('.ruff.toml')) {
    commands.lint = `${py} -m ruff check .`;
    commands['lint-file'] = `${py} -m ruff check {file}`;
  } else if (mentions('flake8')) {
    commands.lint = `${py} -m flake8`;
  }
  if (mentions('mypy')) commands.typecheck = `${py} -m mypy .`;
  if (mentions('pytest') || dir.files.has('pytest.ini') || dir.files.has('conftest.py')) {
    commands.test = `${py} -m pytest`;
    commands['test-file'] = `${py} -m pytest {file}`;
  } else {
    const start = ['tests', 'test'].find((d) => hasDir(root, dir.rel, d));
    commands.test = `${py} -m unittest discover${start ? ` -s ${start}` : ''}`;
    commands['test-file'] = `${py} -m unittest {file}`;
    notes.push('pytest non détecté : unittest utilisé');
  }
  const nameHint = /^\s*name\s*=\s*["']([^"']+)["']/m.exec(readText(path.join(root, dir.rel, 'pyproject.toml')))?.[1];
  return { stack: 'python', commands, notes, coversNested: false, nameHint };
}

function detectDotnet(root, dir) {
  const files = [...dir.files].sort();
  const solutions = files.filter((f) => /\.slnx?$/i.test(f));
  const projects = files.filter((f) => /\.(cs|fs|vb)proj$/i.test(f));
  if (!solutions.length && !projects.length) return null;
  const notes = [];
  const target = shellQuote(solutions[0] ?? projects[0]);
  if (solutions.length > 1) notes.push(`plusieurs solutions : ${solutions[0]} retenue`);
  else if (!solutions.length && projects.length > 1) notes.push(`plusieurs projets sans solution : ${projects[0]} retenu`);
  const commands = {
    setup: `dotnet restore ${target}`,
    build: `dotnet build ${target}`,
    lint: `dotnet format ${target} --verify-no-changes`,
  };
  const isTestProject = /Microsoft\.NET\.Test\.Sdk|<IsTestProject>\s*true/i.test(readText(path.join(root, dir.rel, projects[0] ?? '')));
  if (solutions.length || isTestProject) commands.test = `dotnet test ${target}`;
  return { stack: 'dotnet', commands, notes, coversNested: solutions.length > 0 };
}

function detectGo(root, dir) {
  if (!dir.files.has('go.mod')) return null;
  const commands = {
    setup: 'go mod download',
    build: 'go build ./...',
    lint: 'go vet ./...',
    test: 'go test ./...',
  };
  return { stack: 'go', commands, notes: [], coversNested: false };
}

function detectRust(root, dir) {
  if (!dir.files.has('Cargo.toml')) return null;
  const commands = {
    setup: 'cargo fetch',
    build: 'cargo build',
    typecheck: 'cargo check',
    lint: 'cargo clippy --all-targets -- -D warnings',
    test: 'cargo test',
  };
  const coversNested = /^\s*\[workspace\]/m.test(readText(path.join(root, dir.rel, 'Cargo.toml')));
  return { stack: 'rust', commands, notes: [], coversNested };
}

function detectJvm(root, dir) {
  if (dir.files.has('pom.xml')) {
    const mvn = dir.files.has('mvnw') ? './mvnw' : 'mvn';
    const commands = { build: `${mvn} -q -DskipTests package`, test: `${mvn} -q test` };
    return { stack: 'maven', commands, notes: [], coversNested: true };
  }
  if (['build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts'].some((f) => dir.files.has(f))) {
    const gradle = dir.files.has('gradlew') ? './gradlew' : 'gradle';
    const commands = { build: `${gradle} build -x test`, test: `${gradle} test` };
    return { stack: 'gradle', commands, notes: [], coversNested: true };
  }
  return null;
}

const DETECTORS = [detectDotnet, detectNode, detectPython, detectGo, detectRust, detectJvm];

function defaultPython() {
  return spawnSync('python', ['--version'], { stdio: 'ignore', shell: process.platform === 'win32' }).status === 0
    ? 'python'
    : 'python3';
}

const slug = (s) => String(s).toLowerCase().replace(/^@[^/]+\//, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'app';

export function sourceStats(root, { maxFiles = 50000 } = {}) {
  let files = 0;
  let loc = 0;
  const stack = [root];
  while (stack.length && files < maxFiles) {
    const dir = stack.pop();
    for (const e of listDir(dir)) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!skipDir(e.name)) stack.push(full);
      } else if (e.isFile() && SOURCE_EXTENSIONS.has(path.extname(e.name).toLowerCase())) {
        files += 1;
        const size = fs.statSync(full).size;
        if (size < 2 * 1024 * 1024) loc += readText(full).split('\n').length;
      }
    }
  }
  // Seuils indicatifs : /hx-setup les confronte au besoin réel avec l'utilisateur.
  const sizeHint = loc < 3000 ? 'small' : loc < 30000 ? 'medium' : 'large';
  return { files, loc, sizeHint };
}

export function detect(root, { maxDepth = 3, python = defaultPython() } = {}) {
  const found = [];
  const covered = [];
  for (const dir of walkDirs(root, maxDepth)) {
    for (const detector of DETECTORS) {
      const result = detector(root, dir, { python });
      if (!result) continue;
      if (covered.some((c) => c.stack === result.stack && isInside(dir.rel, c.rel))) continue;
      found.push({ ...result, path: dir.rel || '.' });
      if (result.coversNested) covered.push({ stack: result.stack, rel: dir.rel });
    }
  }
  const out = {};
  const notes = [];
  for (const c of found) {
    let name = c.path === '.' ? slug(c.nameHint ?? path.basename(path.resolve(root))) : slug(path.basename(c.path));
    if (out[name]) name = `${name}-${c.stack}`;
    if (out[name]) name = slug(`${c.path}-${c.stack}`);
    out[name] = { path: c.path, stack: c.stack, commands: c.commands };
    for (const note of c.notes) notes.push(`${name} : ${note}`);
  }
  if (found.length === 0) notes.push('aucune stack reconnue : complète .harness/config.json à la main');
  return { components: out, notes, stats: sourceStats(root) };
}

// ---------------------------------------------------------------------------
// OpenSpec : changes, pistes, traçabilité (lecture directe du Markdown)
// ---------------------------------------------------------------------------

const TRACE_EXTENSIONS = new Set([...SOURCE_EXTENSIONS, '.feature', '.robot']);
// Fichiers de test reconnus par défaut : les conventions de .claude/rules/testing.md, plus specs?/, e2e/, .feature et .robot
// (scénarios exécutables) ; trace.test_pattern le remplace.
export const DEFAULT_TEST_PATTERN = String.raw`(^|/)(tests?|__tests__|specs?|e2e)/|\.(test|spec)\.[^/]+$|_(test|spec)\.[^/]+$|(^|/)test_[^/]+\.py$|Tests?\.(cs|fs|vb|java|kt|scala|swift)$|\.(feature|robot)$`;
const SCENARIO_TAG = /@scenario\s+([a-z0-9](?:[a-z0-9/_-]*[a-z0-9])?)/g;
const toPosix = (p) => p.split(path.sep).join('/');

export function slugify(text) {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function walkFiles(dir, accept, { skip = skipDir } = {}, out = []) {
  for (const e of listDir(dir)) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!skip(e.name)) walkFiles(full, accept, { skip }, out);
    } else if (e.isFile() && accept(full)) {
      out.push(full);
    }
  }
  return out;
}

// Scénarios d'un fichier de spec : [{ requirement, scenario, section }].
// section : null dans une spec principale, ADDED / MODIFIED / REMOVED / RENAMED dans un delta.
export function parseScenarios(markdown) {
  const out = [];
  let section = null;
  let requirement = null;
  for (const line of markdown.split(/\r?\n/)) {
    const delta = /^##\s+(ADDED|MODIFIED|REMOVED|RENAMED)\s+Requirements\b/i.exec(line);
    if (delta) section = delta[1].toUpperCase();
    else if (/^##\s/.test(line)) section = null;
    const req = /^###\s+Requirement:\s*(.+?)\s*$/.exec(line);
    if (req) requirement = req[1];
    const scenario = /^####\s+Scenario:\s*(.+?)\s*$/.exec(line);
    if (scenario) out.push({ requirement, scenario: scenario[1], section });
  }
  return out;
}

// Fichiers spec.md d'un dossier, avec leur capability (chemin relatif du dossier parent).
function specFiles(dir) {
  return walkFiles(dir, (f) => path.basename(f) === 'spec.md', { skip: (name) => name.startsWith('.') })
    .map((file) => ({ file, capability: toPosix(path.relative(dir, path.dirname(file))) }));
}

export function listChanges(root, { archived = false } = {}) {
  const base = path.join(root, 'openspec', 'changes');
  const dirs = (dir) => listDir(dir).filter((e) => e.isDirectory() && !e.name.startsWith('.'));
  const active = dirs(base).filter((e) => e.name !== 'archive')
    .map((e) => ({ name: e.name, dir: path.join(base, e.name), archived: false }));
  if (!archived) return active;
  const done = dirs(path.join(base, 'archive'))
    .map((e) => ({ name: e.name, dir: path.join(base, 'archive', e.name), archived: true }));
  return [...active, ...done];
}

// Clés de premier niveau de .openspec.yaml (format plat « clé: valeur »).
export function readChangeMeta(dir) {
  const meta = {};
  for (const line of readText(path.join(dir, '.openspec.yaml')).split(/\r?\n/)) {
    const m = /^([\w-]+):\s*(.*?)\s*$/.exec(line);
    if (m) meta[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return meta;
}

// Première tâche non cochée de tasks.md (texte sans la case), ou null.
export function nextTask(dir) {
  return /^\s*-\s*\[ \]\s*(.+?)\s*$/m.exec(readText(path.join(dir, 'tasks.md')))?.[1] ?? null;
}

export function taskProgress(dir) {
  const tasks = readText(path.join(dir, 'tasks.md'));
  const done = (tasks.match(/^\s*-\s*\[[xX]\]/gm) ?? []).length;
  return { done, total: done + (tasks.match(/^\s*-\s*\[ \]/gm) ?? []).length };
}

// Exigences retirées par un delta : titres « ### Requirement: » de sa section REMOVED (un bloc REMOVED n'a pas de scénario).
export function removedRequirements(markdown) {
  const out = [];
  let removed = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (/^##\s/.test(line)) removed = /^##\s+REMOVED\s+Requirements\b/i.test(line);
    const req = removed && /^###\s+Requirement:\s*(.+?)\s*$/.exec(line);
    if (req) out.push(req[1]);
  }
  return out;
}

// Scénarios attendus : ceux des specs principales, sauf les exigences qu'un change en cours retire,
// et les ADDED / MODIFIED des changes en cours.
// complete : toutes les tâches du change sont cochées ; avant, un scénario sans test n'est qu'un avertissement.
// empty : specs où aucun scénario n'a été lu alors qu'il en faut (format inattendu) ; sans cela, 0 scénario vaudrait 100 %.
export function collectScenarios(root) {
  const id = (capability, scenario) => `${capability}/${slugify(scenario)}`;
  const empty = [];
  const active = listChanges(root);
  const removed = new Set(active.flatMap((change) => specFiles(path.join(change.dir, 'specs'))
    .flatMap(({ file, capability }) => removedRequirements(readText(file)).map((r) => `${capability}\0${r}`))));
  const main = specFiles(path.join(root, 'openspec', 'specs')).flatMap(({ file, capability }) => {
    const found = parseScenarios(readText(file)).map((s) => ({ ...s, capability, id: id(capability, s.scenario) }));
    if (!found.length) empty.push(toPosix(path.relative(root, file)));
    return found.filter((s) => !removed.has(`${capability}\0${s.requirement}`));
  });
  const changes = active.flatMap((change) => {
    const { done, total } = taskProgress(change.dir);
    const complete = total > 0 && done === total;
    return specFiles(path.join(change.dir, 'specs')).flatMap(({ file, capability }) => {
      const text = readText(file);
      const found = parseScenarios(text)
        .filter((s) => s.section === 'ADDED' || s.section === 'MODIFIED')
        .map((s) => ({ ...s, capability, id: id(capability, s.scenario), change: change.name, complete }));
      if (!found.length && /^##\s+(ADDED|MODIFIED)\s+Requirements\b/im.test(text)) empty.push(toPosix(path.relative(root, file)));
      return found;
    });
  });
  return { main, changes, empty, duplicates: duplicateIds([...main, ...changes]) };
}

// Deux scénarios d'une capability au même slug partagent un identifiant : un seul tag les couvrirait tous les deux.
function duplicateIds(scenarios) {
  const groups = new Map();
  for (const s of scenarios) {
    const key = `${s.change ?? ''}\0${s.id}`;
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  return [...groups.values()].filter((g) => g.length > 1)
    .map((g) => ({ id: g[0].id, change: g[0].change ?? null, requirements: g.map((s) => s.requirement) }));
}

// Tags « @scenario <capability>/<scénario> » : Map id → ["fichier:ligne"].
// Seuls les fichiers de test couvrent un scénario ; un tag ailleurs (code de production) est rangé dans « ignored ».
export function collectTags(root, { testPattern = DEFAULT_TEST_PATTERN } = {}) {
  const isTest = new RegExp(testPattern);
  const tags = new Map();
  const ignored = new Map();
  for (const file of walkFiles(root, (f) => TRACE_EXTENSIONS.has(path.extname(f).toLowerCase()))) {
    const text = readText(file);
    if (!text.includes('@scenario')) continue;
    const rel = toPosix(path.relative(root, file));
    const target = isTest.test(rel) ? tags : ignored;
    text.split('\n').forEach((line, i) => {
      for (const m of line.matchAll(SCENARIO_TAG)) target.set(m[1], [...(target.get(m[1]) ?? []), `${rel}:${i + 1}`]);
    });
  }
  return Object.assign(tags, { ignored });
}

export function trace(root, config) {
  const { main, changes, empty, duplicates } = collectScenarios(root);
  const tags = collectTags(root, { testPattern: config?.trace?.test_pattern });
  const known = new Set([...main, ...changes].map((s) => s.id));
  const uncoveredMain = main.filter((s) => !tags.has(s.id));
  const untested = changes.filter((s) => !tags.has(s.id));
  const uncoveredChanges = untested.filter((s) => s.complete);
  const pendingChanges = untested.filter((s) => !s.complete);
  const orphans = [...tags].filter(([id]) => !known.has(id)).map(([id, where]) => ({ id, where }));
  const covered = main.length - uncoveredMain.length;
  const coverage = main.length ? Math.floor((covered / main.length) * 100) : 100;
  const min = config?.trace?.min_coverage ?? 100;
  const ok = uncoveredChanges.length === 0 && duplicates.length === 0 && orphans.length === 0 && empty.length === 0 && coverage >= min;
  const outsideTests = [...tags.ignored].map(([id, where]) => ({ id, where }));
  return {
    ok, scenarios: main.length, covered, coverage, min,
    changeScenarios: changes.length, changesCovered: changes.length - untested.length,
    uncoveredChanges, pendingChanges, uncoveredMain, duplicates, orphans, outsideTests, empty,
  };
}

export function formatTrace(report, { limit = 20 } = {}) {
  const lines = [`Specs principales : ${report.covered}/${report.scenarios} scénarios couverts (${report.coverage} %, minimum ${report.min} %)`];
  if (report.changeScenarios) lines.push(`Changes en cours : ${report.changesCovered}/${report.changeScenarios} scénarios couverts`);
  const list = (title, items) => {
    if (!items.length) return;
    lines.push(`${title} :`, ...items.slice(0, limit).map((x) => `  - ${x}`));
    if (items.length > limit) lines.push(`  … ${items.length - limit} de plus`);
  };
  list('Specs sans aucun scénario lu (format attendu : « #### Scenario: <nom> »)', report.empty ?? []);
  list('Scénarios de même nom dans une capability (un seul identifiant pour les deux : renomme l\'un)', report.duplicates.map((d) =>
    `${d.id}${d.change ? ` (${d.change})` : ''} : ${d.requirements.map((r) => `« ${r ?? 'hors exigence'} »`).join(', ')}`));
  list('Scénarios sans test, toutes les tâches du change cochées', report.uncoveredChanges.map((s) => `${s.id} (${s.change})`));
  list('Scénarios sans test, tâches restantes (avertissement ; bloquant une fois toutes les tâches cochées)', report.pendingChanges.map((s) => `${s.id} (${s.change})`));
  if (report.coverage < report.min) list('Scénarios des specs sans test', report.uncoveredMain.map((s) => s.id));
  list('Tags @scenario orphelins', report.orphans.map((o) => `${o.id} → ${o.where.join(', ')}`));
  list('Tags @scenario hors fichier de test (ignorés : seul un test couvre un scénario)', report.outsideTests.map((o) => `${o.id} → ${o.where.join(', ')}`));
  return lines.join('\n');
}

const ADR_REF = /docs\/adr\/[^\s()[\]<>"'`]+?\.md/g;

// Règles des pistes, lues dans « tracks » du contrat (défauts : S, M, L de defaultConfig) :
// x-track obligatoire sur un change en cours ; spec → au moins une delta spec ; design → design.md ; adr → design.md cite un ADR.
// Tout ADR cité doit exister.
export function trackRules(config) {
  const rules = { ...defaultConfig().tracks };
  for (const [name, custom] of Object.entries(config?.tracks ?? {})) rules[name] = { ...rules[name], ...custom };
  return rules;
}

export function checkPolicy(root, config = {}) {
  const issues = [];
  const tracks = trackRules(config);
  const names = Object.keys(tracks).join(', ');
  for (const change of listChanges(root, { archived: true })) {
    const label = change.archived ? `archive/${change.name}` : change.name;
    const error = (detail) => issues.push({ level: 'error', label, detail });
    const track = readChangeMeta(change.dir)['x-track'];
    if (!track) {
      // Sans piste, aucune règle ne s'appliquerait : bloquant pour un change en cours.
      if (!change.archived) error(`piste non déclarée (x-track: ${names} dans .openspec.yaml)`);
      continue;
    }
    const rules = Object.hasOwn(tracks, track) ? tracks[track] : null;
    if (!rules) {
      error(`x-track invalide : ${track} (pistes : ${names})`);
      continue;
    }
    if (rules.spec && !change.archived && specFiles(path.join(change.dir, 'specs')).length === 0) {
      error(`piste ${track} : aucune delta spec (specs/<capability>/spec.md)`);
    }
    const design = readText(path.join(change.dir, 'design.md'));
    if (!design) {
      if (rules.design === 'required' || rules.adr === 'required') error(`piste ${track} : design.md manquant`);
      continue;
    }
    const adrs = [...new Set([...design.matchAll(ADR_REF)].map((m) => m[0]))];
    if (!adrs.length && rules.adr === 'required') error(`piste ${track} : design.md doit citer un ADR (docs/adr/…)`);
    for (const adr of adrs) {
      if (!fs.existsSync(path.join(root, adr))) error(`ADR introuvable : ${adr}`);
    }
  }
  return issues;
}

// Un change = une branche = un worktree, dossier frère du projet : le run d'un change n'est pas troublé par le cadrage
// du suivant (trace et pistes portent sur tous les changes en cours du dossier). Seulement après la porte de cadrage
// (x-validated). Le worktree part de HEAD ; le change et les ADR cités par son design.md, s'ils sont nouveaux (non
// suivis ou seulement indexés), y sont déplacés et commités. Un change déjà commité reste aussi dans le dossier
// principal (stayed: true). Retourne { target, branch, moved, stayed } ou { error }.
export function createWorktree(root, change, { target, branch = change } = {}) {
  const git = (args, cwd = root) => spawnSync('git', args, { cwd, encoding: 'utf8' });
  const rel = `openspec/changes/${change}`;
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(change) || change === 'archive') return { error: `nom de change invalide : ${change}` };
  if (!fs.existsSync(path.join(root, rel))) return { error: `change introuvable : ${rel}` };
  if (!readChangeMeta(path.join(root, rel))['x-validated']) return { error: `${change} : cadrage non validé (x-validated absent de .openspec.yaml) : passe d'abord la porte de cadrage` };
  // Préfixe vide = racine du dépôt. Pas de comparaison de chemins : sous Windows, git rend le nom long (runneradmin)
  // d'un dossier que Node voit sous son nom court 8.3 (RUNNER~1).
  const prefix = git(['rev-parse', '--show-prefix']);
  if (prefix.status !== 0 || prefix.stdout.trim() !== '') return { error: 'le projet doit être la racine de son dépôt git' };
  if (git(['rev-parse', '--verify', '--quiet', 'HEAD']).status !== 0) return { error: 'aucun commit : le worktree part de HEAD' };
  for (const file of ['.harness/hx.mjs', CONFIG_PATH]) {
    if (git(['cat-file', '-e', `HEAD:${file}`]).status !== 0) return { error: `${file} n'est pas commité : le worktree part de HEAD` };
  }
  const dirty = git(['status', '--porcelain', '--untracked-files=no', '--', '.harness', '.claude', 'CLAUDE.md', 'AGENTS.md', ...ADAPTER_DIRS, 'openspec/config.yaml']).stdout.trim();
  if (dirty) return { error: `harness modifié et non commité (le worktree part de HEAD) :\n${dirty}` };
  const adrs = [...readText(path.join(root, rel, 'design.md')).matchAll(ADR_REF)].map((m) => m[0]);
  const paths = [...new Set([rel, ...adrs])].filter((p) => fs.existsSync(path.join(root, p)));
  const status = git(['status', '--porcelain', '-z', '--untracked-files=all', '--', ...paths]).stdout.split('\0').filter(Boolean);
  // Nouveaux : non suivis (??) ou ajoutés à l'index (A). Le reste modifie un fichier déjà commité.
  const isNew = (entry) => /^(\?\?|A[ MD]) /.test(entry);
  const changed = status.filter((entry) => !isNew(entry));
  if (changed.length) {
    return { error: `fichiers déjà commités et modifiés : commite-les d'abord (le change restera aussi dans le dossier principal) :\n${changed.join('\n')}` };
  }
  const staged = status.filter((entry) => entry.startsWith('A')).map((entry) => entry.slice(3));
  const untracked = status.filter((entry) => !entry.startsWith('AD')).map((entry) => entry.slice(3));
  if (git(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).status === 0) return { error: `la branche ${branch} existe déjà` };
  const dest = path.resolve(target ?? path.join(path.dirname(root), `${path.basename(root)}-${change}`));
  if (fs.existsSync(dest)) return { error: `le dossier existe déjà : ${dest}` };
  const add = git(['worktree', 'add', '-q', '-b', branch, dest, 'HEAD']);
  if (add.status !== 0) return { error: `git worktree add a échoué : ${add.stderr.trim()}` };
  // Permissions accordées dans le dossier principal (« toujours autoriser ») : non suivies par git, donc absentes
  // du worktree. Sans elles, le run redemanderait chaque commande déjà accordée.
  const localSettings = path.join(root, LOCAL_SETTINGS);
  if (fs.existsSync(localSettings) && !fs.existsSync(path.join(dest, LOCAL_SETTINGS))) {
    fs.mkdirSync(path.dirname(path.join(dest, LOCAL_SETTINGS)), { recursive: true });
    fs.copyFileSync(localSettings, path.join(dest, LOCAL_SETTINGS));
  }
  const moved = untracked.length > 0;
  if (moved) {
    for (const p of untracked) {
      fs.mkdirSync(path.dirname(path.join(dest, p)), { recursive: true });
      fs.copyFileSync(path.join(root, p), path.join(dest, p));
    }
    const commit = git(['add', '--', ...untracked], dest).status === 0 && git(['commit', '-q', '-m', `${change} : proposition`], dest);
    if (!commit || commit.status !== 0) {
      return { error: `worktree créé (${dest}), mais le commit de la proposition a échoué : ${commit?.stderr?.trim() ?? 'git add'}. Le change reste aussi dans le dossier principal.` };
    }
    if (staged.length) git(['rm', '-q', '--cached', '--', ...staged]);
    for (const p of untracked) fs.rmSync(path.join(root, p), { force: true });
    if (!fs.readdirSync(path.join(root, rel), { recursive: true }).some((f) => fs.statSync(path.join(root, rel, f)).isFile())) {
      fs.rmSync(path.join(root, rel), { recursive: true, force: true });
    }
  }
  return { target: dest, branch, moved, stayed: fs.existsSync(path.join(root, rel)) };
}

export const RUN_REPORT = 'run-report.md';
// Journal de run écrit par hx-implement : hypothèses et décisions de chaque tâche, relu après un compactage et par hx-review.
export const RUN_LOG = 'run-log.md';

// Verdict du rapport de fin de run écrit par hx-review, lu sur son titre « ## <change> : <verdict> ».
// null sans rapport ; « illisible » si le titre n'a pas ce format.
export function reportVerdict(dir) {
  const file = path.join(dir, RUN_REPORT);
  if (!fs.existsSync(file)) return null;
  return /^##\s+[^:\n]+?\s+:\s+(.+?)\s*$/m.exec(readText(file))?.[1] ?? 'illisible';
}

export function changeState(dir) {
  const meta = readChangeMeta(dir);
  const tasks = taskProgress(dir);
  const report = reportVerdict(dir);
  let stage = 'run en cours';
  if (!meta['x-validated']) stage = 'cadrage';
  else if (report) stage = `rapport : ${report}`;
  else if (tasks.done === 0) stage = 'validé, run à lancer';
  return { track: meta['x-track'] ?? null, validated: meta['x-validated'] ?? null, tasks, report, stage };
}

function realPath(p) {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
}

// Changes en cours de chaque worktree du dépôt, dossier principal compris : un run avance dans son worktree pendant
// que l'utilisateur cadre le change suivant ailleurs. Hors dépôt git : le seul dossier du projet.
export function worktreeStatus(root) {
  const listed = spawnSync('git', ['worktree', 'list', '--porcelain'], { cwd: root, encoding: 'utf8' });
  const trees = listed.status !== 0 ? [{ path: root, branch: null }] : listed.stdout.split(/\r?\n\r?\n/).map((block) => {
    const tree = { path: null, branch: null };
    for (const line of block.split(/\r?\n/)) {
      const [key, ...value] = line.split(' ');
      if (key === 'worktree') tree.path = value.join(' ');
      else if (key === 'branch') tree.branch = value.join(' ').replace(/^refs\/heads\//, '');
      else if (key === 'bare') tree.bare = true;
    }
    return tree;
  }).filter((tree) => tree.path && !tree.bare && fs.existsSync(tree.path));
  const here = realPath(root);
  const base = readAnswers(root).default_branch || 'main';
  return trees.map(({ path: dir, branch }, i) => {
    const changes = listChanges(dir).map((change) => ({ name: change.name, ...changeState(change.dir) }));
    return {
      path: dir,
      branch,
      current: realPath(dir) === here,
      main: i === 0,
      changes,
      shipped: i === 0 ? null : shippedState(dir, branch, base),
    };
  });
}

// Worktree dont la branche finit par l'archive OpenSpec (dernier commit posé par /hx-ship) : livré. Mergé si ce commit
// est dans la base locale ou dans sa copie distante connue (sans fetch : un merge par squash reste « à merger »).
function shippedState(dir, branch, base) {
  if (!branch || branch === base) return null;
  const git = (...args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
  if (!/ : archive OpenSpec$/.test(git('log', '-1', '--format=%s', branch).stdout.trim())) return null;
  const merged = [base, `origin/${base}`].some((ref) => git('merge-base', '--is-ancestor', branch, ref).status === 0);
  return merged ? 'mergé' : 'à merger';
}

// Prochaine action de l'utilisateur pour un change, en langage naturel : rien à taper dans un terminal.
export function nextAction(change, { here = true } = {}) {
  const where = here ? '' : ' dans la session de ce worktree';
  if (change.stage === 'cadrage') return `reprendre le cadrage${where}`;
  if (change.stage === 'validé, run à lancer') return here ? 'écrire « go » pour lancer le run' : 'ouvrir une session Desktop sur ce dossier et écrire « go »';
  if (change.stage === 'run en cours') return 'attendre la notification de fin de run';
  if (/^Prêt à livrer/.test(change.report ?? '')) return `dire « livre ${change.name} »${where}`;
  return `lire le rapport et décider${where}`;
}

export function shippedAction(shipped) {
  return shipped === 'mergé' ? 'mergé : dire « capitalise et nettoie » dans le dossier principal' : 'livré : PR à merger';
}

export function formatStatus(trees) {
  return trees.flatMap((tree) => [
    `${tree.path}${tree.branch ? ` (${tree.branch})` : ''}${tree.current ? ' · ce dossier' : ''}`,
    ...(tree.changes.length
      ? tree.changes.map((c) => `  ${c.name} · piste ${c.track ?? '?'} · ${c.stage}${c.tasks.total ? ` · tâches ${c.tasks.done}/${c.tasks.total}` : ''} → ${nextAction(c, { here: tree.current })}`)
      : tree.shipped ? [] : ['  aucun change en cours']),
    ...(tree.shipped ? [`  ${shippedAction(tree.shipped)}`] : []),
  ]).join('\n');
}

// Incidents d'environnement signalés par l'agent (hx incident) : commande refusée, outil absent, permission
// impossible. Rangés dans le dépôt git commun, hors de l'arbre de travail : partagés par tous les worktrees, jamais
// commités, gardés d'une session à l'autre jusqu'à ce que l'utilisateur les traite (hx incident --clear).
export const INCIDENTS_FILE = path.join('hx', 'incidents.jsonl');
export const INCIDENT_MAX_LENGTH = 500;

export function incidentsPath(root) {
  const r = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: root, encoding: 'utf8' });
  return r.status === 0 && r.stdout.trim() ? path.join(r.stdout.trim(), INCIDENTS_FILE) : null;
}

export function readIncidents(root) {
  const file = incidentsPath(root);
  if (!file) return [];
  return readText(file).split('\n').flatMap((line) => {
    try {
      const entry = JSON.parse(line);
      return entry && typeof entry.message === 'string' ? [entry] : [];
    } catch {
      return [];
    }
  });
}

// Une ligne par signalement : date, branche, change éventuel, message sur une ligne et tronqué.
export function recordIncident(root, message, { change, now = new Date() } = {}) {
  const file = incidentsPath(root);
  if (!file) throw new Error('hors d\'un dépôt git : incident non consigné');
  const text = String(message).replace(/\s+/g, ' ').trim();
  const entry = {
    at: now.toISOString(),
    branch: spawnSync('git', ['branch', '--show-current'], { cwd: root, encoding: 'utf8' }).stdout?.trim() || null,
    ...(change ? { change } : {}),
    message: text.length > INCIDENT_MAX_LENGTH ? `${text.slice(0, INCIDENT_MAX_LENGTH - 1)}…` : text,
  };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(entry)}\n`);
  return entry;
}

export function formatIncident(entry) {
  return `${entry.at.slice(0, 16).replace('T', ' ')}${entry.branch ? ` · ${entry.branch}` : ''}${entry.change ? ` · ${entry.change}` : ''} : ${entry.message}`;
}

// Mesures de la revue d'élagage (docs/elagage.md), écrites dans .openspec.yaml par hx-triage (porte) et hx-review.
// Une clé absente veut dire « non mesuré » (étape non passée, ou change antérieur), jamais zéro.
export const METRICS = [
  { key: 'x-gate-corrections', label: 'Porte de cadrage, corrections demandées' },
  { key: 'x-gate-removed', label: 'Contre-relecture, décisions retirées ou simplifiées' },
  { key: 'x-review-confirmed', label: 'Revue, constats bloquants ou importants confirmés' },
  { key: 'x-review-discarded', label: 'Revue, constats écartés (faux positifs)' },
  { key: 'x-review-minors', label: 'Revue, mineurs proposés' },
  { key: 'x-review-deferred', label: 'Revue, importants reportés hors du change' },
  { key: 'x-review-rounds', label: 'Revue, tours (boucle de correction comprise)' },
  { key: 'x-run-assumptions', label: 'Run, hypothèses à confirmer' },
];

// Agrège les mesures des changes archivés (date de l'archive ≥ since, si donnée).
export function stats(root, { since } = {}) {
  const archived = listChanges(root, { archived: true })
    .filter((c) => c.archived && (!since || (/^\d{4}-\d{2}-\d{2}/.exec(c.name)?.[0] ?? '') >= since));
  const tracks = {};
  const metrics = Object.fromEntries(METRICS.map(({ key }) => [key, { total: 0, measured: 0, nonzero: 0 }]));
  const invalid = [];
  for (const change of archived) {
    const meta = readChangeMeta(change.dir);
    const track = meta['x-track'] ?? '?';
    tracks[track] = (tracks[track] ?? 0) + 1;
    for (const { key } of METRICS) {
      if (meta[key] === undefined) continue;
      if (!/^\d+$/.test(meta[key])) {
        invalid.push(`${change.name} : ${key}: ${meta[key]}`);
        continue;
      }
      const m = metrics[key];
      m.total += Number(meta[key]);
      m.measured += 1;
      if (Number(meta[key]) > 0) m.nonzero += 1;
    }
  }
  return { since: since ?? null, archived: archived.length, tracks, metrics, invalid };
}

export function formatStats(report) {
  const tracks = Object.entries(report.tracks).map(([t, n]) => `${t} ${n}`).join(' · ');
  const lines = [`${report.archived} change(s) archivé(s)${report.since ? ` depuis le ${report.since}` : ''}${tracks ? ` (${tracks})` : ''}`];
  for (const { key, label } of METRICS) {
    const m = report.metrics[key];
    lines.push(m.measured ? `  ${label} : ${m.total} · ${m.nonzero} change(s) concerné(s) sur ${m.measured} mesuré(s)` : `  ${label} : non mesuré`);
  }
  if (report.invalid.length) lines.push('Valeurs ignorées (entier attendu) :', ...report.invalid.map((x) => `  - ${x}`));
  return lines.join('\n');
}

// Indice de confiance d'un run terminé, calculé sur les fichiers du change et sur git, jamais déclaré par l'agent qui a
// produit le code. Il décide si le harness lance /hx-ship seul (livraison automatique) : aucune exclusion, et un score
// au moins égal à ship.min_confidence. Les compteurs viennent de .openspec.yaml (hx-review) ; un compteur absent
// exclut la livraison automatique, car « non mesuré » ne vaut pas zéro.
// fixable : la boucle de correction de hx-review peut ramener la pénalité à zéro sans l'utilisateur.
export const CONFIDENCE_PENALTIES = [
  { key: 'x-run-assumptions', points: 10, label: 'hypothèses à confirmer', fixable: false },
  { key: 'x-review-minors', points: 5, label: 'mineurs proposés, non appliqués', fixable: true },
  { key: 'x-review-unreviewed', points: 5, label: 'constats corrigés après la dernière relecture', fixable: true },
];
const DEPENDENCY_POINTS = 15;
const DEPENDENCY_FILE = /(^|\/)(package(-lock)?\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|requirements[^/]*\.txt|pyproject\.toml|poetry\.lock|uv\.lock|Pipfile(\.lock)?|go\.(mod|sum)|Cargo\.(toml|lock)|pom\.xml|build\.gradle(\.kts)?|gradle\.lockfile|[^/]+\.(cs|fs|vb)proj|Directory\.Packages\.props|packages\.lock\.json|Gemfile(\.lock)?|composer\.(json|lock))$/;
// Harness, CI, permissions et specs principales : un changement ici se relit avant d'être poussé.
const SHIP_GUARDED = /^(\.harness\/|\.claude\/|\.codex\/|\.agents\/|\.opencode\/|\.dsh\/|\.github\/|openspec\/specs\/|(CLAUDE|AGENTS)\.md$|openspec\/config\.yaml$|\.copier-answers\.yml$)/;

function branchDiff(root) {
  const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  const base = readAnswers(root).default_branch || 'main';
  for (const ref of [base, `origin/${base}`]) {
    const mergeBase = git('merge-base', 'HEAD', ref);
    if (mergeBase.status !== 0) continue;
    const from = mergeBase.stdout.trim();
    if (from === git('rev-parse', 'HEAD').stdout.trim()) return { base: ref, error: `aucun commit propre au change depuis ${ref}` };
    const files = git('diff', '--name-only', '--no-renames', from, 'HEAD').stdout.split(/\r?\n/).filter(Boolean);
    return { base: ref, files };
  }
  return { base, error: `branche de base ${base} introuvable : diff non mesurable` };
}

// Commits de code postérieurs au dernier commit de .openspec.yaml, hors base reprise et merges. Les mesures en cours
// de réécriture (non commitées) sont lues telles quelles : la boucle relance hx confidence avant de les commiter.
function commitsAfterMeasures(root, change, base) {
  const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  const metaFile = `openspec/changes/${change}/.openspec.yaml`;
  if (git('status', '--porcelain', '--', metaFile).stdout.trim()) return 0;
  const measured = git('log', '-1', '--format=%H', '--', metaFile).stdout.trim();
  if (!measured) return 0;
  return git('rev-list', '--no-merges', `${measured}..HEAD`, `^${base}`, '--', '.', `:(exclude)openspec/changes/${change}`)
    .stdout.split(/\r?\n/).filter(Boolean).length;
}

// Journal de revue d'un change (review.jsonl, tenu par hx-review) : une ligne par tour de relecture
// {"round":1,"head":"<sha relu>"}, une ligne par constat
// {"round":1,"severity":"important","where":"src/a.js:12","what":"…","outcome":"corrigé"}. Le modèle juge chaque
// constat ; hx en tire les compteurs x-review-* (jamais tenus de tête sur plusieurs tours) et le tableau du rapport.
// outcome : corrigé (après la relecture de son tour, donc pas encore relu au tour suivant), appliqué (avant une
// relecture : mineur ou important repris dans la boucle), proposé (mineur non appliqué), reporté (important hors du
// change), écarté (faux positif). reason obligatoire pour reporté et écarté.
export const REVIEW_FILE = 'review.jsonl';
const REVIEW_OUTCOMES = {
  bloquant: ['corrigé', 'appliqué', 'écarté'],
  important: ['corrigé', 'appliqué', 'reporté', 'écarté'],
  mineur: ['proposé', 'appliqué', 'écarté'],
};

export function readReview(dir) {
  const rounds = [];
  const findings = [];
  const errors = [];
  const text = readText(path.join(dir, REVIEW_FILE));
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    const at = `ligne ${i + 1}`;
    let e;
    try { e = JSON.parse(line); } catch { errors.push(`${at} : JSON invalide`); return; }
    if (!isObject(e) || !Number.isInteger(e.round) || e.round < 1) { errors.push(`${at} : round entier ≥ 1 attendu`); return; }
    if (e.severity === undefined) {
      if (typeof e.head !== 'string' || !/^[0-9a-f]{7,40}$/i.test(e.head)) errors.push(`${at} : head (commit relu) attendu`);
      else if (e.round !== rounds.length + 1) errors.push(`${at} : tour ${e.round} hors d'ordre (attendu ${rounds.length + 1})`);
      else rounds.push({ round: e.round, head: e.head });
      return;
    }
    const allowed = REVIEW_OUTCOMES[e.severity];
    if (!allowed) errors.push(`${at} : severity bloquant, important ou mineur attendue`);
    else if (!allowed.includes(e.outcome)) errors.push(`${at} : outcome ${e.outcome ?? 'absent'} impossible pour un ${e.severity} (${allowed.join(', ')})`);
    else if (e.round > rounds.length) errors.push(`${at} : tour ${e.round} sans ligne de tour {"round":${e.round},"head":…} avant`);
    else if (!String(e.where ?? '').trim() || !String(e.what ?? '').trim()) errors.push(`${at} : where (fichier:ligne) et what attendus`);
    else if (['reporté', 'écarté'].includes(e.outcome) && !String(e.reason ?? '').trim()) errors.push(`${at} : reason attendue pour ${e.outcome}`);
    else findings.push({ round: e.round, severity: e.severity, where: e.where, what: e.what, outcome: e.outcome, reason: e.reason ?? null });
  });
  return { exists: text !== '', rounds, findings, errors };
}

export function reviewMeasures({ rounds, findings }) {
  const last = rounds.length;
  const n = (f) => findings.filter(f).length;
  return {
    'x-review-confirmed': n((f) => f.severity !== 'mineur' && f.outcome !== 'écarté'),
    'x-review-discarded': n((f) => f.outcome === 'écarté'),
    'x-review-unreviewed': n((f) => f.outcome === 'corrigé' && f.round === last),
    'x-review-minors': n((f) => f.outcome === 'proposé' || f.outcome === 'reporté'),
    'x-review-deferred': n((f) => f.outcome === 'reporté'),
    'x-review-rounds': last,
    'x-review-head': rounds.at(-1)?.head ?? null,
  };
}

// Remplace ou ajoute des clés de premier niveau de .openspec.yaml, sans toucher aux autres lignes.
export function writeChangeMeta(dir, values) {
  const file = path.join(dir, '.openspec.yaml');
  const lines = readText(file).split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  for (const [key, value] of Object.entries(values)) {
    const i = lines.findIndex((l) => l.startsWith(`${key}:`));
    if (i >= 0) lines[i] = `${key}: ${value}`;
    else lines.push(`${key}: ${value}`);
  }
  fs.writeFileSync(file, `${lines.join('\n')}\n`);
}

const SEVERITY_ORDER = ['bloquant', 'important', 'mineur'];
export function formatReviewTables({ findings }) {
  const sorted = [...findings].sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) || a.round - b.round);
  const cell = (t) => String(t).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
  const next = (f) => ({ corrigé: `corrigé (tour ${f.round})`, appliqué: 'appliqué', proposé: 'proposé', reporté: `reporté : ${f.reason}`, écarté: `écarté : ${f.reason}` })[f.outcome];
  const table = ['| Gravité | Fichier:ligne | Constat | Suite (corrigé, proposé, écarté et pourquoi) |', '|---|---|---|---|',
    ...sorted.map((f) => `| ${f.severity} | \`${cell(f.where)}\` | ${cell(f.what)} | ${cell(next(f))} |`)];
  const minors = sorted.filter((f) => f.outcome === 'proposé' || f.outcome === 'reporté')
    .map((f) => `- ${f.severity === 'important' ? '**important** · ' : ''}${f.what} (\`${f.where}\`)${f.reason ? ` : ${f.reason}` : ''}`);
  return `### Revue\n${sorted.length ? table.join('\n') : 'Aucun constat.'}\n\n### Mineurs proposés (non appliqués)\n${minors.length ? minors.join('\n') : 'Aucun'}`;
}

// Ce que la revue d'une PR doit encore relire : les commits de code posés après la dernière relecture du run
// (x-review-head dans .openspec.yaml, change en cours ou archivé), hors base reprise, merges et openspec/
// (archive, rapport, mesures). Correctifs de CI et corrections non relues y tombent ; le code déjà relu, non.
// mode « rien » : aucun code nouveau ; « delta » : relire ces commits ; « complet » : relire toute la PR.
export function reviewDelta(root, change) {
  const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  const result = { change, mode: 'complet', reason: '', head: null, base: null, commits: [] };
  const all = listChanges(root, { archived: true });
  const found = all.find((c) => !c.archived && c.name === change)
    ?? all.filter((c) => c.archived && /^\d{4}-\d{2}-\d{2}-(.+)$/.exec(c.name)?.[1] === change).at(-1);
  if (!found) return { ...result, reason: `change introuvable (ni en cours ni archivé) : ${change}` };
  const head = readChangeMeta(found.dir)['x-review-head'];
  if (!head) return { ...result, reason: 'aucune relecture du run consignée (x-review-head absent)' };
  result.head = head;
  if (git('cat-file', '-e', `${head}^{commit}`).status !== 0) return { ...result, reason: `commit relu ${head} introuvable` };
  if (git('merge-base', '--is-ancestor', head, 'HEAD').status !== 0) return { ...result, reason: `commit relu ${head} absent de l'historique de la branche` };
  const diff = branchDiff(root);
  if (diff.error?.includes('introuvable')) return { ...result, reason: diff.error };
  result.base = diff.base;
  const log = git('log', '--no-merges', '--format=%H%x09%s', `${head}..HEAD`, `^${diff.base}`, '--', '.', ':(exclude)openspec');
  if (log.status !== 0) return { ...result, reason: 'historique git illisible' };
  result.commits = log.stdout.split(/\r?\n/).filter(Boolean).reverse().map((line) => {
    const [sha, subject] = line.split('\t');
    const files = git('diff-tree', '--no-commit-id', '--name-only', '-r', sha, '--', '.', ':(exclude)openspec').stdout.split(/\r?\n/).filter(Boolean);
    return { sha, subject, files };
  });
  result.mode = result.commits.length ? 'delta' : 'rien';
  result.reason = result.commits.length
    ? `${result.commits.length} commit(s) de code après la relecture du run (${head.slice(0, 7)})`
    : `aucun code nouveau depuis la relecture du run (${head.slice(0, 7)}) : archive, rapport ou base reprise seulement`;
  return result;
}

export function formatReviewDelta(r) {
  const lines = [`Revue de PR : ${r.mode} · ${r.reason}`];
  for (const c of r.commits) lines.push(`  ${c.sha.slice(0, 7)} ${c.subject} (${c.files.join(', ')})`);
  if (r.mode === 'delta') lines.push(`Diff à relire : git show ${r.commits.map((c) => c.sha.slice(0, 7)).join(' ')} -- . ':(exclude)openspec'`);
  if (r.mode === 'complet' && r.base) lines.push(`Diff à relire : git diff ${r.base}...HEAD`);
  return lines.join('\n');
}

export function confidence(root, change) {
  const config = loadConfig(root).config ?? {};
  const ship = { ...defaultConfig().ship, ...(isObject(config.ship) ? config.ship : {}) };
  const result = {
    change, auto: false, enabled: ship.auto === true, score: 0, ceiling: 0, threshold: ship.min_confidence,
    round: null, maxRounds: ship.max_rounds, next: 'user', reason: '', exclusions: [], penalties: [], diff: null, stale: null,
  };
  const exclude = (reason) => result.exclusions.push(reason);
  if (!result.enabled) exclude('livraison automatique désactivée (ship.auto dans .harness/config.json)');
  const dir = path.join(root, 'openspec', 'changes', change);
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(change) || change === 'archive' || !fs.existsSync(dir)) {
    exclude(`change introuvable : openspec/changes/${change}`);
    return decideNext(result);
  }
  const meta = readChangeMeta(dir);
  const tasks = taskProgress(dir);
  const verdict = reportVerdict(dir);
  if (meta['x-track'] !== 'M') exclude(`piste ${meta['x-track'] ?? 'absente'} : seule une piste M se livre seule`);
  if (!meta['x-validated']) exclude('cadrage non validé (x-validated absent)');
  if (!tasks.total || tasks.done < tasks.total) exclude(`tâches ${tasks.done}/${tasks.total}`);
  if (verdict !== 'Prêt à livrer') exclude(verdict ? `rapport de fin de run : ${verdict}` : 'pas de rapport de fin de run');
  const count = (key) => (/^\d+$/.test(meta[key] ?? '') ? Number(meta[key]) : null);
  for (const key of ['x-review-deferred', 'x-review-rounds', ...CONFIDENCE_PENALTIES.map((p) => p.key)]) {
    if (count(key) === null) exclude(`${key} absent ou invalide dans .openspec.yaml`);
  }
  if (count('x-review-deferred') > 0) exclude(`constats importants reportés hors du change : ${count('x-review-deferred')}`);
  result.round = count('x-review-rounds');
  let score = 100;
  const penalize = (label, points, fixable) => {
    result.penalties.push({ label, points, fixable });
    score -= points;
  };
  for (const { key, points, label, fixable } of CONFIDENCE_PENALTIES) {
    if (count(key) > 0) penalize(`${label} : ${count(key)}`, points * count(key), fixable);
  }
  const dirty = spawnSync('git', ['status', '--porcelain', '--untracked-files=no', '--', '.', `:(exclude)openspec/changes/${change}`], { cwd: root, encoding: 'utf8' });
  if (dirty.status !== 0) exclude('hors dépôt git : diff non mesurable');
  else if (dirty.stdout.trim()) exclude('modifications non commitées hors du change');
  const diff = dirty.status === 0 ? branchDiff(root) : null;
  if (diff?.error) exclude(diff.error);
  else if (diff) {
    const code = diff.files.filter((f) => !f.startsWith('openspec/changes/'));
    result.diff = { base: diff.base, files: code.length };
    const guarded = code.filter((f) => SHIP_GUARDED.test(f));
    if (guarded.length) exclude(`harness, CI ou specs principales modifiés : ${guarded.join(', ')}`);
    const dependencies = code.filter((f) => DEPENDENCY_FILE.test(f));
    if (dependencies.length) penalize(`dépendances modifiées : ${dependencies.join(', ')}`, DEPENDENCY_POINTS, false);
    const after = commitsAfterMeasures(root, change, diff.base);
    if (after) {
      result.stale = `mesures antérieures au code : ${after} commit(s) après la dernière écriture de .openspec.yaml, score figé (hx-review, « Corrections après le rapport »)`;
      exclude(result.stale);
    }
  }
  result.score = Math.max(0, score);
  result.ceiling = Math.max(0, 100 - result.penalties.filter((p) => !p.fixable).reduce((sum, p) => sum + p.points, 0));
  result.auto = result.exclusions.length === 0 && result.score >= result.threshold;
  return decideNext(result);
}

// Suite du run : livrer, corriger encore (boucle de correction de hx-review), ou rendre la main. Corriger n'a de
// sens que si le plafond (score une fois mineurs appliqués et corrections relues) atteint le seuil. ship.max_rounds
// compte les tours de correction, après la première revue. Des mesures antérieures au code ne sont pas une exclusion
// de l'utilisateur : un tour de boucle relit les corrections et les remet à jour.
function decideNext(r) {
  const fixes = Math.max(0, (r.round ?? 0) - 1);
  const [next, reason] = r.auto ? ['ship', 'score au seuil']
    : r.exclusions.some((e) => e !== r.stale) ? ['user', 'exclusion : seul l\'utilisateur peut la lever']
      : r.ceiling < r.threshold ? ['user', `plafond ${r.ceiling} sous le seuil : hypothèses et dépendances, seul l'utilisateur les lève`]
        : fixes >= r.maxRounds ? ['user', `tours de correction épuisés (${fixes}/${r.maxRounds}, ship.max_rounds) : demander à l'utilisateur la suite`]
          : ['fix', `tour ${fixes + 1}/${r.maxRounds} de la boucle de correction : appliquer les mineurs, faire relire les corrections`];
  return Object.assign(r, { next, reason });
}

export function formatConfidence(r) {
  const decision = r.auto ? 'automatique' : 'par l\'utilisateur';
  const lines = [`${r.change} : score ${r.score}/100 (seuil ${r.threshold}, plafond ${r.ceiling}) · livraison ${decision}`];
  if (r.exclusions.length) lines.push('Exclusions :', ...r.exclusions.map((e) => `  ✗ ${e}`));
  lines.push(r.penalties.length ? 'Pénalités :' : 'Pénalités : aucune', ...r.penalties.map((p) => `  −${p.points} ${p.label}${p.fixable ? ' (corrigeable)' : ''}`));
  if (r.diff) lines.push(`Diff : ${r.diff.files} fichier(s) hors openspec/changes/ (base ${r.diff.base})`);
  const nexts = { ship: '/hx-ship', fix: 'corriger', user: 'rendre la main' };
  lines.push(`Suite : ${nexts[r.next]} (${r.reason})`);
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Commandes CLI
// ---------------------------------------------------------------------------

export function parseFlags(args) {
  const out = { _: [] };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (!arg.startsWith('--')) {
      out._.push(arg);
      continue;
    }
    const [key, value] = arg.slice(2).split(/=(.*)/s);
    if (value !== undefined) out[key] = value;
    else if (VALUE_FLAGS.has(key)) out[key] = args[i + 1]?.startsWith('--') ? undefined : args[++i];
    else out[key] = true;
  }
  return out;
}

// Contrat valide, ou null après avoir expliqué pourquoi : rien ne s'exécute sur un contrat invalide.
function requireValidConfig(root, options) {
  const { config, errors } = loadValidConfig(root, options);
  if (!config && !errors.length) console.error(`hx : ${CONFIG_PATH} absent : lance /hx-setup ou « hx detect --write »`);
  else if (errors.length) console.error(`hx : contrat invalide (${CONFIG_PATH}) :\n${errors.map((e) => `  ✗ ${e}`).join('\n')}`);
  return errors.length ? null : config;
}

// Option à valeur donnée sans valeur (« --file » en dernier, ou suivie d'une autre option).
function missingValue(opts) {
  const flag = [...VALUE_FLAGS].find((key) => key in opts && opts[key] === undefined);
  if (flag) console.error(`hx : --${flag} attend une valeur`);
  return Boolean(flag);
}

function unknownComponent(config, name) {
  if (!isUnknownComponent(config, name)) return false;
  console.error(`hx : composant inconnu « ${name} » (connus : ${Object.keys(config.components ?? {}).join(', ') || 'aucun'})`);
  return true;
}

function cmdRun(root, args) {
  const opts = parseFlags(args);
  const name = opts._[0];
  if (missingValue(opts)) return 2;
  if (!name) {
    console.error('usage : hx run <commande> [--component <nom>] [--file <chemin>]');
    return 2;
  }
  const config = requireValidConfig(root, { structural: true });
  if (!config) return 1;
  if (unknownComponent(config, opts.component)) return 2;
  if (opts.file && opts.component) {
    console.error('hx : --file et --component sont exclusifs (le composant se déduit du fichier)');
    return 2;
  }
  const invocations = resolveInvocations(config, root, name, {
    component: opts.component,
    file: opts.file,
    fileOnly: Boolean(opts['file-only']),
  });
  if (invocations.length === 0) {
    // --file-only (hooks) : pas de variante rapide, rien à faire. Sinon, rien exécuté n'est pas un succès :
    // un test ciblé qui « passe » sans avoir tourné fausserait le rouge attendu par hx-tdd.
    if (opts.file && opts['file-only']) {
      console.error(`hx : pas de « ${name}-file » pour ${opts.file}, rien à exécuter`);
      return 0;
    }
    if (opts.file) {
      console.error(`hx : ${opts.file} n'appartient à aucun composant qui définit « ${name} » : rien exécuté`);
      return 3;
    }
    console.error(`hx : aucun composant ne définit « ${name} » (voir ${CONFIG_PATH})`);
    return 3;
  }
  let failed = 0;
  for (const inv of invocations) {
    console.error(`▶ ${name} · ${inv.component} : ${inv.command}`);
    if (!execute(inv.command, inv.cwd, { capture: false }).ok) failed += 1;
  }
  return failed ? 1 : 0;
}

function cmdCheck(root, args) {
  const opts = parseFlags(args);
  if (missingValue(opts)) return 2;
  const config = requireValidConfig(root);
  if (!config) return 1;
  if (unknownComponent(config, opts.component)) return 2;
  const results = [];
  if (fs.existsSync(path.join(root, 'openspec'))) {
    const validate = (label, args) => runStep({ label, component: '—', command: openspecCommand(root, args), cwd: root }, opts);
    results.push(validate('openspec', ['validate', '--all', '--strict', '--no-interactive']));
    if (!opts.fast) {
      results.push(validate('archives', ['validate', '--archived', '--no-interactive']));
      results.push(inProcessStep('pistes', () => {
        const issues = checkPolicy(root, config);
        const output = issues.map((i) => `${i.level === 'error' ? '✗' : '⚠'} ${i.label} : ${i.detail}`).join('\n');
        return { ok: !issues.some((i) => i.level === 'error'), output, notice: issues.length > 0 };
      }, opts));
      results.push(inProcessStep('trace', () => {
        const report = trace(root, config);
        return { ok: report.ok, output: formatTrace(report), notice: report.pendingChanges.length > 0 };
      }, opts));
    }
  } else {
    results.push({ label: 'openspec', component: '—', skipped: true, reason: 'dossier openspec/ absent' });
  }
  if (readManifest(root).tools.length) {
    results.push(inProcessStep('adapters', () => {
      const drift = adaptersDrift(root);
      return { ok: !drift.length, output: drift.length ? `Fichiers des autres harness périmés (relance node .harness/hx.mjs adapters) :\n${drift.map((f) => `- ${f}`).join('\n')}` : '' };
    }, opts));
  }
  for (const step of opts.fast ? FAST_STEPS : CHECK_STEPS) {
    const invocations = resolveInvocations(config, root, step, { component: opts.component });
    // Pas de « vert » sans test exécuté : une étape test absente est un échec, pas un saut.
    if (invocations.length === 0 && step === 'test') {
      results.push({ label: step, component: opts.component ?? '—', ok: false, reason: 'non défini : aucun test exécuté' });
    } else if (invocations.length === 0) results.push({ label: step, component: '—', skipped: true, reason: 'non défini' });
    for (const inv of invocations) results.push(runStep({ label: step, ...inv }, opts));
  }
  const failed = results.filter((r) => !r.skipped && !r.ok).length;
  printResults(failed ? `hx check : ${failed} échec(s)` : 'hx check : tout est vert', results);
  return failed ? 1 : 0;
}

export function nodeVersionOk(version = process.versions.node) {
  const [major, minor] = version.split('.').map(Number);
  return major > MIN_NODE[0] || (major === MIN_NODE[0] && minor >= MIN_NODE[1]);
}

// Version de Claude Code (« 2.1.319 (Claude Code) ») comparée au minimum. Absente ou illisible : avertissement,
// car Claude Code Desktop embarque sa propre version, hors du PATH.
export function claudeCodeCheck(version) {
  const min = MIN_CLAUDE_CODE.join('.');
  const parts = /^(\d+)\.(\d+)\.(\d+)/.exec(String(version ?? '').trim())?.slice(1).map(Number);
  if (!parts) return { level: 'warn', detail: `version non vérifiable (claude absent du PATH ?) : vérifie qu'elle est ≥ ${min} (/status)` };
  const diff = parts.map((n, i) => n - MIN_CLAUDE_CODE[i]).find((d) => d !== 0) ?? 0;
  return diff >= 0
    ? { level: 'ok', detail: `${parts.join('.')} (minimum ${min})` }
    : { level: 'error', detail: `${parts.join('.')} < ${min} : correctifs de sécurité manquants, mets Claude Code à jour (claude update)` };
}

export function installedClaudeCodeVersion() {
  const r = spawnSync('claude --version', { shell: true, encoding: 'utf8', env: env(), timeout: 15000 });
  return r.status === 0 ? r.stdout.trim() : null;
}

const HOOK_EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop'];

// .claude/settings.json : JSON valide (un conflit de fusion le rend illisible, et Claude Code ignore alors les hooks)
// et chaque événement du harness câblé sur .harness/hooks.mjs.
export function checkSettings(root) {
  const file = path.join(root, '.claude', 'settings.json');
  if (!fs.existsSync(file)) return { level: 'warn', detail: '.claude/settings.json absent' };
  let settings;
  try {
    settings = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    return { level: 'error', detail: `.claude/settings.json invalide, hooks inactifs : ${err.message}` };
  }
  const wired = (event) => (settings.hooks?.[event] ?? [])
    .some((group) => (group.hooks ?? []).some((h) => String(h.command ?? '').includes('.harness/hooks.mjs')));
  const missing = HOOK_EVENTS.filter((event) => !wired(event));
  return missing.length
    ? { level: 'warn', detail: `hooks non câblés : ${missing.join(', ')}` }
    : { level: 'ok', detail: '.claude/settings.json' };
}

// Sandbox de Claude Code (commandes shell seulement), opt-in proposé par /hx-setup. Sans failIfUnavailable, une
// plateforme qui ne le supporte pas repasse en silence hors sandbox. settings : réglages du projet fusionnés.
export function sandboxCheck(settings, shipAuto) {
  const sandbox = settings?.sandbox ?? {};
  if (sandbox.enabled === true) {
    return sandbox.failIfUnavailable === true
      ? { level: 'ok', detail: 'activé, sans repli hors sandbox' }
      : { level: 'warn', detail: 'activé, mais repli silencieux hors sandbox si la plateforme ne le supporte pas : ajoute sandbox.failIfUnavailable: true' };
  }
  return shipAuto
    ? { level: 'warn', detail: 'livraison automatique sans sandbox : les commandes shell du run tournent sans isolation (/hx-setup peut l\'activer)' }
    : { level: 'ok', detail: 'désactivé (opt-in, proposé par /hx-setup)' };
}

function projectSettings(root) {
  const read = (name) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(root, '.claude', name), 'utf8'));
    } catch {
      return {};
    }
  };
  const shared = read('settings.json');
  const local = read('settings.local.json');
  return { ...shared, ...local, sandbox: { ...shared.sandbox, ...local.sandbox } };
}

const CONFLICT_MARKER = /^(<{7}|>{7})( |$)/m;

// Restes d'un `copier update` en conflit dans les fichiers du harness : marqueurs <<<<<<< / >>>>>>> ou fichiers .rej.
export function mergeLeftovers(root) {
  const files = ['CLAUDE.md', 'AGENTS.md', 'openspec/config.yaml', '.github/workflows/hx-check.yml']
    .flatMap((rel) => [rel, `${rel}.rej`])
    .map((rel) => path.join(root, rel))
    .filter((file) => fs.existsSync(file));
  for (const dir of ['.claude', '.harness', ...ADAPTER_DIRS]) {
    files.push(...walkFiles(path.join(root, dir), () => true, { skip: (name) => name === 'node_modules' }));
  }
  return files
    .filter((file) => file.endsWith('.rej') || CONFLICT_MARKER.test(readText(file)))
    .map((file) => toPosix(path.relative(root, file)));
}

// Version du template d'un projet (.copier-answers.yml) comparée au dernier tag de sa source.
export function readAnswers(root) {
  const answers = {};
  for (const line of readText(path.join(root, '.copier-answers.yml')).split(/\r?\n/)) {
    const m = /^([\w-]+):\s*(.*?)\s*$/.exec(line);
    if (m) answers[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return answers;
}

const parseVersion = (text) => /^v?(\d+)\.(\d+)\.(\d+)/.exec(text ?? '')?.slice(1).map(Number) ?? null;
const compareVersions = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

export function templateStatus(root, { timeout = 15000 } = {}) {
  const { _commit: commit, _src_path: src } = readAnswers(root);
  if (!src) return null;
  const url = src.replace(/^gh:/, 'https://github.com/');
  const r = spawnSync('git', ['ls-remote', '--tags', '--refs', url], { encoding: 'utf8', timeout });
  if (r.status !== 0) return { level: 'warn', detail: `dernière version inconnue (${src} injoignable)` };
  const tags = r.stdout.split('\n').map((l) => l.split('refs/tags/')[1]).filter((t) => parseVersion(t));
  if (!tags.length) return { level: 'warn', detail: `${src} n'a aucun tag de version : le projet suit sa branche par défaut` };
  const latest = tags.sort((a, b) => compareVersions(parseVersion(b), parseVersion(a)))[0];
  const current = parseVersion(commit);
  // copier enregistre « git describe » : v0.2.0-3-gabc1234 est postérieur à v0.2.0, donc au moins à jour à ce tag près.
  if (current && compareVersions(current, parseVersion(latest)) >= 0) return { level: 'ok', detail: `${commit} (dernière : ${latest})` };
  return { level: 'warn', detail: `${commit ?? 'version inconnue'}, dernière : ${latest} → /hx-update (ou « mets à jour le harness »)` };
}

// Fichiers des autres harness qui ne correspondent plus à leur source (.claude/, CLAUDE.md, .harness/project.md).
export function adaptersDrift(root) {
  try {
    const p = plan(root);
    return [...p.write, ...p.remove.map((rel) => `${rel} (à retirer)`)];
  } catch (err) {
    return [`${MANIFEST} : ${err.message}`];
  }
}

function cmdAdapters(root, args) {
  const opts = parseFlags(args);
  if (opts.parity) {
    console.log(formatParity(parity()));
    return 0;
  }
  let tools;
  try {
    tools = validTools(opts.tools === undefined ? readManifest(root).tools : String(opts.tools).split(',').map((t) => t.trim()).filter(Boolean));
  } catch (err) {
    console.error(`hx : ${err.message}`);
    return 2;
  }
  const names = tools.map((t) => TOOLS[t].label).join(', ') || 'aucun autre harness';
  if (opts.check) {
    const drift = adaptersDrift(root);
    console.log(drift.length ? `hx adapters : ${drift.length} fichier(s) périmé(s)\n${drift.map((f) => `  ✗ ${f}`).join('\n')}` : `hx adapters : à jour (${names})`);
    return drift.length ? 1 : 0;
  }
  const r = sync(root, tools, { force: opts.force === true });
  if (!r.ok) {
    console.error(`hx : ces fichiers existent déjà et ne viennent pas du harness :\n${r.foreign.map((f) => `  - ${f}`).join('\n')}\nReporte leur contenu utile dans .harness/project.md (consignes) ou .claude/ (skills, agents, rules), puis relance avec --force.`);
    return 1;
  }
  console.log(`hx adapters : ${names} · ${r.write.length} fichier(s) écrit(s), ${r.remove.length} retiré(s)`);
  return 0;
}

function cmdDoctor(root, args) {
  const opts = parseFlags(args);
  const checks = [];
  const add = (level, label, detail = '') => checks.push({ level, label, detail });

  add(nodeVersionOk() ? 'ok' : 'error', 'Node', `${process.versions.node} (minimum ${MIN_NODE.join('.')})`);

  const { config, error } = loadConfig(root);
  let runnable = false;
  if (!config) add('error', 'Contrat', error === 'absent' ? `${CONFIG_PATH} absent : lance /hx-setup` : error);
  else {
    const issues = validateConfig(config, root);
    // Les commandes s'exécutent dès que le contrat est structurellement sain, même incomplet (pendant /hx-setup).
    runnable = !issues.some((i) => i.structural);
    if (!issues.some((i) => i.level === 'error')) add('ok', 'Contrat', `${components(config).length} composant(s)`);
    for (const i of issues) add(i.level, i.label, i.detail);
    if (!config.architecture?.profile?.size) add('warn', 'Architecture', 'profil non renseigné : lance /hx-setup');
  }

  const claude = readText(path.join(root, 'CLAUDE.md'));
  add(claude.includes('@.harness/project.md') ? 'ok' : 'warn', 'CLAUDE.md', claude ? 'importe .harness/project.md' : 'absent');
  const project = readText(path.join(root, '.harness', 'project.md'));
  if (!project) add('warn', 'Carte du projet', '.harness/project.md absent');
  else if (project.includes('hx:todo')) add('warn', 'Carte du projet', 'pas encore personnalisée : lance /hx-setup');
  else add('ok', 'Carte du projet', '.harness/project.md');

  const settings = checkSettings(root);
  add(settings.level, 'Hooks Claude Code', settings.detail);
  const others = readManifest(root).tools;
  if (others.length) {
    const drift = adaptersDrift(root);
    add(drift.length ? 'error' : 'ok', 'Autres harness', drift.length
      ? `fichiers périmés, relance node .harness/hx.mjs adapters : ${drift.join(', ')}`
      : others.map((t) => TOOLS[t]?.label ?? t).join(', '));
    for (const c of harnessChecks(root, others, { run: !opts['no-run'] })) add(c.level, c.label, c.detail);
  }
  const sandbox = sandboxCheck(projectSettings(root), config?.ship?.auto === true);
  add(sandbox.level, 'Sandbox', sandbox.detail);

  const conflicts = mergeLeftovers(root);
  if (conflicts.length) add('error', 'Fusion copier update', `conflits non résolus : ${conflicts.join(', ')}`);

  const tracked = ['.harness/hx.mjs', '.harness/hooks.mjs', CONFIG_PATH, '.harness/project.md', 'CLAUDE.md', '.claude/settings.json'];
  const ignored = spawnSync('git', ['check-ignore', ...tracked], { cwd: root, encoding: 'utf8' });
  if (ignored.status === 0) add('error', 'Git', `fichiers ignorés par .gitignore : ${ignored.stdout.trim().split('\n').join(', ')}`);

  const pinned = readVersions(root).openspec;
  add(fs.existsSync(path.join(root, 'openspec', 'config.yaml')) ? 'ok' : 'error', 'OpenSpec', 'openspec/config.yaml');
  try {
    pinnedOpenspec(root);
  } catch (err) {
    add('error', 'OpenSpec', err.message);
  }
  if (!opts['no-run']) {
    const template = templateStatus(root);
    if (template) add(template.level, 'Template Harness', template.detail);
    const claudeCode = claudeCodeCheck(installedClaudeCodeVersion());
    add(claudeCode.level, 'Claude Code', claudeCode.detail);
    const installed = installedOpenspecVersion();
    if (!installed) add('warn', 'CLI openspec', `absente du PATH (requise par /opsx:*) : npm i -g @fission-ai/openspec@${pinned}`);
    else if (pinned && installed !== pinned) add('warn', 'CLI openspec', `${installed} installée, ${pinned} épinglée`);
    else add('ok', 'CLI openspec', installed);
  }

  if (runnable && !opts['no-run']) {
    for (const step of DOCTOR_STEPS) {
      for (const inv of resolveInvocations(config, root, step)) {
        const r = execute(inv.command, inv.cwd, { capture: true });
        add(r.ok ? 'ok' : 'error', `${step} · ${inv.component}`, r.ok ? fmtMs(r.ms) : `échec : ${inv.command}\n${tail(r.output, 20)}`);
      }
    }
  }

  const icons = { ok: '✓', warn: '⚠', error: '✗' };
  console.log('hx doctor');
  for (const c of checks) console.log(`  ${icons[c.level]} ${c.label}${c.detail ? ` : ${c.detail.replace(/\n/g, '\n      ')}` : ''}`);
  const errors = checks.filter((c) => c.level === 'error').length;
  const warnings = checks.filter((c) => c.level === 'warn').length;
  console.log(`\n${errors} erreur(s), ${warnings} avertissement(s)`);
  return errors ? 1 : 0;
}

function cmdDetect(root, args) {
  const opts = parseFlags(args);
  const result = detect(root);
  if (opts.json) console.log(JSON.stringify(result, null, 2));
  else {
    console.log('Composants détectés :');
    for (const [name, c] of Object.entries(result.components)) {
      console.log(`  ${name}  (${c.stack}, ${c.path})`);
      for (const [cmd, line] of Object.entries(c.commands)) console.log(`    ${cmd.padEnd(10)} ${line}`);
    }
    const { files, loc, sizeHint } = result.stats;
    console.log(`\nTaille : ${loc} lignes dans ${files} fichiers source → ${sizeHint} (indicatif)`);
    if (result.notes.length) console.log(`\nRemarques :\n${result.notes.map((n) => `  - ${n}`).join('\n')}`);
  }
  if (!opts.write) return 0;
  const { config, error } = loadConfig(root);
  if (error && error !== 'absent') {
    console.error(`hx : ${error}`);
    return 1;
  }
  const base = config ?? defaultConfig();
  if (Object.keys(base.components ?? {}).length && !opts.force) {
    console.error(`hx : ${CONFIG_PATH} contient déjà des composants (--force pour les remplacer)`);
    return 1;
  }
  console.error(`hx : écrit ${path.relative(process.cwd(), writeConfig(root, { ...base, components: result.components }))}`);
  return 0;
}

function cmdTrace(root, args) {
  const opts = parseFlags(args);
  const report = trace(root, loadConfig(root).config ?? {});
  if (opts.json) console.log(JSON.stringify(report, null, 2));
  else {
    const pending = report.pendingChanges.length;
    const verdict = !report.ok ? '✗ traçabilité incomplète' : pending ? `✓ aucun échec (${pending} scénario(s) de change encore sans test)` : '✓ traçabilité complète';
    console.log(`hx trace\n${formatTrace(report)}\n\n${verdict}`);
  }
  return report.ok ? 0 : 1;
}

function cmdMigrate(root) {
  const { config, error } = loadConfig(root);
  if (!config) {
    if (error === 'absent') return 0; // rien à migrer : /hx-setup créera le contrat
    console.error(`hx : ${error}`);
    return 1;
  }
  const { config: migrated, added } = migrateConfig(config);
  if (!added.length) {
    console.log('hx migrate : contrat à jour');
    return 0;
  }
  writeConfig(root, migrated);
  console.log(`hx migrate : clés ajoutées à ${CONFIG_PATH} : ${added.join(', ')}`);
  return 0;
}

function cmdWorktree(root, args) {
  const opts = parseFlags(args);
  if (missingValue(opts)) return 2;
  const change = opts._[0];
  if (!change) {
    console.error('usage : hx worktree <change> [--path <dossier>] [--branch <nom>]');
    return 2;
  }
  const result = createWorktree(root, change, { target: opts.path, branch: opts.branch });
  if (result.error) {
    console.error(`hx : ${result.error}`);
    return 1;
  }
  console.log([
    `Worktree prêt : ${result.target} (branche ${result.branch})${result.moved ? ` ; change déplacé et commité : « ${change} : proposition »` : ''}.`,
    ...(result.stayed ? [`⚠ ${change} était déjà commité : il reste aussi dans ce dossier, dont hx check restera rouge sur ses scénarios tant qu'il n'est pas mergé.`] : []),
    ...(fs.existsSync(path.join(result.target, LOCAL_SETTINGS)) ? [`Permissions locales (${LOCAL_SETTINGS}) reprises dans le worktree.`] : []),
    `Lancer le run : la session entre dans ce worktree (outil EnterWorktree, path ${result.target}) et lance /hx-implement ${change}.`,
    `Repli, si la session ne peut pas y entrer : dans Claude Code Desktop, nouvelle session sur le dossier ${result.target}, mode Auto (Cmd/Ctrl+Shift+M), puis écrire « go » : la session lance /hx-implement ${change} d'elle-même.`,
    'Après le merge : une session sur le dossier principal propose « Capitaliser et nettoyer » (hx-learn, puis suppression du worktree et de sa branche).',
  ].join('\n'));
  return 0;
}

function cmdStatus(root, args) {
  const trees = worktreeStatus(root);
  if (parseFlags(args).json) console.log(JSON.stringify(trees, null, 2));
  else {
    const incidents = readIncidents(root);
    console.log(`hx status\n${formatStatus(trees)}${incidents.length ? `\n\nIncidents d'environnement signalés : ${incidents.length} (node .harness/hx.mjs incident --list)` : ''}`);
  }
  return 0;
}

function cmdIncident(root, args) {
  const opts = parseFlags(args);
  if (missingValue(opts)) return 2;
  if (opts.list) {
    const incidents = readIncidents(root);
    if (opts.json) console.log(JSON.stringify(incidents, null, 2));
    else console.log(incidents.length ? `hx incident : ${incidents.length} signalé(s)\n${incidents.map((e) => `- ${formatIncident(e)}`).join('\n')}` : 'hx incident : aucun incident signalé');
    return 0;
  }
  if (opts.clear) {
    const count = readIncidents(root).length;
    const file = incidentsPath(root);
    if (file) fs.rmSync(file, { force: true });
    console.log(`hx incident : ${count} incident(s) effacé(s)`);
    return 0;
  }
  const message = opts._.join(' ').trim();
  if (!message) {
    console.error('usage : hx incident "<ce qui est cassé>" [--change <nom>] · hx incident --list [--json] · hx incident --clear');
    return 2;
  }
  recordIncident(root, message, { change: opts.change });
  // Accusé de réception fixe : personne ne répond pendant un run, l'agent ne doit pas attendre de réponse.
  console.log("Incident consigné. L'utilisateur le verra au démarrage de sa prochaine session et dans hx status ; personne ne répondra pendant ce travail. Continue si la suite ne dépend pas de ce qui est cassé, sans contourner un contrôle ; sinon arrête-toi et dis ce qui bloque (rapport « Bloqué » pendant un run).");
  return 0;
}

function cmdStats(root, args) {
  const opts = parseFlags(args);
  if (missingValue(opts)) return 2;
  if (opts.since !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(opts.since)) {
    console.error('hx : --since attend une date AAAA-MM-JJ');
    return 2;
  }
  const report = stats(root, { since: opts.since });
  if (opts.json) console.log(JSON.stringify(report, null, 2));
  else console.log(`hx stats\n${formatStats(report)}`);
  return 0;
}

function cmdReviewRecord(root, args) {
  const opts = parseFlags(args);
  const active = listChanges(root).map((c) => c.name);
  const change = opts._[0] ?? (active.length === 1 ? active[0] : undefined);
  const dir = change && listChanges(root).find((c) => c.name === change)?.dir;
  if (!dir) {
    console.error(`usage : hx review-record <change> (changes en cours : ${active.join(', ') || 'aucun'})`);
    return 2;
  }
  const review = readReview(dir);
  if (!review.exists) {
    console.error(`hx review-record : ${path.relative(root, path.join(dir, REVIEW_FILE))} absent (une ligne par tour, une par constat : voir hx-review)`);
    return 1;
  }
  if (review.errors.length || !review.rounds.length) {
    console.error(`hx review-record : ${REVIEW_FILE} invalide, mesures inchangées`);
    for (const e of review.errors.length ? review.errors : ['aucun tour de relecture ({"round":1,"head":"<sha>"})']) console.error(`  - ${e}`);
    return 1;
  }
  const measures = reviewMeasures(review);
  writeChangeMeta(dir, measures);
  console.log(`hx review-record : .openspec.yaml mis à jour (${Object.entries(measures).map(([k, v]) => `${k.replace('x-review-', '')} ${String(v).slice(0, 7)}`).join(' · ')})`);
  console.log(`\n${formatReviewTables(review)}`);
  return 0;
}

function cmdReviewDelta(root, args) {
  const opts = parseFlags(args);
  const active = listChanges(root).map((c) => c.name);
  const change = opts._[0] ?? (active.length === 1 ? active[0] : undefined);
  if (!change) {
    console.error('usage : hx review-delta <change> [--json]');
    return 2;
  }
  const r = reviewDelta(root, change);
  console.log(opts.json ? JSON.stringify(r, null, 2) : formatReviewDelta(r));
  return 0;
}

function cmdConfidence(root, args) {
  const opts = parseFlags(args);
  const active = listChanges(root).map((c) => c.name);
  const change = opts._[0] ?? (active.length === 1 ? active[0] : undefined);
  if (!change) {
    console.error(`usage : hx confidence <change> [--json]${active.length ? ` (changes en cours : ${active.join(', ')})` : ''}`);
    return 2;
  }
  const r = confidence(root, change);
  if (opts.json) console.log(JSON.stringify(r, null, 2));
  else console.log(`hx confidence\n${formatConfidence(r)}`);
  return r.auto ? 0 : 1;
}

// ---------------------------------------------------------------------------
// Garde de livraison : l'archive OpenSpec (dernier commit de la PR) n'a lieu que sur décision de l'utilisateur ou
// si « hx confidence » l'autorise. Elle vit ici, pas seulement dans un hook : elle vaut pour tout harness, y compris
// ceux dont les hooks ne voient pas le lancement d'un skill (Codex).
// ---------------------------------------------------------------------------

const SHIP_TTL_MS = 6 * 60 * 60 * 1000;

// Hors du dépôt, par projet (un worktree est un projet) : « decision » est écrite par les hooks quand l'utilisateur
// décide de livrer (clic ou message), « pass » par la garde quand elle laisse passer.
function shipFile(root, kind) {
  const key = createHash('sha256').update(realPath(root)).digest('hex').slice(0, 16);
  return path.join(os.tmpdir(), 'hx-hooks', `${key}.${kind}.json`);
}

function readShip(root, kind, now) {
  const data = readJson(shipFile(root, kind));
  return data && now - Date.parse(data.at) < SHIP_TTL_MS ? data : null;
}

function writeShip(root, kind, data) {
  const file = shipFile(root, kind);
  if (!data) return fs.rmSync(file, { force: true });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  return fs.writeFileSync(file, JSON.stringify(data));
}

// Décision de l'utilisateur, consignée par les hooks (answer) ou retirée par un refus (null).
export function noteShipDecision(root, answer, now = Date.now()) {
  writeShip(root, 'decision', answer ? { at: new Date(now).toISOString(), answer } : null);
  if (!answer) writeShip(root, 'pass', null);
}

export function grantShipPass(root, change, mode, answer = null, now = Date.now()) {
  writeShip(root, 'pass', { at: new Date(now).toISOString(), change: change ?? null, mode, answer });
}

// { ok, mode: 'manual' | 'auto', detail } ou { ok: false, detail }. Une décision vaut une livraison ; le laissez-passer
// qu'elle donne couvre l'archive du même change, à nouveau après un correctif (revert puis archive).
export function shipGate(root, named, now = Date.now()) {
  const active = listChanges(root).map((c) => c.name);
  const change = named || (active.length === 1 ? active[0] : null);
  const pass = readShip(root, 'pass', now);
  if (pass && (!pass.change || !change || pass.change === change)) {
    return { ok: true, mode: pass.mode, detail: pass.mode === 'manual' ? `livraison décidée par l'utilisateur (« ${pass.answer ?? 'livrer'} »)` : 'livraison automatique autorisée par hx confidence' };
  }
  const decision = readShip(root, 'decision', now);
  if (decision) {
    writeShip(root, 'decision', null);
    grantShipPass(root, change, 'manual', decision.answer, now);
    return { ok: true, mode: 'manual', detail: `livraison décidée par l'utilisateur (« ${decision.answer} »)` };
  }
  const r = change ? confidence(root, change) : null;
  if (r?.auto) {
    grantShipPass(root, change, 'auto', null, now);
    return { ok: true, mode: 'auto', detail: `livraison automatique autorisée par hx confidence (score ${r.score}/100, seuil ${r.threshold})` };
  }
  const why = r ? `score ${r.score}/100, seuil ${r.threshold}${r.exclusions.length ? ` ; ${r.exclusions.join(' ; ')}` : ''}` : 'change non précisé';
  return {
    ok: false,
    detail: `aucune décision de l'utilisateur, et hx confidence n'autorise pas la livraison automatique (${why}).${r?.next === 'fix' ? ` Le plafond ${r.ceiling} atteint le seuil : suis la boucle de correction de hx-review, puis relance.` : ''}`
      + ' Seule une décision de l\'utilisateur ouvre la livraison : choix « livrer » à la question « Livraison » (voir hx-review), ou message « livre <change> ».',
  };
}

function cmdShipGate(root, args) {
  const gate = shipGate(root, parseFlags(args)._[0]);
  console[gate.ok ? 'log' : 'error'](`hx ship-gate : ${gate.ok ? `${gate.detail} : mode ${gate.mode === 'manual' ? 'manuel' : 'automatique'} de /hx-ship` : `livraison refusée, ${gate.detail}`}`);
  return gate.ok ? 0 : 1;
}

function cmdOpenspec(root, args) {
  if (args[0] === 'archive') {
    const gate = shipGate(root, args.slice(1).find((a) => !a.startsWith('-')));
    if (!gate.ok) {
      console.error(`hx : archive refusée, ${gate.detail}`);
      return 1;
    }
  }
  return execute(openspecCommand(root, args), root, { capture: false }).code;
}

const HELP = `hx : contrat de commandes du harness

  hx run <commande> [--component <nom>] [--file <chemin> [--file-only]]
                      exécute une commande du contrat (.harness/config.json)
  hx check [--fast] [--component <nom>] [--verbose]
                      openspec (validate, archives) + pistes + trace + lint + typecheck + arch + test
                      --fast : openspec validate + lint + typecheck
  hx trace [--json]   scénarios OpenSpec ↔ tests tagués « @scenario <capability>/<scénario> »
  hx doctor [--no-run]
                      vérifie l'installation et exécute chaque commande
  hx detect [--json] [--write [--force]]
                      propose les composants à partir des manifestes
  hx worktree <change> [--path <dossier>] [--branch <nom>]
                      branche + worktree frère pour le run d'un change validé (y déplace et commite le change s'il est nouveau)
  hx status [--json]  changes en cours de chaque worktree : piste, étape (cadrage, run, rapport), tâches
  hx incident "<ce qui est cassé>" [--change <nom>] · --list [--json] · --clear
                      consigne un environnement cassé (commande refusée, outil absent, permission impossible),
                      sans valeur secrète ni contenu de fichier ; vu au démarrage de session et dans hx status
  hx stats [--since AAAA-MM-JJ] [--json]
                      mesures d'élagage des changes archivés (porte, contre-relecture, revue)
  hx confidence [<change>] [--json]
                      indice de confiance d'un run terminé : 0 si le harness peut lancer /hx-ship seul, 1 sinon ;
                      plafond atteignable et suite (livrer, corriger, rendre la main)
  hx review-record [<change>]
                      compte les constats de review.jsonl (journal de revue) dans les x-review-* de .openspec.yaml,
                      et affiche les tableaux « Revue » et « Mineurs proposés » du rapport
  hx review-delta [<change>] [--json]
                      ce que la revue d'une PR doit relire : rien, les commits de code posés après la relecture
                      du run (x-review-head), ou toute la PR
  hx adapters [--tools codex,opencode,antigravity,dsh,vibe] [--check] [--force] [--parity]
                      génère les fichiers des autres harness depuis CLAUDE.md et .claude/ (sans --tools : ceux déjà choisis)
                      --check : 1 si un fichier généré est périmé · --parity : tableau de parité par harness
  hx ship-gate [<change>]
                      0 si la livraison est ouverte (décision de l'utilisateur, ou hx confidence), 1 sinon ;
                      « hx openspec archive » applique la même garde
  hx migrate          complète .harness/config.json avec les clés ajoutées par le template
  hx openspec <args>  appelle la version épinglée d'OpenSpec

Codes de sortie : 0 succès · 1 échec · 2 usage · 3 commande non définie (ou --file hors de tout composant qui la définit)`;

export function main(argv = process.argv.slice(2), root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')) {
  const [command, ...rest] = argv;
  switch (command) {
    case 'run': return cmdRun(root, rest);
    case 'check': return cmdCheck(root, rest);
    case 'doctor': return cmdDoctor(root, rest);
    case 'detect': return cmdDetect(root, rest);
    case 'trace': return cmdTrace(root, rest);
    case 'migrate': return cmdMigrate(root);
    case 'adapters': return cmdAdapters(root, rest);
    case 'ship-gate': return cmdShipGate(root, rest);
    case 'worktree': return cmdWorktree(root, rest);
    case 'status': return cmdStatus(root, rest);
    case 'stats': return cmdStats(root, rest);
    case 'incident': return cmdIncident(root, rest);
    case 'confidence': return cmdConfidence(root, rest);
    case 'review-delta': return cmdReviewDelta(root, rest);
    case 'review-record': return cmdReviewRecord(root, rest);
    case 'openspec': return cmdOpenspec(root, rest);
    case undefined: case 'help': case '--help': case '-h':
      console.log(HELP);
      return 0;
    default:
      console.error(`hx : commande inconnue « ${command} »\n\n${HELP}`);
      return 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  try {
    process.exitCode = main();
  } catch (err) {
    console.error(`hx : ${err.message}`);
    process.exitCode = 1;
  }
}
