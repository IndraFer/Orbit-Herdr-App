# Orbit Herdr — Orbit Open-Workspace (`v1.2.1`)

A workflow-agnostic, theme-adaptive workspace layout and mod suite for **[Herdr](https://herdr.dev)**.

Designed for managing multiple coding agents, plain shell workspaces, notes/documents, Git/PRs/Issues, and multi-provider API usage from a single clean desktop cockpit — with **zero hardcoded paths or agents**.

![Orbit Open-Workspace with Active Session Context (demo data)](preview.png)

[Social preview](assets/og-preview.png) · Previews use captured Orbit UI with demo workspace names and figures.

> [!NOTE]
> **Disclaimer:** This project is 100% AI-assisted and intended for personal and educational use. It is maintained as a side project in spare time, with no guarantees of ongoing support, updates, or production readiness.

## Highlights

- **Theme-Native UI:** Inherits your active Herdr theme (Light, Dark, custom) with zero hardcoded colors.
- **Workflow-Agnostic Workspaces (`orbit-sidebar`):**
  - Pin important workspaces to the top and reorder by drag-and-drop (`space.move`).
  - Auto-detected colorful stack/kind icons from real folder contents (Python, TypeScript/JS, Go, Rust, PHP, Docker, Obsidian Vault, Data/Docs, Shell, etc.).
  - Live agent tree under each workspace (`ASK`, `DONE`, live spinner, foldable chevron). Active child terminals and background runs appear under their owning agent; Summary cards also show retained outcomes by source.
- **Zero-Hardcode Quick Launch:**
  - Bookmark any folder (`☆` on hover or `+` folder picker) and drag-and-drop to reorder.
  - Default click opens a clean shell terminal (or focuses the open workspace).
  - `⋯` (or right-click) opens a dynamic menu powered by Herdr's `knownAgents()` showing all agents installed on your machine.
- **Independent sidebar panels:** Settings → Look can show or hide **Agents**, **Active Session Context**, and **Quota & Usage** separately. See [Session context and token history](#session-context-and-token-history) for engine support.
- **Dynamic Quota & Usage (`orbit-sidebar` + `orbit-modal`):**
  - Automatically discovers quotas from **Herdr-connected agents** (e.g., Antigravity `agy usage --json`, OpenCode `opencode stats`) — only probing agents actually installed/running.
  - Automatically tracks **Pi multi-provider usage** (`~/.pi/agent/subscription-usage.json` and `~/.pi/agent/sessions/*/*.jsonl`) across OpenCode GO, CommandCode, ChatGPT/Codex, OpenRouter, NVIDIA NIM, Fireworks, DeepSeek, Kimi, zAI, Claude, Groq, xAI, Mistral, etc. — showing only providers with active usage or quota windows.
  - `Active | All` filter, compact checkbox Show/Hide dropdown (`⋯`), formatted USD currency, optional spend caps in `orbit.json`, and a full-screen `Quota` detail tab (`⤢`).
- **Clean Top Bar (`orbit-tabs`):**
  - Single sidebar toggle button on the left of the tab strip.
  - Right-aligned action groups separated cleanly: **Modals** (`Insight`, `Inbox`, `Git`, `Kanban`) `|` **Side Panels** (`Summary`, `Files`, `Changes`).
- **Live Summary Side Panel (`orbit-summary`):**
  - Responsive KPI strip (automatically compacts to 1 row on short windows `< 580px`) and independently scrollable sub-categories (`01 / NEEDS YOU`, `02 / WORKING`, `03 / CHANGES & DIFF`, `04 / READY & IDLE`).
  - Fast reactive terminal scraping for blocked agents with **strict live-option parsing** (never fabricates fake `Yes/No` buttons) and direct inline replies via `hc send --force --json`.
  - Dynamic Git scanner across open workspaces & Quick Launch folders (including 1-level child repo discovery) with `+added/-deleted` diff stats and labeled GitHub (`gh`), Forgejo, and Gitea PRs & Issues.
- **Insight Analytics & Productivity Modal (`orbit-modal`):**
  - **Insight:** Two pairs of charts: **Agent Activity** beside **Daily Git Commits**, and stacked **Provider Usage** beside **Session Token History**. Choose `7 / 14 / 30 DAYS`. Each stacked chart uses its own daily scale: provider turns on the left, recorded tokens on the right. Hover a bar for the full date and counts.
  - **Inbox**, **Git**, **Kanban**, **Agents** (live `hc read` inspector + quick prompts), and **Quota**.
- **Material File Explorer & Center Markdown/Code Viewer (`orbit-files` + `orbit-viewer`):**
  - Colorful folder & language icons; preserves active workspace `cwd` even while viewing files.
  - Clicking a file opens a center `orbit-viewer` tab (or hover `Split` for side-by-side) with `Preview | Source` toggle for Markdown, syntax-highlighted read-only `Editor`, soft-wrap toggle, copy path, and live file reload.

![Orbit Insight Dashboard with side-by-side charts (demo data)](preview-insight.png)

## Session context and token history

**Active Session Context** follows the displayed terminal. The percentage and stacked bar show the saved context estimate against the active model's maximum context window. The **Session** and **Cache** rows are cumulative; the yellow `+in` / `+out` badges show the last measured request, not an extra amount to add. Cost is a session estimate, not a bill. Small nonzero context segments have a minimum display width; hover for exact counts.

**Insight → Session Token History** aggregates recorded request usage by day for the selected engine. It reads retained local records, including closed sessions and sessions started outside Herdr. It does not scan open panes, read terminal footers, or call provider APIs. Missing categories are shown as `n/a` where the native adapter can distinguish them, rather than guessed from other counts.

| Engine | Active Session Context | Insight token history |
| :--- | :--- | :--- |
| **Pi** | Verified for compatible local installs. Herdr's native resume record identifies the exact session, and the installed Pi core reads its saved usage. Unsaved in-memory changes and remote sessions are not covered. | Yes. Local Pi session JSONL. |
| **OpenCode** | Not supported; exact live session binding has not been verified. | Implemented from native SQLite `step-finish` usage; verified with fixtures. |
| **Antigravity** | Not supported; exact live session binding has not been verified. | Yes. Local native planner request logs. Cache write is not reported by this reader. |
| **Claude Code** | Not supported or live-verified. | Not implemented. |
| **Codex** | Not supported or live-verified. | Not implemented. |
| **Other engines** | Not tested or supported here. | Not implemented. |

Provider names inside Pi are not separate engine integrations. For example, a Codex-backed model used through Pi is counted as **Pi** usage. Some providers report cache reads without a separate cache-write count; a native `0` does not prove that the provider never populated a cache.

### Sub-agents in Workspaces and Summary

- **Herdr:** Displays child terminals from the core's parent–child records. Only those terminals can be focused or peeked from the tree.
- **Pi + `pi-subagents`:** Reads retained local background run metadata, matched to the exact parent Pi session file. This is an optional extension adapter, not a feature of Pi core. A Pi fork or clone is not counted as a sub-agent. Stale live status is shown as recorded rather than active. Other Pi extensions and runs without retained metadata are not covered.
- **OpenCode:** Counts direct child sessions in the local read-only SQLite database when Herdr exposes a current native resume record with the exact parent session ID. A count is labeled recorded, not running. The query and identity checks are fixture-verified; an active OpenCode binding has not been verified in a live pane.

Workspaces only lists active children (running, blocked, or queued as reported by the source). Finished, failed, idle, and recorded-only children appear in the owning agent's Summary card instead. Orbit does not create terminals, parse terminal output, or infer a parent from the working directory.

#### Experimental: Antigravity, Claude Code, and Codex

These optional adapters use official engine hooks. Orbit does not install engine hooks automatically. On macOS or Linux with Node.js 22.13+ (including built-in SQLite), print a snippet for a supported CLI:

```sh
node "${HERDR_APP_HOME:-$HOME/.config/herdr-app}/mods/orbit-sidebar/native-hook-children.mjs" --config antigravity
# Substitute claude or codex for the other engines.
```

Review the snippet and merge it into the appropriate workspace file; do not replace existing hooks. Start a new parent session with the supported CLI running directly in a local Herdr terminal, and follow the engine's normal workspace trust and hook approval flow.

| Engine | Workspace file | What Orbit can show |
| --- | --- | --- |
| [Antigravity CLI](https://antigravity.google/docs/cli/hooks/) | `.agents/hooks.json` | The bound root conversation's observed descendants and corroborated historical spawns as `recorded` in Summary. Start `agy --no-server` so the hooks can be attributed to the local terminal process. No live status or swarm grouping. |
| [Claude Code](https://code.claude.com/docs/en/hooks) | `.claude/settings.local.json` | Direct children of the bound session. A recent start can appear in Workspaces while the parent is working or blocked; a stop is shown in Summary, not as proof that the task succeeded. Does not include experimental Agent Teams. |
| [Codex CLI](https://developers.openai.com/codex/hooks) | `.codex/hooks.json` | The same direct-child event policy as Claude Code. Requires a version with the documented `SubagentStart` and `SubagentStop` hooks. Does not attach to a separate App Server. |

Orbit matches the engine process seen by the hook to the terminal's foreground PID and process start time, then uses the exact native session ID from the latest binding event. If it cannot verify both, it shows nothing. A session switch that emits no binding event is not observable until the next hook that identifies the new session. Detached servers, remote engines, nested terminals, and launchers whose foreground process is not the engine may not be readable. Unconfirmed starts age out of Workspaces rather than staying `running` indefinitely.

For Antigravity CLI, the hook must first identify the active root conversation. Orbit then checks that parent's local `transcript_full.jsonl` (up to 16 MiB) for successful `invoke_subagent` results with matching child artifacts. It merges those child IDs with hook records, counting each child once, including supported spawns that predate hook setup. Only an aggregate count reaches Summary. If the history is missing, too large, or uses an unrecognized format, Orbit falls back to hook records. The transcript format is experimental; the parser was checked against retained logs from `agy` 1.6.7.

Hooks receive engine-defined event payloads, but the recorder stores only process/session identifiers, agent type, event status, and time in a local private journal under `~/.cache/orbit-herdr/subagents-v1/`. It does not retain prompts, responses, or transcript paths. The journal is bounded and pruned on new events. Remove the hook entries to turn off recording. These three adapters were tested with native-format fixtures through the actual recorder and panel snapshot helper; live engine-to-Herdr compatibility is not yet confirmed.

## Quick Install

### Option 1: Install with an AI Agent (Herdr Standard)

Paste this prompt into any coding agent (Antigravity, Pi, OpenCode, Claude Code, Codex, etc.):

```text
Read ~/.config/herdr-app/AGENTS.md, then add this layout: https://github.com/IndraFer/Orbit-Herdr-App
```

The repository includes [RECIPE.md](RECIPE.md), `install.sh`, `layouts/`, `mods/`, and `keys.json` so your agent can install and verify everything cleanly without touching Herdr's built-in files.

### Option 2: One-command installer (macOS / Linux)

```bash
git clone https://github.com/IndraFer/Orbit-Herdr-App.git
cd Orbit-Herdr-App
./install.sh
```

The installer:
1. Copies `layouts/orbit.json` & `layouts/orbit.svg` into `~/.config/herdr-app/layouts/`
2. Installs all 6 `orbit-*` mods into `~/.config/herdr-app/mods/`
3. Creates `~/.config/herdr-app/orbit.json` from `orbit.example.json` if not present (never overwrites your existing config)
4. Safely merges the `layout:orbit` keybindings into `~/.config/herdr-app/keys.json`
5. Runs `herdr-app check` on every mod and switches the running Herdr window to **Orbit Open-Workspace**

### Option 3: Manual Install

Copy `layouts/*` into `~/.config/herdr-app/layouts/` and `mods/*` into `~/.config/herdr-app/mods/`, merge `keys.json`, verify with `herdr-app check ~/.config/herdr-app/mods/orbit-*`, and switch layouts via `Cmd+Shift+L` / `Ctrl+Shift+L`.

## Keyboard Shortcuts (`layout:orbit`)

| Shortcut | Action |
| :--- | :--- |
| `⌘⌥1` | Open **Insight** analytics modal |
| `⌘⌥I` / `⌘⇧A` | Open **Inbox** modal |
| `⌘⌥G` | Open **Git, PRs & Issues** modal |
| `⌘⌥K` / `⌘⌥2` | Open **Kanban** board modal |
| `⌘⌥W` | Toggle **Summary** side panel |
| `⌘⌥R` | Refresh Summary & Git scan |
| `⌘P` | Open Quick Open |
| `⌘⇧F` | Open Orbit Search |
| `⌘⇧H` | Toggle Privacy mode |
| `Esc` | Close active modal |

## Configuration (`~/.config/herdr-app/orbit.json`)

All settings are optional. Copy `orbit.example.json` to `~/.config/herdr-app/orbit.json` to customize:

- **Git remotes:** GitHub (`gh` CLI) is enabled by default; optionally add Forgejo or Gitea instances (`host`, `baseUrl`, `token`).
- **Quota spend caps:** Optionally add monthly/account spend caps under `quota.limits` (e.g., `"openrouter": 50`, `"fireworks": 25`) to render limit progress bars.

## Bundle Structure

```text
orbitOpenWorkspace.herdr/
├── README.md
├── RECIPE.md            # Standard herdr.dev/layouts rebuild brief
├── preview.png          # Main workspace preview (demo data)
├── preview-insight.png  # Insight modal preview (demo data)
├── assets/og-preview.png # Social preview (demo data)
├── install.sh           # Portable installer & validator
├── keys.json            # layout:orbit keybinding section
├── orbit.example.json   # Optional configuration template
├── layouts/
│   ├── orbit.json
│   └── orbit.svg
└── mods/
    ├── orbit-sidebar/
    ├── orbit-tabs/
    ├── orbit-summary/
    ├── orbit-modal/
    ├── orbit-files/
    └── orbit-viewer/
```

## License

MIT
