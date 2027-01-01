import { div, image, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { agents, exec, focused, hc, panes, run, setShared, shared, spaces, window } from "herdr";

export function age(ms) {
  const m = Math.floor(Math.max(0, ms) / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

export function stripAnsi(text) {
  return (text ?? "")
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\r/g, "");
}

export function appIcon(program, size, t) {
  if (!program?.icon) return null;
  return program.tint
    ? svg(program.icon).size(size).flex_none().text_color(t.foreground)
    : image(program.icon).size(size).flex_none();
}

export function folderName(path) {
  const clean = (path ?? "").replace(/\/+$/, "");
  if (!clean) return "";
  return clean.split("/").pop() || clean;
}

// ── Privacy Mode helpers ────────────────────────────────────────────────────

const MAIN_BRANCHES = new Set(["main", "master", "(detached)", "—", "HEAD"]);

function shortHash(str) {
  let h = 2166136261;
  const s = String(str ?? "");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const n = (h >>> 0) % 256;
  return n.toString(16).toUpperCase().padStart(2, "0");
}

export function isPrivacyMode() {
  return shared("orbit.privacy.enabled") === true;
}

export function maskProject(name) {
  const raw = String(name ?? "").trim();
  if (!raw || !isPrivacyMode()) return raw;
  if (raw === "Workspace" || raw === "~" || raw === "—") return raw;
  return `Project-${shortHash(raw)}`;
}

export function maskBranch(branch) {
  const raw = String(branch ?? "").trim();
  if (!raw || !isPrivacyMode()) return raw;
  if (MAIN_BRANCHES.has(raw)) return raw;
  return `branch-${shortHash(raw).toLowerCase()}`;
}

export function maskPath(path) {
  const raw = String(path ?? "").trim();
  if (!raw || !isPrivacyMode()) return raw;
  if (raw === "—") return raw;
  const base = folderName(raw);
  return base ? `~/•••/${maskProject(base)}` : "~/•••";
}

export function maskRemote(remote, fallbackPath = "") {
  if (!isPrivacyMode()) {
    if (remote?.host) return `${remote.host}/${remote.owner || ""}/${remote.repo || ""}`;
    return fallbackPath || "";
  }
  if (remote?.provider && remote.provider !== "local") {
    return `${remote.label || "Remote"}/•••/•••`;
  }
  return maskPath(fallbackPath) || "~/•••";
}

export function maskUrl(url) {
  const raw = String(url ?? "").trim();
  if (!raw || !isPrivacyMode()) return raw;
  return "https://•••/•••";
}

export function formatUsd(val) {
  if (isPrivacyMode()) return "$•••";
  const n = Number(val ?? 0);
  if (!Number.isFinite(n)) return "$0.00";
  const sign = n < 0 ? "-" : "";
  const [intPart, decPart] = Math.abs(n).toFixed(2).split(".");
  return `${sign}$${intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${decPart}`;
}

// ── Unread agents helpers ───────────────────────────────────────────────────

export function getUnreadAgentsMap() {
  const raw = shared("orbit.agents.unread");
  const out = new Map();
  if (!raw) return out;
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === "string" && item) out.set(item, true);
      else if (item && typeof item === "object" && item.address) out.set(item.address, item);
    }
  } else if (typeof raw === "object") {
    for (const [k, v] of Object.entries(raw)) {
      if (v) out.set(k, v);
    }
  }
  return out;
}

export function markAgentRead(address) {
  if (!address) return;
  const raw = shared("orbit.agents.unread");
  if (!raw) return;
  if (Array.isArray(raw)) {
    setShared(
      "orbit.agents.unread",
      raw.filter((item) => (typeof item === "string" ? item !== address : item?.address !== address))
    );
  } else if (typeof raw === "object") {
    const next = { ...raw };
    delete next[address];
    setShared("orbit.agents.unread", next);
  }
}

export function markAllAgentsRead() {
  const raw = shared("orbit.agents.unread");
  if (!raw) return;
  setShared("orbit.agents.unread", Array.isArray(raw) ? [] : {});
}

// ── Workspace & viewer helpers ──────────────────────────────────────────────

export function activeSpaceLocation(overrideCwd = null) {
  const space = spaces().find((s) => s.active);
  const f = focused();
  const allPanes = panes();
  const pane = f?.pane ? allPanes.find((p) => p.pane === f.pane) : null;
  const on = f?.pane === null
    ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null)
    : (space?.machine ?? null);
  let cwd = overrideCwd || pane?.cwd || f?.cwd || null;
  if (!cwd && space) {
    const tabIds = new Set((space.tabs ?? []).map((tb) => tb.id));
    cwd = allPanes.find((p) => tabIds.has(p.tab) && p.cwd)?.cwd || space.folder || null;
  }
  const cleanCwd = (cwd ?? "").replace(/\/+$/, "");
  const name = space?.name || folderName(cleanCwd) || "Workspace";
  const branch = pane?.branch || space?.branch || "";
  return { cwd: cleanCwd, on, spaceId: space?.id ?? null, name, branch };
}

export function joinPath(root, rel) {
  const r = String(root ?? "").replace(/\/+$/, "");
  const p = String(rel ?? "").replace(/^\/+/, "");
  if (!r) return p;
  if (!p) return r;
  return `${r}/${p}`;
}

