import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Input } from "gpui-base";
import { shared } from "herdr";
import {
  findCoordinatorAgent,
  findSpaceAgentForPath,
  isPrivacyMode,
  joinPath,
  maskBranch,
  maskPath,
  maskProject,
  maskRemote,
  openExternalUrl,
  openInOrbitViewer,
  openOrLaunchRepo,
  providerBadge,
} from "./helpers.js";

function maskFilePath(rel) {
  if (!isPrivacyMode()) return rel;
  const parts = String(rel ?? "").split("/");
  const last = parts.pop() || "";
  const dot = last.lastIndexOf(".");
  const maskedLast = dot > 0 && dot < last.length - 1 ? `••••••${last.slice(dot)}` : "••••••";
  return parts.length > 0 ? `${parts.map(() => "•••").join("/")}/${maskedLast}` : maskedLast;
}

export function renderGitView(modal, t, cx) {
  const privacy = isPrivacyMode();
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
    modal.loadGitDetails(selected.path, cx);
  }

  const chip = (id, label) => {
    const active = modal.gitFilter === id;
    return h_flex().id(`gf-${id}`).h(23).px(8).rounded(6).items_center().cursor_pointer().text_size(11)
      .when(active, (el) => el.bg(t.selected).text_color(t.foreground).font_semibold())
      .when(!active, (el) => el.bg(t.raised).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)))
      .on_click((_e, cx) => { modal.gitFilter = id; cx.notify(); })
      .child(label);
  };

  const leftList = v_flex().w(330).flex_none().h_full().min_h(0).border_r(1).border_color(t.border).p(12).gap(8)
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
                modal.gitBranchOpen = false;
                modal.loadGitDetails(g.path, cx);
                cx.notify();
              })
              .child(
                h_flex().gap(6).items_center()
                  .child(svg("mods/workspace-chrome/git-branch.svg").size(13).text_color(t.muted).flex_none())
                  .child(div().flex_1().min_w(0).truncate().text_size(12.5).font_semibold().text_color(t.foreground).child(maskProject(g.name)))
                  .child(providerBadge(t, g.remote?.label))
              )
              .child(
                h_flex().gap(6).items_center().text_size(11)
                  .child(div().text_color(t.dim).truncate().child(maskBranch(g.branch)))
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
    const porcelain = modal.gitPorcelain[g.path] ?? null;
    const branches = modal.gitBranches[g.path] ?? [];
    const targetAgent = findSpaceAgentForPath(g.path) ?? findCoordinatorAgent();
    const busy = Boolean(modal.gitBusy);

    const fileEntries = porcelain ?? (g.files ?? []).map((f) => ({
      path: f.path,
      code: f.code,
      x: (f.code || " ")[0] ?? " ",
      y: (f.code || "  ")[1] ?? " ",
      staged: (f.code || " ")[0] !== " " && (f.code || " ")[0] !== "?",
      unstaged: (f.code || "  ")[1] !== " " || f.code === "??",
    }));

    const stagedCount = fileEntries.filter((f) => f.staged).length;
    const unstagedCount = fileEntries.filter((f) => f.unstaged).length;

    const actionBtn = (id, label, onClick, primary = false) =>
      h_flex().id(id).h(25).px(9).rounded(6).items_center().cursor_pointer().text_size(11).font_medium().flex_none()
        .when(primary, (el) => el.bg(t.solid).text_color(t.solid_foreground).hover((s) => s.opacity(0.9)))
        .when(!primary, (el) => el.bg(t.raised).text_color(t.foreground).border_1().border_color(t.border).hover((s) => s.bg(t.hover)))
        .when(!busy, (el) => el.on_click(onClick))
        .when(busy, (el) => el.opacity(0.55))
        .child(label);

    const statTile = (label, val, color) =>
      v_flex().flex_1().min_w(0).p(9).gap(2).rounded(8).bg(t.surface).border_1().border_color(t.border)
        .child(div().text_size(10).font_semibold().text_color(t.dim).child(label))
        .child(div().text_size(13.5).font_bold().text_color(color).truncate().child(String(val)));

    const renderFileRow = (f, idx) => {
      const viewKey = `${g.path}::${f.path}`;
      const viewed = Boolean(modal.gitViewed[viewKey]);
      const diffKey = `${g.path}::${f.path}`;
      const diffOpen = modal.gitOpenDiff === diffKey;
      const diffText = modal.gitFileDiffs[diffKey] ?? "";
      const codeColor = f.staged && !f.unstaged ? t.done : f.code === "??" ? t.accent : t.working;

      return v_flex().id(`gt-f-${idx}`).rounded(6)
        .when(idx > 0, (el) => el.border_t(1).border_color(t.border))
        .child(
          h_flex().py(5).px(4).gap(6).items_center().text_size(11.5)
            .child(
              h_flex().id(`gt-vw-${idx}`).size(17).rounded(4).items_center().justify_center().cursor_pointer().flex_none()
                .border_1().border_color(viewed ? t.done : t.input)
                .bg(viewed ? `${t.done}26` : "transparent")
                .text_size(10).font_bold().text_color(t.done)
                .tooltip(viewed ? "Mark as unviewed" : "Mark as viewed")
                .on_click((_e, cx) => {
                  modal.gitViewed[viewKey] = !viewed;
                  cx.notify();
                })
                .child(viewed ? "✓" : "")
            )
            .child(div().w(22).font_bold().text_size(10.5).text_color(codeColor).flex_none().child(f.code.trim() || "M"))
            .child(
              div().id(`gt-open-${idx}`).flex_1().min_w(0).truncate().cursor_pointer()
                .text_color(viewed ? t.dim : t.foreground)
                .hover((s) => s.text_color(t.accent))
                .tooltip("Open in Orbit Viewer")
                .on_click(() => {
                  const full = joinPath(g.path, f.path);
                  const base = f.path.split("/").pop() || f.path;
                  modal.close();
                  openInOrbitViewer(full, { on: null, name: base });
                })
                .child(maskFilePath(f.path))
            )
            .child(
              h_flex().id(`gt-df-${idx}`).h(20).px(6).rounded(4).items_center().cursor_pointer().text_size(10).flex_none()
                .bg(diffOpen ? t.selected : t.raised)
                .text_color(diffOpen ? t.accent : t.muted)
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                .on_click((_e, cx) => modal.toggleGitFileDiff(g.path, f.path, f.staged && !f.unstaged, cx))
                .child("Diff")
            )
            .when(f.unstaged, (el) =>
              el.child(
                h_flex().id(`gt-stg-${idx}`).h(20).px(6).rounded(4).bg(`${t.done}22`).text_color(t.done)
                  .text_size(10).font_semibold().items_center().cursor_pointer().flex_none()
                  .hover((s) => s.bg(`${t.done}40`))
                  .on_click((_e, cx) => modal.runGitAction(g.path, ["add", "--", f.path], `Staged ${f.path}`, cx))
                  .child("Stage")
              )
            )
            .when(f.staged, (el) =>
              el.child(
                h_flex().id(`gt-ustg-${idx}`).h(20).px(6).rounded(4).bg(`${t.working}22`).text_color(t.working)
                  .text_size(10).font_semibold().items_center().cursor_pointer().flex_none()
                  .hover((s) => s.bg(`${t.working}40`))
                  .on_click((_e, cx) => modal.runGitAction(g.path, ["reset", "HEAD", "--", f.path], `Unstaged ${f.path}`, cx))
                  .child("Unstage")
              )
            )
        )
        .when(diffOpen, (el) =>
          el.child(
            div().mx(4).mb(6).p(8).rounded(6).bg(t.background).border_1().border_color(t.border)
              .text_size(10.5).line_height("15px").text_color(privacy ? t.dim : t.muted)
              .child(privacy ? "[Diff hidden in Privacy Mode]" : (diffText || "Loading diff…"))
          )
        );
    };

    detail = v_flex().flex_1().min_w(0).h_full().min_h(0)
      .child(
        v_flex().id("git-detail-scroll").flex_1().min_h(0).p(16).gap(12).overflow_y_scrollbar().mode("hover")
          .child(
            h_flex().gap(6).items_center().flex_wrap()
              .child(providerBadge(t, g.remote?.label))
              .child(div().text_size(11.5).text_color(t.dim).truncate().child(maskRemote(g.remote, g.path)))
              .child(div().flex_1())
              .child(actionBtn("gd-fetch", "Fetch", (_e, cx) => modal.runGitAction(g.path, ["fetch"], `Fetched ${maskProject(g.name)}`, cx)))
              .child(actionBtn("gd-pull", "Pull", (_e, cx) => modal.runGitAction(g.path, ["pull"], `Pulled ${maskProject(g.name)}`, cx)))
              .child(actionBtn("gd-push", "Push", (_e, cx) => modal.runGitAction(g.path, ["push"], `Pushed ${maskProject(g.name)}`, cx)))
              .child(actionBtn("gd-branches", modal.gitBranchOpen ? "Branches ▴" : "Branches ▾", (_e, cx) => {
                modal.gitBranchOpen = !modal.gitBranchOpen;
                if (modal.gitBranchOpen) modal.loadGitBranches(g.path, cx);
                cx.notify();
              }))
              .child(actionBtn("gd-open", "Open Space", () => { modal.close(); openOrLaunchRepo(g, false); }, true))
              .child(actionBtn("gd-diff", "Changes", () => { modal.close(); openOrLaunchRepo(g, true); }))
          )
          .when(Boolean(modal.gitBranchOpen), (el) =>
            el.child(
              h_flex().p(8).gap(6).flex_wrap().rounded(8).bg(t.surface).border_1().border_color(t.border).items_center()
                .child(div().text_size(10.5).font_bold().text_color(t.dim).mr(4).child("SWITCH BRANCH:"))
                .when(branches.length === 0, (b) => b.child(div().text_size(11).text_color(t.dim).child("Loading local branches…")))
                .children(
                  branches.map((br, bi) => {
                    const isCur = br === g.branch;
                    return h_flex().id(`gd-br-${bi}`).h(22).px(8).rounded(5).items_center().cursor_pointer().text_size(11)
                      .when(isCur, (b) => b.bg(t.selected).border_1().border_color(t.accent).text_color(t.accent).font_semibold())
                      .when(!isCur, (b) => b.bg(t.raised).text_color(t.foreground).hover((s) => s.bg(t.hover)))
                      .when(!isCur && !busy, (b) => b.on_click((_e, cx) => {
                        modal.gitBranchOpen = false;
                        modal.runGitAction(g.path, ["checkout", br], `Switched to ${maskBranch(br)}`, cx);
                      }))
                      .child(maskBranch(br));
                  })
                )
            )
          )
          .child(div().text_size(16.5).font_bold().text_color(t.foreground).child(maskProject(g.name)))
          .child(
            h_flex().gap(8)
              .child(statTile("BRANCH", maskBranch(g.branch), t.foreground))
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
                    g.prs.map((pr, pi) =>
                      h_flex().id(`gd-pr-${pi}`).p(10).gap(8).rounded(8).bg(t.surface).border_1().border_color(t.border).items_center()
                        .when(Boolean(pr.url), (r) => r.cursor_pointer().hover((s) => s.border_color(t.accent)).on_click((_e, cx) => openExternalUrl(pr.url, cx)))
                        .child(providerBadge(t, pr.provider))
                        .child(div().text_size(12).font_bold().text_color(t.accent).flex_none().child(`#${pr.number}`))
                        .child(
                          v_flex().flex_1().min_w(0).gap(2)
                            .child(div().text_size(12.5).font_semibold().text_color(t.foreground).truncate().child(privacy ? `Pull Request #${pr.number}` : pr.title))
                            .child(div().text_size(10.5).text_color(t.dim).truncate().child([pr.branch ? maskBranch(pr.branch) : "", privacy ? "" : pr.author, pr.draft ? "Draft" : pr.review].filter(Boolean).join(" · ")))
                        )
                        .when(Boolean(pr.url), (r) => r.child(div().text_size(10.5).text_color(t.dim).flex_none().child("↗")))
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
                    g.issues.map((it, ii) =>
                      h_flex().id(`gd-iss-${ii}`).p(10).gap(8).rounded(8).bg(t.surface).border_1().border_color(t.border).items_center()
                        .when(Boolean(it.url), (r) => r.cursor_pointer().hover((s) => s.border_color(t.accent)).on_click((_e, cx) => openExternalUrl(it.url, cx)))
                        .child(providerBadge(t, it.provider))
                        .child(div().text_size(12).font_bold().text_color(t.accent).flex_none().child(`#${it.number}`))
                        .child(
                          v_flex().flex_1().min_w(0).gap(2)
                            .child(div().text_size(12.5).font_semibold().text_color(t.foreground).truncate().child(privacy ? `Issue #${it.number}` : it.title))
                            .child(div().text_size(10.5).text_color(t.dim).truncate().child([privacy ? "" : it.author, ...(it.labels ?? [])].filter(Boolean).join(" · ")))
                        )
                        .when(Boolean(it.url), (r) => r.child(div().text_size(10.5).text_color(t.dim).flex_none().child("↗")))
                    )
                  )
                )
              )
          )
          .child(
            v_flex().gap(6)
              .child(
                h_flex().items_center().justify_between().gap(8)
                  .child(div().text_size(10.5).font_bold().text_color(t.dim).child(`03 / WORKING TREE (${fileEntries.length}${stagedCount ? ` · ${stagedCount} staged` : ""})`))
                  .when(fileEntries.length > 0, (el) =>
                    el.child(
                      h_flex().gap(5).items_center()
                        .when(unstagedCount > 0, (b) => b.child(actionBtn("gd-stage-all", "Stage All", (_e, cx) => modal.runGitAction(g.path, ["add", "-A"], "Staged all changes", cx))))
                        .when(stagedCount > 0, (b) => b.child(actionBtn("gd-unstage-all", "Unstage All", (_e, cx) => modal.runGitAction(g.path, ["reset"], "Unstaged all changes", cx))))
                    )
                  )
              )
              .when(fileEntries.length === 0, (el) =>
                el.child(div().p(10).rounded(8).bg(t.surface).border_1().border_color(t.border).text_size(11.5).text_color(t.done).child("Working tree is clean."))
              )
              .when(fileEntries.length > 0, (el) =>
                el.child(
                  v_flex().p(8).gap(2).rounded(8).bg(t.surface).border_1().border_color(t.border)
                    .children(fileEntries.map(renderFileRow))
                    .when(Boolean(diffStat) && !privacy, (d) =>
                      d.child(div().pt(6).mt(4).px(4).border_t(1).border_color(t.border).text_size(10.5).line_height("14px").text_color(t.dim).child(diffStat))
                    )
                )
              )
              // Quick Commit composer
              .when(stagedCount > 0, (el) =>
                el.child(
                  h_flex().gap(8).pt(2).items_center()
                    .child(
                      Input.new(modal.gitCommitInput).flex_1().h(32).px(10).rounded(7)
                        .border_1().border_color(t.input).bg(t.background).text_size(12).text_color(t.foreground)
                    )
                    .child(
                      actionBtn("gd-commit", busy ? "Working…" : `Commit (${stagedCount})`, (_e, cx) => {
                        const msg = modal.gitCommitInput.value().trim();
                        if (!msg) {
                          modal.banner = { ok: false, text: "Enter a commit message first." };
                          cx.notify();
                          return;
                        }
                        modal.runGitAction(g.path, ["commit", "-m", msg], `Committed: ${msg}`, cx, () => {
                          modal.gitCommitInput.set_value("");
                        });
                      }, true)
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
                        .child(div().flex_1().min_w(0).truncate().text_color(privacy ? t.dim : t.foreground).child(privacy ? "[Commit message hidden]" : c.subject))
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
