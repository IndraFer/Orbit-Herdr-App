// Opt-in recorder for engine-native events. Never saves raw hook input, paths,
// prompts, output, or credentials. Invoked as: node native-hook-children.mjs <engine>.
import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import nodeProcess from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { agyConversationId, readAgyHistory } from "./agy-child-history.mjs";

const process = /** @type {{argv: string[], execPath: string, ppid: number, getuid?: () => number, stdin: AsyncIterable<string> & {setEncoding: (encoding: string) => void}}} */ (/** @type {unknown} */ (nodeProcess));
const names = { antigravity: "Antigravity", claude: "Claude Code", codex: "Codex" };
/** @type {Record<string, Engine>} */
const engines = { agy: "antigravity", antigravity: "antigravity", "antigravity-cli": "antigravity", claude: "claude", "claude-code": "claude", codex: "codex" };
const token = /^[a-zA-Z0-9_-]{1,100}$/;
const lease = 90000;
const retention = 7 * 86400000;
const maxInput = 2 * 1024 * 1024;
export const hookRoot = join(homedir(), ".cache", "orbit-herdr", "subagents-v1");

/** @typedef {'antigravity' | 'claude' | 'codex'} Engine */
/** @typedef {{pid: number, stamp: number, name: string, ppid?: number}} Owner */
/** @typedef {{kind: 'bind' | 'unbind', root: string} | {kind: 'running' | 'done' | 'recorded', root: string, id: string, name: string}} HookEvent */
/** @typedef {{source: string, counts: Partial<Record<'running' | 'done' | 'recorded', number>>, rows: {name: string, status: 'running'}[]}} HookChildren */

/** @param {unknown} app @returns {Engine | null} */
export function hookEngine(app) {
  return typeof app === "string" && Object.hasOwn(engines, app) ? engines[/** @type {keyof typeof engines} */ (app)] : null;
}

/** @param {Engine} engine @param {Record<string, unknown>} raw @returns {HookEvent | null} */
export function projectHook(engine, raw) {
  if (!raw || typeof raw !== "object") return null;
  if (engine === "antigravity") {
    const { hookEventName, rootConversationId: root, conversationId: id } = raw;
    if (hookEventName !== "SessionStart" && hookEventName !== "PreInvocation") return null;
    if (typeof root !== "string" || !agyConversationId.test(root) || typeof id !== "string" || !agyConversationId.test(id)) return null;
    return root === id ? { kind: "bind", root } : { kind: "recorded", root, id, name: "Sub-agent" };
  }
  const { hook_event_name: event, session_id: root, agent_id: id, agent_type: type } = raw;
  if (typeof root !== "string" || !token.test(root)) return null;
  if (event === "SessionStart" || event === "UserPromptSubmit" || (engine === "codex" && event === "Interrupt")) return { kind: "bind", root };
  if (event === "SessionEnd") return { kind: "unbind", root };
  if ((event !== "SubagentStart" && event !== "SubagentStop") || typeof id !== "string" || !token.test(id) || id === root) return null;
  const name = typeof type === "string" && /^[\w.:-]{1,48}$/.test(type) ? type : "Sub-agent";
  return { kind: event === "SubagentStart" ? "running" : "done", root, id, name };
}

