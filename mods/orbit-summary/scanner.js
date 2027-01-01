import { appHome, checking, exec, hc, readTextFile, setShared, shared } from "herdr";

const AT_ONCE = 4;

export function normalizePath(p) {
  return (p ?? "").replace(/\/+$/, "");
}

export function stripAnsi(text) {
  return (text ?? "")
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\r/g, "");
}

const BORDER_RE = /^\s*[─━═┄┈\-_=~•·│┃╭╮╰╯┌┐└┘├┤┬┴┼]{6,}\s*$/;
const STATUS_NOISE_RE = /^(?:\[hc\]\s|↑[\d.,]+[kKmMbB]?\s+↓[\d.,]+[kKmMbB]?)/i;

function parseBorderedTuiDialog(rawLines) {
  // 1) Pi ExtensionSelectorComponent (ask_input select / confirm, trust prompts, etc.)
  //    Renders: ───── / blank / Title / blank / → Opt 1 /   Opt 2 / blank / ↑↓ navigate  enter select  esc cancel / ─────
  for (let h = rawLines.length - 1; h >= 0; h--) {
    const hint = rawLines[h].trim();
    const isSelectHint = /(?:↑↓|navigate).*(?:select|confirm)/i.test(hint) && /cancel|esc/i.test(hint);
    const isInputHint = /\bsubmit\b/i.test(hint) && /cancel|esc/i.test(hint);
    if (!isSelectHint && !isInputHint) continue;

    // Walk up to the opening border of this dialog (max 36 lines above hint)
    let topBorder = -1;
    for (let i = h - 1; i >= Math.max(0, h - 36); i--) {
      if (BORDER_RE.test(rawLines[i])) {
        topBorder = i;
        break;
      }
    }
    const start = topBorder >= 0 ? topBorder + 1 : Math.max(0, h - 22);
    const block = rawLines.slice(start, h);

    if (isSelectHint) {
      // Find the cursor row (e.g. " → Option A" or " ❯ Option A")
      let cursorIdx = -1;
      for (let i = 0; i < block.length; i++) {
        if (/^\s*[→❯›▶]\s+\S/.test(block[i])) {
          cursorIdx = i;
          break;
        }
      }
      if (cursorIdx >= 0) {
        // Expand contiguous non-blank option block around cursorIdx
        let optStart = cursorIdx;
        while (optStart > 0 && block[optStart - 1].trim() !== "" && !BORDER_RE.test(block[optStart - 1])) {
          optStart--;
        }
        let optEnd = cursorIdx;
        while (optEnd + 1 < block.length && block[optEnd + 1].trim() !== "" && !BORDER_RE.test(block[optEnd + 1])) {
          optEnd++;
        }

        const optRows = [];
        let selectedPos = 0;
        for (let i = optStart; i <= optEnd; i++) {
          const line = block[i];
          if (/^\s*\(\d+\/\d+\)\s*$/.test(line)) continue; // scroll indicator "(3/12)"
          const isCur = /^\s*[→❯›▶]\s+/.test(line);
          const label = line.replace(/^\s*(?:[→❯›▶]\s+)?/, "").trim();
          if (!label) continue;
          if (isCur) selectedPos = optRows.length;
          optRows.push({ label });
        }

        if (optRows.length > 0) {
          const titleLines = block
            .slice(0, optStart)
            .map((l) => l.trim())
            .filter((l) => l.length > 0 && !BORDER_RE.test(l));
          const question = titleLines.join(" — ").trim() || "Select an option";
          const options = optRows.slice(0, 8).map((o, idx) => {
            const delta = idx - selectedPos;
            const keys = delta > 0
              ? [...Array(delta).fill("down"), "enter"]
              : delta < 0
                ? [...Array(-delta).fill("up"), "enter"]
                : ["enter"];
            return { key: String(idx + 1), label: o.label, keys };
          });
          const labelsLower = options.map((o) => o.label.toLowerCase());
          const isYesNo = labelsLower.length === 2 && labelsLower.includes("yes") && labelsLower.includes("no");
          const kind = isYesNo || /\b(approve|allow|permission|confirm|proceed|delete|overwrite|trust|destructive)\b/i.test(question)
            ? "APPROVAL"
            : "QUESTION";
          const snippet = [...titleLines, ...optRows.map((o, i) => `${i === selectedPos ? "→" : " "} ${o.label}`)].join("\n");
          return { kind, question, context: "", options, snippet, updatedAt: Date.now() };
        }
      }
    }

    if (isInputHint) {
      const contentLines = block
        .map((l) => l.trim())
        .filter((l) => l.length > 0 && !BORDER_RE.test(l) && !/^[>❯›]\s*$/.test(l));
      const question = contentLines[0] || "Waiting for text input";
      return {
        kind: "QUESTION",
        question,
        context: contentLines.slice(1).join(" ").trim(),
        options: [],
        snippet: contentLines.join("\n"),
        updatedAt: Date.now(),
      };
    }
  }
  return null;
}

