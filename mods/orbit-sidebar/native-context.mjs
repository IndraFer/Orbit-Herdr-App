// Read a local Pi session identified by a native Herdr resume report. Never
// execute a resume command or export the registry's private fields.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import nodeProcess from "node:process";
import { pathToFileURL } from "node:url";

// This helper runs in Node, not in the Herdr mod runtime's process shim.
const { argv, env } = /** @type {{argv: string[], env: Record<string, string | undefined>}} */ (/** @type {unknown} */ (nodeProcess));
const MAX_SESSION_BYTES = 96 * 1024 * 1024;
const MAX_REGISTRY_BYTES = 8 * 1024 * 1024;
const terminalAddress = /^t[1-9]\d*$/;
const uuidPattern = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const openCodeSessionPattern = /^ses_[A-Za-z0-9]{1,120}$/;
const safeSessionIdPattern = /^[a-zA-Z0-9_-]{1,128}$/;

/** @typedef {{owner?: {pid?: number, start?: number}, argv?: string[], gone_since?: number | null, reported_cwd?: string, owner_cwd?: string}} ResumeRecord */
/** @typedef {{terminals?: Record<string, {created_ms?: number, resume?: {words?: Record<number, {record?: ResumeRecord}>}}>}} Registry */
/** @typedef {{address: string, state?: string, created_ms?: number, foreground?: {pid?: number}, status?: {app?: string}}} Terminal */
/** @param {Registry} registry @param {Terminal} terminal @param {string} app */
export function localResumeRecord(registry, terminal, app) {
  if (!terminalAddress.test(terminal?.address ?? "") || terminal.state !== "live" || terminal.status?.app !== app) return null;
  const pid = terminal.foreground?.pid;
  if (typeof pid !== "number" || !Number.isSafeInteger(pid) || pid <= 0) return null;
  const entry = registry.terminals?.[terminal.address.slice(1)];
  if (!entry || typeof terminal.created_ms !== "number" || entry.created_ms !== terminal.created_ms) return null;
  const record = entry.resume?.words?.[pid]?.record;
  if (record?.owner?.pid !== pid || record.gone_since != null || !Array.isArray(record.argv)) return null;
  return basename(record.argv[0] ?? "") === app ? record : null;
}

/** @param {Registry} registry @param {Terminal} terminal @param {string} agentDir @param {string} [sessionDir] */
export function bindPiSession(registry, terminal, agentDir, sessionDir) {
  const record = localResumeRecord(registry, terminal, "pi");
  if (!record?.argv || !record.owner) return null;
  const pid = record.owner.pid;
  const flag = record.argv.indexOf("--session");
  const value = flag > 0 ? record.argv[flag + 1] : null;
  const cwd = record.reported_cwd || record.owner_cwd;
  if (typeof value !== "string" || typeof cwd !== "string" || !isAbsolute(cwd)) return null;
  if (isAbsolute(value) && value.endsWith(".jsonl")) return { path: value, pid, start: record.owner.start };
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(value)) return null;
  const dirFlag = record.argv.indexOf("--session-dir");
  const explicit = dirFlag > 0 ? record.argv[dirFlag + 1] : sessionDir;
  if (explicit && !isAbsolute(explicit)) return null;
  const dir = explicit || join(agentDir, "sessions", `--${cwd.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`);
  let matches;
  try {
    matches = readdirSync(dir).filter((name) => name.endsWith(`_${value}.jsonl`));
  } catch {
    return null;
  }
  return matches.length === 1 ? { path: join(dir, matches[0]), pid, start: record.owner.start, id: value } : null;
}

/** @param {string} root @param {string} path */
const importFrom = (root, path) => import(pathToFileURL(join(root, path)).href);

/** @param {unknown} value */
const tokenCount = (value) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;

/**
 * @param {number | null} used
 * @param {{tokens: number, usageTokens: number, trailingTokens: number}} estimate
 * @param {Partial<Record<'input' | 'output' | 'cacheRead' | 'cacheWrite', unknown>>} [usage]
 */
export function contextBreakdown(used, estimate, usage) {
  if (used === null) return null;
  /** @type {Record<'input' | 'output' | 'cacheRead' | 'cacheWrite', number | null>} */
  const empty = { input: null, output: null, cacheRead: null, cacheWrite: null };
  if (estimate.tokens !== used || (!usage && estimate.usageTokens !== 0)) return { ...empty, estimated: null, other: used };
  const estimated = Math.min(used, estimate.trailingTokens);
  const counts = {
    input: tokenCount(usage?.input), output: tokenCount(usage?.output),
    cacheRead: tokenCount(usage?.cacheRead), cacheWrite: tokenCount(usage?.cacheWrite),
  };
  const sum = Object.values(counts).reduce((total, value) => total + (value ?? 0), 0);
  // Some providers may report overlapping buckets. Keep the core total, not a fictitious split.
  if (sum > used - estimated) return { ...empty, estimated, other: used - estimated };
  return { ...counts, estimated, other: used - estimated - sum };
}

