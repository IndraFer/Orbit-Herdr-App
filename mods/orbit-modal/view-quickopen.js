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

function scoreMatch(rel, query) {
  const q = query.toLowerCase();
  const r = rel.toLowerCase();
  const baseIdx = r.lastIndexOf("/");
  const base = baseIdx >= 0 ? r.slice(baseIdx + 1) : r;

  if (base === q) return 1000 - r.length;
  if (base.startsWith(q)) return 800 - r.length;
  const bPos = base.indexOf(q);
  if (bPos >= 0) return 600 - bPos * 2 - r.length;
  const rPos = r.indexOf(q);
  if (rPos >= 0) return 400 - rPos - r.length;

  // Subsequence fuzzy check
  let qi = 0;
  let streak = 0;
  let bonus = 0;
  for (let i = 0; i < r.length && qi < q.length; i++) {
    if (r[i] === q[qi]) {
      streak += 1;
      bonus += streak * 3;
      qi += 1;
    } else {
      streak = 0;
    }
  }
  if (qi < q.length) return -1;
  return 100 + bonus - r.length;
}

export function filterQuickOpenFiles(files, query, limit = 80) {
  const q = String(query ?? "").trim();
  const list = Array.isArray(files) ? files : [];
  if (!q) return list.slice(0, limit);
  const scored = [];
  for (const rel of list) {
    const s = scoreMatch(rel, q);
    if (s >= 0) scored.push({ rel, s });
  }
  scored.sort((a, b) => b.s - a.s || a.rel.localeCompare(b.rel));
  return scored.slice(0, limit).map((x) => x.rel);
}

export function openQuickOpenItem(modal, rel, split = false) {
  if (!rel) return;
  const loc = modal.quickOpenLoc ?? activeSpaceLocation();
  if (!loc.cwd) return;
  const full = joinPath(loc.cwd, rel);
  const name = rel.split("/").pop() || rel;
  modal.close();
  openInOrbitViewer(full, { on: loc.on, name, split });
}

export function renderQuickOpenView(modal, t, cx) {
  const privacy = isPrivacyMode();
  const loc = modal.quickOpenLoc ?? activeSpaceLocation();
  const shown = filterQuickOpenFiles(modal.quickOpenFiles, modal.quickOpenQuery, 80);

  if (modal.quickOpenIdx >= shown.length) modal.quickOpenIdx = Math.max(0, shown.length - 1);
  if (modal.quickOpenIdx < 0) modal.quickOpenIdx = 0;

  return v_flex().id("qo-root").flex_1().min_h(0).p(12).gap(10)
    .child(
      h_flex().gap(8).items_center().flex_none()
        .child(
          h_flex().flex_1().min_w(0).h(36).px(10).gap(8).rounded(8)
            .bg(t.surface).border_1().border_color(t.accent).items_center()
            .child(svg("mods/workspace-chrome/search.svg").size(14).text_color(t.muted).flex_none())
            .child(
              Input.new(modal.quickOpenInput).flex_1().min_w(0).h(30)
                .bg("transparent").text_size(13).text_color(t.foreground)
            )
        )
        .child(
          h_flex().id("qo-to-search").h(36).px(10).rounded(8).bg(t.raised).border_1().border_color(t.border)
            .text_size(11.5).font_medium().text_color(t.muted).items_center().cursor_pointer().flex_none()
            .hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => modal.switchView("search", cx))
            .child("Search Text")
        )
    )
    .child(
      h_flex().px(2).items_center().justify_between().text_size(10.5).text_color(t.dim).flex_none()
        .child(div().truncate().child(loc.cwd ? (privacy ? maskPath(loc.cwd) : loc.cwd) : "No active workspace folder"))
        .child(
          div().flex_none().child(
            modal.quickOpenLoading
              ? "Scanning files…"
              : `${shown.length}${modal.quickOpenFiles.length > shown.length ? ` of ${modal.quickOpenFiles.length}` : ""} files`
          )
        )
    )
    .child(
      v_flex().id("qo-list-scroll").flex_1().min_h(0).gap(3).overflow_y_scrollbar().mode("hover")
        .when(!modal.quickOpenLoading && shown.length === 0, (el) =>
          el.child(
            div().py(28).text_center().text_size(12).text_color(t.dim)
              .child(modal.quickOpenError || (modal.quickOpenQuery ? "No matching files." : "No files found in workspace."))
          )
        )
        .children(
          shown.map((rel, idx) => {
            const active = idx === modal.quickOpenIdx;
            const slash = rel.lastIndexOf("/");
            const rawBase = slash >= 0 ? rel.slice(slash + 1) : rel;
            const rawDir = slash >= 0 ? rel.slice(0, slash) : "";
            const shownBase = privacy ? maskFileName(rawBase) : rawBase;
            const shownDir = privacy ? (rawDir ? maskRelPath(rawDir) : "") : rawDir;
            return h_flex().id(`qo-row-${idx}`).h(32).px(9).gap(8).rounded(7).items_center().cursor_pointer()
              .when(active, (el) => el.bg(t.selected).border_1().border_color(t.accent))
              .when(!active, (el) => el.bg("transparent").border_1().border_color("transparent").hover((s) => s.bg(t.hover)))
              .on_hover((hovered, cx) => {
                if (hovered && modal.quickOpenIdx !== idx) {
                  modal.quickOpenIdx = idx;
                  cx.notify();
                }
              })
              .on_click(() => openQuickOpenItem(modal, rel, false))
              .child(svg("mods/workspace-chrome/file.svg").size(13).text_color(active ? t.accent : t.dim).flex_none())
              .child(div().text_size(12.5).font_semibold().text_color(t.foreground).flex_none().child(shownBase))
              .when(Boolean(shownDir), (el) =>
                el.child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(shownDir))
              )
              .when(!shownDir, (el) => el.child(div().flex_1()))
              .child(
                h_flex().id(`qo-split-${idx}`).h(20).px(6).rounded(4).bg(t.raised)
                  .text_size(10).text_color(t.muted).items_center().flex_none()
                  .hover((s) => s.bg(t.accent).text_color("#ffffff"))
                  .on_click((_e, cx) => {
                    cx.stop_propagation();
                    openQuickOpenItem(modal, rel, true);
                  })
                  .child("Split")
              );
          })
        )
    )
    .child(
      h_flex().pt(6).border_t(1).border_color(t.border).gap(12).items_center().text_size(10.5).text_color(t.dim).flex_none()
        .child("↑↓ navigate")
        .child("Enter open tab")
        .child("Split side-by-side")
        .child("Esc close")
    );
}
