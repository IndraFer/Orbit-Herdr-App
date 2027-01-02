import { div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, appHome, checking, exec, knownAgents, layout, layoutOptions, openOverlay, panes, readTextFile, run, setShared, shared, window } from "herdr";
import { MASKED_MONEY, expandHome, findNode, formatCountdown, isPrivacyEnabled, loadOrbitConfig, piSessionKey, readStorage } from "./sidebar-util.js";
import { getProviderMeta, normalizeProviderId } from "./providers.js";

const COLLAPSED_PX = 30;
const EXPANDED_PX = 196;

function toneForRemaining(t, remPct) {
  if (remPct <= 15) return t.blocked;
  if (remPct <= 40) return t.working;
  return t.done;
}

function toneForUsed(t, usedPct) {
  if (usedPct >= 85) return t.blocked;
  if (usedPct >= 60) return t.working;
  return t.done;
}

function money(val) {
  if (isPrivacyEnabled()) return MASKED_MONEY;
  const n = Number(val);
  if (!Number.isFinite(n)) return "$0.00";
  const sign = n < 0 ? "-" : "";
  const [intPart, decPart] = Math.abs(n).toFixed(2).split(".");
  return `${sign}$${intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${decPart}`;
}

function formatMoneyValue(raw, fallbackNum = null) {
  const parsed = parseMoney(raw);
  if (parsed !== null) return money(parsed);
  if (fallbackNum !== null && Number.isFinite(Number(fallbackNum))) return money(fallbackNum);
  const str = typeof raw === "string" && raw.trim() ? raw.trim() : null;
  if (str && isPrivacyEnabled()) return MASKED_MONEY;
  return str;
}

