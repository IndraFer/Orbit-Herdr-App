import { exec } from "herdr";

// Vibrant palette for general/non-code folders.
const FOLDER_COLORS = ["#22a99a", "#5b8def", "#8b7cf6", "#e3814f", "#3fae6a", "#d9649a", "#0ea5e9", "#eab308"];

function hashColor(name) {
  let h = 0;
  for (const ch of String(name ?? "")) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return FOLDER_COLORS[Math.abs(h) % FOLDER_COLORS.length];
}

export function fallbackBadge(name) {
  return { icon: "mods/workspace-chrome/folder.svg", color: hashColor(name), label: "Workspace" };
}

// Detect dominant tech stack or workspace kind from folder file entries (never misclassifying subdirectory names).
export async function detectFolderBadge(folderPath, name) {
  if (!folderPath) return fallbackBadge(name);
  try {
    const res = await exec("sh", ["-c", 'ls -1Ap "$1" 2>/dev/null | head -n 120', "detect", folderPath], { timeout: 3000 });
    if (res.code !== 0) return fallbackBadge(name);
    const rawEntries = res.stdout.split("\n").map((s) => s.trim()).filter(Boolean);
    const dirs = new Set(rawEntries.filter((e) => e.endsWith("/")).map((e) => e.slice(0, -1).toLowerCase()));
    const files = rawEntries.filter((e) => !e.endsWith("/"));
    const set = new Set(files.map((e) => e.toLowerCase()));

    if (dirs.has(".obsidian")) return { icon: "mods/workspace-chrome/file-text.svg", color: "#8b5cf6", label: "Obsidian Vault" };
    if (set.has("cargo.toml")) return { icon: "icons/cargo.svg", color: "#d96b38", label: "Rust" };
    if (set.has("go.mod")) return { icon: "icons/go.svg", color: "#00add8", label: "Go" };
    if (set.has("pubspec.yaml")) return { icon: "icons/flutter.svg", color: "#02569b", label: "Flutter / Dart" };
    if (set.has("composer.json") || files.some((e) => e.endsWith(".php"))) return { icon: "icons/php.svg", color: "#777bb4", label: "PHP" };
    if (files.some((e) => /^next\.config\./i.test(e))) return { icon: "icons/next.svg", color: "#64748b", label: "Next.js" };
    if (files.some((e) => /^nuxt\.config\./i.test(e))) return { icon: "icons/nuxt.svg", color: "#00dc82", label: "Nuxt" };
    if (files.some((e) => /^astro\.config\./i.test(e))) return { icon: "icons/astro.svg", color: "#ff5d01", label: "Astro" };
    if (files.some((e) => /^vite\.config\./i.test(e))) return { icon: "icons/vite.svg", color: "#646cff", label: "Vite" };
    if (set.has("tsconfig.json")) return { icon: "icons/tsc.svg", color: "#3178c6", label: "TypeScript" };
    if (set.has("package.json")) return { icon: "icons/node.svg", color: "#d99b00", label: "JavaScript / Node" };
    if (set.has("pyproject.toml") || set.has("requirements.txt") || set.has("setup.py") || set.has("pipfile")) {
      return { icon: "icons/python.svg", color: "#3776ab", label: "Python" };
    }
    if (set.has("pom.xml") || set.has("build.gradle") || set.has("build.gradle.kts")) {
      return { icon: "icons/java.svg", color: "#e76f00", label: "Java / Gradle" };
    }
    if (set.has("package.swift")) return { icon: "icons/swift.svg", color: "#f05138", label: "Swift" };
    if (set.has("gemfile")) return { icon: "icons/ruby.svg", color: "#cc342d", label: "Ruby" };
    if (set.has("build.zig")) return { icon: "icons/zig.svg", color: "#f7a41d", label: "Zig" };
    if (files.some((e) => e.endsWith(".tf"))) return { icon: "icons/terraform.svg", color: "#7b42bc", label: "Terraform" };
    if (set.has("dockerfile") || set.has("docker-compose.yml") || set.has("docker-compose.yaml") || set.has("compose.yml") || set.has("compose.yaml")) {
      return { icon: "icons/docker.svg", color: "#2496ed", label: "Docker" };
    }

    const counts = {};
    for (const e of files) {
      if (e.startsWith(".")) continue;
      const idx = e.lastIndexOf(".");
      if (idx <= 0) continue;
      const ext = e.slice(idx + 1).toLowerCase();
      counts[ext] = (counts[ext] ?? 0) + 1;
    }
    const topExt = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0];
    if (topExt === "py") return { icon: "icons/python.svg", color: "#3776ab", label: "Python" };
    if (topExt === "ts" || topExt === "tsx") return { icon: "icons/tsc.svg", color: "#3178c6", label: "TypeScript" };
    if (topExt === "js" || topExt === "jsx" || topExt === "mjs") return { icon: "icons/node.svg", color: "#d99b00", label: "JavaScript" };
    if (topExt === "go") return { icon: "icons/go.svg", color: "#00add8", label: "Go" };
    if (topExt === "rs") return { icon: "icons/cargo.svg", color: "#d96b38", label: "Rust" };
    if (topExt === "php") return { icon: "icons/php.svg", color: "#777bb4", label: "PHP" };
    if (topExt === "md" || topExt === "txt") return { icon: "mods/workspace-chrome/file-text.svg", color: "#8b5cf6", label: "Notes / Docs" };
    if (["xlsx", "xls", "csv", "tsv", "pdf"].includes(topExt)) return { icon: "mods/workspace-chrome/layers.svg", color: "#10b981", label: "Data / Docs" };
    if (topExt === "sh" || topExt === "zsh") return { icon: "icons/shell.svg", color: "#4eaa25", label: "Shell" };
    if (topExt === "sql") return { icon: "icons/psql.svg", color: "#336791", label: "SQL / DB" };
    if (topExt === "mq5" || topExt === "mq4") return { icon: "icons/cmake.svg", color: "#0ea5e9", label: "MQL / EA" };

    return fallbackBadge(name);
  } catch {
    return fallbackBadge(name);
  }
}
