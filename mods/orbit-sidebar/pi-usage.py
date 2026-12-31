import datetime
import glob
import json
import os
import re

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
        return ""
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


today = datetime.date.today().isoformat()
stats = {}
session_providers = {}
sessions_root = os.path.expanduser("~/.pi/agent/sessions")
pattern = os.path.join(sessions_root, "*", "*.jsonl")
files = sorted(glob.glob(pattern), key=os.path.getmtime, reverse=True) if os.path.isdir(sessions_root) else []

for path in files:
    dir_key = os.path.basename(os.path.dirname(path))
    sess_cost = {}
    sess_tok = {}
    last_prov = None
    last_model = None
    try:
        with open(path, "r", errors="ignore") as fh:
            for line in fh:
                if '"usage"' not in line and '"provider"' not in line:
                    continue
                obj = json.loads(line)
                msg = obj.get("message", obj)
                if not isinstance(msg, dict):
                    continue
                raw_prov = msg.get("provider")
                prov = norm_provider(raw_prov)
                model = msg.get("model")
                if prov:
                    last_prov = prov
                    if model:
                        last_model = str(model)
                usage = msg.get("usage")
                if not prov or not isinstance(usage, dict):
                    continue
                cost = float((usage.get("cost") or {}).get("total") or 0.0)
                tokens = int(usage.get("totalTokens") or 0)
                ts = str(obj.get("timestamp") or "")
                is_today = ts.startswith(today)
                entry = stats.setdefault(
                    prov,
                    {
                        "total": 0.0,
                        "today": 0.0,
                        "tokens": 0,
                        "todayTokens": 0,
                        "session": None,
                        "sessionTokens": None,
                        "lastModel": "",
                    },
                )
                entry["total"] += cost
                entry["tokens"] += tokens
                if is_today:
                    entry["today"] += cost
                    entry["todayTokens"] += tokens
                if model and not entry["lastModel"]:
                    entry["lastModel"] = str(model)
                sess_cost[prov] = sess_cost.get(prov, 0.0) + cost
                sess_tok[prov] = sess_tok.get(prov, 0) + tokens
    except Exception:
        continue
    if dir_key not in session_providers and last_prov:
        session_providers[dir_key] = {"provider": last_prov, "model": last_model or ""}
    for prov, sc in sess_cost.items():
        if stats[prov]["session"] is None:
            stats[prov]["session"] = sc
            stats[prov]["sessionTokens"] = sess_tok[prov]

# Only expose well-known Pi providers that actually have recorded usage (tokens > 0 or cost > 0).
SUPPORTED_PI_PROVIDERS = {
    "opencode-go",
    "opencode",
    "commandcode",
    "chatgpt",
    "openrouter",
    "fireworks",
    "deepseek",
    "kimi",
    "zai",
    "nvidia-nim",
    "anthropic",
    "groq",
    "xai",
    "mistral",
    "together",
    "cerebras",
    "bedrock",
    "vertex",
    "ollama",
}

filtered_stats = {
    k: v
    for k, v in stats.items()
    if k in SUPPORTED_PI_PROVIDERS
    and (v.get("total", 0.0) > 0.0 or v.get("today", 0.0) > 0.0 or v.get("tokens", 0) > 0)
}

out = {
    "providers": filtered_stats,
    "sessionProviders": session_providers,
}
print(json.dumps(out))
