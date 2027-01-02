import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import {
  measureAgySession,
  measureClaudeSession,
  measureCodexSession,
  measureOpenCodeSession,
  modelContextWindow,
} from "../mods/orbit-sidebar/native-context.mjs";

function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), "orbit-ctx-test-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("modelContextWindow resolves built-in defaults and custom overrides", () => {
  assert.equal(modelContextWindow("gemini-4-neon-medium"), 1_000_000);
  assert.equal(modelContextWindow("deepseek-v4-flash"), 1_000_000);
  assert.equal(modelContextWindow("deepseek-chat"), 128_000);
  assert.equal(modelContextWindow("gpt-5-codex"), 400_000);
  assert.equal(modelContextWindow("kimi-k2"), 256_000);
  assert.equal(modelContextWindow("claude-sonnet-4"), 200_000);
  assert.equal(modelContextWindow("unknown-model-x"), 200_000);

  const overrides = {
    "gemini": 500_000,
    "gemini-4-neon-medium": 1_500_000,
    "bad": -10,
  };
  assert.equal(modelContextWindow("gemini-4-neon-medium", overrides), 1_500_000);
  assert.equal(modelContextWindow("gemini-2.5-pro", overrides), 500_000);
  assert.equal(modelContextWindow("bad-model", overrides), 200_000);
});

