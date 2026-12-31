# Orbit Open-Workspace

Orbit Open-Workspace is a flexible, theme-adaptive Herdr layout with a left workspace/agent/quota sidebar, a clean top tab bar with modal and side-panel launchers, a full-size center terminal & file viewer pane, and a right-hand stack switching between a live Summary dashboard, a Material-icon File Explorer, and Herdr's native Changes diff panel.

![Orbit Open-Workspace](preview.png)

## What you see

- **Left sidebar (`280px`, folds to `76px` rail on macOS / `44px` on Linux):**
  - Top search bar (`Search or run` opening `app.palette`), hidden on macOS where traffic lights sit.
  - **Workspaces (`weight: 3`):** Pinned workspaces section, active workspaces with auto-detected tech/kind badges, git dirty indicator, inline foldable agent & sub-agent tree rows (`├`/`└` with live spinner, `ASK`, `DONE`), and a user-curated **Quick Launch** section with drag-and-drop sorting.
  - **Agents (`weight: 2`):** Priority-sorted live agent list (`blocked > done > working > idle`) with pin button and elapsed age.
  - **Quota & Usage (`196px`, collapsible to `30px`):** Dynamic quota bars and spend metrics for connected Herdr agents and Pi multi-provider sessions, with `Active | All` toggle, `⋯` show/hide chips, `⤢` expand to Quota modal, and `↻` refresh.
  - **Footer (`32px`):** Machine selector (`sheet-side` popup) and Settings button.
- **Top tab bar (`46px`):**
  - Left: single sidebar toggle button (`orbit-sidebar-toggle`), scrollable tabs with live agent titles, status dot/spinner, `+` (`new-menu`), and live status pill.
  - Right: modal launchers (`Insight`, `Inbox` with badge, `Git` with badge, `Kanban`) separated by a 1px divider from side-panel toggles (`Summary`, `Files`, `Changes`).
- **Center work area:** Native terminal panes (`sheet-pane` headers) plus `orbit-viewer` tabs for Markdown (`Preview | Source`) and syntax-highlighted read-only code viewing.
- **Right side panel (`372px`):** Stack of `orbit-summary` (`Summary`), `orbit-files` (`Files`), and shipped `changes` (`Changes`).
- **Overlay dialog (`orbit-modal`):** Six tabs (`Insight`, `Inbox`, `Git`, `Kanban`, `Agents`, `Quota`) with `Esc` close and an inline status/error banner.
  - `Insight` shows `Agent Activity` + `Daily Git Commits` side-by-side, a full-width stacked `Provider Usage` bar chart with full `YYYY/MM/DD` date ticks, and 4 summary ranking cards.

## How it behaves

- **Agent states:** `blocked` (red/blocked badge, `ASK`/`APPROVAL`, reactive 25ms + 1.5s live screen scraping), `working` (spinning icon), `done` (green `DONE`), `idle` (dim hollow dot).
- **Direct Ask replies:** `orbit-summary` and `orbit-modal` (`Inbox`) only render clickable buttons when real numbered or `[y/n]` options are parsed from `hc read`; never fabricates options. Replies send via `hc send --force --json`.
- **Quick Launch:** Left-click opens a plain shell workspace (or focuses an already open workspace for that folder). Drag-and-drop reorders items. Hover `⋯` or right-click opens a dynamic `knownAgents()` launcher popup.
- **Responsive Summary:** Below `580px` panel height, the 2×2 KPI grid collapses into a 1-row strip (`AG | ASK | GIT | Q`) and all open sub-sections share vertical space proportionally with independent scrollbars.
- **Files & Viewer:** `orbit-files` keeps the active space's live terminal `cwd` even when an `orbit-viewer` tab is focused. Clicking a file opens a center tab; hovering shows `Split` for side-by-side opening.

## Built from

- **Layout:** `layouts/orbit.json` + `layouts/orbit.svg` (`title: "Orbit Open-Workspace"`, `titlebar: "none"`, `traffic_lights: [12, 16]`).
- **Shipped mods reused:** `sheet-pane`, `sheet-side`, `changes`, `new-menu`, `menu`, `workspace-chrome` icons, `files` icons, `pane` icons.
- **Custom mods:**
  - `mods/orbit-sidebar/` (`main.js`, `sidebar-util.js`, `stack-detect.js`, `providers.js`, `quota.js`, `pi-usage.py`)
  - `mods/orbit-tabs/` (`main.js`)
  - `mods/orbit-summary/` (`main.js`, `scanner.js`)
  - `mods/orbit-modal/` (`main.js`, `helpers.js`, `providers.js`, `insights.py`, `view-insight.js`, `view-inbox.js`, `view-git.js`, `view-kanban.js`, `view-worker.js`, `view-quota.js`)
  - `mods/orbit-files/` (`main.js`, `icons.js`)
  - `mods/orbit-viewer/` (`main.js`)
- **External commands used (all optional & guarded):** `git`, `gh` (optional for GitHub PRs/Issues), `python3` (for `pi-usage.py` & `insights.py`), `hc` (`herdr-core`), plus native CLI usage checks (`agy usage --json`, `opencode stats --json --days 0`) only when those agents are installed in `knownAgents()`.

## Watch out

- Mods are sandboxed to their own directories; never import JS modules across `../other-mod/` paths (both `orbit-sidebar` and `orbit-modal` include their own `providers.js`).
- GPUI rejects CSS `"transparent"` and 10-digit hex alphas (`${t.selected}aa`); use `"#00000000"` or `.when(...)`, and use `t.selected` directly.
- `TextView` is imported from `"gpui-base"`.
- `hc send` rejects `blocked` terminals unless `--force` is passed, and automatically sends Enter (do not append `\r`).
- Avoid double nested vertical scrollbars in `orbit-summary`; give the last expanded sub-category `flex_1()` so it fills remaining space cleanly.

## Done when

- `herdr-app check` passes with zero errors on all 6 `orbit-*` mods.
- `herdr-app do layout.switch '{"name":"orbit"}'` loads with `"errors": []` in `herdr-app status`.
- Sidebar collapses and expands cleanly via the single top-bar toggle button.
- Quick Launch opens a shell on default click, reorders cleanly on drag-and-drop, and shows dynamic `knownAgents()` under `⋯`.
- `Insight` renders `Agent Activity`, `Daily Git Commits`, and full-width `Provider Usage` with `YYYY/MM/DD` labels and 100% English copy.
