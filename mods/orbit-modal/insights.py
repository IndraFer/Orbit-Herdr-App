import datetime
import glob
import json
import os
import re
import sqlite3
import subprocess
import sys
from pathlib import Path

days = 7
try:
    days = max(1, min(90, int(sys.argv[1])))
except Exception:
    days = 7

repo_paths = [p for p in sys.argv[2:] if p and os.path.isdir(p)]

ALIASES = {
    "agy": "antigravity",
    "google-antigravity": "antigravity",
    "opencode-go": "opencode-go",
    "opencode": "opencode",
    "command-code": "commandcode",
    "commandcode": "commandcode",
    "openai": "chatgpt",
    "openai-codex": "chatgpt",
    "codex": "chatgpt",
    "chatgpt": "chatgpt",
    "openrouter": "openrouter",
    "fireworks": "fireworks",
    "fireworks-ai": "fireworks",
    "deepseek": "deepseek",
    "kimi": "kimi",
    "moonshot": "kimi",
    "moonshotai": "kimi",
    "moonshot-ai": "kimi",
    "zai": "zai",
    "z-ai": "zai",
    "zhipu": "zai",
    "zhipuai": "zai",
    "glm": "zai",
    "nvidia": "nvidia-nim",
    "nvidia-nim": "nvidia-nim",
    "nim": "nvidia-nim",
    "anthropic": "anthropic",
    "claude": "anthropic",
    "claude-code": "anthropic",
    "google": "gemini",
    "gemini": "gemini",
    "google-gemini-cli": "gemini",
    "groq": "groq",
    "xai": "xai",
    "grok": "xai",
    "mistral": "mistral",
    "mistralai": "mistral",
    "together": "together",
    "togetherai": "together",
    "cerebras": "cerebras",
    "bedrock": "bedrock",
    "aws-bedrock": "bedrock",
    "vertex": "vertex",
    "google-vertex": "vertex",
    "ollama": "ollama",
}


def norm_provider(raw):
    k = str(raw or "").strip().lower()
    if not k:
        return "other"
    if k in ALIASES:
        return ALIASES[k]
    if "fireworks" in k:
        return "fireworks"
    if "deepseek" in k:
        return "deepseek"
    if "kimi" in k or "moonshot" in k:
        return "kimi"
    if "zhipu" in k or k == "z.ai" or k.startswith("zai"):
        return "zai"
    if "nvidia" in k or k == "nim":
        return "nvidia-nim"
    if "commandcode" in k or "command-code" in k:
        return "commandcode"
    if "openrouter" in k:
        return "openrouter"
    if "opencode" in k:
        return "opencode-go"
    if "antigravity" in k:
        return "antigravity"
    if "codex" in k or "openai" in k or "chatgpt" in k:
        return "chatgpt"
    if "anthropic" in k or "claude" in k:
        return "anthropic"
    if "gemini" in k:
        return "gemini"
    return re.sub(r"[^a-z0-9-]+", "-", k).strip("-") or "other"


today = datetime.date.today()
day_objs = [today - datetime.timedelta(days=i) for i in range(days - 1, -1, -1)]
day_keys = [d.isoformat() for d in day_objs]
day_set = set(day_keys)
cutoff_ts = (datetime.datetime.now() - datetime.timedelta(days=days + 2)).timestamp()

daily_turns = {d: 0 for d in day_keys}
daily_sessions = {d: set() for d in day_keys}
daily_providers = {d: {} for d in day_keys}
provider_totals = {}
daily_commits = {d: 0 for d in day_keys}
daily_tokens = {d: {} for d in day_keys}
token_sources = {}

project_spend = {}
model_usage = {}
repo_commits = {}


def decode_session_project(dir_name):
    stripped = dir_name.strip("-")
    for marker in ("Projects-", "Developer-", "Downloads-", "Documents-", "workspace-", "code-"):
        idx = stripped.rfind(marker)
        if idx != -1:
            tail = stripped[idx + len(marker):]
            if tail:
                return tail
    parts = [p for p in stripped.split("-") if p]
    return parts[-1] if parts else dir_name


def recent_files(pattern):
    for path in glob.iglob(pattern):
        try:
            if os.path.getmtime(path) >= cutoff_ts:
                yield path
        except OSError:
            continue


