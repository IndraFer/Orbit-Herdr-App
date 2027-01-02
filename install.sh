#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET_HOME="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
VERSION="$(cat "$SCRIPT_DIR/VERSION" 2>/dev/null || echo "dev")"

echo "Installing Orbit Open-Workspace v${VERSION} into: $TARGET_HOME"

mkdir -p "$TARGET_HOME/layouts" "$TARGET_HOME/mods"

# 1. Copy layout files
cp "$SCRIPT_DIR/layouts/orbit.json" "$TARGET_HOME/layouts/orbit.json"
cp "$SCRIPT_DIR/layouts/orbit.svg" "$TARGET_HOME/layouts/orbit.svg"

# 2. Copy all 6 orbit-* mods
MODS=(orbit-sidebar orbit-tabs orbit-summary orbit-modal orbit-files orbit-viewer)
for mod in "${MODS[@]}"; do
  rm -rf "$TARGET_HOME/mods/$mod"
  cp -R "$SCRIPT_DIR/mods/$mod" "$TARGET_HOME/mods/$mod"
done

# 3. Create default orbit.json if absent (never overwrite user config)
if [ ! -f "$TARGET_HOME/orbit.json" ]; then
  cp "$SCRIPT_DIR/orbit.example.json" "$TARGET_HOME/orbit.json"
  echo "Created $TARGET_HOME/orbit.json from orbit.example.json"
else
  echo "Keeping existing $TARGET_HOME/orbit.json"
fi

# 4. Merge all Orbit sections into keys.json safely without overwriting existing keys
if [ -f "$TARGET_HOME/keys.json" ] && command -v python3 >/dev/null 2>&1; then
  python3 - "$SCRIPT_DIR/keys.json" "$TARGET_HOME/keys.json" <<'PY'
import json, sys
src_path, dst_path = sys.argv[1], sys.argv[2]
src = json.load(open(src_path))
dst = json.load(open(dst_path))
sections = []
for section, bindings in src.items():
    if not isinstance(bindings, dict):
        continue
    existing = dst.get(section, {})
    if not isinstance(existing, dict):
        existing = {}
    merged = dict(existing)
    for k, v in bindings.items():
        if k not in merged:
            merged[k] = v
    dst[section] = merged
    sections.append(section)
with open(dst_path, "w") as f:
    json.dump(dst, f, indent=2)
    f.write("\n")
print("Merged Orbit shortcuts (" + ", ".join(sections) + ") into", dst_path)
PY
fi

# 5. Validate all mods with herdr-app check if available
HERDR_BIN="$(command -v herdr-app || echo "$HOME/.local/bin/herdr-app")"
if [ -x "$HERDR_BIN" ]; then
  echo "Running herdr-app check..."
  for mod in "${MODS[@]}"; do
    "$HERDR_BIN" check "$TARGET_HOME/mods/$mod"
  done
  echo ""
  echo "Switching layout to Orbit Open-Workspace (if Herdr is running)..."
  "$HERDR_BIN" do layout.switch '{"name":"orbit"}' >/dev/null 2>&1 || true
fi

echo "Done! Select 'Orbit Open-Workspace' in Herdr (Cmd+Shift+L / Ctrl+Shift+L)."
