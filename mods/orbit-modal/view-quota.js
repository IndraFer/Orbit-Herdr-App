import { div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { shared } from "herdr";
import { age } from "./helpers.js";
import { getProviderMeta } from "./providers.js";

function money(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return "$0.00";
  const sign = n < 0 ? "-" : "";
  const [intPart, decPart] = Math.abs(n).toFixed(2).split(".");
  return `${sign}$${intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${decPart}`;
}

function formatMoneyValue(raw, fallbackNum = 0) {
  const parsed = parseMoney(raw);
  if (parsed !== null) return money(parsed);
  return money(fallbackNum);
}

function parseMoney(str) {
  if (typeof str === "number") return Number.isFinite(str) ? str : null;
  if (typeof str !== "string") return null;
  const m = str.replace(/,/g, "").match(/(-?\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : null;
}

function formatTokens(n) {
  const v = Number(n ?? 0);
  if (!Number.isFinite(v) || v <= 0) return "0";
  if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(0)}k`;
  return String(v);
}

function formatReset(epochMs) {
  if (!epochMs || !Number.isFinite(epochMs)) return "";
  const diffSec = Math.max(0, Math.floor((epochMs - Date.now()) / 1000));
  if (diffSec < 60) return "resets <1m";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `resets in ${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `resets in ${hours}h ${mins % 60}m`;
  const days = Math.floor(hours / 24);
  return `resets in ${days}d ${hours % 24}h`;
}

function remColor(t, pct) {
  if (pct <= 15) return t.blocked;
  if (pct <= 40) return t.working;
  return t.done;
}

function usedColor(t, pct) {
  if (pct >= 85) return t.blocked;
  if (pct >= 60) return t.working;
  return t.done;
}

export function renderQuotaView(_modal, t) {
  const q = shared("orbit.quota.summary") ?? {};
  const agyGroups = q.agyGroups ?? [];
  const piSubs = q.piSubs ?? [];
  const piLocal = q.piLocal ?? {};
  const limits = q.limits ?? {};
  const opencode = q.opencode ?? null;
  const activeSet = new Set(q.activeProviders ?? []);
  const activeModels = q.activeModels ?? {};
  const discovered = q.discoveredProviders ?? [];

  const subById = new Map(piSubs.map((s) => [s.id, s]));

  // Compute total tracked spend dynamically across ALL discovered providers
  let totalSpend = 0;
  const spendNames = [];
  for (const p of discovered) {
    if (p.id === "antigravity") continue;
    const sub = subById.get(p.id);
    const loc = piLocal[p.id];
    const amt = parseMoney(sub?.metrics?.used) ?? loc?.total ?? 0;
    if (amt > 0) {
      totalSpend += amt;
      spendNames.push(p.short);
    }
  }

  const lowestVal = q.lowest ? `${q.lowest.remainingPct}%` : "—";
  const lowestSub = q.lowest ? q.lowest.label : "No window data";
  const lowestColor = q.lowest ? remColor(t, q.lowest.remainingPct) : t.dim;
  const updatedStr = q.updatedAt ? `${age(Date.now() - q.updatedAt)} ago` : "loading";

  const kpi = (id, label, val, color, sub) =>
    v_flex().id(id).flex_1().min_w(0).p(11).gap(3).rounded(9).bg(t.surface).border_1().border_color(t.border)
      .child(div().text_size(10).font_semibold().text_color(t.dim).child(label))
      .child(div().text_size(20).font_bold().text_color(color).truncate().child(String(val)))
      .child(div().text_size(11).text_color(t.dim).truncate().child(sub));

  const barBlock = (label, pct, pctLabel, color, resetMs, desc = "") =>
    v_flex().gap(4)
      .child(
        h_flex().items_center().justify_between().gap(8)
          .child(div().text_size(12).font_medium().text_color(t.foreground).child(label))
          .child(
            h_flex().gap(8).items_center()
              .when(Boolean(resetMs), (el) => el.child(div().text_size(10.5).text_color(t.dim).child(formatReset(resetMs))))
              .child(div().text_size(12).font_bold().text_color(color).child(pctLabel))
          )
      )
      .child(
        div().w_full().h(7).rounded(4).bg(t.raised).overflow_hidden()
          .when(pct > 0, (el) => el.child(div().h_full().w(`${Math.max(2, Math.min(100, pct))}%`).rounded(4).bg(color)))
      )
      .when(Boolean(desc), (el) => el.child(div().text_size(10.5).text_color(t.dim).child(desc)));

  const metricTile = (label, value, sub = "") =>
    v_flex().flex_1().min_w(0).p(9).gap(2).rounded(7).bg(t.background).border_1().border_color(t.border)
      .child(div().text_size(10).font_semibold().text_color(t.dim).child(label))
      .child(div().text_size(14).font_bold().text_color(t.foreground).truncate().child(value))
      .when(Boolean(sub), (el) => el.child(div().text_size(10).text_color(t.dim).truncate().child(sub)));

  const cardHead = (iconPath, tintIcon, title, subtitle, isActive) =>
    h_flex().gap(8).items_center().pb(6).border_b(1).border_color(t.border)
      .child(tintIcon ? svg(iconPath).size(16).text_color(t.foreground).flex_none() : image(iconPath).size(16).flex_none())
      .child(
        v_flex().flex_1().min_w(0)
          .child(div().text_size(13.5).font_bold().text_color(t.foreground).child(title))
          .when(Boolean(subtitle), (el) => el.child(div().text_size(10.5).text_color(t.dim).truncate().child(subtitle)))
      )
      .when(isActive, (el) =>
        el.child(h_flex().h(18).px(6).rounded(5).bg(`${t.done}22`).text_color(t.done).text_size(9.5).font_bold().items_center().child("ACTIVE"))
      );

  // Build cards dynamically for every discovered provider
  const cards = [];
  for (const p of discovered) {
    const meta = getProviderMeta(p.id, p.name);
    const isActive = activeSet.has(p.id);
    const model = activeModels[p.id] || "";

    if (p.id === "antigravity") {
      cards.push(
        v_flex().id("qcard-antigravity").flex_1().min_w(0).p(14).gap(12).rounded(10).bg(t.surface).border_1().border_color(t.border)
          .child(cardHead(meta.icon, meta.tint, "Antigravity (AGY)", "5-hour & weekly remaining quota", isActive))
          .children(
            agyGroups.map((g) =>
              v_flex().gap(8)
                .child(
                  v_flex().gap(1)
                    .child(div().text_size(11.5).font_bold().text_color(t.muted).child(g.name))
                    .when(Boolean(g.description), (el) => el.child(div().text_size(10.5).text_color(t.dim).child(g.description)))
                )
                .children(
                  (g.buckets ?? []).map((b) => {
                    const pct = Math.round((b.remaining_fraction ?? 0) * 100);
                    const resetMs = b.reset_time ? Date.parse(b.reset_time) : null;
                    const winName = b.window === "weekly" ? "Weekly (7d) Remaining" : b.window === "5h" ? "Five Hour (5h) Remaining" : b.name;
                    return barBlock(winName, pct, `${pct}%`, remColor(t, pct), Number.isFinite(resetMs) ? resetMs : null);
                  })
                )
            )
          )
      );
      continue;
    }

    const sub = subById.get(p.id) ?? null;
    const loc = piLocal[p.id] ?? null;
    const cap = Number(limits?.[p.id] ?? 0) || null;
    const usedVal = parseMoney(sub?.metrics?.used) ?? loc?.total ?? 0;
    const usedFormatted = formatMoneyValue(sub?.metrics?.used, usedVal);
    const todayStr = formatMoneyValue(sub?.metrics?.today, loc?.today ?? 0);
    const note = sub?.metrics?.note || (cap ? `Cap ${money(cap)}` : (loc ? "Tracked from Pi sessions" : ""));
    const subtitle = model ? `Active model: ${model}` : (sub?.metrics?.Plan ? `Plan: ${sub.metrics.Plan}` : note);

    cards.push(
      v_flex().id(`qcard-${p.id}`).flex_1().min_w(0).p(14).gap(12).rounded(10).bg(t.surface).border_1().border_color(t.border)
        .child(cardHead(meta.icon, meta.tint, sub?.name || meta.name, subtitle, isActive))
        .when(Boolean(sub?.bars?.length), (el) =>
          el.child(
            v_flex().gap(10).children(
              sub.bars.map((b) => {
                const label = b.label === "5h" ? "Rolling (5h) Used" : b.label === "7d" ? "Weekly (7d) Used" : b.label === "30d" ? "Monthly (30d) Used" : `${b.label} Used`;
                return barBlock(label, b.usedPct, `${b.usedPct}%`, usedColor(t, b.usedPct), b.resetMs);
              })
            )
          )
        )
        .when(Boolean(cap && usedVal > 0), (el) => {
          const pct = Math.min(100, Math.round((usedVal / cap) * 100));
          return el.child(barBlock(`Spend Cap (${money(cap)})`, pct, `${pct}%`, usedColor(t, pct), null));
        })
        .when(Boolean(!sub?.bars?.length || loc), (el) =>
          el.child(
            h_flex().gap(8)
              .child(metricTile(sub?.metrics?.used ? "ACCOUNT USED" : "TOTAL USED", usedFormatted, loc ? `${formatTokens(loc.tokens)} tok` : note))
              .child(metricTile("TODAY", todayStr, loc ? `${formatTokens(loc.todayTokens)} tok` : ""))
              .child(metricTile("LAST SESSION", money(loc?.session ?? 0), loc ? `${formatTokens(loc.sessionTokens)} tok` : "—"))
          )
        )
        .when((p.id === "opencode-go" || p.id === "opencode") && Boolean(opencode), (el) =>
          el.child(
            v_flex().gap(6).pt(6).border_t(1).border_color(t.border)
              .child(div().text_size(10.5).font_bold().text_color(t.dim).child("OPENCODE CLI TODAY"))
              .child(
                h_flex().gap(8)
                  .child(metricTile("SESSIONS", String(opencode.sessions ?? 0)))
                  .child(metricTile("PROMPTS", String(opencode.prompts ?? 0)))
                  .child(metricTile("COST", money(opencode.cost ?? 0)))
              )
          )
        )
    );
  }

  // Pair cards into 2-column rows
  const gridRows = [];
  for (let i = 0; i < cards.length; i += 2) {
    gridRows.push(
      h_flex().gap(12).items_stretch()
        .child(cards[i])
        .child(cards[i + 1] ?? div().flex_1())
    );
  }

  return v_flex().id("quota-modal-scroll").flex_1().min_h(0).p(16).gap(14).overflow_y_scrollbar().mode("hover")
    .child(
      h_flex().gap(10).flex_none()
        .child(kpi("qm-low", "LOWEST QUOTA", lowestVal, lowestColor, lowestSub))
        .child(kpi("qm-act", "ACTIVE PROVIDERS", activeSet.size || 0, t.foreground, [...activeSet].map((id) => getProviderMeta(id).short).join(", ") || "none running"))
        .child(kpi("qm-spend", "TRACKED SPEND", money(totalSpend), t.accent, spendNames.slice(0, 4).join(" + ") || "no spend recorded"))
        .child(kpi("qm-upd", "LAST UPDATED", updatedStr, t.muted, "Auto-refreshes every 3m"))
    )
    .when(cards.length === 0, (el) =>
      el.child(
        v_flex().p(24).rounded(10).bg(t.surface).border_1().border_color(t.border).items_center().gap(6)
          .child(div().text_size(13.5).font_semibold().text_color(t.muted).child("No connected agent quotas detected yet"))
          .child(div().text_size(12).text_color(t.dim).child("Install or run supported Herdr agents (Antigravity, OpenCode, Pi with OpenRouter/Fireworks/DeepSeek/Kimi/zAI/Codex/CommandCode, etc.) to populate usage automatically."))
      )
    )
    .children(gridRows);
}
