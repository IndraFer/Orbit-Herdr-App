import { View, div, svg } from "gpui-kit";
import { Editor, EditorState, TextView, h_flex, v_flex } from "gpui-base";
import {
  checking,
  exec,
  nextCommand,
  props,
  readTextFile,
  settings,
  shared,
  theme,
  watchFolder,
  writeTextFile,
} from "herdr";

const LANG = {
  ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", cjs: "js",
  toml: "yaml", jsonc: "json", svelte: "html", vue: "html",
  md: "markdown", mdx: "markdown", markdown: "markdown",
  sh: "bash", zsh: "bash",
};

const MAX_EDITABLE_CHARS = 500000;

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

function alpha(color, aa) {
  if (typeof color === "string" && color.startsWith("#") && color.length >= 7) {
    return `${color.slice(0, 7)}${aa}`;
  }
  return color;
}

function maskFileName(name) {
  const raw = String(name ?? "");
  if (!raw) return "••••";
  const dot = raw.lastIndexOf(".");
  if (dot > 0 && dot < raw.length - 1) return `••••••${raw.slice(dot)}`;
  return "••••••";
}

function maskFilePath(filePath) {
  const raw = String(filePath ?? "");
  if (!raw) return "";
  const parts = raw.split("/");
  const last = parts.pop() || "";
  const prefix = parts.length > 2 ? "•••/•••" : parts.map((p) => (p ? "•••" : "")).join("/");
  return prefix ? `${prefix}/${maskFileName(last)}` : maskFileName(last);
}

function lineRangeUtf16(text, lineNum) {
  const str = String(text ?? "");
  const target = Math.max(1, Math.floor(Number(lineNum) || 1));
  let line = 1;
  let start = 0;
  while (line < target && start < str.length) {
    const nl = str.indexOf("\n", start);
    if (nl === -1) break;
    start = nl + 1;
    line += 1;
  }
  let end = str.indexOf("\n", start);
  if (end === -1) end = str.length;
  if (end > start && str.charCodeAt(end - 1) === 13) end -= 1;
  return { start, end };
}

async function writeRemoteFile(filePath, content, on) {
  const CHUNK = 60000;
  if (content.length <= CHUNK) {
    const res = await exec(
      "sh",
      ["-c", 'tmp="$1.orbit_tmp.$$"; printf "%s" "$2" > "$tmp" && mv -f "$tmp" "$1"', "orbit-save", filePath, content],
      { on, timeout: 15000 }
    );
    if (res.code !== 0) throw new Error(res.stderr?.trim() || "Remote save failed");
    return;
  }
  const tmpPath = `${filePath}.orbit_tmp_${Date.now()}`;
  try {
    for (let off = 0; off < content.length; off += CHUNK) {
      const piece = content.slice(off, off + CHUNK);
      const script = off === 0 ? 'printf "%s" "$2" > "$1"' : 'printf "%s" "$2" >> "$1"';
      const res = await exec("sh", ["-c", script, "orbit-save", tmpPath, piece], { on, timeout: 15000 });
      if (res.code !== 0) throw new Error(res.stderr?.trim() || "Remote save write failed");
    }
    const mv = await exec("mv", ["-f", "--", tmpPath, filePath], { on, timeout: 15000 });
    if (mv.code !== 0) throw new Error(mv.stderr?.trim() || "Remote save finalize failed");
  } catch (e) {
    await exec("rm", ["-f", "--", tmpPath], { on, timeout: 5000 }).catch(() => {});
    throw e;
  }
}

