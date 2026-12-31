import { svg } from "gpui-kit";

const FOLDER_COLOR = {
  src: "#22c55e",
  app: "#14b8a6",
  lib: "#14b8a6",
  pkg: "#14b8a6",
  core: "#14b8a6",
  api: "#06b6d4",
  routes: "#06b6d4",
  server: "#06b6d4",
  backend: "#06b6d4",
  components: "#3b82f6",
  ui: "#3b82f6",
  views: "#3b82f6",
  pages: "#3b82f6",
  frontend: "#3b82f6",
  web: "#3b82f6",
  tests: "#10b981",
  test: "#10b981",
  __tests__: "#10b981",
  spec: "#10b981",
  e2e: "#10b981",
  docs: "#8b5cf6",
  doc: "#8b5cf6",
  notes: "#8b5cf6",
  ".obsidian": "#8b5cf6",
  config: "#6366f1",
  ".github": "#6366f1",
  ".vscode": "#3b82f6",
  infra: "#6366f1",
  deploy: "#6366f1",
  docker: "#2496ed",
  k8s: "#326ce5",
  scripts: "#f59e0b",
  bin: "#f59e0b",
  tools: "#f59e0b",
  public: "#ec4899",
  assets: "#ec4899",
  static: "#ec4899",
  images: "#ec4899",
  img: "#ec4899",
  media: "#ec4899",
  data: "#336791",
  db: "#336791",
  database: "#336791",
  migrations: "#336791",
  prisma: "#336791",
  sql: "#336791",
};

const DIM_FOLDERS = new Set(["node_modules", ".venv", "venv", "dist", "build", "__pycache__", "target", ".next", ".nuxt", ".cache", "vendor"]);

const EXACT_FILES = {
  dockerfile: { icon: "icons/docker.svg", color: "#2496ed" },
  "docker-compose.yml": { icon: "icons/docker.svg", color: "#2496ed" },
  "docker-compose.yaml": { icon: "icons/docker.svg", color: "#2496ed" },
  "compose.yml": { icon: "icons/docker.svg", color: "#2496ed" },
  "compose.yaml": { icon: "icons/docker.svg", color: "#2496ed" },
  ".dockerignore": { icon: "icons/docker.svg", color: "#64748b" },
  "package.json": { icon: "icons/npm.svg", color: "#cb3837" },
  "package-lock.json": { icon: "icons/npm.svg", color: "#cb3837" },
  "pnpm-lock.yaml": { icon: "icons/pnpm.svg", color: "#f69220" },
  "yarn.lock": { icon: "icons/yarn.svg", color: "#2c8ebb" },
  "bun.lock": { icon: "icons/bun.svg", color: "#f59e0b" },
  "bun.lockb": { icon: "icons/bun.svg", color: "#f59e0b" },
  "tsconfig.json": { icon: "icons/tsc.svg", color: "#3178c6" },
  "pyproject.toml": { icon: "icons/python.svg", color: "#3776ab" },
  "requirements.txt": { icon: "icons/python.svg", color: "#3776ab" },
  "uv.lock": { icon: "icons/uv.svg", color: "#a855f7" },
  "poetry.lock": { icon: "icons/poetry.svg", color: "#60a5fa" },
  "ruff.toml": { icon: "icons/ruff.svg", color: "#ca8a04" },
  "cargo.toml": { icon: "icons/cargo.svg", color: "#d96b38" },
  "cargo.lock": { icon: "icons/cargo.svg", color: "#d96b38" },
  "go.mod": { icon: "icons/go.svg", color: "#00add8" },
  "go.sum": { icon: "icons/go.svg", color: "#00add8" },
  "composer.json": { icon: "icons/composer.svg", color: "#885630" },
  "composer.lock": { icon: "icons/composer.svg", color: "#885630" },
  makefile: { icon: "icons/make.svg", color: "#f59e0b" },
  ".gitignore": { icon: "icons/git.svg", color: "#f05032" },
  ".gitattributes": { icon: "icons/git.svg", color: "#f05032" },
  ".gitmodules": { icon: "icons/git.svg", color: "#f05032" },
  "biome.json": { icon: "icons/biome.svg", color: "#60a5fa" },
  "schema.prisma": { icon: "icons/prisma.svg", color: "#0ea5e9" },
  "pubspec.yaml": { icon: "icons/flutter.svg", color: "#02569b" },
  gemfile: { icon: "icons/ruby.svg", color: "#cc342d" },
};

