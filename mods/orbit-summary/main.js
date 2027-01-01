import { View, div, image, svg } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { agents, checking, nextCommand, openOverlay, panes, run, setBadge, setShared, settings, shared, spaces, terminals, theme, window } from "herdr";
import {
  isPrivacyEnabled,
  maskAgentTitle,
  maskBranch,
  maskPath,
  maskProject,
  maskPrompt,
  pruneUnreadMap,
  readAgentAsk,
  readUnreadMap,
  scanAllGit,
  sendQuickReply,
  toggleAgentUnread,
  writeUnreadMap,
} from "./scanner.js";

function age(ms) {
  const m = Math.floor(Math.max(0, ms) / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

function appIcon(program, size, t) {
  if (!program?.icon) return null;
  return program.tint
    ? svg(program.icon).size(size).flex_none().text_color(t.foreground)
    : image(program.icon).size(size).flex_none();
}

function modalDims() {
  const size = shared("orbit.window.dims");
  const w = Math.min(1180, Math.max(820, Math.round((size?.width ?? 1360) * 0.88)));
  const h = Math.min(780, Math.max(540, Math.round((size?.height ?? 860) * 0.84)));
  return { width: w, height: h };
}

function openModal(view, extra = {}) {
  const { width, height } = modalDims();
  openOverlay({
    mod: "orbit-modal",
    kind: "dialog",
    frame: "none",
    width,
    height,
    props: { view, ...extra },
  });
}

function providerTag(t, label) {
  const text = label || "LOCAL";
  const color = text === "GitHub" ? t.accent : text === "Forgejo" ? t.done : text === "Gitea" ? t.working : t.dim;
  return div().px(5).py(1).rounded(4).bg(`${color}22`).text_color(color).text_size(9.5).font_semibold().flex_none().child(text);
}

export default class OrbitSummary extends View {
  init(_props, cx) {
    this.asksMap = {};
    this.gitMap = {};
    this.scanning = false;
    this.lastBadge = null;
    this.sendingAddr = null;
    this.banner = null;
    this.replyAddr = null;
    this.replyInput = null;
    this.replyText = "";
    this.lastAskSig = "";
    this.askPollScheduled = false;
    this.panelHeight = 800;
    this.prevAgentStatus = new Map();
    this.pruneQueued = false;
    this.lastCountsSig = "";
    this.countsQueued = false;
    try {
      const saved = localStorage.getItem("orbit.summary.folded") ?? localStorage.getItem("pm.summary.folded") ?? "[]";
      this.foldedSections = new Set(JSON.parse(saved));
    } catch {
      this.foldedSections = new Set();
    }

    if (checking()) return;
    if (shared("orbit.agents.unread") == null) {
      writeUnreadMap(readUnreadMap());
    }
    this.refreshAsks(cx);
    this.refreshGit(cx, true);
    cx.timer.every(1500, (cx) => {
      if (window()?.visible && agents().some((a) => a.status === "blocked" || a.status === "done")) {
        this.refreshAsks(cx);
      }
    });
    cx.timer.every(45000, (cx) => { if (window()?.visible) this.refreshGit(cx, false); });
    cx.timer.every(180000, (cx) => { if (window()?.visible) this.refreshGit(cx, true); });
    cx.spawn(async (cx) => {
      for (;;) {
        const cmd = await nextCommand();
        if (cmd === "refresh") {
          this.refreshAsks(cx);
          this.refreshGit(cx, true);
        }
        cx.notify();
      }
    });
  }

  close() {
    try { this.replyInput?.release?.(); } catch {}
  }

  toggleInlineReply(address, cx) {
    if (this.replyAddr === address) {
      try { this.replyInput?.release?.(); } catch {}
      this.replyInput = null;
      this.replyAddr = null;
      this.replyText = "";
      cx.notify();
      return;
    }
    try { this.replyInput?.release?.(); } catch {}
    this.replyAddr = address;
    this.replyText = "";
    this.replyInput = InputState.new({ value: "" });
    this.replyInput.on("change", (_e, cx) => {
      this.replyText = this.replyInput.value();
      cx.notify();
    });
    this.replyInput.on("submit", (_e, cx) => {
      const ag = agents().find((x) => x.address === address);
      if (ag && this.replyText.trim()) {
        this.answerAgent(ag, this.replyText.trim(), this.replyText.trim(), cx);
      }
    });
    this.replyInput.focus();
    cx.notify();
  }

  syncUnread(allAgents, cx) {
    const { map, changed } = pruneUnreadMap(allAgents, this.prevAgentStatus);
    if (changed && !checking() && !this.pruneQueued) {
      this.pruneQueued = true;
      cx.timer.after(0, () => {
        this.pruneQueued = false;
        writeUnreadMap(map);
        this.publishCounts(map);
      });
    }
    return map;
  }

  answerAgent(a, payloadText, displayAnswer, cx, keys = null) {
    if (this.sendingAddr) return;
    const pane = panes().find((p) => p.pane === a.pane);
    const cwdBase = (pane?.cwd ?? "").replace(/\/+$/, "").split("/").pop() || "";
    const project = (!a.space_name || /^\d+$/.test(a.space_name) || a.space_name === "~") ? (cwdBase || "Workspace") : a.space_name;
    const label = a.program?.name || a.app || "Agent";

    this.sendingAddr = a.address;
    this.banner = null;
    if (this.replyAddr === a.address) {
      try { this.replyInput?.release?.(); } catch {}
      this.replyInput = null;
      this.replyAddr = null;
      this.replyText = "";
    }
    cx.notify();

    cx.spawn(async (cx) => {
      try {
        const res = await sendQuickReply(a.address, payloadText, keys);
        const dispProj = maskProject(project);
        const dispAns = isPrivacyEnabled() ? "[Hidden in Privacy Mode]" : displayAnswer;
        if (res.code === 0) {
          delete this.asksMap[a.address];
          setShared("orbit.asks.map", { ...this.asksMap });
          const b = { ok: true, text: `Sent to ${dispProj} (${label}): "${dispAns}"` };
          this.banner = b;
          cx.timer.after(4000, (cx) => { if (this.banner === b) { this.banner = null; cx.notify(); } });
        } else {
          this.banner = { ok: false, text: `Failed to send to ${dispProj}: ${res.stderr}` };
        }
      } finally {
        this.sendingAddr = null;
        this.refreshAsks(cx);
        cx.notify();
      }
    });
  }

  openRepo(repo, openChanges) {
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
    if (openChanges) {
      run("layout.select", { stack: "panel-body", child: "changes" });
      run("layout.show", { id: "panel" });
    }
  }

  refreshAsks(cx) {
    const live = agents().filter((a) => a.status === "blocked" || a.status === "done");
    const liveAddrs = new Set(live.map((a) => a.address));
    for (const addr of Object.keys(this.asksMap)) {
      if (!liveAddrs.has(addr)) delete this.asksMap[addr];
    }
    if (!live.length) {
      setShared("orbit.asks.map", this.asksMap);
      this.publishCounts();
      return;
    }
    cx.spawn(async (cx) => {
      await Promise.all(
        live.map(async (a) => {
          const info = await readAgentAsk(a.address);
          if (info) this.asksMap[a.address] = info;
        })
      );
      setShared("orbit.asks.map", { ...this.asksMap });
      this.publishCounts();
      cx.notify();
    });
  }

  refreshGit(cx, checkRemotes = false) {
    if (this.scanning) return;
    this.scanning = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const ps = panes();
        const openFolders = spaces().map((s) => {
          const tabIds = new Set((s.tabs ?? []).map((tb) => tb.id));
          return ps.find((p) => tabIds.has(p.tab) && p.cwd)?.cwd || s.folder;
        });
        this.gitMap = await scanAllGit(openFolders, { checkRemotes });
        setShared("orbit.git.map", this.gitMap);
        this.publishCounts();
      } finally {
        this.scanning = false;
        cx.notify();
      }
    });
  }

  publishCounts(unreadMapOverride = null) {
    const live = agents();
    const unreadMap = unreadMapOverride ?? readUnreadMap();
    const asks = live.filter((a) => a.status === "blocked").length;
    const done = live.filter((a) => a.status === "done").length;
    const unread = live.filter((a) => a.status !== "blocked" && Boolean(unreadMap[a.address])).length;
    const attentionAgents = live.filter((a) => a.status === "blocked" || a.status === "done" || Boolean(unreadMap[a.address])).length;
    const gitRepos = Object.values(this.gitMap);
    const gitDirty = gitRepos.filter((g) => g.needsAttention).length;
    const prCount = gitRepos.reduce((sum, g) => sum + (g.prs?.length ?? 0), 0);
    const issueCount = gitRepos.reduce((sum, g) => sum + (g.issues?.length ?? 0), 0);
    this.lastCountsSig = `${asks}:${done}:${unread}:${gitDirty}:${prCount}:${issueCount}`;
    if (!checking()) {
      setShared("orbit.inbox.counts", { asks, done, unread, git: gitDirty, prs: prCount, issues: issueCount, total: attentionAgents + gitDirty });
    }
    const badge = asks > 0 ? String(asks) : null;
    if (badge !== this.lastBadge) {
      this.lastBadge = badge;
      if (!checking()) setBadge(badge);
    }
  }

  kpiBox(t, id, label, value, color, sub, onClick, extraEl = null) {
    return v_flex().id(id).flex_1().min_w(0).p(9).gap(3).rounded(8).bg(t.surface)
      .border_1().border_color(t.border).hover((s) => s.border_color(t.input).bg(t.hover)).cursor_pointer()
      .on_click(onClick)
      .child(div().text_size(9.5).font_semibold().text_color(t.dim).truncate().child(label))
      .child(div().text_size(18).font_bold().text_color(color).child(String(value)))
      .when(Boolean(extraEl), (el) => el.child(extraEl))
      .child(div().text_size(10).text_color(t.dim).truncate().child(sub));
  }

  subagentCardRows(t, a, terminalRows, snapshot) {
    const parent = terminalRows.find((row) => row.address === a.address);
    const counts = { running: 0, blocked: 0, done: 0, failed: 0, idle: 0, recorded: 0 };
    // Herdr-owned terminals are reported separately from in-engine records.
    for (const row of terminalRows) {
      if (row.parent !== a.address) continue;
      if (row.state === "finished") {
        if (row.exit_code === 0) counts.done++;
        else if (row.exit_code != null || row.signal != null) counts.failed++;
        else counts.recorded++;
      } else if (row.state === "live") {
        if (row.status === "working") counts.running++;
        else if (row.status === "blocked" || row.status === "error") counts.blocked++;
        else if (row.status === "done") counts.done++;
        else counts.idle++;
      }
    }
    const caption = (group, counts) => {
      const text = Object.entries(counts).flatMap(([key, n]) => n > 0 ? [`${n} ${key}`] : []).join(" · ");
      return text ? [div().truncate().text_size(10.5).text_color(t.dim)
        .tooltip(`${group} sub-agents: ${text}`).child(`${group} sub-agents: ${text}`)] : [];
    };
    const observed = snapshot && snapshot.app === a.app && snapshot.expires > Date.now() && snapshot.created === parent?.created_ms && snapshot.pid === parent?.foreground?.pid;
    return [...caption("Herdr", counts), ...(observed ? caption(snapshot.source, snapshot.counts) : [])];
  }

  workerCard(t, a, accentColor, cx, unreadMap, terminalRows, engineChildren) {
    const privacy = isPrivacyEnabled();
    const pic = appIcon(a.program, 14, t);
    const pane = panes().find((p) => p.pane === a.pane);
    const cwdBase = (pane?.cwd ?? "").replace(/\/+$/, "").split("/").pop() || "";
    const project = (!a.space_name || /^\d+$/.test(a.space_name) || a.space_name === "~") ? (cwdBase || "Workspace") : a.space_name;
    const rawTab = (a.tab_name ?? "").trim();
    const label = a.pane_name || (rawTab && !/^\d+$/.test(rawTab) ? rawTab : "") || a.program?.name || a.app || a.address;
    const dispProject = maskProject(project);
    const dispLabel = maskAgentTitle(label, a.address);
    const ask = this.asksMap[a.address];
    const isBlocked = a.status === "blocked";
    const unread = !isBlocked && Boolean(unreadMap[a.address]);
    const canToggleUnread = a.status === "done" || a.status === "idle";
    const statusLabel = isBlocked ? (ask?.kind === "APPROVAL" ? "APPROVAL" : "NEEDS YOU") : a.status === "working" ? "WORKING" : a.status === "done" ? "DONE" : "IDLE";
    const elapsed = a.since ? age(Date.now() - a.since) : "";
    const sending = this.sendingAddr === a.address;
    const showingInput = this.replyAddr === a.address && this.replyInput;
    const askLoaded = Boolean(ask);
    const options = isBlocked && askLoaded ? (ask.options ?? []) : [];

    return v_flex().id(`sum-card-${a.address}`).p(9).gap(6).rounded(8).bg(t.surface).flex_none()
      .border_1().border_color(isBlocked ? `${t.blocked}66` : unread ? `${t.accent}66` : t.border)
      .child(
        h_flex().gap(6).items_center()
          .when(Boolean(pic), (el) => el.child(pic))
          .child(div().flex_1().min_w(0).truncate().text_size(12.5).font_semibold().text_color(t.foreground).child(dispProject))
          .when(sending, (el) => el.child(svg("mods/workspace-chrome/spinner.svg").size(11).text_color(t.working).spin(900)))
          .when(unread, (el) =>
            el.child(
              h_flex().h(17).px(5).rounded(4).items_center().flex_none().text_size(9.5).font_bold()
                .bg(`${t.accent}24`).text_color(t.accent)
                .child("UNREAD")
            )
          )
          .child(
            h_flex().h(17).px(5).rounded(4).items_center().flex_none().text_size(9.5).font_bold()
              .bg(`${accentColor}22`).text_color(accentColor)
              .child(statusLabel)
          )
      )
      .child(
        h_flex().gap(6).items_center().text_size(11).text_color(t.dim)
          .child(div().flex_1().min_w(0).truncate().child(dispLabel))
          .when(a.status === "working", (el) => el.child(svg("mods/workspace-chrome/spinner.svg").size(11).text_color(t.working).spin(900).flex_none()))
          .when(Boolean(elapsed), (el) => el.child(div().flex_none().child(elapsed)))
      )
      .children(this.subagentCardRows(t, a, terminalRows, engineChildren[a.address]))
      .when(isBlocked && !askLoaded, (el) =>
        el.child(
          h_flex().px(8).py(6).gap(6).rounded(6).bg(`${t.blocked}14`).border_1().border_color(`${t.blocked}33`).items_center()
            .child(svg("mods/workspace-chrome/spinner.svg").size(11).text_color(t.blocked).spin(900))
            .child(div().text_size(11).text_color(t.muted).child("Reading live prompt from terminal…"))
        )
      )
      .when(isBlocked && askLoaded && Boolean(ask?.question), (el) =>
        el.child(
          div().px(8).py(6).rounded(6).bg(`${t.blocked}18`).border_1().border_color(`${t.blocked}44`)
            .text_size(11.5).line_height("16px").font_medium().text_color(t.foreground).child(maskPrompt(ask.question))
        )
      )
      .when(isBlocked && options.length > 0, (el) =>
        el.child(
          v_flex().gap(4).children(
            options.slice(0, 6).map((opt) =>
              h_flex().id(`sum-opt-${a.address}-${opt.key}`).px(7).py(5).gap(6).rounded(6).bg(t.background)
                .border_1().border_color(t.input).hover((s) => s.border_color(t.accent).bg(t.hover)).cursor_pointer().items_center()
                .on_click((_e, cx) => this.answerAgent(a, opt.key, `${opt.key} — ${opt.label}`, cx, opt.keys ?? null))
                .child(h_flex().size(17).rounded(4).bg(t.raised).items_center().justify_center().text_size(10).font_bold().text_color(t.accent).flex_none().child(opt.key))
                .child(div().flex_1().min_w(0).text_size(11.5).text_color(t.foreground).child(privacy ? `Option ${opt.key}` : opt.label))
            )
          )
        )
      )
      .when(Boolean(showingInput), (el) =>
        el.child(
          h_flex().gap(5).items_center()
            .child(Input.new(this.replyInput).flex_1().h(28).px(8).rounded(6).border_1().border_color(t.accent).bg(t.background).text_size(11.5).text_color(t.foreground))
            .child(
              h_flex().id(`sum-send-${a.address}`).h(28).px(9).rounded(6).bg(t.solid).text_color(t.solid_foreground).text_size(11).font_semibold().items_center().cursor_pointer()
                .on_click((_e, cx) => { if (this.replyText.trim()) this.answerAgent(a, this.replyText.trim(), this.replyText.trim(), cx); })
                .child("Send")
            )
        )
      )
      .child(
        h_flex().gap(5).pt(1).items_center().flex_wrap()
          .when(isBlocked, (el) =>
            el.child(
              div().id(`sum-reply-${a.address}`).px(7).py(2).rounded(5).bg(t.raised).text_size(10.5).text_color(t.foreground).cursor_pointer()
                .hover((s) => s.bg(t.hover))
                .on_click((_e, cx) => this.toggleInlineReply(a.address, cx))
                .child(showingInput ? "Cancel" : "Reply")
            )
          )
          .when(canToggleUnread, (el) =>
            el.child(
              div().id(`sum-unread-${a.address}`).px(7).py(2).rounded(5)
                .bg(unread ? `${t.accent}22` : t.raised)
                .text_size(10.5)
                .text_color(unread ? t.accent : t.muted)
                .cursor_pointer()
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                .on_click((_e, cx) => {
                  toggleAgentUnread(a.address);
                  this.publishCounts();
                  cx.notify();
                })
                .child(unread ? "Mark Read" : "Mark Unread")
            )
          )
          .child(
            div().id(`sum-inspect-${a.address}`).px(7).py(2).rounded(5).bg(t.raised).text_size(10.5).text_color(t.muted).cursor_pointer()
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_click(() => openModal("worker", { address: a.address }))
              .child("Inspect")
          )
          .child(
            div().id(`sum-jump-${a.address}`).px(7).py(2).rounded(5).bg(t.raised).text_size(10.5).text_color(t.muted).cursor_pointer()
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_click(() => run("pane.focus", { pane: a.pane }))
              .child("Open Tab")
          )
      );
  }

  diffCard(t, g) {
    const hasDiffNums = g.added > 0 || g.deleted > 0;
    const dispName = maskProject(g.name);
    const dispBranch = maskBranch(g.branch);
    return v_flex().id(`sum-diff-${g.path}`).p(8).gap(4).rounded(8).bg(t.surface).border_1().border_color(t.border).flex_none()
      .child(
        h_flex().gap(6).items_center()
          .child(svg("mods/workspace-chrome/git-branch.svg").size(12).text_color(t.muted).flex_none())
          .child(div().flex_1().min_w(0).truncate().text_size(12).font_semibold().text_color(t.foreground).child(dispName))
          .child(providerTag(t, g.remote?.label))
      )
      .child(
        h_flex().gap(6).items_center().text_size(10.5).flex_wrap()
          .child(div().text_color(t.dim).child(dispBranch))
          .when(g.dirty > 0, (el) => el.child(div().text_color(t.working).font_semibold().child(`${g.dirty} files`)))
          .when(hasDiffNums && g.added > 0, (el) => el.child(div().text_color(t.done).font_semibold().child(`+${g.added}`)))
          .when(hasDiffNums && g.deleted > 0, (el) => el.child(div().text_color(t.blocked).font_semibold().child(`-${g.deleted}`)))
          .when(g.ahead > 0, (el) => el.child(div().text_color(t.done).child(`↑${g.ahead}`)))
          .when(g.behind > 0, (el) => el.child(div().text_color(t.blocked).child(`↓${g.behind}`)))
          .when(g.prs?.length > 0, (el) => el.child(div().text_color(t.accent).font_semibold().child(`${g.prs.length} PR`)))
          .when(g.issues?.length > 0, (el) => el.child(div().text_color(t.accent).child(`${g.issues.length} iss`)))
      )
      .when(g.files?.length > 0, (el) =>
        el.child(
          v_flex().gap(1).pt(1).children(
            g.files.slice(0, 2).map((f) =>
              h_flex().gap(5).text_size(10.5).text_color(t.dim)
                .child(div().w(14).flex_none().font_semibold().text_color(t.working).child(f.code))
                .child(div().flex_1().min_w(0).truncate().child(maskPath(f.path)))
            )
          )
        )
      )
      .child(
        h_flex().gap(5).pt(2).items_center()
          .child(
            div().id(`sum-d-chg-${g.path}`).px(7).py(2).rounded(5).bg(t.raised).text_size(10.5).text_color(t.foreground).cursor_pointer()
              .hover((s) => s.bg(t.hover))
              .on_click(() => this.openRepo(g, true))
              .child("Diff")
          )
          .child(
            div().id(`sum-d-git-${g.path}`).px(7).py(2).rounded(5).bg(t.raised).text_size(10.5).text_color(t.muted).cursor_pointer()
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_click(() => openModal("git", { gitPath: g.path }))
              .child("Inspect Git")
          )
      );
  }

  toggleSection(id, cx) {
    if (this.foldedSections.has(id)) this.foldedSections.delete(id);
    else this.foldedSections.add(id);
    if (!checking()) localStorage.setItem("orbit.summary.folded", JSON.stringify([...this.foldedSections]));
    cx.notify();
  }

  sectionBox(t, id, title, count, accentColor, capHeightPx, cards, isLastExpanded, compactMode, rightAction = null) {
    const folded = this.foldedSections.has(id);
    const fill = !folded && (isLastExpanded || compactMode);
    const cap = !folded && !fill && cards.length > 1;
    return v_flex().id(`sum-sec-${id}`).gap(5).pt(2)
      .when(fill, (el) => el.flex_1().min_h(72))
      .when(!fill, (el) => el.flex_none())
      .child(
        h_flex().h(22).px(2).gap(5).flex_none().items_center().justify_between()
          .child(
            h_flex().id(`sum-sec-hdr-${id}`).gap(5).items_center().cursor_pointer()
              .on_click((_e, cx) => this.toggleSection(id, cx))
              .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(10).text_color(t.dim))
              .child(div().text_size(10.5).font_bold().text_color(accentColor).child(`${title} (${count})`))
          )
          .when(Boolean(rightAction), (el) => el.child(rightAction))
      )
      .when(!folded, (el) =>
        el.child(
          v_flex().id(`sum-sec-list-${id}`).min_h(0).gap(6).pr(2)
            .when(fill, (s) => s.flex_1().overflow_y_scrollbar().mode("hover"))
            .when(cap, (s) => s.h(capHeightPx).overflow_y_scrollbar().mode("hover"))
            .children(cards)
        )
      );
  }

  render(cx) {
    const t = theme();
    isPrivacyEnabled();
    const allAgents = agents();
    const terminalRows = terminals();
    const engineChildren = shared("orbit.session.subagents") ?? {};
    const unreadMap = this.syncUnread(allAgents, cx);
    const isUnread = (a) => a.status !== "blocked" && Boolean(unreadMap[a.address]);
    const unreadCount = allAgents.filter(isUnread).length;
    const blocked = allAgents.filter((a) => a.status === "blocked");
    const working = allAgents.filter((a) => a.status === "working");
    const doneIdle = allAgents
      .filter((a) => a.status === "done" || a.status === "idle")
      .sort((a, b) => Number(isUnread(b)) - Number(isUnread(a)) || Number(b.status === "done") - Number(a.status === "done") || b.seq - a.seq);

    if (!checking()) {
      const askSig = allAgents
        .filter((a) => a.status === "blocked" || a.status === "done")
        .map((a) => `${a.address}:${a.status}:${a.seq}`)
        .join("|");
      if (askSig !== this.lastAskSig && !this.askPollScheduled) {
        this.lastAskSig = askSig;
        this.askPollScheduled = true;
        cx.timer.after(25, (cx) => {
          this.askPollScheduled = false;
          this.refreshAsks(cx);
        });
      }
    }

    const gitRepos = Object.values(this.gitMap);
    const gitDirty = gitRepos
      .filter((g) => g.needsAttention)
      .sort((a, b) => (b.prs?.length ?? 0) - (a.prs?.length ?? 0) || b.dirty - a.dirty || (b.added + b.deleted) - (a.added + a.deleted));
    const prCount = gitRepos.reduce((sum, g) => sum + (g.prs?.length ?? 0), 0);
    const issueCount = gitRepos.reduce((sum, g) => sum + (g.issues?.length ?? 0), 0);
    const quota = shared("orbit.quota.summary") ?? null;

    if (!checking()) {
      const doneCount = allAgents.filter((a) => a.status === "done").length;
      const countsSig = `${blocked.length}:${doneCount}:${unreadCount}:${gitDirty.length}:${prCount}:${issueCount}`;
      if (countsSig !== this.lastCountsSig && !this.countsQueued) {
        this.countsQueued = true;
        cx.timer.after(0, () => {
          this.countsQueued = false;
          this.publishCounts(unreadMap);
        });
      }
    }

    const totalWorkers = allAgents.length;
    const activeWorkers = blocked.length + working.length;
    const cap = Math.max(8, totalWorkers);
    const segs = Array.from({ length: 10 }, (_, i) => {
      const filled = i < Math.round((totalWorkers / cap) * 10);
      return div().flex_1().h(4).rounded(2).bg(filled ? t.accent : t.raised);
    });

    const inboxCount = allAgents.filter((a) => a.status === "blocked" || a.status === "done" || isUnread(a)).length;
    const quotaVal = quota?.lowest ? `${quota.lowest.remainingPct}%` : "—";
    const quotaSub = quota?.lowest ? quota.lowest.label : "checking quota";
    const quotaColor = quota?.lowest
      ? (quota.lowest.remainingPct <= 15 ? t.blocked : quota.lowest.remainingPct <= 40 ? t.working : t.done)
      : t.dim;

    const gitSub = prCount || issueCount ? `${prCount} PR · ${issueCount} issues` : "dirty / ahead";

    const visibleSections = [];
    if (blocked.length > 0) {
      visibleSections.push({ id: "needs", title: "01 / NEEDS YOU", count: blocked.length, color: t.blocked, cap: 240, cards: blocked.map((a) => this.workerCard(t, a, t.blocked, cx, unreadMap, terminalRows, engineChildren)), right: null });
    }
    if (working.length > 0) {
      visibleSections.push({ id: "working", title: "02 / WORKING", count: working.length, color: t.working, cap: 150, cards: working.map((a) => this.workerCard(t, a, t.working, cx, unreadMap, terminalRows, engineChildren)), right: null });
    }
    if (gitDirty.length > 0) {
      visibleSections.push({
        id: "changes",
        title: "03 / CHANGES & DIFF",
        count: gitDirty.length,
        color: t.accent,
        cap: 210,
        cards: gitDirty.map((g) => this.diffCard(t, g)),
        right: div().id("sum-all-git").text_size(10).text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click(() => openModal("git")).child("View all ▸"),
      });
    }
    if (doneIdle.length > 0) {
      visibleSections.push({ id: "idle", title: "04 / READY & IDLE", count: doneIdle.length, color: t.dim, cap: 140, cards: doneIdle.map((a) => this.workerCard(t, a, a.status === "done" ? t.done : t.dim, cx, unreadMap, terminalRows, engineChildren)), right: null });
    }
    const expandedIds = visibleSections.filter((s) => !this.foldedSections.has(s.id)).map((s) => s.id);
    const lastExpandedId = expandedIds[expandedIds.length - 1] ?? null;
    const compactMode = this.panelHeight < 580;

    const headline = blocked.length > 0
      ? `${blocked.length} ${blocked.length === 1 ? "item" : "items"} waiting for you`
      : unreadCount > 0
        ? `${unreadCount} unread ${unreadCount === 1 ? "agent" : "agents"} to review`
        : working.length > 0
          ? `${working.length} ${working.length === 1 ? "agent" : "agents"} working`
          : "All agents standing by";

    const heroSub = `${unreadCount > 0 ? `${unreadCount} unread · ` : ""}${gitDirty.length} ${gitDirty.length === 1 ? "repo" : "repos"} changed · ${prCount} PRs · ${issueCount} issues`;
    const workersSub = unreadCount > 0 ? `${activeWorkers} active · ${unreadCount} unread` : `${activeWorkers} active`;
    const needsSub = blocked.length
      ? (unreadCount > 0 ? `answer below · ${unreadCount} unread` : "answer below")
      : (unreadCount > 0 ? `${unreadCount} unread` : "all clear");

    return v_flex().id("orbit-summary-root").size_full().min_h(0).bg(t.background)
      .on_size_change(({ height }, cx) => {
        const logical = height / (settings().zoom || 1);
        if (Math.abs(logical - this.panelHeight) > 12) {
          this.panelHeight = logical;
          cx.notify();
        }
      })
      .child(
        h_flex().h(38).px(12).flex_none().items_center().justify_between().border_b(1).border_color(t.border)
          .child(
            v_flex().gap(1)
              .child(div().text_size(12).font_bold().text_color(t.foreground).child("SUMMARY"))
              .child(div().text_size(10).text_color(t.dim).child(`${spaces().length} spaces · ${totalWorkers} agents · ${gitDirty.length} changes`))
          )
          .child(
            h_flex().gap(5).items_center()
              .when(this.scanning, (el) => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).text_color(t.working).spin(900)))
              .child(
                div().id("sum-refresh").px(6).py(2).rounded(5).text_size(12).text_color(t.dim).cursor_pointer()
                  .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Refresh Summary & Git (⌘⌥R)")
                  .on_click((_e, cx) => { this.refreshAsks(cx); this.refreshGit(cx, true); })
                  .child("↻")
              )
          )
      )
      .when(Boolean(this.banner), (el) => {
        const c = this.banner.ok ? t.done : t.blocked;
        return el.child(
          h_flex().px(10).py(6).gap(6).flex_none().items_center().bg(`${c}1c`).border_b(1).border_color(`${c}44`)
            .child(div().text_size(11).font_bold().text_color(c).flex_none().child(this.banner.ok ? "✓" : "✕"))
            .child(div().flex_1().min_w(0).text_size(11).text_color(this.banner.ok ? t.foreground : c).child(this.banner.text))
            .child(div().id("sum-ban-x").px(4).text_size(11).text_color(t.dim).cursor_pointer().on_click((_e, cx) => { this.banner = null; cx.notify(); }).child("×"))
        );
      })
      .child(
        v_flex().id("sum-body").flex_1().min_h(0).p(11).gap(8)
          .child(
            v_flex().p(10).gap(7).rounded(9).bg(t.surface).border_1().border_color(t.border).flex_none()
              .child(
                v_flex().gap(1)
                  .child(div().text_size(13.5).font_bold().text_color(t.foreground).child(headline))
                  .child(div().text_size(10.5).text_color(t.dim).child(heroSub))
              )
              .child(
                h_flex().gap(5).items_center()
                  .child(
                    h_flex().id("sum-open-inbox").h(26).px(10).gap(5).rounded(6).items_center().cursor_pointer().text_size(11.5).font_semibold()
                      .bg(blocked.length > 0 ? t.blocked : t.solid)
                      .text_color(blocked.length > 0 ? "#ffffff" : t.solid_foreground)
                      .hover((s) => s.opacity(0.9))
                      .on_click(() => openModal("inbox"))
                      .child(`INBOX ${inboxCount > 0 ? inboxCount : gitDirty.length} ▸`)
                  )
                  .child(
                    h_flex().id("sum-open-git").h(26).px(9).rounded(6).bg(t.raised).text_color(t.foreground)
                      .text_size(11).font_medium().items_center().cursor_pointer().hover((s) => s.bg(t.hover))
                      .on_click(() => openModal("git"))
                      .child("Git & PR ▸")
                  )
                  .child(
                    h_flex().id("sum-open-kanban").h(26).px(9).rounded(6).bg(t.raised).text_color(t.muted)
                      .text_size(11).items_center().cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
                      .on_click(() => openModal("kanban"))
                      .child("Kanban")
                  )
              )
          )
          .when(compactMode, (el) =>
            el.child(
              h_flex().gap(5).flex_none()
                .child(h_flex().id("ck-wk").flex_1().h(28).px(7).rounded(6).bg(t.surface).border_1().border_color(t.border).items_center().justify_between().cursor_pointer().on_click(() => openModal("kanban"))
                  .child(div().text_size(9.5).text_color(t.dim).child("AG")).child(div().text_size(12).font_bold().text_color(t.foreground).child(String(totalWorkers))))
                .child(h_flex().id("ck-ask").flex_1().h(28).px(7).rounded(6).bg(t.surface).border_1().border_color(t.border).items_center().justify_between().cursor_pointer().on_click(() => openModal("inbox"))
                  .child(div().text_size(9.5).text_color(t.dim).child("ASK")).child(div().text_size(12).font_bold().text_color(blocked.length ? t.blocked : t.muted).child(String(blocked.length))))
                .child(h_flex().id("ck-git").flex_1().h(28).px(7).rounded(6).bg(t.surface).border_1().border_color(t.border).items_center().justify_between().cursor_pointer().on_click(() => openModal("git"))
                  .child(div().text_size(9.5).text_color(t.dim).child("GIT")).child(div().text_size(12).font_bold().text_color(gitDirty.length ? t.working : t.done).child(String(gitDirty.length))))
                .child(h_flex().id("ck-q").flex_1().h(28).px(7).rounded(6).bg(t.surface).border_1().border_color(t.border).items_center().justify_between().cursor_pointer().on_click(() => openModal("quota"))
                  .child(div().text_size(9.5).text_color(t.dim).child("Q")).child(div().text_size(12).font_bold().text_color(quotaColor).child(quotaVal)))
            )
          )
          .when(!compactMode, (el) =>
            el.child(
              v_flex().gap(7).flex_none()
                .child(
                  h_flex().gap(7)
                    .child(this.kpiBox(t, "kpi-wk", "AGENTS", `${totalWorkers}`, t.foreground, workersSub, () => openModal("kanban"), h_flex().gap(2).children(segs)))
                    .child(this.kpiBox(t, "kpi-ask", "NEEDS YOU", blocked.length, blocked.length ? t.blocked : t.muted, needsSub, () => openModal("inbox")))
                )
                .child(
                  h_flex().gap(7)
                    .child(this.kpiBox(t, "kpi-git", "GIT / PR / ISS", gitDirty.length, gitDirty.length ? t.working : t.done, gitSub, () => openModal("git")))
                    .child(this.kpiBox(t, "kpi-q", "LOWEST QUOTA", quotaVal, quotaColor, quotaSub, () => openModal("quota")))
                )
            )
          )
          .children(
            visibleSections.map((sec) =>
              this.sectionBox(t, sec.id, sec.title, sec.count, sec.color, sec.cap, sec.cards, sec.id === lastExpandedId, compactMode, sec.right)
            )
          )
      );
  }
}
