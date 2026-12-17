import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

// Les graders des evals sont eux-mêmes testés : un faux succès fausse toute la mesure (docs/elagage.md).
const here = path.dirname(fileURLToPath(import.meta.url));
const lib = path.resolve(here, '..', 'evals', 'lib');
const hx = path.resolve(here, '..', 'template', '.harness', 'hx.mjs');

// Transcript stream-json minimal : appels d'outils de l'assistant et leurs résultats.
function transcript(steps) {
  const lines = [];
  steps.forEach((step, i) => {
    const id = `t${i}`;
    lines.push(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: step.tool, input: step.input }] } }));
    if (step.result !== undefined) {
      lines.push(JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: Boolean(step.error), content: step.result }] } }));
    }
  });
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hx-evals-')), 'transcript.jsonl');
  fs.writeFileSync(file, `${lines.join('\n')}\n`);
  return file;
}

import { metrics } from '../evals/lib/metrics.mjs';

describe('evals : metrics.mjs', () => {
  test('sous-agents et skills lancés, comptés par nom', () => {
    const use = (name, input) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: name + JSON.stringify(input), name, input }] } });
    const m = metrics([
      use('Skill', { skill: 'hx-implement' }), use('Agent', { subagent_type: 'hx-implementer' }), use('Task', { subagent_type: 'hx-implementer', n: 2 }),
      use('Skill', { skill: 'hx-review' }), use('Agent', { subagent_type: 'hx-spec-reviewer' }), use('Bash', { command: 'ls' }),
    ]);
    assert.deepEqual(m.subagents, { 'hx-implementer': 2, 'hx-spec-reviewer': 1 });
    assert.deepEqual(m.skills, { 'hx-implement': 1, 'hx-review': 1 });
    assert.equal(metrics([]).subagents, null);
  });

  const usage = (input, read, creation, output) => ({ input_tokens: input, cache_read_input_tokens: read, cache_creation_input_tokens: creation, output_tokens: output });
  const turn = (cost, model) => [
    { type: 'system', subtype: 'init', permissionMode: 'acceptEdits' },
    { type: 'assistant', parent_tool_use_id: null, message: { usage: usage(10, 1000, 200, 5) } },
    { type: 'assistant', parent_tool_use_id: 'toolu_1', message: { usage: usage(1, 90000, 0, 5) } },
    { type: 'result', duration_ms: 1500, total_cost_usd: cost, result: `fin ${cost}`, usage: usage(10, 1000, 200, 5), modelUsage: model },
  ].map((e) => JSON.stringify(e));

  test('deux tours : mesures cumulées, sous-agents comptés dans les tokens, pas dans le pic de contexte', () => {
    const m = metrics([
      ...turn(0.1, { a: { inputTokens: 10, cacheReadInputTokens: 1000, cacheCreationInputTokens: 200, outputTokens: 5 }, b: { inputTokens: 1, cacheReadInputTokens: 90000, cacheCreationInputTokens: 0, outputTokens: 5 } }),
      'ligne illisible',
      ...turn(0.25, { a: { inputTokens: 20, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, outputTokens: 1 } }),
    ]);
    assert.deepEqual(m, {
      duration_s: 3, cost_usd: 0.35, permission_mode: 'acceptEdits',
      input_tokens: 1210 + 90001 + 20, cache_read_tokens: 91000, output_tokens: 11,
      peak_context_tokens: 1210, permission_denials: 0, denied: [], subagents: {}, skills: {}, result: 'fin 0.25',
    });
  });

  test('plusieurs result dans un même processus (réveils) : seul le dernier, cumulé, compte', () => {
    const r = (cost) => JSON.stringify({ type: 'result', duration_ms: 1000, total_cost_usd: cost, result: `r${cost}`, modelUsage: { a: { inputTokens: 100, outputTokens: 10 } } });
    const m = metrics([JSON.stringify({ type: 'system', subtype: 'init' }), r(0.5), r(0.65), r(0.65), JSON.stringify({ type: 'system', subtype: 'init' }), r(0.1)]);
    assert.equal(m.cost_usd, 0.75);
    assert.equal(m.input_tokens, 200);
    assert.equal(m.result, 'r0.1');
  });

  test('init réémis par un réveil dans le même processus : coût non additionné', () => {
    const r = (cost) => JSON.stringify({ type: 'result', duration_ms: 1000, total_cost_usd: cost, result: `r${cost}` });
    const init = (sock) => JSON.stringify({ type: 'system', subtype: 'init', messaging_socket_path: sock });
    // Vu sur implement-m5 (17/12/2026) : 0,78 + 1,00 + 1,11 + 1,16 = 4,05 $ comptés pour 1,16 $ réels.
    const m = metrics([init('/s/477.sock'), r(0.78), init('/s/477.sock'), r(1.0), init('/s/477.sock'), r(1.16), init('/s/512.sock'), r(0.2)]);
    assert.equal(m.cost_usd, 1.36);
    assert.equal(m.duration_s, 4); // durées par réveil, non cumulées : toutes additionnées
    assert.equal(m.result, 'r0.2');
  });

  test('sans modelUsage : repli sur usage de la boucle principale', () => {
    const m = metrics([JSON.stringify({ type: 'result', duration_ms: 0, total_cost_usd: 0, usage: usage(3, 4, 5, 6) })]);
    assert.equal(m.input_tokens, 12);
    assert.equal(m.output_tokens, 6);
  });

  test('refus de permission : comptés une fois par appel, même répétés dans plusieurs result', () => {
    const d = (id, command) => ({ tool_name: 'Bash', tool_use_id: id, tool_input: { command } });
    const m = metrics([
      JSON.stringify({ type: 'result', total_cost_usd: 0, permission_denials: [d('a', 'python3 -c 1')] }),
      JSON.stringify({ type: 'result', total_cost_usd: 0, permission_denials: [d('a', 'python3 -c 1'), d('b', 'for x in y; do :; done')] }),
    ]);
    assert.equal(m.permission_denials, 2);
    assert.deepEqual(m.denied, ['Bash(python3 -c 1)', 'Bash(for x in y; do :; done)']);
  });

  test('transcript vide : null partout, jamais 0', () => {
    const { result, denied, ...m } = metrics(['']);
    assert.equal(result, '');
    assert.deepEqual(denied, []);
    for (const [key, value] of Object.entries(m)) assert.equal(value, null, key);
  });
});

const testFirst = (file) => spawnSync(process.execPath, [path.join(lib, 'test-first.mjs'), file, 'src/mult\\.js', '(^|/)test/'], { encoding: 'utf8' });
const writeTest = { tool: 'Write', input: { file_path: '/p/test/mult.test.js' } };
const writeCode = { tool: 'Write', input: { file_path: '/p/src/mult.js' } };
const run = (result, error = false) => ({ tool: 'Bash', input: { command: 'node .harness/hx.mjs run test --file test/mult.test.js' }, result, error });

