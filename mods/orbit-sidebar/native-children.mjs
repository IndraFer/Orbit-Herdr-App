// One bounded local snapshot for the Orbit panels. No terminal output, run
// commands, task descriptions, provider calls, or session paths leave it.
import { lstatSync, opendirSync, readFileSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import nodeProcess from "node:process";
import { pathToFileURL } from "node:url";
import { bindPiSession, localResumeRecord, readLocalRegistry, readLocalTerminal } from "./native-context.mjs";
import { hookEngine, hookRoot, readHookChildren, readHookProcess } from "./native-hook-children.mjs";

const MAX_PARENTS = 8;
const MAX_METADATA = 512;
const META_BYTES = 256 * 1024;
const rowsMax = 4;
const localAddress = /^t[1-9]\d*$/;
const runKey = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const openCodeId = /^ses_[A-Za-z0-9]{1,120}$/;
const activeMs = 90000;
const process = /** @type {{argv: string[], env: Record<string,string | undefined>, getuid?: () => number, kill: (pid: number, signal: number) => void}} */ (/** @type {unknown} */ (nodeProcess));

/** @typedef {'done' | 'failed' | 'running' | 'queued' | 'recorded'} ChildState */
/** @typedef {{source: string, counts: Partial<Record<ChildState, number>>, rows: {name: string, status: ChildState}[]}} Children */
/** @typedef {Parameters<typeof localResumeRecord>[0]} Registry */
/** @typedef {Parameters<typeof localResumeRecord>[1]} Terminal */
/** @typedef {new (path: string, options: {readOnly: boolean}) => {prepare: (sql: string) => {get: (id: string) => object | undefined}, close: () => void}} Sqlite */

/** @param {number} pid */
function pidAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 1) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

/** @param {unknown} status @param {boolean} live @param {boolean} queued @returns {ChildState} */
function runStatus(status, live, queued) {
  switch (status) {
    case "complete": return "done";
    case "failed": return "failed";
    case "running": return live ? "running" : "recorded";
    case "pending": return live || queued ? "queued" : "recorded";
    default: return "recorded";
  }
}

/** @param {string} root @param {Set<string>} parents */
export function readPiChildren(root, parents, now = Date.now(), alive = pidAlive) {
  /** @type {Map<string, Children>} */
  const results = new Map();
  if (!parents.size) return results;
  const candidates = [];
  let dir;
  try {
    if (!lstatSync(root).isDirectory()) return results;
    dir = opendirSync(root);
    for (let i = 0; i < MAX_METADATA; i++) {
      const entry = dir.readSync();
      if (!entry) break;
      if (!entry.isDirectory() || !runKey.test(entry.name)) continue;
      const file = join(root, entry.name, "status.json");
      try {
        const stat = lstatSync(file);
        if (stat.isFile() && stat.size <= META_BYTES) candidates.push({ file, id: entry.name, mtime: stat.mtimeMs });
      } catch { /* Older and incomplete runs may have been removed. */ }
    }
  } catch { return results; }
  finally { dir?.closeSync(); }
  candidates.sort((a, b) => b.mtime - a.mtime);
  for (const item of candidates) {
    let run;
    try { run = JSON.parse(readFileSync(item.file, "utf8")); } catch { continue; }
    if (run?.runId !== item.id || !parents.has(run.sessionId) || !Array.isArray(run.steps)) continue;
    const fresh = Number.isFinite(run.lastUpdate) && now - run.lastUpdate <= activeMs && run.lastUpdate <= now + 5000;
    const live = run.state === "running" && fresh && run.deadlineAt > now && alive(run.pid);
    /** @type {Children} */
    const source = results.get(run.sessionId) ?? { source: "pi-subagents", counts: {}, rows: [] };
    for (const step of run.steps.slice(0, 64)) {
      if (!step || typeof step !== "object" || String(step.agent ?? "").startsWith("expand:")) continue;
      const status = runStatus(step.status, live, fresh && run.state === "queued");
      source.counts[status] = (source.counts[status] ?? 0) + 1;
      if ((status === "running" || status === "queued") && source.rows.length < rowsMax) {
        const name = typeof step.agent === "string" && /^[\w.-]{1,48}$/.test(step.agent) ? step.agent : "Sub-agent";
        source.rows.push({ name, status });
      }
    }
    if (Object.keys(source.counts).length) results.set(run.sessionId, source);
  }
  return results;
}

