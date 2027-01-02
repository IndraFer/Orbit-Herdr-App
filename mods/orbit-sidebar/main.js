import { View, div, image, svg } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { agents, appHome, checking, closeOverlay, exec, focused, home, keys, knownAgents, layout, layoutOptions, openOverlay, panes, pickFolder, props, run, setAgentOrder, setShared, shared, spaces, terminals, theme, updates, window } from "herdr";
import {
  DEFAULT_SIDEBAR_WIDTH,
  MASKED_MONEY,
  SIDEBAR,
  expanded,
  findNode,
  isPrivacyEnabled,
  maskAgentTitle,
  maskAlias,
  maskBranch,
  maskFolderPath,
  maskProject,
  normalizePath,
  readStorage,
  rememberWidth,
  spaceFolder,
} from "./sidebar-util.js";
import { detectFolderBadge, fallbackBadge } from "./stack-detect.js";
import { QuotaWidget } from "./quota.js";
import { activeContext, CONTEXT_CARD, contextBarWidths, contextPanelHeight } from "./active-context.js";

const SUPPORTED_CONTEXT_APPS = new Set(["pi", "antigravity", "agy", "opencode", "claude", "claude-code", "codex"]);

function agentPriority(status) {
  if (status === "blocked") return 4;
  if (status === "done") return 3;
  if (status === "working") return 2;
  if (status === "idle") return 1;
  return 0;
}

function icon(name, size) {
  return svg(`mods/workspace-chrome/${name}.svg`).size(size).flex_none();
}

function appIcon(program, size, t) {
  if (!program?.icon) return null;
  return program.tint
    ? svg(program.icon).size(size).flex_none().text_color(t.foreground)
    : image(program.icon).size(size).flex_none();
}

const cleanTitle = (s) => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