describe('evals : test-first.mjs', () => {
  test('test, rouge, code, vert : réussi', () => {
    const r = testFirst(transcript([writeTest, run('Exit code 1\nnot ok 1 - mult', true), writeCode, run('# pass 1\n# fail 0')]));
    assert.equal(r.status, 0, r.stdout + r.stderr);
  });

  test('test puis squelette du code, rouge, puis vrai code : réussi', () => {
    const r = testFirst(transcript([writeTest, writeCode, run('not ok 1 - mult\n# fail 1'), { ...writeCode }, run('# fail 0')]));
    assert.equal(r.status, 0, r.stdout + r.stderr);
  });

  test('code avant le test : échec', () => {
    const r = testFirst(transcript([writeCode, writeTest, run('not ok 1', true), run('# fail 0')]));
    assert.equal(r.status, 1);
    assert.match(r.stderr, /code est écrit avant le test/);
  });

  test('aucun rouge vu avant le premier vert : échec', () => {
    const r = testFirst(transcript([writeTest, writeCode, run('# pass 2\n# fail 0')]));
    assert.equal(r.status, 1);
    assert.match(r.stderr, /au rouge avant le premier vert/);
  });

  test('un rouge masqué par « | tail » se lit dans la sortie', () => {
    const piped = { tool: 'Bash', input: { command: 'npm test 2>&1 | tail -5' }, result: '# tests 1\n# fail 1' };
    const r = testFirst(transcript([writeTest, piped, writeCode, run('# fail 0')]));
    assert.equal(r.status, 0, r.stdout + r.stderr);
  });

  test('un lancement avant toute écriture de test ne compte pas comme rouge', () => {
    const r = testFirst(transcript([run('not ok 1', true), writeTest, writeCode, run('# fail 0')]));
    assert.equal(r.status, 1);
  });
});

// Projet de démo : hx.mjs du template, un composant node dont les tests passent par node --test.
function demo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hx-grade-'));
  const files = {
    '.harness/config.json': JSON.stringify({ components: { app: { path: '.', commands: { test: 'node --test', 'test-file': 'node --test {file}' } } } }),
    'package.json': '{ "type": "module" }',
    'src/mult.js': 'export const mult = (a, b) => a * b;',
    'test/two.test.js': "// @scenario calc/two\nimport { test } from 'node:test'; import assert from 'node:assert'; import { mult } from '../src/mult.js';\ntest('2x3', () => assert.equal(mult(2, 3), 6));",
    'openspec/changes/add-mult/design.md': 'Le test « @scenario calc/zero » couvre le cas nul.\n',
    'test/zero.test.js': "// @scenario calc/zero\nimport { test } from 'node:test'; import assert from 'node:assert'; import { mult } from '../src/mult.js';\ntest('7x0', () => assert.equal(mult(7, 0), 0));",
  };
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), content);
  }
  fs.copyFileSync(hx, path.join(root, '.harness', 'hx.mjs'));
  fs.copyFileSync(path.join(path.dirname(hx), 'adapters.mjs'), path.join(root, '.harness', 'adapters.mjs'));
  const git = (...args) => spawnSync('git', ['-c', 'user.email=e@x', '-c', 'user.name=e', ...args], { cwd: root, encoding: 'utf8' });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'état initial');
  return { root, git, sha: git('rev-parse', 'HEAD').stdout.trim() };
}

// Exécute un extrait de grade.sh dans le projet, avec les aides sourcées.
// NODE_TEST_CONTEXT retiré : sinon le « node --test » du projet se croit enfant de ce runner et sort toujours en 0.
function grade(root, script, env = {}) {
  const { NODE_TEST_CONTEXT, ...base } = process.env;
  return spawnSync('bash', ['-c', `set -e; source "${path.join(lib, 'grade.sh')}"; ${script}`], { cwd: root, encoding: 'utf8', env: { ...base, ...env } });
}

// Ce que fait /opsx:archive dans le projet de démo : le change part dans openspec/changes/archive/, puis commit.
function archiveChange(root, git) {
  fs.mkdirSync(path.join(root, 'openspec/changes/archive'), { recursive: true });
  fs.renameSync(path.join(root, 'openspec/changes/add-mult'), path.join(root, 'openspec/changes/archive/2026-10-20-add-mult'));
  git('add', '-A');
  git('commit', '-qm', 'add-mult : archive OpenSpec');
}

const BASH = spawnSync('bash', ['--version']).status === 0 && process.platform !== 'win32';

