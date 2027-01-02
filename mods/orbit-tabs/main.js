import { View, div, image, svg, PathBuilder } from "gpui-kit";
import { h_flex, ScrollHandle } from "gpui-base";
import { agents, appHome, checking, exec, focused, home, layout, layoutOptions, nextCommand, notify, openOverlay, panes, props, run, setShared, settings, shared, spaces, theme, window } from "herdr";

const SIDEBAR = { id: "sidebar" };
const DEFAULT_SIDEBAR_WIDTH = 280;
const TAB_HEIGHT = 35;

const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();

function pad2(n) {
  const num = Math.max(1, Number(n) || 1);
  return num < 10 ? `0${num}` : String(num);
}

function withAlpha(hex, aa) {
  if (typeof hex !== "string" || !hex.startsWith("#")) return hex;
  if (hex.length === 7) return `${hex}${aa}`;
  if (hex.length === 9) return `${hex.slice(0, 7)}${aa}`;
  return hex;
}

const MAIN_BRANCHES = new Set(["main", "master", "(detached)", "HEAD"]);

function shortHash(str) {
  let h = 2166136261;
  const s = String(str ?? "");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 256).toString(16).toLowerCase().padStart(2, "0");
}

function fullDisplayPath(rawPath, homeDir) {
  if (!rawPath) return "";
  const cleanPath = String(rawPath).replace(/\/+$/, "");
  if (!cleanPath) return "/";
  if (homeDir && cleanPath === homeDir) return "~";
  return homeDir && cleanPath.startsWith(`${homeDir}/`)
    ? `~/${cleanPath.slice(homeDir.length + 1)}`
    : cleanPath;
}

function maskBranchName(branch) {
  const raw = String(branch ?? "").trim();
  if (!raw || MAIN_BRANCHES.has(raw)) return raw;
  return `branch-${shortHash(raw)}`;
}

function buildEyePath() {
  return PathBuilder.stroke(1.4)
    .move_to("8%", "50%")
    .curve_to("92%", "50%", "50%", "12%")
    .curve_to("8%", "50%", "50%", "88%")
    .close()
    .build();
}

function buildShieldPath() {
  return PathBuilder.stroke(1.5)
    .move_to("50%", "10%")
    .line_to("86%", "24%")
    .line_to("86%", "52%")
    .curve_to("50%", "90%", "84%", "76%")
    .curve_to("14%", "52%", "16%", "76%")
    .line_to("14%", "24%")
    .close()
    .build();
}

