# Fichiers générés pour les autres harness, relus par de vrais parseurs : TOML (Codex), YAML (frontmatters, patch dsh,
# politique des skills) et schéma JSON officiel d'OpenCode. Lancé par tests/e2e-adapters.sh, dans le projet installé.
# Usage : python validate-adapters.py <schéma OpenCode téléchargé>
import glob, json, sys, tomllib
import jsonschema, yaml

def norm(path):  # glob renvoie des séparateurs Windows sous Windows
    return path.replace(chr(92), "/")


def frontmatter(path):
    text = open(path, encoding="utf-8").read()
    assert text.startswith("---\n"), f"{path} : frontmatter absent"
    return yaml.safe_load(text.split("\n---\n", 1)[0][4:])

agents = sorted(glob.glob(".codex/agents/*.toml"))
assert agents, "aucun agent Codex"
for raw in agents:
    path = norm(raw)
    agent = tomllib.load(open(raw, "rb"))
    assert {"name", "description", "developer_instructions"} <= agent.keys(), path
    assert agent["name"].replace("_", "-") == path.split("/")[-1][:-5], path
    assert agent["developer_instructions"].strip(), path
config = tomllib.load(open(".codex/config.toml", "rb"))
assert config["shell_environment_policy"]["set"]["OPENSPEC_TELEMETRY"] == "0"

for path in glob.glob(".agents/skills/*/agents/openai.yaml"):
    assert yaml.safe_load(open(path, encoding="utf-8")) == {"policy": {"allow_implicit_invocation": False}}, path
patch = yaml.safe_load(open(".dsh/harness.patch.yml", encoding="utf-8"))
assert patch[0] == {"id": "agent-instructions", "config": {"instructionFileCandidates": ["AGENTS.md"]}}, patch[0]
assert patch[1]["insert"][0]["name"] == "@deepseek-ai/dsh-hooks-claude-code"
assert patch[1]["insert"][0]["config"] == {"configPath": "./.dsh/hooks.json", "projectDir": "."}

for raw in sorted(glob.glob(".opencode/agents/*.md")):
    path = norm(raw)
    data = frontmatter(path)
    assert data["mode"] == "subagent" and data["description"], path
for raw in sorted(glob.glob(".agents/agents/*.md")):
    path = norm(raw)
    data = frontmatter(path)
    assert data["name"] and data["description"] and isinstance(data["tools"], list) and data["tools"], path
for raw in sorted(glob.glob(".agents/rules/*.md")):
    path = norm(raw)
    data = frontmatter(path)
    assert data["trigger"] in ("glob", "always_on") and (data["trigger"] != "glob" or isinstance(data["globs"], str)), path
for raw in sorted(glob.glob(".agents/skills/*/SKILL.md")) + sorted(glob.glob(".vibe/skills/*/SKILL.md")):
    path = norm(raw)
    data = frontmatter(path)
    assert data["name"] == path.split("/")[-2] and data["description"], path

# Mistral Vibe : agents en TOML, hooks et permissions en TOML projet (lus quand le dossier est trusté).
vibe_agents = sorted(glob.glob(".vibe/agents/*.toml"))
assert vibe_agents, "aucun agent Vibe"
for raw in vibe_agents:
    path = norm(raw)
    agent = tomllib.load(open(raw, "rb"))
    assert agent["agent_type"] == "subagent", path
    assert agent["description"] and agent["instructions"].strip(), path
    assert isinstance(agent["enabled_tools"], list) and agent["enabled_tools"], path
    if path.endswith("hx-explorer.toml"):  # sous-agent d'exploration : lecture seule
        assert "edit" not in agent["enabled_tools"] and "write_file" not in agent["enabled_tools"], path

hooks = tomllib.load(open(".vibe/hooks.toml", "rb"))["hooks"]
types = {h["type"] for h in hooks}
assert types <= {"pre_agent", "pre_llm", "post_llm", "post_agent", "pre_tool", "post_tool",
                 "notification", "session_start", "session_end"}, types
assert {"session_start", "pre_agent", "pre_tool", "post_tool", "post_agent"} <= types, types
for h in hooks:
    assert h["name"].startswith("hx-") and ".harness/hooks.mjs" in h["command"] and "--tool vibe" in h["command"], h
    assert h.get("timeout", 0) > 0, h

config = tomllib.load(open(".vibe/config.toml", "rb"))
for shell in ("bash", "git_bash", "powershell"):
    assert "git status" in config["tools"][shell]["allowlist_extra"], shell
assert any(".harness/hx.mjs" in d for d in config["tools"]["edit"]["denylist"]), "denylist edit"
assert any(".vibe/" in d for d in config["tools"]["write_file"]["denylist"]), "denylist write_file"

schema = json.load(open(sys.argv[1], encoding="utf-8"))
jsonschema.Draft202012Validator.check_schema(schema)
errors = sorted(jsonschema.Draft202012Validator(schema).iter_errors(json.load(open(".opencode/opencode.json"))), key=str)
assert not errors, "opencode.json refusé par le schéma officiel :\n" + "\n".join(f"- {e.json_path} : {e.message}" for e in errors)
print("fichiers générés : TOML, YAML et schéma OpenCode valides")
