import { div } from "gpui-kit";
import { h_flex, v_flex, Input } from "gpui-base";
import { agents, panes, run } from "herdr";
import { age, appIcon, findCoordinatorAgent, isPrivacyMode, maskBranch, maskPath, maskProject, maskedAgentDisplay } from "./helpers.js";

export function renderWorkerView(modal, t, cx) {
  const allAgents = agents();
  const ag = allAgents.find((a) => a.address === modal.workerAddress) ?? allAgents[0] ?? null;
  if (ag && modal.workerAddress !== ag.address) {
    modal.workerAddress = ag.address;
    modal.loadWorkerScreen(ag.address, cx);
  }

  if (!ag) {
    return v_flex().flex_1().items_center().justify_center().gap(6)
      .child(div().text_size(14).font_semibold().text_color(t.muted).child("No active agents"))
      .child(div().text_size(12).text_color(t.dim).child("Start an agent from the sidebar or tab bar first."));
  }

  const privacy = isPrivacyMode();
  const pane = panes().find((p) => p.pane === ag.pane);
  const disp = maskedAgentDisplay(ag, pane);
  const coord = findCoordinatorAgent();
  const coordDisp = coord ? maskedAgentDisplay(coord) : null;
  const target = modal.workerSendTarget === "coord" && coord ? coord : ag;
  const targetDisp = target === coord && coordDisp ? coordDisp : disp;
  const screenText = privacy
    ? "[Terminal output hidden in Privacy Mode]"
    : (modal.workerScreens[ag.address] ?? "Loading terminal output…");
  const statusColor = ag.status === "blocked" ? t.blocked : ag.status === "working" ? t.working : ag.status === "done" ? t.done : t.dim;

  const metaRow = (label, value) =>
    h_flex().gap(10).items_center().text_size(12)
      .child(div().w(84).flex_none().text_size(10.5).font_semibold().text_color(t.dim).child(label))
      .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(value || "—"));

  return v_flex().flex_1().min_h(0)
    .child(
      h_flex().px(14).py(8).gap(6).flex_none().items_center().border_b(1).border_color(t.border).bg(t.chrome).overflow_x_scroll()
        .child(div().text_size(10.5).font_bold().text_color(t.dim).flex_none().child(`LIVE ${allAgents.length}`))
        .children(
          allAgents.map((w) => {
            const active = w.address === ag.address;
            const wDisp = maskedAgentDisplay(w);
            const dotColor = w.status === "blocked" ? t.blocked : w.status === "working" ? t.working : w.status === "done" ? t.done : t.dim;
            return h_flex().id(`ws-pill-${w.address}`).h(24).px(8).gap(5).rounded(6).items_center().cursor_pointer().flex_none().text_size(11.5)
              .when(active, (el) => el.bg(t.selected).border_1().border_color(t.accent).text_color(t.foreground).font_semibold())
              .when(!active, (el) => el.bg(t.surface).border_1().border_color(t.border).text_color(t.muted).hover((s) => s.bg(t.hover)))
              .on_click((_e, cx) => {
                modal.workerAddress = w.address;
                modal.loadWorkerScreen(w.address, cx);
                cx.notify();
              })
              .child(div().size(6).rounded_full().bg(dotColor).flex_none())
              .child(wDisp.full);
          })
        )
    )
    .child(
      v_flex().id("ws-scroll").flex_1().min_h(0).p(16).gap(14).overflow_y_scrollbar().mode("hover")
        .child(
          h_flex().gap(8).items_center()
            .when(Boolean(appIcon(ag.program, 16, t)), (el) => el.child(appIcon(ag.program, 16, t)))
            .child(div().text_size(15).font_bold().text_color(t.foreground).child(disp.full))
            .child(div().px(6).py(2).rounded(4).bg(`${statusColor}22`).text_color(statusColor).text_size(10).font_bold().child(ag.status.toUpperCase()))
            .child(div().flex_1())
            .child(
              h_flex().id("ws-refresh").h(26).px(9).rounded(6).bg(t.raised).text_color(t.muted).text_size(11.5).items_center().cursor_pointer()
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                .on_click((_e, cx) => modal.loadWorkerScreen(ag.address, cx))
                .child("↻ Refresh Output")
            )
            .child(
              h_flex().id("ws-open-tab").h(26).px(10).rounded(6).bg(t.solid).text_color(t.solid_foreground).text_size(11.5).font_semibold().items_center().cursor_pointer()
                .on_click(() => { modal.close(); run("pane.focus", { pane: ag.pane }); })
                .child("Open Tab ↗")
            )
        )
        .child(
          v_flex().p(12).gap(6).rounded(9).bg(t.surface).border_1().border_color(t.border)
            .child(metaRow("TERMINAL", `${ag.address} · ${ag.program?.name || ag.app || "Agent"}`))
            .child(metaRow("BRANCH", maskBranch(pane?.branch) || "—"))
            .child(metaRow("FOLDER", maskPath(pane?.cwd) || "—"))
            .child(metaRow("UPDATED", ag.since ? `${age(Date.now() - ag.since)} ago` : "live"))
        )
        .child(
          v_flex().gap(6)
            .child(div().text_size(10.5).font_bold().text_color(t.dim).child("01 / LIVE TERMINAL OUTPUT (hc read)"))
            .child(
              div().p(12).rounded(9).bg(t.surface).border_1().border_color(t.border)
                .text_size(11.5).line_height("16px").text_color(t.foreground)
                .child(screenText)
            )
        )
    )
    .child(
      v_flex().p(12).gap(8).flex_none().border_t(1).border_color(t.border).bg(t.chrome)
        .child(
          h_flex().gap(6).items_center().flex_wrap()
            .child(div().text_size(10.5).font_bold().text_color(t.dim).child("QUICK:"))
            .child(
              h_flex().id("ws-q-cont").h(23).px(8).rounded(5).bg(t.raised).text_color(t.foreground).text_size(11).items_center().cursor_pointer()
                .hover((s) => s.bg(t.hover))
                .on_click((_e, cx) => modal.sendReply(target.address, "Continue with this task.", { space: targetDisp.project, targetLabel: targetDisp.project }, cx))
                .child("Continue")
            )
            .child(
              h_flex().id("ws-q-sum").h(23).px(8).rounded(5).bg(t.raised).text_color(t.foreground).text_size(11).items_center().cursor_pointer()
                .hover((s) => s.bg(t.hover))
                .on_click((_e, cx) => modal.sendReply(target.address, "Summarize the current progress and anything that still needs confirmation.", { space: targetDisp.project, targetLabel: targetDisp.project }, cx))
                .child("Summarize Status")
            )
            .child(
              h_flex().id("ws-q-git").h(23).px(8).rounded(5).bg(t.raised).text_color(t.foreground).text_size(11).items_center().cursor_pointer()
                .hover((s) => s.bg(t.hover))
                .on_click((_e, cx) => modal.sendReply(target.address, "Check git status and summarize uncommitted changes.", { space: targetDisp.project, targetLabel: targetDisp.project }, cx))
                .child("Check Git Status")
            )
            .child(div().flex_1())
            .when(Boolean(coord && coord.address !== ag.address), (el) =>
              el.child(
                h_flex().id("ws-target-toggle").h(23).px(8).rounded(5).bg(t.surface).border_1().border_color(t.border)
                  .text_size(11).text_color(t.muted).items_center().cursor_pointer().hover((s) => s.text_color(t.foreground))
                  .on_click((_e, cx) => { modal.workerSendTarget = modal.workerSendTarget === "coord" ? "worker" : "coord"; cx.notify(); })
                  .child(`Target: ${maskProject(modal.workerSendTarget === "coord" ? coord.space_name : ag.space_name)}`)
              )
            )
        )
        .child(
          h_flex().gap(8).items_center()
            .child(Input.new(modal.replyInput).flex_1().h(34).px(10).rounded(7).border_1().border_color(t.input).bg(t.background).text_size(12.5).text_color(t.foreground))
            .child(
              h_flex().id("ws-send-btn").h(34).px(14).rounded(7).bg(t.solid).text_color(t.solid_foreground).text_size(12).font_semibold().items_center().cursor_pointer()
                .hover((s) => s.opacity(0.9))
                .on_click((_e, cx) => {
                  const txt = modal.replyInput.value().trim();
                  if (txt) modal.sendReply(target.address, txt, { space: targetDisp.project, targetLabel: `${targetDisp.project} (${targetDisp.label})` }, cx);
                })
                .child(modal.sending ? "Sending…" : `Send to ${targetDisp.project}`)
            )
        )
    );
}