export function extractAskFromScreen(raw) {
  const clean = stripAnsi(raw);
  const rawLines = clean
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => !/^\[hc\]\s+/i.test(l.trim()));

  // First try structured TUI dialog detection (Pi ExtensionSelectorComponent / ExtensionInputComponent)
  const tuiDialog = parseBorderedTuiDialog(rawLines);
  if (tuiDialog) return tuiDialog;

  // Fallback: standard numbered prompts & [y/n] prompts (Antigravity, Claude Code, Codex, OpenCode, shell)
  const lines = rawLines.filter((l) => {
    const t = l.trim();
    return t.length > 0 && !BORDER_RE.test(t) && !STATUS_NOISE_RE.test(t);
  });

  const tail = lines.slice(-22);
  const options = [];
  const seenKeys = new Set();
  let kind = "QUESTION";

  for (const line of tail) {
    const m = line.match(/^\s*(?:[❯›>*•▶→]\s*)?(?:\[(\d+)\]|(\d+)[.)])\s+(.{2,120})$/);
    if (m) {
      const key = m[1] || m[2];
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        options.push({ key, label: m[3].trim(), keys: null });
      }
    }
  }

  const joined = tail.join("\n");
  if (/\b(approve|allow|permission|confirm|proceed|continue|run command|execute|destructive|creation of|overwrite|delete)\b/i.test(joined)) {
    kind = "APPROVAL";
  }
  if (!options.length && /[\[(]\s*(?:y\/n|Y\/n|y\/N|yes\/no)\s*[\])]/i.test(joined)) {
    options.push({ key: "y", label: "Yes (y)", keys: null }, { key: "n", label: "No (n)", keys: null });
    kind = "APPROVAL";
  }

  const nonOption = tail.filter((l) => !/^\s*(?:[❯›>*•▶→]\s*)?(?:\[\d+\]|\d+[.)])\s+/.test(l));
  const question =
    [...nonOption].reverse().find((l) => /\?\s*$/.test(l.trim())) ||
    nonOption[nonOption.length - 1] ||
    tail[tail.length - 1] ||
    "Waiting for input";

  return {
    kind,
    question: question.trim(),
    context: nonOption.slice(-4, -1).join(" ").trim(),
    options: options.slice(0, 6),
    snippet: tail.slice(-10).join("\n"),
    updatedAt: Date.now(),
  };
}

export async function readAgentAsk(address) {
  try {
    const res = await hc(["read", address, "--json"]);
    if (res.code !== 0) return null;
    let screenText = res.stdout;
    try {
      const parsed = JSON.parse(res.stdout);
      if (typeof parsed?.text === "string") screenText = parsed.text;
    } catch {}
    return extractAskFromScreen(screenText);
  } catch {
    return null;
  }
}

export async function sendQuickReply(address, text, keys = null) {
  if (Array.isArray(keys) && keys.length > 0) {
    const res = await hc(["keys", "--json", address, ...keys]);
    if (res.code === 0) return { code: 0, stderr: "" };
    let errMsg = res.stderr?.trim() || res.stdout?.trim() || "Failed to send keys.";
    try {
      const parsed = JSON.parse(res.stdout || res.stderr || "{}");
      errMsg = parsed?.error?.message || parsed?.error || errMsg;
    } catch {}
    return { code: res.code, stderr: String(errMsg) };
  }
  const cleanText = String(text ?? "").replace(/[\r\n]+$/, "");
  if (!cleanText) return { code: 1, stderr: "Empty message." };
  const res = await hc(["send", "--force", "--json", address, cleanText]);
  if (res.code === 0) return { code: 0, stderr: "" };
  let errMsg = res.stderr?.trim() || res.stdout?.trim() || "Failed to send message.";
  try {
    const parsed = JSON.parse(res.stdout || res.stderr || "{}");
    errMsg = parsed?.error?.message || parsed?.error || errMsg;
  } catch {}
  return { code: res.code, stderr: String(errMsg) };
}

