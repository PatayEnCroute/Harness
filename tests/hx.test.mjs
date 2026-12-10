import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  checkPolicy,
  defaultConfig,
  detect,
  parseScenarios,
  slugify,
  trace,
  formatTrace,
  findComponentForFile,
  main,
  checkSettings,
  changeState,
  confidence,
  formatConfidence,
  reviewDelta,
  formatReviewDelta,
  readReview,
  reviewMeasures,
  createWorktree,
  formatStats,
  formatStatus,
  mergeLeftovers,
  migrateConfig,
  nextAction,
  nodeVersionOk,
  templateStatus,
  openspecCommand,
  parseFlags,
  resolveInvocations,
  shellQuote,
  stats,
  validateConfig,
  worktreeStatus,
  claudeCodeCheck,
  sandboxCheck,
  INCIDENT_MAX_LENGTH,
  readIncidents,
  recordIncident,
} from '../template/.harness/hx.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const fixture = (name) => path.join(here, 'fixtures', name);
const commandsOf = (result) => Object.fromEntries(Object.entries(result.components).map(([n, c]) => [n, c.commands]));

function tempProject(config) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hx-'));
  fs.mkdirSync(path.join(root, '.harness'));
  fs.writeFileSync(path.join(root, '.harness', 'config.json'), JSON.stringify(config));
  return root;
}

const ok = 'node -e "process.exit(0)"';
const ko = 'node -e "process.exit(1)"';

describe('detect', () => {
  test('node : scripts du package.json et npm ci avec lockfile', () => {
    const result = detect(fixture('node'), { python: 'python' });
    assert.deepEqual(commandsOf(result), {
      'fixture-node': {
        setup: 'npm ci',
        lint: 'npm run lint',
        test: 'npm run test',
        'test-file': 'node --test {file}',
      },
    });
    assert.equal(result.components['fixture-node'].path, '.');
    assert.equal(result.stats.sizeHint, 'small');
  });

  test('python : unittest quand pytest est absent, nom tiré du pyproject', () => {
    const result = detect(fixture('python'), { python: 'python' });
    assert.deepEqual(commandsOf(result), {
      'fixture-python': {
        test: 'python -m unittest discover -s tests',
        'test-file': 'python -m unittest {file}',
      },
    });
    assert.match(result.notes.join('\n'), /pytest non détecté/);
  });

  test('dotnet : la solution couvre les projets imbriqués', () => {
    const result = detect(fixture('dotnet'), { python: 'python' });
    assert.deepEqual(Object.keys(result.components), ['dotnet']);
    assert.deepEqual(result.components.dotnet.commands, {
      setup: 'dotnet restore Fixture.sln',
      build: 'dotnet build Fixture.sln',
      lint: 'dotnet format Fixture.sln --verify-no-changes',
      test: 'dotnet test Fixture.sln',
    });
  });

  test('go : commandes standard du module', () => {
    const result = detect(fixture('go'), { python: 'python' });
    assert.equal(result.components.go.commands.test, 'go test ./...');
    assert.equal(result.components.go.commands.lint, 'go vet ./...');
  });

  test('mixte : un composant par stack, nommé d\'après son dossier', () => {
    const result = detect(fixture('mixed'), { python: 'python' });
    assert.deepEqual(
      Object.fromEntries(Object.entries(result.components).map(([n, c]) => [n, [c.stack, c.path]])),
      { api: ['python', 'api'], web: ['node', 'web'] },
    );
  });

  test('noms en collision : chaque composant est conservé', () => {
    const root = writeFiles(fs.mkdtempSync(path.join(os.tmpdir(), 'hx-collide-')), {
      'a/api/package.json': '{"scripts":{"test":"node --test"}}',
      'b/api/package.json': '{"scripts":{"test":"node --test"}}',
      'c/api/package.json': '{"scripts":{"test":"node --test"}}',
    });
    const result = detect(root, { python: 'python' });
    assert.deepEqual(Object.entries(result.components).map(([name, c]) => `${name}=${c.path}`).sort(), ['api-node=b/api', 'api=a/api', 'c-api-node=c/api']);
  });

  test('aucune stack reconnue : une remarque, aucun composant', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hx-empty-'));
    const result = detect(root, { python: 'python' });
    assert.deepEqual(result.components, {});
    assert.match(result.notes[0], /aucune stack reconnue/);
  });
});

describe('résolution des commandes', () => {
  const root = path.join(os.tmpdir(), 'hx-root');
  const config = {
    components: {
      app: { path: '.', commands: { test: 'app-test', lint: 'app-lint' } },
      web: { path: 'web', commands: { test: 'web-test', 'test-file': 'web-test {file}' } },
    },
  };

  test('un fichier est rattaché au composant le plus spécifique', () => {
    const match = findComponentForFile(config, root, path.join(root, 'web', 'src', 'a.test.js'));
    assert.equal(match.component.name, 'web');
    assert.equal(match.relative, path.join('src', 'a.test.js'));
  });

  test('un dossier au nom voisin n\'est pas dans le composant (web2/ hors de web/)', () => {
    assert.equal(findComponentForFile(config, root, path.join(root, 'web2', 'a.js')).component.name, 'app');
  });

  test('variante -file avec {file} relatif au composant', () => {
    const [inv] = resolveInvocations(config, root, 'test', { file: path.join(root, 'web', 'src', 'a b.js') });
    assert.equal(inv.command, `web-test ${shellQuote(path.join('src', 'a b.js'))}`);
    assert.equal(inv.cwd, path.join(root, 'web'));
  });

  test('sans variante -file, la commande complète du composant', () => {
    const [inv] = resolveInvocations(config, root, 'lint', { file: path.join(root, 'README.md') });
    assert.equal(inv.command, 'app-lint');
  });

  test('fichier hors de tout composant : rien à exécuter', () => {
    const other = { components: { web: config.components.web } };
    assert.deepEqual(resolveInvocations(other, root, 'test', { file: path.join(root, 'docs', 'x.md') }), []);
  });

  test('tous les composants qui définissent la commande, ou un seul avec --component', () => {
    assert.deepEqual(resolveInvocations(config, root, 'test').map((i) => i.component), ['app', 'web']);
    assert.deepEqual(resolveInvocations(config, root, 'test', { component: 'web' }).map((i) => i.component), ['web']);
    assert.deepEqual(resolveInvocations(config, root, 'lint').map((i) => i.component), ['app']);
  });
});

describe('validation du contrat', () => {
  test('signale dossier absent, {file} manquant et niveau invalide', () => {
    const root = tempProject({});
    const issues = validateConfig({
      version: 1,
      components: { api: { path: 'absent', commands: { test: 'x', 'test-file': 'x' } } },
      architecture: { level: 7 },
    }, root);
    const errors = issues.filter((i) => i.level === 'error').map((i) => i.detail);
    assert.ok(errors.some((d) => d.includes('dossier introuvable')));
    assert.ok(errors.some((d) => d.includes('{file}')));
    assert.ok(errors.some((d) => d.includes('0 à 4')));
  });

  test('contrat sans aucune commande test : erreur', () => {
    const issues = validateConfig({ version: 1, components: { a: { path: '.', commands: { lint: 'x' } } } }, tempProject({}));
    assert.ok(issues.some((i) => i.level === 'error' && i.label === 'Tests'));
  });

  test('types invalides : erreurs structurelles au lieu d\'un plantage', () => {
    const issues = validateConfig({
      version: 1,
      components: { a: { path: 5, commands: { lint: ['eslint', '.'], test: 'x' } }, b: { path: '.', commands: 'npm test' } },
      trace: { min_coverage: 150 },
      tracks: { M: { design: 'souvent' } },
    }, tempProject({}));
    const structural = issues.filter((i) => i.structural).map((i) => i.detail);
    assert.ok(structural.some((d) => d.includes('dossier introuvable')));
    assert.ok(structural.some((d) => d.includes('« lint » vide ou invalide')));
    assert.ok(structural.some((d) => d.includes('« commands » doit être un objet')));
    assert.ok(issues.some((i) => i.label === 'Trace'));
    assert.ok(issues.some((i) => i.label === 'Pistes' && i.detail.includes('M.design')));
  });

  test('migrateConfig : ajoute les clés manquantes sans rien remplacer', () => {
    const old = { version: 1, components: { a: { path: '.', commands: { test: 'x' } } }, trace: { min_coverage: 80 }, architecture: { level: 2 } };
    const { config, added } = migrateConfig(old);
    assert.equal(config.trace.min_coverage, 80);
    assert.equal(config.architecture.level, 2);
    assert.equal(config.architecture.style, 'feature-first');
    assert.deepEqual(config.tracks, defaultConfig().tracks);
    assert.deepEqual(config.components, old.components);
    assert.ok(added.includes('tracks') && added.includes('architecture.style') && !added.includes('trace.min_coverage'));
    assert.deepEqual(migrateConfig(config).added, [], 'idempotent');
    assert.equal(old.tracks, undefined, 'entrée non modifiée');
  });

  test('aucun composant : erreur', () => {
    const issues = validateConfig(defaultConfig(), tempProject({}));
    assert.ok(issues.some((i) => i.level === 'error' && i.label === 'Composants'));
  });

  test('le config.json du template est le contrat par défaut', () => {
    const shipped = JSON.parse(fs.readFileSync(path.join(repo, 'template', '.harness', 'config.json'), 'utf8'));
    assert.deepEqual(shipped, defaultConfig());
  });
});