export default class OrbitViewer extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.file = p.file ?? "";
    this.on = p.on ?? null;
    this.name = p.name || this.file.split(/[\\/]/).pop() || "File";
    const parsedLine = Number(p.line);
    this.targetLine = Number.isFinite(parsedLine) && parsedLine >= 1 ? Math.floor(parsedLine) : null;
    this.pendingJumpLine = this.targetLine;
    this.activeLine = this.targetLine;
    this.isMd = isMarkdownFile(this.file);
    this.mode = this.targetLine ? "source" : (this.isMd ? "preview" : "source");
    this.wrap = true;
    this.savedText = null;
    this.text = null;
    this.truncated = false;
    this.dirty = false;
    this.saving = false;
    this.savedFlash = false;
    this.saveError = null;
    this.saveConflict = false;
    this.externalChange = false;
    this.error = null;
    this.loading = false;
    this.copied = false;
    this.editor = null;
    this.watcher = null;
    this.handle = cx.focus_handle();

    if (checking()) return;
    this.listenCommands(cx);
    if (!this.file) return;
    this.load(cx);
    this.startWatch(cx);
  }

  close() {
    this.watcher?.cancel?.();
    this.editor?.release?.();
    this.editor = null;
    this.handle?.release?.();
    this.handle = null;
  }

  listenCommands(cx) {
    if (checking()) return;
    cx.spawn(async (cx) => {
      for (;;) {
        const cmd = await nextCommand();
        if (cmd === "save") {
          this.save(cx, false);
        } else if (cmd === "focus") {
          if (this.editor && (!this.isMd || this.mode === "source")) {
            this.editor.focus();
          } else {
            this.handle?.focus();
          }
        } else if (cmd === "revert") {
          this.revert(cx);
        }
        cx.notify();
      }
    });
  }

  startWatch(cx) {
    if (this.on || checking()) return;
    const dir = parentDir(this.file);
    if (!dir) return;
    cx.spawn(async (cx) => {
      try {
        for (;;) {
          this.watcher = watchFolder(dir);
          const changed = await this.watcher;
          if (!changed || !changed.length) break;
          if (changed.some((p) => p === this.file || p.endsWith(`/${this.name}`) || p === dir)) {
            if (this.saving) continue;
            if (this.dirty) {
              try {
                const disk = await readTextFile(this.file, { on: this.on });
                if (disk !== this.savedText) {
                  this.externalChange = true;
                  cx.notify();
                }
              } catch {
                this.externalChange = true;
                cx.notify();
              }
            } else {
              this.load(cx, { fromWatch: true });
            }
          }
        }
      } catch {}
    });
  }

  jumpToLine(lineNum, cx) {
    if (!this.editor || !lineNum) return;
    const target = Math.max(1, Math.floor(Number(lineNum) || 1));
    if (this.isMd && this.mode !== "source") {
      this.mode = "source";
    }
    const content = this.editor.value();
    const range = lineRangeUtf16(content, target);
    this.editor.set_selected_range(range);
    this.editor.focus();
    this.activeLine = target;
    cx?.notify?.();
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
    const isTooLarge = text.length > MAX_EDITABLE_CHARS;
    this.truncated = isTooLarge;
    const initialVal = isTooLarge
      ? `${text.slice(0, MAX_EDITABLE_CHARS)}\n\n… (file truncated at 500 KB — read-only)`
      : text;
    this.editor = EditorState.new({
      language: lang,
      value: initialVal,
      readonly: isTooLarge,
      font_family: settings().font_family,
      syntax,
    });
    if (this.editor.set_soft_wrap) {
      try { this.editor.set_soft_wrap(this.wrap); } catch {}
    }
    if (!isTooLarge) {
      this.editor.on("change", (_e, cx) => {
        if (!this.editor) return;
        const cur = this.editor.value();
        this.text = cur;
        this.dirty = cur !== this.savedText;
        if (this.saveError && !this.saveConflict) this.saveError = null;
        cx.notify();
      });
    }
  }

  load(cx, opts = {}) {
    if (checking() || this.loading || !this.file) return;
    this.loading = true;
    if (!opts.fromWatch) cx.notify();
    cx.spawn(async (cx) => {
      try {
        const raw = await readTextFile(this.file, { on: this.on });
        if (opts.fromWatch && !opts.force && this.dirty) {
          if (raw !== this.savedText) this.externalChange = true;
          return;
        }
        if (opts.fromWatch && !opts.force && raw !== null && raw === this.savedText && this.editor) {
          this.externalChange = false;
          return;
        }
        if (raw === null) {
          this.savedText = null;
          this.text = null;
          this.dirty = false;
          this.truncated = false;
          this.externalChange = false;
          this.saveConflict = false;
          this.saveError = null;
          this.error = "File not found or no longer available.";
          this.editor?.release?.();
          this.editor = null;
        } else if (raw.includes("\0")) {
          this.savedText = null;
          this.text = null;
          this.dirty = false;
          this.truncated = false;
          this.externalChange = false;
          this.saveConflict = false;
          this.saveError = null;
          this.error = "Binary file — text editing is not available.";
          this.editor?.release?.();
          this.editor = null;
        } else {
          this.savedText = raw;
          this.text = raw;
          this.dirty = false;
          this.externalChange = false;
          this.saveConflict = false;
          this.saveError = null;
          this.error = null;
          this.buildEditor(raw);
          if (this.pendingJumpLine && this.editor) {
            const target = this.pendingJumpLine;
            this.pendingJumpLine = null;
            this.jumpToLine(target);
          }
        }
      } catch (e) {
        this.error = `Cannot read file: ${String(e?.message ?? e)}`;
      } finally {
        this.loading = false;
        cx.notify();
      }
    });
  }

  revert(cx) {
    if (!this.editor || this.savedText === null || this.truncated) return;
    this.editor.set_value(this.savedText);
    this.text = this.savedText;
    this.dirty = false;
    this.saveError = null;
    this.saveConflict = false;
    cx.notify();
  }

  save(cx, force = false) {
    if (checking() || this.saving || !this.file || !this.editor || this.truncated) return;
    const val = this.editor.value();
    if (!force && !this.dirty && !this.saveConflict && !this.externalChange) {
      this.savedFlash = true;
      cx.notify();
      cx.timer.after(1500, (cx) => { this.savedFlash = false; cx.notify(); });
      return;
    }
    this.saving = true;
    this.saveError = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        if (this.on) {
          if (!force) {
            const latest = await readTextFile(this.file, { on: this.on });
            if (latest !== this.savedText) {
              this.saveConflict = true;
              this.saveError = "File changed remotely since it was loaded.";
              return;
            }
          }
          await writeRemoteFile(this.file, val, this.on);
        } else if (force) {
          const latest = await readTextFile(this.file, { on: null });
          await writeTextFile(this.file, val, latest);
        } else {
          await writeTextFile(this.file, val, this.savedText);
        }
        this.savedText = val;
        this.text = val;
        this.dirty = this.editor ? this.editor.value() !== val : false;
        this.saveConflict = false;
        this.externalChange = false;
        this.saveError = null;
        this.savedFlash = true;
        cx.timer.after(1800, (cx) => {
          this.savedFlash = false;
          cx.notify();
        });
      } catch (e) {
        const msg = String(e?.message ?? e);
        let isConflict = /stale|conflict|mismatch|changed|expected/i.test(msg);
        if (!this.on && !force && !isConflict) {
          try {
            const disk = await readTextFile(this.file, { on: null });
            if (disk !== this.savedText) isConflict = true;
          } catch {}
        }
        if (isConflict) {
          this.saveConflict = true;
          this.saveError = "File changed on disk since it was loaded.";
        } else {
          this.saveConflict = false;
          this.saveError = `Save failed: ${msg}`;
        }
      } finally {
        this.saving = false;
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

  handleKeyDown(e, cx) {
    if (
      e.keystroke === "cmd-s" ||
      (e.key === "s" && (e.modifiers?.platform || e.modifiers?.control) && !e.modifiers?.alt && !e.modifiers?.shift)
    ) {
      cx.stop_propagation();
      this.save(cx, false);
    }
  }

  render(cx) {
    const t = theme();
    const s = settings();
    const ext = fileExt(this.file);
    const priv = Boolean(shared("orbit.privacy.enabled"));
    const shownName = priv ? maskFileName(this.name) : this.name;
    const shownPath = priv ? maskFilePath(this.file) : this.file;
    const linesCount = this.text !== null ? this.text.split("\n").length : 0;
    const canEdit = !this.error && this.text !== null && !this.truncated && Boolean(this.editor);
    const showingEditor = !this.error && this.text !== null && (!this.isMd || this.mode === "source") && Boolean(this.editor);

    return v_flex().id("orbit-viewer-root").size_full().min_h(0).bg(t.background).text_color(t.foreground)
      .child(
        h_flex().h(38).px(12).gap(7).flex_none().items_center().bg(t.chrome).border_b(1).border_color(t.border)
          .child(
            svg(this.isMd ? "mods/workspace-chrome/file-text.svg" : "mods/files/file.svg")
              .size(14)
              .text_color(this.isMd ? t.ansi5 : t.accent)
              .flex_none()
          )
          .child(
            h_flex().gap(5).items_center().flex_none()
              .child(div().text_size(12.5).font_semibold().text_color(t.foreground).child(shownName))
              .when(this.dirty, (el) =>
                el.child(div().size(7).rounded_full().bg(t.working).tooltip("Unsaved changes"))
              )
          )
          .child(
            div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim)
              .tooltip(priv ? "Path hidden (Privacy Mode)" : this.file)
              .child(shownPath)
          )
          .when(Boolean(this.activeLine) && linesCount > 0, (el) =>
            el.child(
              h_flex().id("ov-line-badge").h(20).px(6).rounded(4).items_center().flex_none().cursor_pointer()
                .bg(alpha(t.accent, "22")).text_color(t.accent).text_size(10.5).font_semibold()
                .tooltip(`Jump to line ${this.activeLine}`)
                .on_click((_e, cx) => this.jumpToLine(this.activeLine, cx))
                .child(`Ln ${this.activeLine}`)
            )
          )
          .when(this.truncated, (el) =>
            el.child(
              div().px(6).py(2).rounded(4).bg(t.raised).text_size(10).text_color(t.dim).flex_none()
                .child("Read-only")
            )
          )
          .when(linesCount > 0, (el) =>
            el.child(div().text_size(10.5).text_color(t.dim).flex_none().child(`${linesCount} lines`))
          )
          .when(this.savedFlash && !this.dirty && !this.saving, (el) =>
            el.child(div().text_size(10.5).font_semibold().text_color(t.done).flex_none().child("Saved"))
          )
          .when(canEdit && this.dirty, (el) =>
            el.child(
              h_flex().gap(4).items_center().flex_none()
                .child(
                  h_flex().id("ov-save").h(24).px(8).rounded(5).items_center().cursor_pointer().text_size(11).font_semibold()
                    .bg(t.solid).text_color(t.solid_foreground)
                    .hover((st) => st.opacity(0.9))
                    .tooltip("Save file (⌘S)")
                    .on_click((_e, cx) => this.save(cx, false))
                    .child(this.saving ? "Saving…" : "Save")
                )
                .child(
                  h_flex().id("ov-revert").h(24).px(7).rounded(5).items_center().cursor_pointer().text_size(11)
                    .bg(t.raised).text_color(t.muted)
                    .hover((st) => st.bg(t.hover).text_color(t.foreground))
                    .tooltip("Discard unsaved changes")
                    .on_click((_e, cx) => this.revert(cx))
                    .child("Revert")
                )
            )
          )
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
              .hover((st) => st.bg(t.hover).text_color(t.foreground)).tooltip("Copy file path")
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
              .hover((st) => st.bg(t.hover).text_color(t.foreground)).tooltip("Reload file from disk")
              .on_click((_e, cx) => this.load(cx, { force: true }))
              .child("↻")
          )
      )
      .when(this.saveConflict, (el) =>
        el.child(
          h_flex().id("ov-conflict-banner").px(12).py(7).gap(8).flex_none().items_center()
            .bg(alpha(t.blocked, "1c")).border_b(1).border_color(alpha(t.blocked, "44"))
            .child(div().text_size(11.5).font_semibold().text_color(t.blocked).flex_none().child("Conflict"))
            .child(div().flex_1().min_w(0).text_size(11.5).text_color(t.foreground).child(this.saveError || "File changed on disk since it was loaded."))
            .child(
              h_flex().id("ov-force-save").h(22).px(8).rounded(4).items_center().cursor_pointer().text_size(11).font_semibold()
                .bg(t.blocked).text_color(t.background)
                .hover((st) => st.opacity(0.9))
                .on_click((_e, cx) => this.save(cx, true))
                .child("Force Save")
            )
            .child(
              h_flex().id("ov-conflict-reload").h(22).px(8).rounded(4).items_center().cursor_pointer().text_size(11)
                .bg(t.raised).text_color(t.foreground).hover((st) => st.bg(t.hover))
                .on_click((_e, cx) => this.load(cx, { force: true }))
                .child("Reload")
            )
            .child(
              div().id("ov-conflict-dismiss").px(5).py(1).rounded(4).text_size(11).text_color(t.dim).cursor_pointer()
                .hover((st) => st.bg(t.hover).text_color(t.foreground))
                .on_click((_e, cx) => { this.saveConflict = false; this.saveError = null; cx.notify(); })
                .child("×")
            )
        )
      )
      .when(this.externalChange && !this.saveConflict, (el) =>
        el.child(
          h_flex().id("ov-external-banner").px(12).py(7).gap(8).flex_none().items_center()
            .bg(alpha(t.working, "1c")).border_b(1).border_color(alpha(t.working, "44"))
            .child(div().text_size(11.5).font_semibold().text_color(t.working).flex_none().child("Changed on disk"))
            .child(div().flex_1().min_w(0).text_size(11.5).text_color(t.foreground).child("Unsaved edits were kept."))
            .child(
              h_flex().id("ov-ext-reload").h(22).px(8).rounded(4).items_center().cursor_pointer().text_size(11).font_semibold()
                .bg(t.raised).text_color(t.foreground).hover((st) => st.bg(t.hover))
                .on_click((_e, cx) => this.load(cx, { force: true }))
                .child("Reload")
            )
            .child(
              h_flex().id("ov-ext-force").h(22).px(8).rounded(4).items_center().cursor_pointer().text_size(11)
                .bg(t.raised).text_color(t.muted).hover((st) => st.bg(t.hover).text_color(t.foreground))
                .on_click((_e, cx) => this.save(cx, true))
                .child("Overwrite Disk")
            )
            .child(
              div().id("ov-ext-dismiss").px(5).py(1).rounded(4).text_size(11).text_color(t.dim).cursor_pointer()
                .hover((st) => st.bg(t.hover).text_color(t.foreground))
                .on_click((_e, cx) => { this.externalChange = false; cx.notify(); })
                .child("×")
            )
        )
      )
      .when(Boolean(this.saveError) && !this.saveConflict, (el) =>
        el.child(
          h_flex().id("ov-save-err").px(12).py(6).gap(8).flex_none().items_center()
            .bg(alpha(t.blocked, "1c")).border_b(1).border_color(alpha(t.blocked, "44"))
            .child(div().flex_1().min_w(0).text_size(11.5).text_color(t.blocked).child(this.saveError))
            .child(
              div().id("ov-save-err-x").px(5).py(1).rounded(4).text_size(11).text_color(t.dim).cursor_pointer()
                .hover((st) => st.bg(t.hover).text_color(t.foreground))
                .on_click((_e, cx) => { this.saveError = null; cx.notify(); })
                .child("×")
            )
        )
      )
      .when(showingEditor, (el) =>
        el.child(
          v_flex().id("ov-editor-wrap").track_focus(this.handle).flex_1().min_h(0)
            .on_key_down((e, cx) => this.handleKeyDown(e, cx))
            .child(
              Editor.new(this.editor)
                .font_family(s.font_family)
                .text_size(s.font_size || 13.5)
                .flex_1()
                .min_h(0)
            )
        )
      )
      .when(!showingEditor, (el) =>
        el.child(
          v_flex().id("ov-alt-wrap").track_focus(this.handle).flex_1().min_h(0)
            .on_key_down((e, cx) => this.handleKeyDown(e, cx))
            .when(Boolean(this.error), (body) =>
              body.child(
                v_flex().flex_1().items_center().justify_center().p(24).gap(6)
                  .child(div().text_size(14).font_semibold().text_color(t.muted).child(shownName))
                  .child(div().text_size(12).text_color(t.dim).child(this.error))
              )
            )
            .when(!this.error && this.text === null, (body) =>
              body.child(
                div().flex_1().p(20).text_size(12.5).text_color(t.dim)
                  .child(this.loading ? "Loading file…" : `No content (${ext})`)
              )
            )
            .when(!this.error && this.text !== null && this.isMd && this.mode === "preview", (body) =>
              body.child(
                v_flex().id("ov-md-scroll").flex_1().min_h(0).overflow_y_scrollbar().mode("hover").p(24).items_center()
                  .child(
                    div().w_full().max_w(860).text_size(14).line_height("22px").text_color(t.foreground)
                      .child(TextView.markdown(`md-${this.file}`, this.text).selectable(true))
                  )
              )
            )
        )
      );
  }
}