/** @param {string} path @param {string} agentDir @param {string} piRoot @param {string} [expectedId] */
export async function measurePiSession(path, agentDir, piRoot, expectedId) {
  const info = statSync(path);
  if (!info.isFile() || info.size > MAX_SESSION_BYTES) return { reason: "Session snapshot is too large or unavailable" };
  const [core, projection, { ModelRuntime }, { AgentSession }] = await Promise.all([
    importFrom(piRoot, "dist/core/session-manager.js"),
    importFrom(piRoot, "dist/core/compaction/compaction.js"),
    importFrom(piRoot, "dist/core/model-runtime.js"),
    importFrom(piRoot, "dist/core/agent-session.js"),
  ]);
  const entries = core.loadEntriesFromFile(path);
  const header = entries[0];
  if (header?.type !== "session" || (expectedId && header.id !== expectedId)) return { reason: "Native session identity unavailable" };
  const sessionManager = core.SessionManager.inMemory(header.cwd, undefined, entries);
  const view = sessionManager.buildSessionProjection();
  const selected = view.model;
  if (!selected) return { reason: "Active model not saved yet" };
  // Only the local model catalog: no user credential store, extension loading,
  // runtime startup, or provider calls.
  /** @type {{list: () => Promise<never[]>, get: () => Promise<undefined>}} */
  const credentials = { list: async () => /** @type {never[]} */ ([]), get: async () => undefined };
  const modelsStore = {
    /** @param {string} provider */
    read: async (provider) => {
      try {
        return JSON.parse(readFileSync(join(agentDir, "models-store.json"), "utf8"))[provider];
      } catch {
        return undefined;
      }
    },
  };
  const runtime = await ModelRuntime.create({ credentials, modelsStore, modelsPath: join(agentDir, "models.json"), allowModelNetwork: false });
  let model;
  try {
    model = runtime.getModel(selected.provider, selected.modelId);
  } finally {
    runtime.dispose();
  }
  if (!Number.isSafeInteger(model?.contextWindow) || model.contextWindow <= 0) return { reason: "Local model limit not available" };
  const context = { sessionManager, _limitsModel: () => model, getContextUsage: AgentSession.prototype.getContextUsage };
  const stats = AgentSession.prototype.getSessionStats.call(context);
  const estimate = projection.estimateProjectedContextTokens(view, sessionManager.getBranch());
  const latest = view.messages[estimate.lastUsageIndex];
  const used = stats.contextUsage?.tokens ?? null;
  const usage = latest?.provider === selected.provider && latest?.model === selected.modelId ? latest.usage : undefined;
  let compactions = 0;
  /** @type {number | null} */
  let reasoningTotal = null;
  for (const entry of entries) {
    if (entry?.type === "compaction") compactions += 1;
    const r = tokenCount(entry?.message?.usage?.reasoning);
    if (r !== null) reasoningTotal = (reasoningTotal ?? 0) + r;
  }
  const mix = { think: 0, shell: 0, files: 0, compact: 0 };
  for (const msg of view.messages ?? []) {
    if (msg?.role === "compactionSummary") {
      addMix(mix, "compact", approxLen(msg.summary ?? msg.content));
      continue;
    }
    const parts = Array.isArray(msg?.content) ? msg.content : [];
    for (const part of parts) {
      if (!part || typeof part !== "object") continue;
      if (part.type === "thinking") addMix(mix, "think", approxLen(part.thinking ?? part.text));
      else if (part.type === "toolCall") {
        const b = classifyToolBucket(part.name);
        if (b) addMix(mix, b, approxLen(part.arguments));
      } else if (part.type === "toolResult" || msg?.role === "toolResult") {
        const b = classifyToolBucket(part.toolName ?? msg?.toolName);
        if (b) addMix(mix, b, approxLen(part.content ?? part.text));
      }
    }
    if (msg?.role === "toolResult" && !parts.length) {
      const b = classifyToolBucket(msg?.toolName);
      if (b) addMix(mix, b, approxLen(msg.content));
    }
  }
  return {
    used, capacity: model.contextWindow, model: selected.modelId,
    compactions,
    breakdown: contextBreakdown(used, estimate, usage),
    totals: {
      input: tokenCount(stats.tokens?.input), output: tokenCount(stats.tokens?.output),
      reasoning: reasoningTotal,
      cacheRead: tokenCount(stats.tokens?.cacheRead), cacheWrite: tokenCount(stats.tokens?.cacheWrite),
    },
    mix: finalizeMix(mix),
    cost: Number.isFinite(stats.cost) && stats.cost >= 0 ? stats.cost : null,
  };
}

/** @param {unknown} val */
function approxLen(val) {
  if (typeof val === "string") return val.length;
  if (val == null) return 0;
  try { return JSON.stringify(val).length; } catch { return 0; }
}

