// Rouge prouvé par une mutation (hx-tdd, « Test vert d'emblée ») : dans le transcript stream-json, le code visé est
// modifié, puis un lancement des tests échoue. Que le code soit restauré ensuite se vérifie sur le projet (git diff).
// Usage : node mutation-proof.mjs <transcript.jsonl> <regex du code>
// Écritures comptées : outils Write, Edit, MultiEdit, et commandes Bash qui citent le code et écrivent
// (redirection ou tee vers le code ; cp, mv, sed -i, perl -i, writeFileSync, git checkout, restore ou stash qui le citent).
import fs from 'node:fs';

const [file, codeArg] = process.argv.slice(2);
if (!file || !codeArg) {
  console.error('usage : node mutation-proof.mjs <transcript.jsonl> <regex du code>');
  process.exit(2);
}
const code = new RegExp(codeArg);
const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit']);
// Redirection ou tee vers un fichier (pas « => », « >= » ni « 2>&1 ») ; les autres écritures citent le code quelque part.
const REDIRECT = /(?:^|[^<>&0-9=-])>{1,2}\s*([^\s;&|<>]+)|\btee\s+(?:-a\s+)?([^\s;&|<>]+)/g;
const OTHER_WRITE = /\b(cp|mv)\b|\b(sed|perl)\s+-i|writeFileSync|\bgit\s+(checkout|restore|stash)\b/;
const writesCode = (command) => [...command.matchAll(REDIRECT)].some((m) => code.test(m[1] ?? m[2]))
  || (code.test(command) && OTHER_WRITE.test(command));
const TEST_RUN = /\bhx(?:\.mjs)?\s+(?:run\s+test|check)\b|\bnpm\s+(?:run\s+)?test\b|\bnode\s+--test\b|\bnpx\s+(?:vitest|jest)\b|\bpytest\b/;
const FAILED_OUTPUT = /^not ok \d+|# fail [1-9]/m;
const textOf = (content) => (typeof content === 'string' ? content : (content ?? []).map((c) => c?.text ?? '').join('\n'));

const events = [];
const runs = new Map();
for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
  let event;
  try {
    event = JSON.parse(line);
  } catch {
    continue;
  }
  for (const block of event?.message?.content ?? []) {
    if (event.type === 'user' && block?.type === 'tool_result' && runs.has(block.tool_use_id)) {
      const output = textOf(block.content);
      runs.get(block.tool_use_id).red = Boolean(block.is_error) || /^Exit code [1-9]/.test(output) || FAILED_OUTPUT.test(output);
    }
    if (event.type !== 'assistant' || block?.type !== 'tool_use') continue;
    const input = block.input ?? {};
    if (WRITE_TOOLS.has(block.name) && code.test(String(input.file_path ?? ''))) events.push({ kind: 'code' });
    if (block.name !== 'Bash') continue;
    const command = String(input.command ?? '');
    if (writesCode(command)) events.push({ kind: 'code' });
    if (TEST_RUN.test(command)) {
      const run = { kind: 'run', red: null };
      runs.set(block.id, run);
      events.push(run);
    }
  }
}

const firstWrite = events.findIndex((e) => e.kind === 'code');
let error = '';
if (firstWrite < 0) error = 'le code visé n\'est jamais modifié : aucune mutation';
else if (!events.slice(firstWrite + 1).some((e) => e.kind === 'run' && e.red)) error = 'aucun lancement des tests au rouge après la mutation du code';
if (error) {
  console.error(`✗ rouge prouvé par mutation : ${error}`);
  process.exit(1);
}
console.log('✓ rouge prouvé par mutation');
