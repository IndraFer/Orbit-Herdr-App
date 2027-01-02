import { View, div } from "gpui-kit";
import { h_flex, v_flex, InputState } from "gpui-base";
import { agents, appHome, checking, closeOverlay, exec, hc, props, run, shared, theme } from "herdr";
import { activeSpaceLocation, sendToTerminal, stripAnsi } from "./helpers.js";
import { renderInsightView } from "./view-insight.js";
import { renderInboxView } from "./view-inbox.js";
import { renderGitView } from "./view-git.js";
import { renderKanbanView } from "./view-kanban.js";
import { renderWorkerView } from "./view-worker.js";
import { renderQuotaView } from "./view-quota.js";
import { filterQuickOpenFiles, openQuickOpenItem, renderQuickOpenView } from "./view-quickopen.js";
import { renderSearchView } from "./view-search.js";

function parsePorcelain(stdout) {
  const rows = [];
  for (const rawLine of String(stdout ?? "").split("\n")) {
    if (!rawLine || rawLine.length < 4) continue;
    const x = rawLine[0];
    const y = rawLine[1];
    const code = rawLine.slice(0, 2);
    let path = rawLine.slice(3).trim();
    const arrow = path.indexOf(" -> ");
    if (arrow >= 0) path = path.slice(arrow + 4).trim();
    if (path.startsWith('"') && path.endsWith('"')) path = path.slice(1, -1);
    const staged = x !== " " && x !== "?";
    const unstaged = y !== " " || code === "??";
    rows.push({ path, code, x, y, staged, unstaged });
  }
  return rows;
}

