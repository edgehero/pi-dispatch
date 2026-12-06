import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { CONSOLE_USAGE, consoleCommand, consoleDeploymentCheck, consolePagePath, parseConsoleArgs, probeLine } from "../src/console-command.mjs";
import { keptTokenLinkRefusal, loginCodesDir } from "../src/console/login-codes.mjs";
import { parseTokensFile } from "@edgehero/pi-dispatch/console-tokens";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { consolePageLines, enrolledConsoleOrigin } from "../src/console/link.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #708: `/dispatch console`, driven through its seams. Every word goes to `notify`; the probe, the tokens file,
// the audit log, the mint and the opener are fakes that record what was asked of them, in order.

const CODE = "C".repeat(43);
const SHA = "e".repeat(64);
const TOKENS_PATH = "/dep/console-tokens.json";

function harness({ hasUI = true, mode = "tui", env = {}, state = "running", tokens = [{ name: "alice", role: "operator" }], tokensRefusal = null, auditFails = false, mintRefusal = null, select = null, local = true, guarded = true, tokensPath = TOKENS_PATH } = {}) {
  const order = [];
  const notes = [];
  const rows = [];
  const opened = [];
  const probes = [];
  const selects = [];
  const minted = [];
  const deps = {
    hasUI,
    mode,
    notify: (text, level) => notes.push([text, level]),
    select: select ? async (title, options) => (selects.push([title, options]), select(options)) : undefined,
    env,
    sessionEnv: {},
    platform: "darwin",
    logsDir: "/dep/logs",
    tokensPath,
    guarded: (dir) => (order.push("guarded"), guarded && dir === loginCodesDir(TOKENS_PATH)),
    ticket: "0123456789ab",
    probe: async (e) => (probes.push(e), order.push("probe"), { state, ...(state === "unknown" ? { reason: "nothing answered within 1000 ms" } : {}) }),
    readTokens: () => (order.push("read"), tokensRefusal ? { refusal: tokensRefusal } : { file: { version: 1, generation: 1, tokens: tokens.map((t) => ({ ...t, sha256: SHA, createdAt: "2026-10-01T00:00:00.000Z" })) } }),
    audit: {
      append: (row) => {
        order.push(`audit:${row.outcome}`);
        if (auditFails) {
          const e = new Error("disk full");
          e.code = "ENOSPC";
          throw e;
        }
        rows.push(row);
      },
    },
    actor: { name: "rob", role: "panel", session: null },
    mint: (o) => (order.push("mint"), minted.push(o), assert.equal(o.dir, loginCodesDir(TOKENS_PATH)), mintRefusal ? { refusal: mintRefusal } : { code: CODE, ...(o.short ? { short: "K7QX9M2D" } : {}) }),
    open: (url) => (order.push("open"), opened.push(url)),
    openLink: (url) => (order.push("openLink"), opened.push(url), { opened: true }),
    isLocal: () => local,
  };
  return { deps, order, notes, rows, opened, probes, selects, minted };
}

const text = (h) => h.notes.map(([t]) => t).join("\n");

test("parseConsoleArgs and consolePagePath: the page words, a run id, --link [name], --no-open; anything else is usage", () => {
  assert.deepEqual(parseConsoleArgs([]), { page: null, link: false, noLink: false, name: null, noOpen: false });
  assert.deepEqual(parseConsoleArgs(["runs", "--link", "alice", "--no-open"]), { page: "runs", link: true, noLink: false, name: "alice", noOpen: true });
  assert.deepEqual(parseConsoleArgs(["--link", "--no-open"]), { page: null, link: true, noLink: false, name: null, noOpen: true });
  assert.deepEqual(parseConsoleArgs(["runs", "--no-link"]), { page: "runs", link: false, noLink: true, name: null, noOpen: false });
  for (const bad of [["runs", "fleet"], ["--open"], ["--link", "a", "--link"], ["--no-open", "--no-open"], ["-x"], ["--link", "--no-link"], ["--no-link", "--no-link"]]) assert.equal(parseConsoleArgs(bad).usage, true, bad.join(" "));
  // Issue #1259: Spend and Settings by their names, and the words an operator learnt before still open them.
  const pages = { runs: "runs", fleet: "fleet", spend: "spend", settings: "settings", insights: "spend", config: "settings", parked: "parked", audit: "settings/audit", "gh-acme-widgets-42.1": "run?id=gh-acme-widgets-42.1", "repeat:t1:1760000000000": "run?id=repeat:t1:1760000000000" };
  for (const [word, path] of Object.entries(pages)) assert.equal(consolePagePath(word), path, word);
  assert.equal(consolePagePath(null), "");
  for (const bad of ["<x>", "a/b", "x".repeat(201), "run id"]) assert.equal(consolePagePath(bad), null, bad);
});

