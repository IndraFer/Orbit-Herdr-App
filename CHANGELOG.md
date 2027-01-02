# Changelog

All notable changes to **Orbit Open-Workspace (Orbit Herdr)** will be documented in this file.

## [1.3.8] - 2027-01-02

- Fix runtime render error in **Git modal (`view-git.js`)**: replace invalid `"transparent"` color literal on the `Viewed` checkbox with conditional `.when(viewed, (el) => el.bg(...))`.
- Add `tests/gpui-static.test.mjs` to guard all 6 Orbit mods against invalid GPUI color literals, `Intl.` calls, missing local imports, and missing `modal.<method>()` references.

## [1.3.7] - 2027-01-02

- Add compact **`Compact xN`** badge right beside the `%` figure in **Active Session Context** when a session has compactions (`Pi`, `OpenCode`, `Antigravity`).
- Enrich `native-context.mjs` with `compactions`, exact `totals.reasoning` (Pi, OpenCode, Codex), and estimated Context Mix (`Thinking`, `Shell`, `Files`, `Compaction` via `chars/4`).
- Render clean, structured multi-line tooltips (`Model / Saved context / Compactions`, `Session Totals`, `Context Mix (est.)`) while keeping the `Cache: Read / Write` legend layout intact.

## [1.3.6] - 2027-01-02

