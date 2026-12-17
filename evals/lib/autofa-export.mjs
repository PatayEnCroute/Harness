// Export des exécutions d'evals vers AutoFA (github.com/NVIDIA/AutoFA), pour analyser leurs échecs.
// Usage : node evals/lib/autofa-export.mjs --out <dossier> [--format harbor|jsonl] [--label resultat|processus|complet]
//         [--grader-log] <résultats.jsonl>…
// Lit les lignes de evals/results/*.jsonl, suit kept_dir jusqu'au transcript stream-json de chaque exécution, et écrit
// un dossier par modèle, que AutoFA lit comme une entrée locale, avec eval_metadata.json (modèle, benchmark) et
// sources.json (d'où vient chaque trajectoire). Deux formats :
// - harbor (défaut) : un job Harbor, trajectoires ATIF ; ouvre toutes les analyses d'AutoFA ;
// - jsonl : hx_parsed_trajectories.jsonl (« parsed trajectory » générique) ; n'ouvre que la discovery, en interactif.
// Le verdict choisi (--label) devient le label de l'exécution ; il n'entre jamais dans la trace : ni raison d'échec,
// ni journal de notation (sauf --grader-log, au format Harbor, rangé à part), pour que le juge et les détecteurs
// d'AutoFA ne lisent pas la réponse.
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
  let clock = null;
  // timestamp : l'heure de l'événement, sinon celle du précédent (system/init et result n'en portent pas).
  const push = (step) => { steps.push({ step_id: steps.length + 1, timestamp: clock, ...step }); return steps.at(-1); };
  for (const line of lines) {
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    if (!e || typeof e !== 'object') continue;
    if (typeof e.timestamp === 'string') clock = e.timestamp;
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
      // Usage de la requête : répété sur chaque événement du message, le dernier fait foi.
      if (msg.usage) current.usage = msg.usage;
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
// écartées et pourquoi. readTranscript, readGraderLog et prompts sont injectables pour les tests.
export function convert(records, { label = 'resultat', readTranscript, readGraderLog = () => null, prompts = scenarioPrompts } = {}) {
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
    if (!byModel.has(model)) byModel.set(model, { trajectories: [], sources: [], runs: [] });
    const group = byModel.get(model);
    group.trajectories.push(trajectory);
    // Ce qui ne va qu'au format Harbor, hors de la trace : l'exécution d'origine et le journal du correcteur.
    group.runs.push({ record, graderLog: readGraderLog(record.kept_dir, label) });
    group.sources.push({
      task_id: task, run_idx: runIdx, results_file: source, date: record.date ?? null, run: record.run ?? null,
      kept_dir: record.kept_dir, verdict: record.verdict ?? null,
    });
  }
  return { byModel, skipped };
}

// Trajectoire ATIF (format de Harbor) d'une trajectoire convertie. ATIF range le résultat d'un outil dans
// l'observation de l'étape agent qui l'a appelé ; un résultat sans appel connu devient une étape « system ».
// Les étapes d'un sous-agent restent à leur place, marquées « [sous-agent] » : le juge distingue ainsi l'agent
// principal de ses sous-agents.
export function toAtif(trajectory) {
  const steps = [{ step_id: 1, source: 'user', message: trajectory.question, timestamp: trajectory.steps[0]?.timestamp ?? null }];
  const byCall = new Map();
  const add = (step) => { steps.push({ step_id: steps.length + 1, ...step }); return steps.at(-1); };
  const mark = (s, message) => (s.parent_tool_use_id && message ? `[sous-agent] ${message}` : message);
  for (const s of trajectory.steps) {
    if (s.source === 'agent') {
      const step = add({
        source: 'agent', timestamp: s.timestamp, model_name: s.model_name || undefined,
        message: mark(s, s.message ?? ''), reasoning_content: s.reasoning_content,
        tool_calls: s.tool_calls?.map((c) => ({ tool_call_id: c.id, function_name: c.name, arguments: c.arguments })),
        metrics: s.usage ? {
          prompt_tokens: (s.usage.input_tokens ?? 0) + (s.usage.cache_read_input_tokens ?? 0) + (s.usage.cache_creation_input_tokens ?? 0),
          completion_tokens: s.usage.output_tokens ?? 0, cached_tokens: s.usage.cache_read_input_tokens ?? 0,
        } : undefined,
        extra: s.parent_tool_use_id ? { parent_tool_use_id: s.parent_tool_use_id } : undefined,
      });
      for (const c of s.tool_calls ?? []) byCall.set(c.id, step);
    } else if (s.source === 'tool') {
      const content = s.is_error ? `[erreur d'outil] ${s.observation}` : s.observation;
      const owner = byCall.get(s.tool_call_id);
      if (owner) ((owner.observation ??= { results: [] }).results).push({ source_call_id: s.tool_call_id, content });
      else add({ source: 'system', timestamp: s.timestamp, message: `[résultat d'outil ${s.tool_call_id}] ${content}` });
    } else {
      add({ source: s.source === 'user' ? 'user' : 'system', timestamp: s.timestamp, message: mark(s, s.message) });
    }
  }
  return {
    schema_version: 'ATIF-v1.6',
    session_id: `${trajectory.task_id}#${trajectory.run_idx}`,
    agent: { name: trajectory.agent.name, version: trajectory.agent.claude_version ?? undefined, extra: trajectory.agent },
    steps: JSON.parse(JSON.stringify(steps)), // retire les champs undefined
  };
}

// Lignes du transcript d'une exécution conservée, ou null s'il n'existe plus.
function readKeptTranscript(dir) {
  const file = path.join(dir, 'transcript.jsonl');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : null;
}

