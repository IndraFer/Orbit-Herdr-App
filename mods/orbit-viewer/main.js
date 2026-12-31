import { View, div, svg } from "gpui-kit";
import { Editor, EditorState, TextView, h_flex, v_flex } from "gpui-base";
import { checking, props, readTextFile, settings, theme, watchFolder } from "herdr";

const LANG = {
  ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", cjs: "js",
  toml: "yaml", jsonc: "json", svelte: "html", vue: "html",
  md: "markdown", mdx: "markdown", markdown: "markdown",
  sh: "bash", zsh: "bash",
};

function isMarkdownFile(filePath) {
  return /\.(md|mdx|markdown)$/i.test(filePath ?? "");
}

function fileExt(filePath) {
  const base = (filePath ?? "").split(/[\\/]/).pop() || "";
  const idx = base.lastIndexOf(".");
  return idx > 0 ? base.slice(idx + 1).toLowerCase() : "txt";
}

function parentDir(filePath) {
  const norm = (filePath ?? "").replace(/\/+$/, "");
  const idx = norm.lastIndexOf("/");
  return idx > 0 ? norm.slice(0, idx) : "";
}

export default class OrbitViewer extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.file = p.file ?? "";
    this.on = p.on ?? null;
    this.name = p.name || this.file.split(/[\\/]/).pop() || "File";
    this.isMd = isMarkdownFile(this.file);
    this.mode = this.isMd ? "preview" : "source";
    this.wrap = true;
    this.text = null;
    this.error = null;
    this.loading = false;
    this.copied = false;
    this.editor = null;
    this.watcher = null;

    if (checking() || !this.file) return;
    this.load(cx);
    this.startWatch(cx);
  }

  close() {
    this.watcher?.cancel?.();
    this.editor?.release?.();
  }

  startWatch(cx) {
    if (this.on) return;
    const dir = parentDir(this.file);
    if (!dir) return;
    cx.spawn(async (cx) => {
      try {
        for (;;) {
          this.watcher = watchFolder(dir);
          const changed = await this.watcher;
          if (!changed || !changed.length) break;
          if (changed.some((p) => p === this.file || p.endsWith(`/${this.name}`) || p === dir)) {
            this.load(cx);
          }
        }
      } catch {}
    });
  }

  buildEditor(text) {
    this.editor?.release?.();
    this.editor = null;
    if (text === null) return;
    const t = theme();
    const ext = fileExt(this.file);
    const lang = LANG[ext] ?? ext;
    const syntax = lang === "markdown"
      ? {
          heading: t.accent,
          strong: t.foreground,
          emphasis: t.ansi5,
          code: t.ansi2,
          quote: t.dim,
          list: t.ansi3,
          link: t.ansi4,
        }
      : {
          keyword: t.ansi5,
          string: t.ansi2,
          comment: t.dim,
          function: t.ansi4,
          type: t.ansi3,
          number: t.ansi1,
          constant: t.ansi6,
        };
    const truncated = text.length > 500000 ? `${text.slice(0, 500000)}\n\n… (file truncated at 500 KB)` : text;
    this.editor = EditorState.new({
      language: lang,
      value: truncated,
      readonly: true,
      font_family: settings().font_family,
      syntax,
    });
    if (this.editor.set_soft_wrap) {
      try { this.editor.set_soft_wrap(this.wrap); } catch {}
    }
  }

  load(cx) {
    if (this.loading || !this.file) return;
    this.loading = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const raw = await readTextFile(this.file, { on: this.on });
        if (raw === null) {
          this.text = null;
          this.error = "File not found or no longer available.";
          this.editor?.release?.();
          this.editor = null;
        } else if (raw.includes("\0")) {
          this.text = null;
          this.error = "Binary file — text preview is not available.";
          this.editor?.release?.();
          this.editor = null;
        } else {
          this.text = raw;
          this.error = null;
          this.buildEditor(raw);
        }
      } catch (e) {
        this.error = `Cannot read file: ${String(e?.message ?? e)}`;
      } finally {
        this.loading = false;
        cx.notify();
      }
    });
  }

  toggleWrap(cx) {
    this.wrap = !this.wrap;
    if (this.editor?.set_soft_wrap) {
      try { this.editor.set_soft_wrap(this.wrap); } catch {}
    }
    cx.notify();
  }

  render(cx) {
    const t = theme();
    const s = settings();
    const ext = fileExt(this.file);
    const linesCount = this.text ? this.text.split("\n").length : 0;

    return v_flex().id("orbit-viewer-root").size_full().min_h(0).bg(t.background).text_color(t.foreground)
      .child(
        h_flex().h(38).px(14).gap(8).flex_none().items_center().bg(t.chrome).border_b(1).border_color(t.border)
          .child(svg(this.isMd ? "mods/workspace-chrome/file-text.svg" : "mods/files/file.svg").size(14).text_color(this.isMd ? "#8b5cf6" : t.accent).flex_none())
          .child(div().text_size(12.5).font_semibold().text_color(t.foreground).flex_none().child(this.name))
          .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).tooltip(this.file).child(this.file))
          .when(linesCount > 0, (el) => el.child(div().text_size(10.5).text_color(t.dim).flex_none().child(`${linesCount} lines`)))
          .when(this.isMd, (el) =>
            el.child(
              h_flex().h(24).p(2).gap(2).rounded(6).bg(t.raised).items_center().flex_none()
                .child(
                  h_flex().id("ov-preview").h(20).px(8).rounded(4).items_center().cursor_pointer().text_size(11)
                    .when(this.mode === "preview", (d) => d.bg(t.selected).text_color(t.foreground).font_semibold())
                    .when(this.mode !== "preview", (d) => d.text_color(t.muted).hover((st) => st.bg(t.hover).text_color(t.foreground)))
                    .on_click((_e, cx) => { this.mode = "preview"; cx.notify(); })
                    .child("Preview")
                )
                .child(
                  h_flex().id("ov-source").h(20).px(8).rounded(4).items_center().cursor_pointer().text_size(11)
                    .when(this.mode === "source", (d) => d.bg(t.selected).text_color(t.foreground).font_semibold())
                    .when(this.mode !== "source", (d) => d.text_color(t.muted).hover((st) => st.bg(t.hover).text_color(t.foreground)))
                    .on_click((_e, cx) => { this.mode = "source"; cx.notify(); })
                    .child("Source")
                )
            )
          )
          .when(this.mode === "source", (el) =>
            el.child(
              h_flex().id("ov-wrap").h(24).px(7).rounded(5).items_center().cursor_pointer().text_size(11)
                .bg(this.wrap ? t.selected : t.raised)
                .text_color(this.wrap ? t.foreground : t.muted)
                .hover((st) => st.bg(t.hover))
                .tooltip("Toggle soft wrap")
                .on_click((_e, cx) => this.toggleWrap(cx))
                .child("Wrap")
            )
          )
          .child(
            h_flex().id("ov-copy").h(24).px(7).rounded(5).bg(t.raised).text_color(t.muted).text_size(11).items_center().cursor_pointer()
              .hover((st) => st.bg(t.hover).text_color(t.foreground)).tooltip("Copy full file path")
              .on_click((_e, cx) => {
                cx.write_to_clipboard(this.file);
                this.copied = true;
                cx.notify();
                cx.timer.after(2000, (cx) => { this.copied = false; cx.notify(); });
              })
              .child(this.copied ? "Copied" : "Copy Path")
          )
          .child(
            h_flex().id("ov-reload").h(24).px(7).rounded(5).bg(t.raised).text_color(t.muted).text_size(11.5).items_center().cursor_pointer()
              .hover((st) => st.bg(t.hover).text_color(t.foreground)).tooltip("Reload file")
              .on_click((_e, cx) => this.load(cx))
              .child("↻")
          )
      )
      .when(Boolean(this.error), (el) =>
        el.child(
          v_flex().flex_1().items_center().justify_center().p(24).gap(6)
            .child(div().text_size(14).font_semibold().text_color(t.muted).child(this.name))
            .child(div().text_size(12).text_color(t.dim).child(this.error))
        )
      )
      .when(!this.error && this.text === null, (el) =>
        el.child(div().flex_1().p(20).text_size(12.5).text_color(t.dim).child(this.loading ? "Loading file…" : `No content (${ext})`))
      )
      .when(!this.error && this.text !== null && this.isMd && this.mode === "preview", (el) =>
        el.child(
          v_flex().id("ov-md-scroll").flex_1().min_h(0).overflow_y_scrollbar().mode("hover").p(24).items_center()
            .child(
              div().w_full().max_w(860).text_size(14).line_height("22px").text_color(t.foreground)
                .child(TextView.markdown(`md-${this.file}`, this.text).selectable(true))
            )
        )
      )
      .when(!this.error && this.text !== null && (!this.isMd || this.mode === "source") && Boolean(this.editor), (el) =>
        el.child(
          Editor.new(this.editor)
            .font_family(s.font_family)
            .text_size(s.font_size || 13.5)
            .flex_1()
            .min_h(0)
        )
      );
  }
}