function parseSearchOutput(stdout, isRg) {
  const groupMap = new Map();
  let total = 0;
  for (const rawLine of String(stdout ?? "").split("\n")) {
    if (!rawLine) continue;
    let rel = "";
    let lineNum = 1;
    let text = "";
    if (isRg) {
      // rg --vimgrep: file:line:col:text
      const m = /^(.+?):(\d+):(\d+):(.*)$/.exec(rawLine);
      if (!m) continue;
      rel = m[1].replace(/^\.\//, "");
      lineNum = Number(m[2]) || 1;
      text = m[4].trim();
    } else {
      // grep -rnI: file:line:text
      const m = /^(.+?):(\d+):(.*)$/.exec(rawLine);
      if (!m) continue;
      rel = m[1].replace(/^\.\//, "");
      lineNum = Number(m[2]) || 1;
      text = m[3].trim();
    }
    if (!rel) continue;
    if (total >= 200) break;
    total += 1;
    let grp = groupMap.get(rel);
    if (!grp) {
      grp = { rel, matches: [] };
      groupMap.set(rel, grp);
    }
    grp.matches.push({ line: lineNum, text: text.slice(0, 220) });
  }
  return { groups: [...groupMap.values()], count: total };
}

export default class OrbitModal extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.view = p.view ?? "insight";
    this.backView = null;
    this.insightDays = 7;
    this.insightData = null;
    this.insightLoading = false;
    this.inboxFilter = "all";
    this.selectedInboxId = null;

    // Git state & quick actions
    this.gitFilter = "all";
    this.selectedGitPath = p.gitPath ?? null;
    this.gitSearchText = "";
    this.gitDiffStats = {};
    this.gitPorcelain = {};
    this.gitBranches = {};
    this.gitBranchOpen = false;
    this.gitViewed = {};
    this.gitOpenDiff = null;
    this.gitFileDiffs = {};
    this.gitBusy = false;

    // Kanban & worker
    this.kanbanProject = null;
    this.workerAddress = p.address ?? null;
    this.workerSendTarget = "worker";
    this.workerScreens = {};
    this.sending = false;
    this.banner = null;

    // Quick Open state
    this.quickOpenLoc = activeSpaceLocation();
    this.quickOpenFiles = [];
    this.quickOpenQuery = "";
    this.quickOpenIdx = 0;
    this.quickOpenLoading = false;
    this.quickOpenError = "";

    // Project Search state
    this.searchLoc = activeSpaceLocation();
    this.searchQuery = "";
    this.searchGlob = "";
    this.searchCaseSensitive = false;
    this.searchGroups = [];
    this.searchMatchCount = 0;
    this.searchLoading = false;
    this.searchError = "";

    this.handle = cx.focus_handle();

    this.replyInput = InputState.new({ value: "", placeholder: "Write a reply or instruction…" });
    this.replyInput.on("change", (_e, cx) => cx.notify());

    this.gitSearchInput = InputState.new({ value: "", placeholder: "Filter repositories…" });
    this.gitSearchInput.on("change", (_e, cx) => {
      this.gitSearchText = this.gitSearchInput.value();
      cx.notify();
    });

    this.gitCommitInput = InputState.new({ value: "", placeholder: "Commit message…" });
    this.gitCommitInput.on("change", (_e, cx) => cx.notify());

    this.quickOpenInput = InputState.new({ value: "", placeholder: "Jump to file by name or path…" });
    this.quickOpenInput.on("change", (_e, cx) => {
      this.quickOpenQuery = this.quickOpenInput.value();
      this.quickOpenIdx = 0;
      cx.notify();
    });
    this.quickOpenInput.on("submit", (_e, _cx) => {
      const shown = filterQuickOpenFiles(this.quickOpenFiles, this.quickOpenQuery, 80);
      const picked = shown[this.quickOpenIdx] ?? shown[0];
      if (picked) openQuickOpenItem(this, picked, false);
    });

    this.searchInput = InputState.new({ value: "", placeholder: "Search text across workspace…" });
    this.searchInput.on("change", (_e, cx) => {
      this.searchQuery = this.searchInput.value();
      cx.notify();
    });
    this.searchInput.on("submit", (_e, cx) => {
      this.runProjectSearch(cx);
    });

    this.searchGlobInput = InputState.new({ value: "", placeholder: "Glob e.g. *.js, *.py" });
    this.searchGlobInput.on("change", (_e, cx) => {
      this.searchGlob = this.searchGlobInput.value();
      cx.notify();
    });
    this.searchGlobInput.on("submit", (_e, cx) => {
      this.runProjectSearch(cx);
    });

    if (this.view === "quickopen") {
      this.quickOpenInput.focus();
    } else if (this.view === "search") {
      this.searchInput.focus();
    } else {
      this.handle.focus();
    }

    if (checking()) return;

    if (this.view === "quickopen") {
      this.loadQuickOpenFiles(cx);
      cx.timer.after(120, () => {
        if (this.view === "quickopen") this.quickOpenInput?.focus();
      });
    } else if (this.view === "search") {
      cx.timer.after(120, () => {
        if (this.view === "search") this.searchInput?.focus();
      });
    } else if (this.view === "insight") {
      this.loadInsights(cx);
    } else if (this.view === "inbox") {
      run("orbit-summary.refresh");
    } else if (this.view === "git" && this.selectedGitPath) {
      this.loadGitDetails(this.selectedGitPath, cx);
    } else if (this.view === "worker" && this.workerAddress) {
      this.loadWorkerScreen(this.workerAddress, cx);
    }
  }

  close() {
    for (const inp of [
      this.replyInput,
      this.gitSearchInput,
      this.gitCommitInput,
      this.quickOpenInput,
      this.searchInput,
      this.searchGlobInput,
    ]) {
      try { inp?.release?.(); } catch {}
    }
    this.replyInput = null;
    this.gitSearchInput = null;
    this.gitCommitInput = null;
    this.quickOpenInput = null;
    this.searchInput = null;
    this.searchGlobInput = null;
    closeOverlay(props()?.overlay);
  }

  setInsightDays(days, cx) {
    if (this.insightDays === days && this.insightData) return;
    this.insightDays = days;
    this.loadInsights(cx);
  }

  loadInsights(cx) {
    if (checking() || this.insightLoading) return;
    this.insightLoading = true;
    cx.notify();
    const repoPaths = Object.keys(shared("orbit.git.map") ?? {});
    cx.spawn(async (cx) => {
      try {
        const res = await exec("python3", [`${appHome()}/mods/orbit-modal/insights.py`, String(this.insightDays), ...repoPaths], { timeout: 15000 });
        if (res.code === 0) {
          this.insightData = JSON.parse(res.stdout);
        }
      } catch {}
      finally {
        this.insightLoading = false;
        cx.notify();
      }
    });
  }

  switchView(next, cx) {
    this.view = next;
    this.backView = null;
    this.banner = null;
    if (next === "insight" && (!this.insightData || this.insightData.days !== this.insightDays)) {
      this.loadInsights(cx);
    } else if (next === "worker") {
      const addr = this.workerAddress || agents()[0]?.address;
      if (addr) {
        this.workerAddress = addr;
        this.loadWorkerScreen(addr, cx);
      }
    } else if (next === "git" && this.selectedGitPath) {
      this.loadGitDetails(this.selectedGitPath, cx);
    } else if (next === "quickopen") {
      this.quickOpenLoc = activeSpaceLocation();
      if (!this.quickOpenFiles.length) this.loadQuickOpenFiles(cx);
      cx.timer.after(80, () => {
        if (this.view === "quickopen") this.quickOpenInput?.focus();
      });
    } else if (next === "search") {
      this.searchLoc = activeSpaceLocation();
      cx.timer.after(80, () => {
        if (this.view === "search") this.searchInput?.focus();
      });
    }
    cx.notify();
  }

  openWorker(address, fromView, cx) {
    this.backView = fromView;
    this.workerAddress = address;
    this.workerSendTarget = "worker";
    this.view = "worker";
    this.loadWorkerScreen(address, cx);
    cx.notify();
  }

  loadQuickOpenFiles(cx) {
    if (checking() || this.quickOpenLoading) return;
    const loc = this.quickOpenLoc ?? activeSpaceLocation();
    if (!loc.cwd) {
      this.quickOpenError = "No active workspace folder detected.";
      cx.notify();
      return;
    }
    this.quickOpenLoading = true;
    this.quickOpenError = "";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        let res = await exec("rg", ["--files", "--hidden", "--glob", "!.git", "--glob", "!node_modules"], { cwd: loc.cwd, on: loc.on, timeout: 8000 });
        if (res.code !== 0 && !res.stdout) {
          res = await exec("find", [".", "-maxdepth", "6", "-not", "-path", "*/.git/*", "-not", "-path", "*/node_modules/*", "-type", "f"], { cwd: loc.cwd, on: loc.on, timeout: 8000 });
        }
        const list = String(res.stdout ?? "")
          .split("\n")
          .map((l) => l.trim().replace(/^\.\//, ""))
          .filter(Boolean)
          .slice(0, 4000);
        this.quickOpenFiles = list;
        this.quickOpenIdx = 0;
      } catch (e) {
        this.quickOpenError = `Failed to list files: ${String(e?.message ?? e)}`;
      } finally {
        this.quickOpenLoading = false;
        cx.notify();
      }
    });
  }

  runProjectSearch(cx) {
    if (checking()) return;
    const query = String(this.searchInput?.value() ?? this.searchQuery ?? "").trim();
    this.searchQuery = query;
    if (!query) {
      this.searchGroups = [];
      this.searchMatchCount = 0;
      this.searchError = "";
      cx.notify();
      return;
    }
    const loc = this.searchLoc ?? activeSpaceLocation();
    if (!loc.cwd) {
      this.searchError = "No active workspace folder detected.";
      cx.notify();
      return;
    }
    const globs = String(this.searchGlobInput?.value() ?? this.searchGlob ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    this.searchLoading = true;
    this.searchError = "";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const rgArgs = ["--vimgrep", "--no-heading", "--max-count", "50", "--glob", "!.git", "--glob", "!node_modules"];
        if (this.searchCaseSensitive) rgArgs.push("--case-sensitive");
        else rgArgs.push("--smart-case");
        for (const g of globs) rgArgs.push("--glob", g);
        rgArgs.push("--", query, ".");

        let res = await exec("rg", rgArgs, { cwd: loc.cwd, on: loc.on, timeout: 12000 });
        let isRg = true;
        if (res.code !== 0 && res.code !== 1 && !res.stdout) {
          isRg = false;
          const grepArgs = ["-rnI", "--exclude-dir=.git", "--exclude-dir=node_modules"];
          if (!this.searchCaseSensitive) grepArgs.push("-i");
          for (const g of globs) grepArgs.push(`--include=${g}`);
          grepArgs.push("-e", query, ".");
          res = await exec("grep", grepArgs, { cwd: loc.cwd, on: loc.on, timeout: 12000 });
        }
        if (res.code === 0 || res.code === 1) {
          const parsed = parseSearchOutput(res.stdout, isRg);
          this.searchGroups = parsed.groups;
          this.searchMatchCount = parsed.count;
        } else {
          this.searchError = res.stderr?.trim() || "Search command failed.";
          this.searchGroups = [];
          this.searchMatchCount = 0;
        }
      } catch (e) {
        this.searchError = `Search failed: ${String(e?.message ?? e)}`;
        this.searchGroups = [];
        this.searchMatchCount = 0;
      } finally {
        this.searchLoading = false;
        cx.notify();
      }
    });
  }

  loadWorkerScreen(address, cx) {
    if (checking() || !address) return;
    cx.spawn(async (cx) => {
      try {
        const res = await hc(["read", address, "--json"]);
        if (res.code === 0) {
          let raw = res.stdout;
          try {
            const parsed = JSON.parse(res.stdout);
            if (typeof parsed?.text === "string") raw = parsed.text;
          } catch {}
          const lines = stripAnsi(raw).split("\n").map((l) => l.trimEnd()).filter((l) => !/^\[hc\]\s+/i.test(l.trim()));
          const trimmed = lines.filter((l, idx) => l.trim().length > 0 || (idx > 0 && lines[idx - 1].trim().length > 0));
          this.workerScreens[address] = trimmed.slice(-36).join("\n") || "(empty screen)";
          cx.notify();
        }
      } catch {}
    });
  }

  loadGitDetails(repoPath, cx) {
    if (checking() || !repoPath) return;
    cx.spawn(async (cx) => {
      try {
        const [statRes, statusRes] = await Promise.all([
          exec("git", ["diff", "--stat"], { cwd: repoPath, timeout: 5000 }),
          exec("git", ["status", "--porcelain=v1"], { cwd: repoPath, timeout: 5000 }),
        ]);
        if (statRes.code === 0) this.gitDiffStats[repoPath] = statRes.stdout.trim();
        if (statusRes.code === 0) this.gitPorcelain[repoPath] = parsePorcelain(statusRes.stdout);
        cx.notify();
      } catch {}
    });
  }

  loadGitDiffStat(repoPath, cx) {
    this.loadGitDetails(repoPath, cx);
  }

  loadGitBranches(repoPath, cx) {
    if (checking() || !repoPath) return;
    cx.spawn(async (cx) => {
      try {
        const res = await exec("git", ["branch", "--format=%(refname:short)"], { cwd: repoPath, timeout: 5000 });
        if (res.code === 0) {
          this.gitBranches[repoPath] = res.stdout.split("\n").map((b) => b.trim()).filter(Boolean);
          cx.notify();
        }
      } catch {}
    });
  }

  toggleGitFileDiff(repoPath, filePath, cached, cx) {
    const key = `${repoPath}::${filePath}`;
    if (this.gitOpenDiff === key) {
      this.gitOpenDiff = null;
      cx.notify();
      return;
    }
    this.gitOpenDiff = key;
    this.gitFileDiffs[key] = "";
    cx.notify();
    if (checking()) return;
    cx.spawn(async (cx) => {
      try {
        const args = cached ? ["diff", "--cached", "--", filePath] : ["diff", "--", filePath];
        const res = await exec("git", args, { cwd: repoPath, timeout: 6000 });
        const raw = res.stdout?.trim() || "(no diff output)";
        this.gitFileDiffs[key] = raw.length > 4000 ? `${raw.slice(0, 4000)}\n… (truncated)` : raw;
      } catch (e) {
        this.gitFileDiffs[key] = `Failed to load diff: ${String(e?.message ?? e)}`;
      } finally {
        cx.notify();
      }
    });
  }

  runGitAction(repoPath, args, successLabel, cx, onSuccess = null) {
    if (checking() || this.gitBusy || !repoPath) return;
    this.gitBusy = true;
    this.banner = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const res = await exec("git", args, { cwd: repoPath, timeout: 30000 });
        if (res.code === 0) {
          const out = res.stdout?.trim();
          const banner = { ok: true, text: out ? `${successLabel} — ${out.split("\n")[0]}` : successLabel };
          this.banner = banner;
          if (onSuccess) onSuccess();
          this.gitOpenDiff = null;
          this.loadGitDetails(repoPath, cx);
          this.loadGitBranches(repoPath, cx);
          run("orbit-summary.refresh");
          cx.timer.after(4500, (cx) => {
            if (this.banner === banner) { this.banner = null; cx.notify(); }
          });
        } else {
          const err = res.stderr?.trim() || res.stdout?.trim() || "git command failed";
          this.banner = { ok: false, text: `Git failed: ${err.split("\n")[0]}` };
        }
      } catch (e) {
        this.banner = { ok: false, text: `Git error: ${String(e?.message ?? e)}` };
      } finally {
        this.gitBusy = false;
        cx.notify();
      }
    });
  }

  sendReply(address, text, meta, cx) {
    if (this.sending || !address || (!text && !(meta?.keys?.length > 0))) return;
    this.sending = true;
    this.banner = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const res = await sendToTerminal(address, text, meta?.keys ?? null);
        if (res.code === 0) {
          this.replyInput?.set_value("");
          const who = meta.targetLabel || meta.space || address;
          const shownAns = meta.displayAnswer || String(text).trim();
          const banner = { ok: true, text: `Sent to ${who}: "${shownAns}"` };
          this.banner = banner;
          run("orbit-summary.refresh");
          if (this.view === "worker") this.loadWorkerScreen(address, cx);
          cx.timer.after(4500, (cx) => {
            if (this.banner === banner) { this.banner = null; cx.notify(); }
          });
        } else {
          const who = meta.targetLabel || meta.space || address;
          this.banner = { ok: false, text: `Failed to send to ${who}: ${res.stderr || "unknown error"}` };
        }
      } catch (e) {
        this.banner = { ok: false, text: `Failed to send: ${String(e?.message ?? e)}` };
      } finally {
        this.sending = false;
        cx.notify();
      }
    });
  }

  render(cx) {
    const t = theme();
    const counts = shared("orbit.inbox.counts") ?? { asks: 0, git: 0, prs: 0 };

    // Compact Quick Open layout without full 7-tab navbar
    if (this.view === "quickopen") {
      return v_flex().id("orbit-modal-root").track_focus(this.handle).size_full().min_h(0)
        .rounded(12).bg(t.background).border_1().border_color(t.input).overflow_hidden()
        .on_key_down((e, cx) => {
          if (e.key === "escape") {
            cx.stop_propagation();
            this.close();
          } else if (e.key === "down") {
            const shown = filterQuickOpenFiles(this.quickOpenFiles, this.quickOpenQuery, 80);
            if (shown.length > 0) {
              cx.stop_propagation();
              this.quickOpenIdx = (this.quickOpenIdx + 1) % shown.length;
              cx.notify();
            }
          } else if (e.key === "up") {
            const shown = filterQuickOpenFiles(this.quickOpenFiles, this.quickOpenQuery, 80);
            if (shown.length > 0) {
              cx.stop_propagation();
              this.quickOpenIdx = (this.quickOpenIdx - 1 + shown.length) % shown.length;
              cx.notify();
            }
          } else if (e.key === "enter") {
            const shown = filterQuickOpenFiles(this.quickOpenFiles, this.quickOpenQuery, 80);
            const picked = shown[this.quickOpenIdx] ?? shown[0];
            if (picked) {
              cx.stop_propagation();
              openQuickOpenItem(this, picked, false);
            }
          }
        })
        .child(
          h_flex().h(38).px(14).gap(8).flex_none().items_center().bg(t.chrome).border_b(1).border_color(t.border)
            .child(div().text_size(12).font_bold().text_color(t.foreground).child("Quick Open"))
            .child(div().flex_1())
            .child(
              h_flex().id("modal-esc").h(22).px(8).rounded(5).bg(t.raised).border_1().border_color(t.border)
                .text_color(t.foreground).text_size(10.5).font_semibold().items_center().cursor_pointer()
                .hover((s) => s.bg(t.hover))
                .on_click(() => this.close())
                .child("ESC ×")
            )
        )
        .child(renderQuickOpenView(this, t, cx));
    }

    const navTab = (id, label, badge = 0, badgeColor = null) => {
      const active = this.view === id;
      return h_flex().id(`mnav-${id}`).h(28).px(10).gap(6).rounded(7).items_center().cursor_pointer().text_size(12.5)
        .when(active, (el) => el.bg(t.selected).text_color(t.foreground).font_semibold())
        .when(!active, (el) => el.text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)))
        .on_click((_e, cx) => this.switchView(id, cx))
        .child(label)
        .when(badge > 0, (el) =>
          el.child(
            h_flex().h(16).min_w(16).px(4).rounded(8).items_center().justify_center().text_size(10).font_bold()
              .bg(badgeColor ?? t.raised).text_color(badgeColor ? "#ffffff" : t.foreground)
              .child(String(badge))
          )
        );
    };

    let body;
    if (this.view === "insight") body = renderInsightView(this, t);
    else if (this.view === "git") body = renderGitView(this, t, cx);
    else if (this.view === "kanban") body = renderKanbanView(this, t);
    else if (this.view === "worker") body = renderWorkerView(this, t, cx);
    else if (this.view === "quota") body = renderQuotaView(this, t);
    else if (this.view === "search") body = renderSearchView(this, t, cx);
    else body = renderInboxView(this, t);

    return v_flex().id("orbit-modal-root").track_focus(this.handle).size_full().min_h(0)
      .rounded(12).bg(t.background).border_1().border_color(t.input).overflow_hidden()
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          cx.stop_propagation();
          if (this.view === "worker" && this.backView) {
            this.switchView(this.backView, cx);
          } else {
            this.close();
          }
        }
      })
      .child(
        h_flex().h(46).px(14).gap(6).flex_none().items_center().bg(t.chrome).border_b(1).border_color(t.border)
          .when(this.view === "worker" && Boolean(this.backView), (el) =>
            el.child(
              h_flex().id("modal-back").h(26).px(8).rounded(6).bg(t.raised).text_color(t.foreground).text_size(11.5).items_center().cursor_pointer()
                .hover((s) => s.bg(t.hover))
                .on_click((_e, cx) => this.switchView(this.backView, cx))
                .child(`← ${this.backView === "kanban" ? "Kanban" : "Inbox"}`)
            )
          )
          .child(navTab("insight", "Insight"))
          .child(navTab("inbox", "Inbox", counts.asks > 0 ? counts.asks : counts.git, counts.asks > 0 ? t.blocked : null))
          .child(navTab("git", "Git", counts.git, counts.prs > 0 ? t.accent : null))
          .child(navTab("kanban", "Kanban", counts.asks, counts.asks > 0 ? t.blocked : null))
          .child(navTab("search", "Search"))
          .child(navTab("worker", "Agents", agents().length))
          .child(navTab("quota", "Quota"))
          .child(div().flex_1())
          .child(
            h_flex().id("modal-refresh").h(26).px(8).rounded(6).bg(t.raised).text_color(t.muted).text_size(11.5).items_center().cursor_pointer()
              .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Refresh data")
              .on_click(() => run("orbit-summary.refresh"))
              .child("↻")
          )
          .child(
            h_flex().id("modal-esc").h(26).px(9).rounded(6).bg(t.raised).border_1().border_color(t.border)
              .text_color(t.foreground).text_size(11).font_semibold().items_center().cursor_pointer()
              .hover((s) => s.bg(t.hover))
              .on_click(() => this.close())
              .child("ESC ×")
          )
      )
      .when(Boolean(this.banner), (el) => {
        const color = this.banner.ok ? t.done : t.blocked;
        return el.child(
          h_flex().id("modal-banner").px(14).py(8).gap(8).flex_none().items_center()
            .bg(`${color}1c`).border_b(1).border_color(`${color}44`)
            .child(div().text_size(12).font_bold().text_color(color).flex_none().child(this.banner.ok ? "✓" : "✕"))
            .child(div().flex_1().min_w(0).text_size(12).text_color(this.banner.ok ? t.foreground : color).child(this.banner.text))
            .child(
              div().id("modal-banner-close").px(6).py(1).rounded(4).text_size(11).text_color(t.dim).cursor_pointer()
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                .on_click((_e, cx) => { this.banner = null; cx.notify(); })
                .child("×")
            )
        );
      })
      .child(body);
  }
}
