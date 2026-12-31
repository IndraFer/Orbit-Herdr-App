import datetime
import glob
import json
import os
import re
import subprocess
import sys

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


# 1) Pi multi-provider sessions within selected period
sessions_root = os.path.expanduser("~/.pi/agent/sessions")
pattern = os.path.join(sessions_root, "*", "*.jsonl")
for path in (glob.glob(pattern) if os.path.isdir(sessions_root) else []):
    try:
        if os.path.getmtime(path) < cutoff_ts:
            continue
    except OSError:
        continue
    proj = decode_session_project(os.path.basename(os.path.dirname(path)))
    try:
        with open(path, "r", errors="ignore") as fh:
            for line in fh:
                if '"usage"' not in line:
                    continue
                obj = json.loads(line)
                ts = str(obj.get("timestamp") or "")
                day = ts[:10]
                if day not in day_set:
                    continue
                msg = obj.get("message", obj)
                if not isinstance(msg, dict):
                    continue
                usage = msg.get("usage")
                if not isinstance(usage, dict):
                    continue
                prov = norm_provider(msg.get("provider"))
                model = str(msg.get("model") or "unknown")
                cost = float((usage.get("cost") or {}).get("total") or 0.0)
                tokens = int(usage.get("totalTokens") or 0)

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
    except Exception:
        continue

# 2) Daily Git commits across discovered repositories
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