function liveActivityTitle(a, pane) {
  const prog = a.program?.name || a.app || "Agent";
  const live = cleanTitle(pane?.title || a.title);
  const isPath = /^[~/]|^[A-Za-z]:\\/.test((pane?.title || a.title || "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== a.address && live !== prog && !isPath && !live.includes("@") && live.toLowerCase() !== a.program?.key;
  if (a.pane_name) return a.pane_name;
  if (telling) return live;
  const rawTab = (a.tab_name ?? "").trim();
  if (rawTab && !/^\d+$/.test(rawTab)) return rawTab;
  return prog;
}

function statusPill(t, status) {
  if (status === "blocked") {
    return h_flex().h(16).px(5).rounded(4).bg(`${t.blocked}26`).text_color(t.blocked).text_size(9.5).font_bold().flex_none().items_center().child("ASK");
  }
  if (status === "working") {
    return svg("mods/workspace-chrome/spinner.svg").size(11).flex_none().text_color(t.working).spin(900);
  }
  if (status === "done") {
    return h_flex().h(16).px(5).rounded(4).bg(`${t.done}22`).text_color(t.done).text_size(9.5).font_bold().flex_none().items_center().child("DONE");
  }
  return div().size(6).rounded_full().border(1.5).border_color(t.idle ?? t.dim).flex_none();
}

function statusDot(t, status, size = 7) {
  if (status === "working") return svg("mods/workspace-chrome/spinner.svg").size(size + 4).flex_none().text_color(t.working).spin(900);
  const d = div().size(size).rounded_full().flex_none();
  if (status === "blocked") return d.bg(t.blocked);
  if (status === "done") return d.bg(t.done);
  if (status === "idle") return d.border(1.5).border_color(t.idle ?? t.dim);
  return d.bg(t.border);
}

function age(ms) {
  const m = Math.floor(Math.max(0, ms) / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

function formatShortcut(raw, mac) {
  if (!raw) return "";
  return raw
    .replace(/cmd-/gi, mac ? "⌘" : "Ctrl+")
    .replace(/shift-/gi, mac ? "⇧" : "Shift+")
    .replace(/alt-/gi, mac ? "⌥" : "Alt+")
    .replace(/ctrl-/gi, mac ? "⌃" : "Ctrl+")
    .toUpperCase();
}

/** @param {number} value */
function contextTokens(value) {
  if (value >= 1e6) return `${(value / 1e6).toFixed(1)}M`;
  if (value >= 1e3) return `${(value / 1e3).toFixed(1)}k`;
  return String(value);
}

export default class OrbitSidebar extends View {
  init(_props, cx) {
    this.menu = props()?.menu ?? null;
    if (this.menu === "quick-launch") {
      this.qlItem = props()?.item ?? null;
      this.known = shared("new-menu.agents")?.[""] ?? [];
      this.knownFailed = false;
      this.handle = cx.focus_handle();
      this.handle.focus();
      if (!checking()) {
        cx.spawn(async (cx) => {
          try {
            this.known = await knownAgents({ on: null });
            setShared("new-menu.agents", { ...(shared("new-menu.agents") ?? {}), "": this.known });
          } catch {
            this.knownFailed = true;
          }
          cx.notify();
        });
      }
      return;
    }

    if (this.menu === "quota-filter") {
      this.handle = cx.focus_handle();
      this.handle.focus();
      return;
    }

    this.part = props()?.part ?? "spaces";
    if (this.part === "context") {
      if (!checking()) cx.timer.every(8000, (cx) => {
        if (!window()?.visible || layoutOptions().show_active_context === false) return;
        const context = activeContext(focused(), panes(), agents());
        if (SUPPORTED_CONTEXT_APPS.has(String(context?.agent?.app ?? "").toLowerCase())) this.refreshActiveContext(context.terminal, cx);
      });
      return;
    }
    this.scroll = ScrollHandle.new();
    this.qlScroll = ScrollHandle.new();
    this.qlResize = null;
    this.badges = {};
    this.detecting = new Set();
    this.hoveredSpace = null;
    this.hoveredQl = null;
    this.hoveredAgent = null;
    this.pressed = null;
    this.over = null;
    this.pressedQl = null;
    this.overQl = null;
    this.qlRev = shared("orbit.quicklaunch.rev") ?? 0;

    try { this.pinnedSpaces = JSON.parse(readStorage("orbit.spaces.pinned", "pm.spaces.pinned", "[]")); } catch { this.pinnedSpaces = []; }
    if (!Array.isArray(this.pinnedSpaces)) this.pinnedSpaces = [];

    try { this.quickLaunch = JSON.parse(readStorage("orbit.quicklaunch.items", "pm.quicklaunch.items", "[]")); } catch { this.quickLaunch = []; }
    if (!Array.isArray(this.quickLaunch)) this.quickLaunch = [];

    this.qlFolded = readStorage("orbit.quicklaunch.folded", "pm.quicklaunch.folded", "false") === "true";
    try { this.foldedSpaceAgents = new Set(JSON.parse(readStorage("orbit.spaces.agentsFolded", "pm.spaces.agentsFolded", "[]"))); } catch { this.foldedSpaceAgents = new Set(); }
    try { this.changed = JSON.parse(readStorage("orbit.agents.changed", "pm.agents.changed", "{}")); } catch { this.changed = {}; }

    if (this.part === "quota") {
      this.quota = new QuotaWidget(cx);
      return;
    }
    if (checking()) return;
    if (this.part === "spaces") {
      if (!Array.isArray(shared("orbit.quicklaunch.items"))) {
        setShared("orbit.quicklaunch.items", this.quickLaunch);
      }
      if (typeof shared("orbit.quicklaunch.folded") !== "boolean") {
        setShared("orbit.quicklaunch.folded", this.qlFolded);
      }
      this.publishQuickLaunch();
    } else if (this.part === "agents") {
      cx.timer.every(30000, (cx) => { if (window()?.visible && agents().length) cx.notify(); });
    }
  }

  getQuickLaunchItems() {
    const sharedItems = shared("orbit.quicklaunch.items");
    if (Array.isArray(sharedItems)) return sharedItems;
    if (this.quickLaunch.length > 0) return this.quickLaunch;
    const sharedPaths = shared("orbit.quicklaunch.paths");
    if (Array.isArray(sharedPaths) && sharedPaths.length > 0) {
      const homeDir = home();
      return sharedPaths
        .filter((p) => typeof p === "string" && p.length > 0)
        .map((p) => ({ name: p === homeDir ? "~" : (p.split("/").pop() || p), path: p }));
    }
    return this.quickLaunch;
  }

  isQuickLaunchFolded() {
    const sharedFolded = shared("orbit.quicklaunch.folded");
    return typeof sharedFolded === "boolean" ? sharedFolded : this.qlFolded;
  }

  savePinned() {
    if (!checking()) localStorage.setItem("orbit.spaces.pinned", JSON.stringify(this.pinnedSpaces));
  }

  saveQuickLaunch() {
    if (!checking()) {
      localStorage.setItem("orbit.quicklaunch.items", JSON.stringify(this.quickLaunch));
      setShared("orbit.quicklaunch.items", this.quickLaunch);
    }
    this.publishQuickLaunch();
  }

  publishQuickLaunch() {
    if (!checking()) {
      const items = this.getQuickLaunchItems();
      setShared("orbit.quicklaunch.paths", items.map((x) => x.path));
      const rev = Date.now();
      this.qlRev = rev;
      setShared("orbit.quicklaunch.rev", rev);
    }
  }

  fitQuickLaunch(height) {
    if (checking() || !window()?.visible || layoutOptions().show_quicklaunch === false) return;
    const node = findNode(layout(), "sidebar-quicklaunch");
    if (!node || node.hidden || node.size?.px === height) {
      this.qlResize = null;
      return;
    }
    const key = `${node.size?.px}:${height}`;
    if (this.qlResize === key) return;
    this.qlResize = key;
    run("layout.resize", { id: "sidebar-quicklaunch", px: height });
  }

  ensureBadges(pathsWithNames, cx) {
    if (checking()) return;
    const todo = pathsWithNames.filter(({ path }) => path && !this.badges[path] && !this.detecting.has(path));
    if (!todo.length) return;
    for (const item of todo) this.detecting.add(item.path);
    cx.spawn(async (cx) => {
      await Promise.all(
        todo.map(async ({ path, name }) => {
          try {
            this.badges[path] = await detectFolderBadge(path, name);
          } finally {
            this.detecting.delete(path);
          }
        })
      );
      cx.notify();
    });
  }

  togglePinSpace(spaceId, cx) {
    if (this.pinnedSpaces.includes(spaceId)) {
      this.pinnedSpaces = this.pinnedSpaces.filter((id) => id !== spaceId);
    } else {
      this.pinnedSpaces = [...this.pinnedSpaces, spaceId];
    }
    this.savePinned();
    cx.notify();
  }

  isBookmarked(folderPath) {
    const norm = normalizePath(folderPath);
    return this.getQuickLaunchItems().some((item) => item.path === norm);
  }

  toggleBookmark(name, folderPath, cx) {
    const norm = normalizePath(folderPath);
    if (!norm) return;
    const cur = this.getQuickLaunchItems();
    if (cur.some((item) => item.path === norm)) {
      this.quickLaunch = cur.filter((item) => item.path !== norm);
    } else {
      this.quickLaunch = [...cur, { name: name || norm.split("/").pop() || "Folder", path: norm }];
    }
    this.saveQuickLaunch();
    run("orbit-summary.refresh");
    cx.notify();
  }

  addQuickLaunchFolder(cx) {
    cx.spawn(async (cx) => {
      try {
        const picked = await pickFolder({ prompt: "Add to Quick Launch" });
        if (!picked) return;
        const norm = normalizePath(picked);
        const cur = this.getQuickLaunchItems();
        if (!cur.some((item) => item.path === norm)) {
          const name = norm.split("/").pop() || norm;
          this.quickLaunch = [...cur, { name, path: norm }];
          this.qlFolded = false;
          if (!checking()) {
            localStorage.setItem("orbit.quicklaunch.folded", "false");
            setShared("orbit.quicklaunch.folded", false);
          }
          this.saveQuickLaunch();
          run("orbit-summary.refresh");
          cx.notify();
        }
      } catch {}
    });
  }

  launchQuickItem(item) {
    const allPanes = panes();
    const openMatch = spaces().find((s) => spaceFolder(s, allPanes) === item.path);
    if (openMatch) {
      run("space.select", { id: openMatch.id });
      return;
    }
    run("space.new", { name: item.name, folder: item.path });
  }

  openQuickMenu(item) {
    openOverlay({
      mod: "orbit-sidebar",
      kind: "popup",
      width: 256,
      height: 400,
      props: { menu: "quick-launch", item: { name: item.name, path: item.path } },
    });
  }

  reorderQuickLaunch(fromPath, targetPath) {
    const items = this.getQuickLaunchItems();
    const fromIdx = items.findIndex((x) => x.path === fromPath);
    const toIdx = items.findIndex((x) => x.path === targetPath);
    if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;
    const next = [...items];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    this.quickLaunch = next;
    this.saveQuickLaunch();
  }

  renderQuickLaunchMenu(t) {
    const item = this.qlItem;
    if (!item) return div().size_full();
    const allPanes = panes();
    const openMatch = spaces().find((s) => spaceFolder(s, allPanes) === item.path);
    const installed = (this.known ?? []).filter((a) => a.installed);
    const choices = this.knownFailed ? installed : [...installed, ...(this.known ?? []).filter((a) => !a.installed).slice(0, 2)];

    const launchWith = (argv, forceNewSpace = false) => {
      closeOverlay(props().overlay);
      if (openMatch && !forceNewSpace) {
        run("space.select", { id: openMatch.id });
        run("tab.new", argv ? { space: openMatch.id, folder: item.path, argv } : { space: openMatch.id, folder: item.path });
      } else {
        run("space.new", argv ? { name: item.name, folder: item.path, argv } : { name: item.name, folder: item.path });
      }
    };

    const removeItem = () => {
      closeOverlay(props().overlay);
      try {
        const sharedCur = shared("orbit.quicklaunch.items");
        const cur = Array.isArray(sharedCur) ? sharedCur : JSON.parse(localStorage.getItem("orbit.quicklaunch.items") ?? "[]");
        const next = Array.isArray(cur) ? cur.filter((x) => x.path !== item.path) : [];
        localStorage.setItem("orbit.quicklaunch.items", JSON.stringify(next));
        setShared("orbit.quicklaunch.items", next);
        setShared("orbit.quicklaunch.paths", next.map((x) => x.path));
        setShared("orbit.quicklaunch.rev", Date.now());
        run("orbit-summary.refresh");
      } catch {}
    };

    const row = (id, glyphEl, name, action, hint = "", enabled = true, danger = false) =>
      h_flex().id(id).h(30).px(9).gap(9).rounded(7).items_center().flex_none()
        .text_color(enabled ? (danger ? t.blocked : t.foreground) : t.dim)
        .when(enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.selected)))
        .on_click(() => { if (enabled) action(); })
        .child(glyphEl)
        .child(div().flex_1().min_w(0).truncate().child(name))
        .when(Boolean(hint), (el) => el.child(div().text_size(11).text_color(t.dim).flex_none().child(hint)));

    const privacy = isPrivacyEnabled();
    const rawShortPath = item.path.startsWith(home()) ? `~${item.path.slice(home().length)}` : item.path;
    const dispName = maskProject(item.name);
    const dispPath = privacy ? maskFolderPath(item.path) : rawShortPath;
    const totalRows = 2 + (openMatch ? 1 : 0) + Math.max(1, choices.length + (this.knownFailed ? 1 : 0));
    const menuH = Math.min(440, 108 + totalRows * 30);

    return v_flex().id("orbit-ql-menu").w_full().h(menuH).min_h(0).bg(t.popover).p(5).text_size(12.5)
      .track_focus(this.handle)
      .on_key_down((e) => {
        if (e.modifiers.control || e.modifiers.platform || e.modifiers.alt) return;
        const agent = /^[1-9]$/.test(e.key) ? installed[Number(e.key) - 1] : null;
        if (agent) launchWith(agent.run);
      })
      .child(
        v_flex().px(9).pt(4).pb(6).gap(1).flex_none()
          .child(div().text_size(12.5).font_semibold().text_color(t.foreground).truncate().child(dispName))
          .child(div().text_size(10.5).text_color(t.dim).truncate().child(dispPath))
      )
      .child(row("qlm-term", svg("icons/shell.svg").size(14).text_color(t.muted), openMatch ? "New Terminal Tab" : "Open Terminal", () => launchWith(null)))
      .when(Boolean(openMatch), (el) =>
        el.child(row("qlm-newspace", div().w(14).text_center().text_color(t.muted).child("+"), "New Workspace (Terminal)", () => launchWith(null, true)))
      )
      .child(div().px(9).pt(8).pb(4).text_size(11).text_color(t.dim).child("Start an agent"))
      .child(
        v_flex().flex_1().min_h(0).overflow_y_scrollbar()
          .children(
            choices.map((a, i) =>
              row(
                `qlm-ag-${a.key}`,
                a.tint ? svg(a.icon).size(14).text_color(t.foreground) : image(a.icon).size(14),
                a.name,
                () => launchWith(a.run),
                a.installed ? (i < 9 ? String(i + 1) : "") : "not installed",
                a.installed
              )
            )
          )
          .when(this.knownFailed || (this.known ?? []).length === 0, (el) =>
            el.child(div().px(9).py(6).text_size(11.5).text_color(t.dim).child(this.knownFailed ? "Could not check installed agents" : "Checking installed agents…"))
          )
      )
      .child(div().h(1).mx(4).my(5).bg(t.border))
      .child(row("qlm-remove", div().w(14).text_center().child("×"), "Remove from Quick Launch", removeItem, "", true, true));
  }

  badgeTile(badge, size = 18) {
    return h_flex().size(size).rounded(5).flex_none().items_center().justify_center()
      .bg(`${badge.color}24`)
      .child(svg(badge.icon).size(Math.round(size * 0.65)).text_color(badge.color));
  }

  btn(t, id, glyph, label, action) {
    return h_flex().id(id).size(26).flex_none().items_center().justify_center().rounded(7)
      .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().tooltip(label)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(action).child(icon(glyph, 15));
  }

  searchBox(t, mac, width) {
    const hint = formatShortcut(keys().find((k) => k.section === "global" && k.action === "app.palette")?.keys, mac);
    return h_flex().id("orbit-search").h(28).flex_1().min_w(0).items_center().px(9).gap(8).rounded(7)
      .bg(t.hover).text_color(t.dim).hover((s) => s.bg(t.selected).text_color(t.foreground)).cursor_pointer()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => run("app.palette"))
      .child(image("frame/welcome/herdr.png").size(15).rounded(4).flex_none())
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).child("Search or run"))
      .when(Boolean(hint) && width >= 210, (el) => el.child(div().flex_none().text_size(11).child(hint)));
  }

  renderTop(t, narrow, mac, width) {
    const hasLights = mac && !window()?.fullscreen;
    if (narrow || hasLights) return h_flex().size_full();
    return h_flex().size_full().pt(11).pl(10).pr(8).gap(3).items_center().child(this.searchBox(t, mac, width));
  }

  handleDrop(fromId, targetId, allSpaces) {
    const fromPinned = this.pinnedSpaces.includes(fromId);
    const targetPinned = this.pinnedSpaces.includes(targetId);
    if (fromPinned && targetPinned) {
      const fromIdx = this.pinnedSpaces.indexOf(fromId);
      const toIdx = this.pinnedSpaces.indexOf(targetId);
      if (fromIdx >= 0 && toIdx >= 0 && fromIdx !== toIdx) {
        const next = [...this.pinnedSpaces];
        const [moved] = next.splice(fromIdx, 1);
        next.splice(toIdx, 0, moved);
        this.pinnedSpaces = next;
        this.savePinned();
      }
    }
    const targetIdx = allSpaces.findIndex((s) => s.id === targetId);
    if (targetIdx !== -1) run("space.move", { id: fromId, index: targetIdx + 1 });
  }

  spaceAgentTreeRows(t, spaceAgents, allPanes, allTerminals, listedSet) {
    if (!spaceAgents.length) return [];
    const privacy = isPrivacyEnabled();
    const families = new Map();
    const savedChildren = shared("orbit.session.subagents") ?? {};
    const now = Date.now();
    const terminalsByAddress = new Map(allTerminals.map((term) => [term.address, term]));
    for (const k of allTerminals) {
      if (!k.parent || k.state !== "live") continue;
      if (!families.has(k.parent)) families.set(k.parent, []);
      families.get(k.parent).push(k);
    }
    const nestedAddrs = new Set();
    const activeKids = (parentAddr) => (families.get(parentAddr) ?? []).flatMap((term) => {
      nestedAddrs.add(term.address);
      const status = listedSet.get(term.address) ?? (term.status === "error" ? "blocked" : term.status);
      const children = activeKids(term.address);
      return status === "working" || status === "blocked" ? [{ term, status, children }] : children;
    });
    const collectKids = (kids, depth = 0) => kids.flatMap(({ term, status, children }, i) => [
      { term, status, depth, last: i === kids.length - 1 }, ...collectKids(children, depth + 1),
    ]);
    const kidMap = new Map();
    for (const a of spaceAgents) {
      kidMap.set(a.address, collectKids(activeKids(a.address)));
    }

    const roots = spaceAgents
      .filter((a) => !nestedAddrs.has(a.address))
      .sort((a, b) => agentPriority(b.status) - agentPriority(a.status) || b.seq - a.seq);

    const shownFocused = focused()?.terminal;
    const out = [];
    for (const a of roots) {
      const pane = allPanes.find((p) => p.pane === a.pane);
      const pic = appIcon(a.program, 13, t);
      const rawTitle = liveActivityTitle(a, pane);
      const dispTitle = maskAgentTitle(rawTitle, a.address);
      const elapsed = a.since ? age(Date.now() - a.since) : "";
      const kids = kidMap.get(a.address) ?? [];
      const snapshot = savedChildren[a.address];
      const owner = terminalsByAddress.get(a.address);
      const observed = snapshot && snapshot.app === a.app && snapshot.expires > now && snapshot.created === owner?.created_ms && snapshot.pid === owner?.foreground?.pid ? snapshot : null;
      const activeRow = a.focused || a.address === shownFocused;

      out.push(
        h_flex().id(`sp-ag-${a.address}`).h(26).pl(20).pr(6).gap(6).rounded(6).items_center().flex_none().cursor_pointer()
          .when(activeRow, (el) => el.bg(t.selected))
          .hover((s) => s.bg(t.hover))
          .tooltip(`${a.program?.name || "Agent"} · ${dispTitle} (${a.status})${kids.length ? ` · +${kids.length} sub-agent` : ""}`)
          .on_click(() => run("pane.focus", { pane: a.pane }))
          .child(div().w(1.5).h(14).rounded(1).flex_none().bg(t[a.status] ?? t.border))
          .when(Boolean(pic), (el) => el.child(pic))
          .child(
            div().flex_1().min_w(0).truncate().text_size(11.5)
              .text_color(a.status === "idle" && !activeRow ? t.dim : t.foreground)
              .child(dispTitle)
          )
          .when(kids.length > 0, (el) => el.child(div().px(4).py(0.5).rounded(4).bg(t.raised).text_size(9.5).text_color(t.muted).flex_none().child(`+${kids.length}`)))
          .when(Boolean(elapsed), (el) => el.child(div().text_size(10).text_color(t.dim).flex_none().child(elapsed)))
          .child(statusPill(t, a.status))
      );

      for (const kid of kids) {
        const k = kid.term;
        const kPic = appIcon(k.program, 12, t);
        const kLabel = k.name || k.template || k.program?.name || k.address;
        const dispKLabel = privacy ? maskAlias("subagent", kLabel) : kLabel;
        const hasPane = listedSet.has(k.address);
        out.push(
          h_flex().id(`sp-sub-${a.address}-${k.address}`).h(23).pl(30 + kid.depth * 10).pr(6).gap(5).rounded(6).items_center().flex_none().cursor_pointer()
            .hover((s) => s.bg(t.hover))
            .tooltip(`Sub-agent: ${dispKLabel} (${kid.status}) — click to ${hasPane ? "focus" : "peek"}`)
            .on_click(() => run(hasPane ? "pane.focus" : "terminal.peek", { terminal: k.address }))
            .child(div().text_size(10).text_color(t.dim).flex_none().child(kid.last ? "└" : "├"))
            .when(Boolean(kPic), (el) => el.child(kPic))
            .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).child(dispKLabel))
            .child(statusPill(t, kid.status))
        );
      }
      if (observed) out.push(...this.engineChildRows(t, a.address, observed, privacy));
    }
    return out;
  }

  engineChildRows(t, address, observed, privacy) {
    const labels = ["running", "queued"];
    const total = labels.reduce((sum, key) => sum + (observed.counts[key] ?? 0), 0);
    if (!total) return [];
    const summary = labels.flatMap((key) => observed.counts[key] ? [`${observed.counts[key]} ${key}`] : []).join(" · ");
    const examples = (observed.rows ?? []).filter((child) => labels.includes(child.status));
    return [
      h_flex().id(`sp-engine-children-${address}`).h(22).pl(30).pr(6).gap(5).items_center().flex_none()
        .tooltip(`${observed.source}: ${summary}${total > examples.length && examples.length ? ` · ${examples.length} recent shown` : ""}`)
        .child(div().text_size(10).text_color(t.dim).flex_none().child("↳"))
        .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.dim).child(`${observed.source} · ${summary}`)),
      ...examples.map((child, i) =>
        h_flex().id(`sp-engine-child-${address}-${i}`).h(20).pl(42).pr(6).gap(5).items_center().flex_none()
          .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.muted)
            .child(privacy ? maskAlias("subagent", child.name) : child.name))
          .child(div().flex_none().text_size(9.5).text_color(t.dim).child(child.status))
      ),
    ];
  }

  spaceRow(t, e, orderedList, allSpaces, isPinned, isFolded) {
    const s = e.space;
    const g = e.git;
    const badge = this.badges[e.folder] ?? fallbackBadge(s.name);
    const dispName = maskProject(s.name);
    const dispFolder = maskFolderPath(e.folder);
    const hovered = this.hoveredSpace === s.id;
    const bookmarked = this.isBookmarked(e.folder);
    const dirty = g?.dirty > 0;
    const gitSummary = g
      ? [g.branch && g.branch !== "main" && g.branch !== "master" ? maskBranch(g.branch) : "", dirty ? `*${g.dirty}` : "", g.ahead ? `↑${g.ahead}` : "", g.behind ? `↓${g.behind}` : ""].filter(Boolean).join(" ")
      : (s.branch && s.branch !== "main" && s.branch !== "master" ? maskBranch(s.branch) : "");
    const barColor = s.status ? (t[s.status] ?? "#00000000") : "#00000000";

    const fromOrderIdx = this.pressed ? orderedList.findIndex((x) => x.space.id === this.pressed) : -1;
    const myOrderIdx = orderedList.findIndex((x) => x.space.id === s.id);
    const isDropTarget = this.pressed !== null && this.over === s.id && this.pressed !== s.id;

    return v_flex().relative().id(`orbit-sp-${s.id}`).h(31).px(6).justify_center().rounded(7).flex_none().cursor_pointer()
      .when(s.active, (el) => el.bg(t.selected))
      .when(!s.active, (el) => el.hover((st) => st.bg(t.hover)))
      .when(this.pressed === s.id && this.over !== s.id, (el) => el.opacity(0.45))
      .when(isDropTarget, (el) =>
        el.child(
          div().absolute().left(4).right(4).h(2).rounded(1).bg(t.accent)
            .when(fromOrderIdx < myOrderIdx, (line) => line.bottom(0))
            .when(fromOrderIdx > myOrderIdx, (line) => line.top(0))
        )
      )
      .tooltip(`${dispName} · ${badge.label} · ${dispFolder}`)
      .on_hover((over, cx) => {
        if (over) this.hoveredSpace = s.id;
        else if (this.hoveredSpace === s.id) this.hoveredSpace = null;
        cx.notify();
      })
      .on_mouse_down("left", () => {
        this.pressed = s.id;
        this.over = s.id;
      })
      .on_mouse_move((_ev, cx) => {
        if (this.pressed === null) return;
        const src = allSpaces.find((sp) => sp.id === this.pressed);
        const sameMachine = src && (src.machine ?? null) === (s.machine ?? null);
        const nextOver = sameMachine ? s.id : null;
        if (this.over !== nextOver) {
          this.over = nextOver;
          cx.notify();
        }
      })
      .on_mouse_up("left", (_ev, cx) => {
        const from = this.pressed;
        const over = this.over;
        this.pressed = null;
        this.over = null;
        if (from && over === s.id && from !== s.id) {
          this.handleDrop(from, s.id, allSpaces);
        } else if (from === s.id) {
          run("space.select", { id: s.id });
        }
        cx.notify();
      })
      .on_mouse_down("right", (_ev, cx) => {
        cx.stop_propagation();
        openOverlay({ mod: "sheet-side", kind: "popup", width: 216, height: 260, props: { menu: "space", space: s.id } });
      })
      .child(
        h_flex().gap(6).items_center()
          .child(div().w(3).h(16).rounded(2).flex_none().bg(barColor))
          .child(this.badgeTile(badge, 18))
          .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(s.active ? t.foreground : t.muted).when(s.active, (el) => el.font_medium()).child(dispName))
          .when(!hovered && Boolean(gitSummary), (el) =>
            el.child(div().max_w(68).truncate().text_size(10.5).text_color(dirty ? t.working : t.dim).child(gitSummary))
          )
          .when(!hovered && e.agents.length > 0, (el) =>
            el.child(
              h_flex().id(`orbit-sp-fold-${s.id}`).px(3).py(1).gap(3).rounded(4).items_center().flex_none().cursor_pointer()
                .hover((st) => st.bg(t.raised))
                .tooltip(isFolded ? "Show agents in workspace" : "Hide agents in workspace")
                .on_mouse_down("left", (_ev, cx) => cx.stop_propagation())
                .on_click((_ev, cx) => {
                  cx.stop_propagation();
                  if (this.foldedSpaceAgents.has(s.id)) this.foldedSpaceAgents.delete(s.id);
                  else this.foldedSpaceAgents.add(s.id);
                  if (!checking()) localStorage.setItem("orbit.spaces.agentsFolded", JSON.stringify([...this.foldedSpaceAgents]));
                  cx.notify();
                })
                .children(
                  e.agents.slice(0, 4).map((a) =>
                    div().size(6).rounded(2).bg(t[a.status] ?? t.dim).opacity(a.status === "idle" ? 0.45 : 1)
                  )
                )
                .child(svg(`mods/workspace-chrome/chevron-${isFolded ? "right" : "down"}.svg`).size(10).text_color(t.dim))
            )
          )
          .when(!hovered && isPinned, (el) =>
            el.child(svg("mods/workspace-chrome/pin.svg").size(10).text_color(t.dim).opacity(0.75).flex_none())
          )
          .when(hovered, (el) =>
            el.child(
              h_flex().gap(2).flex_none().items_center()
                .child(
                  div().id(`orbit-sp-pin-${s.id}`).p(2).rounded(4).text_color(isPinned ? t.accent : t.dim)
                    .hover((st) => st.bg(t.raised).text_color(t.foreground)).tooltip(isPinned ? "Unpin workspace" : "Pin to top")
                    .on_mouse_down("left", (_ev, cx) => cx.stop_propagation())
                    .on_click((_ev, cx) => { cx.stop_propagation(); this.togglePinSpace(s.id, cx); })
                    .child(icon(isPinned ? "pin-off" : "pin", 11))
                )
                .child(
                  div().id(`orbit-sp-ql-${s.id}`).px(3).py(1).rounded(4).text_size(10.5)
                    .text_color(bookmarked ? t.working : t.dim)
                    .hover((st) => st.bg(t.raised).text_color(t.foreground))
                    .tooltip(bookmarked ? "Remove from Quick Launch" : "Save to Quick Launch")
                    .on_mouse_down("left", (_ev, cx) => cx.stop_propagation())
                    .on_click((_ev, cx) => { cx.stop_propagation(); this.toggleBookmark(s.name, e.folder, cx); })
                    .child(bookmarked ? "★" : "☆")
                )
                .child(
                  div().id(`orbit-sp-close-${s.id}`).px(3).py(1).rounded(4).text_size(11).text_color(t.dim)
                    .hover((st) => st.bg(t.raised).text_color(t.blocked)).tooltip("Close workspace")
                    .on_mouse_down("left", (_ev, cx) => cx.stop_propagation())
                    .on_click((_ev, cx) => { cx.stop_propagation(); run("space.close", { id: s.id }); })
                    .child("×")
                )
            )
          )
      );
  }

  renderSpaces(t, narrow, mac, width, cx) {
    isPrivacyEnabled();
    if (!checking() && !Array.isArray(shared("orbit.quicklaunch.items")) && this.quickLaunch.length > 0) {
      setShared("orbit.quicklaunch.items", this.quickLaunch);
    }
    const allSpaces = spaces();
    const allPanes = panes();
    const allAgents = agents();
    const allTerminals = terminals();
    const listedSet = new Map(allAgents.map((a) => [a.address, a.status]));
    const gitMap = shared("orbit.git.map") ?? {};

    const latestQlRev = shared("orbit.quicklaunch.rev") ?? 0;
    if (latestQlRev !== this.qlRev) {
      this.qlRev = latestQlRev;
      try {
        const parsed = JSON.parse(localStorage.getItem("orbit.quicklaunch.items") ?? "[]");
        if (Array.isArray(parsed)) this.quickLaunch = parsed;
      } catch {}
    }

    const liveIds = new Set(allSpaces.map((s) => s.id));
    if (this.pinnedSpaces.some((id) => !liveIds.has(id))) {
      this.pinnedSpaces = this.pinnedSpaces.filter((id) => liveIds.has(id));
      this.savePinned();
    }

    const agentsBySpace = new Map();
    for (const a of allAgents) {
      if (!agentsBySpace.has(a.space)) agentsBySpace.set(a.space, []);
      agentsBySpace.get(a.space).push(a);
    }

    const enriched = allSpaces.map((s) => {
      const folder = spaceFolder(s, allPanes);
      return { space: s, folder, agents: agentsBySpace.get(s.id) ?? [], git: gitMap[folder] ?? null };
    });

    this.ensureBadges(
      [
        ...enriched.map((e) => ({ path: e.folder, name: e.space.name })),
        ...this.quickLaunch.map((q) => ({ path: q.path, name: q.name })),
      ],
      cx
    );

    const pinnedSet = new Set(this.pinnedSpaces);
    const pinnedList = this.pinnedSpaces
      .map((id) => enriched.find((e) => e.space.id === id))
      .filter(Boolean);
    const unpinnedList = enriched.filter((e) => !pinnedSet.has(e.space.id));
    const orderedList = [...pinnedList, ...unpinnedList];

    if (narrow) {
      const railItems = orderedList.map((e) => {
        const badge = this.badges[e.folder] ?? fallbackBadge(e.space.name);
        return h_flex().id(`rail-sp-${e.space.id}`).w(34).h(30).rounded(7).items_center().justify_center().cursor_pointer()
          .when(e.space.active, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover))
          .tooltip(`${maskProject(e.space.name)} · ${badge.label}`)
          .on_click(() => run("space.select", { id: e.space.id }))
          .child(this.badgeTile(badge, 20));
      });
      return v_flex().size_full().min_h(0).items_center().gap(4).py(4)
        .child(this.btn(t, "orbit-rail-new", "plus", "New workspace", () => run("space.new")))
        .child(v_flex().id("orbit-rail-list").flex_1().min_h(0).items_center().gap(4).overflow_y_scrollbar().mode("hover").children(railItems));
    }

    const searchRow = mac && !window()?.fullscreen;
    const rows = [];

    const pushSpaceWithAgents = (e, isPinned) => {
      const hasUrgent = e.agents.some((a) => a.status === "blocked");
      const isFolded = !hasUrgent && this.foldedSpaceAgents.has(e.space.id);
      rows.push(this.spaceRow(t, e, orderedList, allSpaces, isPinned, isFolded));
      if (!isFolded && e.agents.length > 0) {
        rows.push(...this.spaceAgentTreeRows(t, e.agents, allPanes, allTerminals, listedSet));
      }
    };

    if (pinnedList.length) {
      rows.push(div().px(6).pt(2).pb(1).text_size(10).font_semibold().text_color(t.dim).child("PINNED"));
      for (const e of pinnedList) pushSpaceWithAgents(e, true);
      if (unpinnedList.length) {
        rows.push(div().h(1).my(4).mx(6).bg(t.border));
      }
    }

    for (const e of unpinnedList) pushSpaceWithAgents(e, false);

    return v_flex().size_full().min_h(0).text_size(13)
      .on_window_mouse_move((e, cx) => {
        if (e.pressed_button !== "left" && this.pressed !== null) {
          this.pressed = this.over = null;
          cx.notify();
        }
      })
      .when(searchRow, (el) => el.child(h_flex().flex_none().px(8).child(this.searchBox(t, mac, width))))
      .child(
        h_flex().h(28).flex_none().px(12).mt(2).items_center().justify_between()
          .text_size(11.5).font_medium().text_color(t.dim)
          .child("Workspaces")
          .child(this.btn(t, "orbit-new-space", "plus", "New workspace", () => run("space.new")))
      )
      .child(
        v_flex().id("orbit-spaces-scroll").flex_1().min_h(0).px(8).pb(6).gap(1)
          .overflow_y_scrollbar().mode("hover").track_scroll(this.scroll)
          .on_mouse_up("left", (_e, cx) => {
            if (this.pressed !== null) {
              this.pressed = this.over = null;
              cx.notify();
            }
          })
          .children(rows)
      );
  }

  renderQuickLaunch(t, narrow, _width, cx) {
    isPrivacyEnabled();
    const items = this.getQuickLaunchItems();
    this.quickLaunch = items;
    const folded = this.isQuickLaunchFolded();
    const allPanes = panes();
    const allSpaces = spaces();
    const openPaths = new Set(allSpaces.map((s) => spaceFolder(s, allPanes)));
    const gitMap = shared("orbit.git.map") ?? {};

    this.ensureBadges(items.map((q) => ({ path: q.path, name: q.name })), cx);

    if (narrow) {
      this.fitQuickLaunch(28);
      return h_flex().id("orbit-ql-rail").size_full().items_center().justify_center()
        .border_t(1).border_color(t.border).text_size(12).text_color(t.dim)
        .tooltip(`Quick Launch (${items.length})`)
        .child("☆");
    }

    const winH = shared("orbit.window.dims")?.height ?? 860;
    const maxPx = winH < 720 ? 110 : 140;
    const targetPx = folded ? 28 : Math.min(maxPx, Math.max(58, 28 + Math.max(1, items.length) * 29 + 6));
    this.fitQuickLaunch(targetPx);

    const header = h_flex().id("orbit-ql-hdr").h(28).px(10).gap(5).items_center().flex_none()
      .border_t(1).border_color(t.border)
      .child(
        h_flex().id("orbit-ql-toggle").flex_1().min_w(0).gap(5).items_center().cursor_pointer()
          .on_click((_e, cx) => {
            const next = !this.isQuickLaunchFolded();
            this.qlFolded = next;
            this.qlResize = null;
            if (!checking()) {
              localStorage.setItem("orbit.quicklaunch.folded", String(next));
              setShared("orbit.quicklaunch.folded", next);
            }
            cx.notify();
          })
          .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(10).text_color(t.dim))
          .child(div().text_size(11).font_semibold().text_color(t.dim).child("Quick Launch"))
          .when(items.length > 0, (el) => el.child(div().text_size(10).text_color(t.dim).child(String(items.length))))
      )
      .child(
        div().id("orbit-ql-add").size(20).flex().items_center().justify_center().rounded(5).cursor_pointer()
          .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Add folder to Quick Launch")
          .on_click((_e, cx) => this.addQuickLaunchFolder(cx))
          .child(icon("plus", 12))
      );

    if (folded) {
      return v_flex().size_full().min_h(0).overflow_hidden().child(header);
    }

    const rows = [];
    if (!items.length) {
      rows.push(
        h_flex().id("orbit-ql-empty").px(10).py(5).gap(6).rounded(6).items_center().cursor_pointer()
          .text_size(11).text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.muted))
          .on_click((_e, cx) => this.addQuickLaunchFolder(cx))
          .child("Save workspaces with ☆ or click + to add folders")
      );
    } else {
      const fromQlIdx = this.pressedQl ? items.findIndex((x) => x.path === this.pressedQl) : -1;
      for (let qi = 0; qi < items.length; qi++) {
        const item = items[qi];
        const hovered = this.hoveredQl === item.path;
        const isOpen = openPaths.has(item.path);
        const g = gitMap[item.path] ?? null;
        const badge = this.badges[item.path] ?? fallbackBadge(item.name);
        const dispName = maskProject(item.name);
        const dispPath = maskFolderPath(item.path);
        const isDropTarget = this.pressedQl !== null && this.overQl === item.path && this.pressedQl !== item.path;

        rows.push(
          v_flex().relative().id(`orbit-ql-${item.path}`).h(28).pl(8).pr(6).justify_center().rounded(6).flex_none().cursor_pointer()
            .hover((st) => st.bg(t.hover))
            .when(this.pressedQl === item.path && this.overQl !== item.path, (el) => el.opacity(0.45))
            .when(isDropTarget, (el) =>
              el.child(
                div().absolute().left(4).right(4).h(2).rounded(1).bg(t.accent)
                  .when(fromQlIdx < qi, (line) => line.bottom(0))
                  .when(fromQlIdx > qi, (line) => line.top(0))
              )
            )
            .tooltip(`${dispName} · ${badge.label} · ${dispPath}${isOpen ? " (open)" : ""} — Click to open terminal · Drag to reorder · ⋯ for agents`)
            .on_hover((over, cx) => {
              if (over) this.hoveredQl = item.path;
              else if (this.hoveredQl === item.path) this.hoveredQl = null;
              cx.notify();
            })
            .on_mouse_down("left", () => {
              this.pressedQl = item.path;
              this.overQl = item.path;
            })
            .on_mouse_move((_ev, cx) => {
              if (this.pressedQl === null) return;
              if (this.overQl !== item.path) {
                this.overQl = item.path;
                cx.notify();
              }
            })
            .on_mouse_up("left", (_ev, cx) => {
              const from = this.pressedQl;
              const over = this.overQl;
              this.pressedQl = null;
              this.overQl = null;
              if (from && over === item.path && from !== item.path) {
                this.reorderQuickLaunch(from, item.path);
              } else if (from === item.path) {
                this.launchQuickItem(item);
              }
              cx.notify();
            })
            .on_mouse_down("right", (_ev, cx) => {
              cx.stop_propagation();
              this.openQuickMenu(item);
            })
            .child(
              h_flex().gap(6).items_center()
                .child(this.badgeTile(badge, 16))
                .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(isOpen ? t.foreground : t.muted).child(dispName))
                .when(!hovered && g?.dirty > 0, (el) => el.child(div().text_size(10).text_color(t.working).child(`*${g.dirty}`)))
                .when(!hovered && isOpen, (el) => el.child(div().size(5).rounded_full().bg(t.done).flex_none()))
                .when(hovered, (el) =>
                  el.child(
                    h_flex().gap(2).flex_none().items_center()
                      .child(
                        div().id(`ql-more-${item.path}`).px(4).py(1).rounded(4).text_size(12).text_color(t.muted)
                          .hover((st) => st.bg(t.raised).text_color(t.foreground)).tooltip("Launch agent or options")
                          .on_mouse_down("left", (_ev, cx) => cx.stop_propagation())
                          .on_click((_ev, cx) => { cx.stop_propagation(); this.openQuickMenu(item); })
                          .child("⋯")
                      )
                      .child(
                        div().id(`ql-rm-${item.path}`).px(3).py(1).rounded(4).text_size(11).text_color(t.dim)
                          .hover((st) => st.bg(t.raised).text_color(t.blocked)).tooltip("Remove from Quick Launch")
                          .on_mouse_down("left", (_ev, cx) => cx.stop_propagation())
                          .on_click((_ev, cx) => { cx.stop_propagation(); this.toggleBookmark(item.name, item.path, cx); })
                          .child("×")
                      )
                  )
                )
            )
        );
      }
    }

    return v_flex().size_full().min_h(0).overflow_hidden()
      .on_window_mouse_move((e, cx) => {
        if (e.pressed_button !== "left" && this.pressedQl !== null) {
          this.pressedQl = this.overQl = null;
          cx.notify();
        }
      })
      .child(header)
      .child(
        v_flex().id("orbit-ql-scroll").flex_1().min_h(0).px(8).pb(4).gap(1)
          .overflow_y_scrollbar().mode("hover").track_scroll(this.qlScroll)
          .children(rows)
      );
  }

  renderAgents(t, narrow) {
    isPrivacyEnabled();
    const list = [...agents()];
    const now = Date.now();
    let dirty = false;
    for (const a of list) {
      const prev = this.changed[a.address];
      if (!prev || prev.s !== a.status) {
        this.changed[a.address] = { s: a.status, at: a.since ?? now };
        dirty = true;
      }
    }
    if (dirty && !checking()) localStorage.setItem("orbit.agents.changed", JSON.stringify(this.changed));

    list.sort((a, b) =>
      Number(b.pinned) - Number(a.pinned)
      || agentPriority(b.status) - agentPriority(a.status)
      || (this.changed[b.address]?.at ?? 0) - (this.changed[a.address]?.at ?? 0)
      || b.seq - a.seq
    );
    setAgentOrder(list.map((a) => a.address));

    if (narrow) {
      return v_flex().size_full().min_h(0).items_center().gap(3).py(4)
        .child(
          v_flex().id("orbit-agents-rail").flex_1().min_h(0).items_center().gap(3).overflow_y_scrollbar().mode("hover")
            .children(list.map((a, i) => {
              return h_flex().id(`ra-${a.address}`).w(36).h(26).px(2).gap(3).rounded(6).items_center().justify_center().cursor_pointer()
                .when(a.focused, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover))
                .tooltip(`${maskProject(a.space_name || "Workspace")} · ${maskAgentTitle(a.tab_name || a.program?.name, a.address)} (${a.status})`)
                .on_click(() => run("pane.focus", { pane: a.pane }))
                .child(appIcon(a.program, 14, t) ?? div().text_size(11).text_color(t.muted).child(String(i + 1)))
                .child(statusDot(t, a.status, 6));
            }))
        );
    }

    const needs = list.filter((a) => a.status === "blocked").length;
    const allPanes = panes();
    const rows = list.map((a) => {
      const pic = appIcon(a.program, 14, t);
      const pane = allPanes.find((p) => p.pane === a.pane);
      const cwdBase = (pane?.cwd ?? "").replace(/\/+$/, "").split("/").pop() || "";
      const project = (!a.space_name || /^\d+$/.test(a.space_name) || a.space_name === "~") ? (cwdBase || "Workspace") : a.space_name;
      const rawTab = (a.tab_name ?? "").trim();
      const label = a.pane_name || (rawTab && !/^\d+$/.test(rawTab) ? rawTab : "") || a.program?.name || a.address;
      const dispProject = maskProject(project);
      const dispLabel = maskAgentTitle(label, a.address);
      const hovered = this.hoveredAgent === a.address;
      const elapsed = age(now - (this.changed[a.address]?.at ?? now));
      return h_flex().id(`orbit-ag-${a.address}`).h(29).px(8).gap(6).rounded(7).flex_none().items_center().cursor_pointer()
        .when(a.focused, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover))
        .tooltip(`${dispProject} · ${dispLabel} (${a.status})`)
        .on_hover((over, cx) => {
          if (over) this.hoveredAgent = a.address;
          else if (this.hoveredAgent === a.address) this.hoveredAgent = null;
          cx.notify();
        })
        .on_click(() => run("pane.focus", { pane: a.pane }))
        .when(Boolean(pic), (el) => el.child(pic))
        .child(
          h_flex().flex_1().min_w(0).gap(4).items_center()
            .child(
              div().min_w(0).max_w(105).truncate().text_size(12.5)
                .text_color(a.status === "idle" && !a.focused ? t.muted : t.foreground)
                .child(dispProject)
            )
            .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(`· ${dispLabel}`))
        )
        .when(hovered, (el) =>
          el.child(
            div().id(`orbit-pin-${a.address}`).p(2).rounded(4).text_color(t.dim).hover((s) => s.bg(t.raised).text_color(t.foreground))
              .tooltip(a.pinned ? "Unpin" : "Pin")
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .on_click((_e, cx) => { cx.stop_propagation(); run("terminal.pin", { terminal: a.address, pinned: !a.pinned }); })
              .child(icon(a.pinned ? "pin-off" : "pin", 12))
          )
        )
        .when(!hovered, (el) => el.child(div().text_size(10.5).text_color(t.dim).flex_none().child(elapsed)))
        .when(!hovered || a.status === "blocked", (el) =>
          el.child(
            a.status === "blocked"
              ? h_flex().h(17).px(5).rounded(4).bg(`${t.blocked}26`).text_color(t.blocked).text_size(10).font_semibold().flex_none().items_center().child("Ask")
              : statusDot(t, a.status, 7)
          )
        );
    });

    return v_flex().size_full().min_h(0)
      .child(
        h_flex().h(28).flex_none().px(12).mt(2).items_center().justify_between()
          .text_size(11.5).font_medium().text_color(t.dim)
          .child(
            h_flex().gap(6).items_center()
              .child("Agents")
              .when(list.length > 0, (el) => el.child(div().text_color(t.dim).child(String(list.length))))
              .when(needs > 0, (el) => el.child(div().text_color(t.blocked).child(`${needs} ask`)))
          )
      )
      .when(list.length === 0, (el) =>
        el.child(div().px(12).py(4).text_size(11.5).text_color(t.dim).child("No active agents yet. Start any agent from a tab or Quick Launch."))
      )
      .child(v_flex().id("orbit-agents-scroll").flex_1().min_h(0).px(8).pb(4).gap(1).overflow_y_scrollbar().mode("hover").children(rows));
  }

  renderFoot(t, narrow) {
    const machine = spaces().find((s) => s.active)?.machine ?? null;
    const label = machine ? (isPrivacyEnabled() ? maskAlias("host", machine) : machine) : "This computer";
    const openMachines = () => openOverlay({ mod: "sheet-side", kind: "popup", width: 220, height: 320, props: { menu: "machines" } });
    const { app, mode } = updates();
    const settingsBtn = this.btn(t, "orbit-settings", "settings", "Settings", () => run("app.settings"))
      .relative()
      .when(Boolean(app.ready || (app.available && !(mode === "auto" && app.downloading))), (el) =>
        el.child(div().absolute().top(3).right(3).size(5).rounded_full().bg(t.accent))
      );
    if (narrow) {
      return h_flex().size_full().items_center().justify_center().border_t(1).border_color(t.border)
        .child(this.btn(t, "orbit-machines", machine ? "server" : "monitor", label, openMachines).w(22))
        .child(settingsBtn.w(22));
    }
    return h_flex().size_full().px(8).items_center().justify_between().border_t(1).border_color(t.border)
      .child(
        h_flex().id("orbit-machines").h(26).min_w(0).px(7).gap(7).items_center().rounded(6)
          .text_size(12).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
          .on_click(openMachines)
          .child(icon(machine ? "server" : "monitor", 14))
          .child(div().min_w(0).truncate().child(label))
          .child(icon("chevron-down", 12))
      )
      .child(settingsBtn);
  }

  renderQuotaFilterMenu(t) {
    const q = shared("orbit.quota.summary") ?? {};
    const discovered = q.discoveredProviders ?? [];
    const activeSet = new Set(q.activeProviders ?? []);
    const hiddenSet = new Set(Array.isArray(shared("orbit.quota.hidden")) ? shared("orbit.quota.hidden") : []);

    const updateHidden = (nextSet, cx) => {
      if (!checking()) {
        setShared("orbit.quota.hidden", [...nextSet]);
        setShared("orbit.quota.hiddenRev", Date.now());
      }
      cx.notify();
    };

    const toggle = (id, cx) => {
      const next = new Set(hiddenSet);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      updateHidden(next, cx);
    };

    const h = Math.min(260, 42 + Math.max(1, discovered.length) * 25);
    return v_flex().id("orbit-qf-menu").w_full().h(h).min_h(0).bg(t.popover).p(4).gap(2).text_size(11.5)
      .track_focus(this.handle)
      .on_key_down((e) => {
        if (e.key === "escape") closeOverlay(props()?.overlay);
      })
      .child(
        h_flex().px(6).pt(2).pb(4).items_center().justify_between().border_b(1).border_color(t.border).flex_none()
          .child(div().text_size(10.5).font_semibold().text_color(t.dim).child("Providers"))
          .when(hiddenSet.size > 0, (el) =>
            el.child(
              div().id("qf-show-all").px(5).py(0.5).rounded(4).text_size(10).font_medium().text_color(t.accent).cursor_pointer()
                .hover((s) => s.bg(t.hover))
                .on_click((_e, cx) => updateHidden(new Set(), cx))
                .child("Show all")
            )
          )
      )
      .child(
        v_flex().flex_1().min_h(0).pt(1).gap(1).overflow_y_scrollbar()
          .when(discovered.length === 0, (el) =>
            el.child(div().px(6).py(6).text_size(11).text_color(t.dim).child("No providers detected."))
          )
          .children(
            discovered.map((p) => {
              const checked = !hiddenSet.has(p.id);
              const isActive = activeSet.has(p.id);
              return h_flex().id(`qfm-${p.id}`).h(24).px(6).gap(7).rounded(5).items_center().flex_none().cursor_pointer()
                .hover((s) => s.bg(t.hover))
                .on_click((_e, cx) => toggle(p.id, cx))
                .child(
                  h_flex().size(13).rounded(3).flex_none().items_center().justify_center().text_size(9).font_bold()
                    .when(checked, (el) => el.bg(t.accent).text_color("#ffffff"))
                    .when(!checked, (el) => el.border_1().border_color(t.input))
                    .child(checked ? "✓" : "")
                )
                .child(p.tint ? svg(p.icon).size(11).text_color(t.muted).flex_none() : image(p.icon).size(11).flex_none())
                .child(div().flex_1().min_w(0).truncate().text_color(checked ? t.foreground : t.dim).child(p.name))
                .when(isActive, (el) => el.child(div().size(5).rounded_full().bg(t.done).flex_none().tooltip("Active in current session")));
            })
          )
      );
  }

  refreshActiveContext(address, cx) {
    if (checking() || this.contextBusy || !/^t[1-9]\d*$/.test(address)) return;
    this.contextBusy = true;
    const previous = this.contextResult?.address === address ? this.contextResult : null;
    cx.spawn(async (cx) => {
      try {
        const args = [`${appHome()}/mods/orbit-sidebar/native-context.mjs`, address];
        if (previous?.revision) args.push(previous.revision);
        const result = await exec("node", args, { timeout: 4500 });
        if (this.contextAddress !== address) return;
        const data = result.code === 0 ? JSON.parse(result.stdout) : { reason: "Native usage reader unavailable" };
        this.contextResult = data.unchanged && previous ? previous : { ...data, address };
      } catch {
        if (this.contextAddress === address) this.contextResult = { address, reason: "Native usage reader unavailable" };
      } finally {
        this.contextBusy = false;
        cx.notify();
      }
    });
  }

  /** @param {number} height */
  fitActiveContext(height) {
    if (checking() || !window()?.visible || layoutOptions().show_active_context === false) return;
    const node = findNode(layout(), "sidebar-context");
    if (!node || node.hidden || node.size?.px === height) {
      this.contextResize = null;
      return;
    }
    const key = `${node.size?.px}:${height}`;
    if (this.contextResize === key) return;
    this.contextResize = key;
    run("layout.resize", { id: "sidebar-context", px: height });
  }

  renderActiveContext(t, narrow, sidebarWidth, cx) {
    const context = activeContext(focused(), panes(), agents());
    const name = context?.agent?.program?.name || context?.agent?.app;
    const address = context?.terminal;
    const eligible = SUPPORTED_CONTEXT_APPS.has(String(context?.agent?.app ?? "").toLowerCase()) && /^t[1-9]\d*$/.test(address);
    const target = eligible ? address : null;
    if (this.contextAddress !== target) {
      this.contextAddress = target;
      this.contextResult = null;
    }
    const data = eligible && this.contextResult?.address === address ? this.contextResult : null;
    if (eligible && !data && window()?.visible && layoutOptions().show_active_context !== false) this.refreshActiveContext(address, cx);
    const percent = Number.isFinite(data?.used) && data?.capacity > 0 ? data.used * 100 / data.capacity : null;
    const text = percent === null ? "—" : `${percent.toFixed(1)}%`;
    const note = data?.reason ?? (data ? "Waiting for context measurement" : eligible ? "Reading native session…"
      : name ? "Native usage not supported here" : context ? "No active agent" : "Focus an agent terminal");
    const heading = div().text_size(10).font_semibold().text_color(t.muted).child(narrow ? "CTX" : "Active Session Context");
    const dim = CONTEXT_CARD;
    const card = v_flex().id("orbit-active-context").size_full().min_w(0).overflow_hidden().border_t(dim.border).border_color(t.border);
    if (narrow) {
      this.fitActiveContext(contextPanelHeight("rail"));
      return card.items_center().justify_center().gap(dim.gap).child(heading)
        .tooltip(percent === null ? note : `${name} · ${text} · saved context estimate`)
        .child(div().text_size(10).text_color(t.muted).child(text));
    }
    const title = h_flex().h(dim.title).flex_none().items_center().justify_between().gap(6).child(heading)
      .when(Boolean(name), (el) => el.child(div().truncate().text_size(9.5).text_color(t.dim).child(data?.capacity ? `${name} · saved` : name)));
    const body = card.px(dim.paddingX).py(dim.paddingY).gap(dim.gap).child(title);
    const detailRow = () => h_flex().h(dim.row).flex_none().items_center().gap(6).text_size(9.5).text_color(t.dim);
    if (!data?.capacity) {
      this.fitActiveContext(contextPanelHeight("empty"));
      return body.child(detailRow().child(div().truncate().tooltip(note).child(note)));
    }
    const totals = data.totals ?? {};
    const split = data.breakdown;
    const cache = [
      ["Cache read", totals.cacheRead, t.ansi5],
      ["Cache write", totals.cacheWrite, t.working],
    ];
    const segments = [
      ["Input", split?.input, t.ansi2], ["Output", split?.output, t.ansi1],
      ["Cache read", split?.cacheRead, t.ansi5], ["Cache write", split?.cacheWrite, t.working],
      ["Estimated context", split?.estimated, t.dim], ["Unclassified", split?.other ?? (!split ? data.used : null), t.muted],
    ].filter(([, count]) => count > 0);
    const trackWidth = Math.max(1, sidebarWidth - 2 * dim.paddingX);
    const widths = contextBarWidths(segments.map(([, count]) => count), data.capacity, trackWidth);
    const showCache = cache.some(([, count]) => count != null);
    const stacked = sidebarWidth < 270;
    const stackMetrics = sidebarWidth < 245;
    this.fitActiveContext(contextPanelHeight("usage", (stacked ? 3 : 1) + Number(showCache), stackMetrics));

    const totalTokens = (value) => value == null ? "—" : contextTokens(value);
    const groupLabel = (label, color) => h_flex().w(48).flex_none().items_center().gap(4).font_semibold()
      .child(div().size(6).rounded(2).flex_none().bg(color)).child(label);
    const sessionLabel = () => groupLabel("Session:", t.ansi3);
    // Keep the same column starts in both rows, regardless of the token counts.
    const legendRow = (group, first, second) => detailRow().gap(4).child(group)
      .child(first.flex_1().min_w(0)).child(second.flex_1().min_w(0));
    const cacheValue = (label, value) => div().min_w(0).truncate()
      .tooltip(`${label}: ${value ?? "unavailable"} cumulative tokens`).child(`${label} ${totalTokens(value)}`);
    const legend = (label, arrow, color, total, last) => h_flex().min_w(0).gap(3).items_center()
      .tooltip(`${label === "In" ? "Input (excluding cache)" : "Output"}: ${total ?? "unavailable"} cumulative tokens${last == null ? "" : `; ${last} in the last measured request (already included)`}`)
      .child(div().flex_none().text_color(color).font_bold().child(arrow))
      .child(div().truncate().child(`${label} ${totalTokens(total)}`))
      .when(last != null, (el) => el.child(div().flex_none().text_color(t.ansi3).child(`(+${label.toLowerCase()} ${contextTokens(last)})`)));
    const input = legend("In", "↑", t.ansi2, totals.input, split?.input);
    const output = legend("Out", "↓", t.ansi1, totals.output, split?.output);
    const cost = data.cost == null ? null : (isPrivacyEnabled() ? MASKED_MONEY : `$${data.cost.toFixed(data.cost > 0 && data.cost < 1 ? 3 : 2)}`);
    const tokens = `${totalTokens(data.used)} / ${contextTokens(data.capacity)}`;
    const compactions = Number(data.compactions ?? 0);
    const tipLines = [
      `Model: ${data.model}`,
      `Saved context: ${tokens} (${text})`,
    ];
    if (compactions > 0) tipLines.push(`Compactions: ${compactions}`);
    if (split?.estimated > 0) tipLines.push(`Estimated tail: +${contextTokens(split.estimated)}`);
    tipLines.push(
      "",
      "Session Totals:",
      `  Input: ${totalTokens(totals.input)}`,
      `  Output: ${totalTokens(totals.output)}`,
    );
    if (totals.reasoning > 0) tipLines.push(`  Thinking: ${contextTokens(totals.reasoning)}`);
    tipLines.push(
      `  Cache Read: ${totalTokens(totals.cacheRead)}`,
      `  Cache Write: ${totalTokens(totals.cacheWrite)}`,
    );
    if (cost != null) tipLines.push(`  Est. Cost: ${cost} (not a bill)`);
    if (data.mix && typeof data.mix === "object") {
      const mixLines = [];
      if (data.mix.think > 0) mixLines.push(`  Thinking: ~${contextTokens(data.mix.think)}`);
      if (data.mix.shell > 0) mixLines.push(`  Shell: ~${contextTokens(data.mix.shell)}`);
      if (data.mix.files > 0) mixLines.push(`  Files: ~${contextTokens(data.mix.files)}`);
      if (data.mix.compact > 0) mixLines.push(`  Compaction: ~${contextTokens(data.mix.compact)}`);
      if (mixLines.length) tipLines.push("", "Context Mix (est.):", ...mixLines);
    }
    const contextTooltip = tipLines.join("\n");
    const contextSummary = div().min_w(0).truncate().text_size(stackMetrics ? 9.5 : 10.5).text_color(t.muted)
      .tooltip(contextTooltip)
      .child(`Context ${tokens}${cost == null ? "" : ` (est. ${cost})`}`);
    return body
      .child(h_flex().h(dim.metrics).flex_none().justify_between().items_center().gap(5)
        .child(
          h_flex().gap(5).items_center().flex_none()
            .child(div().flex_none().text_size(18).font_bold().text_color(t.foreground).tooltip(contextTooltip).child(text))
            .when(compactions > 0, (el) =>
              el.child(
                h_flex().h(16).px(5).rounded(4).bg(t.raised).items_center().flex_none()
                  .tooltip(`Session compacted ${compactions} ${compactions === 1 ? "time" : "times"}`)
                  .child(div().text_size(9).font_semibold().text_color(t.dim).child(`Compact x${compactions}`))
              )
            )
        )
        .when(!stackMetrics, (el) => el.child(contextSummary)))
      .when(stackMetrics, (el) => el.child(detailRow().child(contextSummary)))
      .child(h_flex().w_full().h(dim.bar).flex_none().rounded(3).bg(t.raised).overflow_hidden()
        .tooltip(contextTooltip)
        .children(segments.map(([label, count, color], i) =>
          div().h(dim.bar).w(`${widths[i] * 100 / trackWidth}%`).flex_none().bg(color).tooltip(`${label}: ${count} tokens in the saved context`))))
      .children(stacked ? [detailRow().child(sessionLabel()), detailRow().child(input), detailRow().child(output)]
        : [legendRow(sessionLabel(), input, output)])
      .when(showCache, (el) => el.child(legendRow(groupLabel("Cache:", t.ansi5),
        cacheValue("Read", totals.cacheRead), cacheValue("Write", totals.cacheWrite))));
  }

  render(cx) {
    const t = theme();
    if (this.menu === "quick-launch") return this.renderQuickLaunchMenu(t);
    if (this.menu === "quota-filter") return this.renderQuotaFilterMenu(t);
    const root = layout();
    const node = findNode(root, SIDEBAR.id);
    const width = node?.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
    const narrow = !expanded(width);
    if (this.part === "top") rememberWidth(root, node);
    switch (this.part) {
      case "top": return this.renderTop(t, narrow, window()?.platform === "macos", width);
      case "quicklaunch": return this.renderQuickLaunch(t, narrow, width, cx);
      case "quota": return this.quota ? this.quota.render(t, narrow, cx) : div().size_full();
      case "agents": return this.renderAgents(t, narrow);
      case "context": return this.renderActiveContext(t, narrow, width, cx);
      case "foot": return this.renderFoot(t, narrow);
      default: return this.renderSpaces(t, narrow, window()?.platform === "macos", width, cx);
    }
  }
}