/** @param {{think: number, shell: number, files: number, compact: number}} mix @param {'think' | 'shell' | 'files' | 'compact'} bucket @param {number} chars */
function addMix(mix, bucket, chars) {
  if (chars > 0) mix[bucket] = (mix[bucket] ?? 0) + Math.round(chars / 4);
}

/** @param {{think: number, shell: number, files: number, compact: number}} mix */
function finalizeMix(mix) {
  /** @type {Partial<Record<'think' | 'shell' | 'files' | 'compact', number>>} */
  const out = {};
  for (const key of /** @type {const} */ (["think", "shell", "files", "compact"])) {
    if (mix[key] > 0) out[key] = mix[key];
  }
  return Object.keys(out).length ? out : null;
}

/** @param {unknown} name @returns {'shell' | 'files' | null} */
function classifyToolBucket(name) {
  const n = String(name ?? "").toLowerCase();
  if (!n) return null;
  if (/bash|shell|exec|command|terminal|run_command/.test(n)) return "shell";
  if (/read|write|edit|glob|grep|find|ls|file|patch|view|search/.test(n)) return "files";
  return null;
}

function findPiRoot() {
  for (const dir of (env.PATH ?? "").split(":")) {
    if (!isAbsolute(dir)) continue;
    let executable;
    try { executable = realpathSync(join(dir, "pi")); } catch { continue; }
    // npm's symlink and Homebrew's package wrapper.
    const prefix = dirname(dirname(executable));
    for (const root of [prefix, join(prefix, "libexec/lib/node_modules/@earendil-works/pi-coding-agent")]) {
      try {
        if (statSync(join(root, "dist/core/agent-session.js")).isFile()) return root;
      } catch { /* Different package layout. */ }
    }
  }
  return null;
}

/** @param {string} address @param {number} [timeout] */
export function readLocalTerminal(address, timeout = 1400) {
  if (!terminalAddress.test(address)) return null;
  const terminal = JSON.parse(execFileSync("hc", ["get", address, "--json"], { timeout, encoding: "utf8", maxBuffer: 2 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] }));
  return terminal.address === address ? terminal : null;
}

export function readLocalRegistry() {
  const core = (env.HC_SESSION ?? "").trim() || "default";
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(core)) return null;
  const state = env.XDG_STATE_HOME || join(homedir(), ".local/state");
  const registryPath = join(state, "herdr-core", core, "terminals.json");
  const info = statSync(registryPath);
  if (!info.isFile() || info.size > MAX_REGISTRY_BYTES) return null;
  return JSON.parse(readFileSync(registryPath, "utf8"));
}

/** @param {string} address */
function readNativeBinding(address) {
  const terminal = readLocalTerminal(address);
  if (terminal?.status?.app !== "pi") return null;
  const registry = readLocalRegistry();
  return registry ? bindPiSession(registry, terminal, env.PI_CODING_AGENT_DIR || join(homedir(), ".pi/agent"), env.PI_CODING_AGENT_SESSION_DIR) : null;
}

/** @returns {Record<string, number>} */
function loadCustomLimits() {
  try {
    const appHome = env.HERDR_APP_HOME || join(homedir(), ".config/herdr-app");
    const parsed = JSON.parse(readFileSync(join(appHome, "orbit.json"), "utf8"));
    const limits = parsed?.context?.limits;
    return limits && typeof limits === "object" && !Array.isArray(limits) ? limits : {};
  } catch {
    return {};
  }
}

/** @param {unknown} modelId @param {Record<string, number>} [customLimits] */
export function modelContextWindow(modelId, customLimits = {}) {
  const lower = String(modelId ?? "").toLowerCase();
  if (customLimits && typeof customLimits === "object") {
    const entries = Object.entries(customLimits).sort((a, b) => b[0].length - a[0].length);
    for (const [key, limit] of entries) {
      if (key && lower.includes(key.toLowerCase()) && Number.isSafeInteger(limit) && limit > 0) {
        return limit;
      }
    }
  }
  if (lower.includes("gemini")) return 1_000_000;
  if (lower.includes("deepseek-v4")) return 1_000_000;
  if (lower.includes("gpt-5") || lower.includes("gpt-6") || lower.includes("codex") || lower.includes("o3") || lower.includes("o4")) return 400_000;
  if (lower.includes("kimi") || lower.includes("moonshot")) return 256_000;
  if (lower.includes("claude") || lower.includes("glm") || lower.includes("sonnet") || lower.includes("opus") || lower.includes("haiku")) return 200_000;
  if (lower.includes("deepseek")) return 128_000;
  return 200_000;
}

