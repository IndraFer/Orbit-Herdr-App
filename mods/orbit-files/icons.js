import { svg } from "gpui-kit";

const FOLDER_TOKEN = {
  src: "ansi2",
  app: "ansi6",
  lib: "ansi6",
  pkg: "ansi6",
  core: "ansi6",
  api: "ansi6",
  routes: "ansi6",
  server: "ansi6",
  backend: "ansi6",
  components: "ansi4",
  ui: "ansi4",
  views: "ansi4",
  pages: "ansi4",
  frontend: "ansi4",
  web: "ansi4",
  tests: "done",
  test: "done",
  __tests__: "done",
  spec: "done",
  e2e: "done",
  docs: "ansi5",
  doc: "ansi5",
  notes: "ansi5",
  ".obsidian": "ansi5",
  config: "accent",
  ".github": "accent",
  ".vscode": "ansi4",
  infra: "accent",
  deploy: "accent",
  docker: "ansi4",
  k8s: "ansi4",
  scripts: "ansi3",
  bin: "ansi3",
  tools: "ansi3",
  public: "ansi5",
  assets: "ansi5",
  static: "ansi5",
  images: "ansi5",
  img: "ansi5",
  media: "ansi5",
  data: "ansi4",
  db: "ansi4",
  database: "ansi4",
  migrations: "ansi4",
  prisma: "ansi4",
  sql: "ansi4",
};

const DIM_FOLDERS = new Set([
  "node_modules", ".venv", "venv", "dist", "build", "__pycache__",
  "target", ".next", ".nuxt", ".cache", "vendor",
]);

const EXACT_FILES = {
  dockerfile: { icon: "icons/docker.svg", token: "ansi4" },
  "docker-compose.yml": { icon: "icons/docker.svg", token: "ansi4" },
  "docker-compose.yaml": { icon: "icons/docker.svg", token: "ansi4" },
  "compose.yml": { icon: "icons/docker.svg", token: "ansi4" },
  "compose.yaml": { icon: "icons/docker.svg", token: "ansi4" },
  ".dockerignore": { icon: "icons/docker.svg", token: "dim" },
  "package.json": { icon: "icons/npm.svg", token: "ansi1" },
  "package-lock.json": { icon: "icons/npm.svg", token: "ansi1" },
  "pnpm-lock.yaml": { icon: "icons/pnpm.svg", token: "ansi3" },
  "yarn.lock": { icon: "icons/yarn.svg", token: "ansi6" },
  "bun.lock": { icon: "icons/bun.svg", token: "ansi3" },
  "bun.lockb": { icon: "icons/bun.svg", token: "ansi3" },
  "tsconfig.json": { icon: "icons/tsc.svg", token: "ansi4" },
  "pyproject.toml": { icon: "icons/python.svg", token: "ansi4" },
  "requirements.txt": { icon: "icons/python.svg", token: "ansi4" },
  "uv.lock": { icon: "icons/uv.svg", token: "ansi5" },
  "poetry.lock": { icon: "icons/poetry.svg", token: "ansi4" },
  "ruff.toml": { icon: "icons/ruff.svg", token: "ansi3" },
  "cargo.toml": { icon: "icons/cargo.svg", token: "ansi3" },
  "cargo.lock": { icon: "icons/cargo.svg", token: "ansi3" },
  "go.mod": { icon: "icons/go.svg", token: "ansi6" },
  "go.sum": { icon: "icons/go.svg", token: "ansi6" },
  "composer.json": { icon: "icons/composer.svg", token: "ansi3" },
  "composer.lock": { icon: "icons/composer.svg", token: "ansi3" },
  makefile: { icon: "icons/make.svg", token: "ansi3" },
  ".gitignore": { icon: "icons/git.svg", token: "ansi1" },
  ".gitattributes": { icon: "icons/git.svg", token: "ansi1" },
  ".gitmodules": { icon: "icons/git.svg", token: "ansi1" },
  "biome.json": { icon: "icons/biome.svg", token: "ansi4" },
  "schema.prisma": { icon: "icons/prisma.svg", token: "ansi6" },
  "pubspec.yaml": { icon: "icons/flutter.svg", token: "ansi4" },
  gemfile: { icon: "icons/ruby.svg", token: "ansi1" },
};

