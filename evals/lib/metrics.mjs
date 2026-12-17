// Mesures d'une exécution d'eval, lues dans le transcript stream-json de claude -p (un ou plusieurs tours).
// Usage : node metrics.mjs <transcript.jsonl> <result.txt> → JSON sur la sortie standard ; result.txt reçoit la
// réponse du dernier tour. Une mesure absente du transcript vaut null (« non mesuré »), jamais 0.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export function metrics(lines) {
  const events = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  // Un processus claude -p (un tour) commence par system/init. Il peut émettre plusieurs « result » (un par réveil, par
  // exemple à la fin d'un sous-agent en arrière-plan), chacun cumulé depuis le début du processus : seul le dernier de
  // chaque processus compte, sinon coût et tokens sont multipliés. Un réveil réémet aussi system/init : le processus se
  // reconnaît à messaging_socket_path (il contient son PID), et chaque init sans ce champ en ouvre un nouveau.
  const results = [];
  let last = null;
  let proc;
  for (const e of events) {
    if (e.type === 'system' && e.subtype === 'init') {
      const key = e.messaging_socket_path ?? Symbol('processus');
      if (key !== proc) { if (last) results.push(last); last = null; proc = key; }
    }
    if (e.type === 'result') last = e;
  }
  if (last) results.push(last);
  const init = events.find((e) => e.type === 'system' && e.subtype === 'init');
  const sum = (values) => (values.length ? values.reduce((n, v) => n + (v ?? 0), 0) : null);

  // modelUsage couvre la session principale et ses sous-agents, par modèle ; usage, la boucle principale seule (repli).
  const usages = results.flatMap((r) => (r.modelUsage ? Object.values(r.modelUsage) : r.usage ? [{
    inputTokens: r.usage.input_tokens, cacheReadInputTokens: r.usage.cache_read_input_tokens,
    cacheCreationInputTokens: r.usage.cache_creation_input_tokens, outputTokens: r.usage.output_tokens,
  }] : []));
  const input = sum(usages.map((u) => (u.inputTokens ?? 0) + (u.cacheReadInputTokens ?? 0) + (u.cacheCreationInputTokens ?? 0)));

  // Pic de contexte : la plus grosse requête de la boucle principale (les sous-agents ont leur propre fenêtre).
  const contexts = events
    .filter((e) => e.type === 'assistant' && !e.parent_tool_use_id && e.message?.usage)
    .map(({ message: { usage: u } }) => (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0));

  // Refus de permission (règles du template, ou hook PreToolUse qui refuse), comptés une fois par appel d'outil.
  const denials = [...new Map(events.filter((e) => e.type === 'result')
    .flatMap((r) => r.permission_denials ?? []).map((d) => [d.tool_use_id, d])).values()];
  const describe = (d) => (d.tool_name === 'Bash' ? `Bash(${String(d.tool_input?.command ?? '').split('\n')[0].slice(0, 80)})`
    : d.tool_name === 'Skill' ? `Skill(${d.tool_input?.skill ?? '?'})` : d.tool_name);

  // Ce que l'agent a lancé, en nombre d'appels : sous-agents (outil Agent ou Task) et skills (outil Skill), sous-agents
  // compris. Dit ce qu'une variante fait vraiment, par exemple si la relecture finale a tourné.
  const calls = (tools, key) => {
    const counts = {};
    for (const e of events) {
      if (e.type !== 'assistant') continue;
      for (const b of e.message?.content ?? []) {
        if (b?.type === 'tool_use' && tools.includes(b.name)) {
          const name = String(b.input?.[key] ?? '?');
          counts[name] = (counts[name] ?? 0) + 1;
        }
      }
    }
    return counts;
  };

  return {
    // Durée : chaque réveil rapporte la sienne (non cumulée, contrairement au coût) : somme de tous les « result ».
    duration_s: results.length ? Math.round(sum(events.filter((e) => e.type === 'result').map((r) => r.duration_ms)) / 1000) : null,
    cost_usd: results.length ? Number(sum(results.map((r) => r.total_cost_usd)).toFixed(4)) : null,
    permission_mode: init?.permissionMode ?? null,
    input_tokens: input,
    cache_read_tokens: sum(usages.map((u) => u.cacheReadInputTokens)),
    output_tokens: sum(usages.map((u) => u.outputTokens)),
    peak_context_tokens: contexts.length ? Math.max(...contexts) : null,
    permission_denials: results.length ? denials.length : null,
    denied: denials.length ? [...new Set(denials.map(describe))].slice(0, 5) : [],
    subagents: events.length ? calls(['Agent', 'Task'], 'subagent_type') : null,
    skills: events.length ? calls(['Skill'], 'skill') : null,
    result: results.at(-1)?.result ?? '',
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [transcript, resultFile] = process.argv.slice(2);
  const text = fs.existsSync(transcript) ? fs.readFileSync(transcript, 'utf8') : '';
  const { result, ...measures } = metrics(text.split('\n'));
  if (resultFile) fs.writeFileSync(resultFile, result);
  console.log(JSON.stringify(measures));
}
