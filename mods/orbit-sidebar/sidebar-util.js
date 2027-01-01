import { appHome, checking, home, layout, layoutOptions, readTextFile, run, setShared, shared, window } from "herdr";

export const SIDEBAR = { id: "sidebar" };
export const DEFAULT_SIDEBAR_WIDTH = 280;
export const expanded = (w) => typeof w === "number" && w >= 160;
export const railWidth = () => (window()?.platform === "macos" ? 76 : 44);
export const sidebarMode = () => (layoutOptions().sidebar_button === "hide" ? "hide" : "rail");
export const sidebarWidthKey = (name = shared("layout")) => JSON.stringify(["sidebar.width", name]);
export const resizeSidebar = (px) => run("layout.resize", { ...SIDEBAR, px });

const MARGIN = { id: "sheet-left-margin" };
export const hideSidebar = () => { run("layout.hide", SIDEBAR); run("layout.show", MARGIN); };
export const showSidebar = () => { run("layout.show", SIDEBAR); run("layout.hide", MARGIN); };

export function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

export function rememberWidth(root, sidebar) {
  if (!sidebar || (!sidebar.hidden && expanded(sidebar.size?.px))) return;
  const key = sidebarWidthKey();
  if (expanded(shared(key))) return;
  const width = sidebar.size?.px;
  if (expanded(width)) setShared(key, width);
}

export function toggleSidebar() {
  const root = layout();
  const sidebar = findNode(root, SIDEBAR.id);
  if (!sidebar) return;
  const width = sidebar.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
  if (sidebar.hidden || !expanded(width)) {
    rememberWidth(root, sidebar);
    const remembered = shared(sidebarWidthKey());
    resizeSidebar(expanded(width) ? width : expanded(remembered) ? remembered : DEFAULT_SIDEBAR_WIDTH);
    if (sidebar.hidden) showSidebar();
    return;
  }
  setShared(sidebarWidthKey(), width);
  if (sidebarMode() === "hide") hideSidebar();
  else resizeSidebar(railWidth());
}

export function expandHome(p) {
  if (!p) return "";
  if (p === "~") return home();
  if (p.startsWith("~/")) return `${home()}/${p.slice(2)}`;
  return p;
}

export function normalizePath(p) {
  return (p ?? "").replace(/\/+$/, "");
}

export function piSessionKey(folderPath) {
  const norm = normalizePath(folderPath).replace(/^\//, "").replace(/\//g, "-");
  return `--${norm}--`;
}

// One-time seamless migration from legacy `pm.*` localStorage keys to `orbit.*`.
export function readStorage(orbitKey, legacyKey, fallback = null) {
  const cur = localStorage.getItem(orbitKey);
  if (cur !== null) return cur;
  if (legacyKey) {
    const old = localStorage.getItem(legacyKey);
    if (old !== null) {
      if (!checking()) localStorage.setItem(orbitKey, old);
      return old;
    }
  }
  return fallback;
}

export const DEFAULT_CONFIG = {
  git: {
    pollSeconds: 45,
    remotes: {
      github: { enabled: true, cli: "gh" },
      forgejo: { enabled: false, instances: [] },
      gitea: { enabled: false, instances: [] },
    },
  },
  quota: {
    pollSeconds: 180,
    piSubscriptionFile: "~/.pi/agent/subscription-usage.json",
    piSessions: true,
    limits: {},
  },
};

export async function loadOrbitConfig() {
  try {
    const raw = (await readTextFile(`${appHome()}/orbit.json`)) ?? (await readTextFile(`${appHome()}/pm-hub.json`));
    if (!raw) return DEFAULT_CONFIG;
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_CONFIG,
      ...parsed,
      git: {
        ...DEFAULT_CONFIG.git,
        ...(parsed.git ?? {}),
        remotes: { ...DEFAULT_CONFIG.git.remotes, ...(parsed.git?.remotes ?? {}) },
      },
      quota: { ...DEFAULT_CONFIG.quota, ...(parsed.quota ?? {}) },
    };
  } catch {
    return DEFAULT_CONFIG;
  }
}

export function spaceFolder(space, allPanes) {
  const tabIds = new Set((space.tabs ?? []).map((t) => t.id));
  const cwd = allPanes.find((p) => tabIds.has(p.tab) && p.cwd)?.cwd;
  return normalizePath(cwd || space.folder);
}

