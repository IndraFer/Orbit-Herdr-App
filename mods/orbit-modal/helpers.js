import { div, image, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { agents, hc, panes, run, spaces } from "herdr";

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