test("measureAgySession deduplicates step_index and computes latest used + cumulative totals", () => {
  withTempDir((dir) => {
    const file = join(dir, "transcript_full.jsonl");
    const rows = [
      { type: "USER_INPUT", step_index: 0, content: "hi" },
      { type: "PLANNER_RESPONSE", step_index: 1, model: "gemini-4-neon-medium", thinking: "plan step one ".repeat(8), tool_calls: [{ name: "run_command", args: { CommandLine: "ls -la" } }], input_tokens: 1000, cache_read_tokens: 2000, output_tokens: 300 },
      { type: "PLANNER_RESPONSE", step_index: 1, model: "gemini-4-neon-medium", input_tokens: 1000, cache_read_tokens: 2000, output_tokens: 300 },
      { type: "PLANNER_RESPONSE", step_index: 2, model: "gemini-4-neon-high", tool_calls: [{ name: "read_file", args: { Path: "README.md" } }], input_tokens: 500, cache_read_tokens: 4000, output_tokens: 250 },
    ];
    writeFileSync(file, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
    const res = measureAgySession(file);
    assert.equal(res.model, "gemini-4-neon-high");
    assert.equal(res.capacity, 1_000_000);
    assert.equal(res.used, 4750);
    assert.equal(res.compactions, 0);
    assert.deepEqual(res.breakdown, {
      input: 500,
      output: 250,
      cacheRead: 4000,
      cacheWrite: null,
      estimated: null,
      other: 0,
    });
    assert.deepEqual(res.totals, {
      input: 1500,
      output: 550,
      reasoning: null,
      cacheRead: 6000,
      cacheWrite: null,
    });
    assert.ok(res.mix?.think > 0);
    assert.ok(res.mix?.shell > 0);
    assert.ok(res.mix?.files > 0);
    assert.equal(res.cost, null);
  });
});

test("measureOpenCodeSession supports lookup by sessionId, fallback by cwd, and revision unchanged check", async () => {
  const dir = mkdtempSync(join(tmpdir(), "orbit-oc-test-"));
  try {
    const dbPath = join(dir, "opencode.db");
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE session (
        id TEXT PRIMARY KEY,
        directory TEXT,
        model TEXT,
        cost REAL,
        tokens_input INTEGER,
        tokens_output INTEGER,
        tokens_reasoning INTEGER,
        tokens_cache_read INTEGER,
        tokens_cache_write INTEGER,
        time_updated INTEGER
      );
      CREATE TABLE message (
        id TEXT PRIMARY KEY,
        session_id TEXT,
        time_created INTEGER,
        data TEXT
      );
      CREATE TABLE part (
        id TEXT PRIMARY KEY,
        session_id TEXT,
        time_created INTEGER,
        data TEXT
      );
    `);
    db.prepare(`
      INSERT INTO session (id, directory, model, cost, tokens_input, tokens_output, tokens_reasoning, tokens_cache_read, tokens_cache_write, time_updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      "ses_TestSession001",
      "/tmp/demo-repo",
      JSON.stringify({ id: "deepseek-v4-flash", providerID: "opencode-go" }),
      1.25,
      10000,
      2000,
      450,
      50000,
      1000,
      1700000000000,
    );
    db.prepare(`
      INSERT INTO message (id, session_id, time_created, data) VALUES (?, ?, ?, ?)
    `).run(
      "msg_1",
      "ses_TestSession001",
      1700000000100,
      JSON.stringify({
        role: "assistant",
        modelID: "deepseek-v4-flash",
        tokens: { total: 48500, input: 300, output: 150, cache: { read: 48000, write: 0 } },
      }),
    );
    db.prepare(`INSERT INTO part (id, session_id, time_created, data) VALUES (?, ?, ?, ?)`).run(
      "prt_1",
      "ses_TestSession001",
      1700000000200,
      JSON.stringify({ type: "compaction", summary: "compacted context summary" }),
    );
    db.prepare(`INSERT INTO part (id, session_id, time_created, data) VALUES (?, ?, ?, ?)`).run(
      "prt_2",
      "ses_TestSession001",
      1700000000210,
      JSON.stringify({ type: "tool", tool: "bash", state: { output: "file1.js\nfile2.js\nfile3.js" } }),
    );
    db.close();

    const byId = await measureOpenCodeSession(dbPath, "ses_TestSession001", null);
    assert.equal(byId.model, "deepseek-v4-flash");
    assert.equal(byId.capacity, 1_000_000);
    assert.equal(byId.used, 48500);
    assert.equal(byId.compactions, 1);
    assert.equal(byId.breakdown.other, 50);
    assert.equal(byId.cost, 1.25);
    assert.deepEqual(byId.totals, { input: 10000, output: 2000, reasoning: 450, cacheRead: 50000, cacheWrite: 1000 });
    assert.ok(byId.mix?.compact > 0);
    assert.ok(byId.mix?.shell > 0);
    assert.ok(byId.revision);

    const unchanged = await measureOpenCodeSession(dbPath, "ses_TestSession001", null, {}, byId.revision);
    assert.deepEqual(unchanged, { revision: byId.revision, unchanged: true });

    const byCwd = await measureOpenCodeSession(dbPath, null, "/tmp/demo-repo");
    assert.equal(byCwd.used, 48500);
    assert.equal(byCwd.revision, byId.revision);

    const missing = await measureOpenCodeSession(dbPath, null, "/tmp/no-such-repo");
    assert.equal(missing.reason, "OpenCode session not found for workspace");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("measureClaudeSession and measureCodexSession parse fixture JSONL", () => {
  withTempDir((dir) => {
    const claudeFile = join(dir, "claude.jsonl");
    const claudeRows = [
      { type: "assistant", message: { role: "assistant", model: "claude-sonnet-4-5", usage: { input_tokens: 100, output_tokens: 40, cache_read_input_tokens: 2000, cache_creation_input_tokens: 500 } } },
      { type: "assistant", message: { role: "assistant", model: "claude-sonnet-4-5", usage: { input_tokens: 150, output_tokens: 60, cache_read_input_tokens: 2500, cache_creation_input_tokens: 0 } } },
    ];
    writeFileSync(claudeFile, claudeRows.map((r) => JSON.stringify(r)).join("\n") + "\n");
    const cRes = measureClaudeSession(claudeFile);
    assert.equal(cRes.model, "claude-sonnet-4-5");
    assert.equal(cRes.capacity, 200_000);
    assert.equal(cRes.used, 2710);
    assert.deepEqual(cRes.totals, { input: 250, output: 100, cacheRead: 4500, cacheWrite: 500 });

    const codexFile = join(dir, "codex.jsonl");
    const codexRows = [
      { type: "turn_context", payload: { model: "gpt-5-codex" } },
      {
        type: "event_msg",
        payload: {
          type: "token_count",
          info: {
            model_context_window: 258_000,
            last_token_usage: { input_tokens: 800, output_tokens: 200, cached_input_tokens: 10000, total_tokens: 11000 },
            total_token_usage: { input_tokens: 3000, output_tokens: 900, cached_input_tokens: 40000 },
          },
        },
      },
    ];
    writeFileSync(codexFile, codexRows.map((r) => JSON.stringify(r)).join("\n") + "\n");
    const xRes = measureCodexSession(codexFile);
    assert.equal(xRes.model, "gpt-5-codex");
    assert.equal(xRes.capacity, 258_000);
    assert.equal(xRes.used, 11000);
    assert.deepEqual(xRes.totals, { input: 3000, output: 900, reasoning: null, cacheRead: 40000, cacheWrite: null });
  });
});
