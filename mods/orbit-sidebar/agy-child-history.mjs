// Read only the bound parent's native spawn results, not other conversations.
// The transcript wire format is not public; unrecognized rows carry no evidence.
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const agyConversationId = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const maxLogBytes = 16 * 1024 * 1024;
const logDir = [".system_generated", "logs"];
const spawnMarker = "Created the following subagent:";
const receipt = /^Created At: [\dT:+.Z-]{1,40}\r?\nCompleted At: [\dT:+.Z-]{1,40}\r?\nCreated the following subagent:\r?\n(\{\r?\n[\s\S]{0,16384}?\r?\n\})(?:\r?\n|$)/;

/** @param {string} path */
function isExactFile(path) {
  try { return lstatSync(path).isFile() && realpathSync(path) === path; }
  catch { return false; }
}

/** @param {string} path */
function readBoundLog(path) {
  if (!isExactFile(path)) return "";
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size < 1 || stat.size > maxLogBytes) return "";
    const buffer = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < buffer.length) {
      const n = readSync(fd, buffer, offset, buffer.length - offset, offset);
      if (!n) return ""; // The log shrank during the read.
      offset += n;
    }
    return buffer.toString("utf8");
  } finally { closeSync(fd); }
}

/** @param {string} content @param {string} base @param {string} parent */
function childFromReceipt(content, base, parent) {
  const match = receipt.exec(content);
  if (!match) return null;
  try {
    const { conversationId: child, logAbsoluteUri: uri, workspaceUris } = JSON.parse(match[1]);
    if (typeof child !== "string" || !agyConversationId.test(child) || child.toLowerCase() === parent.toLowerCase()) return null;
    if (typeof uri !== "string" || !Array.isArray(workspaceUris)) return null;
    // Don't open any path supplied by a log. Compare it to the fixed local
    // layout and corroborate the ID with both expected native artifacts.
    const log = join(base, "brain", child, ...logDir, "transcript.jsonl");
    if (fileURLToPath(uri) !== log || !isExactFile(log) || !isExactFile(join(base, "conversations", `${child}.db`))) return null;
    return child.toLowerCase();
  } catch { return null; }
}

/** @param {{source?: string, status?: string, step_index: number, tool_calls?: {name?: string}[]}} row */
function spawnSlots(row) {
  if (row.source !== "MODEL" || row.status !== "DONE" || !Number.isSafeInteger(row.step_index) || !Array.isArray(row.tool_calls)) return new Set();
  return new Set(row.tool_calls.flatMap((call, i) => call?.name === "invoke_subagent" ? [row.step_index + i + 1] : []));
}

/** @param {string} parent @param {string} [dir] @returns {Set<string>} */
export function readAgyHistory(parent, dir = join(homedir(), ".gemini", "antigravity-cli")) {
  /** @type {Set<string>} */
  const found = new Set();
  if (!agyConversationId.test(parent)) return found;
  try {
    const base = realpathSync(dir);
    const lines = readBoundLog(join(base, "brain", parent, ...logDir, "transcript_full.jsonl")).split("\n");
    lines.pop(); // An append may leave the final record incomplete.
    /** @type {Set<number>} */
    let pending = new Set();
    for (const line of lines) {
      if (!line.includes('"PLANNER_RESPONSE"') && !line.includes('"USER_INPUT"') && !line.includes(spawnMarker)) continue;
      let row;
      try { row = JSON.parse(line); } catch { pending.clear(); continue; }
      if (row?.type === "PLANNER_RESPONSE") pending = spawnSlots(row);
      else if (row?.type === "USER_INPUT") pending.clear();
      else if (row?.type === "GENERIC" && row.source === "MODEL" && row.status === "DONE"
        && pending.delete(row.step_index) && typeof row.content === "string") {
        const child = childFromReceipt(row.content, base, parent);
        if (child) found.add(child);
      }
    }
  } catch { /* Missing/unsupported history does not invalidate hook records. */ }
  return found;
}
