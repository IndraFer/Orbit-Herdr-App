import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { shared } from "herdr";
import { getProviderMeta } from "./providers.js";

function money(v) {
  const n = Number(v ?? 0);
  if (!Number.isFinite(n)) return "$0.00";
  const sign = n < 0 ? "-" : "";
  const [intPart, decPart] = Math.abs(n).toFixed(2).split(".");
  return `${sign}$${intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${decPart}`;
}

function shortModelName(name) {
  const tail = String(name ?? "").split("/").pop() || name;
  return tail.length > 26 ? `${tail.slice(0, 24)}…` : tail;
}

// Choose evenly spaced tick indices so full YYYY/MM/DD labels never overlap.
function visibleTickSet(total, maxLabels) {
  const set = new Set();
  if (total <= 0) return set;
  if (total <= maxLabels) {
    for (let i = 0; i < total; i++) set.add(i);
    return set;
  }
  const step = Math.ceil((total - 1) / (maxLabels - 1));
  for (let i = 0; i < total; i += step) set.add(i);
  set.add(total - 1);
  return set;
}

const TOKEN_HARNESSES = { pi: "Pi", agy: "Antigravity", opencode: "OpenCode" };
const STACK_PX = 84;

/** @param {number} count @param {number} peak */
const segmentHeight = (count, peak) => count / peak * STACK_PX;

/** @param {number} value */
function compactTokens(value) {
  for (const [scale, suffix] of /** @type {const} */ ([[1e9, "B"], [1e6, "M"], [1e3, "k"]])) {
    if (value >= scale) return `${(value / scale).toFixed(1)}${suffix}`;
  }
  return String(value);
}

/** @typedef {keyof typeof TOKEN_HARNESSES} TokenHarness */
/** @typedef {Partial<Record<'requests' | 'input' | 'output' | 'read' | 'write', number>>} TokenDay */
/**
 * @param {{ tokenHistoryHarness?: TokenHarness }} modal
 * @param {{ tokenSources: Partial<Record<TokenHarness, string>>, series: {date: string, tokenUsage?: Partial<Record<TokenHarness, TokenDay>>}[] }} data
 * @param {ReturnType<typeof import('herdr').theme>} t
 */
function tokenHistoryCard(modal, data, t) {
  const sources = data?.tokenSources ?? {};
  const series = data?.series ?? [];
  const harnesses = /** @type {TokenHarness[]} */ (Object.keys(TOKEN_HARNESSES));
  const harness = modal.tokenHistoryHarness
    ?? harnesses.find((id) => series.some((d) => d.tokenUsage?.[id])) ?? "pi";
  const buckets = /** @type {const} */ ([["input", "Input", t.accent], ["output", "Output", t.ansi6],
    ["read", "Cache read", t.ansi5], ["write", "Cache write", t.working]]);
  const dates = series.map((day) => ({ date: day.date, usage: day.tokenUsage?.[harness] ?? {} }));
  const ticks = visibleTickSet(dates.length, dates.length <= 7 ? 7 : 4);
  const requests = dates.reduce((total, day) => total + (day.usage.requests ?? 0), 0);
  const peak = Math.max(1, ...dates.map(({ usage }) => buckets.reduce((sum, [key]) => sum + (usage[key] ?? 0), 0)));
  const gap = dates.length > 14 ? 2 : 5;
  const card = v_flex().id("ins-ch-token-history").flex_1().min_w(0).p(12).gap(6)
    .rounded(10).bg(t.surface).border_1().border_color(t.border)
    .child(h_flex().gap(8).items_center().justify_between().flex_wrap()
      .child(div().text_size(12.5).font_bold().text_color(t.foreground).child("Session Token History"))
      .child(h_flex().gap(4).flex_wrap().children(harnesses.map((id) =>
        div().id(`ins-history-${id}`).px(8).py(4).rounded(5).text_size(10.5).cursor_pointer()
          .bg(id === harness ? t.solid : t.raised).text_color(id === harness ? t.solid_foreground : t.muted)
          .on_click((_e, cx) => { modal.tokenHistoryHarness = id; cx.notify(); }).child(TOKEN_HARNESSES[id])
      ))))
    .child(div().text_size(10.5).text_color(t.dim).child(!data
      ? (modal.insightLoading ? "Loading session token history…" : "Local harness history · includes closed sessions")
      : requests
      ? `${requests} recorded requests · includes closed sessions${sources[harness] === "ok" ? "" : " · partial source"}`
      : "Local harness history · includes closed sessions"));
  if (!data) {
    return card
      .child(h_flex().mt_auto().h(STACK_PX + 6).flex_none().items_end().border_b(1).border_color(t.border)
        .child(div().w_full().h(2).bg(t.raised)));
  }
  const source = sources[harness];
  if (!requests) {
    const note = source === "not found" ? "Local session store not found."
      : source !== "ok" ? "Local usage source could not be read."
      : "No recorded requests in this period.";
    return card.child(div().py(6).text_size(11).text_color(t.muted).child(note));
  }
  return card
    .child(h_flex().gap(10).items_center().flex_wrap()
      .children(buckets.map(([key, label, color]) => {
        const counts = dates.map(({ usage }) => usage[key]).filter((value) => typeof value === "number");
        const total = counts.reduce((sum, value) => sum + value, 0);
        return h_flex().gap(4).items_center().text_size(10.5).text_color(t.muted)
          .child(div().size(7).rounded(2).bg(color))
          .child(`${label} ${counts.length ? compactTokens(total) : "n/a"}`);
      })))
    .child(h_flex().mt_auto().h(STACK_PX + 6).flex_none().items_end().gap(gap).border_b(1).border_color(t.border)
      .children(dates.map(({ date, usage }, i) => {
        const tip = usage.requests ? `${date} · ${usage.requests} requests\n` + buckets.map(([key, label]) =>
          `${label}: ${usage[key] ?? "not reported"}`).join("\n") : `${date} · No recorded requests`;
        return v_flex().id(`ins-history-bar-${i}`).flex_1().min_w(0).h_full().justify_end().tooltip(tip)
          .when(!usage.requests, (el) => el.child(div().w_full().h(2).bg(t.raised)))
          .children(buckets.flatMap(([key, , color]) => {
            const count = usage[key] ?? 0;
            return count > 0 ? [div().w_full().h(segmentHeight(count, peak)).flex_none().bg(color)] : [];
          }));
      })))
    .child(h_flex().gap(gap).children(dates.map(({ date }, i) =>
      div().flex_1().min_w(0).text_center().text_size(9).text_color(t.dim).child(ticks.has(i) ? date.slice(5) : ""))));
}