const EXT_FILES = {
  py: { icon: "icons/python.svg", color: "#3776ab" },
  pyi: { icon: "icons/python.svg", color: "#3776ab" },
  ipynb: { icon: "icons/jupyter.svg", color: "#f37626" },
  ts: { icon: "icons/tsc.svg", color: "#3178c6" },
  tsx: { icon: "icons/tsc.svg", color: "#3178c6" },
  mts: { icon: "icons/tsc.svg", color: "#3178c6" },
  cts: { icon: "icons/tsc.svg", color: "#3178c6" },
  js: { icon: "icons/node.svg", color: "#d99b00" },
  jsx: { icon: "icons/node.svg", color: "#d99b00" },
  mjs: { icon: "icons/node.svg", color: "#d99b00" },
  cjs: { icon: "icons/node.svg", color: "#d99b00" },
  go: { icon: "icons/go.svg", color: "#00add8" },
  rs: { icon: "icons/cargo.svg", color: "#d96b38" },
  php: { icon: "icons/php.svg", color: "#777bb4" },
  java: { icon: "icons/java.svg", color: "#e76f00" },
  kt: { icon: "icons/kotlin.svg", color: "#7f52ff" },
  kts: { icon: "icons/kotlin.svg", color: "#7f52ff" },
  swift: { icon: "icons/swift.svg", color: "#f05138" },
  dart: { icon: "icons/dart.svg", color: "#0175c2" },
  rb: { icon: "icons/ruby.svg", color: "#cc342d" },
  lua: { icon: "icons/lua.svg", color: "#3b82f6" },
  zig: { icon: "icons/zig.svg", color: "#f7a41d" },
  r: { icon: "icons/r.svg", color: "#276dc3" },
  sh: { icon: "icons/shell.svg", color: "#4eaa25" },
  zsh: { icon: "icons/shell.svg", color: "#4eaa25" },
  bash: { icon: "icons/shell.svg", color: "#4eaa25" },
  fish: { icon: "icons/shell.svg", color: "#4eaa25" },
  sql: { icon: "icons/psql.svg", color: "#336791" },
  sqlite: { icon: "icons/sqlite3.svg", color: "#0ea5e9" },
  db: { icon: "icons/sqlite3.svg", color: "#0ea5e9" },
  tf: { icon: "icons/terraform.svg", color: "#7b42bc" },
  tfvars: { icon: "icons/terraform.svg", color: "#7b42bc" },
  prisma: { icon: "icons/prisma.svg", color: "#0ea5e9" },
  astro: { icon: "icons/astro.svg", color: "#ff5d01" },
  md: { icon: "mods/workspace-chrome/file-text.svg", color: "#8b5cf6" },
  mdx: { icon: "mods/workspace-chrome/file-text.svg", color: "#8b5cf6" },
  txt: { icon: "mods/workspace-chrome/file-text.svg", color: "#64748b" },
  json: { icon: "mods/files/file.svg", color: "#ca8a04" },
  jsonc: { icon: "mods/files/file.svg", color: "#ca8a04" },
  yml: { icon: "mods/files/file.svg", color: "#ec4899" },
  yaml: { icon: "mods/files/file.svg", color: "#ec4899" },
  toml: { icon: "mods/workspace-chrome/settings.svg", color: "#64748b" },
  ini: { icon: "mods/workspace-chrome/settings.svg", color: "#64748b" },
  html: { icon: "mods/files/file.svg", color: "#f97316" },
  htm: { icon: "mods/files/file.svg", color: "#f97316" },
  vue: { icon: "mods/files/file.svg", color: "#10b981" },
  svelte: { icon: "mods/files/file.svg", color: "#f97316" },
  css: { icon: "mods/files/file.svg", color: "#38bdf8" },
  scss: { icon: "mods/files/file.svg", color: "#ec4899" },
  less: { icon: "mods/files/file.svg", color: "#3b82f6" },
  xlsx: { icon: "mods/workspace-chrome/layers.svg", color: "#10b981" },
  xls: { icon: "mods/workspace-chrome/layers.svg", color: "#10b981" },
  csv: { icon: "mods/workspace-chrome/layers.svg", color: "#10b981" },
  tsv: { icon: "mods/workspace-chrome/layers.svg", color: "#10b981" },
  pdf: { icon: "mods/workspace-chrome/file-text.svg", color: "#ef4444" },
  png: { icon: "mods/files/file.svg", color: "#a855f7" },
  jpg: { icon: "mods/files/file.svg", color: "#a855f7" },
  jpeg: { icon: "mods/files/file.svg", color: "#a855f7" },
  webp: { icon: "mods/files/file.svg", color: "#a855f7" },
  gif: { icon: "mods/files/file.svg", color: "#a855f7" },
  svg: { icon: "mods/files/file.svg", color: "#f59e0b" },
  mq5: { icon: "icons/cmake.svg", color: "#0ea5e9" },
  mq4: { icon: "icons/cmake.svg", color: "#0ea5e9" },
};

export function entryIcon(name, isDir, t) {
  const lower = String(name ?? "").toLowerCase();
  if (isDir) {
    if (DIM_FOLDERS.has(lower)) {
      return svg("mods/files/folder.svg").size(14).flex_none().text_color(t.dim).opacity(0.65);
    }
    const color = FOLDER_COLOR[lower] ?? "#d99b00";
    return svg("mods/files/folder.svg").size(14).flex_none().text_color(color);
  }

  if (EXACT_FILES[lower]) {
    const spec = EXACT_FILES[lower];
    return svg(spec.icon).size(14).flex_none().text_color(spec.color);
  }
  if (lower.startsWith(".env")) {
    return svg("mods/workspace-chrome/settings.svg").size(14).flex_none().text_color("#eab308");
  }
  if (lower.startsWith("dockerfile")) {
    return svg("icons/docker.svg").size(14).flex_none().text_color("#2496ed");
  }
  if (lower.startsWith("vite.config")) {
    return svg("icons/vite.svg").size(14).flex_none().text_color("#646cff");
  }
  if (lower.startsWith("next.config")) {
    return svg("icons/next.svg").size(14).flex_none().text_color(t.foreground);
  }
  if (lower.startsWith("eslint") || lower.startsWith(".eslint")) {
    return svg("icons/eslint.svg").size(14).flex_none().text_color("#6366f1");
  }
  if (lower.startsWith("prettier") || lower.startsWith(".prettier")) {
    return svg("icons/prettier.svg").size(14).flex_none().text_color("#f59e0b");
  }

  const dot = lower.lastIndexOf(".");
  if (dot > 0) {
    const ext = lower.slice(dot + 1);
    if (EXT_FILES[ext]) {
      const spec = EXT_FILES[ext];
      return svg(spec.icon).size(14).flex_none().text_color(spec.color);
    }
  }

  return svg("mods/files/file.svg").size(14).flex_none().text_color(t.muted);
}
