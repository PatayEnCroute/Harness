// Export des exécutions d'evals vers AutoFA (github.com/NVIDIA/AutoFA), pour analyser leurs échecs.
// Usage : node evals/lib/autofa-export.mjs --out <dossier> [--label resultat|processus|complet] <résultats.jsonl>…
// Lit les lignes de evals/results/*.jsonl, suit kept_dir jusqu'au transcript stream-json de chaque exécution, et écrit
// un dossier par modèle : hx_parsed_trajectories.jsonl (format « parsed trajectory » d'AutoFA), eval_metadata.json
// (modèle, benchmark) et sources.json (d'où vient chaque trajectoire). AutoFA lit ce dossier comme une entrée locale.
// Le verdict choisi (--label) devient le label de l'exécution ; il n'entre jamais dans la trace : ni raison d'échec,
// ni journal de notation, pour que le juge et les détecteurs d'AutoFA ne lisent pas la réponse.
// Les exécutions réussies ne sont gardées que si la campagne a tourné avec EVAL_KEEP=all (evals/README.md).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const scenariosDir = path.resolve(here, '..', 'scenarios');
export const BENCHMARK = 'hx-evals';
const LABELS = { resultat: 'outcome_pass', processus: 'process_pass', complet: 'pass' };

// Texte d'un contenu de message Anthropic : chaîne, ou blocs dont on garde le texte (une image devient « [image] »).
function text(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return content == null ? '' : JSON.stringify(content);
  return content.map((b) => (b?.type === 'text' ? b.text ?? '' : b?.type === 'image' ? '[image]' : JSON.stringify(b))).join('\n');
}

// Prompts d'un scénario, dans l'ordre des tours de run.sh : prompt.md, puis followup.md, followup-2.md, followup-3.md.
export function scenarioPrompts(scenario, dir = scenariosDir) {
  return ['prompt.md', 'followup.md', 'followup-2.md', 'followup-3.md']
    .map((name) => path.join(dir, scenario, name))
    .filter((file) => fs.existsSync(file))
    .map((file) => fs.readFileSync(file, 'utf8').trim());
}

// Étapes AutoFA d'un transcript stream-json de claude -p (un ou plusieurs tours) :
// - assistant → étape « agent » (texte, réflexion, appels d'outils), regroupée par message : claude -p émet un
//   événement par bloc de contenu ;
// - tool_result → étape « tool », une par résultat, avec son erreur éventuelle (refus de permission compris) ;
// - début d'un tour après le premier → étape « user » avec le prompt de relance (followup) ;
// - texte injecté par Claude Code (corps d'un skill, isSynthetic) → étape « system » marquée synthetic ;
// - fin d'un tour → étape « system » qui dit comment il s'est arrêté (max_turns, erreur…).
// Les événements d'un sous-agent gardent parent_tool_use_id : l'appel Agent qui les a lancés.
export function toSteps(lines, prompts = []) {
  const steps = [];
  let turn = 0;
  let current = null;
  const push = (step) => { steps.push({ step_id: steps.length + 1, ...step }); return steps.at(-1); };
  for (const line of lines) {
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    if (!e || typeof e !== 'object') continue;
    if (e.type === 'system' && e.subtype === 'init') {
      turn += 1;
      current = null;
      if (turn > 1) push({ source: 'user', message: prompts[turn - 1] ?? `[relance ${turn}, prompt inconnu]` });
      continue;
    }
    if (e.type === 'assistant') {
      const msg = e.message ?? {};
      const parent = e.parent_tool_use_id ?? null;
      if (!current || !msg.id || current.message_id !== msg.id || current.parent_tool_use_id !== parent) {
        current = push({ source: 'agent', message_id: msg.id ?? null, parent_tool_use_id: parent, model_name: msg.model ?? '' });
      }
      for (const b of msg.content ?? []) {
        if (b?.type === 'text' && b.text) current.message = current.message ? `${current.message}\n${b.text}` : b.text;
        else if (b?.type === 'thinking' && b.thinking) {
          current.reasoning_content = current.reasoning_content ? `${current.reasoning_content}\n${b.thinking}` : b.thinking;
        } else if (b?.type === 'tool_use') {
          (current.tool_calls ??= []).push({ id: b.id, name: b.name, arguments: b.input ?? {} });
        }
      }
      continue;
    }
    if (e.type === 'user') {
      current = null;
      const content = e.message?.content;
      const blocks = Array.isArray(content) ? content : [{ type: 'text', text: text(content) }];
      for (const b of blocks) {
        if (b?.type === 'tool_result') {
          const observation = text(b.content);
          push({
            source: 'tool', tool_call_id: b.tool_use_id, is_error: Boolean(b.is_error),
            parent_tool_use_id: e.parent_tool_use_id ?? null, message: observation, observation,
          });
        } else if (b?.type === 'text' && b.text) {
          // isSynthetic : texte injecté par Claude Code (corps d'un skill lancé, rappel), pas un message de l'utilisateur.
          push({
            source: e.isSynthetic ? 'system' : 'user', ...(e.isSynthetic ? { synthetic: true } : {}),
            parent_tool_use_id: e.parent_tool_use_id ?? null, message: b.text,
          });
        }
      }
      continue;
    }
    if (e.type === 'result') {
      current = null;
      const parts = [`subtype=${e.subtype ?? '?'}`, `num_turns=${e.num_turns ?? '?'}`];
      if (e.is_error) parts.push('is_error=true');
      if (e.permission_denials?.length) parts.push(`permission_denials=${e.permission_denials.length}`);
      push({ source: 'system', message: `[fin du tour ${turn || 1}] ${parts.join(' ')}` });
    }
  }
  return steps;
}