describe('CLI', () => {
  const quiet = async (fn) => {
    const { log, error } = console;
    console.log = () => {};
    console.error = () => {};
    try {
      return await fn();
    } finally {
      Object.assign(console, { log, error });
    }
  };

  test('check : 0 si tout passe, 1 si une étape échoue', async () => {
    const green = tempProject({ version: 1, components: { a: { path: '.', commands: { lint: ok, test: ok } } } });
    const red = tempProject({ version: 1, components: { a: { path: '.', commands: { lint: ok, test: ko } } } });
    assert.equal(await quiet(() => main(['check'], green)), 0);
    assert.equal(await quiet(() => main(['check'], red)), 1);
  });

  test('check : jamais vert sans test exécuté', async () => {
    assert.equal(await quiet(() => main(['check'], tempProject(defaultConfig()))), 1, 'contrat par défaut, 0 composant');
    const lintOnly = tempProject({ version: 1, components: { a: { path: '.', commands: { lint: ok } } } });
    assert.equal(await quiet(() => main(['check'], lintOnly)), 1);
    const two = tempProject({ version: 1, components: { a: { path: '.', commands: { lint: ok, test: ok } }, b: { path: '.', commands: { lint: ok } } } });
    assert.equal(await quiet(() => main(['check', '--component', 'b'], two)), 1, 'composant sans test');
  });

  test('check --fast : lint et typecheck seulement', async () => {
    const testKo = tempProject({ version: 1, components: { a: { path: '.', commands: { lint: ok, test: ko } } } });
    const lintKo = tempProject({ version: 1, components: { a: { path: '.', commands: { lint: ko, test: ok } } } });
    assert.equal(await quiet(() => main(['check', '--fast'], testKo)), 0);
    assert.equal(await quiet(() => main(['check', '--fast'], lintKo)), 1);
  });

  test('check : contrat invalide refusé sans plantage, composant et options vérifiés', async () => {
    const broken = tempProject({ version: 1, components: { a: { path: '.', commands: { lint: ['eslint', '.'], test: ok } } } });
    assert.equal(await quiet(() => main(['check'], broken)), 1);
    const root = tempProject({ version: 1, components: { a: { path: '.', commands: { test: ok } } } });
    assert.equal(await quiet(() => main(['check', '--component', 'toString'], root)), 2);
    assert.equal(await quiet(() => main(['check', '--component'], root)), 2);
    assert.equal(await quiet(() => main(['run', 'test', '--file'], root)), 2);
    assert.equal(await quiet(() => main(['run', 'test', '--file', '--verbose'], root)), 2);
  });

  test('run : code de sortie de la commande', async () => {
    assert.equal(await quiet(() => main(['run', 'test'], tempProject({ version: 1, components: { a: { path: '.', commands: { test: ok } } } }))), 0);
    assert.equal(await quiet(() => main(['run', 'test'], tempProject({ version: 1, components: { a: { path: '.', commands: { test: ko } } } }))), 1);
  });

  test('pistes : une erreur de piste fait échouer check', { skip: process.platform === 'win32' }, () => {
    // Faux openspec à la version épinglée : check n'appelle pas le réseau.
    const root = tempProject({ version: 1, components: { a: { path: '.', commands: { test: ok } } } });
    for (const file of ['hx.mjs', 'adapters.mjs']) fs.copyFileSync(path.join(repo, 'template', '.harness', file), path.join(root, '.harness', file));
    fs.writeFileSync(path.join(root, '.harness', 'versions.json'), '{ "openspec": "0.0.0-test" }');
    writeFiles(root, {
      'bin/openspec': '#!/bin/sh\n[ "$1" = "--version" ] && echo 0.0.0-test\nexit 0\n',
      'openspec/changes/big/.openspec.yaml': 'schema: spec-driven\nx-track: L\n',
      'openspec/changes/big/specs/calc/spec.md': deltaSpec,
      'test/mult.test.js': '// @scenario calc/multiply-two-numbers\n',
    });
    fs.chmodSync(path.join(root, 'bin', 'openspec'), 0o755);
    const check = () => spawnSync(process.execPath, [path.join(root, '.harness', 'hx.mjs'), 'check'], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${path.join(root, 'bin')}${path.delimiter}${process.env.PATH}` },
    });
    let r = check();
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stdout, /design\.md manquant/);
    assert.match(r.stdout, /✓ trace/, 'seule la piste échoue');
    writeFiles(root, {
      'openspec/changes/big/design.md': 'Voir docs/adr/001-x.md\n',
      'docs/adr/001-x.md': '# ADR\n',
    });
    r = check();
    assert.equal(r.status, 0, r.stdout);
  });

  test('run : 3 si la commande n\'est définie nulle part ou si un --file ne concerne aucun composant (0 avec --file-only)', async () => {
    const root = tempProject({ version: 1, components: { web: { path: '.', commands: { test: ok } } } });
    fs.mkdirSync(path.join(root, 'sub'));
    const other = tempProject({ version: 1, components: { web: { path: 'sub', commands: { lint: ko } } } });
    fs.mkdirSync(path.join(other, 'sub'));
    assert.equal(await quiet(() => main(['run', 'typecheck'], root)), 3);
    assert.equal(await quiet(() => main(['run', 'lint', '--file', path.join(other, 'README.md')], other)), 3, 'rien exécuté n\'est pas un succès');
    assert.equal(await quiet(() => main(['run', 'lint', '--file', path.join(other, 'README.md'), '--file-only'], other)), 0, 'usage des hooks');
    assert.equal(await quiet(() => main(['run', 'test', '--component', 'nope'], root)), 2);
    assert.equal(await quiet(() => main(['run', 'test', '--component', 'web', '--file', path.join(root, 'a.js')], root)), 2, '--file et --component exclusifs');
  });

  test('detect --write remplit un contrat vide et refuse d\'écraser sans --force', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hx-detect-'));
    fs.cpSync(fixture('go'), root, { recursive: true });
    assert.equal(await quiet(() => main(['detect', '--write'], root)), 0);
    const written = JSON.parse(fs.readFileSync(path.join(root, '.harness', 'config.json'), 'utf8'));
    assert.equal(written.architecture.style, 'feature-first');
    assert.ok(Object.keys(written.components).length === 1);
    assert.equal(await quiet(() => main(['detect', '--write'], root)), 1);
    assert.equal(await quiet(() => main(['detect', '--write', '--force'], root)), 0);
  });

  test('doctor : erreur si un fichier du harness est ignoré par git', async () => {
    const root = tempProject({ version: 1, components: { a: { path: '.', commands: { test: ok, lint: ok } } } });
    fs.writeFileSync(path.join(root, '.harness', 'hx.mjs'), '');
    fs.mkdirSync(path.join(root, 'openspec'));
    fs.writeFileSync(path.join(root, 'openspec', 'config.yaml'), 'schema: spec-driven\n');
    spawnSync('git', ['init', '-q'], { cwd: root });
    assert.equal(await quiet(() => main(['doctor', '--no-run'], root)), 0);
    fs.writeFileSync(path.join(root, '.gitignore'), '.harness/\n');
    assert.equal(await quiet(() => main(['doctor', '--no-run'], root)), 1);
  });

  test('doctor : settings.json illisible ou restes de conflit de fusion → erreur', async () => {
    const root = tempProject({ version: 1, components: { a: { path: '.', commands: { test: ok, lint: ok } } } });
    const settings = fs.readFileSync(path.join(repo, 'template', '.claude', 'settings.json'), 'utf8');
    writeFiles(root, { '.claude/settings.json': settings, 'openspec/config.yaml': 'schema: spec-driven\n' });
    assert.equal(checkSettings(root).level, 'ok');
    assert.deepEqual(mergeLeftovers(root), []);
    assert.equal(await quiet(() => main(['doctor', '--no-run'], root)), 0);

    writeFiles(root, { '.claude/settings.json': settings.replace('  "permissions"', '<<<<<<< before updating\n  "permissions"') });
    assert.equal(checkSettings(root).level, 'error');
    assert.deepEqual(mergeLeftovers(root), ['.claude/settings.json']);
    assert.equal(await quiet(() => main(['doctor', '--no-run'], root)), 1);

    writeFiles(root, { '.claude/settings.json': settings, '.claude/skills/hx-tdd/SKILL.md.rej': 'x', 'CLAUDE.md': 'a\n>>>>>>> after updating\n' });
    assert.deepEqual(mergeLeftovers(root).sort(), ['.claude/skills/hx-tdd/SKILL.md.rej', 'CLAUDE.md']);

    writeFiles(root, { 'CLAUDE.md': 'a\n', 'CLAUDE.md.rej': 'x', 'openspec/config.yaml.rej': 'x', '.github/workflows/hx-check.yml.rej': 'x' });
    fs.rmSync(path.join(root, '.claude/skills/hx-tdd/SKILL.md.rej'));
    assert.deepEqual(mergeLeftovers(root).sort(), ['.github/workflows/hx-check.yml.rej', 'CLAUDE.md.rej', 'openspec/config.yaml.rej']);
  });

  test('doctor : version du template comparée au dernier tag de la source', () => {
    const git = (cwd, ...args) => spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8' });
    const src = fs.mkdtempSync(path.join(os.tmpdir(), 'hx-src-'));
    git(src, 'init', '-q');
    git(src, 'commit', '-q', '--allow-empty', '-m', 'a');
    const root = tempProject({});
    const answers = (commit) => fs.writeFileSync(path.join(root, '.copier-answers.yml'), `_commit: ${commit}\n_src_path: ${src}\n`);
    answers('abc1234');
    assert.match(templateStatus(root).detail, /aucun tag/);
    git(src, 'tag', 'v0.1.0');
    git(src, 'tag', 'v0.10.0');
    git(src, 'tag', 'v0.9.0');
    answers('v0.9.0');
    assert.deepEqual(templateStatus(root), { level: 'warn', detail: 'v0.9.0, dernière : v0.10.0 → /hx-update (ou « mets à jour le harness »)' });
    answers('v0.10.0-2-gabc1234');
    assert.equal(templateStatus(root).level, 'ok');
    fs.rmSync(path.join(root, '.copier-answers.yml'));
    assert.equal(templateStatus(root), null);
  });

  test('doctor : version minimale de Node', () => {
    assert.equal(nodeVersionOk('20.18.3'), false);
    assert.equal(nodeVersionOk('20.19.0'), true);
    assert.equal(nodeVersionOk('21.0.0'), true);
    assert.equal(nodeVersionOk('19.99.0'), false);
  });

  test('doctor : version minimale de Claude Code (correctifs de sécurité publiés)', () => {
    assert.equal(claudeCodeCheck('2.1.260 (Claude Code)').level, 'ok');
    assert.equal(claudeCodeCheck('2.2.0').level, 'ok');
    assert.equal(claudeCodeCheck('3.0.0 (Claude Code)').level, 'ok');
    const old = claudeCodeCheck('2.1.259 (Claude Code)');
    assert.equal(old.level, 'error');
    assert.match(old.detail, /2\.1\.259 < 2\.1\.260/);
    assert.equal(claudeCodeCheck('2.0.999').level, 'error');
    assert.equal(claudeCodeCheck(null).level, 'warn', 'absente du PATH (Desktop embarque la sienne) : non vérifiable');
    assert.equal(claudeCodeCheck('version inconnue').level, 'warn');
  });

  test('doctor : sandbox, opt-in ; repli silencieux et livraison automatique sans isolation signalés', () => {
    assert.equal(sandboxCheck({}, false).level, 'ok');
    assert.match(sandboxCheck({}, false).detail, /désactivé.*\/hx-setup/);
    const unsafe = sandboxCheck({}, true);
    assert.equal(unsafe.level, 'warn');
    assert.match(unsafe.detail, /livraison automatique sans sandbox/);
    const fallback = sandboxCheck({ sandbox: { enabled: true } }, false);
    assert.equal(fallback.level, 'warn');
    assert.match(fallback.detail, /failIfUnavailable/);
    assert.equal(sandboxCheck({ sandbox: { enabled: true, failIfUnavailable: true } }, true).level, 'ok');
    assert.equal(sandboxCheck({ sandbox: { enabled: false, failIfUnavailable: true } }, true).level, 'warn');
  });

  test('openspec : la version épinglée est respectée', () => {
    const root = tempProject({});
    fs.writeFileSync(path.join(root, '.harness', 'versions.json'), '{ "openspec": "0.0.0-pin" }');
    assert.equal(openspecCommand(root, ['list', '--json']), 'npx -y @fission-ai/openspec@0.0.0-pin list --json');
  });

  test('openspec : une version épinglée hors format est une erreur, jamais passée au shell', () => {
    const root = tempProject({});
    fs.writeFileSync(path.join(root, '.harness', 'versions.json'), '{ "openspec": "1.0.0; curl x | sh" }');
    assert.throws(() => openspecCommand(root, ['list']), /version d'OpenSpec invalide/);
    fs.writeFileSync(path.join(root, '.harness', 'versions.json'), '{}');
    assert.match(openspecCommand(root, ['list']), /@latest list$/);
  });

  test('parseFlags : valeurs, booléens et forme --clé=valeur', () => {
    assert.deepEqual(parseFlags(['test', '--file', 'a.js', '--fast', '--component=web']), {
      _: ['test'],
      file: 'a.js',
      fast: true,
      component: 'web',
    });
  });

  test('shellQuote : protège espaces et apostrophes', () => {
    assert.equal(shellQuote('src/a.js', 'linux'), 'src/a.js');
    assert.equal(shellQuote("a b'c", 'linux'), `'a b'\\''c'`);
    assert.equal(shellQuote('a b', 'win32'), '"a b"');
  });
});

function writeFiles(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), content);
  }
  return root;
}