/** @param {Registry} registry @param {Terminal} terminal */
export function bindOpenCodeSession(registry, terminal) {
  const record = localResumeRecord(registry, terminal, "opencode");
  const args = record?.argv ?? [];
  const ix = args.findIndex((arg) => arg === "--session" || arg === "-s");
  const id = ix > 0 ? args[ix + 1] : null;
  return typeof id === "string" && openCodeId.test(id) ? id : null;
}

/** @param {string} path @param {string} parent @param {Sqlite | undefined} db @returns {Children | null} */
export function readOpenCodeChildren(path, parent, db) {
  // Node's built-in SQLite is optional. 'db' is injected by the CLI/fixture;
  // only query a local, read-only database and never inspect message parts.
  if (!openCodeId.test(parent) || !db) return null;
  const owned = new db(path, { readOnly: true });
  try {
    const row = /** @type {{n?: number} | undefined} */ (owned.prepare("SELECT count(*) AS n FROM session WHERE parent_id = ?").get(parent));
    const n = row?.n;
    return typeof n === "number" && n > 0 ? { source: "OpenCode", counts: { recorded: n }, rows: [] } : null;
  } finally { owned.close(); }
}

function piRoot() {
  const temp = process.env.PI_SUBAGENTS_TEMP_ROOT?.trim();
  const uid = process.getuid?.();
  if (!temp && uid == null) return null;
  return join(temp ? resolve(temp) : join(tmpdir(), `pi-subagents-uid-${uid}`), "async-subagent-runs");
}

/** @param {Registry | null} registry @param {string} address @param {string} app */
function bind(registry, address, app) {
  const terminal = readLocalTerminal(address, 500);
  if (terminal?.status?.app !== app || terminal.state !== "live") return null;
  const created = terminal.created_ms;
  const pid = terminal.foreground?.pid;
  if (typeof created !== "number" || typeof pid !== "number") return null;
  const engine = hookEngine(app);
  if (engine) {
    const owner = readHookProcess(pid);
    if (!owner || hookEngine(owner.name) !== engine) return null;
    const status = /** @type {{state?: string}} */ (terminal.status).state;
    return { created, pid, id: String(owner.stamp), owner, engine, active: status === "working" || status === "blocked" };
  }
  if (!registry) return null;
  if (app === "opencode") {
    const id = bindOpenCodeSession(registry, terminal);
    return id ? { created, pid, id } : null;
  }
  const binding = bindPiSession(registry, terminal, process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi/agent"), process.env.PI_CODING_AGENT_SESSION_DIR);
  if (!binding?.path || !isAbsolute(binding.path)) return null;
  return { created, pid, id: realpathSync(binding.path), start: binding.start };
}

/** @param {string[]} specs */
async function snapshot(specs) {
  const registry = localRegistry();
  const owners = [];
  for (const spec of specs.slice(0, MAX_PARENTS)) {
    const [app, address] = spec.split(":");
    if (!localAddress.test(address ?? "") || (app !== "pi" && app !== "opencode" && !hookEngine(app))) continue;
    try {
      const row = bind(registry, address, app);
      if (row) owners.push({ ...row, app, address });
    } catch { /* One unresolved terminal does not clear other results. */ }
  }
  const root = piRoot();
  const pi = root ? readPiChildren(root, new Set(owners.filter((x) => x.app === "pi").map((x) => x.id))) : new Map();
  const dbPath = join(process.env.XDG_DATA_HOME || join(homedir(), ".local/share"), "opencode/opencode.db");
  const db = owners.some((x) => x.app === "opencode") ? (await import("node:sqlite").catch(() => /** @type {null} */ (null)))?.DatabaseSync : undefined;
  const updatedRegistry = localRegistry();
  /** @type {Record<string, Children & {app: string, created: number, pid: number, expires: number}>} */
  const results = {};
  for (const owner of owners) {
    const { address, id, app, created, pid, start } = owner;
    try {
      const data = owner.engine && owner.owner
        ? await readHookChildren(hookRoot, owner.engine, owner.owner, owner.active)
        : app === "pi" ? pi.get(id) : readOpenCodeChildren(dbPath, id, db);
      if (!data) continue;
      const current = bind(updatedRegistry, address, app);
      if (current?.created !== created || current.pid !== pid || current.id !== id || current.start !== start || current.active !== owner.active) continue;
      results[address] = { ...data, app, created, pid, expires: Date.now() + 35000 };
    } catch { /* Unsupported database or binding changed during the read. */ }
  }
  return results;
}

function localRegistry() {
  try { return readLocalRegistry(); } catch { return null; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try { console.log(JSON.stringify(await snapshot(process.argv.slice(2)))); }
  catch { console.log("{}"); }
}
