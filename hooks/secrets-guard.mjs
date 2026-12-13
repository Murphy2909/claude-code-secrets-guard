#!/usr/bin/env node
// Secrets guard (hook for PreToolUse)
//
// The agent may let programs use credential files, but it may not read,
// search or change them.
//   File tools (Read, Edit, Write, NotebookEdit, Grep): blocks when the path
//     points to a protected file.
//   Shell (Bash, PowerShell): blocks when a protected file appears as an
//     argument. Exception: handing the file over with a flag (ssh -i,
//     --env-file ...), because then the called program reads the file, not
//     the agent.
//
// Interface: JSON on stdin, exit 0 = allow, exit 2 = block
// (the agent gets to read the reason on stderr).

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

// Protected files. The path is checked in lower case and with forward
// slashes (on Windows too), with quotation marks removed.
const PROTECTED = [
  /(^|\/)\.env(\.[\w.-]+)?$/, //          .env, .env.local, .env.production
  /(^|\/)[\w.-]*netrc$/, //               .netrc, _netrc, project-netrc
  /(^|\/)id_(ed25519|rsa|ecdsa|dsa)[\w-]*$/, // private SSH keys
  /\.(pem|key|p12|pfx|kdbx|jks|keystore)$/, // key and vault files
  /(^|\/)\.?credentials(\.[\w-]+)?$/, //  credentials, .credentials.json
  /(^|\/)secrets?\.(json|ya?ml|toml|txt)$/, // secrets.yml, secret.json
  /(^|\/)\.(npmrc|pypirc|pgpass|htpasswd|git-credentials)$/,
  /(^|\/)\.kube\/config$/,
  /(^|\/)\.docker\/config\.json$/,
  /\.tfvars$/,
  /(^|\/)[\w.-]*(token|passwor[dt])[\w.-]*\.txt$/, // api-token.txt, passwords.txt
];

// Endings that stay allowed despite a match (templates without real values,
// public keys).
const EXCEPTION = /\.(example|sample|template|dist|pub)$/;

// Flags after which a protected file may appear with any program.
const FLAGS_ALWAYS = new Set([
  "--env-file", "--netrc-file", "--key", "--cert", "--cacert", "--identity",
  "--identity-file", "--private-key", "--key-file", "--ssh-key", "--keyfile",
  "-identityfile", "--kubeconfig",
]);

// Short flags are ambiguous (grep -i, sed -i). They only count as handing
// over a key with these programs.
const FLAGS_SHORT = new Set(["-i"]);
const KEY_PROGRAMS = new Set([
  "ssh", "scp", "sftp", "rsync", "ssh-copy-id", "ssh-add", "mosh",
  "ansible", "ansible-playbook",
]);

// false = allow the call on an internal error (fail open).
// true  = block the call on an internal error (fail closed).
// The environment variable GUARDRAILS_FAIL_CLOSED=1 switches this as well.
const BLOCK_ON_ERROR = false;

// ---------------------------------------------------------------------------

const NAME = "Secrets guard";
const FILE_TOOLS = new Set(["Read", "Edit", "Write", "NotebookEdit"]);
const SHELL_TOOLS = new Set(["Bash", "PowerShell"]);

const clean = (value) =>
  String(value ?? "")
    .replace(/["'`]/g, "")
    .replace(/^@/, "") // curl -d @file
    .replace(/\\/g, "/")
    .replace(/[*?]+$/, "") // .env* hits the same files as .env
    .replace(/[,:]+$/, "")
    .toLowerCase();

const isProtected = (value) => {
  const s = clean(value);
  return s !== "" && !EXCEPTION.test(s) && PROTECTED.some((rx) => rx.test(s));
};

const programName = (word) =>
  clean(word).split("/").pop().replace(/\.exe$/, "");

/** First program of a command segment, without sudo, env and VAR=value in front. */
const programOf = (segment) => {
  const rest = segment.replace(/^\s*((sudo|env|command|exec|time)\s+|[A-Za-z_]\w*=\S*\s+)*/, "");
  return programName(rest.split(/\s+/)[0] || "");
};

/** Returns the first protected argument of a shell command, or null. */
const findMatch = (command) => {
  const segments = String(command).split(/[|;&\n]+|\$\(/);
  for (const segment of segments) {
    const program = programOf(segment);
    const words = segment.split(/[\s<>()=,{}]+/).filter(Boolean);
    for (let i = 0; i < words.length; i++) {
      if (!isProtected(words[i])) continue;
      const before = clean(words[i - 1]);
      if (FLAGS_ALWAYS.has(before)) continue;
      const keyCall =
        KEY_PROGRAMS.has(program) ||
        KEY_PROGRAMS.has(programName(words[i - 2] || ""));
      if (FLAGS_SHORT.has(before) && keyCall) continue;
      return words[i];
    }
  }
  return null;
};

const block = (what) => {
  process.stderr.write(
    `${NAME} (hook): "${what}" is a protected credential file. ` +
      "The agent does not read, search or change such files, not even indirectly. " +
      "Handing the file to a program with a flag stays allowed (for example ssh -i or --env-file), " +
      "and so does running scripts that read the file themselves. " +
      "If a value from it is needed: ask the user, do not work around this."
  );
  process.exit(2);
};

const failClosed = () =>
  BLOCK_ON_ERROR || /^(1|true|yes)$/i.test(process.env.GUARDRAILS_FAIL_CLOSED || "");

let raw = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => (raw += chunk));
process.stdin.on("end", () => {
  try {
    const event = JSON.parse(raw);
    if (event.hook_event_name && event.hook_event_name !== "PreToolUse") process.exit(0);
    const tool = event.tool_name;
    const input = event.tool_input || {};

    if (FILE_TOOLS.has(tool)) {
      const filePath = input.file_path || input.notebook_path;
      if (isProtected(filePath)) block(filePath);
    } else if (tool === "Grep") {
      for (const value of [input.path, input.glob]) {
        if (isProtected(value)) block(value);
      }
    } else if (SHELL_TOOLS.has(tool)) {
      const word = findMatch(input.command || "");
      if (word) block(word);
    }
    process.exit(0);
  } catch (error) {
    if (failClosed()) {
      process.stderr.write(`${NAME}: internal error, blocking to be safe (fail closed): ${error.message}`);
      process.exit(2);
    }
    process.stderr.write(`${NAME}: internal error, allowing the call (fail open): ${error.message}`);
    process.exit(0);
  }
});
