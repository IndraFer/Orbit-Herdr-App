// Dynamic provider metadata & normalization for Herdr-connected agents and Pi multi-provider sessions.

export const PROVIDER_META = {
  antigravity: { name: "Antigravity", short: "AGY", icon: "icons/antigravity.svg", tint: false, color: "#5b8def", order: 10 },
  "opencode-go": { name: "OpenCode GO", short: "OpenCode", icon: "icons/opencode.svg", tint: false, color: "#22a99a", order: 20 },
  opencode: { name: "OpenCode", short: "OpenCode", icon: "icons/opencode.svg", tint: false, color: "#22a99a", order: 21 },
  commandcode: { name: "CommandCode", short: "CmdCode", icon: "icons/command-code.svg", tint: true, color: "#f59e0b", order: 30 },
  chatgpt: { name: "ChatGPT / Codex", short: "ChatGPT", icon: "icons/codex.svg", tint: false, color: "#8b7cf6", order: 40 },
  openrouter: { name: "OpenRouter", short: "OpenRouter", icon: "icons/pi.svg", tint: true, color: "#3b82f6", order: 50 },
  fireworks: { name: "Fireworks", short: "Fireworks", icon: "icons/pi.svg", tint: true, color: "#f97316", order: 60 },
  deepseek: { name: "DeepSeek", short: "DeepSeek", icon: "icons/pi.svg", tint: true, color: "#06b6d4", order: 65 },
  kimi: { name: "Kimi", short: "Kimi", icon: "icons/pi.svg", tint: true, color: "#ec4899", order: 70 },
  zai: { name: "zAI", short: "zAI", icon: "icons/pi.svg", tint: true, color: "#10b981", order: 75 },
  "nvidia-nim": { name: "NVIDIA NIM", short: "NVIDIA NIM", icon: "icons/pi.svg", tint: true, color: "#76b900", order: 78 },
  anthropic: { name: "Claude", short: "Claude", icon: "icons/claude.svg", tint: false, color: "#d97757", order: 80 },
  gemini: { name: "Gemini", short: "Gemini", icon: "icons/gemini.svg", tint: false, color: "#4285f4", order: 85 },
  groq: { name: "Groq", short: "Groq", icon: "icons/pi.svg", tint: true, color: "#ef4444", order: 90 },
  xai: { name: "xAI", short: "xAI", icon: "icons/pi.svg", tint: true, color: "#64748b", order: 92 },
  mistral: { name: "Mistral", short: "Mistral", icon: "icons/pi.svg", tint: true, color: "#fb923c", order: 94 },
  together: { name: "Together", short: "Together", icon: "icons/pi.svg", tint: true, color: "#6366f1", order: 96 },
  cerebras: { name: "Cerebras", short: "Cerebras", icon: "icons/pi.svg", tint: true, color: "#14b8a6", order: 98 },
  bedrock: { name: "AWS Bedrock", short: "Bedrock", icon: "icons/pi.svg", tint: true, color: "#f59e0b", order: 100 },
  vertex: { name: "Vertex AI", short: "Vertex", icon: "icons/gemini.svg", tint: false, color: "#4285f4", order: 102 },
  ollama: { name: "Ollama", short: "Ollama", icon: "icons/pi.svg", tint: true, color: "#94a3b8", order: 110 },
};

const ALIASES = {
  agy: "antigravity",
  "google-antigravity": "antigravity",
  "opencode-go": "opencode-go",
  opencode: "opencode",
  "command-code": "commandcode",
  commandcode: "commandcode",
  openai: "chatgpt",
  "openai-codex": "chatgpt",
  codex: "chatgpt",
  chatgpt: "chatgpt",
  openrouter: "openrouter",
  fireworks: "fireworks",
  "fireworks-ai": "fireworks",
  deepseek: "deepseek",
  kimi: "kimi",
  moonshot: "kimi",
  moonshotai: "kimi",
  "moonshot-ai": "kimi",
  zai: "zai",
  "z-ai": "zai",
  zhipu: "zai",
  zhipuai: "zai",
  glm: "zai",
  nvidia: "nvidia-nim",
  "nvidia-nim": "nvidia-nim",
  nim: "nvidia-nim",
  anthropic: "anthropic",
  claude: "anthropic",
  "claude-code": "anthropic",
  google: "gemini",
  gemini: "gemini",
  "google-gemini-cli": "gemini",
  groq: "groq",
  xai: "xai",
  grok: "xai",
  mistral: "mistral",
  mistralai: "mistral",
  together: "together",
  togetherai: "together",
  cerebras: "cerebras",
  bedrock: "bedrock",
  "aws-bedrock": "bedrock",
  vertex: "vertex",
  "google-vertex": "vertex",
  ollama: "ollama",
};

const FALLBACK_COLORS = ["#0ea5e9", "#8b5cf6", "#10b981", "#f59e0b", "#ec4899", "#06b6d4", "#6366f1", "#f97316"];

export function normalizeProviderId(raw) {
  const key = String(raw ?? "").trim().toLowerCase();
  if (!key) return "other";
  if (ALIASES[key]) return ALIASES[key];
  if (key.includes("fireworks")) return "fireworks";
  if (key.includes("deepseek")) return "deepseek";
  if (key.includes("kimi") || key.includes("moonshot")) return "kimi";
  if (key.includes("zhipu") || key === "z.ai" || key.startsWith("zai")) return "zai";
  if (key.includes("nvidia") || key === "nim") return "nvidia-nim";
  if (key.includes("commandcode") || key.includes("command-code")) return "commandcode";
  if (key.includes("openrouter")) return "openrouter";
  if (key.includes("opencode")) return "opencode-go";
  if (key.includes("antigravity")) return "antigravity";
  if (key.includes("codex") || key.includes("openai") || key.includes("chatgpt")) return "chatgpt";
  if (key.includes("anthropic") || key.includes("claude")) return "anthropic";
  if (key.includes("gemini")) return "gemini";
  return key.replace(/[^a-z0-9-]+/g, "-");
}

function titleCase(str) {
  return String(str ?? "")
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function hashColor(id) {
  let h = 0;
  for (const ch of String(id ?? "")) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return FALLBACK_COLORS[Math.abs(h) % FALLBACK_COLORS.length];
}

export function getProviderMeta(rawId, displayName = "") {
  const id = normalizeProviderId(rawId);
  const known = PROVIDER_META[id];
  if (known) {
    return { id, ...known, name: displayName && id === "other" ? displayName : known.name };
  }
  const label = displayName || titleCase(id);
  return {
    id,
    name: label,
    short: label.length > 10 ? label.slice(0, 10) : label,
    icon: "icons/pi.svg",
    tint: true,
    color: hashColor(id),
    order: 200,
  };
}