export function formatCountdown(targetEpochMs) {
  if (!targetEpochMs || !Number.isFinite(targetEpochMs)) return "";
  const diffSec = Math.max(0, Math.floor((targetEpochMs - Date.now()) / 1000));
  if (diffSec < 60) return "<1m";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h${mins % 60 ? `${mins % 60}m` : ""}`;
  const days = Math.floor(hours / 24);
  return `${days}d${hours % 24 ? `${hours % 24}h` : ""}`;
}

// --- Deterministic Privacy Mode masking (shared "orbit.privacy.enabled") ---
export const MASKED_MONEY = "$••.••";

export function isPrivacyEnabled() {
  return shared("orbit.privacy.enabled") === true;
}

export function fnv1a(str) {
  let h = 0x811c9dc5;
  const s = String(str ?? "");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function maskAlias(prefix, raw) {
  const key = String(raw ?? "").trim().toLowerCase();
  const n = (fnv1a(key) % 99) + 1;
  return `${prefix}-${n < 10 ? "0" : ""}${n}`;
}

export function maskProject(name) {
  if (!isPrivacyEnabled() || !name) return name ?? "";
  return maskAlias("project", name);
}

export function maskBranch(branch) {
  if (!isPrivacyEnabled() || !branch) return branch ?? "";
  const lower = String(branch).trim().toLowerCase();
  if (lower === "main" || lower === "master" || lower === "develop" || lower === "dev" || lower === "(detached)") {
    return branch;
  }
  return maskAlias("branch", branch);
}

export function maskFolderPath(p) {
  if (!isPrivacyEnabled() || !p) return p ?? "";
  return `~/…/${maskAlias("project", p)}`;
}

export function maskAgentTitle(title, fallbackKey = "") {
  if (!isPrivacyEnabled()) return title ?? "";
  const raw = String(title ?? "").trim() || String(fallbackKey ?? "");
  if (!raw) return "";
  return maskAlias("task", raw);
}

// --- Mark Agent Unread (shared "orbit.agents.unread": map of address -> timestamp) ---
const UNREAD_KEY = "orbit.agents.unread";

export function readUnreadMap() {
  const cur = shared(UNREAD_KEY);
  if (cur && typeof cur === "object" && !Array.isArray(cur)) return cur;
  try {
    const raw = localStorage.getItem(UNREAD_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return {};
}

export function writeUnreadMap(next) {
  if (checking()) return;
  const clean = next && typeof next === "object" && !Array.isArray(next) ? next : {};
  setShared(UNREAD_KEY, clean);
  try {
    localStorage.setItem(UNREAD_KEY, JSON.stringify(clean));
  } catch {}
}

export function toggleAgentUnread(address) {
  if (!address || checking()) return false;
  const cur = readUnreadMap();
  const next = { ...cur };
  let isNowUnread = false;
  if (next[address]) {
    delete next[address];
  } else {
    next[address] = Date.now();
    isNowUnread = true;
  }
  writeUnreadMap(next);
  return isNowUnread;
}

export function pruneUnreadMap(allAgents, prevStatusMap) {
  const cur = readUnreadMap();
  const liveByAddr = new Map((allAgents ?? []).map((a) => [a.address, a]));
  let changed = false;
  const next = {};

  for (const [addr, ts] of Object.entries(cur)) {
    const agent = liveByAddr.get(addr);
    if (!agent) {
      changed = true;
      continue;
    }
    const prevStatus = prevStatusMap?.get(addr);
    const transitionedToWorking = agent.status === "working" && (
      (prevStatus !== undefined && prevStatus !== "working")
      || (typeof agent.since === "number" && typeof ts === "number" && agent.since > ts)
    );
    if (transitionedToWorking) {
      changed = true;
      continue;
    }
    next[addr] = ts;
  }

  if (prevStatusMap) {
    for (const addr of [...prevStatusMap.keys()]) {
      if (!liveByAddr.has(addr)) prevStatusMap.delete(addr);
    }
    for (const a of allAgents ?? []) {
      prevStatusMap.set(a.address, a.status);
    }
  }

  return { map: changed ? next : cur, changed };
}