const EXT_FILES = {
  py: { icon: "icons/python.svg", token: "ansi4" },
  pyi: { icon: "icons/python.svg", token: "ansi4" },
  ipynb: { icon: "icons/jupyter.svg", token: "ansi3" },
  ts: { icon: "icons/tsc.svg", token: "ansi4" },
  tsx: { icon: "icons/tsc.svg", token: "ansi4" },
  mts: { icon: "icons/tsc.svg", token: "ansi4" },
  cts: { icon: "icons/tsc.svg", token: "ansi4" },
  js: { icon: "icons/node.svg", token: "ansi3" },
  jsx: { icon: "icons/node.svg", token: "ansi3" },
  mjs: { icon: "icons/node.svg", token: "ansi3" },
  cjs: { icon: "icons/node.svg", token: "ansi3" },
  go: { icon: "icons/go.svg", token: "ansi6" },
  rs: { icon: "icons/cargo.svg", token: "ansi3" },
  php: { icon: "icons/php.svg", token: "ansi5" },
  java: { icon: "icons/java.svg", token: "ansi3" },
  kt: { icon: "icons/kotlin.svg", token: "ansi5" },
  kts: { icon: "icons/kotlin.svg", token: "ansi5" },
  swift: { icon: "icons/swift.svg", token: "ansi1" },
  dart: { icon: "icons/dart.svg", token: "ansi4" },
  rb: { icon: "icons/ruby.svg", token: "ansi1" },
  lua: { icon: "icons/lua.svg", token: "ansi4" },
  zig: { icon: "icons/zig.svg", token: "ansi3" },
  r: { icon: "icons/r.svg", token: "ansi4" },
  sh: { icon: "icons/shell.svg", token: "ansi2" },
  zsh: { icon: "icons/shell.svg", token: "ansi2" },
  bash: { icon: "icons/shell.svg", token: "ansi2" },
  fish: { icon: "icons/shell.svg", token: "ansi2" },
  sql: { icon: "icons/psql.svg", token: "ansi4" },
  sqlite: { icon: "icons/sqlite3.svg", token: "ansi6" },
  db: { icon: "icons/sqlite3.svg", token: "ansi6" },
  tf: { icon: "icons/terraform.svg", token: "ansi5" },
  tfvars: { icon: "icons/terraform.svg", token: "ansi5" },
  prisma: { icon: "icons/prisma.svg", token: "ansi6" },
  astro: { icon: "icons/astro.svg", token: "ansi1" },
  md: { icon: "mods/workspace-chrome/file-text.svg", token: "ansi5" },
  mdx: { icon: "mods/workspace-chrome/file-text.svg", token: "ansi5" },
  txt: { icon: "mods/workspace-chrome/file-text.svg", token: "muted" },
  json: { icon: "mods/files/file.svg", token: "ansi3" },
  jsonc: { icon: "mods/files/file.svg", token: "ansi3" },
  yml: { icon: "mods/files/file.svg", token: "ansi5" },
  yaml: { icon: "mods/files/file.svg", token: "ansi5" },
  toml: { icon: "mods/workspace-chrome/settings.svg", token: "muted" },
  ini: { icon: "mods/workspace-chrome/settings.svg", token: "muted" },
  html: { icon: "mods/files/file.svg", token: "ansi1" },
  htm: { icon: "mods/files/file.svg", token: "ansi1" },
  vue: { icon: "mods/files/file.svg", token: "ansi2" },
  svelte: { icon: "mods/files/file.svg", token: "ansi1" },
  css: { icon: "mods/files/file.svg", token: "ansi6" },
  scss: { icon: "mods/files/file.svg", token: "ansi5" },
  less: { icon: "mods/files/file.svg", token: "ansi4" },
  xlsx: { icon: "mods/workspace-chrome/layers.svg", token: "ansi2" },
  xls: { icon: "mods/workspace-chrome/layers.svg", token: "ansi2" },
  csv: { icon: "mods/workspace-chrome/layers.svg", token: "ansi2" },
  tsv: { icon: "mods/workspace-chrome/layers.svg", token: "ansi2" },
  pdf: { icon: "mods/workspace-chrome/file-text.svg", token: "ansi1" },
  png: { icon: "mods/files/file.svg", token: "ansi5" },
  jpg: { icon: "mods/files/file.svg", token: "ansi5" },
  jpeg: { icon: "mods/files/file.svg", token: "ansi5" },
  webp: { icon: "mods/files/file.svg", token: "ansi5" },
  gif: { icon: "mods/files/file.svg", token: "ansi5" },
  svg: { icon: "mods/files/file.svg", token: "ansi3" },
  mq5: { icon: "icons/cmake.svg", token: "ansi6" },
  mq4: { icon: "icons/cmake.svg", token: "ansi6" },
};

function resolveColor(t, token, fallback) {
  return t[token] ?? fallback ?? t.muted;
}

export function entryIcon(name, isDir, t) {
  const lower = String(name ?? "").toLowerCase();
  if (isDir) {
    if (DIM_FOLDERS.has(lower)) {
      return svg("mods/files/folder.svg").size(14).flex_none().text_color(t.dim).opacity(0.65);
    }
    const token = FOLDER_TOKEN[lower] ?? "ansi3";
    return svg("mods/files/folder.svg").size(14).flex_none().text_color(resolveColor(t, token, t.accent));
  }

  if (EXACT_FILES[lower]) {
    const spec = EXACT_FILES[lower];
    return svg(spec.icon).size(14).flex_none().text_color(resolveColor(t, spec.token, t.muted));
  }
  if (lower.startsWith(".env")) {
    return svg("mods/workspace-chrome/settings.svg").size(14).flex_none().text_color(resolveColor(t, "ansi3", t.working));
  }
  if (lower.startsWith("dockerfile")) {
    return svg("icons/docker.svg").size(14).flex_none().text_color(resolveColor(t, "ansi4", t.accent));
  }
  if (lower.startsWith("vite.config")) {
    return svg("icons/vite.svg").size(14).flex_none().text_color(resolveColor(t, "accent", t.ansi5));
  }
  if (lower.startsWith("next.config")) {
    return svg("icons/next.svg").size(14).flex_none().text_color(t.foreground);
  }
  if (lower.startsWith("eslint") || lower.startsWith(".eslint")) {
    return svg("icons/eslint.svg").size(14).flex_none().text_color(resolveColor(t, "accent", t.ansi5));
  }
  if (lower.startsWith("prettier") || lower.startsWith(".prettier")) {
    return svg("icons/prettier.svg").size(14).flex_none().text_color(resolveColor(t, "ansi3", t.working));
  }

  const dot = lower.lastIndexOf(".");
  if (dot > 0) {
    const ext = lower.slice(dot + 1);
    if (EXT_FILES[ext]) {
      const spec = EXT_FILES[ext];
      return svg(spec.icon).size(14).flex_none().text_color(resolveColor(t, spec.token, t.muted));
    }
  }

  return svg("mods/files/file.svg").size(14).flex_none().text_color(t.muted);
}