function tabLabel(tab, lead) {
  const prog = lead?.program?.name;
  const base = tab.named ? tab.name : prog ?? "Terminal";
  if (!lead?.program?.agent) return base;
  const live = clean(lead.title);
  const isPath = /^[~/]|^[A-Za-z]:\\/.test((lead.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== lead.terminal && live !== prog && !isPath && !live.includes("@") && live.toLowerCase() !== lead.program.key;
  return (tab.name === prog || !tab.named) && telling ? live : base;
}

function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

function expanded(w) {
  return typeof w === "number" && w >= 160;
}

function railWidth() {
  return window()?.platform === "macos" ? 76 : 44;
}

function toggleSidebar() {
  const root = layout();
  const sidebar = findNode(root, SIDEBAR.id);
  if (!sidebar) return;
  const width = sidebar.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
  if (sidebar.hidden || !expanded(width)) {
    const key = JSON.stringify(["sidebar.width", shared("layout")]);
    const remembered = shared(key);
    run("layout.resize", { ...SIDEBAR, px: expanded(width) ? width : expanded(remembered) ? remembered : DEFAULT_SIDEBAR_WIDTH });
    if (sidebar.hidden) {
      run("layout.show", SIDEBAR);
      run("layout.hide", { id: "sheet-left-margin" });
    }
    return;
  }
  setShared(JSON.stringify(["sidebar.width", shared("layout")]), width);
  if (layoutOptions().sidebar_button === "hide") {
    run("layout.hide", SIDEBAR);
    run("layout.show", { id: "sheet-left-margin" });
  } else {
    run("layout.resize", { ...SIDEBAR, px: railWidth() });
  }
}

export default class OrbitTabs extends View {
  init(_props, cx) {
    this.part = props()?.part ?? "tabs";
    this.copiedPath = false;
    if (this.part === "statusbar") return;
    this.pressed = null;
    this.scroll = ScrollHandle.new();
    this.rowWidth = 1080;
    this.hoveredPrivacy = false;
    try {
      this.eyePath = buildEyePath();
      this.shieldPath = buildShieldPath();
    } catch {
      this.eyePath = null;
      this.shieldPath = null;
    }
    if (checking()) return;
    this.refreshSubagents(cx);
    cx.timer.every(15000, (cx) => this.refreshSubagents(cx));
    cx.spawn(async (cx) => {
      for (;;) {
        const cmd = await nextCommand();
        if (cmd === "insight") this.openModal("insight");
        else if (cmd === "inbox") this.openModal("inbox");
        else if (cmd === "git") this.openModal("git");
        else if (cmd === "kanban") this.openModal("kanban");
        else if (cmd === "quickopen") this.openModal("quickopen");
        else if (cmd === "search") this.openModal("search");
        else if (cmd === "privacy") this.togglePrivacy();
        else if (cmd === "summary" || cmd === "workers") this.togglePanel("summary");
        else if (cmd === "files") this.togglePanel("files");
        else if (cmd === "changes") this.togglePanel("changes");
        cx.notify();
      }
    });
  }

  refreshSubagents(cx) {
    if (this.subagentsBusy || !window()?.visible) return;
    const focus = focused();
    const selected = focus?.shown ?? focus?.terminal;
    const targets = agents().filter((a) => /^t[1-9]\d*$/.test(a.address) && /^(pi|opencode|agy|antigravity(?:-cli)?|claude(?:-code)?|codex)$/.test(a.app ?? ""))
      .sort((a, b) => Number(b.address === selected) - Number(a.address === selected))
      .slice(0, 8).map((a) => `${a.app}:${a.address}`);
    if (!targets.length) {
      if (Object.keys(shared("orbit.session.subagents") ?? {}).length) setShared("orbit.session.subagents", {});
      return;
    }
    this.subagentsBusy = true;
    cx.spawn(async () => {
      try {
        const result = await exec("node", [`${appHome()}/mods/orbit-sidebar/native-children.mjs`, ...targets], { timeout: 5500 });
        if (result.code === 0) {
          const data = JSON.parse(result.stdout);
          if (Object.keys(data).length || Object.keys(shared("orbit.session.subagents") ?? {}).length) {
            setShared("orbit.session.subagents", data);
          }
        }
      } catch { /* Optional local sources are unavailable. Cached rows expire. */ }
      finally { this.subagentsBusy = false; }
    });
  }

  togglePrivacy() {
    const next = !Boolean(shared("orbit.privacy.enabled"));
    if (checking()) return;
    setShared("orbit.privacy.enabled", next);
    notify({
      title: next ? "Privacy Mode ON" : "Privacy Mode OFF",
      body: next ? "Tab titles, workspace names, and paths are masked." : "Original titles and paths restored.",
      level: next ? "warning" : "info",
      timeout: 2200,
    });
  }

  openModal(view) {
    const root = layout();
    const sidebar = findNode(root, SIDEBAR.id);
    const sidePx = sidebar && !sidebar.hidden ? (sidebar.size?.px ?? DEFAULT_SIDEBAR_WIDTH) : 0;
    const totalW = (Number.isFinite(this.rowWidth) ? this.rowWidth : 1080) + sidePx;
    if (view === "quickopen") {
      const width = Math.min(680, Math.max(520, Math.round(totalW * 0.6)));
      const height = 500;
      openOverlay({
        mod: "orbit-modal",
        kind: "dialog",
        frame: "none",
        width,
        height,
        props: { view },
      });
      return;
    }
    const width = Math.min(1180, Math.max(820, Math.round(totalW * 0.88)));
    const height = Math.min(760, Math.max(540, Math.round(width * 0.65)));
    openOverlay({
      mod: "orbit-modal",
      kind: "dialog",
      frame: "none",
      width,
      height,
      props: { view },
    });
  }

  privacyIcon(on, color) {
    const gpuiWin = globalThis.window;
    if (on) {
      if (this.shieldPath && gpuiWin?.paint_path) {
        return div().relative().size(13).flex_none()
          .child(gpuiWin.paint_path(this.shieldPath, color).size_full())
          .child(
            h_flex().absolute().inset_0().items_center().justify_center()
              .child(div().size(3).rounded_full().bg(color))
          );
      }
      return div().size(7).rounded_full().bg(color).flex_none();
    }
    if (this.eyePath && gpuiWin?.paint_path) {
      return div().relative().size(14).flex_none()
        .child(gpuiWin.paint_path(this.eyePath, color).size_full())
        .child(
          h_flex().absolute().inset_0().items_center().justify_center()
            .child(div().size(4).rounded_full().bg(color))
        );
    }
    return div().size(7).rounded_full().border_1().border_color(color).flex_none();
  }

  togglePanel(id) {
    const root = layout();
    const panel = findNode(root, "panel");
    const body = findNode(root, "panel-body");
    const on = panel && !panel.hidden && body?.active === id;
    if (on) {
      run("layout.hide", { id: "panel" });
    } else {
      run("layout.select", { stack: "panel-body", child: id });
      run("layout.show", { id: "panel" });
    }
  }

  renderStatusBar(t) {
    const allSpaces = spaces();
    const spaceIdx = allSpaces.findIndex((s) => s.active);
    const space = spaceIdx >= 0 ? allSpaces[spaceIdx] : null;
    const allPanes = panes();
    const allAgents = agents();
    const privacyOn = Boolean(shared("orbit.privacy.enabled"));
    const maskedSpace = `space-${pad2(spaceIdx >= 0 ? spaceIdx + 1 : 1)}`;

    const foc = focused();
    const activeTabId = space?.tabs?.find((tb) => tb.active)?.id;
    const activePane = allPanes.find((p) => p.pane === foc?.pane)
      ?? allPanes.find((p) => p.tab === activeTabId)
      ?? null;
    const terminalAddr = activePane?.terminal ?? foc?.shown ?? foc?.terminal ?? null;
    const activeAgent = terminalAddr
      ? allAgents.find((a) => a.address === terminalAddr) ?? null
      : null;

    const rawStatus = activeAgent?.status ?? activePane?.status ?? null;
    let statusLabel = "SHELL";
    let statusColor = t.dim;
    if (rawStatus === "blocked") {
      statusLabel = "NEEDS YOU";
      statusColor = t.blocked;
    } else if (rawStatus === "working") {
      statusLabel = "WORKING";
      statusColor = t.working;
    } else if (rawStatus === "done") {
      statusLabel = "DONE";
      statusColor = t.done;
    } else if (rawStatus === "idle") {
      statusLabel = "IDLE";
      statusColor = t.dim;
    }

    const rawCwd = String(activePane?.cwd ?? foc?.cwd ?? space?.folder ?? "").replace(/\/+$/, "");
    const shownPath = rawCwd
      ? (privacyOn ? `~/${maskedSpace}` : fullDisplayPath(rawCwd, home()))
      : "";
    const branchRaw = activePane?.branch ?? "";
    const shownBranch = branchRaw ? (privacyOn ? maskBranchName(branchRaw) : branchRaw) : "";
    const appLabel = activeAgent?.program?.name ?? activePane?.program?.name ?? activeAgent?.app ?? "";
    const termMeta = [terminalAddr, appLabel].filter(Boolean).join(" · ");

    const workingCount = allAgents.filter((a) => a.status === "working").length;
    const blockedCount = allAgents.filter((a) => a.status === "blocked").length;
    const agentsText = blockedCount > 0
      ? `${blockedCount} needs you`
      : workingCount > 0
        ? `${workingCount} working`
        : `${allAgents.length} ${allAgents.length === 1 ? "agent" : "agents"}`;
    const agentsColor = blockedCount > 0 ? t.blocked : workingCount > 0 ? t.working : t.dim;

    const sepDot = () => div().flex_none().text_size(10).text_color(t.dim).child("·");

    return h_flex().id("orbit-statusbar").size_full().min_w(0).px(10).gap(7).items_center().text_size(11.5)
      // Left: active agent/terminal label · full path · Git branch
      .when(Boolean(termMeta), (el) =>
        el.child(
          h_flex().h(20).px(7).rounded(5).bg(t.raised).items_center().flex_none()
            .child(div().text_size(10.5).font_medium().text_color(t.foreground).child(termMeta))
        )
      )
      .when(Boolean(termMeta) && Boolean(shownPath), (el) => el.child(sepDot()))
      .when(Boolean(shownPath), (el) =>
        el.child(
          h_flex().id("orbit-sb-path").min_w(0).max_w(520).h(20).px(4).rounded(4).items_center().gap(5)
            .when(!privacyOn, (p) =>
              p.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
                .tooltip(`Click to copy: ${rawCwd}`)
                .on_click((_e, cx) => {
                  try { cx.write_to_clipboard(rawCwd); } catch {}
                  this.copiedPath = true;
                  cx.notify();
                  cx.timer.after(1500, (cx) => {
                    this.copiedPath = false;
                    cx.notify();
                  });
                })
            )
            .when(privacyOn, (p) => p.tooltip(`~/${maskedSpace} · Privacy Mode`))
            .child(
              div().min_w(0).truncate()
                .text_color(this.copiedPath ? t.done : t.muted)
                .child(this.copiedPath ? "Copied path" : shownPath)
            )
        )
      )
      .when(Boolean(shownBranch) && (Boolean(termMeta) || Boolean(shownPath)), (el) => el.child(sepDot()))
      .when(Boolean(shownBranch), (el) =>
        el.child(
          h_flex().id("orbit-sb-branch").gap(4).items_center().flex_none().text_color(t.dim)
            .child(svg("mods/workspace-chrome/git-branch.svg").size(11).text_color(t.dim).flex_none())
            .child(div().max_w(180).truncate().child(shownBranch))
        )
      )
      .child(div().flex_1())
      // Right: agent count · active status badge
      .when(allAgents.length > 0, (el) =>
        el.child(
          h_flex().id("orbit-sb-agents").h(20).px(6).rounded(4).items_center().flex_none().cursor_pointer()
            .hover((s) => s.bg(t.hover))
            .tooltip("Toggle Summary panel (⌘⌥W)")
            .on_click(() => this.togglePanel("summary"))
            .child(div().text_size(11).font_medium().text_color(agentsColor).child(agentsText))
        )
        .child(sepDot())
      )
      .child(
        h_flex().h(20).px(7).gap(5).rounded(5).bg(withAlpha(statusColor, "1f")).items_center().flex_none()
          .when(rawStatus === "working", (el) =>
            el.child(svg("mods/workspace-chrome/spinner.svg").size(9.5).flex_none().text_color(statusColor).spin(900))
          )
          .when(rawStatus !== "working", (el) =>
            el.child(div().size(5.5).rounded_full().bg(statusColor).flex_none())
          )
          .child(div().text_size(10).font_bold().text_color(rawStatus && rawStatus !== "idle" ? statusColor : t.muted).child(statusLabel))
      );
  }

  render() {
    const t = theme();
    if (this.part === "statusbar") return this.renderStatusBar(t);
    const root = layout();
    const w = window();
    const sidebar = findNode(root, SIDEBAR.id);
    const leftMargin = findNode(root, "sheet-left-margin");
    if (leftMargin && Boolean(leftMargin.hidden) === Boolean(sidebar?.hidden)) {
      run(sidebar?.hidden ? "layout.show" : "layout.hide", { id: "sheet-left-margin" });
    }

    const zoom = settings().zoom || 1;
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(0, (root.traffic_lights[0] + 64) / zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 0;
    const left = Math.max(10, lightsPadding);

    const allSpaces = spaces();
    const spaceIdx = allSpaces.findIndex((s) => s.active);
    const space = spaceIdx >= 0 ? allSpaces[spaceIdx] : null;
    const shown = space?.tabs ?? [];
    const allPanes = panes();
    const allAgents = agents();
    const blockedCount = allAgents.filter((a) => a.status === "blocked").length;
    const privacyOn = Boolean(shared("orbit.privacy.enabled"));
    const maskedSpace = `space-${pad2(spaceIdx >= 0 ? spaceIdx + 1 : 1)}`;

    const panel = findNode(root, "panel");
    const body = findNode(root, "panel-body");
    const activePanel = panel && !panel.hidden ? body?.active : null;

    const counts = shared("orbit.inbox.counts") ?? { asks: blockedCount, git: 0, prs: 0 };
    const asksCount = Math.max(counts.asks ?? 0, blockedCount);
    const gitCount = counts.git ?? 0;

    const stop = (_e, cx) => cx.stop_propagation();

    const tabItem = (c, i) => {
      const lead = allPanes.find((p) => p.tab === c.id && p.program?.agent) ?? allPanes.find((p) => p.tab === c.id);
      const program = lead?.program;
      const name = privacyOn ? `tab-${pad2(c.index ?? i + 1)}` : tabLabel(c, lead);
      const active = c.active;
      const ink = active ? t.foreground : t.muted;
      return h_flex().id(`orbit-tab-${c.id}`).h(TAB_HEIGHT - 4).px(10).gap(6).rounded(7).items_center().flex_none().cursor_pointer().text_size(12.5)
        .when(active, (el) => el.bg(t.background).border_1().border_color(t.border).font_medium())
        .when(!active, (el) => el.hover((s) => s.bg(t.hover)))
        .text_color(ink)
        .on_mouse_down("left", (e, cx) => {
          cx.stop_propagation();
          this.pressed = c.id;
          if (e.click_count === 2) run("tab.rename", { id: c.id });
        })
        .on_mouse_up("left", () => {
          const from = this.pressed;
          this.pressed = null;
          if (from && from !== c.id && shown.some((tb) => tb.id === from)) run("tab.move", { id: from, index: i + 1 });
          else run("tab.select", { id: c.id });
        })
        .on_mouse_down("right", (_e, cx) => {
          cx.stop_propagation();
          openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: space.id } } });
        })
        .when(Boolean(program?.icon), (el) =>
          el.child(div().flex_none().opacity(active ? 1 : 0.65)
            .child(program.tint ? svg(program.icon).size(13).text_color(ink) : image(program.icon).size(13)))
        )
        .child(div().min_w(0).max_w(160).truncate().child(name))
        .when(c.status === "working", (el) => el.child(svg("mods/workspace-chrome/spinner.svg").size(11).flex_none().text_color(t.working).spin(900)))
        .when(c.status === "blocked" || c.status === "done", (el) => el.child(div().size(6).rounded_full().bg(t[c.status]).flex_none()))
        .when(active, (el) =>
          el.child(
            div().id(`orbit-tab-close-${c.id}`).flex_none().text_color(t.dim).hover((s) => s.text_color(t.foreground))
              .tooltip("Close tab").on_mouse_down("left", stop)
              .on_click((_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); })
              .child(svg("mods/pane/close.svg").size(11))
          )
        );
    };

    const modalBtn = (id, label, iconPath, tooltip, badgeCount = 0, badgeColor = null) =>
      h_flex().id(`orbit-modal-${id}`).h(27).px(8).gap(5).flex_none().items_center().rounded(7).cursor_pointer().text_size(12)
        .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(tooltip).on_mouse_down("left", stop)
        .on_click(() => this.openModal(id))
        .child(svg(iconPath).size(13))
        .child(label)
        .when(badgeCount > 0, (el) =>
          el.child(
            h_flex().h(16).min_w(16).px(4).rounded(8).items_center().justify_center().text_size(10).font_bold()
              .bg(badgeColor ?? t.raised)
              .text_color(badgeColor ? "#ffffff" : t.foreground)
              .child(String(badgeCount))
          )
        );

    const panelBtn = (id, label, iconPath, tooltip) => {
      const on = activePanel === id;
      return h_flex().id(`orbit-panel-${id}`).h(27).px(8).gap(5).flex_none().items_center().rounded(7).cursor_pointer().text_size(12)
        .when(on, (el) => el.bg(t.selected).text_color(t.foreground).font_medium())
        .when(!on, (el) => el.text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)))
        .tooltip(tooltip).on_mouse_down("left", stop)
        .on_click(() => this.togglePanel(id))
        .child(svg(iconPath).size(13))
        .child(label);
    };

    return h_flex().id("orbit-tab-row").size_full().min_w(0).pl(left).pr(10).pt(8).gap(8).items_center()
      .on_size_change(({ width }, cx) => {
        const logical = width / (settings().zoom || 1);
        if (Math.abs(logical - this.rowWidth) > 4) {
          this.rowWidth = logical;
          const sidePx = sidebar && !sidebar.hidden ? (sidebar.size?.px ?? DEFAULT_SIDEBAR_WIDTH) : 0;
          if (!checking()) setShared("orbit.window.dims", { width: logical + sidePx, height: Math.round((logical + sidePx) * 0.62) });
          cx.notify();
        }
      })
      .on_window_mouse_move((e) => { if (e.pressed_button !== "left") this.pressed = null; })
      .child(
        h_flex().id("orbit-sidebar-toggle").size(26).flex_none().items_center().justify_center().rounded(6).cursor_pointer()
          .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip(sidebar?.hidden || !expanded(sidebar?.size?.px) ? "Expand sidebar" : "Collapse sidebar")
          .on_mouse_down("left", stop).on_click(toggleSidebar)
          .child(svg("mods/workspace-chrome/sidebar.svg").size(14))
      )
      // Left: Tabs + New Tab + Active Status Pill
      .child(
        h_flex().id("orbit-tabs-scroll").flex_1().min_w(0).h(TAB_HEIGHT).gap(4).items_center().overflow_x_scroll().track_scroll(this.scroll)
          .children(shown.map(tabItem))
          .child(
            div().id("orbit-tab-new").size(26).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer()
              .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("New tab / start agent")
              .on_mouse_down("left", stop)
              .on_click(() => openOverlay({ mod: "new-menu", kind: "popup", width: 260, height: 512 }))
              .child(svg("mods/workspace-chrome/plus.svg").size(14))
          )
      )
      // Right: Quick Open & Privacy | Dialog Modals (Insight, Inbox, Git, Kanban) | Side Panels (Summary, Files, Changes)
      .child(
        h_flex().gap(3).items_center().flex_none()
          .child(
            h_flex().id("orbit-quickopen-btn").size(26).flex_none().items_center().justify_center().rounded(6).cursor_pointer()
              .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
              .tooltip("Quick Open file (⌘P) · Right-click for Project Search (⌘⇧F)")
              .on_mouse_down("left", stop)
              .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.openModal("search"); })
              .on_click(() => this.openModal("quickopen"))
              .child(svg("mods/workspace-chrome/search.svg").size(13))
          )
          .child(
            privacyOn
              ? h_flex().id("orbit-privacy-btn").h(26).px(8).gap(5).flex_none().items_center().rounded(7).cursor_pointer()
                  .bg(withAlpha(t.working, "24")).border_1().border_color(withAlpha(t.working, "80"))
                  .text_color(t.working).hover((s) => s.bg(withAlpha(t.working, "36")))
                  .tooltip("Privacy Mode ON — click to disable (⌘⇧H)")
                  .on_mouse_down("left", stop)
                  .on_click(() => this.togglePrivacy())
                  .child(this.privacyIcon(true, t.working))
                  .child(div().text_size(11.5).font_semibold().text_color(t.working).child("Privacy"))
              : h_flex().id("orbit-privacy-btn").size(26).flex_none().items_center().justify_center().rounded(6).cursor_pointer()
                  .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
                  .tooltip("Toggle Privacy Mode (⌘⇧H)")
                  .on_hover((over, cx) => {
                    if (this.hoveredPrivacy !== over) {
                      this.hoveredPrivacy = over;
                      cx.notify();
                    }
                  })
                  .on_mouse_down("left", stop)
                  .on_click(() => this.togglePrivacy())
                  .child(this.privacyIcon(false, this.hoveredPrivacy ? t.foreground : t.muted))
          )
          .child(div().w(1).h(16).mx(3).bg(t.border).flex_none())
          .child(modalBtn("insight", "Insight", "mods/workspace-chrome/clock.svg", "Open Insight analytics (⌘⌥1)"))
          .child(modalBtn("inbox", "Inbox", "mods/workspace-chrome/file-text.svg", "Open Inbox (⌘⌥I)", asksCount, asksCount > 0 ? t.blocked : null))
          .child(modalBtn("git", "Git", "mods/workspace-chrome/git-branch.svg", "Open Git, PRs & Issues (⌘⌥G)", gitCount, counts.prs > 0 ? t.accent : null))
          .child(modalBtn("kanban", "Kanban", "mods/workspace-chrome/layers.svg", "Open Kanban board (⌘⌥K)"))
          .child(div().w(1).h(16).mx(3).bg(t.border).flex_none())
          .child(panelBtn("summary", "Summary", "mods/workspace-chrome/panel-right.svg", "Toggle Summary panel (⌘⌥W)"))
          .child(panelBtn("files", "Files", "mods/files/file.svg", "Toggle Files panel"))
          .child(panelBtn("changes", "Changes", "mods/changes/changes.svg", "Toggle Changes panel"))
      );
  }
}
