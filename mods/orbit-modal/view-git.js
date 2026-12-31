import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Input } from "gpui-base";
import { shared } from "herdr";
import { findCoordinatorAgent, findSpaceAgentForPath, openOrLaunchRepo, providerBadge } from "./helpers.js";

export function renderGitView(modal, t, cx) {
  const gitMap = shared("orbit.git.map") ?? {};
  const allRepos = Object.values(gitMap).sort((a, b) =>
    Number(b.needsAttention) - Number(a.needsAttention)
    || (b.prs?.length ?? 0) - (a.prs?.length ?? 0)
    || b.dirty - a.dirty
    || a.name.localeCompare(b.name)
  );

  const dirtyCount = allRepos.filter((g) => g.dirty > 0).length;
  const syncCount = allRepos.filter((g) => g.ahead > 0 || g.behind > 0).length;
  const prCount = allRepos.reduce((s, g) => s + (g.prs?.length ?? 0), 0);
  const issueCount = allRepos.reduce((s, g) => s + (g.issues?.length ?? 0), 0);

  const query = (modal.gitSearchText ?? "").trim().toLowerCase();
  const filtered = allRepos.filter((g) => {
    if (modal.gitFilter === "dirty" && g.dirty === 0) return false;
    if (modal.gitFilter === "sync" && g.ahead === 0 && g.behind === 0) return false;
    if (modal.gitFilter === "prs" && !(g.prs?.length > 0)) return false;
    if (modal.gitFilter === "issues" && !(g.issues?.length > 0)) return false;
    if (query && !g.name.toLowerCase().includes(query) && !g.branch.toLowerCase().includes(query) && !(g.remote?.label || "").toLowerCase().includes(query)) return false;
    return true;
  });

  const selected = filtered.find((g) => g.path === modal.selectedGitPath) ?? filtered[0] ?? null;
  if (selected && modal.selectedGitPath !== selected.path) {
    modal.selectedGitPath = selected.path;
    modal.loadGitDiffStat(selected.path, cx);
  }

  const chip = (id, label) => {
    const active = modal.gitFilter === id;
    return h_flex().id(`gf-${id}`).h(23).px(8).rounded(6).items_center().cursor_pointer().text_size(11)
      .when(active, (el) => el.bg(t.selected).text_color(t.foreground).font_semibold())
      .when(!active, (el) => el.bg(t.raised).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)))
      .on_click((_e, cx) => { modal.gitFilter = id; cx.notify(); })
      .child(label);
  };

  const leftList = v_flex().w(340).flex_none().h_full().min_h(0).border_r(1).border_color(t.border).p(12).gap(8)
    .child(
      h_flex().gap(4).flex_wrap().flex_none()
        .child(chip("all", `All ${allRepos.length}`))
        .child(chip("dirty", `Dirty ${dirtyCount}`))
        .child(chip("sync", `Sync ${syncCount}`))
        .child(chip("prs", `PRs ${prCount}`))
        .child(chip("issues", `Issues ${issueCount}`))
    )
    .child(
      Input.new(modal.gitSearchInput).h(30).px(9).rounded(7).border_1().border_color(t.input).bg(t.background).text_size(12).text_color(t.foreground)
    )
    .child(
      v_flex().id("git-list-scroll").flex_1().min_h(0).gap(6).overflow_y_scrollbar().mode("hover")
        .when(filtered.length === 0, (el) =>
          el.child(div().py(24).text_center().text_size(12).text_color(t.dim).child("No matching repositories."))
        )
        .children(
          filtered.map((g) => {
            const isSel = selected?.path === g.path;
            return v_flex().id(`git-row-${g.path}`).p(9).gap(4).rounded(8).cursor_pointer()
              .bg(isSel ? t.selected : t.surface)
              .border_1().border_color(isSel ? t.accent : t.border)
              .hover((s) => s.border_color(t.accent))
              .on_click((_e, cx) => {
                modal.selectedGitPath = g.path;
                modal.loadGitDiffStat(g.path, cx);
                cx.notify();
              })
              .child(
                h_flex().gap(6).items_center()
                  .child(svg("mods/workspace-chrome/git-branch.svg").size(13).text_color(t.muted).flex_none())
                  .child(div().flex_1().min_w(0).truncate().text_size(12.5).font_semibold().text_color(t.foreground).child(g.name))
                  .child(providerBadge(t, g.remote?.label))
              )
              .child(
                h_flex().gap(6).items_center().text_size(11)
                  .child(div().text_color(t.dim).truncate().child(g.branch))
                  .when(g.dirty > 0, (el) => el.child(div().text_color(t.working).font_medium().child(`*${g.dirty}`)))
                  .when(g.ahead > 0, (el) => el.child(div().text_color(t.done).font_medium().child(`↑${g.ahead}`)))
                  .when(g.behind > 0, (el) => el.child(div().text_color(t.blocked).font_medium().child(`↓${g.behind}`)))
                  .when(g.prs?.length > 0, (el) => el.child(div().text_color(t.accent).font_semibold().child(`${g.prs.length} PR`)))
                  .when(g.issues?.length > 0, (el) => el.child(div().text_color(t.accent).child(`${g.issues.length} iss`)))
              );
          })
        )
    );

  let detail;
  if (!selected) {
    detail = v_flex().flex_1().h_full().items_center().justify_center()
      .child(div().text_size(13).text_color(t.dim).child("Select a repository on the left."));
  } else {
    const g = selected;
    const diffStat = modal.gitDiffStats[g.path] ?? "";
    const targetAgent = findSpaceAgentForPath(g.path) ?? findCoordinatorAgent();

    const statTile = (label, val, color) =>
      v_flex().flex_1().min_w(0).p(9).gap(2).rounded(8).bg(t.surface).border_1().border_color(t.border)
        .child(div().text_size(10).font_semibold().text_color(t.dim).child(label))
        .child(div().text_size(14).font_bold().text_color(color).truncate().child(String(val)));

    detail = v_flex().flex_1().min_w(0).h_full().min_h(0)
      .child(
        v_flex().id("git-detail-scroll").flex_1().min_h(0).p(18).gap(14).overflow_y_scrollbar().mode("hover")
          .child(
            h_flex().gap(8).items_center()
              .child(providerBadge(t, g.remote?.label))
              .child(div().text_size(11.5).text_color(t.dim).truncate().child(g.remote?.host ? `${g.remote.host}/${g.remote.owner || ""}/${g.remote.repo || ""}` : g.path))
              .child(div().flex_1())
              .child(
                h_flex().id("gd-open").h(26).px(10).rounded(6).bg(t.solid).text_color(t.solid_foreground).text_size(11.5).font_medium().items_center().cursor_pointer()
                  .on_click(() => { modal.close(); openOrLaunchRepo(g, false); })
                  .child("Open Space")
              )
              .child(
                h_flex().id("gd-diff").h(26).px(10).rounded(6).bg(t.raised).text_color(t.foreground).text_size(11.5).items_center().cursor_pointer()
                  .hover((s) => s.bg(t.hover))
                  .on_click(() => { modal.close(); openOrLaunchRepo(g, true); })
                  .child("Open Changes")
              )
          )
          .child(div().text_size(17).font_bold().text_color(t.foreground).child(g.name))
          .child(
            h_flex().gap(8)
              .child(statTile("BRANCH", g.branch, t.foreground))
              .child(statTile("MODIFIED", g.added || g.deleted ? `${g.dirty} (+${g.added} -${g.deleted})` : g.dirty, g.dirty > 0 ? t.working : t.done))
              .child(statTile("SYNC", `↑${g.ahead}  ↓${g.behind}`, g.behind > 0 ? t.blocked : g.ahead > 0 ? t.done : t.dim))
              .child(statTile("PR / ISSUES", `${g.prs?.length ?? 0} / ${g.issues?.length ?? 0}`, (g.prs?.length || g.issues?.length) ? t.accent : t.dim))
          )
          .child(
            v_flex().gap(6)
              .child(div().text_size(10.5).font_bold().text_color(t.dim).child("01 / PULL REQUESTS"))
              .when(!(g.prs?.length > 0), (el) =>
                el.child(div().p(10).rounded(8).bg(t.surface).border_1().border_color(t.border).text_size(11.5).text_color(t.dim)
                  .child(g.remote?.provider === "local" ? "Local repository (no GitHub / Forgejo / Gitea remote configured)." : `No open pull requests detected on ${g.remote?.label}.`))
              )
              .when(g.prs?.length > 0, (el) =>
                el.child(
                  v_flex().gap(5).children(
                    g.prs.map((pr) =>
                      h_flex().p(10).gap(8).rounded(8).bg(t.surface).border_1().border_color(t.border).items_center()
                        .child(providerBadge(t, pr.provider))
                        .child(div().text_size(12).font_bold().text_color(t.accent).flex_none().child(`#${pr.number}`))
                        .child(
                          v_flex().flex_1().min_w(0).gap(2)
                            .child(div().text_size(12.5).font_semibold().text_color(t.foreground).truncate().child(pr.title))
                            .child(div().text_size(10.5).text_color(t.dim).truncate().child([pr.branch, pr.author, pr.draft ? "Draft" : pr.review].filter(Boolean).join(" · ")))
                        )
                    )
                  )
                )
              )
          )
          .child(
            v_flex().gap(6)
              .child(div().text_size(10.5).font_bold().text_color(t.dim).child(`02 / ISSUES (${g.issues?.length ?? 0})`))
              .when(!(g.issues?.length > 0), (el) =>
                el.child(div().p(10).rounded(8).bg(t.surface).border_1().border_color(t.border).text_size(11.5).text_color(t.dim)
                  .child(g.remote?.provider === "local" ? "Local repository (not connected to GitHub / Forgejo / Gitea)." : `No open issues on ${g.remote?.label}.`))
              )
              .when(g.issues?.length > 0, (el) =>
                el.child(
                  v_flex().gap(5).children(
                    g.issues.map((it) =>
                      h_flex().p(10).gap(8).rounded(8).bg(t.surface).border_1().border_color(t.border).items_center()
                        .child(providerBadge(t, it.provider))
                        .child(div().text_size(12).font_bold().text_color(t.accent).flex_none().child(`#${it.number}`))
                        .child(
                          v_flex().flex_1().min_w(0).gap(2)
                            .child(div().text_size(12.5).font_semibold().text_color(t.foreground).truncate().child(it.title))
                            .child(div().text_size(10.5).text_color(t.dim).truncate().child([it.author, ...(it.labels ?? [])].filter(Boolean).join(" · ")))
                        )
                    )
                  )
                )
              )
          )
          .child(
            v_flex().gap(6)
              .child(div().text_size(10.5).font_bold().text_color(t.dim).child(`03 / WORKING TREE (${g.dirty})`))
              .when(g.dirty === 0, (el) =>
                el.child(div().p(10).rounded(8).bg(t.surface).border_1().border_color(t.border).text_size(11.5).text_color(t.done).child("Working tree is clean."))
              )
              .when(g.dirty > 0, (el) =>
                el.child(
                  v_flex().p(10).gap(4).rounded(8).bg(t.surface).border_1().border_color(t.border)
                    .children(
                      g.files.map((f) =>
                        h_flex().gap(8).text_size(12)
                          .child(div().w(20).font_bold().text_color(t.working).flex_none().child(f.code))
                          .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(f.path))
                      )
                    )
                    .when(Boolean(diffStat), (d) =>
                      d.child(div().pt(6).mt(4).border_t(1).border_color(t.border).text_size(11).line_height("15px").text_color(t.dim).child(diffStat))
                    )
                )
              )
          )
          .when(g.commits?.length > 0, (el) =>
            el.child(
              v_flex().gap(6)
                .child(div().text_size(10.5).font_bold().text_color(t.dim).child("04 / RECENT COMMITS"))
                .child(
                  v_flex().p(10).gap(5).rounded(8).bg(t.surface).border_1().border_color(t.border).children(
                    g.commits.map((c) =>
                      h_flex().gap(8).text_size(11.5).items_center()
                        .child(div().text_color(t.accent).font_medium().flex_none().child(c.hash))
                        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(c.subject))
                        .child(div().text_size(10.5).text_color(t.dim).flex_none().child(c.when))
                    )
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
              h_flex().id("gd-send-btn").h(34).px(14).rounded(7).bg(t.solid).text_color(t.solid_foreground).text_size(12).font_semibold().items_center().cursor_pointer()
                .on_click((_e, cx) => {
                  const txt = modal.replyInput.value().trim();
                  if (txt) modal.sendReply(targetAgent.address, `[${g.name} (${g.branch})] ${txt}`, { space: g.name, targetLabel: targetAgent.space_name }, cx);
                })
                .child(`Send to ${targetAgent.space_name}`)
            )
        )
      );
  }

  return h_flex().flex_1().min_h(0).items_stretch()
    .child(leftList)
    .child(detail);
}
