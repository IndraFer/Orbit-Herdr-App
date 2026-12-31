import { View, div, image, svg } from "gpui-kit";
import { h_flex, ScrollHandle } from "gpui-base";
import { agents, checking, focused, layout, layoutOptions, nextCommand, openOverlay, panes, run, setShared, settings, shared, spaces, theme, window } from "herdr";

const SIDEBAR = { id: "sidebar" };
const DEFAULT_SIDEBAR_WIDTH = 280;
const TAB_HEIGHT = 35;

const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();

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
    this.pressed = null;
    this.scroll = ScrollHandle.new();
    this.rowWidth = 1080;
    if (checking()) return;
    cx.spawn(async (cx) => {
      for (;;) {
        const cmd = await nextCommand();
        if (cmd === "insight") this.openModal("insight");
        else if (cmd === "inbox") this.openModal("inbox");
        else if (cmd === "git") this.openModal("git");
        else if (cmd === "kanban") this.openModal("kanban");
        else if (cmd === "summary" || cmd === "workers") this.togglePanel("summary");
        else if (cmd === "files") this.togglePanel("files");
        else if (cmd === "changes") this.togglePanel("changes");
        cx.notify();
      }
    });
  }

  openModal(view) {
    const root = layout();
    const sidebar = findNode(root, SIDEBAR.id);
    const sidePx = sidebar && !sidebar.hidden ? (sidebar.size?.px ?? DEFAULT_SIDEBAR_WIDTH) : 0;
    const totalW = (Number.isFinite(this.rowWidth) ? this.rowWidth : 1080) + sidePx;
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

  render() {
    const t = theme();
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

    const space = spaces().find((s) => s.active);
    const shown = space?.tabs ?? [];
    const allPanes = panes();
    const allAgents = agents();
    const blockedCount = allAgents.filter((a) => a.status === "blocked").length;

    const panel = findNode(root, "panel");
    const body = findNode(root, "panel-body");
    const activePanel = panel && !panel.hidden ? body?.active : null;

    const counts = shared("orbit.inbox.counts") ?? { asks: blockedCount, git: 0, prs: 0 };
    const asksCount = Math.max(counts.asks ?? 0, blockedCount);
    const gitCount = counts.git ?? 0;

    const foc = focused();
    const activePane = allPanes.find((p) => p.pane === foc?.pane) ?? allPanes.find((p) => p.tab === space?.tabs?.find((tb) => tb.active)?.id);
    const statusWord = activePane?.status ? activePane.status.toUpperCase() : null;
    const statusColor = activePane?.status ? (t[activePane.status] ?? t.dim) : t.dim;

    const stop = (_e, cx) => cx.stop_propagation();

    const tabItem = (c, i) => {
      const lead = allPanes.find((p) => p.tab === c.id && p.program?.agent) ?? allPanes.find((p) => p.tab === c.id);
      const program = lead?.program;
      const name = tabLabel(c, lead);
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
          .when(Boolean(statusWord) && this.rowWidth > 760, (el) =>
            el.child(
              h_flex().ml(6).h(20).px(7).gap(5).rounded(5).bg(t.raised).items_center().flex_none()
                .child(div().size(6).rounded_full().bg(statusColor))
                .child(div().text_size(10.5).font_medium().text_color(t.muted).child(statusWord))
            )
          )
      )
      // Right: Dialog Modals (Insight, Inbox, Git, Kanban) | Side Panels (Summary, Files, Changes)
      .child(
        h_flex().gap(3).items_center().flex_none()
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
