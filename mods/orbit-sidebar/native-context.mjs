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
  return {
    used, capacity: model.contextWindow, model: selected.modelId,
    breakdown: contextBreakdown(used, estimate, usage),
    totals: {
      input: tokenCount(stats.tokens?.input), output: tokenCount(stats.tokens?.output),
      cacheRead: tokenCount(stats.tokens?.cacheRead), cacheWrite: tokenCount(stats.tokens?.cacheWrite),
    },
    cost: Number.isFinite(stats.cost) && stats.cost >= 0 ? stats.cost : null,
  };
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

/** @param {string} [address] @param {string} [previous] */
async function run(address, previous) {
  if (!address || !terminalAddress.test(address)) return { reason: "Local Pi terminal required" };
  const bound = readNativeBinding(address);
  if (!bound) return { reason: "Native session not identified" };
  const file = realpathSync(bound.path);
  const stat = statSync(file);
  const root = findPiRoot();
  if (!root) return { reason: "Compatible Pi core not found" };
  const revision = createHash("sha256").update(JSON.stringify(["session-totals-v2", bound.pid, bound.start, file, stat.ino, stat.size, stat.mtimeMs, root])).digest("hex");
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