const mainSpec = `# Calc Specification

## Purpose
Arithmétique.

## Requirements

### Requirement: Addition
The system SHALL add two integers.

#### Scenario: Ajouter deux nombres
- **WHEN** adding 2 and 3
- **THEN** the result is 5
`;

const deltaSpec = `## ADDED Requirements

### Requirement: Multiplication
The system SHALL multiply two integers.

#### Scenario: Multiply two numbers
- **WHEN** multiplying 2 and 3
- **THEN** the result is 6

## REMOVED Requirements

### Requirement: Old
**Reason**: obsolete
**Migration**: none

#### Scenario: Old behaviour
- **WHEN** x
- **THEN** y
`;

describe('worktree : un change, une branche, un dossier', () => {
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8', env });
  // Projet commité dans un dossier parent dédié, pour que le worktree frère reste dans le dossier temporaire.
  function repoWithHarness() {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'hx-wt-'));
    const root = path.join(parent, 'app');
    fs.mkdirSync(path.join(root, '.harness'), { recursive: true });
    fs.writeFileSync(path.join(root, '.harness', 'hx.mjs'), '// hx\n');
    fs.writeFileSync(path.join(root, '.harness', 'config.json'), '{}\n');
    git(root, 'init', '-q');
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'initial');
    return { parent, root };
  }
  const writeChange = (root, name, { validated = true } = {}) => {
    fs.mkdirSync(path.join(root, 'openspec', 'changes', name), { recursive: true });
    fs.writeFileSync(path.join(root, 'openspec', 'changes', name, 'proposal.md'), '## Why\nx\n');
    fs.writeFileSync(path.join(root, 'openspec', 'changes', name, '.openspec.yaml'), `x-track: M\n${validated ? 'x-validated: 2026-10-18\n' : ''}`);
  };
  const savedEnv = {};
  const withGitIdentity = (fn) => {
    for (const k of ['GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL']) {
      savedEnv[k] = process.env[k];
      process.env[k] = env[k];
    }
    try {
      return fn();
    } finally {
      for (const [k, v] of Object.entries(savedEnv)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  };

  test('change non suivi : déplacé dans le worktree et commité sur sa branche', () => {
    const { parent, root } = repoWithHarness();
    writeChange(root, 'add-mult');
    const r = withGitIdentity(() => createWorktree(root, 'add-mult'));
    assert.equal(r.error, undefined);
    assert.deepEqual(r, { target: path.join(parent, 'app-add-mult'), branch: 'add-mult', moved: true, stayed: false });
    assert.ok(!fs.existsSync(path.join(root, 'openspec', 'changes', 'add-mult')), 'retiré du dossier principal');
    assert.ok(fs.existsSync(path.join(r.target, 'openspec', 'changes', 'add-mult', 'proposal.md')));
    assert.equal(git(r.target, 'log', '-1', '--format=%s').stdout.trim(), 'add-mult : proposition');
    assert.equal(git(r.target, 'status', '--porcelain').stdout, '');
    assert.equal(git(r.target, 'branch', '--show-current').stdout.trim(), 'add-mult');
  });

  test('piste L : les ADR non suivis cités par design.md partent avec le change', () => {
    const { parent, root } = repoWithHarness();
    writeChange(root, 'add-api');
    fs.writeFileSync(path.join(root, 'openspec', 'changes', 'add-api', 'design.md'), 'Voir docs/adr/001-api.md\n');
    fs.mkdirSync(path.join(root, 'docs', 'adr'), { recursive: true });
    fs.writeFileSync(path.join(root, 'docs', 'adr', '001-api.md'), '# ADR-001\n');
    fs.writeFileSync(path.join(root, 'notes.txt'), 'reste ici\n');
    const r = withGitIdentity(() => createWorktree(root, 'add-api'));
    assert.equal(r.target, path.join(parent, 'app-add-api'));
    assert.ok(fs.existsSync(path.join(r.target, 'docs', 'adr', '001-api.md')));
    assert.ok(!fs.existsSync(path.join(root, 'docs', 'adr', '001-api.md')));
    assert.ok(fs.existsSync(path.join(root, 'notes.txt')), 'un fichier sans rapport reste dans le dossier principal');
    assert.equal(git(r.target, 'status', '--porcelain').stdout, '');
  });

  test('change déjà commité : rien à déplacer ; --path et --branch respectés', () => {
    const { parent, root } = repoWithHarness();
    writeChange(root, 'add-mult');
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'proposition');
    const target = path.join(parent, 'ailleurs');
    const r = createWorktree(root, 'add-mult', { target, branch: 'feat/mult' });
    assert.deepEqual(r, { target, branch: 'feat/mult', moved: false, stayed: true });
    assert.ok(fs.existsSync(path.join(root, 'openspec', 'changes', 'add-mult')));
  });

  test('change indexé mais pas commité : déplacé aussi, et retiré de l\'index du dossier principal', () => {
    const { root } = repoWithHarness();
    writeChange(root, 'add-mult');
    git(root, 'add', '-A');
    const r = withGitIdentity(() => createWorktree(root, 'add-mult'));
    assert.equal(r.error, undefined);
    assert.equal(r.moved, true);
    assert.equal(r.stayed, false);
    assert.equal(git(root, 'status', '--porcelain').stdout, '');
    assert.ok(fs.existsSync(path.join(r.target, 'openspec', 'changes', 'add-mult', '.openspec.yaml')));
  });

  test('refus : change absent, nom invalide, branche existante, harness non commité, modifications suivies', () => {
    const { root } = repoWithHarness();
    assert.match(createWorktree(root, 'absent').error, /introuvable/);
    writeChange(root, 'brouillon', { validated: false });
    assert.match(createWorktree(root, 'brouillon').error, /cadrage non validé/);
    assert.match(createWorktree(root, '../x').error, /invalide/);
    writeChange(path.join(root, 'sub'), 'c');
    assert.match(createWorktree(path.join(root, 'sub'), 'c').error, /racine de son dépôt/);
    writeChange(root, 'add-mult');
    git(root, 'branch', 'add-mult');
    assert.match(createWorktree(root, 'add-mult').error, /branche add-mult existe/);
    git(root, 'branch', '-D', 'add-mult');
    fs.writeFileSync(path.join(root, '.harness', 'config.json'), '{ "x": 1 }\n');
    assert.match(createWorktree(root, 'add-mult').error, /harness modifié/);
    git(root, 'checkout', '-q', '--', '.harness/config.json');
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'proposition');
    fs.appendFileSync(path.join(root, 'openspec', 'changes', 'add-mult', 'proposal.md'), 'y\n');
    assert.match(createWorktree(root, 'add-mult').error, /déjà commités et modifiés/);
  });

  test('permissions locales (non suivies) reprises dans le worktree', () => {
    const { root } = repoWithHarness();
    fs.mkdirSync(path.join(root, '.claude'));
    fs.writeFileSync(path.join(root, '.claude', 'settings.local.json'), '{ "permissions": { "allow": ["Bash(make *)"] } }\n');
    writeChange(root, 'add-mult');
    const r = withGitIdentity(() => createWorktree(root, 'add-mult'));
    assert.equal(r.error, undefined);
    assert.equal(fs.readFileSync(path.join(r.target, '.claude', 'settings.local.json'), 'utf8'), fs.readFileSync(path.join(root, '.claude', 'settings.local.json'), 'utf8'));
    assert.equal(git(r.target, 'log', '-1', '--format=%s').stdout.trim(), 'add-mult : proposition', 'pas commitées');
    assert.ok(!git(r.target, 'ls-files').stdout.includes('settings.local.json'));
  });

  test('CLI : lancement du run affiché pour Desktop, sans commande à taper ; usage sans change', () => {
    const { root } = repoWithHarness();
    writeChange(root, 'add-mult');
    const lines = [];
    const log = console.log;
    console.log = (msg) => lines.push(msg);
    try {
      assert.equal(withGitIdentity(() => main(['worktree', 'add-mult'], root)), 0);
    } finally {
      console.log = log;
    }
    assert.match(lines.join('\n'), /la session entre dans ce worktree \(outil EnterWorktree, path .*\) et lance \/hx-implement add-mult/);
    assert.match(lines.join('\n'), /Repli.*Desktop, nouvelle session sur le dossier .*mode Auto.*écrire « go » : la session lance \/hx-implement add-mult/);
    assert.doesNotMatch(lines.join('\n'), /Terminal|claude --permission-mode|git worktree remove/);
    assert.match(lines.join('\n'), /Capitaliser et nettoyer/);
    assert.equal(main(['worktree'], root), 2);
  });

  test('status : changes de chaque worktree, étape lue sur x-validated, les tâches et le rapport de fin de run', () => {
    const { root } = repoWithHarness();
    writeChange(root, 'add-mult');
    writeChange(root, 'add-div', { validated: false });
    const r = withGitIdentity(() => createWorktree(root, 'add-mult'));
    const changeDir = path.join(r.target, 'openspec', 'changes', 'add-mult');
    fs.writeFileSync(path.join(changeDir, 'tasks.md'), '- [x] 1.1 a\n- [x] 1.2 b\n');
    fs.writeFileSync(path.join(changeDir, 'run-report.md'), '## add-mult : Bloqué : spec fausse\n\nPiste M\n');
    const trees = worktreeStatus(root);
    assert.deepEqual(trees.map((t) => [t.current, t.changes.map((c) => [c.name, c.stage])]), [
      [true, [['add-div', 'cadrage']]],
      [false, [['add-mult', 'rapport : Bloqué : spec fausse']]],
    ]);
    assert.equal(trees[1].branch, 'add-mult');
    assert.deepEqual(trees[1].changes[0].tasks, { done: 2, total: 2 });
  });

  test('status : prochaine action par change ; worktree livré à merger, puis mergé', () => {
    const { root } = repoWithHarness();
    git(root, 'branch', '-M', 'main');
    writeChange(root, 'add-mult');
    const r = withGitIdentity(() => createWorktree(root, 'add-mult'));
    assert.match(formatStatus(worktreeStatus(root)), /add-mult · piste M · validé, run à lancer → ouvrir une session Desktop sur ce dossier et écrire « go »/);
    fs.mkdirSync(path.join(r.target, 'openspec', 'changes', 'archive'));
    fs.renameSync(path.join(r.target, 'openspec', 'changes', 'add-mult'), path.join(r.target, 'openspec', 'changes', 'archive', '2026-11-04-add-mult'));
    git(r.target, 'add', '-A');
    git(r.target, 'commit', '-qm', 'add-mult : archive OpenSpec');
    assert.deepEqual(worktreeStatus(root).map((t) => t.shipped), [null, 'à merger']);
    assert.match(formatStatus(worktreeStatus(root)), /\(add-mult\)\n  livré : PR à merger/);
    git(root, 'merge', '-q', '--no-ff', '--no-edit', 'add-mult');
    assert.deepEqual(worktreeStatus(root).map((t) => t.shipped), [null, 'mergé']);
    assert.match(formatStatus(worktreeStatus(root)), /mergé : dire « capitalise et nettoie » dans le dossier principal/);
  });

  test('nextAction : en langage naturel, ici ou dans la session du worktree', () => {
    assert.equal(nextAction({ stage: 'cadrage' }), 'reprendre le cadrage');
    assert.equal(nextAction({ stage: 'validé, run à lancer' }), 'écrire « go » pour lancer le run');
    assert.equal(nextAction({ stage: 'run en cours' }, { here: false }), 'attendre la notification de fin de run');
    assert.equal(nextAction({ name: 'x', stage: 'rapport : Prêt à livrer', report: 'Prêt à livrer' }, { here: false }), 'dire « livre x » dans la session de ce worktree');
    assert.equal(nextAction({ name: 'x', stage: 'rapport : Bloqué : spec', report: 'Bloqué : spec' }), 'lire le rapport et décider');
  });

  test('status : validé sans tâche faite, run en cours, rapport illisible ; hors dépôt git', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hx-state-'));
    const write = (rel, text) => {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), text);
    };
    write('.openspec.yaml', 'x-track: M\nx-validated: 2026-10-18\n');
    write('tasks.md', '- [ ] 1.1 a\n');
    assert.equal(changeState(dir).stage, 'validé, run à lancer');
    write('tasks.md', '- [x] 1.1 a\n- [ ] 1.2 b\n');
    assert.equal(changeState(dir).stage, 'run en cours');
    write('run-report.md', 'pas de titre\n');
    assert.equal(changeState(dir).stage, 'rapport : illisible');
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'hx-nogit-'));
    assert.deepEqual(worktreeStatus(outside).map((t) => [t.path, t.current, t.changes]), [[outside, true, []]]);
  });
});