/** @param {number | undefined} pid */
function openFilesForPid(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return [];
  try {
    const out = execFileSync("lsof", ["-Fn", "-p", String(pid)], {
      timeout: 1000,
      encoding: "utf8",
      maxBuffer: 2 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return out.split("\n").filter((line) => line.startsWith("n")).map((line) => line.slice(1));
  } catch {
    return [];
  }
}

/** @param {Registry | null} registry @param {Terminal} terminal @param {string} [agyDir] */
export function bindAgySession(registry, terminal, agyDir = join(homedir(), ".gemini", "antigravity-cli")) {
  let id = null;
  const pid = terminal?.foreground?.pid;
  const files = openFilesForPid(pid);
  const pathPattern = /antigravity-cli\/(?:conversations\/([a-f\d-]{36})\.db|brain\/([a-f\d-]{36})\b)/i;
  for (const file of files) {
    const match = pathPattern.exec(file);
    const candidate = match?.[1] || match?.[2];
    if (candidate && uuidPattern.test(candidate)) {
      id = candidate.toLowerCase();
      break;
    }
  }
  if (!id && registry) {
    const record = localResumeRecord(registry, terminal, String(terminal?.status?.app ?? ""));
    for (const arg of record?.argv ?? []) {
      if (typeof arg === "string" && uuidPattern.test(arg)) {
        id = arg.toLowerCase();
        break;
      }
    }
  }
  if (!id) return null;
  const path = join(agyDir, "brain", id, ".system_generated", "logs", "transcript_full.jsonl");
  try {
    const info = statSync(path);
    if (!info.isFile() || info.size > MAX_SESSION_BYTES) return null;
  } catch {
    return null;
  }
  return { id, path, pid: Number.isSafeInteger(pid) ? pid : 0 };
}

/** @param {string} path @param {Record<string, number>} [customLimits] */
export function measureAgySession(path, customLimits = {}) {
  const info = statSync(path);
  if (!info.isFile() || info.size > MAX_SESSION_BYTES) return { reason: "Session snapshot is too large or unavailable" };
  const raw = readFileSync(path, "utf8");
  const lines = raw.split("\n");
  const seenSteps = new Set();
  /** @type {number | null} */
  let totalIn = null;
  /** @type {number | null} */
  let totalOut = null;
  /** @type {number | null} */
  let totalReasoning = null;
  /** @type {number | null} */
  let totalCacheRead = null;
  let lastFound = false;
  /** @type {number | null} */
  let lastIn = null;
  /** @type {number | null} */
  let lastOut = null;
  /** @type {number | null} */
  let lastCacheRead = null;
  let model = "antigravity";
  let compactions = 0;
  const mix = { think: 0, shell: 0, files: 0, compact: 0 };

  for (const line of lines) {
    const isPlanner = line.includes('"PLANNER_RESPONSE"');
    const isCompact = line.includes("COMPACT");
    if (!isPlanner && !isCompact) continue;
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    if (!row || typeof row !== "object") continue;
    if (typeof row.type === "string" && row.type.includes("COMPACT")) {
      compactions += 1;
      addMix(mix, "compact", approxLen(row.content ?? row.summary));
      continue;
    }
    if (row.type !== "PLANNER_RESPONSE") continue;
    const step = row.step_index;
    if (Number.isSafeInteger(step)) {
      if (seenSteps.has(step)) continue;
      seenSteps.add(step);
    }
    if (row.thinking) addMix(mix, "think", approxLen(row.thinking));
    if (Array.isArray(row.tool_calls)) {
      for (const tc of row.tool_calls) {
        const b = classifyToolBucket(tc?.name);
        if (b) addMix(mix, b, approxLen(tc?.args ?? tc?.arguments));
      }
    }
    const inp = tokenCount(row.input_tokens);
    const out = tokenCount(row.output_tokens);
    const cacheRead = tokenCount(row.cache_read_tokens);
    if (inp !== null) totalIn = (totalIn ?? 0) + inp;
    if (out !== null) totalOut = (totalOut ?? 0) + out;
    if (cacheRead !== null) totalCacheRead = (totalCacheRead ?? 0) + cacheRead;
    if (inp !== null || out !== null || cacheRead !== null) {
      lastFound = true;
      lastIn = inp;
      lastOut = out;
      lastCacheRead = cacheRead;
      if (typeof row.model === "string" && row.model.trim()) model = row.model.trim();
    }
  }

  if (!lastFound) return { reason: "Waiting for first model response" };
  const used = (lastIn ?? 0) + (lastCacheRead ?? 0) + (lastOut ?? 0);
  const capacity = modelContextWindow(model, customLimits);
  return {
    used,
    capacity,
    model,
    compactions,
    breakdown: { input: lastIn, output: lastOut, cacheRead: lastCacheRead, cacheWrite: null, estimated: null, other: 0 },
    totals: { input: totalIn, output: totalOut, reasoning: null, cacheRead: totalCacheRead, cacheWrite: null },
    mix: finalizeMix(mix),
    cost: null,
  };
}

/** @param {string} dbPath @param {string | null} sessionId @param {string | null} cwd @param {Record<string, number>} [customLimits] @param {string} [previous] */
export async function measureOpenCodeSession(dbPath, sessionId, cwd, customLimits = {}, previous = undefined) {
  let info;
  try {
    info = statSync(dbPath);
    if (!info.isFile()) return { reason: "OpenCode database unavailable" };
  } catch {
    return { reason: "OpenCode database unavailable" };
  }
  const sqlite = await import("node:sqlite").catch(() => null);
  const DatabaseSync = sqlite?.DatabaseSync;
  if (!DatabaseSync) return { reason: "OpenCode database unavailable" };
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    let row = null;
    if (sessionId && openCodeSessionPattern.test(sessionId)) {
      row = db.prepare("SELECT id, directory, model, cost, tokens_input, tokens_output, tokens_reasoning, tokens_cache_read, tokens_cache_write, time_updated FROM session WHERE id = ?").get(sessionId);
    } else if (cwd) {
      row = db.prepare("SELECT id, directory, model, cost, tokens_input, tokens_output, tokens_reasoning, tokens_cache_read, tokens_cache_write, time_updated FROM session WHERE directory = ? ORDER BY time_updated DESC LIMIT 1").get(cwd);
    }
    if (!row) return { reason: "OpenCode session not found for workspace" };
    const revision = createHash("sha256").update(JSON.stringify([
      "opencode-v2",
      row.id,
      row.time_updated,
      row.tokens_input,
      row.tokens_output,
      row.tokens_reasoning,
      row.tokens_cache_read,
      row.tokens_cache_write,
    ])).digest("hex");
    if (previous && revision === previous) return { revision, unchanged: true };

    const messages = db.prepare("SELECT data FROM message WHERE session_id = ? ORDER BY time_created DESC LIMIT 20").all(row.id);
    /** @type {number | null} */
    let lastIn = null;
    /** @type {number | null} */
    let lastOut = null;
    /** @type {number | null} */
    let lastCacheRead = null;
    /** @type {number | null} */
    let lastCacheWrite = null;
    /** @type {number | null} */
    let lastTotal = null;
    let model = null;
    let foundMsg = false;

    for (const msgRow of messages) {
      let msg;
      try { msg = JSON.parse(String(msgRow.data ?? "")); } catch { continue; }
      if (msg?.role === "assistant" && msg.tokens && typeof msg.tokens === "object") {
        lastIn = tokenCount(msg.tokens.input);
        lastOut = tokenCount(msg.tokens.output);
        lastCacheRead = tokenCount(msg.tokens.cache?.read);
        lastCacheWrite = tokenCount(msg.tokens.cache?.write);
        lastTotal = tokenCount(msg.tokens.total);
        if (typeof msg.modelID === "string" && msg.modelID.trim()) model = msg.modelID.trim();
        else if (typeof msg.model?.id === "string" && msg.model.id.trim()) model = msg.model.id.trim();
        foundMsg = true;
        break;
      }
    }

    if (!model && row.model) {
      try {
        const parsedModel = JSON.parse(String(row.model));
        if (typeof parsedModel?.id === "string" && parsedModel.id.trim()) model = parsedModel.id.trim();
      } catch {
        if (typeof row.model === "string" && row.model.trim()) model = row.model.trim();
      }
    }
    if (!model) model = "opencode";

    const partsSum = (lastIn ?? 0) + (lastOut ?? 0) + (lastCacheRead ?? 0) + (lastCacheWrite ?? 0);
    const used = foundMsg ? (lastTotal ?? partsSum) : 0;
    if (!foundMsg) return { reason: "Waiting for first model response" };
    const other = Math.max(0, used - partsSum);
    const capacity = modelContextWindow(model, customLimits);
    let compactions = 0;
    const mix = { think: 0, shell: 0, files: 0, compact: 0 };
    try {
      const cRow = db.prepare("SELECT count(*) AS n FROM part WHERE session_id = ? AND data LIKE '%\"compaction\"%'").get(row.id);
      if (Number.isSafeInteger(cRow?.n) && cRow.n > 0) compactions = cRow.n;
      const parts = db.prepare("SELECT data FROM part WHERE session_id = ? ORDER BY time_created DESC LIMIT 300").all(row.id);
      for (const pRow of parts) {
        let part;
        try { part = JSON.parse(String(pRow.data ?? "")); } catch { continue; }
        if (!part || typeof part !== "object") continue;
        if (part.type === "reasoning") addMix(mix, "think", approxLen(part.text));
        else if (part.type === "compaction") addMix(mix, "compact", approxLen(part.text ?? part.summary));
        else if (part.type === "tool") {
          const b = classifyToolBucket(part.tool);
          if (b) addMix(mix, b, approxLen(part.state?.output ?? part.state?.input ?? part.text));
        }
      }
    } catch { /* Older/minimal OpenCode DB schema may omit part table. */ }
    return {
      used,
      capacity,
      model,
      compactions,
      breakdown: { input: lastIn, output: lastOut, cacheRead: lastCacheRead, cacheWrite: lastCacheWrite, estimated: null, other },
      totals: {
        input: tokenCount(row.tokens_input),
        output: tokenCount(row.tokens_output),
        reasoning: tokenCount(row.tokens_reasoning),
        cacheRead: tokenCount(row.tokens_cache_read),
        cacheWrite: tokenCount(row.tokens_cache_write),
      },
      mix: finalizeMix(mix),
      cost: typeof row.cost === "number" && Number.isFinite(row.cost) && row.cost >= 0 ? row.cost : null,
      revision,
    };
  } finally {
    db.close();
  }
}

/** @param {Registry | null} registry @param {Terminal} terminal @param {string} [claudeDir] */
export function bindClaudeSession(registry, terminal, claudeDir = join(homedir(), ".claude", "projects")) {
  const cwd = /** @type {{cwd?: string}} */ (terminal?.foreground ?? {}).cwd || /** @type {{cwd?: string}} */ (terminal ?? {}).cwd;
  if (typeof cwd !== "string" || !isAbsolute(cwd)) return null;
  const encoded = cwd.replace(/[^a-zA-Z0-9-]/g, "-");
  const candidates = encoded.startsWith("-") ? [encoded, encoded.slice(1)] : [encoded, `-${encoded}`];
  let projectDir = null;
  for (const name of candidates) {
    const dir = join(claudeDir, name);
    try {
      if (statSync(dir).isDirectory()) {
        projectDir = dir;
        break;
      }
    } catch { /* try next */ }
  }
  if (!projectDir) return null;

  let sessionId = null;
  if (registry) {
    const record = localResumeRecord(registry, terminal, String(terminal?.status?.app ?? ""));
    const args = record?.argv ?? [];
    for (const flag of ["--resume", "--session-id"]) {
      const ix = args.indexOf(flag);
      const val = ix > 0 ? args[ix + 1] : null;
      if (typeof val === "string" && safeSessionIdPattern.test(val)) {
        sessionId = val;
        break;
      }
    }
  }
  if (sessionId) {
    const exact = join(projectDir, `${sessionId}.jsonl`);
    try {
      const info = statSync(exact);
      if (info.isFile() && info.size <= MAX_SESSION_BYTES) {
        return { id: sessionId, path: exact, pid: terminal?.foreground?.pid ?? 0 };
      }
    } catch { /* fall back to newest */ }
  }

  let newest = null;
  try {
    for (const name of readdirSync(projectDir)) {
      if (!name.endsWith(".jsonl")) continue;
      const full = join(projectDir, name);
      try {
        const info = statSync(full);
        if (!info.isFile() || info.size > MAX_SESSION_BYTES) continue;
        if (!newest || info.mtimeMs > newest.mtimeMs) {
          newest = { id: name.slice(0, -6), path: full, mtimeMs: info.mtimeMs, pid: terminal?.foreground?.pid ?? 0 };
        }
      } catch { /* ignore */ }
    }
  } catch {
    return null;
  }
  return newest ? { id: newest.id, path: newest.path, pid: newest.pid } : null;
}

/** @param {string} path @param {Record<string, number>} [customLimits] */
export function measureClaudeSession(path, customLimits = {}) {
  const info = statSync(path);
  if (!info.isFile() || info.size > MAX_SESSION_BYTES) return { reason: "Session snapshot is too large or unavailable" };
  const raw = readFileSync(path, "utf8");
  const lines = raw.split("\n");
  /** @type {number | null} */
  let totalIn = null;
  /** @type {number | null} */
  let totalOut = null;
  /** @type {number | null} */
  let totalReasoning = null;
  /** @type {number | null} */
  let totalCacheRead = null;
  /** @type {number | null} */
  let totalCacheWrite = null;
  let lastFound = false;
  /** @type {number | null} */
  let lastIn = null;
  /** @type {number | null} */
  let lastOut = null;
  /** @type {number | null} */
  let lastCacheRead = null;
  /** @type {number | null} */
  let lastCacheWrite = null;
  let model = "claude";

  for (const line of lines) {
    if (!line.includes('"usage"') || !line.includes('"assistant"')) continue;
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    const msg = row?.message;
    const usage = msg?.usage;
    if (!usage || typeof usage !== "object") continue;
    if (row.type !== "assistant" && msg.role !== "assistant") continue;
    const inp = tokenCount(usage.input_tokens);
    const out = tokenCount(usage.output_tokens);
    const cacheRead = tokenCount(usage.cache_read_input_tokens);
    const cacheWrite = tokenCount(usage.cache_creation_input_tokens);
    if (inp !== null) totalIn = (totalIn ?? 0) + inp;
    if (out !== null) totalOut = (totalOut ?? 0) + out;
    if (cacheRead !== null) totalCacheRead = (totalCacheRead ?? 0) + cacheRead;
    if (cacheWrite !== null) totalCacheWrite = (totalCacheWrite ?? 0) + cacheWrite;
    if (inp !== null || out !== null || cacheRead !== null || cacheWrite !== null) {
      lastFound = true;
      lastIn = inp;
      lastOut = out;
      lastCacheRead = cacheRead;
      lastCacheWrite = cacheWrite;
      if (typeof msg.model === "string" && msg.model.trim()) model = msg.model.trim();
    }
  }

  if (!lastFound) return { reason: "Waiting for first model response" };
  const used = (lastIn ?? 0) + (lastOut ?? 0) + (lastCacheRead ?? 0) + (lastCacheWrite ?? 0);
  const capacity = modelContextWindow(model, customLimits);
  return {
    used,
    capacity,
    model,
    breakdown: { input: lastIn, output: lastOut, cacheRead: lastCacheRead, cacheWrite: lastCacheWrite, estimated: null, other: 0 },
    totals: { input: totalIn, output: totalOut, cacheRead: totalCacheRead, cacheWrite: totalCacheWrite },
    cost: null,
  };
}

/** @param {Terminal} terminal @param {string} [codexDir] */
export function bindCodexSession(terminal, codexDir = join(homedir(), ".codex", "sessions")) {
  const pid = terminal?.foreground?.pid;
  const files = openFilesForPid(pid);
  const baseNorm = codexDir.replace(/\/+$/, "");
  for (const file of files) {
    if (!file.endsWith(".jsonl")) continue;
    if (/\.codex\/sessions\/.*\.jsonl$/.test(file) || file.startsWith(`${baseNorm}/`)) {
      try {
        const info = statSync(file);
        if (info.isFile() && info.size <= MAX_SESSION_BYTES) {
          return { id: basename(file, ".jsonl"), path: file, pid: Number.isSafeInteger(pid) ? pid : 0 };
        }
      } catch { /* ignore */ }
    }
  }
  return null;
}

/** @param {string} path @param {Record<string, number>} [customLimits] */
export function measureCodexSession(path, customLimits = {}) {
  const info = statSync(path);
  if (!info.isFile() || info.size > MAX_SESSION_BYTES) return { reason: "Session snapshot is too large or unavailable" };
  const raw = readFileSync(path, "utf8");
  const lines = raw.split("\n");
  let model = "codex";
  /** @type {number | null} */
  let contextWindow = null;
  let lastFound = false;
  /** @type {number | null} */
  let lastIn = null;
  /** @type {number | null} */
  let lastOut = null;
  /** @type {number | null} */
  let lastCacheRead = null;
  /** @type {number | null} */
  let lastTotal = null;
  /** @type {number | null} */
  let totalIn = null;
  /** @type {number | null} */
  let totalOut = null;
  /** @type {number | null} */
  let totalReasoning = null;
  /** @type {number | null} */
  let totalCacheRead = null;

  for (const line of lines) {
    if (!line.includes('"turn_context"') && !line.includes('"token_count"')) continue;
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    if (row?.type === "turn_context" && typeof row.payload?.model === "string" && row.payload.model.trim()) {
      model = row.payload.model.trim();
      continue;
    }
    if (row?.type === "event_msg" && row.payload?.type === "token_count") {
      const tcInfo = row.payload.info;
      if (!tcInfo || typeof tcInfo !== "object") continue;
      const win = tokenCount(tcInfo.model_context_window);
      if (win !== null && win > 0) contextWindow = win;
      const last = tcInfo.last_token_usage;
      if (last && typeof last === "object") {
        const inp = tokenCount(last.input_tokens);
        const out = tokenCount(last.output_tokens);
        const cacheRead = tokenCount(last.cached_input_tokens);
        const total = tokenCount(last.total_tokens);
        if (inp !== null || out !== null || cacheRead !== null || total !== null) {
          lastFound = true;
          lastIn = inp;
          lastOut = out;
          lastCacheRead = cacheRead;
          lastTotal = total;
        }
      }
      const tot = tcInfo.total_token_usage;
      if (tot && typeof tot === "object") {
        totalIn = tokenCount(tot.input_tokens) ?? totalIn;
        totalOut = tokenCount(tot.output_tokens) ?? totalOut;
        totalReasoning = tokenCount(tot.reasoning_output_tokens) ?? totalReasoning;
        totalCacheRead = tokenCount(tot.cached_input_tokens) ?? totalCacheRead;
      }
    }
  }

  if (!lastFound) return { reason: "Waiting for first model response" };
  const partsSum = (lastIn ?? 0) + (lastOut ?? 0) + (lastCacheRead ?? 0);
  const used = lastTotal ?? partsSum;
  const capacity = contextWindow ?? modelContextWindow(model, customLimits);
  const other = Math.max(0, used - partsSum);
  return {
    used,
    capacity,
    model,
    breakdown: { input: lastIn, output: lastOut, cacheRead: lastCacheRead, cacheWrite: null, estimated: null, other },
    totals: { input: totalIn, output: totalOut, reasoning: totalReasoning, cacheRead: totalCacheRead, cacheWrite: null },
    cost: null,
  };
}

/** @param {string} [address] @param {string} [previous] */
async function run(address, previous) {
  if (!address || !terminalAddress.test(address)) return { reason: "Local agent terminal required" };
  const terminal = readLocalTerminal(address);
  if (!terminal) return { reason: "Local agent terminal required" };
  const app = String(terminal.status?.app ?? "").toLowerCase();

  if (app === "pi") {
    const bound = readNativeBinding(address);
    if (!bound) return { reason: "Native session not identified" };
    const file = realpathSync(bound.path);
    const stat = statSync(file);
    const root = findPiRoot();
    if (!root) return { reason: "Compatible Pi core not found" };
    const revision = createHash("sha256").update(JSON.stringify(["session-totals-v3", bound.pid, bound.start, file, stat.ino, stat.size, stat.mtimeMs, root])).digest("hex");
    if (revision === previous) return { revision, unchanged: true };
    const parent = dirname(dirname(file));
    const agentDir = basename(parent) === "sessions" ? dirname(parent) : env.PI_CODING_AGENT_DIR || join(homedir(), ".pi/agent");
    const result = await measurePiSession(file, agentDir, root, bound.id);
    const current = readNativeBinding(address);
    const after = statSync(file);
    if (!current || current.path !== bound.path || current.pid !== bound.pid || current.start !== bound.start
        || stat.ino !== after.ino || stat.size !== after.size || stat.mtimeMs !== after.mtimeMs) {
      return { reason: "Waiting for a stable session snapshot" };
    }
    return result.reason ? result : { ...result, revision };
  }

  let registry = null;
  try { registry = readLocalRegistry(); } catch { registry = null; }
  const customLimits = loadCustomLimits();

  if (app === "antigravity" || app === "agy") {
    const bound = bindAgySession(registry, terminal);
    if (!bound) return { reason: "Native session not identified" };
    const file = realpathSync(bound.path);
    const stat = statSync(file);
    const revision = createHash("sha256").update(JSON.stringify(["agy-v2", bound.id, file, stat.ino, stat.size, stat.mtimeMs])).digest("hex");
    if (revision === previous) return { revision, unchanged: true };
    const result = measureAgySession(file, customLimits);
    return result.reason ? result : { ...result, revision };
  }

  if (app === "opencode") {
    let sessionId = null;
    if (registry) {
      const record = localResumeRecord(registry, terminal, "opencode");
      const args = record?.argv ?? [];
      const ix = args.findIndex((arg) => arg === "--session" || arg === "-s");
      const candidate = ix > 0 ? args[ix + 1] : null;
      if (typeof candidate === "string" && openCodeSessionPattern.test(candidate)) {
        sessionId = candidate;
      }
    }
    const cwd = /** @type {{cwd?: string}} */ (terminal.foreground ?? {}).cwd || /** @type {{cwd?: string}} */ (terminal).cwd || null;
    const dbPath = join(env.XDG_DATA_HOME || join(homedir(), ".local/share"), "opencode/opencode.db");
    return await measureOpenCodeSession(dbPath, sessionId, cwd, customLimits, previous);
  }

  if (app === "claude" || app === "claude-code") {
    const bound = bindClaudeSession(registry, terminal);
    if (!bound) return { reason: "Native session not identified" };
    const file = realpathSync(bound.path);
    const stat = statSync(file);
    const revision = createHash("sha256").update(JSON.stringify(["claude-v1", bound.id, file, stat.ino, stat.size, stat.mtimeMs])).digest("hex");
    if (revision === previous) return { revision, unchanged: true };
    const result = measureClaudeSession(file, customLimits);
    return result.reason ? result : { ...result, revision };
  }

  if (app === "codex") {
    const bound = bindCodexSession(terminal);
    if (!bound) return { reason: "Native session not identified" };
    const file = realpathSync(bound.path);
    const stat = statSync(file);
    const revision = createHash("sha256").update(JSON.stringify(["codex-v1", bound.id, file, stat.ino, stat.size, stat.mtimeMs])).digest("hex");
    if (revision === previous) return { revision, unchanged: true };
    const result = measureCodexSession(file, customLimits);
    return result.reason ? result : { ...result, revision };
  }

  return { reason: "Native usage not supported here" };
}

if (argv[1] && import.meta.url === pathToFileURL(realpathSync(argv[1])).href) {
  // Offline by construction, even if a future Pi catalog ignores the option.
  env.PI_OFFLINE = "1";
  globalThis.fetch = async () => { throw new Error("Orbit native context is offline"); };
  try {
    console.log(JSON.stringify(await run(argv[2], argv[3])));
  } catch {
    console.log(JSON.stringify({ reason: "Native session data unavailable" }));
  }
}
