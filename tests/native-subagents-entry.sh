#!/usr/bin/env bash
set -euo pipefail
mods=${1:?Orbit mods directory required}
nodebin=$(command -v node)
wd=$(mktemp -d /tmp/orbit-native-e2e.XXXXXX)
trap 'rm -rf -- "$wd"' EXIT
wd=$(cd "$wd" && pwd -P)
mkdir -p "$wd/bin" "$wd/home"
# Use real local process ancestry, but no model, provider, Herdr pane or real engine.
cat > "$wd/stub.c" <<'EOF'
#include <unistd.h>
#include <sys/wait.h>
#include <stdlib.h>
int main(int argc, char **argv) {
  if (argc != 2) return 2;
  pid_t child = fork();
  if (child < 0) return 3;
  if (child == 0) { execl("/bin/bash", "bash", argv[1], (char *)0); _exit(127); }
  int status = 0;
  return waitpid(child, &status, 0) < 0 || !WIFEXITED(status) ? 4 : WEXITSTATUS(status);
}
EOF
cc "$wd/stub.c" -o "$wd/bin/agy"
cp "$wd/bin/agy" "$wd/bin/claude"
cp "$wd/bin/agy" "$wd/bin/codex"
cat > "$wd/bin/hc" <<'EOF'
#!/bin/sh
[ "$1" = get ] && [ "$2" = t81 ] && [ "$3" = --json ] || exit 2
printf '{"address":"t81","state":"live","created_ms":42,"status":{"app":"%s","state":"working"},"foreground":{"pid":%d}}\n' "$TEST_APP" "$TEST_PID"
EOF
chmod +x "$wd/bin/hc"
cat > "$wd/drive" <<'EOF'
set -euo pipefail
export TEST_PID=$PPID
hook="$TEST_MODS/orbit-sidebar/native-hook-children.mjs"
parent=a1111111-1111-1111-1111-111111111111
child=b2222222-2222-2222-2222-222222222222
emit() { local response; response=$(printf '%s' "$1" | "$TEST_NODE" --no-warnings "$hook" "$TEST_APP"); test "$response" = '{}'; }
read_rows() { "$TEST_NODE" --no-warnings "$TEST_MODS/orbit-sidebar/native-children.mjs" "$TEST_APP:t81"; }
if [ "$TEST_APP" = agy ]; then
  emit "{\"hookEventName\":\"SessionStart\",\"conversationId\":\"$parent\",\"rootConversationId\":\"$parent\"}"
  emit "{\"hookEventName\":\"PreInvocation\",\"conversationId\":\"$child\",\"rootConversationId\":\"$parent\",\"lastUserInput\":\"PRIVATE_TEST_MARKER\"}"
  read_rows | jq -e '.t81.counts == {recorded:1} and .t81.rows == []' >/dev/null
  TEST_PARENT="$parent" TEST_CHILD="$child" "$TEST_NODE" --input-type=module <<'JS'
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
const { HOME, TEST_PARENT: root, TEST_CHILD: observed } = process.env;
const historyOnly = 'c3333333-3333-3333-3333-333333333333';
const unrelated = 'd4444444-4444-4444-4444-444444444444';
const missing = 'e5555555-5555-5555-5555-555555555555';
const base = join(HOME, '.gemini/antigravity-cli');
const transcript = (id, file = 'transcript.jsonl') => join(base, 'brain', id, '.system_generated/logs', file);
mkdirSync(join(base, 'conversations'), { recursive: true });
for (const id of [observed, historyOnly, unrelated]) {
  mkdirSync(dirname(transcript(id)), { recursive: true });
  writeFileSync(transcript(id), '');
  writeFileSync(join(base, 'conversations', `${id}.db`), 'fixture placeholder');
}
const planner = (step, ...names) => ({type:'PLANNER_RESPONSE',source:'MODEL',status:'DONE',step_index:step,tool_calls:names.map(name=>({name,args:{Prompt:'PRIVATE_TEST_MARKER'}}))});
const response = (step, id, uri = pathToFileURL(transcript(id)).href, type = 'GENERIC') => ({
  type,source:'MODEL',status:'DONE',step_index:step,
  content:`Created At: 2027-01-01T00:00:00+00:00\nCompleted At: 2027-01-01T00:00:01+00:00\nCreated the following subagent:\n${JSON.stringify({conversationId:id,logAbsoluteUri:uri,workspaceUris:[]},null,2)}\nTool follow-up PRIVATE_TEST_MARKER`,
});
const rows = [planner(10, 'run_command', 'invoke_subagent', 'invoke_subagent'), response(11, unrelated), response(12, observed), response(13, historyOnly),
  planner(20, 'invoke_subagent'), response(21, historyOnly), // Duplicate record.
  planner(30, 'invoke_subagent'), response(31, unrelated, 'https://invalid.example/transcript.jsonl'),
  planner(40, 'invoke_subagent'), response(41, missing),
  planner(50, 'invoke_subagent'), response(51, unrelated, undefined, 'USER_INPUT'), response(52, unrelated)];
const log = transcript(root, 'transcript_full.jsonl');
mkdirSync(dirname(log), { recursive: true });
writeFileSync(log, `${rows.map(row=>JSON.stringify(row)).join('\n')}\n{"type":`);
JS
  history=$(read_rows)
  jq -e '.t81.counts == {recorded:2} and .t81.rows == []' <<< "$history" >/dev/null
  [[ "$history" != *PRIVATE_TEST_MARKER* && "$history" != *c3333333* ]]
  TEST_PARENT="$parent" "$TEST_NODE" --input-type=module -e 'import { truncateSync } from "node:fs"; import { join } from "node:path"; truncateSync(join(process.env.HOME, ".gemini/antigravity-cli/brain", process.env.TEST_PARENT, ".system_generated/logs/transcript_full.jsonl"), 16 * 1024 * 1024 + 1);'
  read_rows | jq -e '.t81.counts == {recorded:1} and .t81.rows == []' >/dev/null
  emit "{\"hookEventName\":\"PreInvocation\",\"conversationId\":\"$child\",\"rootConversationId\":\"$child\"}"
  read_rows | jq -e '.=={}' >/dev/null
else
  emit "{\"hook_event_name\":\"SessionStart\",\"session_id\":\"$parent\"}"
  emit "{\"hook_event_name\":\"SubagentStart\",\"session_id\":\"$parent\",\"agent_id\":\"$child\",\"agent_type\":\"reviewer\",\"last_assistant_message\":\"PRIVATE_TEST_MARKER\"}"
  read_rows | jq -e '.t81.counts=={running:1} and .t81.rows==[{name:"reviewer",status:"running"}]' >/dev/null
  emit "{\"hook_event_name\":\"SubagentStop\",\"session_id\":\"$parent\",\"agent_id\":\"$child\"}"
  read_rows | jq -e '.t81.counts=={done:1} and .t81.rows==[]' >/dev/null
fi
TEST_PID=1 read_rows | jq -e '.=={}' >/dev/null
! grep -a -q PRIVATE_TEST_MARKER "$HOME/.cache/orbit-herdr/subagents-v1/events.db"
printf 'PASS: %s hook entry -> real OS ancestry -> exact terminal -> expected panel snapshot\n' "$TEST_APP"
EOF
for engine in agy claude codex; do
  env HOME="$wd/home" XDG_STATE_HOME="$wd/home/state" PATH="$wd/bin:$PATH" TEST_MODS="$mods" TEST_NODE="$nodebin" TEST_APP="$engine" "$wd/bin/$engine" "$wd/drive"
done