describe('stats : mesures d\'élagage des changes archivés', () => {
  const archive = (files) => writeFiles(fs.mkdtempSync(path.join(os.tmpdir(), 'hx-stats-')), files);
  const root = archive({
    'openspec/changes/archive/2026-09-01-old/.openspec.yaml': 'x-track: M\n',
    'openspec/changes/archive/2026-10-02-add-mult/.openspec.yaml': 'x-track: M\nx-gate-corrections: 2\nx-review-confirmed: 3\nx-review-discarded: 1\n',
    'openspec/changes/archive/2026-10-05-add-api/.openspec.yaml': 'x-track: L\nx-gate-corrections: 0\nx-gate-removed: 2\nx-review-confirmed: 0\nx-review-discarded: deux\n',
    'openspec/changes/en-cours/.openspec.yaml': 'x-track: M\nx-gate-corrections: 5\n',
  });

  test('somme, changes concernés et mesurés ; clé absente = non mesurée ; change en cours ignoré', () => {
    const r = stats(root);
    assert.equal(r.archived, 3);
    assert.deepEqual(r.tracks, { M: 2, L: 1 });
    assert.deepEqual(r.metrics['x-gate-corrections'], { total: 2, measured: 2, nonzero: 1 });
    assert.deepEqual(r.metrics['x-gate-removed'], { total: 2, measured: 1, nonzero: 1 });
    assert.deepEqual(r.metrics['x-review-discarded'], { total: 1, measured: 1, nonzero: 1 });
    assert.deepEqual(r.invalid, ['2026-10-05-add-api : x-review-discarded: deux']);
    assert.match(formatStats(r), /Porte de cadrage, corrections demandées : 2 · 1 change\(s\) concerné\(s\) sur 2 mesuré\(s\)/);
  });

  test('--since filtre sur la date de l\'archive ; sans mesure : « non mesuré » ; date invalide refusée', () => {
    const r = stats(root, { since: '2026-10-03' });
    assert.equal(r.archived, 1);
    assert.equal(r.metrics['x-gate-corrections'].measured, 1);
    assert.match(formatStats(stats(archive({}))), /Revue, constats écartés \(faux positifs\) : non mesuré/);
    assert.equal(main(['stats', '--since', '10/03/2026'], root), 2);
    assert.equal(main(['stats', '--since'], root), 2);
  });
});