// Tâche AutoFA d'une exécution : le scénario, suffixé de sa variante quand ce n'est pas le harness complet, pour que
// les exécutions avec et sans un skill ne se mélangent pas.
export function taskId(record) {
  return record.variant && record.variant !== 'full' ? `${record.scenario}[${record.variant}]` : record.scenario;
}

// Convertit des lignes de résultats en trajectoires AutoFA, groupées par modèle. Renvoie aussi les exécutions
// écartées et pourquoi. readTranscript et prompts sont injectables pour les tests.
export function convert(records, { label = 'resultat', readTranscript, prompts = scenarioPrompts } = {}) {
  const field = LABELS[label];
  if (!field) throw new Error(`label inconnu « ${label} » (resultat, processus, complet)`);
  const byModel = new Map();
  const skipped = {};
  const skip = (why) => { skipped[why] = (skipped[why] ?? 0) + 1; };
  const counters = new Map();
  for (const { record, source } of records) {
    if (record.verdict === 'ERREUR') { skip('préparation en erreur'); continue; }
    const correct = record[field];
    if (typeof correct !== 'boolean') { skip(`verdict « ${label} » absent`); continue; }
    if (!record.kept_dir) { skip(correct ? 'réussite sans dossier (relancer avec EVAL_KEEP=all)' : 'échec sans dossier'); continue; }
    const lines = readTranscript(record.kept_dir);
    if (!lines) { skip('transcript introuvable (dossier temporaire supprimé ?)'); continue; }
    const model = record.model || 'unknown';
    const task = taskId(record);
    const key = `${model}\0${task}`;
    const runIdx = counters.get(key) ?? 0;
    counters.set(key, runIdx + 1);
    const trajectory = {
      task_id: task,
      run_idx: runIdx,
      is_correct: correct,
      question: prompts(record.scenario)[0] ?? '',
      // Ce qui décrit l'agent évalué, jamais le verdict : AutoFA garde « agent » dans la trace lue par les détecteurs.
      agent: {
        name: 'claude-code', harness: 'PatayEnCroute/Harness', template_sha: record.sha ?? null, variant: record.variant ?? 'full',
        claude_version: record.claude_version ?? null, effort: record.effort ?? null, permission_mode: record.permission_mode ?? null,
      },
      schema_version: 'hx-evals-1',
      steps: toSteps(lines, prompts(record.scenario)),
    };
    if (!byModel.has(model)) byModel.set(model, { trajectories: [], sources: [] });
    const group = byModel.get(model);
    group.trajectories.push(trajectory);
    group.sources.push({
      task_id: task, run_idx: runIdx, results_file: source, date: record.date ?? null, run: record.run ?? null,
      kept_dir: record.kept_dir, verdict: record.verdict ?? null,
    });
  }
  return { byModel, skipped };
}

// Lignes du transcript d'une exécution conservée, ou null s'il n'existe plus.
function readKeptTranscript(dir) {
  const file = path.join(dir, 'transcript.jsonl');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : null;
}

const safeName = (s) => s.replace(/[^A-Za-z0-9._-]+/g, '_');

export function write(out, byModel) {
  const written = [];
  for (const [model, { trajectories, sources }] of byModel) {
    const dir = path.join(out, safeName(model));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'hx_parsed_trajectories.jsonl'), trajectories.map((t) => JSON.stringify(t)).join('\n') + '\n');
    fs.writeFileSync(path.join(dir, 'eval_metadata.json'), `${JSON.stringify({ model, benchmark: BENCHMARK }, null, 2)}\n`);
    fs.writeFileSync(path.join(dir, 'sources.json'), `${JSON.stringify(sources, null, 2)}\n`);
    written.push({ dir, model, total: trajectories.length, failed: trajectories.filter((t) => !t.is_correct).length });
  }
  return written;
}

function main(argv) {
  let out = '';
  let label = 'resultat';
  const files = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--out') out = argv[++i] ?? '';
    else if (argv[i] === '--label') label = argv[++i] ?? '';
    else if (argv[i].startsWith('-')) { console.error(`autofa-export : option inconnue ${argv[i]}`); return 2; }
    else files.push(argv[i]);
  }
  if (!out || !files.length) {
    console.error('Usage : node evals/lib/autofa-export.mjs --out <dossier> [--label resultat|processus|complet] <résultats.jsonl>…');
    return 2;
  }
  const records = files.flatMap((file) => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((line) => {
    try { return [{ record: JSON.parse(line), source: path.basename(file) }]; } catch { return []; }
  }));
  let result;
  try { result = convert(records, { label, readTranscript: readKeptTranscript }); } catch (err) { console.error(`autofa-export : ${err.message}`); return 2; }
  const written = write(out, result.byModel);
  for (const w of written) console.log(`${w.dir} : ${w.total} exécution(s), dont ${w.failed} en échec (label ${label})`);
  for (const [why, n] of Object.entries(result.skipped)) console.log(`  écartées : ${n} · ${why}`);
  if (!written.length) { console.error('autofa-export : aucune exécution convertible'); return 1; }
  if (written.every((w) => w.failed === w.total)) {
    console.log('  ⚠ aucune réussite : AutoFA compare réussites et échecs. Relance la campagne avec EVAL_KEEP=all.');
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main(process.argv.slice(2));
