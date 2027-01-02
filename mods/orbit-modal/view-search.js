import { div, svg } from "gpui-kit";
import { Input, h_flex, v_flex } from "gpui-base";
import {
  activeSpaceLocation,
  isPrivacyMode,
  joinPath,
  maskPath,
  openInOrbitViewer,
} from "./helpers.js";

function maskFileName(name) {
  const raw = String(name ?? "");
  const dot = raw.lastIndexOf(".");
  if (dot > 0 && dot < raw.length - 1) return `••••••${raw.slice(dot)}`;
  return "••••••";
}

function maskRelPath(rel) {
  const parts = String(rel ?? "").split("/");
  const last = parts.pop() || "";
  if (parts.length === 0) return maskFileName(last);
  return `${parts.map(() => "•••").join("/")}/${maskFileName(last)}`;
}

export function renderSearchView(modal, t, cx) {
  const privacy = isPrivacyMode();
  const loc = modal.searchLoc ?? activeSpaceLocation();
  const groups = modal.searchGroups ?? [];
  const totalMatches = modal.searchMatchCount ?? 0;

  return v_flex().id("search-root").flex_1().min_h(0).p(14).gap(10)
    .child(
      h_flex().gap(8).items_center().flex_none()
        .child(
          h_flex().flex_1().min_w(0).h(34).px(10).gap(8).rounded(8)
            .bg(t.surface).border_1().border_color(t.input).items_center()
            .child(svg("mods/workspace-chrome/search.svg").size(13).text_color(t.muted).flex_none())
            .child(
              Input.new(modal.searchInput).flex_1().min_w(0).h(28)
                .bg("transparent").text_size(12.5).text_color(t.foreground)
            )
        )
        .child(
          h_flex().w(160).flex_none().h(34).px(9).rounded(8)
            .bg(t.surface).border_1().border_color(t.input).items_center()
            .child(
              Input.new(modal.searchGlobInput).flex_1().min_w(0).h(28)
                .bg("transparent").text_size(11.5).text_color(t.foreground)
            )
        )
        .child(
          h_flex().id("srch-case").h(34).px(9).rounded(8).items_center().cursor_pointer().flex_none()
            .text_size(12).font_bold().border_1()
            .when(Boolean(modal.searchCaseSensitive), (el) => el.bg(t.selected).border_color(t.accent).text_color(t.accent))
            .when(!modal.searchCaseSensitive, (el) => el.bg(t.raised).border_color(t.border).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)))
            .tooltip("Toggle case-sensitive search")
            .on_click((_e, cx) => {
              modal.searchCaseSensitive = !modal.searchCaseSensitive;
              modal.runProjectSearch(cx);
            })
            .child("Aa")
        )
        .child(
          h_flex().id("srch-run").h(34).px(12).rounded(8).bg(t.solid).text_color(t.solid_foreground)
            .text_size(12).font_semibold().items_center().cursor_pointer().flex_none()
            .on_click((_e, cx) => modal.runProjectSearch(cx))
            .child(modal.searchLoading ? "…" : "Search")
        )
    )
    .child(
      h_flex().px(2).items_center().justify_between().text_size(10.5).text_color(t.dim).flex_none()
        .child(div().truncate().child(loc.cwd ? (privacy ? maskPath(loc.cwd) : loc.cwd) : "No active workspace folder"))
        .child(
          div().flex_none().child(
            modal.searchLoading
              ? "Searching…"
              : totalMatches > 0
                ? `${totalMatches}${totalMatches >= 200 ? "+" : ""} matches in ${groups.length} files`
                : modal.searchQuery ? "No matches found" : "Type a query and press Enter"
          )
        )
    )
    .when(Boolean(modal.searchError), (el) =>
      el.child(div().px(10).py(6).rounded(6).bg(`${t.blocked}1a`).border_1().border_color(`${t.blocked}44`).text_size(11.5).text_color(t.blocked).child(modal.searchError))
    )
    .child(
      v_flex().id("srch-results-scroll").flex_1().min_h(0).gap(8).overflow_y_scrollbar().mode("hover")
        .when(!modal.searchLoading && groups.length === 0 && !modal.searchError, (el) =>
          el.child(
            v_flex().py(36).items_center().gap(4)
              .child(div().text_size(13).font_semibold().text_color(t.muted).child(modal.searchQuery ? "No results" : "Search across workspace files"))
              .child(div().text_size(11.5).text_color(t.dim).child("Uses ripgrep (rg) with grep fallback · optional glob e.g. *.js, *.py"))
          )
        )
        .children(
          groups.map((grp, gi) => {
            const fileLabel = privacy ? maskRelPath(grp.rel) : grp.rel;
            const fullPath = joinPath(loc.cwd, grp.rel);
            const baseName = grp.rel.split("/").pop() || grp.rel;
            return v_flex().id(`srch-grp-${gi}`).rounded(8).bg(t.surface).border_1().border_color(t.border).overflow_hidden()
              .child(
                h_flex().px(10).py(6).gap(7).items_center().bg(t.chrome).border_b(1).border_color(t.border)
                  .child(svg("mods/workspace-chrome/file.svg").size(12).text_color(t.accent).flex_none())
                  .child(div().flex_1().min_w(0).truncate().text_size(11.5).font_semibold().text_color(t.foreground).child(fileLabel))
                  .child(div().px(5).py(1).rounded(4).bg(t.raised).text_size(10).text_color(t.dim).flex_none().child(String(grp.matches.length)))
              )
              .children(
                grp.matches.map((m, mi) =>
                  h_flex().id(`srch-m-${gi}-${mi}`).px(10).py(5).gap(8).items_center().cursor_pointer()
                    .when(mi > 0, (el) => el.border_t(1).border_color(t.border))
                    .hover((s) => s.bg(t.hover))
                    .on_click(() => {
                      modal.close();
                      openInOrbitViewer(fullPath, { on: loc.on, name: baseName, line: m.line, split: false });
                    })
                    .child(div().w(36).flex_none().text_right().text_size(10.5).font_semibold().text_color(t.accent).child(`:${m.line}`))
                    .child(
                      div().flex_1().min_w(0).truncate().text_size(11.5)
                        .text_color(privacy ? t.dim : t.foreground)
                        .child(privacy ? "[Hidden in Privacy Mode]" : m.text)
                    )
                    .child(
                      h_flex().id(`srch-split-${gi}-${mi}`).h(19).px(6).rounded(4).bg(t.raised)
                        .text_size(10).text_color(t.muted).items_center().flex_none()
                        .hover((s) => s.bg(t.accent).text_color("#ffffff"))
                        .on_click((_e, cx) => {
                          cx.stop_propagation();
                          modal.close();
                          openInOrbitViewer(fullPath, { on: loc.on, name: baseName, line: m.line, split: true });
                        })
                        .child("Split")
                    )
                )
              );
          })
        )
    );
}