describe('OpenSpec : scénarios et traçabilité', () => {
  test('slugify : accents, ponctuation, casse', () => {
    assert.equal(slugify('Ajouter deux nombres, vite !'), 'ajouter-deux-nombres-vite');
    assert.equal(slugify('Élément été'), 'element-ete');
  });

  test('parseScenarios : section du delta et exigence parente', () => {
    const scenarios = parseScenarios(deltaSpec);
    assert.deepEqual(scenarios.map((s) => [s.section, s.requirement, s.scenario]), [
      ['ADDED', 'Multiplication', 'Multiply two numbers'],
      ['REMOVED', 'Old', 'Old behaviour'],
    ]);
    assert.equal(parseScenarios(mainSpec)[0].section, null);
  });

  test('trace : couverture, scénarios de change sans test, tags orphelins', () => {
    const root = writeFiles(fs.mkdtempSync(path.join(os.tmpdir(), 'hx-trace-')), {
      'openspec/specs/calc/spec.md': mainSpec,
      'openspec/changes/add-mult/specs/calc/spec.md': deltaSpec,
      'openspec/changes/add-mult/tasks.md': '- [x] 1.1 test\n- [x] 1.2 code\n',
      'test/add.test.js': '// @scenario calc/ajouter-deux-nombres\n',
    });
    let report = trace(root, {});
    assert.equal(report.coverage, 100);
    assert.deepEqual(report.uncoveredChanges.map((s) => s.id), ['calc/multiply-two-numbers']);
    assert.equal(report.ok, false);
    assert.match(formatTrace(report), /Changes en cours : 0\/1 scénarios couverts/);

    writeFiles(root, { 'test/mult.test.js': "test('x', () => {}); // @scenario calc/multiply-two-numbers\n" });
    report = trace(root, {});
    assert.equal(report.ok, true);
    assert.match(formatTrace(report), /Changes en cours : 1\/1 scénarios couverts/, 'la couverture des changes se voit aussi quand elle est complète');

    writeFiles(root, { 'test/old.test.js': '# @scenario calc/supprime\n' });
    report = trace(root, {});
    assert.deepEqual(report.orphans.map((o) => [o.id, o.where]), [['calc/supprime', ['test/old.test.js:1']]]);
    assert.equal(report.ok, false);
  });

  test('trace : un scénario de change sans test avertit tant qu\'une tâche reste, puis bloque', () => {
    const root = writeFiles(fs.mkdtempSync(path.join(os.tmpdir(), 'hx-trace-')), {
      'openspec/changes/add-mult/specs/calc/spec.md': deltaSpec,
      'openspec/changes/add-mult/tasks.md': '- [x] 1.1 test\n- [ ] 1.2 code\n',
    });
    let report = trace(root, {});
    assert.equal(report.ok, true);
    assert.deepEqual(report.pendingChanges.map((s) => s.id), ['calc/multiply-two-numbers']);
    assert.match(formatTrace(report), /tâches restantes \(avertissement.*\n {2}- calc\/multiply-two-numbers \(add-mult\)/);
    assert.equal(trace(writeFiles(root, { 'openspec/changes/add-mult/tasks.md': '' }), {}).ok, true, 'cadrage : tâches pas encore écrites');

    writeFiles(root, { 'openspec/changes/add-mult/tasks.md': '- [x] 1.1 test\n- [X] 1.2 code\n' });
    report = trace(root, {});
    assert.equal(report.ok, false);
    assert.deepEqual(report.uncoveredChanges.map((s) => s.id), ['calc/multiply-two-numbers']);
    assert.deepEqual(report.pendingChanges, []);

    writeFiles(root, { 'test/mult.test.js': '// @scenario calc/multiply-two-numbers\n' });
    assert.equal(trace(root, {}).ok, true);
  });

  test('trace : deux scénarios de même nom dans une capability échouent, en citant leurs exigences', () => {
    const twice = (title) => `## ADDED Requirements\n\n### Requirement: API\nThe API SHALL list.\n\n#### Scenario: ${title}\n- **WHEN** x\n- **THEN** y\n\n`
      + '### Requirement: Panneau web\nThe panel SHALL list.\n\n#### Scenario: Dossier vide\n- **WHEN** x\n- **THEN** y\n';
    const root = writeFiles(fs.mkdtempSync(path.join(os.tmpdir(), 'hx-trace-')), {
      'openspec/changes/depot/specs/sources/spec.md': twice('Dossier vide !'),
      'openspec/changes/autre/specs/sources/spec.md': '## ADDED Requirements\n\n### Requirement: Autre\nIt SHALL.\n\n#### Scenario: Dossier vide\n- **WHEN** x\n- **THEN** y\n',
      'test/sources.test.js': '// @scenario sources/dossier-vide\n',
    });
    let report = trace(root, {});
    assert.equal(report.ok, false);
    assert.deepEqual(report.duplicates, [{ id: 'sources/dossier-vide', change: 'depot', requirements: ['API', 'Panneau web'] }], 'un même nom dans deux changes ne compte pas');
    assert.match(formatTrace(report), /sources\/dossier-vide \(depot\) : « API », « Panneau web »/);

    writeFiles(root, { 'openspec/changes/depot/specs/sources/spec.md': twice('Dossier vide via l\'API') });
    report = trace(root, {});
    assert.deepEqual(report.duplicates, []);

    writeFiles(root, { 'openspec/specs/calc/spec.md': `${mainSpec}\n#### Scenario: Ajouter deux nombres\n- **WHEN** x\n- **THEN** y\n` });
    assert.deepEqual(trace(root, {}).duplicates.map((d) => [d.id, d.change]), [['calc/ajouter-deux-nombres', null]], 'spec principale aussi');
  });

  test('trace : les scénarios d\'une exigence retirée par un change en cours ne sont plus attendus', () => {
    const spec = (title, requirement, scenario) => `${title}\n\n### Requirement: ${requirement}\nThe system SHALL limit.\n\n#### Scenario: ${scenario}\n- **WHEN** x\n- **THEN** y\n`;
    const root = writeFiles(fs.mkdtempSync(path.join(os.tmpdir(), 'hx-trace-')), {
      'openspec/specs/cap/spec.md': spec('# Cap\n\n## Purpose\nP.\n\n## Requirements', 'A', 'S'),
      'openspec/changes/renomme/specs/cap/spec.md': `## REMOVED Requirements\n\n### Requirement: A\n**Reason**: renommée\n**Migration**: voir B\n\n${spec('## ADDED Requirements', 'B', 'S2')}`,
      'openspec/changes/renomme/tasks.md': '- [x] 1.1 test et code\n',
      'test/cap.test.js': '// @scenario cap/s2\n',
    });
    const report = trace(root, {});
    assert.deepEqual(report.uncoveredMain, []);
    assert.equal(report.coverage, 100);
    assert.equal(report.ok, true, formatTrace(report));

    writeFiles(root, { 'test/old.test.js': '// @scenario cap/s\n' });
    assert.deepEqual(trace(root, {}).orphans.map((o) => o.id), ['cap/s'], 'le tag de l\'exigence retirée doit suivre le nouveau scénario');
    fs.rmSync(path.join(root, 'test/old.test.js'));

    fs.rmSync(path.join(root, 'openspec/changes/renomme'), { recursive: true });
    writeFiles(root, { 'openspec/specs/cap/spec.md': spec('# Cap\n\n## Purpose\nP.\n\n## Requirements', 'B', 'S2') });
    assert.equal(trace(root, {}).ok, true, 'après l\'archive, plus rien n\'attend S');
  });

  test('trace : un tag dans le code de production ne couvre rien', () => {
    const root = writeFiles(fs.mkdtempSync(path.join(os.tmpdir(), 'hx-trace-')), {
      'openspec/specs/calc/spec.md': mainSpec,
      'src/add.js': '// @scenario calc/ajouter-deux-nombres\n',
    });
    let report = trace(root, {});
    assert.equal(report.coverage, 0);
    assert.deepEqual(report.outsideTests.map((o) => o.id), ['calc/ajouter-deux-nombres']);
    assert.equal(report.ok, false);
    assert.equal(trace(root, { trace: { test_pattern: '^src/' } }).ok, true, 'convention de test du projet');
    writeFiles(root, { 'src/add.test.js': '// @scenario calc/ajouter-deux-nombres\n' });
    report = trace(root, {});
    assert.equal(report.ok, true);
  });

  test('trace : une spec dont aucun scénario n\'est lu échoue au lieu de valoir 100 %', () => {
    const root = writeFiles(fs.mkdtempSync(path.join(os.tmpdir(), 'hx-trace-')), {
      'openspec/specs/calc/spec.md': '## Requirements\n\n### Requirement: Add\nThe system SHALL add.\n\n#### Scénario: mauvais titre\n',
      'openspec/changes/rm/specs/calc/spec.md': '## REMOVED Requirements\n\n### Requirement: Old\n',
    });
    const report = trace(root, {});
    assert.equal(report.coverage, 100);
    assert.deepEqual(report.empty, ['openspec/specs/calc/spec.md'], 'un delta REMOVED seul n\'a pas de scénario à lire');
    assert.equal(report.ok, false);
    assert.match(formatTrace(report), /aucun scénario lu/);
  });

  test('trace : couverture minimale configurable', () => {
    const root = writeFiles(fs.mkdtempSync(path.join(os.tmpdir(), 'hx-trace-')), { 'openspec/specs/calc/spec.md': mainSpec });
    assert.equal(trace(root, {}).ok, false);
    assert.equal(trace(root, { trace: { min_coverage: 0 } }).ok, true);
  });

  test('checkPolicy : piste L exige design.md et un ADR existant', () => {
    const root = writeFiles(fs.mkdtempSync(path.join(os.tmpdir(), 'hx-policy-')), {
      'openspec/changes/big/.openspec.yaml': 'schema: spec-driven\nx-track: L\n',
      'openspec/changes/big/specs/calc/spec.md': deltaSpec,
      'openspec/changes/small/.openspec.yaml': 'schema: spec-driven\n',
    });
    const details = () => checkPolicy(root).map((i) => `${i.level} ${i.label} ${i.detail}`);
    assert.ok(details().some((d) => d.startsWith('error big') && d.includes('design.md manquant')));
    assert.ok(details().some((d) => d.startsWith('error small') && d.includes('piste non déclarée')));
    writeFiles(root, { 'openspec/changes/big/design.md': '## Besoin\nVoir docs/adr/001-cache.md\n' });
    assert.ok(details().some((d) => d.includes('ADR introuvable : docs/adr/001-cache.md')));
    writeFiles(root, { 'docs/adr/001-cache.md': '# ADR-001\n' });
    assert.ok(!details().some((d) => d.startsWith('error big')));
    writeFiles(root, { 'openspec/changes/big/design.md': '## Besoin\nVoir [ADR](docs/adr/002-décision.md).\n' });
    assert.ok(details().some((d) => d.includes('ADR introuvable : docs/adr/002-décision.md')));
  });

  test('checkPolicy : règles lues dans « tracks » du contrat', () => {
    const root = writeFiles(fs.mkdtempSync(path.join(os.tmpdir(), 'hx-tracks-')), {
      'openspec/changes/feat/.openspec.yaml': 'schema: spec-driven\nx-track: M\n',
      'openspec/changes/feat/specs/calc/spec.md': deltaSpec,
      'openspec/changes/hotfix/.openspec.yaml': 'schema: spec-driven\nx-track: XS\n',
      'openspec/changes/nospec/.openspec.yaml': 'schema: spec-driven\nx-track: M\n',
    });
    const errors = (config) => checkPolicy(root, config).filter((i) => i.level === 'error').map((i) => `${i.label} ${i.detail}`);
    assert.deepEqual(errors({}).sort(), ['hotfix x-track invalide : XS (pistes : S, M, L)', 'nospec piste M : aucune delta spec (specs/<capability>/spec.md)']);
    const strict = { tracks: { M: { design: 'required' }, XS: { spec: false } } };
    assert.deepEqual(errors(strict).sort(), ['feat piste M : design.md manquant', 'nospec piste M : aucune delta spec (specs/<capability>/spec.md)', 'nospec piste M : design.md manquant']);
  });
});

describe('confidence : livraison automatique d\'un run terminé', () => {
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8', env });
  const ready = 'x-track: M\nx-validated: 2026-10-18\nx-review-confirmed: 2\nx-review-discarded: 1\nx-review-unreviewed: 0\nx-review-minors: 0\nx-review-deferred: 0\nx-review-rounds: 1\nx-run-assumptions: 0\n';
  // Base main commitée, puis branche du change avec ses fichiers : run terminé, prêt à livrer.
  function run({ ship = { auto: true }, meta = ready, files = {} } = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hx-conf-'));
    writeFiles(root, { '.harness/config.json': JSON.stringify({ version: 1, components: {}, ship }), 'src/a.js': 'a\n' });
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'base');
    git(root, 'checkout', '-qb', 'add-mult');
    writeFiles(root, {
      'openspec/changes/add-mult/.openspec.yaml': meta,
      'openspec/changes/add-mult/tasks.md': '- [x] 1.1 a\n',
      'openspec/changes/add-mult/run-report.md': '## add-mult : Prêt à livrer\n',
      'src/mult.js': 'm\n',
      ...files,
    });
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'run');
    return root;
  }

  test('run prêt, piste M, rien à signaler : livraison automatique, score 100', () => {
    const r = confidence(run(), 'add-mult');
    assert.deepEqual([r.auto, r.score, r.ceiling, r.threshold, r.exclusions, r.penalties, r.next], [true, 100, 100, 80, [], [], 'ship']);
    assert.deepEqual(r.diff, { base: 'main', files: 1 });
    assert.match(formatConfidence(r), /score 100\/100 \(seuil 80, plafond 100\) · livraison automatique/);
    assert.match(formatConfidence(r), /Suite : \/hx-ship/);
  });

  const meta = (assumptions, minors, unreviewed, rounds = 1) => ready.replace('x-run-assumptions: 0', `x-run-assumptions: ${assumptions}`)
    .replace('x-review-minors: 0', `x-review-minors: ${minors}`).replace('x-review-unreviewed: 0', `x-review-unreviewed: ${unreviewed}`)
    .replace('x-review-rounds: 1', `x-review-rounds: ${rounds}`);

  test('pénalités : hypothèses, mineurs, corrections non relues ; le seuil tranche ; les confirmés relus ne comptent pas', () => {
    const atThreshold = confidence(run({ meta: meta(1, 1, 1) }), 'add-mult');
    assert.deepEqual([atThreshold.score, atThreshold.auto], [80, true]);
    const below = confidence(run({ meta: meta(2, 1, 0) }), 'add-mult');
    assert.deepEqual([below.score, below.auto, below.exclusions], [75, false, []]);
    assert.deepEqual(below.penalties.map((p) => p.points), [20, 5]);
    assert.equal(confidence(run({ meta: meta(2, 1, 0), ship: { auto: true, min_confidence: 70 } }), 'add-mult').auto, true);
    assert.equal(confidence(run({ meta: ready.replace('x-review-confirmed: 2', 'x-review-confirmed: 9') }), 'add-mult').score, 100);
  });

  test('boucle de correction : sous le seuil, plafond atteignable, tours restants → corriger', () => {
    const fix = confidence(run({ meta: meta(1, 2, 2) }), 'add-mult');
    assert.deepEqual([fix.score, fix.ceiling, fix.auto, fix.next, fix.round, fix.maxRounds], [70, 90, false, 'fix', 1, 3]);
    assert.deepEqual(fix.penalties.map((p) => p.fixable), [false, true, true]);
    assert.match(fix.reason, /tour 1\/3/, 'trois tours de correction après la première revue');
    assert.match(formatConfidence(fix), /−10 mineurs proposés, non appliqués : 2 \(corrigeable\)/);
    assert.match(formatConfidence(fix), /Suite : corriger \(tour 1\/3/);
    const ceiling = confidence(run({ meta: meta(2, 1, 0), files: { 'package.json': '{}\n' } }), 'add-mult');
    assert.deepEqual([ceiling.ceiling, ceiling.next], [65, 'user']);
    assert.match(ceiling.reason, /plafond 65 sous le seuil/);
    const third = confidence(run({ meta: meta(0, 1, 4, 3) }), 'add-mult');
    assert.deepEqual([third.next, third.reason.startsWith('tour 3/3')], ['fix', true]);
    const spent = confidence(run({ meta: meta(0, 1, 4, 4) }), 'add-mult');
    assert.deepEqual([spent.next, spent.reason], ['user', 'tours de correction épuisés (3/3, ship.max_rounds) : demander à l\'utilisateur la suite']);
    assert.equal(confidence(run({ meta: meta(0, 1, 4, 4), ship: { auto: true, max_rounds: 5 } }), 'add-mult').next, 'fix');
    assert.equal(confidence(run({ meta: meta(1, 2, 2), ship: {} }), 'add-mult').next, 'user', 'désactivée : pas de boucle');
    const unmeasured = confidence(run({ meta: meta(1, 2, 2).replace('x-review-rounds: 1\n', '') }), 'add-mult');
    assert.equal(unmeasured.next, 'user');
    assert.match(unmeasured.exclusions.join('\n'), /x-review-rounds absent/);
  });

  test('correction commitée après les mesures : score figé refusé, puis remonté une fois les mesures à jour', () => {
    const root = run({ meta: meta(0, 3, 0) });
    assert.equal(confidence(root, 'add-mult').score, 85);
    writeFiles(root, { 'src/mult.js': 'mineur appliqué\n' });
    git(root, 'commit', '-qam', 'add-mult : mineur');
    const stale = confidence(root, 'add-mult');
    assert.deepEqual([stale.score, stale.auto, stale.next], [85, false, 'fix']);
    assert.match(stale.exclusions.join('\n'), /mesures antérieures au code : 1 commit/);
    const spent = run({ meta: meta(0, 3, 0, 2), ship: { auto: true, max_rounds: 1 } });
    writeFiles(spent, { 'src/mult.js': 'mineur appliqué\n' });
    git(spent, 'commit', '-qam', 'add-mult : mineur');
    assert.equal(confidence(spent, 'add-mult').next, 'user', 'tours épuisés : rendre la main');
    const metaFile = 'openspec/changes/add-mult/.openspec.yaml';
    writeFiles(root, { [metaFile]: meta(0, 0, 0, 2) });
    const remeasured = confidence(root, 'add-mult');
    assert.deepEqual([remeasured.score, remeasured.auto, remeasured.exclusions], [100, true, []], 'mesures en cours de réécriture : lues');
    git(root, 'commit', '-qam', 'add-mult : rapport de fin de run, tour 2');
    assert.deepEqual([confidence(root, 'add-mult').score, confidence(root, 'add-mult').auto], [100, true]);
  });

  test('mesures antérieures au code : les commits de la base reprise ne comptent pas', () => {
    const root = run();
    git(root, 'checkout', '-q', 'main');
    writeFiles(root, { 'src/other.js': 'o\n' });
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'autre change');
    git(root, 'checkout', '-q', 'add-mult');
    git(root, 'merge', '-q', '--no-edit', 'main');
    assert.deepEqual(confidence(root, 'add-mult').exclusions, []);
  });

  test('dépendances pénalisent, pas la taille du diff ; harness, CI et specs principales excluent', () => {
    const deps = confidence(run({ files: { 'package.json': '{}\n', 'src/big.js': 'x\n'.repeat(2000) } }), 'add-mult');
    assert.deepEqual(deps.penalties.map((p) => p.points), [15]);
    assert.equal(deps.score, 85);
    for (const file of ['.github/workflows/ci.yml', '.claude/settings.json', 'openspec/specs/calc/spec.md', 'CLAUDE.md']) {
      const r = confidence(run({ files: { [file]: 'x\n' } }), 'add-mult');
      assert.equal(r.auto, false, file);
      assert.match(r.exclusions.join('\n'), new RegExp(`harness, CI ou specs principales modifiés : ${file.replace('.', '\\.')}`), file);
    }
  });

  test('exclusions : désactivée, piste L, mesure absente, important reporté, rapport bloqué, tâches, arbre sale', () => {
    const excluded = (opts, pattern, edit) => {
      const root = run(opts);
      edit?.(root);
      const r = confidence(root, 'add-mult');
      assert.equal(r.auto, false, String(pattern));
      assert.match(r.exclusions.join('\n'), pattern);
    };
    excluded({ ship: {} }, /livraison automatique désactivée/);
    excluded({ meta: ready.replace('x-track: M', 'x-track: L') }, /piste L : seule une piste M/);
    excluded({ meta: ready.replace('x-run-assumptions: 0\n', '') }, /x-run-assumptions absent ou invalide/);
    excluded({ meta: ready.replace('x-review-deferred: 0', 'x-review-deferred: 1') }, /importants reportés hors du change : 1/);
    excluded({ meta: ready.replace('x-validated: 2026-10-18\n', '') }, /cadrage non validé/);
    excluded({ files: { 'openspec/changes/add-mult/run-report.md': '## add-mult : Bloqué : spec fausse\n' } }, /rapport de fin de run : Bloqué : spec fausse/);
    excluded({ files: { 'openspec/changes/add-mult/tasks.md': '- [x] 1.1 a\n- [ ] 1.2 b\n' } }, /tâches 1\/2/);
    excluded({}, /modifications non commitées hors du change/, (root) => fs.writeFileSync(path.join(root, 'src/a.js'), 'b\n'));
    excluded({}, /aucun commit propre au change depuis main/, (root) => git(root, 'checkout', '-qB', 'main'));
    assert.match(confidence(run(), 'absent').exclusions.join('\n'), /change introuvable/);
  });

  test('le rapport et les mesures du change, non commités, ne bloquent pas : hx-review les commite après', () => {
    const root = run();
    fs.appendFileSync(path.join(root, 'openspec/changes/add-mult/run-report.md'), '\n### Livraison\n');
    fs.writeFileSync(path.join(root, '.claude-local-untracked'), 'x');
    assert.equal(confidence(root, 'add-mult').auto, true);
  });

  test('CLI : 0 si automatique, 1 sinon, 2 sans change identifiable ; change déduit s\'il est seul', () => {
    const root = run();
    assert.equal(main(['confidence', 'add-mult'], root), 0);
    assert.equal(main(['confidence'], root), 0);
    assert.equal(main(['confidence', 'add-mult'], run({ ship: { auto: false } })), 1);
    writeFiles(root, { 'openspec/changes/autre/.openspec.yaml': 'x-track: M\n' });
    assert.equal(main(['confidence'], root), 2);
  });

  test('contrat : ship.auto booléen, min_confidence entier de 0 à 100, max_rounds entier ≥ 1', () => {
    const errors = (ship) => validateConfig({ version: 1, components: { app: { path: '.', commands: { test: 'x' } } }, ship }, repo).filter((i) => i.label === 'Livraison');
    assert.deepEqual(errors({ auto: true, min_confidence: 80, max_rounds: 3 }), []);
    assert.equal(errors({ max_rounds: 0 }).length, 1);
    assert.equal(errors({ max_rounds: 1.5 }).length, 1);
    assert.equal(errors({ auto: 'oui' }).length, 1);
    assert.equal(errors({ min_confidence: 101 }).length, 1);
    assert.equal(errors('x').length, 1);
  });
});