export function renderInsightView(modal, t) {
  const data = modal.insightData;
  const days = modal.insightDays;
  const series = data?.series ?? [];
  const totals = data?.totals ?? { turns: 0, sessions: 0, commits: 0, cost: 0 };
  const detectedProviders = data?.providers ?? [];

  const gitMap = shared("orbit.git.map") ?? {};
  const waitingGit = Object.values(gitMap)
    .filter((g) => g.needsAttention)
    .sort((a, b) => (b.prs?.length ?? 0) - (a.prs?.length ?? 0) || (b.added + b.deleted) - (a.added + a.deleted) || b.dirty - a.dirty)
    .slice(0, 6);

  const periodBtn = (n, label) => {
    const active = days === n;
    return h_flex().id(`ins-d-${n}`).h(25).px(10).rounded(6).items_center().cursor_pointer().text_size(11).font_semibold()
      .when(active, (el) => el.bg(t.solid).text_color(t.solid_foreground))
      .when(!active, (el) => el.bg(t.raised).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)))
      .when(!modal.insightLoading, (el) => el.on_click((_e, cx) => modal.setInsightDays(n, cx)))
      .child(label);
  };

  // Single-bar daily chart card (for 2-column top row)
  const barChartCard = (id, title, dotColor, maxLabel, rightBadge, values, barColor, unit) => {
    const maxVal = Math.max(1, ...values.map((v) => v.val));
    const maxPx = 92;
    const ticks = visibleTickSet(values.length, values.length <= 7 ? 7 : 5);
    return v_flex().id(id).flex_1().min_w(0).p(12).gap(8).rounded(10).bg(t.surface).border_1().border_color(t.border)
      .child(
        h_flex().items_center().justify_between().gap(8)
          .child(
            h_flex().gap(6).items_center()
              .child(div().size(7).rounded(2).bg(dotColor).flex_none())
              .child(div().text_size(12.5).font_bold().text_color(t.foreground).child(title))
          )
          .child(div().text_size(11).text_color(t.dim).child(rightBadge))
      )
      .child(div().text_size(10.5).text_color(t.dim).child(maxLabel))
      .child(
        h_flex().h(maxPx + 6).items_end().gap(values.length > 14 ? 2 : 5).pt(4).border_b(1).border_color(t.border)
          .children(
            values.map((v, idx) => {
              const h = v.val > 0 ? Math.max(5, Math.round((v.val / maxVal) * maxPx)) : 2;
              return v_flex().id(`${id}-b-${idx}`).flex_1().min_w(0).items_center().justify_end().h_full()
                .tooltip(`${v.date}: ${v.val} ${unit}`)
                .child(div().w_full().h(h).rounded_t(3).bg(v.val > 0 ? barColor : t.raised));
            })
          )
      )
      .child(
        h_flex().gap(values.length > 14 ? 2 : 4).items_center().children(
          values.map((v, idx) =>
            div().flex_1().min_w(0).text_center().text_size(8.5).text_color(t.dim).child(ticks.has(idx) ? v.date : "")
          )
        )
      );
  };

  // Provider turns and session tokens use independent daily scales.
  const providerTotals = series.map((s) => {
    const p = s.providers ?? {};
    const sum = Object.values(p).reduce((a, b) => a + b, 0);
    return { date: s.date, p, sum };
  });
  const maxProv = Math.max(1, ...providerTotals.map((x) => x.sum));
  const provTicks = visibleTickSet(providerTotals.length, providerTotals.length <= 7 ? 7 : 4);
  const providerKeys = [...new Set([...detectedProviders, ...providerTotals.flatMap(({ p }) => Object.keys(p))])];
  const provLegend = providerKeys.map((key) => getProviderMeta(key));
  const provGap = series.length > 14 ? 2 : 5;

  const provChartCard = v_flex().id("ins-ch-prov").flex_1().min_w(0).p(12).gap(6).rounded(10).bg(t.surface).border_1().border_color(t.border)
    .child(
      h_flex().items_center().justify_between().gap(8)
        .child(
          h_flex().gap(6).items_center()
            .child(div().size(7).rounded(2).bg("#8b7cf6").flex_none())
            .child(div().text_size(12.5).font_bold().text_color(t.foreground).child("Provider Usage"))
        )
        .child(div().text_size(11).text_color(t.dim).child(`${totals.turns} turns`))
    )
    .child(
      h_flex().items_center().justify_between().gap(8).flex_wrap()
        .child(div().text_size(10.5).text_color(t.dim).child(`peak ${Math.max(0, ...providerTotals.map((x) => x.sum))}/day`))
        .child(
          h_flex().gap(10).items_center().flex_wrap().children(
            provLegend.map((meta) =>
              h_flex().gap(4).items_center().text_size(10).text_color(t.dim)
                .child(div().size(6).rounded(2).bg(meta.color))
                .child(meta.name)
            )
          )
        )
    )
    .child(
      h_flex().mt_auto().h(STACK_PX + 6).flex_none().items_end().gap(provGap).border_b(1).border_color(t.border)
        .children(
          providerTotals.map((d, idx) => {
            const segs = providerKeys.flatMap((key) => {
              const count = d.p[key] ?? 0;
              return count > 0 ? [{ meta: getProviderMeta(key), count, h: segmentHeight(count, maxProv) }] : [];
            });
            const tip = `${d.date}: ${d.sum} turns` + (segs.length ? ` (${segs.map((sg) => `${sg.meta.name} ${sg.count}`).join(", ")})` : "");
            return v_flex().id(`ins-pb-${idx}`).flex_1().min_w(0).h_full().justify_end().tooltip(tip)
              .when(segs.length === 0, (el) => el.child(div().w_full().h(2).rounded_t(2).bg(t.raised)))
              .when(segs.length > 0, (el) =>
                el.child(
                  v_flex().w_full().rounded_t(3).overflow_hidden().children(
                    segs.map((sg) => div().w_full().h(sg.h).flex_none().bg(sg.meta.color))
                  )
                )
              );
          })
        )
    )
    .child(
      h_flex().gap(provGap).items_center().children(
        providerTotals.map((v, idx) =>
          div().flex_1().min_w(0).text_center().text_size(9).text_color(t.dim).child(provTicks.has(idx) ? v.date.slice(5) : "")
        )
      )
    );

  // Ranking list card helper
  const rankCard = (id, title, dotColor, rows, emptyText) =>
    v_flex().id(id).flex_1().min_w(0).p(12).gap(8).rounded(10).bg(t.surface).border_1().border_color(t.border)
      .child(
        h_flex().gap(6).items_center().pb(4).border_b(1).border_color(t.border)
          .child(div().size(7).rounded(2).bg(dotColor).flex_none())
          .child(div().text_size(12).font_bold().text_color(t.foreground).child(title))
      )
      .when(rows.length === 0, (el) => el.child(div().py(10).text_size(11.5).text_color(t.dim).child(emptyText)))
      .children(rows);

  const rankRow = (id, idx, name, sub, rightText, rightColor, onClick = null) =>
    h_flex().id(id).gap(7).py(3).items_center()
      .when(Boolean(onClick), (el) => el.rounded(5).px(4).cursor_pointer().hover((s) => s.bg(t.hover)).on_click(onClick))
      .child(div().w(14).flex_none().text_size(10.5).text_color(t.dim).child(String(idx + 1)))
      .child(
        v_flex().flex_1().min_w(0)
          .child(div().text_size(12).font_medium().text_color(t.foreground).truncate().child(name))
          .when(Boolean(sub), (el) => el.child(div().text_size(10).text_color(t.dim).truncate().child(sub)))
      )
      .child(div().flex_none().text_size(11.5).font_semibold().text_color(rightColor).child(rightText));

  const turnsSeries = series.map((s) => ({ date: s.date, val: s.turns }));
  const commitSeries = series.map((s) => ({ date: s.date, val: s.commits }));
  const maxTurns = Math.max(0, ...turnsSeries.map((x) => x.val));
  const maxCommits = Math.max(0, ...commitSeries.map((x) => x.val));

  return v_flex().id("insight-scroll").flex_1().min_h(0).p(16).gap(12).overflow_y_scrollbar().mode("hover")
    // Header
    .child(
      h_flex().items_center().justify_between().gap(10).flex_none()
        .child(
          v_flex().gap(2)
            .child(
              h_flex().gap(10).items_baseline()
                .child(div().text_size(16).font_bold().text_color(t.foreground).child("INSIGHT"))
                .when(Boolean(data), (el) => el.child(div().text_size(12).text_color(t.dim).child(`${data.from} – ${data.to}`)))
            )
            .child(
              div().text_size(11).text_color(t.dim).child(
                data
                  ? `Updated ${data.computedAt} · ${totals.turns} turns · ${totals.commits} commits · est. ${money(totals.cost)}`
                  : (modal.insightLoading ? "Computing session & git analytics…" : "Loading summary…")
              )
            )
        )
        .child(
          h_flex().gap(5).items_center().flex_none()
            .child(periodBtn(7, "7 DAYS"))
            .child(periodBtn(14, "14 DAYS"))
            .child(periodBtn(30, "30 DAYS"))
            .child(
              h_flex().id("ins-reload").h(25).px(8).rounded(6).bg(t.raised).text_color(t.muted).text_size(11).items_center().cursor_pointer()
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                .on_click((_e, cx) => modal.loadInsights(cx))
                .child(modal.insightLoading ? "…" : "↻")
            )
        )
    )
    // Row 1: Agent Activity + Daily Git Commits
    .child(
      h_flex().gap(12).items_stretch().flex_none()
        .child(barChartCard("ins-ch-turns", "Agent Activity", t.accent, `peak ${maxTurns}/day`, `${totals.sessions} sessions`, turnsSeries, t.accent, "turns"))
        .child(barChartCard("ins-ch-git", "Daily Git Commits", t.done, `peak ${maxCommits}/day`, `${totals.commits} commits`, commitSeries, t.done, "commits"))
    )
    // Row 2: Provider Usage + Session Token History
    .child(h_flex().id("ins-usage-charts").gap(12).items_stretch().flex_none()
      .child(provChartCard)
      .child(tokenHistoryCard(modal, data, t)))
    // Summary ranking cards
    .child(
      h_flex().gap(12).items_stretch().flex_none()
        .child(
          rankCard(
            "ins-rk-proj",
            "Top Projects by Cost",
            "#ec4899",
            (data?.topProjects ?? []).map((p, i) =>
              rankRow(`rk-p-${i}`, i, p.name, `${p.turns} turns`, money(p.cost), t.foreground)
            ),
            `No tracked sessions in the last ${days} days.`
          )
        )
        .child(
          rankCard(
            "ins-rk-mod",
            "Top Models",
            "#8b7cf6",
            (data?.topModels ?? []).map((m, i) =>
              rankRow(`rk-m-${i}`, i, shortModelName(m.model), getProviderMeta(m.provider).name, `${m.turns}× · ${money(m.cost)}`, t.accent)
            ),
            "No model usage data yet."
          )
        )
        .child(
          rankCard(
            "ins-rk-repo",
            "Busiest Repos",
            t.working,
            (data?.topRepos ?? []).map((r, i) =>
              rankRow(`rk-r-${i}`, i, r.name, `last ${days} days`, `${r.commits} ${r.commits === 1 ? "commit" : "commits"}`, t.done, (_e, cx) => {
                modal.selectedGitPath = r.path;
                modal.switchView("git", cx);
              })
            ),
            `No commits in the last ${days} days.`
          )
        )
        .child(
          rankCard(
            "ins-rk-wait",
            "Pending Changes & PRs",
            t.accent,
            waitingGit.map((g, i) => {
              const tag = g.prs?.length > 0 ? `${g.prs.length} PR` : (g.added || g.deleted ? `+${g.added} -${g.deleted}` : `${g.dirty} files`);
              const sub = `${g.remote?.label || "LOCAL"} · ${g.branch}`;
              return rankRow(`rk-w-${i}`, i, g.name, sub, tag, g.prs?.length > 0 ? t.accent : t.working, (_e, cx) => {
                modal.selectedGitPath = g.path;
                modal.switchView("git", cx);
              });
            }),
            "All repositories clean and no open PRs waiting."
          )
        )
    );
}