function parseMoney(str) {
  if (typeof str === "number") return Number.isFinite(str) ? str : null;
  if (typeof str !== "string") return null;
  const m = str.replace(/,/g, "").match(/(-?\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : null;
}

function formatTokens(n) {
  const v = Number(n ?? 0);
  if (!Number.isFinite(v) || v <= 0) return "";
  if (v >= 1e9) return `${(v / 1e9).toFixed(1)}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(0)}k`;
  return String(v);
}

function shortModel(name) {
  if (!name) return "";
  const tail = String(name).split("/").pop() || name;
  return tail.length > 22 ? `${tail.slice(0, 20)}…` : tail;
}

export class QuotaWidget {
  constructor(cx) {
    this.loading = false;
    this.collapsed = readStorage("orbit.quota.collapsed", "pm.quota.collapsed", "false") === "true";
    this.quotaResize = null;
    this.mode = readStorage("orbit.quota.mode", "pm.quota.mode", "active") || "active"; // "active" | "all"
    try {
      this.hidden = new Set(JSON.parse(readStorage("orbit.quota.hidden", "pm.quota.hidden", "[]")));
    } catch {
      this.hidden = new Set();
    }
    this.hiddenRev = shared("orbit.quota.hiddenRev") ?? 0;
    if (!checking()) {
      setShared("orbit.quota.hidden", [...this.hidden]);
    }
    this.lastUpdated = null;
    this.connectedAgents = []; // installed Herdr-known agent keys
    this.agy = [];
    this.agyGroups = [];
    this.piSubs = {};        // normalized providerId -> { id, rawId, name, bars, metrics }
    this.piLocal = {};       // normalized providerId -> { total, today, tokens, todayTokens, session, sessionTokens, lastModel }
    this.sessionProviders = {}; // piSessionKey(cwd) -> { provider, model }
    this.limits = {};
    this.opencode = null;
    this.error = null;
    if (checking()) return;
    this.refresh(cx);
    cx.timer.every(180000, (cx) => {
      if (window()?.visible && layoutOptions().show_quota !== false) this.refresh(cx);
    });
  }

  fitCollapsedHeight() {
    if (checking() || !this.collapsed || !window()?.visible || layoutOptions().show_quota === false) return;
    const node = findNode(layout(), "sidebar-quota");
    if (!node || node.hidden || node.size?.px === COLLAPSED_PX) {
      this.quotaResize = null;
      return;
    }
    const key = `${node.size?.px}:${COLLAPSED_PX}`;
    if (this.quotaResize === key) return;
    this.quotaResize = key;
    run("layout.resize", { id: "sidebar-quota", px: COLLAPSED_PX });
  }

  toggleCollapsed(cx) {
    this.collapsed = !this.collapsed;
    this.quotaResize = null;
    if (!checking()) localStorage.setItem("orbit.quota.collapsed", String(this.collapsed));
    run("layout.resize", { id: "sidebar-quota", px: this.collapsed ? COLLAPSED_PX : EXPANDED_PX });
    cx.notify();
  }

  toggleMode(cx) {
    this.mode = this.mode === "active" ? "all" : "active";
    if (!checking()) localStorage.setItem("orbit.quota.mode", this.mode);
    cx.notify();
  }

  syncHiddenFromShared() {
    const rev = shared("orbit.quota.hiddenRev") ?? 0;
    if (rev !== this.hiddenRev) {
      this.hiddenRev = rev;
      const list = shared("orbit.quota.hidden");
      if (Array.isArray(list)) {
        this.hidden = new Set(list);
        if (!checking()) localStorage.setItem("orbit.quota.hidden", JSON.stringify([...this.hidden]));
      }
    }
  }

  openFilterMenu(discoveredCount) {
    if (!checking()) setShared("orbit.quota.hidden", [...this.hidden]);
    const h = Math.min(260, 42 + Math.max(1, discoveredCount) * 25);
    openOverlay({
      mod: "orbit-sidebar",
      kind: "popup",
      width: 196,
      height: h,
      props: { menu: "quota-filter" },
    });
  }

  // Detect active providers and models strictly from live Herdr-connected agents + active Pi sessions.
  detectActiveProviders() {
    const active = new Set();
    const models = {};
    const allAgents = agents();
    const allPanes = panes();

    for (const a of allAgents) {
      const key = String(a.program?.key || a.app || "").toLowerCase();
      if (key.includes("antigravity") || key === "agy") {
        active.add("antigravity");
      } else if (key.includes("codex")) {
        active.add("chatgpt");
      } else if (key.includes("claude")) {
        active.add("anthropic");
      } else if (key.includes("gemini")) {
        active.add("gemini");
      } else if (key.includes("opencode")) {
        active.add("opencode-go");
        active.add("opencode");
      } else if (key === "pi" || key.startsWith("pi-")) {
        const pane = allPanes.find((p) => p.pane === a.pane);
        const info = pane?.cwd ? this.sessionProviders[piSessionKey(pane.cwd)] : null;
        if (info?.provider) {
          const id = normalizeProviderId(info.provider);
          active.add(id);
          if (info.model) models[id] = info.model;
        } else {
          for (const id of Object.keys(this.piSubs)) active.add(id);
          for (const id of Object.keys(this.piLocal)) active.add(id);
        }
      }
    }
    return { active, models };
  }

  // Build ordered list of dynamically discovered providers that actually have usage or live quota windows.
  discoverProviders() {
    const ids = new Set();
    if (this.agy.length > 0) ids.add("antigravity");
    for (const [id, sub] of Object.entries(this.piSubs)) {
      const used = parseMoney(sub?.metrics?.used) ?? 0;
      const today = parseMoney(sub?.metrics?.today) ?? 0;
      const hasSignal = Boolean(sub?.bars?.length) || used > 0 || today > 0 || Boolean(sub?.metrics?.left);
      if (hasSignal) ids.add(id);
    }
    for (const [id, loc] of Object.entries(this.piLocal)) {
      if ((loc?.total ?? 0) > 0 || (loc?.today ?? 0) > 0 || (loc?.tokens ?? 0) > 0) {
        ids.add(id);
      }
    }
    if (this.opencode && ((this.opencode.prompts ?? 0) > 0 || (this.opencode.sessions ?? 0) > 0 || (this.opencode.cost ?? 0) > 0)) {
      if (!ids.has("opencode-go")) ids.add("opencode");
    }
    return [...ids]
      .map((id) => {
        const sub = this.piSubs[id] ?? null;
        const meta = getProviderMeta(id, sub?.name || "");
        const hasBars = id === "antigravity" || Boolean(sub?.bars?.length);
        return { ...meta, hasBars };
      })
      .sort((a, b) => Number(b.hasBars) - Number(a.hasBars) || a.name.localeCompare(b.name));
  }

  refresh(cx) {
    if (this.loading) return;
    this.loading = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const cfg = await loadOrbitConfig();
        const q = cfg.quota ?? {};
        this.limits = q.limits ?? {};

        // Discover which agents are installed/registered in Herdr — never blindly hardcode.
        let installedKeys = [];
        try {
          const list = await knownAgents({ on: null });
          installedKeys = list.filter((a) => a.installed).map((a) => String(a.key || "").toLowerCase());
          this.connectedAgents = installedKeys;
        } catch {}
        const runningKeys = agents().map((a) => String(a.program?.key || a.app || "").toLowerCase());
        const present = new Set([...installedKeys, ...runningKeys]);
        const hasAgent = (substr) => present.size === 0 || [...present].some((k) => k.includes(substr));

        const jobs = [];

        // 1) Antigravity CLI quota (`agy usage --json`) — only when Antigravity is connected/installed
        if (q.agy !== false && (hasAgent("antigravity") || hasAgent("agy"))) {
          jobs.push(
            exec("agy", ["usage", "--json"], { timeout: 20000 })
              .then((res) => {
                if (res.code !== 0) return;
                const parsed = JSON.parse(res.stdout);
                const groups = parsed?.command?.data?.groups ?? [];
                this.agyGroups = groups;
                const rows = [];
                for (const g of groups) {
                  const shortGroup = g.name.startsWith("Gemini") ? "Gemini" : g.name.startsWith("Claude") ? "Claude/GPT" : g.name;
                  for (const b of g.buckets ?? []) {
                    const rem = Math.round((b.remaining_fraction ?? 0) * 100);
                    const win = b.window === "weekly" ? "7d" : b.window === "5h" ? "5h" : b.window || "";
                    const resetMs = b.reset_time ? Date.parse(b.reset_time) : null;
                    rows.push({
                      id: b.id || `${shortGroup}-${win}`,
                      label: `${shortGroup} ${win}`,
                      remainingPct: rem,
                      resetMs: Number.isFinite(resetMs) ? resetMs : null,
                    });
                  }
                }
                this.agy = rows;
              })
              .catch(() => {})
          );
        }

        // 2) Pi subscription-usage.json (any provider snapshot: OpenCode GO, Codex, OpenRouter, Claude, etc.)
        const hasPi = hasAgent("pi");
        if (q.piSubscriptionFile && hasPi) {
          const path = expandHome(q.piSubscriptionFile);
          jobs.push(
            readTextFile(path)
              .then((raw) => {
                if (!raw) return;
                const parsed = JSON.parse(raw);
                const snaps = parsed?.snapshots ?? {};
                const map = {};
                for (const snap of Object.values(snaps)) {
                  if (!snap || snap.configured === false) continue;
                  const rawId = snap.providerId || snap.displayName;
                  const id = normalizeProviderId(rawId);
                  const bars = (snap.windows ?? []).map((w) => ({
                    label: w.label === "rolling" ? "5h" : w.label === "weekly" ? "7d" : w.label === "monthly" ? "30d" : w.label,
                    usedPct: Math.round(w.usedPercent ?? 0),
                    resetMs: w.resetsAtSec ? w.resetsAtSec * 1000 : null,
                  }));
                  const metrics = {};
                  for (const m of snap.metrics ?? []) {
                    if (m?.label) metrics[m.label] = m.value;
                  }
                  map[id] = { id, rawId, name: snap.displayName || getProviderMeta(id).name, bars, metrics };
                }
                this.piSubs = map;
              })
              .catch(() => {})
          );
        }

        // 3) Dynamic Pi multi-provider sessions usage (OpenRouter, Fireworks, CommandCode, DeepSeek, Kimi, zAI, ChatGPT, etc.)
        if (q.piSessions !== false && hasPi) {
          jobs.push(
            exec("python3", [`${appHome()}/mods/orbit-sidebar/pi-usage.py`], { timeout: 15000 })
              .then((res) => {
                if (res.code !== 0) return;
                const parsed = JSON.parse(res.stdout);
                if (parsed?.providers) this.piLocal = parsed.providers;
                if (parsed?.sessionProviders) this.sessionProviders = parsed.sessionProviders;
              })
              .catch(() => {})
          );
        }

        // 4) OpenCode CLI local today stats — only when OpenCode is connected/installed
        if (q.opencodeStats !== false && hasAgent("opencode")) {
          jobs.push(
            exec("opencode", ["stats", "--json", "--days", "0"], { timeout: 10000 })
              .then((res) => {
                if (res.code !== 0) return;
                const parsed = JSON.parse(res.stdout);
                this.opencode = {
                  sessions: parsed?.sessions ?? 0,
                  prompts: parsed?.prompts ?? 0,
                  cost: parsed?.cost ?? 0,
                };
              })
              .catch(() => {})
          );
        }

        await Promise.allSettled(jobs);
        this.lastUpdated = Date.now();
        this.publishSummary();
      } catch (e) {
        this.error = String(e?.message ?? e);
      } finally {
        this.loading = false;
        cx.notify();
      }
    });
  }

  publishSummary() {
    const items = [];
    for (const a of this.agy) {
      items.push({ source: "AGY", label: a.label, remainingPct: a.remainingPct, resetMs: a.resetMs });
    }
    for (const s of Object.values(this.piSubs)) {
      for (const b of s.bars ?? []) {
        items.push({ source: s.name, label: `${s.name} ${b.label}`, remainingPct: Math.max(0, 100 - b.usedPct), resetMs: b.resetMs });
      }
    }
    const lowest = items.reduce((min, cur) => (!min || cur.remainingPct < min.remainingPct ? cur : min), null);
    const { active, models } = this.detectActiveProviders();
    setShared("orbit.quota.summary", {
      updatedAt: this.lastUpdated,
      lowest,
      connectedAgents: this.connectedAgents,
      discoveredProviders: this.discoverProviders(),
      agy: this.agy,
      agyGroups: this.agyGroups,
      piSubs: Object.values(this.piSubs),
      piLocal: this.piLocal,
      limits: this.limits,
      opencode: this.opencode,
      activeProviders: [...active],
      activeModels: models,
    });
  }

  sectionHeader(t, id, iconPath, tintIcon, title, tag = "", isActive = false) {
    return h_flex().id(`qhdr-${id}`).gap(5).items_center().pt(5).pb(1)
      .child(tintIcon ? svg(iconPath).size(11).text_color(t.muted).flex_none() : image(iconPath).size(11).flex_none())
      .child(div().text_size(10.5).font_semibold().text_color(t.dim).child(title))
      .when(isActive, (el) => el.child(div().size(5).rounded_full().bg(t.done).flex_none().tooltip("Active in current session")))
      .when(Boolean(tag), (el) => el.child(div().flex_1().min_w(0).truncate().text_size(9.5).text_color(t.dim).opacity(0.85).child(tag)));
  }

  barRow(t, id, label, pctFill, pctText, fillColor, resetMs) {
    const reset = formatCountdown(resetMs);
    const widthPct = Math.max(0, Math.min(100, pctFill));
    return h_flex().id(`q-${id}`).h(16).items_center().gap(6).text_size(11)
      .tooltip(reset ? `${label}: ${pctText} · resets in ${reset}` : `${label}: ${pctText}`)
      .child(div().w(74).flex_none().truncate().text_color(t.muted).child(label))
      .child(
        div().flex_1().h(4).rounded(2).bg(t.raised).overflow_hidden()
          .when(widthPct > 0, (el) => el.child(div().h_full().w(`${Math.max(3, widthPct)}%`).rounded(2).bg(fillColor)))
      )
      .child(div().w(34).flex_none().text_right().text_color(t.foreground).font_medium().child(pctText));
  }

  kvRow(t, id, label, value, sub = "") {
    return h_flex().id(`qkv-${id}`).h(16).items_center().justify_between().gap(6).text_size(11)
      .tooltip(sub ? `${label}: ${value} (${sub})` : `${label}: ${value}`)
      .child(div().text_color(t.muted).child(label))
      .child(
        h_flex().gap(4).items_center()
          .when(Boolean(sub), (el) => el.child(div().text_size(9.5).text_color(t.dim).child(sub)))
          .child(div().text_color(t.foreground).font_medium().child(value))
      );
  }

  renderUsageProvider(t, { id, name, iconPath, tintIcon, usedNum, usedStr, todayStr, sessionNum, sessionTok, leftStr, capNum, note, isActive, modelTag }) {
    const out = [];
    const cap = Number.isFinite(capNum) && capNum > 0 ? capNum : null;
    const tag = modelTag ? shortModel(modelTag) : cap ? `(cap ${money(cap)})` : note ? `(${note})` : "";
    out.push(this.sectionHeader(t, id, iconPath, tintIcon, name, tag, isActive));

    if (cap && Number.isFinite(usedNum)) {
      const pct = Math.min(100, Math.round((usedNum / cap) * 100));
      out.push(this.barRow(t, `${id}-cap`, "Limit", pct, `${pct}%`, toneForUsed(t, pct), null));
    }
    if (leftStr) {
      out.push(this.kvRow(t, `${id}-left`, "Remaining", leftStr));
    } else if (usedStr) {
      out.push(this.kvRow(t, `${id}-used`, "Used", usedStr));
    }
    if (todayStr) {
      out.push(this.kvRow(t, `${id}-today`, "Today", todayStr));
    }
    if (sessionNum !== null && sessionNum !== undefined && Number.isFinite(sessionNum)) {
      out.push(this.kvRow(t, `${id}-sess`, "Session", money(sessionNum), formatTokens(sessionTok)));
    }
    return out;
  }

  render(t, narrow, cx) {
    isPrivacyEnabled();
    const visible = layoutOptions().show_quota !== false;
    if (!visible) return div().size_full();

    if (narrow) {
      const lowest = shared("orbit.quota.summary")?.lowest ?? null;
      const pct = lowest?.remainingPct ?? null;
      const color = pct !== null ? toneForRemaining(t, pct) : t.dim;
      return h_flex().id("quota-rail").size_full().items_center().justify_center()
        .border_t(1).border_color(t.border).cursor_pointer()
        .tooltip(lowest ? `Lowest quota: ${lowest.label} (${pct}% remaining)` : "Quota & Usage")
        .on_click((_e, cx) => this.refresh(cx))
        .child(div().text_size(10.5).font_semibold().text_color(color).child(pct !== null ? `${pct}%` : "Q"));
    }

    this.syncHiddenFromShared();
    const { active: activeProvs, models: activeModels } = this.detectActiveProviders();
    const discovered = this.discoverProviders();

    const shouldShow = (id) => {
      if (this.hidden.has(id)) return false;
      if (this.mode === "all") return true;
      if (activeProvs.size === 0) return true;
      return activeProvs.has(id);
    };

    const header = h_flex().id("quota-head").h(28).px(10).flex_none().items_center().justify_between()
      .border_t(1).border_color(t.border).cursor_pointer()
      .on_click((_e, cx) => this.toggleCollapsed(cx))
      .child(
        h_flex().gap(6).items_center()
          .child(svg(`mods/workspace-chrome/chevron-${this.collapsed ? "right" : "down"}.svg`).size(11).text_color(t.dim))
          .child(div().text_size(11.5).font_medium().text_color(t.dim).child("Quota & Usage"))
      )
      .child(
        h_flex().gap(3).items_center()
          .when(this.loading, (el) => el.child(svg("mods/workspace-chrome/spinner.svg").size(11).text_color(t.working).spin(900)))
          .when(!this.collapsed, (el) =>
            el.child(
              div().id("quota-mode").px(5).py(1).rounded(4).text_size(9.5).font_semibold().cursor_pointer()
                .bg(this.mode === "active" ? `${t.accent}22` : t.raised)
                .text_color(this.mode === "active" ? t.accent : t.muted)
                .tooltip(this.mode === "active" ? "Showing active session providers (click for All)" : "Showing all detected providers (click for Active only)")
                .on_click((_e, cx) => { cx.stop_propagation(); this.toggleMode(cx); })
                .child(this.mode === "active" ? "Active" : "All")
            )
            .child(
              div().id("quota-filter-btn").px(4).py(1).rounded(4).text_size(10).cursor_pointer()
                .when(this.hidden.size > 0, (el) => el.bg(`${t.accent}22`).text_color(t.accent))
                .when(this.hidden.size === 0, (el) => el.text_color(t.dim))
                .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Show / hide providers")
                .on_click((_e, cx) => { cx.stop_propagation(); this.openFilterMenu(discovered.length); })
                .child("⋯")
            )
          )
          .child(
            div().id("quota-expand").px(4).py(1).rounded(4).text_size(10.5).text_color(t.dim)
              .hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().tooltip("Open detailed Quota view")
              .on_click((_e, cx) => {
                cx.stop_propagation();
                const dims = shared("orbit.window.dims");
                const w = Math.min(1180, Math.max(820, Math.round((dims?.width ?? 1360) * 0.88)));
                const h = Math.min(780, Math.max(540, Math.round((dims?.height ?? 860) * 0.84)));
                openOverlay({ mod: "orbit-modal", kind: "dialog", frame: "none", width: w, height: h, props: { view: "quota" } });
              })
              .child("⤢")
          )
          .child(
            div().id("quota-refresh").px(4).py(1).rounded(4).text_size(10.5).text_color(t.dim)
              .hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().tooltip("Refresh quota")
              .on_click((_e, cx) => { cx.stop_propagation(); this.refresh(cx); })
              .child("↻")
          )
      );

    if (this.collapsed) {
      this.fitCollapsedHeight();
      return v_flex().size_full().child(header);
    }

    const rows = [];

    // Render every discovered provider dynamically
    for (const p of discovered) {
      if (!shouldShow(p.id)) continue;

      if (p.id === "antigravity" && this.agy.length > 0) {
        rows.push(this.sectionHeader(t, "agy", p.icon, p.tint, p.name, "(rem)", activeProvs.has("antigravity")));
        const shownAgy = this.agy.filter((r) => r.label.startsWith("Gemini") || r.remainingPct < 100);
        const list = shownAgy.length ? shownAgy : this.agy.slice(0, 2);
        for (const r of list) {
          rows.push(this.barRow(t, `agy-${r.id}`, r.label, r.remainingPct, `${r.remainingPct}%`, toneForRemaining(t, r.remainingPct), r.resetMs));
        }
        continue;
      }

      const sub = this.piSubs[p.id] ?? null;
      const loc = this.piLocal[p.id] ?? null;
      const mTag = activeModels[p.id] || loc?.lastModel || "";

      if (sub?.bars?.length) {
        const tag = activeModels[p.id] ? shortModel(activeModels[p.id]) : (sub.metrics?.Plan || "(used)");
        rows.push(this.sectionHeader(t, p.id, p.icon, p.tint, sub.name || p.name, tag, activeProvs.has(p.id)));
        for (const b of sub.bars) {
          rows.push(this.barRow(t, `sub-${p.id}-${b.label}`, b.label, b.usedPct, `${b.usedPct}%`, toneForUsed(t, b.usedPct), b.resetMs));
        }
      } else if (sub || loc) {
        const usedStr = formatMoneyValue(sub?.metrics?.used, loc?.total ?? null);
        const todayStr = formatMoneyValue(sub?.metrics?.today, loc?.today ?? null);
        const leftStr = formatMoneyValue(sub?.metrics?.left, null);
        const usedNum = parseMoney(sub?.metrics?.used) ?? loc?.total ?? null;
        const rawNote = sub?.metrics?.note === "no spend cap" ? "no cap" : (sub?.metrics?.note || (loc ? "pi" : ""));
        rows.push(
          ...this.renderUsageProvider(t, {
            id: p.id,
            name: sub?.name || p.name,
            iconPath: p.icon,
            tintIcon: p.tint,
            usedNum,
            usedStr,
            todayStr,
            sessionNum: loc?.session ?? null,
            sessionTok: loc?.sessionTokens ?? null,
            leftStr,
            capNum: Number(this.limits?.[p.id] ?? 0) || null,
            note: rawNote,
            isActive: activeProvs.has(p.id),
            modelTag: activeModels[p.id] || "",
          })
        );
      }

      if ((p.id === "opencode-go" || p.id === "opencode") && this.opencode && (this.opencode.prompts > 0 || this.opencode.sessions > 0)) {
        rows.push(this.sectionHeader(t, "oc-cli", "icons/opencode.svg", false, "OpenCode CLI", "(today)", activeProvs.has("opencode")));
        rows.push(this.kvRow(t, "oc-prompts", "Prompts", String(this.opencode.prompts)));
        rows.push(this.kvRow(t, "oc-cost", "Today", money(this.opencode.cost)));
      }
    }

    if (!rows.length) {
      rows.push(
        div().py(6).text_size(11).text_color(t.dim).child(
          this.loading
            ? "Checking connected agent quotas…"
            : discovered.length > 0
              ? "No active providers. Click 'Active' to view all."
              : "No agent quota data detected yet."
        )
      );
    }

    return v_flex().size_full().min_h(0)
      .child(header)
      .child(v_flex().id("quota-body").flex_1().min_h(0).px(10).pb(8).gap(2).overflow_y_scrollbar().mode("hover").children(rows));
  }
}