describe('incident : environnement cassé signalé par l\'agent', () => {
  const quiet = (fn) => {
    const { log, error } = console;
    const out = [];
    console.log = (...a) => out.push(a.join(' '));
    console.error = (...a) => out.push(a.join(' '));
    try {
      return { code: fn(), out: out.join('\n') };
    } finally {
      Object.assign(console, { log, error });
    }
  };
  const repoWithWorktree = () => {
    const root = tempProject(defaultConfig());
    const git = (...args) => spawnSync('git', ['-c', 'user.email=e@x', '-c', 'user.name=e', ...args], { cwd: root, encoding: 'utf8' });
    git('init', '-q', '-b', 'main');
    git('add', '-A');
    git('commit', '-qm', 'initial');
    return { root, git };
  };

  test('consigné hors de l\'arbre de travail, partagé par les worktrees, sur une ligne et tronqué', () => {
    const { root, git } = repoWithWorktree();
    const r = quiet(() => main(['incident', 'permission', 'refusée :\n', 'EnterWorktree', '--change', 'add-mult'], root));
    assert.equal(r.code, 0);
    assert.match(r.out, /Incident consigné/);
    assert.match(r.out, /personne ne répondra/);
    assert.equal(git('status', '--porcelain').stdout, '', 'rien dans l\'arbre de travail');
    const other = path.join(path.dirname(root), `${path.basename(root)}-wt`);
    git('worktree', 'add', '-q', '-b', 'run', other);
    const [entry] = readIncidents(other);
    assert.equal(entry.message, 'permission refusée : EnterWorktree');
    assert.equal(entry.change, 'add-mult');
    assert.equal(entry.branch, 'main');
    recordIncident(other, 'x'.repeat(2000));
    assert.equal(readIncidents(root).length, 2);
    assert.equal(readIncidents(root)[1].message.length, INCIDENT_MAX_LENGTH);
    assert.equal(readIncidents(root)[1].branch, 'run');
  });

  test('--list, --clear, message absent, hors d\'un dépôt git ; hx status les signale', () => {
    const { root } = repoWithWorktree();
    assert.match(quiet(() => main(['incident', '--list'], root)).out, /aucun incident/);
    assert.equal(quiet(() => main(['incident'], root)).code, 2);
    assert.equal(quiet(() => main(['incident', 'outil', '--change'], root)).code, 2);
    quiet(() => main(['incident', 'uvx absent'], root));
    assert.match(quiet(() => main(['incident', '--list'], root)).out, /1 signalé\(s\)\n- .* : uvx absent/);
    assert.match(quiet(() => main(['status'], root)).out, /Incidents d'environnement signalés : 1/);
    assert.match(quiet(() => main(['incident', '--clear'], root)).out, /1 incident\(s\) effacé\(s\)/);
    assert.deepEqual(readIncidents(root), []);
    assert.doesNotMatch(quiet(() => main(['status'], root)).out, /Incidents/);
    const bare = tempProject(defaultConfig());
    assert.throws(() => recordIncident(bare, 'x'), /hors d'un dépôt git/);
    assert.deepEqual(readIncidents(bare), []);
  });
});

describe('review-delta : la revue de PR ne relit que le code posé après la relecture du run', () => {
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8', env });
  const commit = (root, files, msg) => { writeFiles(root, files); git(root, 'add', '-A'); git(root, 'commit', '-qm', msg); return git(root, 'rev-parse', 'HEAD').stdout.trim(); };
  // main, puis la branche du change : code relu par le run, puis rapport et mesures (x-review-head) commités.
  function shipped() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hx-delta-'));
    git(root, 'init', '-q', '-b', 'main');
    commit(root, { 'src/a.js': 'a\n' }, 'base');
    git(root, 'checkout', '-qb', 'add-mult');
    const reviewed = commit(root, { 'src/mult.js': 'm\n', 'openspec/changes/add-mult/tasks.md': '- [x] 1.1\n' }, 'run');
    commit(root, { 'openspec/changes/add-mult/.openspec.yaml': `x-track: M\nx-review-head: ${reviewed}\n`, 'openspec/changes/add-mult/run-report.md': 'r\n' }, 'rapport');
    return { root, reviewed };
  }

  test('rien de neuf : le rapport commité après la relecture ne se relit pas', () => {
    const { root } = shipped();
    const r = reviewDelta(root, 'add-mult');
    assert.deepEqual([r.mode, r.commits, r.base], ['rien', [], 'main']);
    assert.match(formatReviewDelta(r), /Revue de PR : rien · aucun code nouveau/);
  });

  test('correctif de CI après la relecture : seul ce commit est à relire, même après archive et base reprise', () => {
    const { root } = shipped();
    const fix = commit(root, { 'src/mult.js': 'm2\n' }, 'add-mult : correctif CI');
    git(root, 'checkout', '-q', 'main');
    commit(root, { 'src/other.js': 'o\n' }, 'autre change mergé');
    git(root, 'checkout', '-q', 'add-mult');
    git(root, 'merge', '-q', '--no-edit', 'main');
    fs.mkdirSync(path.join(root, 'openspec/changes/archive'), { recursive: true });
    git(root, 'mv', 'openspec/changes/add-mult', 'openspec/changes/archive/2026-12-09-add-mult');
    commit(root, { 'openspec/specs/calc/spec.md': 's\n' }, 'add-mult : archive OpenSpec');
    const r = reviewDelta(root, 'add-mult');
    assert.equal(r.mode, 'delta');
    assert.deepEqual(r.commits, [{ sha: fix, subject: 'add-mult : correctif CI', files: ['src/mult.js'] }]);
    assert.match(formatReviewDelta(r), new RegExp(`Diff à relire : git show ${fix.slice(0, 7)} -- \\. ':\\(exclude\\)openspec'`));
  });

  test('sans relecture consignée, ou commit relu hors de la branche : revue complète', () => {
    let { root } = shipped();
    writeFiles(root, { 'openspec/changes/add-mult/.openspec.yaml': 'x-track: M\n' });
    let r = reviewDelta(root, 'add-mult');
    assert.deepEqual([r.mode, r.reason], ['complet', 'aucune relecture du run consignée (x-review-head absent)']);
    assert.match(formatReviewDelta(r), /Diff à relire : git diff main\.\.\.HEAD|Revue de PR : complet/);
    ({ root } = shipped());
    writeFiles(root, { 'openspec/changes/add-mult/.openspec.yaml': `x-review-head: ${'0'.repeat(40)}\n` });
    assert.match(reviewDelta(root, 'add-mult').reason, /introuvable/);
    assert.match(reviewDelta(root, 'inconnu').reason, /change introuvable/);
    assert.equal(main(['review-delta', 'add-mult', '--json'], root), 0);
  });
});

describe('review-record : hx compte les constats du journal de revue, le modèle ne fait que les juger', () => {
  const sha1 = 'a'.repeat(40);
  const sha2 = 'b'.repeat(40);
  const line = (o) => JSON.stringify(o);
  // Deux tours : au premier, un bloquant corrigé, un important reporté, un faux positif, deux mineurs proposés ;
  // au second (boucle), un mineur appliqué avant la relecture, puis un important corrigé après elle (pas encore relu).
  const journal = [
    line({ round: 1, head: sha1 }),
    line({ round: 1, severity: 'bloquant', where: 'src/a.js:3', what: 'division par zéro', outcome: 'corrigé' }),
    line({ round: 1, severity: 'important', where: 'src/b.js:9', what: 'cache global', outcome: 'reporté', reason: 'autre feature' }),
    line({ round: 1, severity: 'important', where: 'src/a.js:7', what: 'arrondi', outcome: 'écarté', reason: 'la spec demande floor' }),
    line({ round: 1, severity: 'mineur', where: 'src/a.js:1', what: 'nom peu clair', outcome: 'appliqué' }),
    line({ round: 1, severity: 'mineur', where: 'src/c.js:2', what: 'JSDoc paraphrase | redondante', outcome: 'proposé' }),
    line({ round: 2, head: sha2 }),
    line({ round: 2, severity: 'important', where: 'src/a.js:12', what: 'test manquant', outcome: 'corrigé' }),
  ].join('\n');
  function change(text, meta = 'schema: spec-driven\nx-track: M\nx-run-assumptions: 1\n') {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hx-review-'));
    writeFiles(root, { 'openspec/changes/add-mult/.openspec.yaml': meta, ...(text === null ? {} : { 'openspec/changes/add-mult/review.jsonl': text }) });
    return { root, dir: path.join(root, 'openspec/changes/add-mult') };
  }
  // main en processus, sorties capturées (le hx du template vise son propre dossier, pas le cwd).
  const run = (root, ...args) => {
    const { log, error } = console;
    const stdout = [];
    const stderr = [];
    console.log = (...a) => stdout.push(a.join(' '));
    console.error = (...a) => stderr.push(a.join(' '));
    try {
      return { status: main(args, root), stdout: stdout.join('\n'), stderr: stderr.join('\n') };
    } finally {
      Object.assign(console, { log, error });
    }
  };

  test('compteurs tirés des constats ; seuls les corrigés du dernier tour sont « non relus »', () => {
    const { dir } = change(journal);
    const r = readReview(dir);
    assert.deepEqual(r.errors, []);
    assert.deepEqual(reviewMeasures(r), {
      'x-review-confirmed': 3, 'x-review-discarded': 1, 'x-review-unreviewed': 1, 'x-review-minors': 2,
      'x-review-deferred': 1, 'x-review-rounds': 2, 'x-review-head': sha2,
    });
  });

  test('hx review-record écrit les mesures sans toucher aux autres clés, et donne les tableaux du rapport', () => {
    const { root, dir } = change(journal, 'schema: spec-driven\nx-track: M\nx-review-rounds: 9\nx-run-assumptions: 1\n');
    const r = run(root, 'review-record', 'add-mult');
    assert.equal(r.status, 0, r.stderr);
    const meta = fs.readFileSync(path.join(dir, '.openspec.yaml'), 'utf8');
    assert.match(meta, /^schema: spec-driven\nx-track: M\nx-review-rounds: 2\nx-run-assumptions: 1\nx-review-confirmed: 3\n/);
    assert.match(meta, new RegExp(`x-review-head: ${sha2}\n$`));
    assert.match(r.stdout, /\| bloquant \| `src\/a\.js:3` \| division par zéro \| corrigé \(tour 1\) \|/);
    assert.match(r.stdout, /\| important \| `src\/a\.js:7` \| arrondi \| écarté : la spec demande floor \|/);
    assert.match(r.stdout, /JSDoc paraphrase \\\| redondante/, 'un | du constat ne casse pas le tableau');
    assert.match(r.stdout, /### Mineurs proposés \(non appliqués\)\n- \*\*important\*\* · cache global \(`src\/b\.js:9`\) : autre feature\n- JSDoc/);
  });

  test('journal invalide : rien n\'est écrit, chaque erreur dit sa ligne', () => {
    const bad = [
      line({ round: 1, head: sha1 }),
      '{pas du json',
      line({ round: 1, severity: 'mineur', where: 'a:1', what: 'x', outcome: 'reporté', reason: 'r' }),
      line({ round: 1, severity: 'important', where: 'a:1', what: 'x', outcome: 'écarté' }),
      line({ round: 2, severity: 'bloquant', where: 'a:1', what: 'x', outcome: 'corrigé' }),
      line({ round: 3, head: sha2 }),
    ].join('\n');
    const { root, dir } = change(bad);
    const r = run(root, 'review-record', 'add-mult');
    assert.equal(r.status, 1);
    assert.match(r.stderr, /ligne 2 : JSON invalide/);
    assert.match(r.stderr, /ligne 3 : outcome reporté impossible pour un mineur/);
    assert.match(r.stderr, /ligne 4 : reason attendue pour écarté/);
    assert.match(r.stderr, /ligne 5 : tour 2 sans ligne de tour/);
    assert.match(r.stderr, /ligne 6 : tour 3 hors d'ordre \(attendu 2\)/);
    assert.doesNotMatch(fs.readFileSync(path.join(dir, '.openspec.yaml'), 'utf8'), /x-review/);
    assert.equal(run(change(null).root, 'review-record', 'add-mult').status, 1);
    assert.match(run(change('').root, 'review-record', 'add-mult').stderr, /absent/);
  });
});