function parseRemote(url, remotesCfg) {
  if (!url) return { provider: "local", label: "LOCAL", host: null, owner: null, repo: null };
  let host = null, pathPart = null;
  const sshMatch = url.match(/^(?:ssh:\/\/)?[^@]+@([^:/]+)(?::\d+)?[:/](.+?)(?:\.git)?$/);
  const httpMatch = url.match(/^https?:\/\/([^/]+)\/(.+?)(?:\.git)?$/);
  if (httpMatch) {
    host = httpMatch[1].toLowerCase();
    pathPart = httpMatch[2];
  } else if (sshMatch) {
    host = sshMatch[1].toLowerCase();
    pathPart = sshMatch[2];
  }
  const segs = (pathPart ?? "").split("/").filter(Boolean);
  const owner = segs.length >= 2 ? segs[segs.length - 2] : null;
  const repo = segs.length >= 2 ? segs[segs.length - 1] : null;

  if (host === "github.com") return { provider: "github", label: "GitHub", host, owner, repo };
  for (const kind of ["forgejo", "gitea"]) {
    const instances = remotesCfg?.[kind]?.instances ?? [];
    const hit = instances.find((inst) => inst?.host && host?.includes(String(inst.host).toLowerCase()));
    if (hit) return { provider: kind, label: kind === "forgejo" ? "Forgejo" : "Gitea", host, owner, repo, instance: hit };
  }
  if (host?.includes("codeberg.org")) return { provider: "forgejo", label: "Forgejo", host, owner, repo };
  return { provider: host ? "git" : "local", label: host ? "Remote" : "LOCAL", host, owner, repo };
}

async function fetchRemoteItems(cwd, remote, remotesCfg) {
  if (!remote || remote.provider === "local" || !remote.owner || !remote.repo) return { prs: [], issues: [] };

  if (remote.provider === "github" && remotesCfg?.github?.enabled !== false) {
    const cli = remotesCfg?.github?.cli || "gh";
    const [prR, issR] = await Promise.allSettled([
      exec(cli, ["pr", "list", "--limit", "8", "--json", "number,title,isDraft,reviewDecision,url,author,headRefName"], { cwd, timeout: 8000 }),
      exec(cli, ["issue", "list", "--limit", "8", "--json", "number,title,labels,author,url"], { cwd, timeout: 8000 }),
    ]);
    let prs = [], issues = [];
    if (prR.status === "fulfilled" && prR.value.code === 0 && prR.value.stdout.trim().startsWith("[")) {
      try {
        prs = JSON.parse(prR.value.stdout).map((pr) => ({
          provider: "GitHub",
          number: pr.number,
          title: pr.title,
          draft: Boolean(pr.isDraft),
          review: pr.reviewDecision || "",
          author: pr.author?.login || "",
          branch: pr.headRefName || "",
          url: pr.url || "",
        }));
      } catch {}
    }
    if (issR.status === "fulfilled" && issR.value.code === 0 && issR.value.stdout.trim().startsWith("[")) {
      try {
        issues = JSON.parse(issR.value.stdout).map((it) => ({
          provider: "GitHub",
          number: it.number,
          title: it.title,
          author: it.author?.login || "",
          labels: (it.labels ?? []).map((l) => l?.name).filter(Boolean).slice(0, 3),
          url: it.url || "",
        }));
      } catch {}
    }
    return { prs, issues };
  }

  if ((remote.provider === "forgejo" || remote.provider === "gitea") && remotesCfg?.[remote.provider]?.enabled && remote.instance) {
    const base = String(remote.instance.baseUrl || `https://${remote.instance.host}`).replace(/\/+$/, "");
    const headers = { Accept: "application/json" };
    if (remote.instance.token) headers.Authorization = `token ${remote.instance.token}`;
    const label = remote.provider === "forgejo" ? "Forgejo" : "Gitea";
    const [prR, issR] = await Promise.allSettled([
      fetch(`${base}/api/v1/repos/${remote.owner}/${remote.repo}/pulls?state=open&limit=8`, { headers }).then((r) => (r.ok ? r.json() : [])),
      fetch(`${base}/api/v1/repos/${remote.owner}/${remote.repo}/issues?state=open&type=issues&limit=8`, { headers }).then((r) => (r.ok ? r.json() : [])),
    ]);
    const prs = prR.status === "fulfilled" && Array.isArray(prR.value)
      ? prR.value.map((pr) => ({
          provider: label,
          number: pr.number,
          title: pr.title,
          draft: Boolean(pr.draft),
          review: "",
          author: pr.user?.login || "",
          branch: pr.head?.ref || "",
          url: pr.html_url || "",
        }))
      : [];
    const issues = issR.status === "fulfilled" && Array.isArray(issR.value)
      ? issR.value.map((it) => ({
          provider: label,
          number: it.number,
          title: it.title,
          author: it.user?.login || "",
          labels: (it.labels ?? []).map((l) => l?.name).filter(Boolean).slice(0, 3),
          url: it.html_url || "",
        }))
      : [];
    return { prs, issues };
  }

  return { prs: [], issues: [] };
}