export function openInOrbitViewer(fullPath, { on = null, name = null, line = null, split = false } = {}) {
  const fileName = name || String(fullPath ?? "").split(/[\\/]/).pop() || "File";
  const viewerProps = { file: fullPath, on, name: fileName };
  if (Number.isFinite(line) && line > 0) viewerProps.line = line;
  if (split) {
    run("pane.split", { direction: "right", mod: "orbit-viewer", props: viewerProps });
  } else {
    run("tab.new", { name: fileName, mod: "orbit-viewer", props: viewerProps });
  }
}

export function openExternalUrl(url, cx) {
  const clean = String(url ?? "").trim();
  if (!/^https?:\/\//i.test(clean)) return;
  const plat = window()?.platform ?? "macos";
  cx.spawn(async () => {
    try {
      if (plat === "macos") {
        await exec("open", [clean], { timeout: 5000 });
      } else if (plat === "windows") {
        await exec("cmd", ["/c", "start", "", clean], { timeout: 5000 });
      } else {
        await exec("xdg-open", [clean], { timeout: 5000 });
      }
    } catch {}
  });
}

// ── Agent & repo helpers ────────────────────────────────────────────────────

export function agentDisplay(agent, pane = null) {
  const p = pane ?? panes().find((x) => x.pane === agent?.pane) ?? null;
  const cwd = (p?.cwd ?? "").replace(/\/+$/, "");
  let project = (agent?.space_name ?? "").trim();

  if (!project || /^\d+$/.test(project) || project === "~" || project === "/") {
    project = folderName(cwd) || "Workspace";
  }

  const rawTab = (agent?.tab_name ?? "").trim();
  const tabMeaningful = rawTab && !/^\d+$/.test(rawTab);
  const label = (agent?.pane_name ?? "").trim()
    || (tabMeaningful ? rawTab : "")
    || agent?.program?.name
    || agent?.app
    || "Agent";

  return { project, label, full: `${project} · ${label}`, cwd };
}

export function maskedAgentDisplay(agent, pane = null) {
  const d = agentDisplay(agent, pane);
  const project = maskProject(d.project);
  return {
    project,
    label: d.label,
    full: `${project} · ${d.label}`,
    cwd: maskPath(d.cwd),
    raw: d,
  };
}

export function providerBadge(t, providerLabel) {
  const label = providerLabel || "LOCAL";
  const color =
    label === "GitHub" ? t.accent :
    label === "Forgejo" ? t.done :
    label === "Gitea" ? t.working :
    t.dim;
  return h_flex().h(18).px(6).rounded(4).items_center().flex_none()
    .bg(`${color}22`).text_color(color).text_size(10).font_semibold()
    .child(label);
}

export function findCoordinatorAgent() {
  const activeSpace = spaces().find((s) => s.active);
  const all = agents();
  if (activeSpace) {
    const ag = all.find((a) => a.space === activeSpace.id);
    if (ag) return ag;
  }
  return all[0] ?? null;
}

export function findSpaceAgentForPath(repoPath) {
  const norm = (repoPath ?? "").replace(/\/+$/, "");
  const ps = panes();
  const sp = spaces().find((s) => {
    const tabIds = new Set((s.tabs ?? []).map((tb) => tb.id));
    const cwd = (ps.find((p) => tabIds.has(p.tab) && p.cwd)?.cwd || s.folder || "").replace(/\/+$/, "");
    return cwd === norm;
  });
  if (!sp) return null;
  return agents().find((a) => a.space === sp.id) ?? null;
}

export async function sendToTerminal(address, text, keys = null) {
  if (Array.isArray(keys) && keys.length > 0) {
    const res = await hc(["keys", "--json", address, ...keys]);
    if (res.code === 0) return { code: 0, stdout: res.stdout, stderr: "" };
    let errMsg = res.stderr?.trim() || res.stdout?.trim() || "Failed to send keys to terminal.";
    try {
      const parsed = JSON.parse(res.stdout || res.stderr || "{}");
      errMsg = parsed?.error?.message || parsed?.error || errMsg;
    } catch {}
    return { code: res.code, stdout: res.stdout, stderr: String(errMsg) };
  }

  const cleanText = String(text ?? "").replace(/[\r\n]+$/, "");
  if (!cleanText) return { code: 1, stdout: "", stderr: "Message is empty." };

  const res = await hc(["send", "--force", "--json", address, cleanText]);
  if (res.code === 0) return { code: 0, stdout: res.stdout, stderr: "" };

  let errMsg = res.stderr?.trim() || res.stdout?.trim() || "Failed to send to terminal.";
  try {
    const parsed = JSON.parse(res.stdout || res.stderr || "{}");
    errMsg = parsed?.error?.message || parsed?.error || errMsg;
  } catch {}
  return { code: res.code, stdout: res.stdout, stderr: String(errMsg) };
}

export function openOrLaunchRepo(repo, openDiff = false) {
  const ps = panes();
  const match = spaces().find((s) => {
    const tabIds = new Set((s.tabs ?? []).map((tb) => tb.id));
    const cwd = (ps.find((p) => tabIds.has(p.tab) && p.cwd)?.cwd || s.folder || "").replace(/\/+$/, "");
    return cwd === repo.path;
  });
  if (match) {
    run("space.select", { id: match.id });
  } else {
    run("space.new", { name: repo.name, folder: repo.path });
  }
  if (openDiff) {
    run("layout.select", { stack: "panel-body", child: "changes" });
    run("layout.show", { id: "panel" });
  }
}
