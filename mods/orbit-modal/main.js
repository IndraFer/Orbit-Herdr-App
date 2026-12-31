import { View, div } from "gpui-kit";
import { h_flex, v_flex, InputState } from "gpui-base";
import { agents, appHome, checking, closeOverlay, exec, hc, props, run, shared, theme } from "herdr";
import { sendToTerminal, stripAnsi } from "./helpers.js";
import { renderInsightView } from "./view-insight.js";
import { renderInboxView } from "./view-inbox.js";
import { renderGitView } from "./view-git.js";
import { renderKanbanView } from "./view-kanban.js";
import { renderWorkerView } from "./view-worker.js";
import { renderQuotaView } from "./view-quota.js";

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
    this.gitFilter = "all";
    this.selectedGitPath = p.gitPath ?? null;
    this.gitSearchText = "";
    this.gitDiffStats = {};
    this.kanbanProject = null;
    this.workerAddress = p.address ?? null;
    this.workerSendTarget = "worker";
    this.workerScreens = {};
    this.sending = false;
    this.banner = null;

    this.handle = cx.focus_handle();
    this.replyInput = InputState.new({ value: "" });
    this.replyInput.on("change", (_e, cx) => cx.notify());

    this.gitSearchInput = InputState.new({ value: "" });
    this.gitSearchInput.on("change", (_e, cx) => {
      this.gitSearchText = this.gitSearchInput.value();
      cx.notify();
    });

    this.handle.focus();
    if (checking()) return;
    if (this.view === "insight") {
      this.loadInsights(cx);
    } else if (this.view === "inbox") {
      run("orbit-summary.refresh");
    } else if (this.view === "worker" && this.workerAddress) {
      this.loadWorkerScreen(this.workerAddress, cx);
    }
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

  close() {
    closeOverlay(props()?.overlay);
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

  loadGitDiffStat(repoPath, cx) {
    if (checking() || !repoPath) return;
    cx.spawn(async (cx) => {
      try {
        const res = await exec("git", ["diff", "--stat"], { cwd: repoPath, timeout: 5000 });
        if (res.code === 0) {
          this.gitDiffStats[repoPath] = res.stdout.trim();
          cx.notify();
        }
      } catch {}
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
          this.replyInput.set_value("");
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
        h_flex().h(46).px(14).gap(8).flex_none().items_center().bg(t.chrome).border_b(1).border_color(t.border)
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