function parseShortstat(str) {
  const ins = Number(str.match(/(\d+)\s+insertion/)?.[1] ?? 0);
  const del = Number(str.match(/(\d+)\s+deletion/)?.[1] ?? 0);
  return { added: ins, deleted: del };
}

async function scanOneRepo(folder, remotesCfg, checkRemotes) {
  const cwd = normalizePath(folder);
  try {
    const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, timeout: 5000 });
    if (top.code !== 0) return null;

    const [branchR, statusR, aheadR, remoteR, logR] = await Promise.all([
      exec("git", ["symbolic-ref", "--short", "-q", "HEAD"], { cwd, timeout: 5000 }),
      exec("git", ["status", "--porcelain"], { cwd, timeout: 6000 }),
      exec("git", ["rev-list", "--left-right", "--count", "HEAD...@{upstream}"], { cwd, timeout: 5000 }),
      exec("git", ["remote", "get-url", "origin"], { cwd, timeout: 4000 }),
      exec("git", ["log", "-n", "3", "--pretty=format:%h|%ar|%s"], { cwd, timeout: 4000 }),
    ]);

    const branch = branchR.code === 0 ? branchR.stdout.trim() : "(detached)";
    const statusLines = statusR.code === 0 ? statusR.stdout.split("\n").filter((l) => l.trim().length > 0) : [];
    const dirty = statusLines.length;
    const files = statusLines.slice(0, 12).map((l) => ({
      code: l.slice(0, 2).trim() || "M",
      path: l.slice(3).trim(),
    }));
    let added = 0, deleted = 0;
    if (dirty > 0) {
      const statR = await exec("git", ["diff", "--shortstat"], { cwd, timeout: 4000 }).catch(() => null);
      if (statR?.code === 0) {
        const parsed = parseShortstat(statR.stdout);
        added = parsed.added;
        deleted = parsed.deleted;
      }
    }

    const [ahead, behind] = aheadR.code === 0 ? aheadR.stdout.trim().split(/\s+/).map(Number) : [0, 0];
    const remoteUrl = remoteR.code === 0 ? remoteR.stdout.trim() : "";
    const remote = parseRemote(remoteUrl, remotesCfg);
    const commits = logR.code === 0
      ? logR.stdout.split("\n").filter(Boolean).map((line) => {
          const [hash, when, ...rest] = line.split("|");
          return { hash, when, subject: rest.join("|") };
        })
      : [];
    const { prs, issues } = checkRemotes ? await fetchRemoteItems(cwd, remote, remotesCfg) : { prs: [], issues: [] };

    return {
      path: cwd,
      name: cwd.split("/").pop() || cwd,
      branch,
      dirty,
      added,
      deleted,
      files,
      ahead: Number.isFinite(ahead) ? ahead : 0,
      behind: Number.isFinite(behind) ? behind : 0,
      remote,
      commits,
      prs,
      issues,
      needsAttention: dirty > 0 || (ahead || 0) > 0 || (behind || 0) > 0 || prs.length > 0 || issues.length > 0,
      checkedAt: Date.now(),
    };
  } catch {
    return null;
  }
}

async function expandGitCandidates(seedDirs) {
  const dirs = [...new Set(seedDirs.map(normalizePath).filter(Boolean))];
  const out = new Set();
  await Promise.all(
    dirs.map(async (dir) => {
      try {
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd: dir, timeout: 3000 });
        if (top.code === 0 && top.stdout.trim()) {
          out.add(normalizePath(top.stdout.trim()));
          return;
        }
        const kids = await exec("find", [dir, "-maxdepth", "2", "-mindepth", "2", "-name", ".git"], { timeout: 5000 });
        if (kids.code === 0) {
          for (const line of kids.stdout.split("\n")) {
            const p = line.trim();
            if (!p) continue;
            const repoDir = normalizePath(p.replace(/\/\.git$/, ""));
            if (repoDir) out.add(repoDir);
          }
        }
      } catch {}
    })
  );
  return [...out];
}

