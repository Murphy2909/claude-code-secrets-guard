// Shared helpers for the tests: start a hook as a child process, pass JSON
// on stdin, return the exit code and stderr.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const hookPath = (name) => path.join(ROOT, "hooks", name);

/** Creates a throwaway folder that is deleted at the end of the test. */
export function tempFolder(t, prefix = "guardrails-test-") {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  return folder;
}

/**
 * Starts a hook.
 * @param {string} name file name in the folder hooks/
 * @param {object|string} event object (becomes JSON) or raw text
 * @param {object} extraEnv additional environment variables
 */
export function hook(name, event, extraEnv = {}) {
  const env = { ...process.env, ...extraEnv };
  if (!("GUARDRAILS_FAIL_CLOSED" in extraEnv)) delete env.GUARDRAILS_FAIL_CLOSED;
  const run = spawnSync(process.execPath, [hookPath(name)], {
    input: typeof event === "string" ? event : JSON.stringify(event),
    encoding: "utf8",
    env,
  });
  return { code: run.status, stderr: run.stderr };
}

export const shell = (command, more = {}) => ({
  hook_event_name: "PreToolUse", session_id: "test-session", tool_name: "Bash", tool_input: { command }, ...more,
});
export const tool = (tool_name, tool_input, more = {}) => ({
  hook_event_name: "PreToolUse", session_id: "test-session", tool_name, tool_input, ...more,
});
export const prompt = (text, more = {}) => ({
  hook_event_name: "UserPromptSubmit", session_id: "test-session", prompt: text, ...more,
});