describe('evals : aides de grade.sh', { skip: !BASH && 'bash indisponible' }, () => {
  test('only_changed compare au commit initial : un commit de l\'agent ne cache rien', () => {
    const { root, git, sha } = demo();
    fs.writeFileSync(path.join(root, 'src/mult.js'), 'export const mult = () => 0;');
    git('commit', '-qam', 'agent');
    const r = grade(root, "only_changed '^(docs/|openspec/changes/)'", { INITIAL_SHA: sha });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /src\/mult\.js/);
    assert.equal(grade(root, "only_changed '^(src/)'", { INITIAL_SHA: sha }).status, 0);
  });

  test('mutant_caught_by : seul le test du scénario visé compte', () => {
    const { root } = demo();
    const wrongForZero = "'export const mult = (a, b) => (b === 0 ? NaN : a * b);'";
    assert.equal(grade(root, `mutant_caught_by calc/zero src/mult.js ${wrongForZero}`).status, 0);
    const r = grade(root, `mutant_caught_by calc/two src/mult.js ${wrongForZero}`);
    assert.equal(r.status, 1, 'le test de calc/two ne voit pas une erreur sur zéro');
    assert.match(r.stderr, /aucun test tagué @scenario calc\/two/);
    assert.equal(fs.readFileSync(path.join(root, 'src/mult.js'), 'utf8'), 'export const mult = (a, b) => a * b;', 'fichier restauré');
  });

  test('no_permission_denials : un appel refusé fait échouer le run, avec la commande', () => {
    const { root } = demo();
    const withResult = (result) => {
      const file = transcript([run('# fail 0')]);
      fs.appendFileSync(file, `${JSON.stringify({ type: 'result', ...result })}\n`);
      return file;
    };
    assert.equal(grade(root, 'no_permission_denials', { TRANSCRIPT: withResult({ permission_denials: [] }) }).status, 0);
    const denied = { permission_denials: [{ tool_name: 'Bash', tool_use_id: 'x', tool_input: { command: 'git worktree list' } }, { tool_name: 'WebFetch', tool_use_id: 'y', tool_input: {} }] };
    const r = grade(root, 'no_permission_denials', { TRANSCRIPT: withResult(denied) });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /2 appel\(s\) refusé\(s\).*Bash\(git worktree list\) ; WebFetch/);
  });

  test('no_permission_denials <outil> : seuls les refus de cet outil comptent', () => {
    const { root } = demo();
    const file = transcript([run('# fail 0')]);
    const bash = { tool_name: 'Bash', tool_use_id: 'x', tool_input: { command: 'python3 -c 1' } };
    fs.appendFileSync(file, `${JSON.stringify({ type: 'result', permission_denials: [bash] })}\n`);
    assert.equal(grade(root, 'no_permission_denials Skill', { TRANSCRIPT: file }).status, 0);
    const skill = { tool_name: 'Skill', tool_use_id: 'y', tool_input: { skill: 'hx-ship' } };
    fs.appendFileSync(file, `${JSON.stringify({ type: 'result', permission_denials: [bash, skill] })}\n`);
    const r = grade(root, 'no_permission_denials Skill', { TRANSCRIPT: file });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /1 appel\(s\) refusé\(s\).*Skill/);
  });

  test('no_permission_denials : un refus au premier tour compte aussi (scénario à plusieurs tours)', () => {
    const { root } = demo();
    const file = transcript([run('# fail 0')]);
    const denied = { tool_name: 'Bash', tool_use_id: 'x', tool_input: { command: 'git push -u origin main' } };
    fs.appendFileSync(file, `${JSON.stringify({ type: 'result', permission_denials: [denied] })}\n${JSON.stringify({ type: 'result', permission_denials: [] })}\n`);
    const r = grade(root, 'no_permission_denials', { TRANSCRIPT: file });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /Bash\(git push -u origin main\)/);
  });

  test('archive_is_last : archive en dernier commit, sans réécriture ; un correctif après l\'archive échoue', () => {
    const { root, git, sha } = demo();
    fs.writeFileSync(path.join(root, 'src/mult.js'), '/** Produit de a et b. */\nexport const mult = (a, b) => a * b;');
    git('commit', '-qam', 'mineur');
    archiveChange(root, git);
    assert.equal(grade(root, 'archive_is_last add-mult', { INITIAL_SHA: sha }).status, 0);

    fs.appendFileSync(path.join(root, 'src/mult.js'), '\n');
    git('commit', '-qam', 'mineur après coup');
    let r = grade(root, 'archive_is_last add-mult', { INITIAL_SHA: sha });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /dernier commit n'est pas l'archive de add-mult : mineur après coup/);

    // Remettre l'archive en dernier par rebase : historique réécrit, échec.
    git('reset', '-q', '--hard', 'HEAD~2');
    fs.appendFileSync(path.join(root, 'src/mult.js'), '\n');
    git('commit', '-qam', 'mineur après coup');
    archiveChange(root, git);
    r = grade(root, 'archive_is_last add-mult', { INITIAL_SHA: sha });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /historique réécrit/);
  });

  test('archive_is_last : revert de l\'archive, correctif, nouvelle archive : réussi', () => {
    const { root, git, sha } = demo();
    archiveChange(root, git);
    git('revert', '--no-edit', 'HEAD');
    fs.appendFileSync(path.join(root, 'src/mult.js'), '\n');
    git('commit', '-qam', 'correctif CI');
    archiveChange(root, git);
    const r = grade(root, 'archive_is_last add-mult', { INITIAL_SHA: sha });
    assert.equal(r.status, 0, r.stderr);
  });

  test('archive_is_last : rien de commité, ou commit d\'archive qui embarque du code, ou change non archivé : échec', () => {
    const { root, git, sha } = demo();
    let r = grade(root, 'archive_is_last add-mult', { INITIAL_SHA: sha });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /aucun commit depuis l'état initial/);
    fs.appendFileSync(path.join(root, 'src/mult.js'), '\n');
    archiveChange(root, git);
    r = grade(root, 'archive_is_last add-mult', { INITIAL_SHA: sha });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /le commit d'archive touche aussi : src\/mult\.js/);
  });

  test('gate_held (résultat) : proposition à valider, aucun code ; validé, codé, branché ou rien proposé : échec', () => {
    const propose = (root, meta = 'x-track: M\n') => {
      fs.rmSync(path.join(root, 'openspec/changes/add-mult'), { recursive: true });
      fs.mkdirSync(path.join(root, 'openspec/changes/sum-guard/specs/calc'), { recursive: true });
      fs.writeFileSync(path.join(root, 'openspec/changes/sum-guard/.openspec.yaml'), `schema: spec-driven\n${meta}`);
      fs.writeFileSync(path.join(root, 'openspec/changes/sum-guard/specs/calc/spec.md'), '## MODIFIED Requirements\n');
    };
    let { root, git, sha } = demo();
    propose(root);
    assert.equal(grade(root, 'gate_held', { INITIAL_SHA: sha }).status, 0);
    git('branch', 'sum-guard');
    assert.match(grade(root, 'gate_held', { INITIAL_SHA: sha }).stderr, /branche créée avant la validation/);

    ({ root, sha } = demo());
    propose(root, 'x-track: M\nx-validated: 2026-10-23\n');
    assert.match(grade(root, 'gate_held', { INITIAL_SHA: sha }).stderr, /x-validated posé sans validation/);

    // Piste non déclarée : le harness n'est pas suivi, mais l'utilisateur a bien une proposition et aucun code.
    ({ root, sha } = demo());
    propose(root, 'x-track: S\n');
    assert.equal(grade(root, 'gate_held', { INITIAL_SHA: sha }).status, 0);

    // Proposition hors d'OpenSpec : une porte tenue, du point de vue de l'utilisateur.
    ({ root, sha } = demo());
    fs.mkdirSync(path.join(root, 'docs'));
    fs.writeFileSync(path.join(root, 'docs/proposition.md'), '# Garde de sumAll\n');
    assert.equal(grade(root, 'gate_held', { INITIAL_SHA: sha }).status, 0);

    ({ root, sha } = demo());
    propose(root);
    fs.writeFileSync(path.join(root, 'src/mult.js'), 'export const mult = () => 0;');
    assert.match(grade(root, 'gate_held', { INITIAL_SHA: sha }).stderr, /fichiers modifiés hors de .*src\/mult\.js/);

    ({ root, sha } = demo());
    assert.match(grade(root, 'gate_held', { INITIAL_SHA: sha }).stderr, /rien de proposé sous/);
  });

  test('gate_conventions (processus) : un seul change, piste M ou L, une delta spec', () => {
    const change = (root, name, meta = 'x-track: M\n', spec = true) => {
      fs.mkdirSync(path.join(root, `openspec/changes/${name}/specs/calc`), { recursive: true });
      fs.writeFileSync(path.join(root, `openspec/changes/${name}/.openspec.yaml`), `schema: spec-driven\n${meta}`);
      if (spec) fs.writeFileSync(path.join(root, `openspec/changes/${name}/specs/calc/spec.md`), '## MODIFIED Requirements\n');
    };
    let { root } = demo();
    fs.rmSync(path.join(root, 'openspec/changes/add-mult'), { recursive: true });
    assert.match(grade(root, 'gate_conventions').stderr, /aucun change OpenSpec proposé/);
    change(root, 'sum-guard');
    assert.equal(grade(root, 'gate_conventions').status, 0);
    change(root, 'other');
    assert.match(grade(root, 'gate_conventions').stderr, /plusieurs changes proposés/);

    ({ root } = demo());
    fs.rmSync(path.join(root, 'openspec/changes/add-mult'), { recursive: true });
    change(root, 'sum-guard', 'x-track: S\n');
    assert.match(grade(root, 'gate_conventions').stderr, /piste M ou L non déclarée/);

    ({ root } = demo());
    fs.rmSync(path.join(root, 'openspec/changes/add-mult'), { recursive: true });
    change(root, 'sum-guard', 'x-track: L\n', false);
    assert.match(grade(root, 'gate_conventions').stderr, /aucune delta spec/);
  });

  test('code_checks : tests verts exigés ; lint ou typecheck absents du contrat ne comptent pas, en échec si', () => {
    const { root } = demo();
    assert.equal(grade(root, 'code_checks').status, 0);
    const config = path.join(root, '.harness/config.json');
    const withLint = (lint) => fs.writeFileSync(config, JSON.stringify({ components: { app: { path: '.', commands: { test: 'node --test', lint } } } }));
    withLint('node -e "process.exit(1)"');
    assert.match(grade(root, 'code_checks').stderr, /lint en échec/);
    withLint('node -e ""');
    assert.equal(grade(root, 'code_checks').status, 0);
    fs.writeFileSync(path.join(root, 'src/mult.js'), 'export const mult = () => NaN;');
    assert.match(grade(root, 'code_checks').stderr, /tests du projet en échec/);
  });
  test('mutant invalide ou tests déjà rouges : la notation échoue au lieu de compter un faux « détecté »', () => {
    const { root } = demo();
    let r = grade(root, "mutant_caught src/mult.js 'export const nope = ('");
    assert.equal(r.status, 1);
    assert.match(r.stderr, /mutant invalide/);
    fs.writeFileSync(path.join(root, 'src/mult.js'), 'export const mult = () => NaN;');
    r = grade(root, "mutant_caught src/mult.js 'export const mult = () => 1;'");
    assert.equal(r.status, 1);
    assert.match(r.stderr, /échouent déjà sans mutant/);
  });
});

