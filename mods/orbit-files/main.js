// Orbit file explorer with Material-style folder & language icons, FS management, quick filter, search, and privacy mode.
import { View, div, svg } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import {
  checking,
  exec,
  focused,
  openOverlay,
  panes,
  props,
  run,
  shared,
  spaces,
  theme,
  watchFolder,
  window,
  writeTextFile,
} from "herdr";
import { entryIcon } from "./icons.js";

const scans = globalThis[Symbol.for("herdr.repoStatus.v2")] ??= new Map();

async function repoStatus(root, on, { after, visiting, urgent, allowInactive }, cx, current) {
  const repo = JSON.stringify([on, root]), now = Date.now();
  for (const [k, scan] of scans) {
    if (scan.pollAt <= now || (!scan.pollAt && scan.task.is_done())) scans.delete(k);
  }
  while (current()) {
    let scan = scans.get(repo);
    const pending = scan && !scan.pollAt && !scan.task.is_done();
    const reusable = scan?.status?.code === 0 && Date.now() < scan.pollAt
      && (scan.started >= after || (!urgent && Date.now() < scan.watchAt));
    if (!reusable && (!pending || (visiting && scan.started !== undefined && scan.started < after))) {
      if (!allowInactive && window()?.active === false) return null;
      const next = {};
      next.task = cx.spawn(async (cx) => {
        await cx.sleep(25);
        if (!allowInactive && window()?.active === false) return;
        next.started = Date.now();
        try {
          next.status = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], { cwd: root, on });
        } catch (error) {
          next.error = error;
        } finally {
          const finished = Date.now(), duration = finished - next.started;
          const delay = duration < 500 ? 0 : Math.min(60000, 5 * duration);
          next.watchAt = finished + delay;
          next.pollAt = finished + Math.max(10000, delay);
          if (next.status?.code !== 0 && scans.get(repo) === next) scans.delete(repo);
        }
      });
      scans.set(repo, next);
      scan = next;
    }
    while (current() && !scan.pollAt && !scan.task.is_done()) await cx.sleep(50);
    if (!current()) return null;
    if (!scan.pollAt) continue;
    return scan;
  }
  return null;
}