export async function scanAllGit(openFolders, { checkRemotes = false } = {}) {
  let cfg = { git: { remotes: {} } };
  try {
    const raw = (await readTextFile(`${appHome()}/orbit.json`)) ?? (await readTextFile(`${appHome()}/pm-hub.json`));
    if (raw) cfg = { ...cfg, ...JSON.parse(raw) };
  } catch {}

  const quickLaunchPaths = Array.isArray(shared("orbit.quicklaunch.paths")) ? shared("orbit.quicklaunch.paths") : [];
  const dirs = await expandGitCandidates([...openFolders, ...quickLaunchPaths]);
  const map = {};
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, dirs.length) }, async () => {
      while (next < dirs.length) {
        const dir = dirs[next++];
        const info = await scanOneRepo(dir, cfg.git?.remotes ?? {}, checkRemotes);
        if (info) map[dir] = info;
      }
    })
  );
  return map;
}

// --- Deterministic Privacy Mode masking (shared "orbit.privacy.enabled") ---
export function isPrivacyEnabled() {
  return shared("orbit.privacy.enabled") === true;
}

export function fnv1a(str) {
  let h = 0x811c9dc5;
  const s = String(str ?? "");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function maskAlias(prefix, raw) {
  const key = String(raw ?? "").trim().toLowerCase();
  const n = (fnv1a(key) % 99) + 1;
  return `${prefix}-${n < 10 ? "0" : ""}${n}`;
}

export function maskProject(name) {
  if (!isPrivacyEnabled() || !name) return name ?? "";
  return maskAlias("project", name);
}

export function maskBranch(branch) {
  if (!isPrivacyEnabled() || !branch) return branch ?? "";
  const lower = String(branch).trim().toLowerCase();
  if (lower === "main" || lower === "master" || lower === "develop" || lower === "dev" || lower === "(detached)") {
    return branch;
  }
  return maskAlias("branch", branch);
}

export function maskPath(p) {
  if (!isPrivacyEnabled() || !p) return p ?? "";
  const clean = String(p).trim();
  const extMatch = clean.match(/(\.[A-Za-z0-9]{1,8})$/);
  const ext = extMatch ? extMatch[1] : "";
  return `${maskAlias("file", clean)}${ext}`;
}

export function maskAgentTitle(title, fallbackKey = "") {
  if (!isPrivacyEnabled()) return title ?? "";
  const raw = String(title ?? "").trim() || String(fallbackKey ?? "");
  if (!raw) return "";
  return maskAlias("task", raw);
}

export function maskPrompt(text) {
  if (!isPrivacyEnabled()) return text ?? "";
  return "[Hidden in Privacy Mode]";
}

// --- Mark Agent Unread (shared "orbit.agents.unread": map of address -> timestamp) ---
const UNREAD_KEY = "orbit.agents.unread";

export function readUnreadMap() {
  const cur = shared(UNREAD_KEY);
  if (cur && typeof cur === "object" && !Array.isArray(cur)) return cur;
  try {
    const raw = localStorage.getItem(UNREAD_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return {};
}

export function writeUnreadMap(next) {
  if (checking()) return;
  const clean = next && typeof next === "object" && !Array.isArray(next) ? next : {};
  setShared(UNREAD_KEY, clean);
  try {
    localStorage.setItem(UNREAD_KEY, JSON.stringify(clean));
  } catch {}
}

export function toggleAgentUnread(address) {
  if (!address || checking()) return false;
  const cur = readUnreadMap();
  const next = { ...cur };
  let isNowUnread = false;
  if (next[address]) {
    delete next[address];
  } else {
    next[address] = Date.now();
    isNowUnread = true;
  }
  writeUnreadMap(next);
  return isNowUnread;
}

export function pruneUnreadMap(allAgents, prevStatusMap) {
  const cur = readUnreadMap();
  const liveByAddr = new Map((allAgents ?? []).map((a) => [a.address, a]));
  let changed = false;
  const next = {};

  for (const [addr, ts] of Object.entries(cur)) {
    const agent = liveByAddr.get(addr);
    if (!agent) {
      changed = true;
      continue;
    }
    const prevStatus = prevStatusMap?.get(addr);
    const transitionedToWorking = agent.status === "working" && (
      (prevStatus !== undefined && prevStatus !== "working")
      || (typeof agent.since === "number" && typeof ts === "number" && agent.since > ts)
    );
    if (transitionedToWorking) {
      changed = true;
      continue;
    }
    next[addr] = ts;
  }

  if (prevStatusMap) {
    for (const addr of [...prevStatusMap.keys()]) {
      if (!liveByAddr.has(addr)) prevStatusMap.delete(addr);
    }
    for (const a of allAgents ?? []) {
      prevStatusMap.set(a.address, a.status);
    }
  }

  return { map: changed ? next : cur, changed };
}
