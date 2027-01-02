import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, run, shared } from "herdr";
import { age, appIcon, isPrivacyMode, maskBranch, maskProject, maskedAgentDisplay, openOrLaunchRepo, providerBadge } from "./helpers.js";

export function renderKanbanView(modal, t) {
  const allAgents = agents();
  const asksMap = shared("orbit.asks.map") ?? {};
  const gitMap = shared("orbit.git.map") ?? {};
  const gitRepos = Object.values(gitMap).filter((g) => g.needsAttention);

  const projSet = new Map();
  for (const a of allAgents) {
    const e = projSet.get(a.space_name) ?? { name: a.space_name, blocked: false, dirty: false };
    if (a.status === "blocked") e.blocked = true;
    projSet.set(a.space_name, e);
  }
  for (const g of gitRepos) {
    const e = projSet.get(g.name) ?? { name: g.name, blocked: false, dirty: false };
    e.dirty = true;
    projSet.set(g.name, e);
  }
  const chips = [...projSet.values()].sort((a, b) => Number(b.blocked) - Number(a.blocked) || a.name.localeCompare(b.name));

  const match = (name) => !modal.kanbanProject || name === modal.kanbanProject;
  const blocked = allAgents.filter((a) => a.status === "blocked" && match(a.space_name)).sort((a, b) => (a.since ?? 0) - (b.since ?? 0));
  const working = allAgents.filter((a) => a.status === "working" && match(a.space_name));
  const doneIdle = allAgents.filter((a) => (a.status === "done" || a.status === "idle") && match(a.space_name))
    .sort((a, b) => (a.status === "done" ? -1 : 1) - (b.status === "done" ? -1 : 1));
  const gitReady = gitRepos.filter((g) => match(g.name)).sort((a, b) => (b.prs?.length ?? 0) - (a.prs?.length ?? 0) || b.dirty - a.dirty);

  const nextMove = blocked[0] ?? null;

  const agentCard = (a, barColor, isBlocked) => {
    const pic = appIcon(a.program, 14, t);
    const disp = maskedAgentDisplay(a);
    const privacy = isPrivacyMode();
    const ask = asksMap[a.address];
    const prompt = privacy
      ? (isBlocked ? "[Hidden in Privacy Mode]" : disp.label)
      : (isBlocked ? (ask?.question || a.title || "Waiting for input") : (a.pane_name || a.title || disp.label));
    const elapsed = a.since ? age(Date.now() - a.since) : "";

    return h_flex().id(`km-ag-${a.address}`).rounded(8).bg(t.surface).border_1().border_color(t.border)
      .hover((s) => s.border_color(t.accent)).overflow_hidden().cursor_pointer()
      .on_click((_e, cx) => modal.openWorker(a.address, "kanban", cx))
      .child(div().w(3).flex_none().bg(barColor))
      .child(
        v_flex().flex_1().min_w(0).p(9).gap(5)
          .child(
            h_flex().gap(6).items_center()
              .when(Boolean(pic), (el) => el.child(pic))
              .child(div().px(5).py(1).rounded(4).bg(t.raised).text_size(10).font_medium().text_color(t.muted).max_w(105).truncate().child(disp.project))
              .child(div().flex_1().min_w(0).truncate().text_size(11.5).font_semibold().text_color(t.foreground).child(disp.label))
              .when(a.status === "working", (el) => el.child(svg("mods/workspace-chrome/spinner.svg").size(11).text_color(t.working).spin(900).flex_none()))
              .when(Boolean(elapsed), (el) => el.child(div().text_size(10).text_color(isBlocked ? t.blocked : t.dim).flex_none().child(elapsed)))
          )
          .when(Boolean(prompt), (el) =>
            el.child(
              div().px(isBlocked ? 7 : 0).py(isBlocked ? 5 : 0).rounded(5)
                .when(isBlocked, (d) => d.bg(`${t.blocked}18`).border_1().border_color(`${t.blocked}44`))
                .text_size(11.5).line_height("15px").text_color(isBlocked ? t.foreground : t.muted)
                .child(prompt)
            )
          )
          .child(
            h_flex().gap(5).pt(2).items_center()
              .child(
                h_flex().id(`km-ins-${a.address}`).h(22).px(8).rounded(5).items_center().text_size(11).font_medium()
                  .bg(isBlocked ? t.blocked : t.raised).text_color(isBlocked ? "#ffffff" : t.foreground)
                  .on_click((_e, cx) => { cx.stop_propagation(); modal.openWorker(a.address, "kanban", cx); })
                  .child(isBlocked ? "Answer" : "Inspect")
              )
              .child(
                h_flex().id(`km-go-${a.address}`).h(22).px(7).rounded(5).bg(t.raised).text_color(t.muted).text_size(11).items_center()
                  .hover((s) => s.bg(t.hover).text_color(t.foreground))
                  .on_click((_e, cx) => { cx.stop_propagation(); modal.close(); run("pane.focus", { pane: a.pane }); })
                  .child("Open Tab")
              )
          )
      );
  };

  const gitCard = (g) => {
    const barColor = g.prs?.length > 0 ? t.accent : g.dirty > 0 ? t.working : t.done;
    const stats = [
      g.dirty > 0 ? `*${g.dirty} dirty` : "",
      g.ahead > 0 ? `↑${g.ahead}` : "",
      g.behind > 0 ? `↓${g.behind}` : "",
      g.prs?.length > 0 ? `${g.prs.length} PR` : "",
    ].filter(Boolean).join(" · ");

    return h_flex().id(`km-git-${g.path}`).rounded(8).bg(t.surface).border_1().border_color(t.border)
      .hover((s) => s.border_color(t.accent)).overflow_hidden().cursor_pointer()
      .on_click((_e, cx) => { modal.selectedGitPath = g.path; modal.switchView("git", cx); })
      .child(div().w(3).flex_none().bg(barColor))
      .child(
        v_flex().flex_1().min_w(0).p(9).gap(4)
          .child(
            h_flex().gap(6).items_center()
              .child(svg("mods/workspace-chrome/git-branch.svg").size(12).text_color(t.muted).flex_none())
              .child(div().flex_1().min_w(0).truncate().text_size(12).font_semibold().text_color(t.foreground).child(maskProject(g.name)))
              .child(providerBadge(t, g.remote?.label))
          )
          .child(div().text_size(11).text_color(g.dirty > 0 ? t.working : t.done).child(`${maskBranch(g.branch)} · ${stats}`))
          .child(
            h_flex().gap(5).pt(2).items_center()
              .child(
                h_flex().id(`km-gopen-${g.path}`).h(22).px(8).rounded(5).bg(t.raised).text_color(t.foreground).text_size(11).items_center()
                  .hover((s) => s.bg(t.hover))
                  .on_click((_e, cx) => { cx.stop_propagation(); modal.close(); openOrLaunchRepo(g, false); })
                  .child("Open")
              )
              .child(
                h_flex().id(`km-gdiff-${g.path}`).h(22).px(7).rounded(5).bg(t.raised).text_color(t.muted).text_size(11).items_center()
                  .hover((s) => s.bg(t.hover).text_color(t.foreground))
                  .on_click((_e, cx) => { cx.stop_propagation(); modal.close(); openOrLaunchRepo(g, true); })
                  .child("Diff")
              )
          )
      );
  };

  const column = (id, num, title, count, dotColor, cards, empty) =>
    v_flex().id(`km-col-${id}`).flex_1().h_full().min_w(0).min_h(0).rounded(9).bg(t.chrome).border_1().border_color(t.border).p(8).gap(7)
      .child(
        h_flex().h(22).px(2).gap(6).items_center().flex_none()
          .child(div().size(7).rounded_full().bg(dotColor).flex_none())
          .child(div().text_size(11).font_bold().text_color(t.muted).child(`${num} / ${title}`))
          .child(div().flex_1())
          .child(div().px(5).py(1).rounded(4).bg(t.raised).text_size(10.5).text_color(t.dim).child(String(count)))
      )
      .child(
        v_flex().id(`km-scroll-${id}`).flex_1().min_h(0).gap(7).overflow_y_scrollbar().mode("hover")
          .when(cards.length === 0, (el) => el.child(div().py(18).text_center().text_size(11.5).text_color(t.dim).child(empty)))
          .children(cards)
      );

  return v_flex().flex_1().min_h(0).p(14).gap(10)
    .when(Boolean(nextMove), (el) =>
      el.child(
        h_flex().px(12).py(8).gap(10).rounded(8).flex_none().items_center().bg(`${t.blocked}1a`).border_1().border_color(`${t.blocked}66`)
          .child(div().px(6).py(2).rounded(4).bg(t.blocked).text_color("#ffffff").text_size(10).font_bold().flex_none().child("NEXT MOVE"))
          .child(
            v_flex().flex_1().min_w(0).gap(1)
              .child(div().text_size(12.5).font_semibold().text_color(t.foreground).truncate().child(`${maskProject(nextMove.space_name)} · ${isPrivacyMode() ? "tab" : nextMove.tab_name}`))
              .child(div().text_size(11.5).text_color(t.muted).truncate().child(isPrivacyMode() ? "[Hidden in Privacy Mode]" : (asksMap[nextMove.address]?.question || nextMove.title || "Waiting for reply")))
          )
          .child(
            h_flex().id("km-nm-btn").h(26).px(10).rounded(6).bg(t.blocked).text_color("#ffffff").text_size(11.5).font_semibold().items_center().cursor_pointer()
              .on_click((_e, cx) => modal.openWorker(nextMove.address, "kanban", cx))
              .child("Inspect & Answer")
          )
      )
    )
    .child(
      h_flex().gap(5).items_center().flex_none().overflow_x_scroll()
        .child(
          h_flex().id("km-chip-all").h(24).px(9).rounded(6).items_center().cursor_pointer().text_size(11.5).flex_none()
            .when(!modal.kanbanProject, (el) => el.bg(t.selected).text_color(t.foreground).font_semibold())
            .when(Boolean(modal.kanbanProject), (el) => el.bg(t.raised).text_color(t.muted).hover((s) => s.bg(t.hover)))
            .on_click((_e, cx) => { modal.kanbanProject = null; cx.notify(); })
            .child(`All (${allAgents.length + gitRepos.length})`)
        )
        .children(
          chips.map((c) => {
            const active = modal.kanbanProject === c.name;
            return h_flex().id(`km-chip-${c.name}`).h(24).px(8).gap(5).rounded(6).items_center().cursor_pointer().text_size(11.5).flex_none()
              .when(active, (el) => el.bg(t.selected).text_color(t.foreground).font_semibold())
              .when(!active, (el) => el.bg(t.raised).text_color(t.muted).hover((s) => s.bg(t.hover)))
              .on_click((_e, cx) => { modal.kanbanProject = active ? null : c.name; cx.notify(); })
              .when(c.blocked || c.dirty, (el) => el.child(div().size(6).rounded_full().bg(c.blocked ? t.blocked : t.working)))
              .child(maskProject(c.name));
          })
        )
    )
    .child(
      h_flex().flex_1().min_h(0).items_stretch().gap(10)
        .child(column("needs", "01", "NEEDS YOU", blocked.length, t.blocked, blocked.map((a) => agentCard(a, t.blocked, true)), "Nothing waiting for you"))
        .child(column("work", "02", "WORKING", working.length, t.working, working.map((a) => agentCard(a, t.working, false)), "No active agents running"))
        .child(column("git", "03", "GIT / READY", gitReady.length, t.accent, gitReady.map(gitCard), "All repositories clean"))
        .child(column("done", "04", "DONE / IDLE", doneIdle.length, t.done, doneIdle.map((a) => agentCard(a, a.status === "done" ? t.done : t.dim, false)), "No idle or finished agents"))
    );
}