test("without pi's UI it refuses before anything is probed, read or minted", async () => {
  const h = harness({ hasUI: false });
  assert.deepEqual(await consoleCommand(["--link"], h.deps), { refused: "no-ui" });
  assert.deepEqual(h.order, []);
  assert.equal(h.notes[0][1], "warning");
});

test("a bad word answers the usage line and probes nothing", async () => {
  for (const words of [["nonsense/page"], ["runs", "fleet"], ["--bogus"]]) {
    const h = harness();
    await consoleCommand(words, h.deps);
    assert.deepEqual(h.notes, [[CONSOLE_USAGE, "warning"]], words.join(" "));
    assert.deepEqual(h.order, []);
  }
});

test("the address and the state: running, not running (with how to start it), unknown (with why)", async () => {
  const running = harness();
  const r = await consoleCommand(["runs"], running.deps);
  assert.equal(r.state, "running");
  assert.equal(running.notes.length, 1);
  assert.deepEqual(running.notes[0][0].split("\n").slice(0, 2), ["http://pi-dispatch.localhost:4790/runs", "the console: running"]);
  assert.equal(running.notes[0][1], "info");

  const stopped = harness({ state: "not-running" });
  await consoleCommand(["gh-1"], stopped.deps);
  assert.match(text(stopped), /^http:\/\/pi-dispatch\.localhost:4790\/run\?id=gh-1\nthe console: not running: start it with pi-dispatch-console serve, or keep it running with pi-dispatch service install --console/);
  assert.equal(stopped.notes[0][1], "warning");
  assert.deepEqual(stopped.opened, [], "a console that is not running is not opened");

  const unknown = harness({ state: "unknown", env: { PI_CONSOLE_LISTEN: "127.0.0.1:0" } });
  await consoleCommand([], unknown.deps);
  assert.match(text(unknown), /port the OS picks/);
  assert.match(text(unknown), /the console: whether it runs is not known: nothing answered/);

  const sock = harness({ env: { PI_CONSOLE_LISTEN: "unix:/run/pd/c.sock" } });
  await consoleCommand(["fleet"], sock.deps);
  assert.match(text(sock), /ssh -L 4790:\/run\/pd\/c\.sock <this host>, then open http:\/\/pi-dispatch\.localhost:4790\/fleet/);
  assert.deepEqual(sock.opened, [], "a socket is reached through a tunnel, never opened");
  assert.equal(sock.probes[0].PI_CONSOLE_LISTEN, "unix:/run/pd/c.sock", "the probe reads the deployment's env");
});

test("--link with one operator token: audit first, then the mint, then the link with the code after # and the page as next", async () => {
  const h = harness({ tokens: [{ name: "alice", role: "operator" }, { name: "watcher", role: "viewer" }] });
  const r = await consoleCommand(["runs", "--link"], h.deps);
  assert.equal(r.minted, true);
  assert.deepEqual(h.order, ["probe", "guarded", "read", "audit:ok", "mint", "openLink"], "a link is opened through the private page, never handed to the opener");
  assert.deepEqual(h.rows, [{ actor: { name: "rob", role: "panel", session: null }, action: "login-code", kind: "link-and-short-code", target: "alice", outcome: "ok", ticket: "0123456789ab" }]);
  const link = `http://pi-dispatch.localhost:4790/login/code#${CODE}&next=/runs`;
  assert.ok(text(h).includes(`sign-in link for "alice" (it works once, within 60 seconds): ${link}`), text(h));
  // Issue #882: an asked-for link comes with a code to type, for another browser or a phone, on the sign-in page that lands on the same page.
  assert.equal(h.minted[0].short, true);
  assert.ok(text(h).includes("or type the sign-in code K7QX-9M2D at http://pi-dispatch.localhost:4790/login?next=/runs (it works once, within 5 minutes)"), text(h));
  assert.ok(!JSON.stringify(h.rows).includes("K7QX"), "the audit row never holds the short code either");
  assert.deepEqual(h.opened, [link], "the local browser gets the link itself");
  assert.match(text(h), /handed to your browser$/m, "darwin: no snap or Flatpak note");
  const linux = harness();
  linux.deps.platform = "linux";
  await consoleCommand(["--link"], linux.deps);
  assert.match(text(linux), /handed to your browser \(a snap or Flatpak browser cannot read the page in \/tmp and shows it as not found: open the link above instead\)/);
  assert.ok(!text(h).includes(SHA), "the token's hash is never shown");
  assert.ok(!JSON.stringify(h.rows).includes(CODE), "the audit row never holds the code");
  assert.ok(!link.split("#")[0].includes("?"), "the code is never in a query string");

  const run = harness();
  await consoleCommand(["gh-acme-7", "--link"], run.deps);
  assert.ok(text(run).includes(`login/code#${CODE}&next=/run?id=gh-acme-7`));
  const home = harness();
  await consoleCommand(["--link"], home.deps);
  assert.match(text(home), new RegExp(`login/code#${CODE}$`, "m"), "no page: no next, the overview");
});