// Journal de notation de la section qui fait le label (run.sh : grade-resultat.log, grade-processus.log, grade.log).
function readKeptGraderLog(dir, label) {
  const file = path.join(dir, label === 'complet' ? 'grade.log' : `grade-${label}.log`);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
}

const safeName = (s) => s.replace(/[^A-Za-z0-9._-]+/g, '_');
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

// Format générique d'AutoFA : n'ouvre que la discovery, en interactif.
function writeJsonl(dir, model, { trajectories }) {
  fs.writeFileSync(path.join(dir, 'hx_parsed_trajectories.jsonl'), trajectories.map((t) => JSON.stringify(t)).join('\n') + '\n');
}

// Job Harbor : config.json (avec jobs_dir, ce qui le fait reconnaître), puis un dossier par essai : result.json
// (tâche, récompense 1 ou 0) et agent/trajectory.json (ATIF). Avec --grader-log, verifier/test-stdout.txt reçoit le
// journal du correcteur : AutoFA le range dans les preuves du correcteur, que lit la classification, mais ses
// détecteurs Python peuvent lire tous les artefacts, d'où l'option. Ouvre preflight, classification, discovery, batch.
function writeHarbor(dir, model, { trajectories, runs }) {
  fs.writeFileSync(path.join(dir, 'config.json'), json({
    job_name: `hx-evals-${safeName(model)}`, jobs_dir: 'jobs', agents: [{ name: 'claude-code', model_name: model }],
  }));
  trajectories.forEach((t, i) => {
    const { record, graderLog } = runs[i];
    const trial = path.join(dir, `${safeName(t.task_id)}__${t.run_idx}`);
    fs.mkdirSync(path.join(trial, 'agent'), { recursive: true });
    const stamps = t.steps.map((s) => s.timestamp).filter(Boolean);
    fs.writeFileSync(path.join(trial, 'result.json'), json({
      // Harbor ne dit pas la répétition : AutoFA nommerait alors chaque essai d'une tâche répétée par son dossier.
      // Un nom unique (« tdd-s#0 ») garde des identifiants lisibles et stables.
      task_name: `${t.task_id}#${t.run_idx}`, trial_name: path.basename(trial),
      started_at: stamps[0] ?? record.date ?? null, finished_at: stamps.at(-1) ?? record.date ?? null,
      agent_info: { name: 'claude-code', version: record.claude_version ?? null, model_info: { name: model } },
      agent_result: { cost_usd: record.cost_usd ?? null },
      verifier_result: { rewards: { reward: t.is_correct ? 1 : 0 } },
      exception_info: null,
    }));
    fs.writeFileSync(path.join(trial, 'agent', 'trajectory.json'), json(toAtif(t)));
    if (graderLog) {
      fs.mkdirSync(path.join(trial, 'verifier'), { recursive: true });
      fs.writeFileSync(path.join(trial, 'verifier', 'test-stdout.txt'), graderLog);
    }
  });
}

export const FORMATS = { harbor: writeHarbor, jsonl: writeJsonl };

export function write(out, byModel, format = 'harbor') {
  const writer = FORMATS[format];
  if (!writer) throw new Error(`format inconnu « ${format} » (harbor, jsonl)`);
  const written = [];
  for (const [model, group] of byModel) {
    const dir = path.join(out, safeName(model));
    fs.mkdirSync(dir, { recursive: true });
    writer(dir, model, group);
    // Noms du modèle évalué et du benchmark : AutoFA ne prend pas le modèle d'un agent pour le modèle testé.
    fs.writeFileSync(path.join(dir, 'eval_metadata.json'), json({ model, benchmark: BENCHMARK }));
    fs.writeFileSync(path.join(dir, 'sources.json'), json(group.sources));
    const { trajectories } = group;
    written.push({ dir, model, total: trajectories.length, failed: trajectories.filter((t) => !t.is_correct).length });
  }
  return written;
}

const USAGE = 'Usage : node evals/lib/autofa-export.mjs --out <dossier> [--format harbor|jsonl] [--label resultat|processus|complet] [--grader-log] <résultats.jsonl>…';

function main(argv) {
  let out = '';
  let label = 'resultat';
  let format = 'harbor';
  let graderLog = false;
  const files = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--out') out = argv[++i] ?? '';
    else if (argv[i] === '--label') label = argv[++i] ?? '';
    else if (argv[i] === '--format') format = argv[++i] ?? '';
    else if (argv[i] === '--grader-log') graderLog = true;
    else if (argv[i].startsWith('-')) { console.error(`autofa-export : option inconnue ${argv[i]}`); return 2; }
    else files.push(argv[i]);
  }
  if (!out || !files.length) { console.error(USAGE); return 2; }
  if (!FORMATS[format]) { console.error(`autofa-export : format inconnu « ${format} » (harbor, jsonl)`); return 2; }
  const records = files.flatMap((file) => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((line) => {
    try { return [{ record: JSON.parse(line), source: path.basename(file) }]; } catch { return []; }
  }));
  let result;
  try {
    result = convert(records, { label, readTranscript: readKeptTranscript, readGraderLog: graderLog ? readKeptGraderLog : undefined });
  } catch (err) { console.error(`autofa-export : ${err.message}`); return 2; }
  const written = write(out, result.byModel, format);
  for (const w of written) console.log(`${w.dir} : ${w.total} exécution(s), dont ${w.failed} en échec (label ${label}, format ${format})`);
  for (const [why, n] of Object.entries(result.skipped)) console.log(`  écartées : ${n} · ${why}`);
  if (!written.length) { console.error('autofa-export : aucune exécution convertible'); return 1; }
  if (written.every((w) => w.failed === w.total)) {
    console.log('  ⚠ aucune réussite : AutoFA compare réussites et échecs. Relance la campagne avec EVAL_KEEP=all.');
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main(process.argv.slice(2));