/** @param {number} pid @returns {Owner | null} */
export function readHookProcess(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 1) return null;
  try {
    const line = execFileSync("/bin/ps", ["-p", String(pid), "-o", "pid=,ppid=,lstart=,comm="], {
      env: { LC_ALL: "C", TZ: "UTC" }, timeout: 300, maxBuffer: 8192, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    const m = /^(\d+)\s+(\d+)\s+(\w{3} \w{3} +\d+ \d\d:\d\d:\d\d \d{4})\s+([^\r\n]+)$/.exec(line);
    const stamp = m ? Date.parse(`${m[3]} UTC`) : NaN;
    if (Number.isFinite(stamp) && m && Number(m[1]) === pid) return { pid, ppid: Number(m[2]), stamp, name: basename(m[4]) };
  } catch { /* Process exited, unsupported OS, or timed out. */ }
  return null;
}

/** @param {Engine} engine @param {number} pid @param {(pid: number) => Owner | null | undefined} [probe] */
export function hookOwner(engine, pid, probe = readHookProcess) {
  // Don't climb past the nearest engine: an independent CLI launched inside
  // another engine must not overwrite the outer engine's session binding.
  for (let depth = 0; pid > 1 && depth < 10; depth++) {
    const row = probe(pid);
    if (!row) break;
    if (hookEngine(row.name) === engine) return row;
    if (!row.ppid || row.ppid === pid) break;
    pid = row.ppid;
  }
  return null;
}

/** @param {string} root @param {boolean} writable */
async function journal(root, writable) {
  const uid = process.getuid?.();
  if (uid == null) return null;
  if (writable) mkdirSync(root, { recursive: true, mode: 0o700 });
  const dir = lstatSync(root);
  if (!dir.isDirectory() || dir.uid !== uid || (dir.mode & 0o077) !== 0) return null;
  const path = join(root, "events.db");
  const file = lstatSync(path, { throwIfNoEntry: false });
  if (file ? !file.isFile() || file.uid !== uid || file.size > 8 * 1024 * 1024 : !writable) return null;
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(path, { readOnly: !writable });
  try {
    db.exec("PRAGMA busy_timeout = 250");
    if (writable) db.exec(`
      CREATE TABLE IF NOT EXISTS roots (engine TEXT, owner TEXT, root TEXT, at INTEGER, PRIMARY KEY(engine, owner));
      CREATE TABLE IF NOT EXISTS children (engine TEXT, root TEXT, id TEXT, owner TEXT, kind TEXT, name TEXT, at INTEGER, PRIMARY KEY(engine, root, id));
    `);
  } catch (error) { db.close(); throw error; }
  return db;
}

/** @param {Owner} owner */
const key = ({ pid, stamp }) => `${pid}:${stamp}`;

/** @param {string} path @param {Engine} engine @param {Owner} owner @param {HookEvent} event */
export async function saveHook(path, engine, owner, event, now = Date.now()) {
  if (hookEngine(owner.name) !== engine) return;
  const db = await journal(path, true);
  if (!db) return;
  try {
    if (event.kind === "bind") {
      db.prepare(`INSERT INTO roots VALUES (?, ?, ?, ?) ON CONFLICT(engine, owner) DO UPDATE
        SET root=excluded.root, at=excluded.at WHERE excluded.at >= roots.at`).run(engine, key(owner), event.root, now);
    } else if (event.kind === "unbind") {
      db.prepare("UPDATE roots SET root='', at=? WHERE engine=? AND owner=? AND root=? AND at<=?")
        .run(now, engine, key(owner), event.root, now);
    } else if ("id" in event) {
      db.prepare(`INSERT INTO children VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(engine, root, id) DO UPDATE
        SET owner=excluded.owner, kind=excluded.kind, name=excluded.name, at=excluded.at
        WHERE excluded.at > children.at OR (excluded.at=children.at AND excluded.kind='done')`)
        .run(engine, event.root, event.id, key(owner), event.kind, event.name, now);
    }
    db.prepare("DELETE FROM roots WHERE at<? OR rowid IN (SELECT rowid FROM roots ORDER BY at DESC, rowid DESC LIMIT -1 OFFSET 256)").run(now - retention);
    db.prepare("DELETE FROM children WHERE at<? OR rowid IN (SELECT rowid FROM children ORDER BY at DESC, rowid DESC LIMIT -1 OFFSET 4096)").run(now - retention);
  } finally { db.close(); }
}

/** @param {string} path @param {Engine} engine @param {Owner} owner @param {boolean} active @returns {Promise<HookChildren | null>} */
export async function readHookChildren(path, engine, owner, active, now = Date.now()) {
  if (hookEngine(owner.name) !== engine) return null;
  const db = await journal(path, false).catch(() => /** @type {null} */ (null));
  if (!db) return null;
  try {
    const ownerKey = key(owner);
    if (engine === "antigravity") return readAgyChildren(db, ownerKey, now);
    const data = db.prepare(`SELECT child.owner, child.kind, child.name, child.at, parent.at AS bound_at
      FROM roots AS parent JOIN children AS child ON child.engine=parent.engine AND child.root=parent.root
      WHERE parent.engine=? AND parent.owner=? AND parent.at>=? AND child.at>=?
      ORDER BY child.at DESC LIMIT 512`).all(engine, ownerKey, now - retention, now - retention);
    if (!data.length) return null;
    /** @type {HookChildren} */
    const result = { source: names[engine], counts: {}, rows: [] };
    for (const row of data) {
      const live = active && row.owner === ownerKey && typeof row.at === "number" && typeof row.bound_at === "number"
        && row.at >= row.bound_at && row.at <= now && now - row.at < lease;
      const status = row.kind === "done" ? "done" : row.kind === "running" && live ? "running" : "recorded";
      result.counts[status] = (result.counts[status] ?? 0) + 1;
      if (status === "running" && result.rows.length < 4) {
        const name = typeof row.name === "string" && /^[\w.:-]{1,48}$/.test(row.name) ? row.name : "Sub-agent";
        result.rows.push({ name, status });
      }
    }
    return result;
  } finally { db.close(); }
}

/** @param {NonNullable<Awaited<ReturnType<typeof journal>>>} db @param {string} owner @param {number} now @returns {HookChildren | null} */
function readAgyChildren(db, owner, now) {
  const binding = db.prepare("SELECT root FROM roots WHERE engine='antigravity' AND owner=? AND at>=?");
  const parent = binding.get(owner, now - retention)?.root;
  if (typeof parent !== "string" || !agyConversationId.test(parent)) return null;
  const ids = readAgyHistory(parent);
  const observed = db.prepare("SELECT id FROM children WHERE engine='antigravity' AND root=? AND at>=?")
    .all(parent, now - retention);
  for (const { id } of observed) {
    if (typeof id === "string" && agyConversationId.test(id)) ids.add(id.toLowerCase());
  }
  if (!ids.size || binding.get(owner, now - retention)?.root !== parent) return null;
  return { source: names.antigravity, counts: { recorded: ids.size }, rows: [] };
}

/** @param {Engine} engine */
async function recordStdin(engine) {
  const now = Date.now();
  let raw = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) {
    raw += chunk;
    if (raw.length > maxInput) return;
  }
  const event = projectHook(engine, JSON.parse(raw));
  if (!event) return;
  const owner = hookOwner(engine, process.ppid);
  if (owner) await saveHook(hookRoot, engine, owner, event, now);
}

/** @param {string} value */
const quote = (value) => `'${value.replaceAll("'", `'"'"'`)}'`;

/** @param {Engine} engine */
export function hookConfig(engine) {
  const command = [process.execPath, fileURLToPath(import.meta.url), engine].map(quote).join(" ");
  const handler = { type: "command", command, timeout: 5 };
  if (engine === "antigravity") return { "orbit-subagents": { SessionStart: [handler], PreInvocation: [handler] } };
  const events = ["SessionStart", "SessionEnd", "UserPromptSubmit", "SubagentStart", "SubagentStop"];
  if (engine === "codex") events.push("Interrupt");
  return { hooks: Object.fromEntries(events.map((event) => [event, [{ hooks: [handler] }]])) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const template = process.argv[2] === "--config" ? hookEngine(process.argv[3]) : null;
  if (template) console.log(JSON.stringify(hookConfig(template), null, 2));
  else {
    try {
      const engine = hookEngine(process.argv[2]);
      if (engine) await recordStdin(engine);
    } catch { /* Recording is optional and must not change engine behavior. */ }
    console.log("{}");
  }
}