test("--link chooses among operator tokens: a name given, one alone, several by select, none refused with the add hint", async () => {
  const many = [{ name: "alice", role: "operator" }, { name: "bob", role: "operator" }, { name: "watcher", role: "viewer" }];
  const picked = harness({ tokens: many, select: () => "bob" });
  await consoleCommand(["--link"], picked.deps);
  assert.deepEqual(picked.selects[0][1], ["alice", "bob"], "only operators are offered");
  assert.equal(picked.rows[0].target, "bob");

  const cancelled = harness({ tokens: many, select: () => undefined });
  const c = await consoleCommand(["--link"], cancelled.deps);
  assert.equal(c.refused, "cancelled");
  assert.ok(!cancelled.order.includes("mint") && !cancelled.order.some((o) => o.startsWith("audit")));

  const named = harness({ tokens: many });
  await consoleCommand(["--link", "bob"], named.deps);
  assert.equal(named.rows[0].target, "bob");
  assert.equal(named.selects.length, 0);

  for (const [opts, words, why] of [
    [{ tokens: [{ name: "watcher", role: "viewer" }] }, ["--link"], /no operator token; add one in the operator's own shell with pi-dispatch-console token add --name <name> --role operator/],
    [{ tokensRefusal: "there is no console tokens file at /dep/console-tokens.json" }, ["--link"], /no console tokens file.*token add/],
    [{ tokens: many }, ["--link", "watcher"], /a viewer token, and the panel signs in operators only/],
    [{ tokens: many }, ["--link", "ghost"], /no token named "ghost"/],
    [{ tokens: many }, ["--link"], /2 operator tokens; name one/],
  ]) {
    const h = harness(opts);
    const r = await consoleCommand(words, h.deps);
    assert.equal(r.refused, "link", words.join(" "));
    assert.match(text(h), why);
    assert.ok(!h.order.includes("mint"), "nothing minted");
  }
});

test("--link <name> of a token kept for a role this console does not know: refused as pi-dispatch-console link refuses it, never as a missing token (issue #761)", async () => {
  // The tokens file as a newer release wrote it, through the real parser: the entry is kept apart from `tokens`.
  const raw = JSON.stringify({ version: 1, generation: 1, tokens: [{ name: "alice", role: "operator", sha256: SHA, createdAt: "2026-10-01T00:00:00.000Z" }, { name: "aud", role: "auditor", sha256: "f".repeat(64), createdAt: "2026-10-02T00:00:00.000Z" }] });
  const file = parseTokensFile(raw, TOKENS_PATH);
  const h = harness();
  h.deps.readTokens = () => (h.order.push("read"), { file });
  const r = await consoleCommand(["--link", "aud"], h.deps);
  assert.equal(r.refused, "link");
  assert.ok(text(h).endsWith('no sign-in link was made: the token "aud" has the role `auditor`, which this pi-dispatch-console does not know, so it signs in nowhere here and no link is made for it'), text(h));
  assert.equal(text(h).split("\n").at(-1), `no sign-in link was made: ${keptTokenLinkRefusal(file.carry.kept[0])}`, "the CLI's own sentence");
  assert.ok(!text(h).includes("no token named"));
  assert.ok(!h.order.includes("mint") && !h.order.some((o) => o.startsWith("audit")), "nothing audited, nothing minted");
  // A name the file does not hold at all is still the missing token, kept entries beside it or not.
  const gone = harness();
  gone.deps.readTokens = () => ({ file });
  assert.equal((await consoleCommand(["--link", "nobody"], gone.deps)).refused, "link");
  assert.ok(text(gone).endsWith('no token named "nobody"; see pi-dispatch-console token list'), text(gone));
  assert.ok(!gone.order.includes("mint"), "nothing minted");
});

test("--link: an audit row that cannot be appended means no code; a refused mint is recorded as failed", async () => {
  const h = harness({ auditFails: true });
  const r = await consoleCommand(["--link"], h.deps);
  assert.equal(r.refused, "link");
  assert.deepEqual(h.order, ["probe", "guarded", "read", "audit:ok"], "the mint is never reached");
  assert.match(text(h), /audit log could not be written \(ENOSPC\), so no code was made/);
  assert.deepEqual(h.opened, []);

  const m = harness({ mintRefusal: "the login-code directory /dep/console-login-codes can be reached by other accounts" });
  await consoleCommand(["--link"], m.deps);
  assert.deepEqual(m.rows.map((row) => [row.outcome, row.ticket]), [["ok", "0123456789ab"], ["failed", "0123456789ab"]], "one ticket ties the failed row to its ok row");
  assert.match(text(m), /can be reached by other accounts/);
});

test("--link refuses for a stopped console or an address it cannot name; through a socket it names the tunnel's end", async () => {
  const stopped = harness({ state: "not-running" });
  assert.equal((await consoleCommand(["--link"], stopped.deps)).refused, "link");
  assert.match(text(stopped), /not running, and a code expires 60 seconds/);
  assert.deepEqual(stopped.order, ["probe"]);
  const ephemeral = harness({ state: "unknown", env: { PI_CONSOLE_LISTEN: "127.0.0.1:0" } });
  assert.equal((await consoleCommand(["--link"], ephemeral.deps)).refused, "link");
  const sock = harness({ env: { PI_CONSOLE_LISTEN: "unix:/run/pd/c.sock" } });
  await consoleCommand(["audit", "--link"], sock.deps);
  assert.ok(text(sock).includes(`http://pi-dispatch.localhost:4790/login/code#${CODE}&next=/settings/audit`));
  assert.deepEqual(sock.opened, []);
  const unknown = harness({ state: "unknown" });
  assert.equal((await consoleCommand(["--link"], unknown.deps)).refused, "link", "only a console found running gets a link");
  assert.match(text(unknown), /could not be confirmed running/);
  assert.deepEqual(unknown.order, ["probe"]);
});

test("--link mints only into a drop the write guard holds, and only in pi's terminal UI (issue #708, review round 1)", async () => {
  for (const [opts, why] of [
    [{ guarded: false }, /guards no login-code directory to mint into/],
    [{ tokensPath: null }, /does not see this deployment's tokens file/],
    [{ mode: "rpc" }, /rpc mode here, where a notice goes to another program/],
    [{ mode: "json" }, /json mode/],
    [{ unsetMode: true }, /an unknown mode here/],
  ]) {
    const h = harness(opts);
    if (opts.unsetMode) delete h.deps.mode; // a pi too old to say its mode
    const r = await consoleCommand(["--link"], h.deps);
    assert.equal(r.refused, "link", JSON.stringify(opts));
    assert.match(text(h), why);
    assert.ok(!h.order.includes("read") && !h.order.includes("mint") && !h.order.some((o) => o.startsWith("audit")), "nothing read, audited or minted");
  }
  const rpc = harness({ mode: "rpc" });
  await consoleCommand(["runs"], rpc.deps);
  assert.match(text(rpc), /^http:\/\/pi-dispatch\.localhost:4790\/runs\nthe console: running/, "the address and the state are fine in rpc mode");
});

test("the browser: opened on a local session for a TCP listener, never with --no-open or off a local session", async () => {
  const local = harness();
  assert.equal((await consoleCommand(["config", "--no-link"], local.deps)).opened, true);
  assert.deepEqual(local.opened, ["http://pi-dispatch.localhost:4790/settings"]);
  assert.match(text(local), /handed to your browser$/m);

  const noOpen = harness();
  const r = await consoleCommand(["config", "--no-open", "--no-link"], noOpen.deps);
  assert.equal(r.opened, false);
  assert.deepEqual(noOpen.opened, []);
  assert.ok(text(noOpen).includes("http://pi-dispatch.localhost:4790/settings"), "the URL is printed all the same");

  const remote = harness({ local: false });
  await consoleCommand(["config", "--no-link"], remote.deps);
  assert.deepEqual(remote.opened, []);
  assert.match(text(remote), /not opened: this is not a local session/);

  const anyHost = harness({ env: { PI_CONSOLE_LISTEN: "0.0.0.0:4790", PI_CONSOLE_BIND_PUBLIC: "1" } });
  await consoleCommand([], anyHost.deps);
  assert.deepEqual(anyHost.opened, [], "<this host> is no address to open");
  assert.match(text(anyHost), /http:\/\/<this host>:4790\//);
});

test("the default local-session check reads the session's env: SSH prints only", async () => {
  const h = harness();
  delete h.deps.isLocal;
  h.deps.sessionEnv = { SSH_CONNECTION: "10.0.0.2 5000 10.0.0.1 22" };
  await consoleCommand(["--no-link"], h.deps);
  assert.deepEqual(h.opened, []);
  h.deps.sessionEnv = {};
  await consoleCommand(["--no-link"], h.deps);
  assert.deepEqual(h.opened, ["http://pi-dispatch.localhost:4790/"], "darwin with no SSH variable is local");
});

test("the probe is the worker's one rule: through its request seam only loopback or the socket is ever contacted", async () => {
  // No `probe` fake here: the command's default, `@edgehero/pi-dispatch/console-probe`, the probe doctor uses too.
  const seen = [];
  const request = (opts, onResponse) => {
    seen.push(opts);
    const req = new EventEmitter();
    req.destroy = () => {};
    req.end = () => setImmediate(() => {
      const res = new EventEmitter();
      res.statusCode = 200;
      res.resume = () => {};
      onResponse(res);
    });
    return req;
  };
  const cases = [
    [{}, "running"],
    [{ PI_CONSOLE_LISTEN: "[::1]:4791" }, "running"],
    [{ PI_CONSOLE_LISTEN: "0.0.0.0:4790", PI_CONSOLE_BIND_PUBLIC: "1" }, "running"],
    [{ PI_CONSOLE_LISTEN: "unix:/run/pd/c.sock" }, "running"],
    [{ PI_CONSOLE_LISTEN: "192.168.1.5:4790", PI_CONSOLE_BIND_PUBLIC: "1" }, "unknown"],
    [{ PI_CONSOLE_LISTEN: "127.0.0.1:0" }, "unknown"],
    [{ PI_CONSOLE_LISTEN: "nonsense" }, "unknown"],
  ];
  for (const [env, want] of cases) {
    const h = harness({ env });
    delete h.deps.probe;
    h.deps.request = request;
    const r = await consoleCommand([], h.deps);
    assert.equal(r.state, want, JSON.stringify(env));
  }
  assert.equal(seen.length, 4, "the three unknowns contacted nothing");
  for (const o of seen) {
    assert.ok(o.socketPath === "/run/pd/c.sock" || ["127.0.0.1", "::1"].includes(o.host), `contacted ${o.host ?? o.socketPath}`);
    assert.equal(o.path, "/healthz");
    assert.equal(o.headers.host, "127.0.0.1");
  }
});

test("probeLine: running, not running with the reason and both ways to start it, unknown with why", () => {
  assert.equal(probeLine({ state: "running" }), "running");
  assert.equal(probeLine({ state: "not-running", reason: "nothing listens there" }), "not running (nothing listens there): start it with pi-dispatch-console serve, or keep it running with pi-dispatch service install --console (docs/console.md)");
  assert.match(probeLine({ state: "unknown", reason: "port 0" }), /not known: port 0/);
});

test("setup link uses the private guarded opener and validated /setup destination, never the public opener or audit payload", async () => {
  const h = harness();
  const result = await consoleCommand(["setup", "--link"], h.deps);
  assert.equal(result.minted, true);
  assert.equal(consolePagePath("setup"), "setup");
  assert.deepEqual(h.order, ["probe", "guarded", "read", "audit:ok", "mint", "openLink"]);
  assert.equal(h.opened[0], `http://pi-dispatch.localhost:4790/login/code#${CODE}&next=/setup`);
  assert.ok(!JSON.stringify(h.rows).includes(CODE));
  const unsafe = harness({ guarded: false });
  assert.equal((await consoleCommand(["setup", "--link"], unsafe.deps)).minted, undefined);
  assert.ok(!unsafe.order.includes("mint"));
  assert.deepEqual(unsafe.opened, []);
  const rpc = harness({ mode: "rpc" });
  await consoleCommand(["setup", "--link"], rpc.deps);
  assert.ok(!rpc.order.includes("mint"), "an RPC client never receives the setup credential");
});

// Issue #849, part 6: with neither flag the link is made where the choice is plain, and the command is otherwise what it was.

test("an enrolled console origin is the address the panel prints and the link and code it makes (issue #882, review)", async () => {
  const h = harness();
  h.deps.origin = "http://127.0.0.1:4790";
  await consoleCommand(["runs", "--link"], h.deps);
  assert.match(text(h), /^http:\/\/127\.0\.0\.1:4790\/runs\nthe console: running/);
  assert.ok(text(h).includes(`sign-in link for "alice" (it works once, within 60 seconds): http://127.0.0.1:4790/login/code#${CODE}&next=/runs`), text(h));
  assert.ok(text(h).includes("or type the sign-in code K7QX-9M2D at http://127.0.0.1:4790/login?next=/runs (it works once, within 5 minutes)"));
  assert.deepEqual(h.opened, [`http://127.0.0.1:4790/login/code#${CODE}&next=/runs`]);
  // The same rule for /dispatch insights' lines.
  assert.deepEqual(consolePageLines({}, "insights?range=7d", { origin: "http://127.0.0.1:4790" }), ["http://127.0.0.1:4790/insights?range=7d", "that is the console's address in its gateway enrollment (sandbox-gateways.json); if the console is not running, start it with pi-dispatch-console serve, or keep it running with pi-dispatch service install --console (docs/console.md)"]);
});

test("enrolledConsoleOrigin reads the enrollment where the console reads it, and is null where there is none or it cannot be read", () => {
  const dir = tempDir("console-command-enrolled-");
  assert.equal(enrolledConsoleOrigin({ env: {}, dir }), null, "no file: no enrollment");
  writeFileSync(join(dir, "sandbox-gateways.json"), JSON.stringify({ version: 1, consoleOrigin: "http://127.0.0.1:4790", hosts: {} }), { mode: 0o600 });
  assert.equal(enrolledConsoleOrigin({ env: {}, dir }), "http://127.0.0.1:4790");
  assert.equal(enrolledConsoleOrigin({ env: {}, dir: null }), null, "a relative file with no folder known");
  writeFileSync(join(dir, "other.json"), JSON.stringify({ version: 1, consoleOrigin: "https://console.example", hosts: {} }), { mode: 0o600 });
  assert.equal(enrolledConsoleOrigin({ env: { PI_SANDBOX_GATEWAYS_FILE: "other.json" }, dir }), "https://console.example");
  assert.equal(enrolledConsoleOrigin({ env: { PI_SANDBOX_GATEWAYS_FILE: join(dir, "other.json") }, dir: null }), "https://console.example", "an absolute file needs no folder");
  writeFileSync(join(dir, "sandbox-gateways.json"), "{", { mode: 0o600 });
  assert.equal(enrolledConsoleOrigin({ env: {}, dir }), null);
});

test("with no flag, one operator and a running console in pi's terminal UI, /dispatch console signs in as --link does", async () => {
  const h = harness();
  const r = await consoleCommand(["runs"], h.deps);
  assert.equal(r.minted, true);
  assert.deepEqual(h.order, ["probe", "guarded", "read", "audit:ok", "mint", "openLink"], "the audit row before the code, as --link");
  assert.match(text(h), /sign-in link for "alice" \(it works once, within 60 seconds\)/);
  // Issue #882: no code to type: the browser here takes the link at once, so a code would only sit in the notice, live.
  assert.equal(h.minted[0].short, undefined);
  assert.ok(!text(h).includes("sign-in code"));
  assert.equal(h.rows[0].kind, undefined);
});

test("with no flag, anything less plain is the old plain address with one line saying why, never a refusal and never a prompt", async () => {
  const cases = {
    "several operators": [harness({ tokens: [{ name: "alice", role: "operator" }, { name: "bob", role: "operator" }], select: (options) => options[0] }), /holds 2 operator tokens; \/dispatch console --link picks one/],
    "not running": [harness({ state: "not-running" }), /the console is not running/],
    "not the terminal UI": [harness({ mode: "rpc" }), /pi runs in rpc mode here/],
    "no guarded drop": [harness({ guarded: false }), /guards no login-code directory/],
    "--no-open": [harness(), /--no-open asks for the address alone; \/dispatch console --link prints one/, ["runs", "--no-open"]],
    "over SSH": [harness({ local: false }), /no sign-in link was made: nothing here would open it; \/dispatch console --link prints one\nnot opened: this is not a local session/],
    "a public bind": [harness({ env: { PI_CONSOLE_LISTEN: "0.0.0.0:4790", PI_CONSOLE_BIND_PUBLIC: "1" } }), /through a tunnel or another host/],
    "a unix socket": [harness({ env: { PI_CONSOLE_LISTEN: "unix:/run/pd/console.sock" } }), /through a tunnel or another host/],
    "no operator token": [harness({ tokens: [{ name: "ann", role: "viewer" }] }), /holds no operator token/],
    "an unreadable tokens file": [harness({ tokensRefusal: "the tokens file is open to other accounts" }), /the tokens file is open to other accounts/],
    "a console not confirmed running": [harness({ state: "unknown" }), /could not be confirmed running/],
    "a Windows host": [(() => { const h = harness(); h.deps.platform = "win32"; return h; })(), /one-time links do not work on a Windows host/],
    "another deployment's console": [(() => { const h = harness(); h.deps.deployment = { same: false, why: "WHY", hint: "HINT" }; return h; })(), /no sign-in link was made: WHY; HINT/],
  };
  for (const [what, [h, said, words]] of Object.entries(cases)) {
    const r = await consoleCommand(words ?? ["runs"], h.deps);
    assert.equal(r.refused, undefined, what);
    assert.equal(r.minted, false, what);
    assert.match(text(h), said, what);
    assert.ok(!h.order.includes("audit:ok") && !h.order.includes("mint") && h.selects.length === 0, `${what}: no row, no code, no prompt`);
  }
  // A failure after it decided to mint is said, and the page still opens: nobody asked for a link.
  const audit = harness({ auditFails: true });
  const failed = await consoleCommand(["runs"], audit.deps);
  assert.deepEqual([failed.refused, failed.minted, failed.opened], [undefined, false, true]);
  assert.match(text(audit), /no sign-in link was made: the audit log could not be written/);
  assert.deepEqual(audit.opened, ["http://pi-dispatch.localhost:4790/runs"]);
  assert.equal(audit.notes.at(-1)[1], "warning", "a fault after deciding is a warning, never the dim status line");
  const mintFails = harness({ mintRefusal: "the code drop could not be written" });
  const refusedMint = await consoleCommand(["runs"], mintFails.deps);
  assert.deepEqual([refusedMint.refused, refusedMint.minted, refusedMint.opened], [undefined, false, true]);
  assert.match(text(mintFails), /no sign-in link was made: the code drop could not be written/);
  assert.equal(mintFails.notes.at(-1)[1], "warning");
  const plain = harness({ tokens: [{ name: "alice", role: "operator" }, { name: "bob", role: "operator" }] });
  await consoleCommand(["runs"], plain.deps);
  assert.equal(plain.notes.at(-1)[1], "info", "a reason not to link is no fault");
  const off = harness();
  assert.equal((await consoleCommand(["runs", "--no-link"], off.deps)).minted, false, "--no-link turns it off");
  assert.ok(!off.order.includes("mint"));
});

test("the default links only for the console whose tokens file it mints into; --link still mints, warned (issue #849's follow-up)", async () => {
  const other = { same: false, why: "WHY", hint: "HINT" };
  const skipped = harness();
  skipped.deps.deployment = other;
  const r = await consoleCommand(["runs"], skipped.deps);
  assert.deepEqual([r.minted, r.opened], [false, true], "the page still opens");
  assert.equal(skipped.notes.at(-1)[1], "warning", "another deployment's console is a warning, not the dim status line");
  const asked = harness();
  asked.deps.deployment = other;
  assert.equal((await consoleCommand(["runs", "--link"], asked.deps)).minted, true, "an asked-for link still mints, as before");
  const said = text(asked);
  assert.match(said, /warning: WHY; the link below may be refused \(HINT\)\nsign-in link for "alice"/, "said above the link it may not take");
  assert.equal(asked.notes.at(-1)[1], "warning");
  for (const deployment of [{ same: true }, undefined]) {
    const h = harness();
    h.deps.deployment = deployment;
    assert.equal((await consoleCommand(["runs"], h.deps)).minted, true, JSON.stringify(deployment));
  }
});

test("consoleDeploymentCheck: the address against the folder's PI_CONSOLE_LISTEN, as the console parses both", () => {
  const folder = (fileEnv, extra = {}) => () => ({ path: "/dep/.env", env: fileEnv, unread: [], hazardSkipped: [], unreadable: null, untrusted: null, ...extra });
  const check = (env, read) => consoleDeploymentCheck({ env, folder: "/dep", platform: "darwin", readFolder: read });
  assert.equal(consoleDeploymentCheck({ env: {}, folder: null, readFolder: () => assert.fail("no folder, no read") }), undefined, "no folder: the drop guard decides");
  assert.deepEqual(check({}, folder({})), { same: true }, "neither names one: both the default");
  assert.deepEqual(check({ PI_CONSOLE_LISTEN: "127.0.0.1:4790" }, folder({})), { same: true }, "the default spelled out is the default");
  assert.deepEqual(check({ PI_CONSOLE_LISTEN: "127.0.0.1:4791" }, folder({ PI_CONSOLE_LISTEN: " 127.0.0.1:4791 " })), { same: true });
  const exported = consoleDeploymentCheck({ env: { PI_CONSOLE_LISTEN: "127.0.0.1:4791" }, folder: "/dep", exported: true, platform: "darwin", readFolder: folder({}) });
  assert.equal(exported.same, false, "an export in pi's environment that the folder does not name");
  assert.equal(exported.why, "/dep/.env puts this deployment's console at the default 127.0.0.1:4790, but this pi opens 127.0.0.1:4791 (PI_CONSOLE_LISTEN in pi's environment), and that console would refuse a code made for this folder");
  assert.equal(exported.hint, "unset PI_CONSOLE_LISTEN in pi's environment or set it to the default 127.0.0.1:4790, or run ./pi-dispatch console in /dep", "an export outranks a pointer, so the advice is the export");
  const elsewhere = check({}, folder({ PI_CONSOLE_LISTEN: "127.0.0.1:4791" }));
  assert.equal(elsewhere.why, "/dep/.env puts this deployment's console at 127.0.0.1:4791, but this pi opens the default 127.0.0.1:4790, and that console would refuse a code made for this folder", "no pointer and a folder whose console is elsewhere");
  assert.equal(elsewhere.hint, "run /dispatch setup so this pi reads that folder's settings, or run ./pi-dispatch console in /dep");
  assert.equal(check({ PI_CONSOLE_LISTEN: "unix:/run/a.sock" }, folder({ PI_CONSOLE_LISTEN: "unix:/run/b.sock" })).same, false);
  // As the console parses them: a port written with a leading zero is the same port, so two spellings of one address agree.
  assert.deepEqual(check({ PI_CONSOLE_LISTEN: "127.0.0.1:04790" }, folder({})), { same: true }, "the default's port, spelled another way");
  assert.deepEqual(check({ PI_CONSOLE_LISTEN: "[::1]:4811" }, folder({ PI_CONSOLE_LISTEN: "[::1]:04811" })), { same: true });
  assert.deepEqual(check({ PI_CONSOLE_LISTEN: "[0:0:0:0:0:0:0:1]:4811" }, folder({ PI_CONSOLE_LISTEN: "[::1]:4811" })), { same: true }, "one IPv6 address, two spellings");
  // A zone id is no URL host: it compares as written, and never throws, which would fail every /dispatch console.
  assert.deepEqual(check({ PI_CONSOLE_LISTEN: "[::1%lo0]:4790" }, folder({ PI_CONSOLE_LISTEN: "[::1%lo0]:4790" })), { same: true });
  assert.equal(check({}, folder({ PI_CONSOLE_LISTEN: "[fe80::1%en0]:4790" })).same, false);
  // A folder's name reaches the operator's terminal: an escape sequence in it is shown, never run.
  const odd = consoleDeploymentCheck({ env: {}, folder: "/d\u001b[2Jep", platform: "darwin", readFolder: () => ({ path: "/d\u001b[2Jep/.env", env: { PI_CONSOLE_LISTEN: "127.0.0.1:4791" }, unread: [], hazardSkipped: [] }) });
  assert.ok(!/[\u0000-\u001f]/.test(odd.why + odd.hint), JSON.stringify(odd));
  assert.match(odd.why, /^\/d\?\[2Jep\/\.env puts/);
  // Also where the trust reader's own reason names a path.
  const distrusted = consoleDeploymentCheck({ env: {}, folder: "/d", platform: "darwin", readFolder: () => ({ path: "/d/.env", untrusted: "is in a folder another account can change: /d\u001b]0;x\u0007", env: {}, unread: [], hazardSkipped: [] }) });
  assert.ok(!/[\u0000-\u001f]/.test(distrusted.why + distrusted.hint), JSON.stringify(distrusted));
  for (const [extra, said] of [[{ unreadable: "EACCES" }, /could not be read \(EACCES\)/], [{ untrusted: "is in a folder another account can change: /dep" }, /another account can change/], [{ unread: [{ key: "PI_CONSOLE_LISTEN", line: 3 }] }, /has a line its service may read differently, and it could set PI_CONSOLE_LISTEN/], [{ hazardSkipped: ["PI_CONSOLE_LISTEN"] }, /may read differently/], [{ shellRunsLine: 1 }, /line 1 is run by the shell rather than read, and could set PI_CONSOLE_LISTEN/]]) {
    const r = check({}, folder({}, extra));
    assert.equal(r.same, false, JSON.stringify(extra));
    assert.match(r.why, said);
    assert.match(r.why, /cannot be told$/);
    assert.equal(r.hint, "fix that line, or run ./pi-dispatch console in /dep");
  }
});
