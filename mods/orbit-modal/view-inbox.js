import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Input } from "gpui-base";
import { agents, panes, run, shared } from "herdr";
import {
  age,
  appIcon,
  findCoordinatorAgent,
  findSpaceAgentForPath,
  isPrivacyMode,
  maskBranch,
  maskPath,
  maskProject,
  maskedAgentDisplay,
  openOrLaunchRepo,
  providerBadge,
} from "./helpers.js";

export function buildInboxItems() {
  const asksMap = shared("orbit.asks.map") ?? {};
  const gitMap = shared("orbit.git.map") ?? {};
  const allPanes = panes();
  const items = [];

  for (const a of agents()) {
    if (a.status !== "blocked" && a.status !== "done") continue;
    const pane = allPanes.find((p) => p.pane === a.pane) ?? null;
    const disp = maskedAgentDisplay(a, pane);
    const privacy = isPrivacyMode();
    const ask = asksMap[a.address] ?? {
      kind: a.status === "blocked" ? "QUESTION" : "DONE",
      question: a.title || (a.status === "blocked" ? "Waiting for your input" : "Finished turn"),
      context: "",
      options: [],
      snippet: "",
    };
    items.push({
      id: `ask:${a.address}`,
      type: "ask",
      urgent: a.status === "blocked",
      title: disp.full,
      project: disp.project,
      label: disp.label,
      subtitle: privacy ? "[Hidden in Privacy Mode]" : ask.question,
      badge: a.status === "blocked" ? (ask.kind === "APPROVAL" ? "APPROVAL" : "ASK") : "DONE",
      since: a.since ?? Date.now(),
      agent: a,
      pane,
      ask,
    });
  }

  for (const g of Object.values(gitMap)) {
    if (!g.needsAttention) continue;
    const summary = [
      g.dirty > 0 ? `${g.dirty} modified` : "",
      g.ahead > 0 ? `↑${g.ahead} unpushed` : "",
      g.behind > 0 ? `↓${g.behind} behind` : "",
      g.prs?.length > 0 ? `${g.prs.length} PR` : "",
    ].filter(Boolean).join(" · ");
    items.push({
      id: `git:${g.path}`,
      type: "git",
      urgent: (g.prs?.length ?? 0) > 0,
      title: maskProject(g.name),
      subtitle: summary,
      badge: g.remote?.label || "LOCAL",
      since: g.checkedAt ?? Date.now(),
      repo: g,
    });
  }

  items.sort((a, b) => Number(b.urgent) - Number(a.urgent) || (a.type === "ask" ? -1 : 1) - (b.type === "ask" ? -1 : 1));
  return items;
}

