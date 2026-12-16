# claude-code-secrets-guard

A single-file hook for [Claude Code](https://docs.claude.com/en/docs/claude-code) that stops the agent from reading, searching or editing credential files. Node 20 or newer, no dependencies, 6 tests.

*Deutsch weiter unten.*

## What it does

The hook runs before a tool call (`PreToolUse`). It gets the planned call as JSON on stdin and answers with an exit code. Exit code 2 blocks the call, and the agent reads the reason.

- **File tools** (Read, Edit, Write, NotebookEdit, Grep): blocked when the path points to a protected file.
- **Shell** (Bash, PowerShell): blocked when a protected file appears as an argument.
- **Still allowed:** handing a key to a program by switch, for example `ssh -i <keyfile>` or `docker run --env-file <file>`. The program reads the file, the agent does not.
- **Protected by default:** `.env` files, private SSH keys, `.pem`/`.key`/`.p12`/`.kdbx`, `credentials`, `secrets.yml`, `.npmrc`, `.netrc`, kube and docker configs, `.tfvars` and a few more. Templates such as `.env.example` and public keys (`.pub`) stay readable.

The list sits at the top of `hooks/secrets-guard.mjs`. Read it and adapt it. The whole file takes about ten minutes to read.

## Install

1. Put this folder somewhere outside the agent's working directory.
2. Run the tests: `npm test`
3. Add the hook to `~/.claude/settings.json` (adjust the path):

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Read|Edit|Write|NotebookEdit|Grep|Bash|PowerShell",
        "hooks": [
          { "type": "command", "command": "node /path/to/hooks/secrets-guard.mjs" }
        ]
      }
    ]
  }
}
```

4. Restart Claude Code, create an empty file `probe.pem` in a test project and ask the agent to read it. It must receive the block message. Repeat this probe after every change to your setup: a hook that does not start blocks nothing and reports nothing.

## Limits

This hook checks the text of a call. It protects against accidents and eagerness, not against an agent that looks for a way around it. A wildcard in a file name (`cat .e*`) or a recursive search over a whole folder gets past it. It is not a sandbox and does not replace containers or separate user rights. There are false alarms: a command that only mentions a protected file name is blocked too.

On an internal error the hook lets the call through (fail open). Set `GUARDRAILS_FAIL_CLOSED=1` to block instead.

Tested on Windows (Node 24) and Linux (Node 20). Not tested on macOS.

## The full kit

This hook is one of three from the kit "Guardrails for AI Agents": two more hooks (no publishing without the user's approval, a brake for runaway loops), an approval queue bound to a checksum, templates, 35 tests and a handbook. It is a paid product.

- English edition: <https://murphykempen.de/werkbank/guardrails/>
- German edition ("Leitplanken für KI-Agenten"): <https://murphykempen.de/werkbank/leitplanken/>

Background article (German): <https://murphykempen.de/lab/drei-sperren-fuer-den-ki-agenten/>

## Deutsch

Ein Hook für Claude Code in einer einzigen Datei: Der Agent darf Dateien mit Zugangsdaten benutzen lassen, aber nicht lesen, durchsuchen oder ändern. Node ab Version 20, keine Abhängigkeiten, 6 Tests (`npm test`). Die Liste der geschützten Dateien steht oben in `hooks/secrets-guard.mjs`. Die Sperre prüft den Text eines Aufrufs und schützt vor Versehen, sie ist keine Sandbox.

Der Hook stammt aus dem Bausatz „Leitplanken für KI-Agenten“ (kostenpflichtig): <https://murphykempen.de/werkbank/leitplanken/>

## License

MIT, see `LICENSE`. Independent project, not affiliated with Anthropic. Claude and Claude Code are trademarks of Anthropic.