- Remove **Quick Open (`⌘P`)** and **Project Search (`⌘⇧F`)** from `orbit-modal`, `orbit-tabs`, `orbit-files`, and `keys.json` (eliminates unnecessary macOS folder permission prompts and restores Herdr's native `⌘P` picker).
- Refresh `preview.png`, `preview-insight.png`, and `assets/og-preview.png` with 100% synthetic demo data reflecting the `v1.3.6` layout (bottom status bar, separate Quick Launch block, Active Session Context, Privacy icon, and two-column Insight Row 2).

## [1.3.5] - 2027-01-02

- Cap expanded **Quick Launch** height responsively (`110px` on short windows, `140px` max on standard windows, layout node `max: 148px`) so **Workspaces** and **Agents** always keep priority; extra Quick Launch bookmarks scroll smoothly inside the block.

## [1.3.4] - 2027-01-02

- Fix Quick Launch migration when `shared("orbit.quicklaunch.items")` is `null` (Herdr returns `null` rather than `undefined` for unset keys), restoring saved bookmarks immediately on hot-reload and adding a fallback from `orbit.quicklaunch.paths`.

## [1.3.3] - 2027-01-02

- Extract **Quick Launch** into its own auto-fitting sidebar block (`sidebar-quicklaunch`, `show_quicklaunch` toggle in Settings → Look) between **Workspaces** and **Agents** so collapsing Quick Launch immediately snaps to `28px` and frees height for surrounding lists (persisted via `shared("orbit.quicklaunch.folded")` & `localStorage`).
- Persist **Quota & Usage** collapsed height (`30px`) across Herdr restarts by auto-resizing `sidebar-quota` on render when `collapsed` is restored.

## [1.3.2] - 2027-01-02

- Match bottom status bar height (`32px`) with the left sidebar footer (`This computer` + settings icon).
- Refine bottom status bar layout with `·` separators: active terminal/agent · full path · Git branch on the left; agent count · active status pill on the right (removed duplicate `PRIVACY` badge since top bar already displays it).

## [1.3.1] - 2027-01-02

- Move the active status pill (`NEEDS YOU` / `WORKING` / `DONE` / `IDLE` / `SHELL`) and full working path out of the top tab strip into a dedicated thin `26px` bottom status bar (`work-bottom`, toggleable via `show_statusbar` in Settings → Look).
- Add Git branch badge, click-to-copy full path, terminal/app label, clickable agent count (`Summary` toggle), and Privacy Mode masking in the bottom status bar.

## [1.3.0] - 2027-01-02

- **Quick Open (`Cmd+P`):** Compact workspace file picker (`view-quickopen.js`) using `rg --files` (with `find` fallback), fuzzy/substring ranking, `↑↓`/`Enter` navigation, `Split` side-by-side action, and Privacy Mode masking.
- **Project Search (`Cmd+Shift+F`):** Workspace text search (`view-search.js` + `Search` modal tab) using `rg --vimgrep` (with `grep` fallback), case-sensitive (`Aa`) toggle, glob filter, grouped results opening directly in `orbit-viewer` at line number (`+ Split`).
- **Git Quick Actions (`view-git.js`):** Safe `Fetch`, `Pull`, `Push`, inline local `Branches` switcher, live porcelain Working Tree with per-file `Stage`/`Unstage`, `Stage All`/`Unstage All`, inline `Diff` toggle, `Viewed` review checkmarks, click-to-open files in `orbit-viewer`, Quick Commit composer, and clickable PR/Issue URLs.
- **Modal Privacy Mode (`Cmd+Shift+H`):** Deterministic masking of project/repo names, non-main branches, remote URLs, file paths, terminal/ask text, and USD spend amounts across all modal views (`Insight`, `Inbox`, `Git`, `Kanban`, `Agents`, `Quota`, `Search`, `Quick Open`).
- **Keybindings (`keys.json`):** Add `"mod:orbit-viewer": { "cmd-s": "orbit-viewer.save" }` to the portable bundle.

## [1.2.3] - 2027-01-02

- Extend **Active Session Context** (`orbit-sidebar/native-context.mjs`) to support Antigravity (`antigravity` / `agy`), OpenCode (`opencode` read-only SQLite via `node:sqlite`), Claude Code, and Codex alongside Pi, with built-in model context window defaults + optional `orbit.json` `context.limits` overrides and Privacy Mode cost masking.
- Render Insight Row 2 (`Provider Usage` + `Session Token History`) side-by-side immediately on open with a matching placeholder track while analytics load, eliminating the layout jump.

## [1.2.2] - 2027-01-01

- Remove manual read/unread actions and badges from Workspaces, Agents, and Summary. Keep native agent status, Inbox, and sub-agent summaries.

## [1.2.1] - 2027-01-01

- Extend the opt-in Antigravity CLI adapter with corroborated historical spawns from the bound parent session. Deduplicate against hook records and show the combined count as recorded in Summary only.

## [1.2.0] - 2027-01-01

- Show active Herdr child terminals and `pi-subagents` background runs in Workspaces, with retained outcomes in Summary. Read OpenCode child counts from its local database when a matching native resume record is available.
- Add experimental opt-in adapters for Antigravity CLI, Claude Code, and Codex using their official hooks. Antigravity descendants are recorded only; Claude Code and Codex can report recent starts and stop events. These adapters are fixture-tested and not enabled by the installer.

## [1.1.0] - 2027-01-01

- Add Insight → Session Token History for locally stored Pi, Antigravity, and OpenCode sessions, including closed sessions. Pair it with Provider Usage in a two-column layout. Scale the stack segments proportionally to each chart's peak daily total; show reported input, output, cache reads, and cache writes without terminal polling or provider calls.
- Make Agents, Active Session Context, and Quota & Usage independently visible from Settings → Look. For the displayed local Pi terminal, resolve the exact native session and show saved context occupancy separately from the cumulative session token mix. The stacked context bar uses model capacity as its scale. The legend shows cumulative input, output, and cache read/write totals; yellow badges show the last measured request's input/output. Include estimated session cost without custom footers or provider calls.
- Mirror the live Orbit layout and mods into the portable bundle, including Quick Open, Search, and Privacy keybindings, expanded file and Markdown previews, and updated workspace, Insight, and social demo artwork. Do not bundle local settings, state, or backups.

## [1.0.0] - 2026-12-31

### Added
- **Orbit Open-Workspace layout (`layouts/orbit.json`, `layouts/orbit.svg`):** Theme-native Herdr layout adapting automatically to light, dark, and custom Herdr themes.
- **`orbit-sidebar`:**
  - Workflow-agnostic Workspaces with Pin-to-top, drag-and-drop reordering (`space.move`), auto-detected tech/kind badges, and foldable nested live agent & sub-agent tree monitor.
  - User-curated **Quick Launch** bookmarks with drag-and-drop sorting, default plain-shell click, and `⋯` / right-click dynamic agent menu via Herdr's `knownAgents()`.
  - Dynamic **Quota & Usage** widget probing only Herdr-connected agents (e.g., Antigravity, OpenCode) plus Pi multi-provider sessions (`OpenCode GO`, `CommandCode`, `ChatGPT / Codex`, `OpenRouter`, `NVIDIA NIM`, `Fireworks`, `DeepSeek`, `Kimi`, `zAI`, `Claude`, etc.), showing only active/used providers with `Active | All` mode, compact checkbox dropdown filter (`⋯`), and formatted USD currency.
- **`orbit-tabs`:** Clean top bar with single sidebar toggle, scrollable tabs with live status pill, modal launchers (`Insight`, `Inbox`, `Git`, `Kanban`), and side-panel toggles (`Summary`, `Files`, `Changes`).
- **`orbit-summary`:** Responsive right-side Summary dashboard (compact 1-row KPI mode below `580px`), dynamic Git/PR/Issues/Diff scanner (GitHub `gh`, Forgejo, Gitea), and reactive Ask replies with strict live-option parsing supporting both numbered prompts (`hc send --force`) and bordered arrow-key TUI dialogs like Pi `ask_input` (`hc keys`).
- **`orbit-modal`:** 6-tab overlay dialog (`Insight`, `Inbox`, `Git`, `Kanban`, `Agents`, `Quota`) with `Agent Activity` + `Daily Git Commits`, full-width stacked `Provider Usage`, full `YYYY/MM/DD` date ticks, and 100% English UI.
- **`orbit-files` & `orbit-viewer`:** Material-style colorful file explorer preserving active workspace `cwd`, opening files in center tabs or side-by-side splits with Markdown `Preview | Source` toggle and syntax-highlighted code viewer.
- **Portable installer (`install.sh`):** Safe one-command installation/update, automatic `keys.json` merge (`layout:orbit`), and `herdr-app check` verification.