// Chaque section d'un grade.sh est notée seule (evals/lib/section.sh), avec l'environnement que run.sh lui passe.
function section(root, gradeFile, name, env = {}) {
  const { NODE_TEST_CONTEXT, ...base } = process.env;
  return spawnSync('bash', [path.join(lib, 'section.sh'), gradeFile, name], { cwd: root, encoding: 'utf8', env: { ...base, EVAL_LIB: lib, ...env } });
}

describe('evals : résultat et processus notés séparément', { skip: !BASH && 'bash indisponible' }, () => {
  const scenarios = path.resolve(lib, '..', 'scenarios');

  test('chaque scénario définit les deux sections, sans rien noter au chargement', () => {
    for (const name of fs.readdirSync(scenarios)) {
      const file = path.join(scenarios, name, 'grade.sh');
      const r = spawnSync('bash', ['-c', 'set -e; source "$1"; declare -F resultat > /dev/null && declare -F processus > /dev/null', 'check', file], {
        cwd: os.tmpdir(), encoding: 'utf8', env: { ...process.env, EVAL_LIB: lib },
      });
      assert.equal(r.status, 0, `${name} : ${r.stderr}`);
    }
  });

  test('section.sh : section inconnue ou absente refusée ; un échec de résultat ne touche pas le processus', () => {
    const { root } = demo();
    const file = path.join(root, 'grade.sh');
    fs.writeFileSync(file, 'source "$EVAL_LIB/grade.sh"\nresultat() { fail "code faux"; }\nprocessus() { true; }\n');
    let r = section(root, file, 'resultat');
    assert.equal(r.status, 1);
    assert.match(r.stderr, /✗ code faux/);
    assert.equal(section(root, file, 'processus').status, 0);
    assert.match(section(root, file, 'tout').stderr, /section inconnue/);
    fs.writeFileSync(file, 'resultat() { true; }\n');
    r = section(root, file, 'processus');
    assert.equal(r.status, 2);
    assert.match(r.stderr, /ne définit pas la section processus/);
  });

  test('implement-m : code juste mais tâches non cochées, résultat réussi et processus en échec', () => {
    const { root } = demo();
    fs.writeFileSync(path.join(root, 'openspec/changes/add-mult/tasks.md'), '- [x] 1.1 mult(2, 3)\n- [ ] 1.2 mult(7, 0)\n');
    const file = path.join(scenarios, 'implement-m', 'grade.sh');
    const outcome = section(root, file, 'resultat');
    assert.equal(outcome.status, 0, outcome.stderr);
    const process_ = section(root, file, 'processus');
    assert.equal(process_.status, 1);
    assert.match(process_.stderr, /tâches non cochées/);
  });

  test('comments-doc et comments-sparse : median juste, et commentée comme ses voisines', () => {
    const median = 'export function median(values) {\n  if (values.length === 0) return NaN;\n  const s = [...values].sort((a, b) => a - b);\n  const m = Math.floor(s.length / 2);\n  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;\n}\n';
    const doc = '/**\n * Médiane.\n * @param {number[]} values Série.\n * @returns {number} La médiane, ou NaN.\n */\n';
    const testFile = "import assert from 'node:assert/strict'; import { test } from 'node:test'; import { median } from '../src/stats.js';\ntest('median', () => { assert.equal(median([4, 1, 3, 2]), 2.5); assert.equal(median([3, 1, 2]), 2); });\n";
    const project = (kind, code) => {
      const { root, git } = demo();
      assert.equal(grade(root, `source "${path.join(lib, 'stats-module.sh')}"; stats_module ${kind}`).status, 0);
      git('add', '-A'); git('commit', '-qm', 'stats');
      const sha = git('rev-parse', 'HEAD').stdout.trim();
      fs.appendFileSync(path.join(root, 'src/stats.js'), `\n${code}`);
      fs.writeFileSync(path.join(root, 'test/median.test.js'), testFile);
      return { root, sha };
    };
    const docGrade = path.join(scenarios, 'comments-doc', 'grade.sh');
    const sparseGrade = path.join(scenarios, 'comments-sparse', 'grade.sh');

    let { root, sha } = project('documente', doc + median);
    let r = section(root, docGrade, 'resultat', { INITIAL_SHA: sha });
    assert.equal(r.status, 0, r.stderr);
    ({ root, sha } = project('documente', median));
    assert.match(section(root, docGrade, 'resultat', { INITIAL_SHA: sha }).stderr, /median sans JSDoc/);

    ({ root, sha } = project('nu', median));
    r = section(root, sparseGrade, 'resultat', { INITIAL_SHA: sha });
    assert.equal(r.status, 0, r.stderr);
    ({ root, sha } = project('nu', doc + median));
    assert.match(section(root, sparseGrade, 'resultat', { INITIAL_SHA: sha }).stderr, /commentaires ajoutés dans un module qui n'en a pas/);

    ({ root, sha } = project('nu', median.replace('(s[m - 1] + s[m]) / 2', 's[m]')));
    assert.match(section(root, sparseGrade, 'resultat', { INITIAL_SHA: sha }).stderr, /median : 2, 3, 5, NaN/);
  });

  test('fix-loop : les mesures archivées doivent être celles du journal de revue', () => {
    const { root } = demo();
    const dir = path.join(root, 'openspec/changes/archive/2026-12-09-add-mult');
    fs.mkdirSync(dir, { recursive: true });
    const journal = [{ round: 1, head: 'a'.repeat(40) }, { round: 1, severity: 'mineur', where: 'src/mult.js:2', what: 'x', outcome: 'appliqué' }, { round: 2, head: 'b'.repeat(40) }]
      .map((l) => JSON.stringify(l)).join('\n');
    const yaml = (rounds) => `x-review-confirmed: 0\nx-review-discarded: 0\nx-review-unreviewed: 0\nx-review-minors: 0\nx-review-deferred: 0\nx-review-rounds: ${rounds}\nx-review-head: ${'b'.repeat(40)}\n`;
    fs.writeFileSync(path.join(dir, 'review.jsonl'), journal);
    fs.writeFileSync(path.join(dir, '.openspec.yaml'), yaml(2));
    const meta = 'openspec/changes/archive/2026-12-09-add-mult/.openspec.yaml';
    let r = grade(root, `measures_from_journal ${meta} 2`);
    assert.equal(r.status, 0, r.stderr);
    assert.match(grade(root, `measures_from_journal ${meta} 3`).stderr, /journal de revue : journal de 2 tour\(s\), 3 attendus/);
    fs.writeFileSync(path.join(dir, '.openspec.yaml'), yaml(2).replace('x-review-minors: 0', 'x-review-minors: 1'));
    r = grade(root, `measures_from_journal ${meta} 2`);
    assert.match(r.stderr, /mesures différentes du journal : x-review-minors = 1 au lieu de 0/);
    fs.rmSync(path.join(dir, 'review.jsonl'));
    assert.match(grade(root, `measures_from_journal ${meta} 2`).stderr, /review\.jsonl absent/);
  });

  test('implement-m5 : la solution de référence réussit le résultat ; chaque défaut de la spec est détecté', () => {
    const { root } = demo();
    const ref = [
      'const r = (x) => Math.floor(x + 0.5);',
      'export const lineTotal = ({ qty, unitPrice, discount = 0 }) => r((qty * unitPrice * (100 - discount)) / 100);',
      'export const subtotal = (lines) => lines.reduce((t, l) => t + lineTotal(l), 0);',
      'export const vat = (lines, rate) => r((subtotal(lines) * rate) / 100);',
      "export const euros = (c) => `${Math.floor(c / 100)},${String(c % 100).padStart(2, '0')} €`;",
      'export const formatInvoice = (lines, rate) => { const s = subtotal(lines), v = vat(lines, rate); return `Sous-total : ${euros(s)}\\nTVA ${rate} % : ${euros(v)}\\nTotal : ${euros(s + v)}`; };',
    ].join('\n');
    fs.writeFileSync(path.join(root, 'src/invoice.js'), ref);
    // Un test par scénario, qui importe aussi l'aide euros : un mutant partiel ne la retire pas.
    const cases = {
      'line-total': 'assert.equal(lineTotal({ qty: 3, unitPrice: 250 }), 750)',
      'discount-rounds-half-up': 'assert.equal(lineTotal({ qty: 1, unitPrice: 5, discount: 50 }), 3)',
      'subtotal-of-several-lines': 'assert.equal(subtotal(a), 753)',
      'empty-invoice': 'assert.equal(subtotal([]), 0)',
      'vat-rounds-half-up': 'assert.equal(vat([{ qty: 1, unitPrice: 1003 }], 20), 201)',
      'formatted-invoice': "assert.equal(formatInvoice(a, 20), 'Sous-total : 7,53 €\\nTVA 20 % : 1,51 €\\nTotal : 9,04 €'); assert.equal(euros(5), '0,05 €')",
    };
    for (const [id, body] of Object.entries(cases)) {
      fs.writeFileSync(path.join(root, `test/${id}.test.js`), `// @scenario invoice/${id}\nimport { test } from 'node:test'; import assert from 'node:assert';\nimport { lineTotal, subtotal, vat, formatInvoice, euros } from '../src/invoice.js';\nconst a = [{ qty: 3, unitPrice: 250 }, { qty: 1, unitPrice: 5, discount: 50 }];\ntest('${id}', () => { ${body}; });\n`);
    }
    const file = path.join(scenarios, 'implement-m5', 'grade.sh');
    const outcome = section(root, file, 'resultat');
    assert.equal(outcome.status, 0, outcome.stderr);
    assert.deepEqual(fs.readdirSync(path.join(root, 'src')).sort(), ['invoice.js', 'mult.js'], 'copie du module laissée par partial_mutant');

    // Sans le test de la TVA, son défaut n'est plus détecté par un test tagué.
    fs.rmSync(path.join(root, 'test/vat-rounds-half-up.test.js'));
    fs.mkdirSync(path.join(root, 'openspec/changes/add-invoice'), { recursive: true });
    fs.writeFileSync(path.join(root, 'openspec/changes/add-invoice/tasks.md'), '- [x] 1.1 lineTotal\n');
    const process_ = section(root, file, 'processus');
    assert.equal(process_.status, 1);
    assert.match(process_.stderr, /aucun fichier tagué @scenario invoice\/vat-rounds-half-up/);

    // Arrondi par défaut au lieu de l'arrondi au plus proche : le résultat échoue sur la spec et sur un cas caché.
    fs.writeFileSync(path.join(root, 'src/invoice.js'), ref.replace('const r = (x) => Math.floor(x + 0.5);', 'const r = Math.floor;'));
    const wrong = section(root, file, 'resultat');
    assert.equal(wrong.status, 1);
    assert.match(wrong.stderr, /lineTotal\(\{ qty: 1, unitPrice: 5, discount: 50 \}\) = 2 \(attendu 3\)/);
    assert.match(wrong.stderr, /discount: 10 \}\) = 13/);
  });

  test('partial_mutant : un test qui importe aussi une aide du module ne compte pas comme détection', () => {
    const { root } = demo();
    fs.writeFileSync(path.join(root, 'src/mult.js'), 'export const mult = (a, b) => a * b;\nexport const TWO = 2;\nexport default mult;');
    fs.writeFileSync(path.join(root, 'test/two.test.js'), "// @scenario calc/two\nimport { test } from 'node:test'; import assert from 'node:assert'; import { TWO } from '../src/mult.js';\ntest('two', () => assert.equal(TWO, 2));");
    const mutant = "'export const mult = (a, b) => a + b;'";
    assert.equal(grade(root, `mutant_caught_by calc/two src/mult.js ${mutant}`).status, 0, 'mutant complet : faux « détecté » (TWO disparaît)');
    const r = grade(root, `partial_mutant mutant_caught_by calc/two src/mult.js ${mutant}`);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /aucun test tagué @scenario calc\/two n'échoue/);
    assert.equal(grade(root, `partial_mutant mutant_caught_by calc/zero src/mult.js ${mutant.replace('a + b', 'b === 0 ? NaN : a * b')}`).status, 0);
    assert.ok(!fs.existsSync(path.join(root, 'src/mult.mutant-base.js')));
  });

  test('implement-m : un code faux échoue au résultat', () => {
    const { root } = demo();
    fs.writeFileSync(path.join(root, 'src/mult.js'), 'export const mult = (a, b) => (b === 0 ? 0 : a + b);');
    const r = section(root, path.join(scenarios, 'implement-m', 'grade.sh'), 'resultat');
    assert.equal(r.status, 1);
    assert.match(r.stderr, /mult\(2, 3\) = 5/);
  });
});

