// Gemeinsame Helfer für die Tests: Hook als Kindprozess starten, JSON auf
// stdin geben, Exit-Code und stderr zurückliefern.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const hookPfad = (name) => path.join(WURZEL, "hooks", name);

/** Legt einen Wegwerf-Ordner an, der am Ende des Tests gelöscht wird. */
export function tempOrdner(t, vorsilbe = "leitplanken-test-") {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), vorsilbe));
  t.after(() => fs.rmSync(ordner, { recursive: true, force: true }));
  return ordner;
}

/**
 * Startet einen Hook.
 * @param {string} name Dateiname im Ordner hooks/
 * @param {object|string} ereignis Objekt (wird zu JSON) oder roher Text
 * @param {object} umgebung zusätzliche Umgebungsvariablen
 */
export function hook(name, ereignis, umgebung = {}) {
  const env = { ...process.env, ...umgebung };
  if (!("LEITPLANKEN_FAIL_CLOSED" in umgebung)) delete env.LEITPLANKEN_FAIL_CLOSED;
  const lauf = spawnSync(process.execPath, [hookPfad(name)], {
    input: typeof ereignis === "string" ? ereignis : JSON.stringify(ereignis),
    encoding: "utf8",
    env,
  });
  return { code: lauf.status, stderr: lauf.stderr };
}

export const shell = (command, mehr = {}) => ({
  hook_event_name: "PreToolUse", session_id: "test-sitzung", tool_name: "Bash", tool_input: { command }, ...mehr,
});
export const werkzeug = (tool_name, tool_input, mehr = {}) => ({
  hook_event_name: "PreToolUse", session_id: "test-sitzung", tool_name, tool_input, ...mehr,
});
export const eingabe = (prompt, mehr = {}) => ({
  hook_event_name: "UserPromptSubmit", session_id: "test-sitzung", prompt, ...mehr,
});
