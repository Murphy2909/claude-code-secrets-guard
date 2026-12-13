#!/usr/bin/env node
// Zugangsdaten-Sperre (Hook für PreToolUse)
//
// Der Agent darf Dateien mit Zugangsdaten benutzen lassen, aber nicht lesen,
// durchsuchen oder ändern.
//   Datei-Werkzeuge (Read, Edit, Write, NotebookEdit, Grep): blockt, wenn der
//     Pfad auf eine geschützte Datei zeigt.
//   Shell (Bash, PowerShell): blockt, wenn eine geschützte Datei als Argument
//     vorkommt. Ausnahme: Übergabe per Schalter (ssh -i, --env-file …), denn
//     dabei liest das aufgerufene Programm die Datei, nicht der Agent.
//
// Schnittstelle: JSON auf stdin, Exit 0 = durchlassen, Exit 2 = blocken
// (die Begründung auf stderr bekommt der Agent zu lesen).

// ---------------------------------------------------------------------------
// Einstellungen
// ---------------------------------------------------------------------------

// Geschützte Dateien. Geprüft wird der Pfad in Kleinbuchstaben und mit
// Schrägstrichen (auch unter Windows), Anführungszeichen sind entfernt.
const GESCHUETZT = [
  /(^|\/)\.env(\.[\w.-]+)?$/, //          .env, .env.local, .env.produktion
  /(^|\/)[\w.-]*netrc$/, //               .netrc, _netrc, projekt-netrc
  /(^|\/)id_(ed25519|rsa|ecdsa|dsa)[\w-]*$/, // private SSH-Schlüssel
  /\.(pem|key|p12|pfx|kdbx|jks|keystore)$/, // Schlüssel- und Tresordateien
  /(^|\/)\.?credentials(\.[\w-]+)?$/, //  credentials, .credentials.json
  /(^|\/)secrets?\.(json|ya?ml|toml|txt)$/, // secrets.yml, secret.json
  /(^|\/)\.(npmrc|pypirc|pgpass|htpasswd|git-credentials)$/,
  /(^|\/)\.kube\/config$/,
  /(^|\/)\.docker\/config\.json$/,
  /\.tfvars$/,
  /(^|\/)[\w.-]*(token|passwor[dt]|zugang)[\w.-]*\.txt$/, // api-token.txt, zugangsdaten.txt
];

// Endungen, die trotz Treffer frei bleiben (Vorlagen ohne echte Werte,
// öffentliche Schlüssel).
const AUSNAHME = /\.(example|sample|template|dist|vorlage|beispiel|pub)$/;

// Schalter, hinter denen eine geschützte Datei bei jedem Programm stehen darf.
const SCHALTER_IMMER = new Set([
  "--env-file", "--netrc-file", "--key", "--cert", "--cacert", "--identity",
  "--identity-file", "--private-key", "--key-file", "--ssh-key", "--keyfile",
  "-identityfile", "--kubeconfig",
]);

// Kurze Schalter sind mehrdeutig (grep -i, sed -i). Sie gelten deshalb nur
// bei diesen Programmen als Schlüssel-Übergabe.
const SCHALTER_KURZ = new Set(["-i"]);
const SCHLUESSEL_PROGRAMME = new Set([
  "ssh", "scp", "sftp", "rsync", "ssh-copy-id", "ssh-add", "mosh",
  "ansible", "ansible-playbook",
]);

// false = bei einem internen Fehler durchlassen (fail open).
// true  = bei einem internen Fehler blocken (fail closed).
// Die Umgebungsvariable LEITPLANKEN_FAIL_CLOSED=1 schaltet ebenfalls um.
const BEI_FEHLER_BLOCKEN = false;

// ---------------------------------------------------------------------------

const NAME = "Zugangsdaten-Sperre";
const DATEI_WERKZEUGE = new Set(["Read", "Edit", "Write", "NotebookEdit"]);
const SHELL_WERKZEUGE = new Set(["Bash", "PowerShell"]);