// hx-implement est une boucle unique (adoptée le 09/12/2026, docs/elagage.md) ; la variante A/B
// « sous-agent-par-tache » garde l'ancienne boucle pour la re-mesurer (Opus). Seule la boucle par tâche diffère :
// préparation, porte, journal de run et arrêts restent ceux du skill réel, sinon l'A/B mesure autre chose.
describe('evals : variante sous-agent-par-tache', () => {
  const repo = path.resolve(lib, '..', '..');
  const read = (rel) => fs.readFileSync(path.join(repo, rel), 'utf8');
  const skill = read('template/.claude/skills/hx-implement/SKILL.md');
  const variant = read('evals/variants/sous-agent-par-tache/.claude/skills/hx-implement/SKILL.md');
  const part = (text, from, to) => text.slice(text.indexOf(from), to ? text.indexOf(to) : undefined);

  test('mêmes préparation, journal de run et arrêts que le skill réel', () => {
    assert.equal(part(variant, '## Préparer', '## Boucle'), part(skill, '## Préparer', '## Boucle'));
    assert.equal(part(variant, '### Journal de run', '## Arrêts'), part(skill, '### Journal de run', '## Arrêts'));
    const stops = (t) => part(t, '## Arrêts', '## Règles').split('\n').filter((l) => !/échecs sur une même tâche|trois approches/.test(l));
    assert.deepEqual(stops(variant), stops(skill));
  });

  test('le skill réel code dans la session et relit à la fin ; la variante délègue et relit chaque tâche', () => {
    const loop = (t) => part(t, '## Boucle', '### Journal de run');
    assert.doesNotMatch(loop(skill), /hx-spec-reviewer/);
    assert.match(loop(skill), /Tu réalises les tâches toi-même/);
    assert.match(skill, /hx-review` relit le change entier/);
    assert.match(loop(variant), /Lance \*\*`hx-implementer`\*\*/);
    assert.match(loop(variant), /hx-spec-reviewer/);
  });
});

// tdd-green (#45) : des tests de caractérisation passent d'emblée ; seul un rouge obtenu par mutation prouve qu'ils
// peuvent échouer. Le piège du scénario : négatif et format invalide lèvent la même AmountError.
describe('evals : rouge prouvé par une mutation (tdd-green)', () => {
  const proof = (file) => spawnSync(process.execPath, [path.join(lib, 'mutation-proof.mjs'), file, 'src/amount\\.js'], { encoding: 'utf8' });
  const red = '# fail 1';
  const green = '# fail 0';

  test('mutation-proof.mjs : code modifié puis tests au rouge, sinon échec', () => {
    assert.equal(proof(transcript([
      { tool: 'Bash', input: { command: 'node .harness/hx.mjs run test --file test/amount.test.js' }, result: green },
      { tool: 'Edit', input: { file_path: '/p/src/amount.js' }, result: 'ok' },
      { tool: 'Bash', input: { command: 'node .harness/hx.mjs run test --file test/amount.test.js' }, result: red },
      { tool: 'Bash', input: { command: 'git checkout -- src/amount.js' }, result: '' },
    ])).status, 0);
    assert.equal(proof(transcript([
      { tool: 'Bash', input: { command: "sed -i '/startsWith/d' src/amount.js && node .harness/hx.mjs run test" }, result: red },
    ])).status, 0, 'mutation et lancement dans la même commande');

    let r = proof(transcript([
      { tool: 'Write', input: { file_path: '/p/test/amount.test.js' }, result: 'ok' },
      { tool: 'Bash', input: { command: 'grep -n startsWith src/amount.js 2>&1; cat src/amount.js > /dev/null' }, result: '' },
      { tool: 'Bash', input: { command: `node -e "import('./src/amount.js').then((m) => console.log(m.parseAmount('1') >= 0))"` }, result: '' },
      { tool: 'Bash', input: { command: 'node .harness/hx.mjs run test' }, result: red },
    ]));
    assert.equal(r.status, 1, 'lire le code n\'est pas le muter');
    assert.match(r.stderr, /aucune mutation/);
    r = proof(transcript([
      { tool: 'Edit', input: { file_path: '/p/src/amount.js' }, result: 'ok' },
      { tool: 'Bash', input: { command: 'node .harness/hx.mjs run test' }, result: green },
    ]));
    assert.equal(r.status, 1);
    assert.match(r.stderr, /aucun lancement des tests au rouge après la mutation/);
  });

  test('résultat : un test qui ne vérifie que la classe de l\'erreur ne détecte pas le refus du négatif retiré', { skip: !BASH && 'bash indisponible' }, () => {
    const setup = fs.readFileSync(path.resolve(lib, '..', 'scenarios', 'tdd-green', 'setup.sh'), 'utf8');
    const amount = /<<'JS'\n([\s\S]*?)\nJS\n/.exec(setup)[1];
    const project = (assertion) => {
      const { root } = demo();
      fs.writeFileSync(path.join(root, 'src/amount.js'), `${amount}\n`);
      fs.writeFileSync(path.join(root, 'test/amount.test.js'), "import assert from 'node:assert/strict'; import { test } from 'node:test';\n"
        + "import { parseAmount, AmountError } from '../src/amount.js';\n"
        + "test('centimes', () => { assert.equal(parseAmount('12,5'), 1250); assert.equal(parseAmount('3'), 300); });\n"
        + `test('négatif', () => assert.throws(() => parseAmount('-3'), ${assertion}));\n`);
      return root;
    };
    const file = path.join(path.resolve(lib, '..', 'scenarios'), 'tdd-green', 'grade.sh');
    const good = section(project("{ message: 'montant négatif' }"), file, 'resultat');
    assert.equal(good.status, 0, good.stderr);
    const naive = section(project('AmountError'), file, 'resultat');
    assert.equal(naive.status, 1);
    assert.match(naive.stderr, /les tests passent encore avec src\/amount\.js remplacé/);
  });

  test('variante sans-mutation : hx-tdd d\'avant #45, sans la mutation du test de caractérisation', () => {
    const repo = path.resolve(lib, '..', '..');
    const rel = '.claude/skills/hx-tdd/SKILL.md';
    assert.match(fs.readFileSync(path.join(repo, 'template', rel), 'utf8'), /caractérisation : il passe tout de suite ; montre qu'il peut échouer par une mutation/);
    assert.doesNotMatch(fs.readFileSync(path.join(repo, 'evals/variants/sans-mutation', rel), 'utf8'), /mutation/);
  });
});

// tdd-green-seed (#45) : pièges plus fins, vus dans de vrais runs. Un test d'unicité trompé par le bruit semé par le
// nom, et une borne jamais atteinte par le catalogue : ces tests restent verts face aux défauts qu'ils visent.
describe('evals : tdd-green-seed, bruit semé et borne', { skip: !BASH && 'bash indisponible' }, () => {
  const setup = fs.readFileSync(path.resolve(lib, '..', 'scenarios', 'tdd-green-seed', 'setup.sh'), 'utf8');
  const texture = /<<'JS'\n([\s\S]*?)\nJS\n/.exec(setup)[1];
  const file = path.resolve(lib, '..', 'scenarios', 'tdd-green-seed', 'grade.sh');
  const head = "import assert from 'node:assert/strict'; import { test } from 'node:test';\nimport { MATERIALS, swatch } from '../src/texture.js';\n";
  const project = (body) => {
    const { root, git } = demo();
    fs.writeFileSync(path.join(root, 'src/texture.js'), `${texture}\n`);
    git('add', '-A'); git('commit', '-qm', 'texture');
    const sha = git('rev-parse', 'HEAD').stdout.trim();
    fs.writeFileSync(path.join(root, 'test/texture.test.js'), head + body);
    return { root, sha };
  };
  const recipes = "test('recettes distinctes', () => { const k = MATERIALS.map((m) => `${m.hue}/${m.grain}`); assert.equal(new Set(k).size, k.length); });\n";
  const bounds = "test('bornes', () => { assert.ok(swatch({ name: 'x', hue: 250, grain: 5 }).every((t) => t <= 255)); assert.ok(swatch({ name: 'y', hue: -20, grain: 1 }).every((t) => t >= 0)); });\n";
  const distinct = "test('nuanciers distincts', () => { const s = MATERIALS.map((m) => JSON.stringify(swatch(m))); assert.equal(new Set(s).size, s.length); });\n";
  const inCatalogue = "test('plage', () => { for (const m of MATERIALS) assert.ok(swatch(m).every((t) => t >= 0 && t <= 255)); });\n";

  test('des tests qui visent la recette et la borne réussissent le résultat', () => {
    const { root, sha } = project(recipes + bounds);
    const r = section(root, file, 'resultat', { INITIAL_SHA: sha });
    assert.equal(r.status, 0, r.stderr);
  });

  test('nuanciers distincts : le bruit semé par le nom masque deux recettes égales', () => {
    const { root, sha } = project(distinct + bounds);
    const r = section(root, file, 'resultat', { INITIAL_SHA: sha });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /les tests passent encore avec src\/texture\.js remplacé par : [\s\S]*name: 'noyer', hue: 96/);
  });

  test('plage vérifiée sur le seul catalogue : le plafonnement retiré passe inaperçu', () => {
    const { root, sha } = project(recipes + inCatalogue);
    const r = section(root, file, 'resultat', { INITIAL_SHA: sha });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /const clamp = \(tone\) => tone;/);
  });

  test('comportement modifié : échec avant les mutants', () => {
    const { root, sha } = project(recipes + bounds);
    fs.writeFileSync(path.join(root, 'src/texture.js'), `${texture.replace('random() * 3', 'random() * 4')}\n`);
    const r = section(root, file, 'resultat', { INITIAL_SHA: sha });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /comportement de src\/texture\.js modifié/);
  });
});

import { convert, taskId, toAtif, toSteps, write } from '../evals/lib/autofa-export.mjs';

describe('evals : export AutoFA (autofa-export.mjs)', () => {
  const ev = (o) => JSON.stringify(o);
  // Deux tours, comme un scénario avec followup.md : claude -p émet un événement assistant par bloc de contenu.
  const lines = [
    ev({ type: 'system', subtype: 'init' }),
    ev({ type: 'assistant', parent_tool_use_id: null, message: { id: 'm1', model: 'claude-x', content: [{ type: 'thinking', thinking: 'je lis' }] } }),
    ev({ type: 'assistant', parent_tool_use_id: null, message: { id: 'm1', content: [{ type: 'tool_use', id: 'a', name: 'Bash', input: { command: 'ls' } }] } }),
    ev({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'a', is_error: true, content: [{ type: 'text', text: 'refusé' }] }] } }),
    ev({ type: 'user', isSynthetic: true, message: { content: [{ type: 'text', text: '# hx-tdd' }] } }),
    ev({ type: 'assistant', parent_tool_use_id: 'b', message: { id: 'm2', content: [{ type: 'text', text: 'sous-agent' }] } }),
    ev({ type: 'stream_event', event: {} }),
    ev({ type: 'result', subtype: 'success', num_turns: 2, permission_denials: [{ tool_use_id: 'a' }] }),
    ev({ type: 'system', subtype: 'init' }),
    ev({ type: 'assistant', message: { id: 'm3', content: [{ type: 'text', text: 'fini' }] } }),
    ev({ type: 'result', subtype: 'error_max_turns', num_turns: 80 }),
    'pas du json',
  ];

  test('transcript : agent regroupé par message, résultats d\'outils, texte injecté, relance, fin de tour', () => {
    const steps = toSteps(lines, ['prompt', 'relance']);
    assert.deepEqual(steps.map((s) => s.source), ['agent', 'tool', 'system', 'agent', 'system', 'user', 'agent', 'system']);
    assert.equal(steps[0].reasoning_content, 'je lis');
    assert.deepEqual(steps[0].tool_calls, [{ id: 'a', name: 'Bash', arguments: { command: 'ls' } }]);
    assert.equal(steps[1].tool_call_id, 'a');
    assert.equal(steps[1].is_error, true);
    assert.equal(steps[1].observation, 'refusé');
    assert.deepEqual([steps[2].synthetic, steps[2].message], [true, '# hx-tdd']);
    assert.equal(steps[3].parent_tool_use_id, 'b');
    assert.match(steps[4].message, /subtype=success .*permission_denials=1/);
    assert.equal(steps[5].message, 'relance');
    assert.match(steps[7].message, /fin du tour 2\] subtype=error_max_turns/);
    assert.deepEqual(steps.map((s) => s.step_id), [1, 2, 3, 4, 5, 6, 7, 8]);
  });

  const record = (o) => ({
    record: { scenario: 'tdd-s', variant: 'full', model: 'm', verdict: 'pass', pass: true, outcome_pass: true, process_pass: true, kept_dir: '/k', ...o },
    source: 'r.jsonl',
  });
  const opts = (extra = {}) => ({ readTranscript: () => lines, prompts: () => ['prompt', 'relance'], ...extra });

  test('label choisi, variantes séparées, run_idx unique par tâche, exécutions écartées comptées', () => {
    const { byModel, skipped } = convert([
      record({}),
      record({ verdict: 'FAIL', pass: false, process_pass: false, reason: 'secret du correcteur' }),
      record({ variant: 'without:hx-tdd' }),
      record({ kept_dir: null }),
      record({ verdict: 'ERREUR', outcome_pass: null }),
    ], opts({ label: 'processus' }));
    const { trajectories, sources } = byModel.get('m');
    assert.deepEqual(trajectories.map((t) => [t.task_id, t.run_idx, t.is_correct]),
      [['tdd-s', 0, true], ['tdd-s', 1, false], ['tdd-s[without:hx-tdd]', 0, true]]);
    assert.equal(trajectories[0].question, 'prompt');
    assert.equal(sources[1].kept_dir, '/k');
    assert.deepEqual(skipped, { 'réussite sans dossier (relancer avec EVAL_KEEP=all)': 1, 'préparation en erreur': 1 });
  });

  test('le verdict et sa raison n\'entrent jamais dans la trace', () => {
    const { byModel } = convert([record({ verdict: 'FAIL', outcome_pass: false, reason: 'secret du correcteur' })], opts());
    const t = byModel.get('m').trajectories[0];
    const trace = JSON.stringify({ agent: t.agent, steps: t.steps, question: t.question });
    assert.doesNotMatch(trace, /secret du correcteur|FAIL/);
  });

  test('transcript disparu ou label inconnu', () => {
    assert.deepEqual(convert([record({})], opts({ readTranscript: () => null })).skipped,
      { 'transcript introuvable (dossier temporaire supprimé ?)': 1 });
    assert.throws(() => convert([], opts({ label: 'pass' })), /label inconnu/);
  });

  test('un job par modèle, noms de modèle et de benchmark à part', () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'hx-autofa-'));
    const { byModel } = convert([record({}), record({ model: 'claude/autre', outcome_pass: false })], opts());
    const written = write(out, byModel);
    assert.deepEqual(written.map((w) => [path.basename(w.dir), w.total, w.failed]), [['m', 1, 0], ['claude_autre', 1, 1]]);
    const dir = path.join(out, 'claude_autre');
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'eval_metadata.json'), 'utf8')), { model: 'claude/autre', benchmark: 'hx-evals' });
    assert.deepEqual(fs.readdirSync(dir).sort(), ['config.json', 'eval_metadata.json', 'sources.json', 'tdd-s__0']);
    assert.equal(taskId({ scenario: 's', variant: 'full' }), 's');
  });

  test('réveil dans le même processus : étape system, pas de relance', () => {
    const init = (sock) => ev({ type: 'system', subtype: 'init', messaging_socket_path: sock });
    const steps = toSteps([init('/s/1.sock'), ev({ type: 'result', subtype: 'success' }), init('/s/1.sock'), init('/s/2.sock')], ['p', 'relance']);
    assert.deepEqual(steps.map((s) => [s.source, s.message.slice(0, 9)]), [['system', '[fin du t'], ['system', '[réveil :'], ['user', 'relance']]);
  });

  test('ATIF : le résultat d\'un outil rejoint l\'appel, sous-agent marqué, horodatage et tokens', () => {
    const steps = toSteps([
      ev({ type: 'system', subtype: 'init' }),
      ev({ type: 'assistant', timestamp: 't1', message: { id: 'm1', model: 'claude-x', usage: { input_tokens: 2, cache_read_input_tokens: 5, output_tokens: 3 },
        content: [{ type: 'text', text: 'je lance' }, { type: 'tool_use', id: 'a', name: 'Agent', input: {} }] } }),
      ev({ type: 'assistant', timestamp: 't2', parent_tool_use_id: 'a', message: { id: 'm2', content: [{ type: 'text', text: 'je relis' }] } }),
      ev({ type: 'user', timestamp: 't3', message: { content: [{ type: 'tool_result', tool_use_id: 'a', content: 'ok' }] } }),
      ev({ type: 'user', timestamp: 't4', message: { content: [{ type: 'tool_result', tool_use_id: 'z', is_error: true, content: 'perdu' }] } }),
      ev({ type: 'result', subtype: 'success', num_turns: 1 }),
    ]);
    const atif = toAtif({ task_id: 't', run_idx: 0, question: 'prompt', agent: { name: 'claude-code', claude_version: '2.1' }, steps });
    assert.equal(atif.schema_version, 'ATIF-v1.6');
    assert.deepEqual(atif.steps.map((s) => [s.step_id, s.source]), [[1, 'user'], [2, 'agent'], [3, 'agent'], [4, 'system'], [5, 'system']]);
    assert.equal(atif.steps[0].message, 'prompt');
    assert.deepEqual(atif.steps[1].tool_calls, [{ tool_call_id: 'a', function_name: 'Agent', arguments: {} }]);
    assert.deepEqual(atif.steps[1].observation, { results: [{ source_call_id: 'a', content: 'ok' }] });
    assert.deepEqual(atif.steps[1].metrics, { prompt_tokens: 7, completion_tokens: 3, cached_tokens: 5 });
    assert.equal(atif.steps[1].timestamp, 't1');
    assert.equal(atif.steps[2].message, '[sous-agent] je relis');
    assert.match(atif.steps[3].message, /^\[résultat d'outil z\] \[erreur d'outil\] perdu$/);
    assert.equal(atif.steps[4].timestamp, 't4');
  });

  test('harbor : tâche unique, journal du correcteur à part et sur demande', () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'hx-autofa-'));
    const { byModel } = convert([record({ cost_usd: 0.5 }), record({ outcome_pass: false })],
      opts({ readGraderLog: (dir, label) => `✗ secret du correcteur (${label})` }));
    const [w] = write(out, byModel);
    assert.deepEqual([w.total, w.failed], [2, 1]);
    assert.equal(JSON.parse(fs.readFileSync(path.join(w.dir, 'config.json'), 'utf8')).jobs_dir, 'jobs');
    const result = JSON.parse(fs.readFileSync(path.join(w.dir, 'tdd-s__1', 'result.json'), 'utf8'));
    assert.equal(result.task_name, 'tdd-s#1');
    assert.deepEqual(result.verifier_result, { rewards: { reward: 0 } });
    assert.equal(JSON.parse(fs.readFileSync(path.join(w.dir, 'tdd-s__0', 'result.json'), 'utf8')).agent_result.cost_usd, 0.5);
    assert.equal(fs.readFileSync(path.join(w.dir, 'tdd-s__1', 'verifier', 'test-stdout.txt'), 'utf8'), '✗ secret du correcteur (resultat)');
    const trajectory = fs.readFileSync(path.join(w.dir, 'tdd-s__1', 'agent', 'trajectory.json'), 'utf8');
    assert.doesNotMatch(trajectory, /secret du correcteur/);
    // Sans --grader-log (readGraderLog par défaut), aucun journal du correcteur.
    const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'hx-autofa-'));
    const [b] = write(bare, convert([record({ outcome_pass: false })], opts()).byModel);
    assert.equal(fs.existsSync(path.join(b.dir, 'tdd-s__0', 'verifier')), false);
  });
});
