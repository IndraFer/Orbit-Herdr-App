# Changelog

All notable changes to **Orbit Open-Workspace (Orbit Herdr)** will be documented in this file.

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
