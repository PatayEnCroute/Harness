// Lint statique du template : standard Agent Skills, budgets de contexte, cohérence des références, sécurité.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const template = path.resolve(here, '..', 'template');
const claude = path.join(template, '.claude');

const read = (file) => fs.readFileSync(file, 'utf8');
const dirs = (dir) => fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
const files = (dir, ext) => fs.readdirSync(dir).filter((f) => f.endsWith(ext));

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

// Frontmatter YAML minimal : clés de premier niveau, valeurs scalaires ou listes « - x ».
function frontmatter(text) {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  assert.ok(m, 'frontmatter absent');
  const data = {};
  let key = null;
  for (const line of m[1].split('\n')) {
    const kv = /^([\w-]+):\s*(.*)$/.exec(line);
    const item = /^\s+-\s+(.*)$/.exec(line);
    if (kv) {
      key = kv[1];
      data[key] = kv[2] === '' ? [] : kv[2].replace(/^["']|["']$/g, '');
    } else if (item && Array.isArray(data[key])) {
      data[key].push(item[1].replace(/^["']|["']$/g, ''));
    }
  }
  return { data, body: text.slice(m[0].length) };
}

const skills = dirs(path.join(claude, 'skills'));
const agents = files(path.join(claude, 'agents'), '.md').map((f) => f.replace(/\.md$/, ''));

describe('skills (standard Agent Skills)', () => {
  for (const name of skills) {
    test(name, () => {
      const { data, body } = frontmatter(read(path.join(claude, 'skills', name, 'SKILL.md')));
      assert.equal(data.name, name, 'name = nom du dossier');
      assert.match(name, /^[a-z0-9]+(-[a-z0-9]+)*$/, 'name en minuscules et tirets');
      assert.ok(data.description && data.description.length <= 1024, 'description présente, ≤ 1024 caractères');
      assert.match(data.description, /À (utiliser|lancer)/, 'la description dit quand l\'utiliser');
      assert.ok(body.split('\n').length < 500, 'corps < 500 lignes');
      // YAML strict : OpenCode, Codex et Antigravity lisent ce fichier avec un vrai parseur, moins tolérant que Claude Code.
      const head = /^---\n([\s\S]*?)\n---\n/.exec(read(path.join(claude, 'skills', name, 'SKILL.md')))[1];
      assert.doesNotMatch(head, /^[\w-]+: (?!["'[{|>]).*(: | #)/m, 'valeur avec « : » ou « # » entre guillemets');
    });
  }
});

describe('agents', () => {
  for (const name of agents) {
    test(name, () => {
      const { data } = frontmatter(read(path.join(claude, 'agents', `${name}.md`)));
      assert.equal(data.name, name, 'name = nom du fichier');
      assert.ok(data.description, 'description présente');
      assert.ok(data.tools, 'outils explicites');
      const readOnly = /lecture seule/.test(data.description) || /reviewer|explorer|architect|verifier/.test(name);
      if (readOnly) assert.doesNotMatch(data.tools, /\b(Edit|Write)\b/, 'agent en lecture seule sans Edit ni Write');
    });
  }
});

describe('rules', () => {
  for (const file of files(path.join(claude, 'rules'), '.md')) {
    test(file, () => {
      const { data, body } = frontmatter(read(path.join(claude, 'rules', file)));
      assert.ok(Array.isArray(data.paths) && data.paths.length > 0, 'paths: ciblage par chemin');
      assert.ok(body.split('\n').length <= 60, 'rule courte (≤ 60 lignes)');
    });
  }
});

describe('cohérence et budgets', () => {
  test('CLAUDE.md ≤ 100 lignes et importe la carte du projet', () => {
    const text = read(path.join(template, 'CLAUDE.md'));
    assert.ok(text.split('\n').length <= 100);
    assert.match(text, /^@\.harness\/project\.md$/m);
  });

  test('chaque hx-* cité existe comme skill ou agent', () => {
    const known = new Set([...skills, ...agents]);
    const cited = new Set();
    for (const file of walk(template).filter((f) => f.endsWith('.md'))) {
      for (const m of read(file).matchAll(/\bhx-[a-z]+(?:-[a-z]+)*/g)) cited.add(m[0]);
    }
    const ignored = new Set(['hx-check', 'hx-todo']);
    const missing = [...cited].filter((n) => !known.has(n) && !ignored.has(n));
    assert.deepEqual(missing, []);
  });

  test('CLAUDE.md ne recopie pas les critères de piste de hx-triage (une seule source, pas de dérive)', () => {
    assert.doesNotMatch(read(path.join(template, 'CLAUDE.md')), /\| Quand \|/);
    assert.match(read(path.join(claude, 'skills', 'hx-triage', 'SKILL.md')), /\| Piste \| Critères \|/);
  });

  test('hx-setup et arch-rules.md donnent le même seuil pour configurer arch', () => {
    const setup = path.join(claude, 'skills', 'hx-setup');
    for (const file of [path.join(setup, 'SKILL.md'), path.join(setup, 'references', 'arch-rules.md')]) {
      assert.match(read(file), /au moins trois features dont les frontières comptent/, path.basename(file));
    }
  });

  test('hx-review et hx-security-reviewer citent la CI parmi les déclencheurs sécurité', () => {
    assert.match(read(path.join(claude, 'skills', 'hx-review', 'SKILL.md')), /hx-security-reviewer`, si le diff touche [^\n]*la CI/);
    assert.match(frontmatter(read(path.join(claude, 'agents', 'hx-security-reviewer.md'))).data.description, /la CI/);
  });

  test('livraison automatique : hx confidence décide, hx-ship la refuse sans lui, la PR est relue en commentaire', () => {
    const review = read(path.join(claude, 'skills', 'hx-review', 'SKILL.md'));
    // Les compteurs de revue viennent de hx review-record (journal review.jsonl) ; seules les hypothèses restent écrites à la main.
    assert.match(review, /`node \.harness\/hx\.mjs review-record <change>`/);
    assert.match(review, /`x-run-assumptions: <n>`/);
    for (const outcome of ['corrigé', 'appliqué', 'proposé', 'reporté', 'écarté']) assert.ok(review.includes(`\`${outcome}\``), outcome);
    assert.doesNotMatch(review, /`x-review-(minors|deferred|unreviewed|rounds|confirmed|discarded): <n>`/, 'compteur de revue tenu à la main');
    assert.match(review, /`node \.harness\/hx\.mjs confidence <change>`/);
    assert.match(review, /\*\*Sortie 0\*\* \(livraison automatique\) : enchaîne `\/hx-ship <change>`/);
    const loop = review.slice(review.indexOf('## Boucle de correction'), review.indexOf("## Revue d'une PR"));
    assert.match(loop, /`Suite : corriger`/);
    assert.match(loop, /sous-agents neufs, sur le seul diff depuis le dernier commit relu/);
    assert.match(loop, /`ship\.max_rounds`/);
    const pr = review.slice(review.indexOf("## Revue d'une PR"));
    assert.match(pr, /`gh pr comment <numéro> --body-file <fichier>`/);
    for (const section of ['### Constats sur la PR', '### À confirmer par le relecteur', '### Historique du run']) assert.ok(pr.includes(section), section);
    assert.match(pr, /Ne remplace pas l'approbation humaine/);
    const ship = read(path.join(claude, 'skills', 'hx-ship', 'SKILL.md'));
    assert.equal(frontmatter(ship).data['disable-model-invocation'], undefined, 'hx-review doit pouvoir le lancer');
    assert.match(ship, /hook `PreToolUse` le refuse si `hx confidence` ne l'autorise pas/);
    assert.match(ship, /`gh pr create --draft`/);
    assert.match(ship, /`hx-review --pr <numéro>`/);
    assert.match(ship, /Tu ne merges jamais/);
    assert.equal(JSON.parse(read(path.join(template, '.harness', 'config.json'))).ship.auto, false, 'désactivée par défaut');
  });

  test('steward : règles lues par PR Steward et /ship, alignées sur hx-ship et hx-review', () => {
    // Chemin imposé par Claude Code : PR Steward et la surveillance de /ship ou /steward ne lisent que ce fichier.
    const steward = read(path.join(claude, 'skills', 'steward', 'SKILL.md'));
    const { data } = frontmatter(steward);
    assert.equal(data['user-invocable'], 'false');
    assert.equal(data['disable-model-invocation'], 'true');
    const ship = read(path.join(claude, 'skills', 'hx-ship', 'SKILL.md'));
    for (const step of ['`git revert --no-edit <commit d\'archive>`', '`node .harness/hx.mjs openspec archive <change> -y`', '`<change> : archive OpenSpec`']) {
      assert.ok(ship.includes(step) && steward.includes(step), step);
    }
    const header = /^## (Revue automatique) · <change>$/m.exec(read(path.join(claude, 'skills', 'hx-review', 'SKILL.md')))[1];
    assert.ok(steward.includes(`\`## ${header} · <change>\``), 'reconnaît le commentaire de hx-review --pr');
    assert.match(steward, /`node \.harness\/hx\.mjs check` vert avant chaque push/);
    assert.match(steward, /Passer une PR brouillon en prête[^\n]*Merger, rebaser ou forcer un push/);
  });

  test('Desktop : rien à taper, choix cliquables aux arrêts, un change par session', () => {
    const md = read(path.join(template, 'CLAUDE.md'));
    assert.match(md, /## Desktop : l'utilisateur n'a rien à taper/);
    assert.match(md, /ne lui donne jamais une commande shell/);
    const triage = read(path.join(claude, 'skills', 'hx-triage', 'SKILL.md'));
    assert.match(triage, /\*\*choix cliquable\*\* \(outil AskUserQuestion, en-tête `Porte`\)/);
    assert.match(triage, /`git rev-parse --git-dir` et `git rev-parse --git-common-dir` diffèrent/);
    assert.match(triage, /\*\*entre toi-même dans le worktree\*\* : outil `EnterWorktree` avec `path`/);
    assert.match(triage, /Pas de nouvelle session à ouvrir/);
    assert.match(md, /`hx worktree <change>` suivi de l'outil `EnterWorktree`/);
    const header = /export const SHIP_HEADER = '([^']+)'/.exec(read(path.join(template, '.harness', 'hooks.mjs')))[1];
    assert.match(read(path.join(claude, 'skills', 'hx-review', 'SKILL.md')), new RegExp(`en-tête exactement \`${header}\``));
    const post = JSON.parse(read(path.join(claude, 'settings.json'))).hooks.PostToolUse[0].matcher.split('|');
    assert.ok(post.includes('AskUserQuestion'), 'PostToolUse lit la réponse à la question de livraison');
    const update = read(path.join(claude, 'skills', 'hx-update', 'SKILL.md'));
    const copier = /COPIER_VERSION = '([^']+)'/.exec(read(path.resolve(template, '..', 'bin', 'harness.mjs')))[1];
    assert.ok(update.includes(`uvx copier@${copier} update --trust --defaults`), 'même version de Copier que le lanceur');
  });

  test('porte de cadrage : hx-triage fait contester le cadrage par hx-architect, qui sait le relire', () => {
    const triage = read(path.join(claude, 'skills', 'hx-triage', 'SKILL.md'));
    const gate = triage.slice(triage.indexOf('## Porte de cadrage'));
    assert.match(gate, /Contre-relecture[^\n]*`hx-architect` en \*\*relecteur\*\*/);
    assert.match(gate, /openspec validate <change> --strict/);
    assert.match(gate, /décisions retirées[^\n]*signal qui la ferait revenir/);
    const architect = read(path.join(claude, 'agents', 'hx-architect.md'));
    assert.match(architect, /## Relecture d'un change/);
    for (const verdict of ['garder', 'simplifier', 'retirer', 'changer']) assert.match(architect, new RegExp(verdict), verdict);
    assert.match(frontmatter(architect).data.description, /porte de cadrage/);
  });

  test('hx-security-audit : hors workflow, lecture seule, réussi sans constat, constat seulement avec preuve', () => {
    const dir = path.join(claude, 'skills', 'hx-security-audit');
    const { data, body } = frontmatter(read(path.join(dir, 'SKILL.md')));
    assert.equal(data['disable-model-invocation'], 'true', 'lancé à la demande, jamais par le workflow');
    assert.match(body, /« Aucun constat » est un résultat valide/);
    assert.match(body, /Pas de preuve, pas de constat/);
    assert.match(body, /\*\*Lecture seule\*\*/);
    assert.match(body, /version installée est dans la plage affectée/);
    assert.match(body, /### Couverture/);
    assert.ok(fs.existsSync(path.join(dir, 'references', 'sql-sinks.md')), 'référence des sinks SQL');
  });

  test('hx-explain : hors workflow, lecture seule, trois modes, bilan honnête, glossaire partagé', () => {
    const dir = path.join(claude, 'skills', 'hx-explain');
    const { data, body } = frontmatter(read(path.join(dir, 'SKILL.md')));
    assert.equal(data['disable-model-invocation'], 'true', 'lancé à la demande, jamais par le workflow');
    for (const mode of ['## Mode Décision', '## Mode Bilan', '## Mode Notion']) assert.ok(body.includes(mode), mode);
    assert.match(body, /## Lecture seule/);
    assert.match(body, /n'en invente pas/);
    assert.match(body, /« Rien à redire » est un résultat valide/);
    assert.ok(fs.existsSync(path.join(dir, 'references', 'glossaire.md')), 'glossaire des termes du harness');
  });

  test('les relecteurs rendent leurs constats au même format, que hx-review consolide', () => {
    for (const name of agents.filter((n) => n.endsWith('-reviewer'))) {
      assert.match(read(path.join(claude, 'agents', `${name}.md`)), /`\[bloquant\|important\|mineur\] chemin:ligne — /, name);
    }
  });

  test('settings.json : JSON valide, hooks vers des fichiers du template', () => {
    const settings = JSON.parse(read(path.join(claude, 'settings.json')));
    const commands = Object.values(settings.hooks).flat().flatMap((h) => h.hooks.map((x) => x.command));
    assert.ok(commands.length >= 4);
    for (const command of commands) {
      const m = /\$CLAUDE_PROJECT_DIR\/([^"]+)"/.exec(command);
      assert.ok(m && fs.existsSync(path.join(template, m[1])), command);
    }
  });

  test('settings.json : les fichiers gérés par Copier (outils du harness) ne sont jamais édités par Claude', () => {
    const { deny } = JSON.parse(read(path.join(claude, 'settings.json'))).permissions;
    for (const file of ['hx.mjs', 'hooks.mjs', 'versions.json']) {
      assert.ok(deny.includes(`Edit(/.harness/${file})`), file);
      assert.ok(fs.existsSync(path.join(template, '.harness', file.replace('versions.json', 'versions.json.jinja'))), `${file} existe dans le template`);
    }
  });

  test('settings.json : git local sans confirmation pendant un run (commit par tâche, diff des relecteurs), le reste au mode de permission', () => {
    const { allow, ask } = JSON.parse(read(path.join(claude, 'settings.json'))).permissions;
    assert.equal(ask, undefined, 'aucune règle ask : elle interromprait aussi le mode Auto');
    for (const command of ['git add *', 'git commit *', 'git diff', 'git diff *', 'git status', 'git status *']) {
      assert.ok(allow.includes(`Bash(${command})`), command);
    }
    assert.deepEqual(allow.filter((rule) => /git (push|reset|rebase|checkout|clean|rm|bisect|worktree remove)|gh issue/.test(rule)), []);
  });

  test('hx-dream : hors workflow, aucune invention, plan validé avant écriture, fichiers du template et specs intouchés', () => {
    const { data, body } = frontmatter(read(path.join(claude, 'skills', 'hx-dream', 'SKILL.md')));
    assert.equal(data['disable-model-invocation'], 'true', 'lancé à la demande, jamais par le workflow');
    for (const phase of ['Endormissement', 'Sommeil lent', 'Homéostasie', 'Consolidation', 'Sommeil paradoxal', 'Réveil']) assert.match(body, new RegExp(`### \\d\\. ${phase}`), phase);
    assert.match(body, /\*\*Pas de fabulation\.\*\*/);
    assert.match(body, /« Rien à condenser » est un résultat valide/);
    assert.match(body, /attends une validation explicite/);
    assert.match(body, /`docs\/adr\/`, `openspec\/specs\/` .*\*\*jamais modifiés\*\*/);
    assert.match(body, /Fichiers du template .*\*\*jamais modifiés\*\*/);
  });

  test('settings.json : chaque commande citée par un prompt est autorisée, ou laissée exprès au mode de permission', () => {
    const { allow } = JSON.parse(read(path.join(claude, 'settings.json'))).permissions;
    // Sémantique de Claude Code : « X * » couvre « X » suivi d'arguments, pas « X » seul.
    const matcher = (rule) => new RegExp(`^${rule.slice(5, -1).replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/ \*$/, ' .+').replace(/\*/g, '.*')}$`);
    const allowed = allow.filter((r) => r.startsWith('Bash(')).map(matcher);
    // Effet hors du dépôt local ou perte possible : en mode Auto, le classifieur de Claude Code en décide.
    const leftToMode = [/^git push( |$)/, /^git rm /, /^git worktree remove /, /^gh issue create /];
    // Mentions qui ne sont pas des commandes à lancer telles quelles.
    const notCommands = new Set([
      'git bisect', // la technique, pas une commande
      'git grep', // toujours lancé avec un motif (« git grep * »)
      'git -C <worktree> commit', // cadrage en L, utilisateur présent : « git -C * commit * » couvrirait aussi un push
    ]);
    const prompts = [path.join(template, 'CLAUDE.md'), ...walk(claude).filter((f) => f.endsWith('.md'))];
    const cited = prompts.flatMap((file) => [...read(file).matchAll(/`([^`\n]+)`/g)].flatMap((m) => m[1].split('&&').map((c) => ({ file, command: c.trim() }))))
      .filter(({ command }) => /^(git|gh|openspec) \S|^node \.harness\/hx\.mjs \S/.test(command) && !notCommands.has(command));
    assert.ok(cited.length > 20, `commandes citées trouvées : ${cited.length}`);
    for (const { file, command } of cited) {
      assert.ok([...allowed, ...leftToMode].some((re) => re.test(command)), `${path.relative(template, file)} : « ${command} » n'est ni autorisée ni laissée au mode`);
    }
    for (const command of ['git push', 'git push -u origin feat', 'git rm x.md', 'git worktree remove --force x', 'git bisect run make test']) {
      assert.ok(!allowed.some((re) => re.test(command)), `${command} reste au mode de permission`);
    }
  });

  test('les budgets internes des hooks restent sous les délais de settings.json', async () => {
    const { LINT_FILE_TIMEOUT_MS, STOP_BUDGET_MS } = await import(pathToFileURL(path.join(template, '.harness', 'hooks.mjs')).href);
    const settings = JSON.parse(read(path.join(claude, 'settings.json')));
    const timeout = (event) => settings.hooks[event][0].hooks[0].timeout * 1000;
    assert.ok(LINT_FILE_TIMEOUT_MS < timeout('PostToolUse'), 'PostToolUse');
    assert.ok(STOP_BUDGET_MS < timeout('Stop'), 'Stop');
  });

  test('fichiers JSON du template valides', () => {
    for (const file of walk(template).filter((f) => f.endsWith('.json'))) JSON.parse(read(file));
  });

  test('aucun caractère Unicode invisible ou de contrôle bidirectionnel', () => {
    const hidden = /[​-‏‪-‮⁠-⁤⁦-⁩﻿]/;
    const offenders = walk(template).filter((f) => hidden.test(read(f)));
    assert.deepEqual(offenders, []);
  });
});

describe('CI : actions épinglées par SHA de commit', () => {
  const repo = path.resolve(here, '..');
  const shipped = path.join(template, '.github');
  const yamls = [path.join(repo, '.github'), shipped, path.join(template, '.harness', 'ci')]
    .flatMap((dir) => walk(dir))
    .filter((f) => /\.ya?ml(\.jinja)?$/.test(f));
  const pins = (file) => [...read(file).matchAll(/^\s*(?:-\s+)?uses:\s*(\S+)(.*)$/gm)].filter((m) => !m[1].startsWith('./'));

  for (const file of yamls) {
    test(path.relative(repo, file), () => {
      for (const [, ref, comment] of pins(file)) {
        assert.match(`${ref}${comment}`, /^[\w.-]+\/[\w.-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/, 'uses: owner/repo@<sha> # vX.Y.Z');
      }
    });
  }

  test('les workflows livrés épinglent les mêmes SHA que la CI du repo (seule celle-ci est vue par Dependabot)', async () => {
    const { CI, pins: pinsOf, shippedFiles, sync } = await import(pathToFileURL(path.join(repo, 'scripts', 'sync-pins.mjs')).href);
    const ci = pinsOf(read(CI));
    const files = shippedFiles();
    assert.ok(files.some((f) => f.endsWith('hx-check.yml.jinja')), 'hx-check.yml.jinja couvert');
    for (const file of files) {
      const { text, unknown } = sync(read(file), ci);
      assert.deepEqual(unknown, [], `${path.relative(repo, file)} : action absente de ci.yml`);
      assert.equal(text, read(file), `${path.relative(repo, file)} diverge de ci.yml : npm run sync-pins`);
    }
  });

  test('sync-pins réécrit SHA et version, garde le reste de la ligne', async () => {
    const { sync } = await import(pathToFileURL(path.join(repo, 'scripts', 'sync-pins.mjs')).href);
    const ci = new Map([['actions/setup-node', `${'b'.repeat(40)} # v7.2.0`]]);
    const before = `steps:\n      - uses: actions/setup-node@${'a'.repeat(40)} # v7.1.0\n        uses: ./.harness/ci/setup\n  - uses: actions/cache@${'c'.repeat(40)} # v1.0.0\n`;
    const { text, unknown } = sync(before, ci);
    assert.equal(text, before.replace(`${'a'.repeat(40)} # v7.1.0`, `${'b'.repeat(40)} # v7.2.0`));
    assert.deepEqual(unknown, ['actions/cache']);
  });

  test('sync-pins aligne les majeures citées en doc sur la CI, sans toucher aux actions hors CI', async () => {
    const { sync } = await import(pathToFileURL(path.join(repo, 'scripts', 'sync-pins.mjs')).href);
    const ci = new Map([['astral-sh/setup-uv', `${'b'.repeat(40)} # v10.4.2`]]);
    const { text } = sync('avec uv, `astral-sh/setup-uv@v7` ; Java : `actions/setup-java@v6`', ci);
    assert.equal(text, 'avec uv, `astral-sh/setup-uv@v10` ; Java : `actions/setup-java@v6`');
  });

  test('Dependabot met à jour les actions, dans le repo et dans les projets générés', () => {
    for (const file of [path.join(repo, '.github', 'dependabot.yml'), path.join(shipped, 'dependabot.yml')]) {
      assert.match(read(file), /package-ecosystem: github-actions/, file);
    }
  });
});