const saeubern = (wert) =>
  String(wert ?? "")
    .replace(/["'`]/g, "")
    .replace(/^@/, "") // curl -d @datei
    .replace(/\\/g, "/")
    .replace(/[*?]+$/, "") // .env* trifft dieselben Dateien wie .env
    .replace(/[,:]+$/, "")
    .toLowerCase();

const istGeschuetzt = (wert) => {
  const s = saeubern(wert);
  return s !== "" && !AUSNAHME.test(s) && GESCHUETZT.some((rx) => rx.test(s));
};

const programmName = (wort) =>
  saeubern(wort).split("/").pop().replace(/\.exe$/, "");

/** Erstes Programm eines Befehlsabschnitts, ohne sudo, env und VAR=wert davor. */
const programmVon = (abschnitt) => {
  const rest = abschnitt.replace(/^\s*((sudo|env|command|exec|time)\s+|[A-Za-z_]\w*=\S*\s+)*/, "");
  return programmName(rest.split(/\s+/)[0] || "");
};

/** Liefert das erste geschützte Argument eines Shell-Befehls oder null. */
const treffer = (befehl) => {
  const abschnitte = String(befehl).split(/[|;&\n]+|\$\(/);
  for (const abschnitt of abschnitte) {
    const programm = programmVon(abschnitt);
    const worte = abschnitt.split(/[\s<>()=,{}]+/).filter(Boolean);
    for (let i = 0; i < worte.length; i++) {
      if (!istGeschuetzt(worte[i])) continue;
      const davor = saeubern(worte[i - 1]);
      if (SCHALTER_IMMER.has(davor)) continue;
      const schluesselAufruf =
        SCHLUESSEL_PROGRAMME.has(programm) ||
        SCHLUESSEL_PROGRAMME.has(programmName(worte[i - 2] || ""));
      if (SCHALTER_KURZ.has(davor) && schluesselAufruf) continue;
      return worte[i];
    }
  }
  return null;
};

const blocken = (was) => {
  process.stderr.write(
    `${NAME} (Hook): „${was}“ ist eine geschützte Datei mit Zugangsdaten. ` +
      "Der Agent liest, durchsucht und ändert solche Dateien nicht, auch nicht über Umwege. " +
      "Erlaubt bleibt die Übergabe an ein Programm per Schalter (zum Beispiel ssh -i oder --env-file) " +
      "und der Aufruf von Skripten, die die Datei selbst einlesen. " +
      "Wird ein Wert daraus gebraucht: den Nutzer fragen, nicht umgehen."
  );
  process.exit(2);
};

const failClosed = () =>
  BEI_FEHLER_BLOCKEN || /^(1|true|ja)$/i.test(process.env.LEITPLANKEN_FAIL_CLOSED || "");

let roh = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (teil) => (roh += teil));
process.stdin.on("end", () => {
  try {
    const ereignis = JSON.parse(roh);
    if (ereignis.hook_event_name && ereignis.hook_event_name !== "PreToolUse") process.exit(0);
    const werkzeug = ereignis.tool_name;
    const eingabe = ereignis.tool_input || {};

    if (DATEI_WERKZEUGE.has(werkzeug)) {
      const pfad = eingabe.file_path || eingabe.notebook_path;
      if (istGeschuetzt(pfad)) blocken(pfad);
    } else if (werkzeug === "Grep") {
      for (const wert of [eingabe.path, eingabe.glob]) {
        if (istGeschuetzt(wert)) blocken(wert);
      }
    } else if (SHELL_WERKZEUGE.has(werkzeug)) {
      const wort = treffer(eingabe.command || "");
      if (wort) blocken(wort);
    }
    process.exit(0);
  } catch (fehler) {
    if (failClosed()) {
      process.stderr.write(`${NAME}: interner Fehler, blocke vorsichtshalber (fail closed): ${fehler.message}`);
      process.exit(2);
    }
    process.stderr.write(`${NAME}: interner Fehler, lasse durch (fail open): ${fehler.message}`);
    process.exit(0);
  }
});