function location() {
  const space = spaces().find((s) => s.active), f = focused();
  const allPanes = panes();
  const pane = f?.pane ? allPanes.find((p) => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  let cwd = pane?.cwd || f?.cwd || null;
  if (!cwd && space) {
    const tabIds = new Set((space.tabs ?? []).map((tb) => tb.id));
    cwd = allPanes.find((p) => tabIds.has(p.tab) && p.cwd)?.cwd || space.folder;
  }
  return { cwd, on, space: space?.id };
}

const key = () => JSON.stringify(location());
const under = (root, path) => `${root.endsWith("/") ? root : root + "/"}${path}`;
const PER_FOLDER = 500, TOTAL = 5000;

function alpha(color, aa) {
  if (typeof color === "string" && color.startsWith("#") && color.length >= 7) {
    return `${color.slice(0, 7)}${aa}`;
  }
  return color;
}

function parentRel(relPath) {
  const idx = (relPath ?? "").lastIndexOf("/");
  return idx > 0 ? relPath.slice(0, idx) : "";
}

function splitStemExt(name, isDir) {
  if (isDir) return { stem: name, ext: "" };
  const dot = name.lastIndexOf(".");
  if (dot > 0 && dot < name.length - 1) {
    return { stem: name.slice(0, dot), ext: name.slice(dot) };
  }
  return { stem: name, ext: "" };
}

function maskEntryName(name, isDir) {
  const raw = String(name ?? "");
  if (!raw) return "••••";
  if (isDir) return "••••••";
  const dot = raw.lastIndexOf(".");
  if (dot > 0 && dot < raw.length - 1) return `••••••${raw.slice(dot)}`;
  return "••••••";
}

function validateRelativeName(raw, allowSubpaths) {
  const clean = String(raw ?? "").trim().replace(/\/+$/, "");
  if (!clean) return { ok: false, error: "Name cannot be empty." };
  if (clean.startsWith("/") || clean.includes("\0") || clean.includes("\\")) {
    return { ok: false, error: "Invalid path characters." };
  }
  const parts = clean.split("/");
  if (!allowSubpaths && parts.length > 1) {
    return { ok: false, error: "Name cannot contain '/'." };
  }
  for (const part of parts) {
    if (!part || part === "." || part === "..") {
      return { ok: false, error: "Invalid path segment." };
    }
  }
  return { ok: true, value: clean };
}

function openSearchModal() {
  const size = shared("orbit.window.dims");
  const width = Math.min(1180, Math.max(820, Math.round((size?.width ?? 1360) * 0.88)));
  const height = Math.min(780, Math.max(540, Math.round((size?.height ?? 860) * 0.84)));
  openOverlay({
    mod: "orbit-modal",
    kind: "dialog",
    frame: "none",
    width,
    height,
    props: { view: "search" },
  });
}

async function directory(path, on) {
  const script = 'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$1"';
  const r = await exec("sh", ["-c", script, "files", path], { on });
  if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
  const fields = r.stdout.split("\0"), out = [];
  for (let i = 0; i + 1 < fields.length; i += 2) out.push({ name: fields[i + 1], dir: fields[i] === "d" });
  return out;
}

export default class OrbitFiles extends View {
  init(_props, cx) {
    this.saved = new Map();
    this.entries = new Map();
    this.folders = new Set();
    this.pending = new Set();
    this.marks = {};
    this.hoveredPath = null;
    this.menuTarget = null; // { path, name, dir }
    this.confirmDelete = null; // { path, name, dir }
    this.prompt = null; // { kind: 'new-file'|'new-folder'|'rename', dir, targetPath?, targetName?, isDir? }
    this.promptInput = null;
    this.promptValue = "";
    this.filterOpen = false;
    this.filterInput = null;
    this.filterText = "";
    this.mutating = false;
    this.notice = null; // { ok, text }

    if (checking()) return;
    this.refresh(cx);
    cx.timer.every(500, (cx) => this.refreshIfDue(cx));
  }

  close() {
    this.context?.watch?.pending?.cancel?.();
    this.promptInput?.release?.();
    this.promptInput = null;
    this.filterInput?.release?.();
    this.filterInput = null;
  }

  setNotice(ok, text, cx, autoClearMs = 3500) {
    const notice = { ok, text };
    this.notice = notice;
    cx.notify();
    if (autoClearMs > 0) {
      cx.timer.after(autoClearMs, (cx) => {
        if (this.notice === notice) {
          this.notice = null;
          cx.notify();
        }
      });
    }
  }

  refreshIfDue(cx) {
    const active = window()?.active !== false, context = this.context;
    const refocused = active && this.windowActive === false;
    this.windowActive = active;
    if (!context) return;
    if (refocused && (context.dirtyAt || !context.watch)) context.catchUp = true;
    if (!active || this.loading) return;
    const now = Date.now();
    if (context.catchUp || (context.dirtyAt && now >= context.watchAt) || now >= context.pollAt) this.refresh(cx);
  }

  forceRefresh(cx) {
    if (checking()) return;
    if (this.context) {
      this.context.dirtyAt = Date.now() + 1;
      this.context.catchUp = true;
      this.context.watchAt = 0;
    }
    this.refresh(cx);
  }

  watch(root, context, cx) {
    if (context.on || context.watch?.root === root || checking()) return;
    context.watch?.pending?.cancel();
    const watch = { root };
    context.watch = watch;
    cx.spawn(async (cx) => {
      try {
        while (this.context === context && context.watch === watch) {
          watch.pending = watchFolder(root);
          const paths = await watch.pending;
          if (paths.length && context.watch === watch && this.current(context)) {
            context.dirtyAt = Date.now() + 1;
            this.refreshIfDue(cx);
          }
        }
      } catch {
        if (context.watch === watch) context.watch = null;
      }
    });
  }

  current(context) {
    return this.context === context && key() === context.key;
  }

  async loadFolder(path, context) {
    const { on, cwd: root } = context;
    const entries = await directory(path ? under(root, path) : root, on);
    if (!this.current(context) || (path && !this.folders.has(path))) return;
    const used = [...this.entries.entries()].filter(([p]) => p !== path).reduce((n, [, e]) => n + e.length, 0);
    this.entries.set(
      path,
      entries
        .slice(0, Math.max(0, Math.min(PER_FOLDER, TOTAL - used)))
        .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name))
    );
    if (entries.length > PER_FOLDER || used + entries.length > TOTAL) this.limited = true;
  }

  refresh(cx) {
    const { cwd, on } = location(), next = key();
    const visiting = next !== this.context?.key;
    if (visiting) {
      if (this.context) {
        this.saved.set(this.context.key, { folders: this.folders, file: this.file });
        this.context.watch?.pending?.cancel();
      }
      const saved = this.saved.get(next);
      this.context = { key: next, cwd, on, dirtyAt: 0 };
      this.root = cwd;
      this.on = on;
      this.entries = new Map();
      this.folders = new Set(saved?.folders);
      this.pending = new Set();
      this.marks = {};
      this.menuTarget = null;
      this.confirmDelete = null;
      this.cancelPrompt();
      this.show(null);
      this.error = null;
      this.limited = false;
      this.loading = false;
      if (saved?.file) this.show(saved.file, cx);
    }
    const context = this.context;
    const now = Date.now();
    if (!cwd) {
      context.catchUp = false;
      context.dirtyAt = 0;
      context.pollAt = now + 10000;
      return;
    }
    if (this.loading) return;
    if (context.catchUp && !context.dirtyAt) context.dirtyAt = now + 1;
    const request = {
      after: visiting ? now + 1 : context.dirtyAt || (context.lastStatus ?? -1) + 1,
      visiting,
      urgent: visiting || context.catchUp,
      allowInactive: visiting,
    };
    context.catchUp = false;
    context.pollAt = context.watchAt = now + 10000;
    this.loading = true;
    this.limited = false;
    cx.spawn(async (cx) => {
      try {
        this.watch(cwd, context, cx);
        const dirtyAtListing = context.dirtyAt;
        for (const path of ["", ...this.folders]) {
          if (!this.current(context)) return;
          try {
            await this.loadFolder(path, context);
          } catch (err) {
            if (path) {
              // Expanded folder was removed externally; prune it cleanly
              this.folders.delete(path);
              this.entries.delete(path);
            } else {
              throw err;
            }
          }
        }
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }).catch(() => null);
        if (!this.current(context)) return;
        const marks = {};
        let covered = dirtyAtListing;
        if (top?.code === 0) {
          const root = top.stdout.trim();
          const scan = await repoStatus(root, on, request, cx, () => this.context === context);
          if (!scan || !this.current(context)) return;
          const { status, started, pollAt, watchAt } = scan;
          context.lastStatus = started;
          context.pollAt = pollAt;
          context.watchAt = watchAt;
          covered = Math.min(dirtyAtListing, started);
          if (request.urgent && request.after > started) context.catchUp = true;
          if (status?.code === 0) for (const entry of status.stdout.split("\0").filter(Boolean).slice(0, TOTAL)) {
            const xy = entry.slice(0, 2);
            marks[under(root, entry.slice(3))] = xy === "??" || xy.includes("A") ? "A" : xy.includes("U") ? "U" : xy.includes("D") ? "D" : "M";
          }
        } else {
          context.watchAt = Date.now();
        }
        if (!this.current(context)) return;
        if (context.dirtyAt <= covered) context.dirtyAt = 0;
        this.marks = marks;
        this.error = null;
      } catch (e) {
        if (this.current(context)) this.error = String(e);
      } finally {
        if (this.context === context) this.loading = false;
        cx.notify();
      }
    });
  }

  toggle(path, cx) {
    if (this.folders.has(path)) {
      for (const folder of [...this.folders]) if (folder === path || folder.startsWith(path + "/")) {
        this.folders.delete(folder);
        this.entries.delete(folder);
      }
    } else {
      this.folders.add(path);
      if (!this.entries.has(path) && !this.pending.has(path)) {
        const context = this.context;
        this.pending.add(path);
        cx.spawn(async (cx) => {
          try { await this.loadFolder(path, context); }
          catch (e) { if (this.current(context)) this.error = String(e); }
          finally { if (this.context === context) this.pending.delete(path); cx.notify(); }
        });
      }
    }
    cx.notify();
  }

  openInTab(path, name) {
    if (!this.root) return;
    const full = under(this.root, path);
    run("tab.new", { name, mod: "orbit-viewer", props: { file: full, on: this.on, name } });
  }

  openInSplit(path, name) {
    if (!this.root) return;
    const full = under(this.root, path);
    run("pane.split", { direction: "right", mod: "orbit-viewer", props: { file: full, on: this.on, name } });
  }

  toggleFilter(cx) {
    if (this.filterOpen) {
      this.filterOpen = false;
      this.filterText = "";
      this.filterInput?.release?.();
      this.filterInput = null;
    } else {
      this.filterOpen = true;
      this.filterText = "";
      this.filterInput?.release?.();
      this.filterInput = InputState.new({ placeholder: "Filter files…", value: "" });
      this.filterInput.on("change", (_e, cx) => {
        if (!this.filterInput) return;
        this.filterText = this.filterInput.value();
        cx.notify();
      });
      this.filterInput.focus();
    }
    cx.notify();
  }

  toggleMenu(path, name, dir, cx) {
    this.confirmDelete = null;
    if (this.menuTarget?.path === path) {
      this.menuTarget = null;
    } else {
      this.menuTarget = { path, name, dir };
    }
    cx.notify();
  }

  openMenu(path, name, dir, cx) {
    this.confirmDelete = null;
    this.menuTarget = { path, name, dir };
    cx.notify();
  }

  cancelPrompt(cx) {
    this.prompt = null;
    this.promptValue = "";
    this.promptInput?.release?.();
    this.promptInput = null;
    cx?.notify?.();
  }

  startPrompt(spec, cx) {
    if (!this.root) return;
    this.menuTarget = null;
    this.confirmDelete = null;
    this.promptInput?.release?.();
    this.promptInput = null;
    this.prompt = spec;
    const initial = spec.kind === "rename" ? (spec.targetName ?? "") : "";
    const placeholder =
      spec.kind === "new-file" ? "filename.ext" :
      spec.kind === "new-folder" ? "folder-name" :
      "New name";
    this.promptValue = initial;
    this.promptInput = InputState.new({ placeholder, value: initial });
    this.promptInput.on("change", (_e, cx) => {
      if (!this.promptInput) return;
      this.promptValue = this.promptInput.value();
      cx.notify();
    });
    this.promptInput.on("submit", (_e, cx) => {
      this.submitPrompt(cx);
    });
    if (spec.kind === "rename" && initial) {
      const { stem } = splitStemExt(initial, Boolean(spec.isDir));
      this.promptInput.set_selected_range({ start: 0, end: stem.length || initial.length });
    }
    this.promptInput.focus();
    cx.notify();
  }

  submitPrompt(cx) {
    if (checking() || !this.prompt || !this.root || this.mutating) return;
    const spec = this.prompt;
    const allowSubpaths = spec.kind === "new-file" || spec.kind === "new-folder";
    const check = validateRelativeName(this.promptValue, allowSubpaths);
    if (!check.ok) {
      this.setNotice(false, check.error, cx, 4000);
      return;
    }
    const clean = check.value;
    const root = this.root;
    const on = this.on;
    this.mutating = true;
    cx.notify();

    cx.spawn(async (cx) => {
      try {
        if (spec.kind === "new-file") {
          const relPath = spec.dir ? `${spec.dir}/${clean}` : clean;
          const fullPath = under(root, relPath);
          if (!on) {
            const parentFull = fullPath.slice(0, fullPath.lastIndexOf("/"));
            if (parentFull && parentFull !== root) {
              const mk = await exec("mkdir", ["-p", "--", parentFull], { on: null });
              if (mk.code !== 0) throw new Error(mk.stderr?.trim() || "Cannot create parent folder");
            }
            await writeTextFile(fullPath, "", null);
          } else {
            const res = await exec(
              "sh",
              ["-c", 'if [ -e "$1" ]; then echo "File already exists" >&2; exit 1; fi; mkdir -p "$(dirname "$1")" && : > "$1"', "orbit-newfile", fullPath],
              { on }
            );
            if (res.code !== 0) throw new Error(res.stderr?.trim() || "Cannot create file");
          }
          if (spec.dir) this.folders.add(spec.dir);
          const nestedParent = parentRel(relPath);
          if (nestedParent) this.folders.add(nestedParent);
          this.cancelPrompt();
          this.forceRefresh(cx);
          const baseName = relPath.split("/").pop() || relPath;
          this.openInTab(relPath, baseName);
        } else if (spec.kind === "new-folder") {
          const relPath = spec.dir ? `${spec.dir}/${clean}` : clean;
          const fullPath = under(root, relPath);
          const res = await exec(
            "sh",
            ["-c", 'if [ -e "$1" ]; then echo "Folder already exists" >&2; exit 1; fi; mkdir -p -- "$1"', "orbit-newdir", fullPath],
            { on }
          );
          if (res.code !== 0) throw new Error(res.stderr?.trim() || "Cannot create folder");
          if (spec.dir) this.folders.add(spec.dir);
          this.cancelPrompt();
          this.forceRefresh(cx);
        } else if (spec.kind === "rename") {
          const parent = parentRel(spec.targetPath);
          const nextRel = parent ? `${parent}/${clean}` : clean;
          if (nextRel === spec.targetPath) {
            this.cancelPrompt();
            return;
          }
          const srcFull = under(root, spec.targetPath);
          const dstFull = under(root, nextRel);
          const res = await exec(
            "sh",
            ["-c", 'if [ -e "$2" ]; then echo "Target already exists" >&2; exit 1; fi; mv -- "$1" "$2"', "orbit-rename", srcFull, dstFull],
            { on }
          );
          if (res.code !== 0) throw new Error(res.stderr?.trim() || "Cannot rename item");
          if (spec.isDir) {
            const oldPrefix = spec.targetPath;
            const updated = new Set();
            for (const f of this.folders) {
              if (f === oldPrefix) updated.add(nextRel);
              else if (f.startsWith(`${oldPrefix}/`)) updated.add(`${nextRel}${f.slice(oldPrefix.length)}`);
              else updated.add(f);
            }
            this.folders = updated;
          }
          this.cancelPrompt();
          this.forceRefresh(cx);
        }
      } catch (e) {
        this.setNotice(false, String(e?.message ?? e), cx, 4500);
      } finally {
        this.mutating = false;
        cx.notify();
      }
    });
  }

  duplicateItem(path, name, isDir, cx) {
    if (checking() || !this.root || this.mutating) return;
    this.menuTarget = null;
    this.confirmDelete = null;
    const root = this.root;
    const on = this.on;
    const srcFull = under(root, path);
    const parent = parentRel(path);
    const parentFull = parent ? under(root, parent) : root;
    const { stem, ext } = splitStemExt(name, isDir);
    this.mutating = true;
    cx.notify();

    cx.spawn(async (cx) => {
      try {
        const script = [
          'src="$1"; dir="$2"; stem="$3"; ext="$4"',
          'dst="$dir/$stem copy$ext"',
          'n=2',
          'while [ -e "$dst" ]; do dst="$dir/$stem copy $n$ext"; n=$((n+1)); done',
          'cp -R -- "$src" "$dst"',
        ].join("; ");
        const res = await exec("sh", ["-c", script, "orbit-dup", srcFull, parentFull, stem, ext], { on });
        if (res.code !== 0) throw new Error(res.stderr?.trim() || "Cannot duplicate item");
        this.forceRefresh(cx);
      } catch (e) {
        this.setNotice(false, String(e?.message ?? e), cx, 4500);
      } finally {
        this.mutating = false;
        cx.notify();
      }
    });
  }

  executeDelete(target, cx) {
    if (checking() || !this.root || this.mutating || !target?.path) return;
    const rel = String(target.path).replace(/^\/+/, "");
    if (!rel || rel === "." || rel === ".." || rel.split("/").includes("..")) {
      this.setNotice(false, "Refused unsafe delete path.", cx, 4000);
      return;
    }
    const root = this.root;
    const on = this.on;
    const fullPath = under(root, rel);
    const rootPrefix = root.endsWith("/") ? root : `${root}/`;
    if (!fullPath.startsWith(rootPrefix) || fullPath === rootPrefix) {
      this.setNotice(false, "Refused delete outside workspace root.", cx, 4000);
      return;
    }

    this.confirmDelete = null;
    this.menuTarget = null;
    this.mutating = true;
    cx.notify();

    cx.spawn(async (cx) => {
      try {
        const res = await exec("rm", ["-rf", "--", fullPath], { on });
        if (res.code !== 0) throw new Error(res.stderr?.trim() || "Cannot delete item");
        for (const folder of [...this.folders]) {
          if (folder === rel || folder.startsWith(`${rel}/`)) {
            this.folders.delete(folder);
            this.entries.delete(folder);
          }
        }
        this.forceRefresh(cx);
      } catch (e) {
        this.setNotice(false, String(e?.message ?? e), cx, 4500);
      } finally {
        this.mutating = false;
        cx.notify();
      }
    });
  }

  show() {}

  matchesFilter(prefix, entry, query) {
    if (!query) return true;
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.name.toLowerCase().includes(query) || path.toLowerCase().includes(query)) return true;
    if (entry.dir) {
      const children = this.entries.get(path) ?? [];
      for (const child of children) {
        if (this.matchesFilter(path, child, query)) return true;
      }
    }
    return false;
  }

  renderPromptRow(t, depth, priv) {
    if (!this.prompt || !this.promptInput) return null;
    const p = this.prompt;
    const label =
      p.kind === "new-file" ? "New file" :
      p.kind === "new-folder" ? "New folder" :
      "Rename";
    const ctxPath = p.kind === "rename" ? "" : (p.dir ? (priv ? "•••/" : `${p.dir}/`) : "");

    return v_flex().id("of-prompt-box").my(3).ml(8 + depth * 14).mr(6).p(7).gap(5).rounded(7)
      .bg(t.surface).border_1().border_color(t.accent).flex_none()
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          cx.stop_propagation();
          this.cancelPrompt(cx);
        }
      })
      .child(
        h_flex().gap(5).items_center().justify_between()
          .child(
            div().text_size(10.5).font_semibold().text_color(t.accent).truncate()
              .child(`${label}${ctxPath ? ` in ${ctxPath}` : ""}`)
          )
          .child(
            div().id("of-prompt-cancel").px(4).rounded(4).text_size(11).text_color(t.dim).cursor_pointer()
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_click((_e, cx) => this.cancelPrompt(cx))
              .child("×")
          )
      )
      .child(
        h_flex().gap(4).items_center()
          .child(
            Input.new(this.promptInput)
              .flex_1().h(26).px(7).rounded(5).bg(t.background).border_1().border_color(t.input)
              .text_size(12).text_color(t.foreground)
          )
          .child(
            h_flex().id("of-prompt-ok").h(26).px(8).rounded(5).items_center().cursor_pointer()
              .bg(t.solid).text_color(t.solid_foreground).text_size(11).font_semibold().flex_none()
              .hover((s) => s.opacity(0.9))
              .on_click((_e, cx) => this.submitPrompt(cx))
              .child(this.mutating ? "…" : "OK")
          )
      );
  }

  renderMenuRow(t, path, name, isDir, depth) {
    const actionBtn = (id, label, onClick, danger = false) =>
      h_flex().id(id).h(22).px(7).rounded(5).items_center().cursor_pointer().text_size(11).flex_none()
        .bg(danger ? alpha(t.blocked, "1c") : t.raised)
        .text_color(danger ? t.blocked : t.foreground)
        .hover((s) => s.bg(danger ? alpha(t.blocked, "33") : t.selected))
        .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); })
        .child(label);

    return h_flex().id(`of-menu-${path}`).my(2).ml(16 + depth * 18).mr(6).p(5).gap(4).rounded(7)
      .bg(t.surface).border_1().border_color(t.border).flex_wrap().items_center().flex_none()
      .when(isDir, (el) =>
        el
          .child(actionBtn(`of-act-nf-${path}`, "+ File", (cx) => this.startPrompt({ kind: "new-file", dir: path }, cx)))
          .child(actionBtn(`of-act-nd-${path}`, "+ Folder", (cx) => this.startPrompt({ kind: "new-folder", dir: path }, cx)))
      )
      .when(!isDir, (el) =>
        el.child(actionBtn(`of-act-sp-${path}`, "Split", (cx) => { this.menuTarget = null; this.openInSplit(path, name); cx.notify(); }))
      )
      .child(actionBtn(`of-act-rn-${path}`, "Rename", (cx) => this.startPrompt({ kind: "rename", dir: parentRel(path), targetPath: path, targetName: name, isDir }, cx)))
      .child(actionBtn(`of-act-cp-${path}`, "Duplicate", (cx) => this.duplicateItem(path, name, isDir, cx)))
      .child(actionBtn(`of-act-rm-${path}`, "Delete", (cx) => { this.menuTarget = null; this.confirmDelete = { path, name, dir: isDir }; cx.notify(); }, true))
      .child(
        div().id(`of-act-close-${path}`).px(4).py(1).rounded(4).text_size(11).text_color(t.dim).cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { cx.stop_propagation(); this.menuTarget = null; cx.notify(); })
          .child("×")
      );
  }

  renderDeleteConfirmRow(t, target, depth, priv) {
    const shown = priv ? maskEntryName(target.name, target.dir) : target.name;
    return v_flex().id(`of-del-confirm-${target.path}`).my(2).ml(14 + depth * 18).mr(6).p(7).gap(6).rounded(7)
      .bg(alpha(t.blocked, "18")).border_1().border_color(alpha(t.blocked, "55")).flex_none()
      .child(
        div().text_size(11).text_color(t.foreground)
          .child(target.dir ? `Delete folder "${shown}" and its contents?` : `Delete file "${shown}"?`)
      )
      .child(
        h_flex().gap(5).items_center()
          .child(
            h_flex().id(`of-del-yes-${target.path}`).h(22).px(8).rounded(5).items_center().cursor_pointer()
              .bg(t.blocked).text_color(t.background).text_size(11).font_semibold()
              .hover((s) => s.opacity(0.9))
              .on_click((_e, cx) => { cx.stop_propagation(); this.executeDelete(target, cx); })
              .child(this.mutating ? "Deleting…" : "Delete")
          )
          .child(
            h_flex().id(`of-del-no-${target.path}`).h(22).px(8).rounded(5).items_center().cursor_pointer()
              .bg(t.raised).text_color(t.foreground).text_size(11)
              .hover((s) => s.bg(t.hover))
              .on_click((_e, cx) => { cx.stop_propagation(); this.confirmDelete = null; cx.notify(); })
              .child("Cancel")
          )
      );
  }

  rows(prefix, depth, out, t, query, priv) {
    if (out.length >= TOTAL || depth > 40) return out;

    if (this.prompt && (this.prompt.kind === "new-file" || this.prompt.kind === "new-folder") && this.prompt.dir === prefix) {
      const box = this.renderPromptRow(t, depth, priv);
      if (box) out.push(box);
    }

    for (const entry of this.entries.get(prefix) ?? []) {
      if (out.length >= TOTAL) break;
      if (query && !this.matchesFilter(prefix, entry, query)) continue;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      const open = this.folders.has(path) || (Boolean(query) && this.entries.has(path));
      const mark = this.marks[under(this.root, path)];
      const hovered = this.hoveredPath === path;
      const menuOpen = this.menuTarget?.path === path;
      const deleting = this.confirmDelete?.path === path;
      const renaming = this.prompt?.kind === "rename" && this.prompt.targetPath === path;
      const shownName = priv ? maskEntryName(entry.name, entry.dir) : entry.name;

      out.push(
        h_flex().id(`of-${path}`).h(28).flex_none().pl(8 + depth * 18).pr(6).gap(6).items_center().rounded(7).cursor_pointer()
          .when(menuOpen || deleting, (el) => el.bg(t.selected))
          .when(!menuOpen && !deleting, (el) => el.hover((s) => s.bg(t.hover)))
          .on_hover((over, cx) => {
            if (over) this.hoveredPath = path;
            else if (this.hoveredPath === path) this.hoveredPath = null;
            cx.notify();
          })
          .on_mouse_down("right", (_e, cx) => {
            cx.stop_propagation();
            this.openMenu(path, entry.name, entry.dir, cx);
          })
          .on_click((_e, cx) => entry.dir ? this.toggle(path, cx) : this.openInTab(path, entry.name))
          .child(
            entry.dir
              ? svg(`mods/files/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim)
              : div().w(12).flex_none()
          )
          .child(entryIcon(entry.name, entry.dir, t))
          .child(div().flex_1().min_w(0).truncate().child(shownName))
          .when(hovered && !entry.dir, (el) =>
            el.child(
              div().id(`of-split-${path}`).px(4).py(1).rounded(4).bg(t.raised).text_size(10).text_color(t.muted).flex_none()
                .hover((s) => s.bg(t.selected).text_color(t.foreground)).tooltip("Open side-by-side split")
                .on_click((_e, cx) => { cx.stop_propagation(); this.openInSplit(path, entry.name); })
                .child("Split")
            )
          )
          .when(hovered || menuOpen, (el) =>
            el.child(
              div().id(`of-more-${path}`).px(4).py(1).rounded(4).text_size(12).flex_none()
                .bg(menuOpen ? t.selected : t.raised)
                .text_color(menuOpen ? t.foreground : t.muted)
                .hover((s) => s.bg(t.selected).text_color(t.foreground))
                .tooltip("Item actions")
                .on_click((_e, cx) => { cx.stop_propagation(); this.toggleMenu(path, entry.name, entry.dir, cx); })
                .child("⋯")
            )
          )
          .when(!hovered && !menuOpen && Boolean(mark), (el) =>
            el.child(
              div().text_size(11).flex_none()
                .text_color(mark === "A" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : t.blocked)
                .child(mark)
            )
          )
      );

      if (menuOpen) out.push(this.renderMenuRow(t, path, entry.name, entry.dir, depth));
      if (deleting) out.push(this.renderDeleteConfirmRow(t, this.confirmDelete, depth, priv));
      if (renaming) {
        const box = this.renderPromptRow(t, depth + 1, priv);
        if (box) out.push(box);
      }

      if (entry.dir && open) this.rows(path, depth + 1, out, t, query, priv);
    }
    return out;
  }

  render(cx) {
    if (!checking()) {
      if (key() !== this.context?.key) this.refresh(cx);
      else this.refreshIfDue(cx);
    }
    const t = theme();
    const bare = props()?.bare === true;
    const priv = Boolean(shared("orbit.privacy.enabled"));
    const rootName = this.root?.split(/[\\/]/).pop() ?? "";
    const shownRoot = rootName ? (priv ? maskEntryName(rootName, true) : rootName) : "";
    const query = this.filterOpen ? this.filterText.trim().toLowerCase() : "";
    const treeRows = this.rows("", 0, [], t, query, priv);

    const toolBtn = (id, label, tooltip, onClick, active = false) =>
      h_flex().id(id).h(22).px(6).rounded(5).items_center().cursor_pointer().text_size(10.5).flex_none()
        .bg(active ? t.selected : t.raised)
        .text_color(active ? t.foreground : t.muted)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(tooltip)
        .on_click(onClick)
        .child(label);

    return v_flex().id("orbit-files").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .when(!bare, (el) => el.rounded(10).bg(t.background).border_1().border_color(t.border))
      .child(
        h_flex().h(bare ? 30 : 38).flex_none().px(12).gap(6).items_center()
          .when(bare, (el) => el.text_size(12.5))
          .child((bare ? div().font_medium() : div().font_semibold()).flex_none().child("Files"))
          .child(
            div().flex_1().min_w(0).truncate().text_right().text_size(bare ? 12 : 11.5).text_color(t.dim)
              .tooltip(priv ? "Hidden (Privacy Mode)" : (this.root ?? ""))
              .child(shownRoot)
          )
      )
      .child(
        h_flex().id("of-toolbar").h(28).flex_none().px(8).pb(4).gap(4).items_center().border_b(1).border_color(t.border)
          .child(toolBtn("of-new-file", "+ File", "New file in root", (_e, cx) => this.startPrompt({ kind: "new-file", dir: "" }, cx)))
          .child(toolBtn("of-new-dir", "+ Folder", "New folder in root", (_e, cx) => this.startPrompt({ kind: "new-folder", dir: "" }, cx)))
          .child(toolBtn("of-search", "Search", "Search files in workspace", () => openSearchModal()))
          .child(toolBtn("of-filter", "Filter", "Filter file tree", (_e, cx) => this.toggleFilter(cx), this.filterOpen))
          .child(div().flex_1())
          .child(toolBtn("of-refresh", "↻", "Refresh files", (_e, cx) => this.forceRefresh(cx)))
      )
      .when(this.filterOpen && Boolean(this.filterInput), (el) =>
        el.child(
          h_flex().id("of-filter-bar").px(8).py(5).gap(5).flex_none().items_center().border_b(1).border_color(t.border).bg(t.chrome)
            .on_key_down((e, cx) => {
              if (e.key === "escape") {
                cx.stop_propagation();
                this.toggleFilter(cx);
              }
            })
            .child(
              Input.new(this.filterInput)
                .flex_1().h(25).px(7).rounded(5).bg(t.background).border_1().border_color(t.input)
                .text_size(11.5).text_color(t.foreground)
            )
            .child(
              div().id("of-filter-clear").px(5).py(2).rounded(4).text_size(11).text_color(t.dim).cursor_pointer()
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                .tooltip("Close filter")
                .on_click((_e, cx) => this.toggleFilter(cx))
                .child("×")
            )
        )
      )
      .when(Boolean(this.notice), (el) => {
        const c = this.notice.ok ? t.done : t.blocked;
        return el.child(
          h_flex().id("of-notice").px(10).py(5).gap(6).flex_none().items_center()
            .bg(alpha(c, "1c")).border_b(1).border_color(alpha(c, "44"))
            .child(div().flex_1().min_w(0).text_size(11).text_color(this.notice.ok ? t.foreground : c).child(this.notice.text))
            .child(
              div().id("of-notice-x").px(4).text_size(11).text_color(t.dim).cursor_pointer()
                .on_click((_e, cx) => { this.notice = null; cx.notify(); })
                .child("×")
            )
        );
      })
      .child(
        v_flex().id("of-tree").flex_1().min_h(0).overflow_y_scrollbar().p(6).children(treeRows)
          .when(Boolean(this.error) || !treeRows.length, (el) =>
            el.child(
              div().p(8).text_size(12).text_color(t.dim).child(
                this.error ||
                (this.loading ? "Loading files…" : query ? "No matching files" : this.root ? "No files" : "No folder")
              )
            )
          )
          .when(this.limited, (el) =>
            el.child(div().p(8).text_size(11).text_color(t.dim).child("File list limited to 500 entries per folder and 5,000 total"))
          )
      );
  }
}