def json_rows(path, marker, harness):
    try:
        with open(path, "rb") as file:
            for line in file:
                if marker not in line:
                    continue
                try:
                    row = json.loads(line)
                except (ValueError, UnicodeError):
                    continue
                if isinstance(row, dict):
                    yield row
    except OSError:
        token_sources[harness] = "partial"


def local_day(stamp):
    if not isinstance(stamp, str):
        return None
    try:
        return datetime.datetime.fromisoformat(stamp.replace("Z", "+00:00")).astimezone().date().isoformat()
    except (ValueError, OverflowError):
        return None


def add_tokens(harness, day, input_tokens, output_tokens, read, write):
    if day not in daily_tokens:
        return
    values = {"input": input_tokens, "output": output_tokens, "read": read, "write": write}
    metrics = {k: v for k, v in values.items() if type(v) is int and v >= 0}
    if not metrics:
        return
    row = daily_tokens[day].setdefault(harness, {"requests": 0})
    row["requests"] += 1
    for key, value in metrics.items():
        row[key] = row.get(key, 0) + value


# 1) Reuse the existing Pi scan. Copying/forking a session preserves entry IDs
# and timestamps, so count an assistant response only once in the token chart.
agent_dir = os.path.expanduser(os.getenv("PI_CODING_AGENT_DIR") or "~/.pi/agent")
configured_sessions = os.getenv("PI_CODING_AGENT_SESSION_DIR")
sessions_root = os.path.expanduser(configured_sessions) if configured_sessions else os.path.join(agent_dir, "sessions")
patterns = [os.path.join(sessions_root, "*", "*.jsonl")]
if configured_sessions:
    patterns.append(os.path.join(sessions_root, "*.jsonl"))
token_sources["pi"] = "ok" if os.path.isdir(sessions_root) else "not found"
pi_seen = set()
for path in (path for pattern in patterns for path in recent_files(pattern)):
    proj = decode_session_project(os.path.basename(os.path.dirname(path)))
    try:
        for obj in json_rows(path, b'"usage"', "pi"):
            ts = obj.get("timestamp")
            day = local_day(ts)
            if day not in day_set:
                continue
            msg = obj.get("message", obj)
            usage = msg.get("usage") if isinstance(msg, dict) else None
            if not isinstance(usage, dict):
                continue
            if obj.get("type") == "message" and msg.get("role") == "assistant":
                entry_id = obj.get("id")
                key = (entry_id, ts) if isinstance(entry_id, str) else None
                if key is None or key not in pi_seen:
                    if key is not None:
                        pi_seen.add(key)
                    add_tokens("pi", day, usage.get("input"), usage.get("output"), usage.get("cacheRead"), usage.get("cacheWrite"))
            prov = norm_provider(msg.get("provider"))
            model = str(msg.get("model") or "unknown")
            try:
                cost = float((usage.get("cost") or {}).get("total") or 0.0)
                tokens = int(usage.get("totalTokens") or 0)
            except (TypeError, ValueError, AttributeError, OverflowError):
                continue
            daily_turns[day] += 1
            daily_sessions[day].add(path)
            daily_providers[day][prov] = daily_providers[day].get(prov, 0) + 1
            provider_totals[prov] = provider_totals.get(prov, 0) + 1

            ps = project_spend.setdefault(proj, {"name": proj, "cost": 0.0, "turns": 0, "tokens": 0})
            ps["cost"] += cost
            ps["turns"] += 1
            ps["tokens"] += tokens

            ms = model_usage.setdefault(model, {"model": model, "provider": prov, "turns": 0, "cost": 0.0})
            ms["turns"] += 1
            ms["cost"] += cost
    except OSError:
        token_sources["pi"] = "partial"

# 2) AGY native planner responses. No conversation DB, credentials, or tool
# output is needed. Do not manufacture a cache-write metric if it is absent.
agy_root = os.path.expanduser("~/.gemini/antigravity-cli/brain")
token_sources["agy"] = "ok" if os.path.isdir(agy_root) else "not found"
for path in recent_files(os.path.join(agy_root, "*", ".system_generated", "logs", "transcript_full.jsonl")):
    seen_steps = set()
    try:
        for row in json_rows(path, b'"PLANNER_RESPONSE"', "agy"):
            if row.get("type") != "PLANNER_RESPONSE":
                continue
            step = row.get("step_index")
            if type(step) is int:
                if step in seen_steps:
                    continue
                seen_steps.add(step)
            add_tokens("agy", local_day(row.get("created_at")),
                       row.get("input_tokens"), row.get("output_tokens"), row.get("cache_read_tokens"), None)
    except OSError:
        token_sources["agy"] = "partial"