export function renderInboxView(modal, t) {
  const allItems = buildInboxItems();
  const askCount = allItems.filter((i) => i.type === "ask").length;
  const gitCount = allItems.filter((i) => i.type === "git").length;

  const filtered = allItems.filter((i) =>
    modal.inboxFilter === "all" ? true : modal.inboxFilter === i.type
  );

  let selected = filtered.find((i) => i.id === modal.selectedInboxId) ?? filtered[0] ?? null;
  if (selected && modal.selectedInboxId !== selected.id) {
    modal.selectedInboxId = selected.id;
  }

  const filterTab = (id, label, active) =>
    h_flex().id(`inb-f-${id}`).h(24).px(9).rounded(6).items_center().cursor_pointer().text_size(11.5)
      .when(active, (el) => el.bg(t.selected).text_color(t.foreground).font_semibold())
      .when(!active, (el) => el.bg(t.raised).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)))
      .on_click((_e, cx) => { modal.inboxFilter = id; cx.notify(); })
      .child(label);

  const leftList = v_flex().w(320).flex_none().h_full().min_h(0).border_r(1).border_color(t.border).p(12).gap(8)
    .child(
      h_flex().gap(5).flex_none()
        .child(filterTab("all", `All ${allItems.length}`, modal.inboxFilter === "all"))
        .child(filterTab("ask", `Asks ${askCount}`, modal.inboxFilter === "ask"))
        .child(filterTab("git", `Git ${gitCount}`, modal.inboxFilter === "git"))
    )
    .child(
      v_flex().id("inb-list-scroll").flex_1().min_h(0).gap(6).overflow_y_scrollbar().mode("hover")
        .when(filtered.length === 0, (el) =>
          el.child(div().py(24).text_center().text_size(12).text_color(t.dim).child("Inbox is empty — all clear."))
        )
        .children(
          filtered.map((item) => {
            const isSel = selected?.id === item.id;
            const badgeColor = item.type === "ask" ? (item.urgent ? t.blocked : t.done) : t.working;
            return v_flex().id(`inb-row-${item.id}`).p(10).gap(5).rounded(8).cursor_pointer()
              .bg(isSel ? t.selected : t.surface)
              .border_1().border_color(isSel ? t.accent : t.border)
              .hover((s) => s.border_color(t.accent))
              .on_click((_e, cx) => { modal.selectedInboxId = item.id; cx.notify(); })
              .child(
                h_flex().gap(6).items_center()
                  .when(item.type === "ask" && Boolean(item.agent?.program), (el) => el.child(appIcon(item.agent.program, 14, t)))
                  .when(item.type === "git", (el) => el.child(svg("mods/workspace-chrome/git-branch.svg").size(13).text_color(t.muted).flex_none()))
                  .child(div().flex_1().min_w(0).truncate().text_size(12.5).font_semibold().text_color(t.foreground).child(item.title))
                  .child(div().text_size(10).text_color(t.dim).flex_none().child(age(Date.now() - item.since)))
              )
              .child(div().text_size(11.5).text_color(t.muted).truncate().child(item.subtitle))
              .child(
                h_flex().gap(5).items_center()
                  .child(div().px(5).py(1).rounded(4).bg(`${badgeColor}22`).text_color(badgeColor).text_size(9.5).font_bold().child(item.badge))
                  .when(item.type === "git", (el) => el.child(div().text_size(10.5).text_color(t.dim).truncate().child(maskBranch(item.repo.branch))))
              );
          })
        )
    );

  let detail;
  if (!selected) {
    detail = v_flex().flex_1().h_full().items_center().justify_center().gap(6)
      .child(div().text_size(14).font_semibold().text_color(t.muted).child("No item selected"))
      .child(div().text_size(12).text_color(t.dim).child("All agents and repositories are clean."));
  } else if (selected.type === "ask") {
    const a = selected.agent;
    const ask = selected.ask;
    const pane = selected.pane ?? panes().find((p) => p.pane === a.pane);
    const disp = maskedAgentDisplay(a, pane);
    const privacy = isPrivacyMode();
    const chipColor = a.status === "blocked" ? t.blocked : t.done;

    detail = v_flex().flex_1().min_w(0).h_full().min_h(0)
      .child(
        v_flex().id("inb-detail-scroll").flex_1().min_h(0).p(18).gap(14).overflow_y_scrollbar().mode("hover")
          .child(
            h_flex().gap(8).items_center()
              .child(div().px(7).py(2).rounded(5).bg(`${chipColor}24`).text_color(chipColor).text_size(10.5).font_bold().child(selected.badge))
              .child(div().text_size(11.5).text_color(t.dim).child(`${disp.full} · ${age(Date.now() - (a.since ?? Date.now()))} ago`))
              .child(div().flex_1())
              .child(
                h_flex().id("inb-inspect-wk").h(26).px(10).rounded(6).bg(t.raised).text_color(t.foreground).text_size(11.5).items_center().cursor_pointer()
                  .hover((s) => s.bg(t.hover))
                  .on_click((_e, cx) => modal.openWorker(a.address, "inbox", cx))
                  .child("Inspect Session")
              )
              .child(
                h_flex().id("inb-open-tab").h(26).px(10).rounded(6).bg(t.solid).text_color(t.solid_foreground).text_size(11.5).font_medium().items_center().cursor_pointer()
                  .hover((s) => s.opacity(0.9))
                  .on_click(() => { modal.close(); run("pane.focus", { pane: a.pane }); })
                  .child("Open Tab ↗")
              )
          )
          .child(div().text_size(17).font_bold().text_color(t.foreground).child(`${disp.project} — ${disp.label}`))
          .child(
            v_flex().p(12).gap(4).rounded(9).bg(`${chipColor}18`).border_1().border_color(`${chipColor}55`)
              .child(div().text_size(10).font_bold().text_color(chipColor).child(a.status === "blocked" ? "AGENT REQUEST" : "COMPLETION SUMMARY"))
              .child(div().text_size(13.5).line_height("19px").font_medium().text_color(t.foreground).child(privacy ? "[Hidden in Privacy Mode]" : ask.question))
          )
          .child(
            v_flex().gap(6)
              .child(div().text_size(10.5).font_bold().text_color(t.dim).child("01 / SOURCE"))
              .child(
                h_flex().gap(16).p(10).rounded(8).bg(t.surface).border_1().border_color(t.border)
                  .child(v_flex().gap(2).child(div().text_size(10).text_color(t.dim).child("AGENT")).child(div().text_size(12.5).font_semibold().text_color(t.foreground).child(a.program?.name || a.app || "Agent")))
                  .child(v_flex().gap(2).child(div().text_size(10).text_color(t.dim).child("TERMINAL")).child(div().text_size(12.5).text_color(t.muted).child(a.address)))
                  .child(v_flex().flex_1().min_w(0).gap(2).child(div().text_size(10).text_color(t.dim).child("FOLDER & BRANCH")).child(div().text_size(12).text_color(t.muted).truncate().child(`${maskPath(pane?.cwd) || "—"}${pane?.branch ? ` (${maskBranch(pane.branch)})` : ""}`)))
              )
          )
          .when(Boolean(ask.snippet), (el) =>
            el.child(
              v_flex().gap(6)
                .child(div().text_size(10.5).font_bold().text_color(t.dim).child("02 / LIVE TERMINAL CONTEXT"))
                .child(div().p(10).rounded(8).bg(t.surface).border_1().border_color(t.border).text_size(11.5).line_height("17px").text_color(t.muted).child(privacy ? "[Hidden in Privacy Mode]" : ask.snippet))
            )
          )
          .when(ask.options?.length > 0, (el) =>
            el.child(
              v_flex().gap(6)
                .child(div().text_size(10.5).font_bold().text_color(t.dim).child("03 / LIVE TERMINAL OPTIONS · CLICK TO SEND"))
                .child(
                  v_flex().gap(5)
                    .children(
                      ask.options.map((opt) =>
                        h_flex().id(`inb-opt-${opt.key}`).px(10).py(7).gap(8).rounded(7).bg(t.surface).border_1().border_color(t.input)
                          .hover((s) => s.border_color(t.accent).bg(t.hover)).cursor_pointer().items_center()
                          .on_click((_e, cx) => modal.sendReply(a.address, opt.key, { space: disp.project, agent: disp.label, targetLabel: `${disp.project} (${disp.label})`, displayAnswer: `${opt.key} — ${opt.label}`, keys: opt.keys ?? null }, cx))
                          .child(h_flex().size(20).rounded(4).bg(t.raised).items_center().justify_center().text_size(11).font_bold().text_color(t.accent).flex_none().child(opt.key))
                          .child(div().flex_1().text_size(12.5).text_color(t.foreground).child(opt.label))
                      )
                    )
                )
            )
          )
          .when(!(ask.options?.length > 0) && a.status === "blocked", (el) =>
            el.child(
              div().p(10).rounded(8).bg(t.surface).border_1().border_color(t.border).text_size(11.5).text_color(t.dim)
                .child("No explicit numbered options detected on screen — type a reply below or click Open Tab.")
            )
          )
      )
      .child(
        h_flex().p(12).gap(8).flex_none().border_t(1).border_color(t.border).bg(t.chrome).items_center()
          .child(Input.new(modal.replyInput).flex_1().h(34).px(10).rounded(7).border_1().border_color(t.input).bg(t.background).text_size(12.5).text_color(t.foreground))
          .child(
            h_flex().id("inb-send-btn").h(34).px(14).rounded(7).bg(t.solid).text_color(t.solid_foreground).text_size(12).font_semibold().items_center().cursor_pointer()
              .hover((s) => s.opacity(0.9))
              .on_click((_e, cx) => {
                const txt = modal.replyInput.value().trim();
                if (txt) modal.sendReply(a.address, txt, { space: disp.project, agent: disp.label, targetLabel: `${disp.project} (${disp.label})` }, cx);
              })
              .child(modal.sending ? "Sending…" : "Send to Agent")
          )
      );
  } else {
    const g = selected.repo;
    const privacy = isPrivacyMode();
    const targetAgent = findSpaceAgentForPath(g.path) ?? findCoordinatorAgent();
    detail = v_flex().flex_1().min_w(0).h_full().min_h(0)
      .child(
        v_flex().id("inb-git-scroll").flex_1().min_h(0).p(18).gap(14).overflow_y_scrollbar().mode("hover")
          .child(
            h_flex().gap(8).items_center()
              .child(providerBadge(t, g.remote?.label))
              .child(div().text_size(12).text_color(t.dim).child(maskBranch(g.branch)))
              .child(div().flex_1())
              .child(
                h_flex().id("inb-g-open").h(26).px(10).rounded(6).bg(t.solid).text_color(t.solid_foreground).text_size(11.5).font_medium().items_center().cursor_pointer()
                  .on_click(() => { modal.close(); openOrLaunchRepo(g, false); })
                  .child("Open Space")
              )
              .child(
                h_flex().id("inb-g-diff").h(26).px(10).rounded(6).bg(t.raised).text_color(t.foreground).text_size(11.5).items_center().cursor_pointer()
                  .hover((s) => s.bg(t.hover))
                  .on_click(() => { modal.close(); openOrLaunchRepo(g, true); })
                  .child("Changes Diff")
              )
          )
          .child(div().text_size(17).font_bold().text_color(t.foreground).child(maskProject(g.name)))
          .child(
            h_flex().gap(8)
              .child(div().px(8).py(3).rounded(5).bg(`${t.working}22`).text_color(t.working).text_size(11.5).font_semibold().child(`${g.dirty} modified`))
              .when(g.ahead > 0, (el) => el.child(div().px(8).py(3).rounded(5).bg(`${t.done}22`).text_color(t.done).text_size(11.5).font_semibold().child(`↑${g.ahead} ahead`)))
              .when(g.behind > 0, (el) => el.child(div().px(8).py(3).rounded(5).bg(`${t.blocked}22`).text_color(t.blocked).text_size(11.5).font_semibold().child(`↓${g.behind} behind`)))
              .when(g.prs?.length > 0, (el) => el.child(div().px(8).py(3).rounded(5).bg(`${t.accent}22`).text_color(t.accent).text_size(11.5).font_semibold().child(`${g.prs.length} open PR`)))
          )
          .when(g.files?.length > 0, (el) =>
            el.child(
              v_flex().gap(5)
                .child(div().text_size(10.5).font_bold().text_color(t.dim).child("CHANGED FILES"))
                .child(
                  v_flex().p(10).gap(4).rounded(8).bg(t.surface).border_1().border_color(t.border).children(
                    g.files.map((f) =>
                      h_flex().gap(8).text_size(12)
                        .child(div().w(20).font_bold().text_color(t.working).child(f.code))
                        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(privacy ? maskPath(f.path) : f.path))
                    )
                  )
                )
            )
          )
          .when(g.prs?.length > 0, (el) =>
            el.child(
              v_flex().gap(5)
                .child(div().text_size(10.5).font_bold().text_color(t.dim).child("OPEN PULL REQUESTS"))
                .children(
                  g.prs.map((pr) =>
                    h_flex().p(9).gap(8).rounded(7).bg(t.surface).border_1().border_color(t.border).items_center()
                      .child(providerBadge(t, pr.provider))
                      .child(div().text_size(12).font_bold().text_color(t.accent).child(`#${pr.number}`))
                      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.foreground).child(privacy ? `Pull Request #${pr.number}` : pr.title))
                  )
                )
            )
          )
      )
      .when(Boolean(targetAgent), (el) =>
        el.child(
          h_flex().p(12).gap(8).flex_none().border_t(1).border_color(t.border).bg(t.chrome).items_center()
            .child(Input.new(modal.replyInput).flex_1().h(34).px(10).rounded(7).border_1().border_color(t.input).bg(t.background).text_size(12.5).text_color(t.foreground))
            .child(
              h_flex().id("inb-g-send").h(34).px(14).rounded(7).bg(t.solid).text_color(t.solid_foreground).text_size(12).font_semibold().items_center().cursor_pointer()
                .on_click((_e, cx) => {
                  const txt = modal.replyInput.value().trim();
                  if (txt) modal.sendReply(targetAgent.address, `[${g.name} (${g.branch})] ${txt}`, { space: maskProject(g.name), targetLabel: maskProject(targetAgent.space_name) }, cx);
                })
                .child(`Send to ${maskProject(targetAgent.space_name)}`)
            )
        )
      );
  }

  return h_flex().flex_1().min_h(0).items_stretch()
    .child(leftList)
    .child(detail);
}
