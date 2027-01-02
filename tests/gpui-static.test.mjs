import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const modsRoot = resolve(here, "../mods");

function listModJsFiles() {
  const out = [];
  for (const mod of readdirSync(modsRoot).sort()) {
    if (!mod.startsWith("orbit-")) continue;
    const modDir = join(modsRoot, mod);
    if (!statSync(modDir).isDirectory()) continue;
    for (const file of readdirSync(modDir).sort()) {
      if (file.endsWith(".js")) out.push(join(modDir, file));
    }
  }
  return out;
}

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const INVALID_COLOR_RE = /["'](?:transparent|none|inherit|currentColor|white|black|red|blue|green|gray|grey|rgba?\([^"']*|hsla?\([^"']*)["']/;
const COLOR_CALL_RE = /\.(?:bg|border_color|text_color)\(([^)]*)\)/g;
const QUOTED_COLOR_CALL_RE = /\.(?:bg|border_color|text_color)\(\s*["']([^"']+)["']\s*\)/g;

test("Orbit mods use only valid GPUI colors (no transparent, named CSS, or rgb/hsl)", () => {
  const violations = [];
  for (const file of listModJsFiles()) {
    const rel = file.slice(modsRoot.length + 1);
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((line, idx) => {
      for (const m of line.matchAll(COLOR_CALL_RE)) {
        if (INVALID_COLOR_RE.test(m[1])) {
          violations.push(`${rel}:${idx + 1}: ${m[0]}`);
        }
      }
      for (const m of line.matchAll(QUOTED_COLOR_CALL_RE)) {
        if (!HEX_COLOR_RE.test(m[1])) {
          violations.push(`${rel}:${idx + 1}: invalid hex ${JSON.stringify(m[1])}`);
        }
      }
    });
  }
  assert.deepEqual(violations, []);
});

test("Orbit mods avoid Intl API (unsupported in QuickJS)", () => {
  const violations = [];
  for (const file of listModJsFiles()) {
    const rel = file.slice(modsRoot.length + 1);
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((line, idx) => {
      if (/\bIntl\./.test(line)) violations.push(`${rel}:${idx + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(violations, []);
});

test("Orbit local imports match exported symbols", () => {
  const violations = [];
  for (const file of listModJsFiles()) {
    const rel = file.slice(modsRoot.length + 1);
    const dir = dirname(file);
    const src = readFileSync(file, "utf8");
    for (const m of src.matchAll(/import\s*\{([^}]+)\}\s*from\s*"(\.\/[^"]+)"/g)) {
      const names = m[1].split(",").map((s) => s.trim().split(/\s+as\s+/)[0].trim()).filter(Boolean);
      const target = join(dir, m[2].slice(2));
      const tsrc = readFileSync(target, "utf8");
      const exported = new Set(
        [...tsrc.matchAll(/export\s+(?:async\s+)?(?:function|const|let|var|class)\s+([a-zA-Z0-9_]+)/g)].map((x) => x[1]),
      );
      for (const name of names) {
        if (!exported.has(name)) violations.push(`${rel}: missing export ${name} from ${m[2]}`);
      }
    }
  }
  assert.deepEqual(violations, []);
});

test("orbit-modal view-* calls match methods on OrbitModal", () => {
  const modalDir = join(modsRoot, "orbit-modal");
  const mainSrc = readFileSync(join(modalDir, "main.js"), "utf8");
  const methods = new Set([...mainSrc.matchAll(/^\s{2}([a-zA-Z0-9_]+)\s*\(/gm)].map((m) => m[1]));
  const violations = [];
  for (const file of readdirSync(modalDir).sort()) {
    if (!file.startsWith("view-") || !file.endsWith(".js")) continue;
    const src = readFileSync(join(modalDir, file), "utf8");
    const called = new Set([...src.matchAll(/\bmodal\.([a-zA-Z0-9_]+)\s*\(/g)].map((m) => m[1]));
    for (const name of called) {
      if (!methods.has(name)) violations.push(`orbit-modal/${file}: missing modal.${name}()`);
    }
  }
  assert.deepEqual(violations, []);
});