# 3) OpenCode records each request in a step-finish part. Assistant-message
# usage can contain only the last step; do not add it again.
data_home = Path(os.path.expanduser(os.getenv("XDG_DATA_HOME") or "~/.local/share"))
opencode_db = data_home / "opencode" / "opencode.db"
token_sources["opencode"] = "not found"
if opencode_db.is_file():
    start_ms = int(datetime.datetime.combine(day_objs[0], datetime.time()).timestamp() * 1000)
    end_ms = int(datetime.datetime.combine(today + datetime.timedelta(days=1), datetime.time()).timestamp() * 1000)
    try:
        db = sqlite3.connect(opencode_db.resolve().as_uri() + "?mode=ro", uri=True, timeout=0.5)
        try:
            for ms, *values in db.execute("""
                SELECT p.time_created, json_extract(p.data, '$.tokens.input'),
                       json_extract(p.data, '$.tokens.output'), json_extract(p.data, '$.tokens.cache.read'),
                       json_extract(p.data, '$.tokens.cache.write')
                FROM session s CROSS JOIN part p ON p.session_id = s.id
                WHERE s.time_updated >= ? AND p.time_created >= ? AND p.time_created < ?
                  AND json_extract(p.data, '$.type') = 'step-finish'
                """, (start_ms, start_ms, end_ms)):
                day = datetime.datetime.fromtimestamp(ms / 1000).date().isoformat()
                add_tokens("opencode", day, *values)
            token_sources["opencode"] = "ok"
        finally:
            db.close()
    except sqlite3.Error:
        token_sources["opencode"] = "unavailable"

# 4) Daily Git commits across discovered repositories
since_arg = f"{day_keys[0]} 00:00:00"
for rp in repo_paths[:40]:
    try:
        res = subprocess.run(
            ["git", "log", f"--since={since_arg}", "--format=%ad", "--date=short"],
            cwd=rp,
            capture_output=True,
            text=True,
            timeout=3,
        )
        if res.returncode != 0:
            continue
        lines = [ln.strip() for ln in res.stdout.splitlines() if ln.strip() in day_set]
        if lines:
            name = os.path.basename(rp.rstrip("/")) or rp
            repo_commits[name] = {"name": name, "path": rp, "commits": len(lines)}
            for d in lines:
                daily_commits[d] += 1
    except Exception:
        continue

active_providers = [p for p, _ in sorted(provider_totals.items(), key=lambda kv: (-kv[1], kv[0]))]

days_out = [
    {
        "date": d.replace("-", "/"),
        "turns": daily_turns[d],
        "sessions": len(daily_sessions[d]),
        "providers": daily_providers[d],
        "commits": daily_commits[d],
        "tokenUsage": daily_tokens[d],
    }
    for d in day_keys
]

top_projects = sorted(project_spend.values(), key=lambda x: (-x["cost"], -x["turns"]))[:6]
top_models = sorted(model_usage.values(), key=lambda x: (-x["turns"], -x["cost"]))[:6]
top_repos = sorted(repo_commits.values(), key=lambda x: (-x["commits"], x["name"]))[:6]

result = {
    "days": days,
    "from": day_keys[0].replace("-", "/"),
    "to": day_keys[-1].replace("-", "/"),
    "computedAt": datetime.datetime.now().strftime("%Y/%m/%d %H:%M"),
    "providers": active_providers,
    "tokenSources": token_sources,
    "totals": {
        "turns": sum(daily_turns.values()),
        "sessions": sum(len(s) for s in daily_sessions.values()),
        "commits": sum(daily_commits.values()),
        "cost": sum(p["cost"] for p in project_spend.values()),
    },
    "series": days_out,
    "topProjects": top_projects,
    "topModels": top_models,
    "topRepos": top_repos,
}
print(json.dumps(result))
