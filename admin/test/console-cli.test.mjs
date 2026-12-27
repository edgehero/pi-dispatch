import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { basename, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { tempDir } from "./helpers/temp-dir.mjs";
import * as zeroTouchData from "../src/zero-touch-data.mjs";
import { AUDIT_VERIFY_CACHE_MS, cachedFor, cachedPerWindow, deploymentOf, endpointSnapshotFn, HOST_CAPACITY_TIMEOUT_MS, INSIGHTS_CACHE_MS, loadModules, makeSetupExposureReader, readSideOf, RESERVE_ENV_KEYS, runCli, SCHEDULE_ZONES_TIMEOUT_MS, TRIGGER_FIRE_CHECK_TIMEOUT_MS, UPDATES_FACTS_TIMEOUT_MS, setupProviderOf, STOP_DEADLINE_MS, USAGE } from "../src/console/cli.mjs";
import * as live from "../src/console/live.mjs";
import { acquireConsoleLock, consoleLockPath } from "../src/console/lock.mjs";
import * as realPages from "../src/console/pages.mjs";
import * as server from "../src/console/server.mjs";
import * as sandboxData from "../src/sandbox-data.mjs";
import { readTriggerEditor, readTriggerSkew, configLocationsOf, deploymentOwnQueue, FAILED_READ_KEEP_MS, panelEnv, PANEL_SERVICE_KEYS, workerAllowedModelsOf } from "../src/read-model.mjs";
import * as realWhatif from "../src/console/whatif.mjs";
import { RESTART_CLEARED, RESTART_RECHECK_MS, RESTART_TITLE } from "../src/console/restart-notice.mjs";
import { makeRedisClient, VALKEY_CONTEXT_KEYS } from "@edgehero/pi-dispatch/connection";
import { restartBannerHtml } from "../src/console/shell.mjs";

// `pi-dispatch-console` (issue #640) on injected modules: the token, session, code, ticket and audit modules are fakes
// here, so these tests pin the command's own rules (exit codes, what it prints and where, the startup refusals, the
// lock) and nothing of its collaborators.

const T0 = Date.UTC(2026, 9, 14, 12, 0, 0);
const TOKEN = `pdc_${"t".repeat(43)}`;
const CODE = "k".repeat(43);
const SHORT = "K7QX9M2D";
// The Valkey a fake deployment names: one that no client can be built for (see `resolvePaths` in `fakeModules`).
const NO_VALKEY_URL = "not-a-url";

function fakeModules({ tokens = [{ name: "alice", role: "operator", sha256: "a".repeat(64), createdAt: "2026-10-01T00:00:00.000Z" }], kept = [], tokensRefusal = null, auditFails = false, verify = { ok: true, rows: 3, startsAt: null } } = {}) {
  const rows = [];
  const calls = [];
  // `kept`: entries of a role this console does not know (issue #761), carried apart from `tokens` as the parser does.
  const file = kept.length === 0 ? { version: 1, generation: 0, tokens } : { version: 1, generation: 0, tokens, carry: { kept, extras: {}, top: {} } };
  // The #641 read side, faked: one fleet reader the serve tests can watch being built and disposed.
  const fleet = {
    built: [],
    disposed: 0,
    snapshots: 0,
    // What each snapshot was asked for (issue #737: the waiting jobs are asked per call), null for nothing.
    asked: [],
    async snapshot(opts) {
      fleet.snapshots += 1;
      fleet.asked.push(opts ?? null);
      return { queue: { pausedState: false, pausedPartial: false, counts: { waiting: 2, active: 1 } }, failed: { rows: [{ jobId: "j1", queue: "pi", attemptsMade: 1, endedAt: 1, failedReason: "boom" }], more: 0 } };
    },
    async dispose() {
      fleet.disposed += 1;
    },
  };
  const pageDepsSeen = [];
  const insightCalls = [];
  return {
    rows,
    calls,
    fleet,
    pageDepsSeen,
    insightCalls,
    server,
    live,
    pages: {
      ...realPages,
      loadPageData: async (name, query, deps) => (pageDepsSeen.push(deps), { snap: await deps.fleet.snapshot() }),
      pagePanels: async (name, ctx) => [{ id: "p-main", html: `<p>${name} ${ctx.session.role}</p>` }],
      renderPage: async (name) => ({ status: 200, html: `<!doctype html><title>${name}</title>` }),
    },
    insights: { assembleInsights: async (paths, window, opts) => (insightCalls.push({ paths, window, opts }), { window }) },
    pricing: { listPricedModels() {}, getPricedModel() {}, isZeroRated() {}, reprice() {}, piAiVersion() {}, other() {} },
    connection: { useValkeyContext: (fn) => calls.push(["valkey-context", typeof fn, fn]) },
    tokens: {
      TOKEN_ROLES: ["operator", "viewer"],
      tokensFilePath: (env, dir) => join(dir, env.PI_CONSOLE_TOKENS_FILE || "console-tokens.json"),
      readTokensFile: () => (tokensRefusal ? { refusal: tokensRefusal } : { file }),
      operatorCount: (f) => f.tokens.filter((t) => t.role === "operator").length,
      keptTokens: (f) => f.carry?.kept ?? [],
      findToken: () => null,
      addToken: (args) => {
        calls.push(["add", args]);
        return args.name === "taken" ? { invalid: "a token named taken already exists" } : { token: TOKEN, entry: { name: args.name, role: args.role } };
      },
      rotateToken: (args) => (calls.push(["rotate", args]), { token: TOKEN, entry: { name: args.name } }),
      revokeToken: (args) => (calls.push(["revoke", args]), args.name === "ghost" ? { invalid: "there is no token named ghost" } : { ok: true }),
      endAllSessions: (args) => (calls.push(["end-all", args]), { ok: true, generation: 1 }),
    },
    audit: {
      makeConsoleAudit: () => ({
        append(row) {
          if (auditFails) {
            const e = new Error("disk full");
            e.code = "ENOSPC";
            throw e;
          }
          rows.push(row);
          return row;
        },
      }),
      verifyConsoleAudit: () => verify,
    },
    sessions: {
      // The store's whole surface as the server and the hub call it (issue #737 adds the verdict, the reason a session
      // ended, and the one-shot flash), each a no-op: these tests pin the command, not the store.
      makeSessionStore: () => ({ create: () => ({ id: "s".repeat(43) }), get: () => null, peek: () => null, verdict: () => ({ ended: null }), endedOf: () => null, destroy(id, reason = null) {}, setFlash() {}, takeFlash: () => null }),
      sessionCookie: () => "pdc_session=x",
      clearSessionCookie: () => "pdc_session=; Max-Age=0",
      readSessionCookie: () => null,
      sessionDigest: () => "d".repeat(12),
    },
    loginCodes: {
      loginCodesDir: (p) => join(p, "..", "console-login-codes"),
      mintLoginCode: (args) => (calls.push(["mint", args]), { code: CODE, ...(args.short ? { short: SHORT } : {}) }),
      consumeLoginCode: () => ({ refusal: "unknown" }),
    },
    confirm: { makeConfirmTickets: () => ({ issue: () => ({ ticket: "t", expiresAt: T0 + 300_000 }), redeem: () => ({ refusal: "no" }) }) },
    readModel: {
      FAILED_READ_KEEP_MS,
      configLocationsOf,
      readTriggerEditor,
      makeFolderSkills: () => () => null,
      writePauseWindows: () => ({ ok: true }),
      panelEnv: ({ env }) => ({ env: { ...env }, dir: null, notice: undefined }),
      panelValkeyContext: (args) => (calls.push(["panel-context", args.pointerDir]), {}),
      // Never the real default, redis://127.0.0.1:6379 (issue #1060): a test whose page deps reach a real Valkey read
      // would send it to CI's shared Valkey or a developer's own Redis. No client can be built for this one, so such a
      // read fails at once, before any connection. A test that wants a Valkey names it in its deployment's env.
      resolvePaths: (env) => ({ valkeyUrl: env.VALKEY_URL ?? NO_VALKEY_URL, logsDir: env.PI_LOGS_DIR ?? "./logs", triggersPath: env.PI_TRIGGERS_FILE ?? "./triggers.json", subscriptionsPath: "./subscriptions.json" }),
      createFleetReader: (paths, seams) => (fleet.built.push({ paths, seams }), fleet),
      readSubscriptions: (args) => (calls.push(["subscriptions", args.subscriptionsPath]), { version: 1, subscriptions: [] }),
      scanRunRecords: (args) => (calls.push(["scan", args.logsDir, args.sinceMs]), []),
    },
    whatif: realWhatif,
  };
}

function deployment(env = {}) {
  const dir = tempDir("console-cli-");
  return { dir, env: { PI_LOGS_DIR: join(dir, "logs"), PI_CONSOLE_LISTEN: "127.0.0.1:0", PI_DISPATCH_DEPLOYMENT_FILE: join(dir, "no-pointer.json"), ...env } };
}

async function cli(argv, { modules = fakeModules(), env, dir, ...io } = {}) {
  const out = [];
  const err = [];
  const where = dir ?? deployment().dir;
  const code = await runCli([...argv, "--deployment", where], { env: env ?? deployment().env, modules, now: () => T0, uid: process.geteuid?.(), out: (l) => out.push(l), err: (l) => err.push(l), ...io });
  return { code, out, err, modules };
}

test("--help prints the usage and exits 0; no command, an unknown command or option exits 2 with a sentence", async () => {
  const help = await runCli(["--help"], { out: (l) => assert.equal(l, USAGE), err: () => assert.fail("nothing on stderr") });
  assert.equal(help, 0);
  for (const argv of [[], ["frobnicate"], ["token"], ["token", "add", "--bogus"]]) {
    const err = [];
    const code = await runCli(argv, { modules: fakeModules(), env: deployment().env, out: () => {}, err: (l) => err.push(l) });
    assert.equal(code, 2, argv.join(" "));
    assert.match(err.join("\n"), /^pi-dispatch-console: /);
  }
});

test("token add prints the token ALONE on one stdout line, says so on stderr, and audits as the shell", async () => {
  const r = await cli(["token", "add", "--name", "alice", "--role", "operator"]);
  assert.equal(r.code, 0);
  assert.deepEqual(r.out, [TOKEN]);
  assert.ok(!r.err.join("\n").includes(TOKEN), "stderr never carries the token");
  assert.deepEqual(r.modules.rows, [{ actor: { name: "shell", role: "shell", session: null }, outcome: "ok", action: "token-added", target: "alice" }]);
  assert.ok(!JSON.stringify(r.modules.rows).includes("pdc_"));
});

test("token add refuses a bad role and a refused name with exit 2, printing no token", async () => {
  for (const argv of [["token", "add", "--name", "a", "--role", "admin"], ["token", "add", "--name", "a"], ["token", "add", "--role", "viewer"], ["token", "add", "--name", "taken", "--role", "viewer"]]) {
    const r = await cli(argv);
    assert.equal(r.code, 2, argv.join(" "));
    assert.deepEqual(r.out, []);
    assert.deepEqual(r.modules.rows, []);
  }
});

test("token rotate prints the new token alone; revoke, list and sessions end-all never print one", async () => {
  const rotate = await cli(["token", "rotate", "--name", "alice"]);
  assert.deepEqual([rotate.code, rotate.out], [0, [TOKEN]]);
  assert.equal(rotate.modules.rows[0].action, "token-rotated");
  for (const [argv, action] of [[["token", "revoke", "--name", "alice"], "token-revoked"], [["sessions", "end-all"], "sessions-ended"], [["token", "list"], null]]) {
    const r = await cli(argv);
    assert.equal(r.code, 0, argv.join(" "));
    const all = [...r.out, ...r.err].join("\n");
    assert.ok(!all.includes("pdc_") && !all.includes("a".repeat(64)), `${argv.join(" ")} printed a secret or a hash`);
    assert.equal(r.modules.rows[0]?.action ?? null, action);
  }
  const list = await cli(["token", "list"]);
  assert.deepEqual(list.out, ["alice\toperator\t2026-10-01T00:00:00.000Z"]);
  assert.equal((await cli(["token", "revoke", "--name", "ghost"])).code, 2);
});

test("a failed audit append after a CLI change is said loudly and exits 1; the token is still shown once", async () => {
  const r = await cli(["token", "add", "--name", "alice", "--role", "viewer"], { modules: fakeModules({ auditFails: true }) });
  assert.equal(r.code, 1);
  assert.deepEqual(r.out, [TOKEN]);
  assert.match(r.err.join("\n"), /audit row could not be written \(ENOSPC/);
});

test("link prints a one-time URL with the code in the fragment, for a known name only", async () => {
  const r = await cli(["link", "--name", "alice"], { env: deployment({ PI_CONSOLE_LISTEN: "127.0.0.1:4790" }).env });
  assert.equal(r.code, 0);
  assert.deepEqual(r.out, [`http://pi-dispatch.localhost:4790/login/code#${CODE}`], "stdout is the link alone, as it always was");
  assert.equal(r.modules.rows[0].action, "login-code");
  assert.ok(!JSON.stringify(r.modules.rows).includes(CODE), "the audit row never holds the code");
  // Issue #882: a short code to type beside it, each with its life, and one row saying both were made.
  assert.deepEqual(r.err, ["open it within 60 seconds; it works once", "or type this sign-in code at http://pi-dispatch.localhost:4790/login within 5 minutes; it works once too: K7QX-9M2D"]);
  assert.equal(r.modules.calls.find((c) => c[0] === "mint")[1].short, true);
  assert.equal(r.modules.rows[0].kind, "link-and-short-code");
  assert.ok(!JSON.stringify(r.modules.rows).includes(SHORT) && !JSON.stringify(r.modules.rows).includes("K7QX-9M2D"), "nor the short code");
  const setup = await cli(["link", "--name", "alice", "--next", "/setup"], { env: deployment({ PI_CONSOLE_LISTEN: "127.0.0.1:4790" }).env });
  assert.match(setup.err[1], /at http:\/\/pi-dispatch\.localhost:4790\/login\?next=\/setup within 5 minutes/, "the sign-in page that lands on /setup");
  assert.equal((await cli(["link", "--name", "nobody"])).code, 2);
  const unix = await cli(["link", "--name", "alice"], { env: deployment({ PI_CONSOLE_LISTEN: "unix:/tmp/pd.sock" }).env });
  assert.match(unix.out[0], /^http:\/\/pi-dispatch\.localhost:<the local port of your ssh -L tunnel>\/login\/code#/);
});

test("an enrolled console origin is the address link prints its link and code for, as it is the one the write guard accepts (issue #882, review)", async () => {
  const dep = deployment({ PI_CONSOLE_LISTEN: "127.0.0.1:4790" });
  writeFileSync(join(dep.dir, "sandbox-gateways.json"), JSON.stringify({ version: 1, consoleOrigin: "http://127.0.0.1:4790", hosts: {} }), { mode: 0o600 });
  const r = await cli(["link", "--name", "alice"], { env: dep.env, dir: dep.dir });
  assert.equal(r.code, 0, r.err.join("\n"));
  assert.deepEqual(r.out, [`http://127.0.0.1:4790/login/code#${CODE}`]);
  assert.equal(r.err[1], "or type this sign-in code at http://127.0.0.1:4790/login within 5 minutes; it works once too: K7QX-9M2D");
  // --port is the person's own tunnel, said on purpose: it wins.
  assert.deepEqual((await cli(["link", "--name", "alice", "--port", "8080"], { env: dep.env, dir: dep.dir })).out, [`http://pi-dispatch.localhost:8080/login/code#${CODE}`]);
  // An enrollment that cannot be read names no origin: the listen address, as with none.
  writeFileSync(join(dep.dir, "sandbox-gateways.json"), "not json", { mode: 0o600 });
  assert.deepEqual((await cli(["link", "--name", "alice"], { env: dep.env, dir: dep.dir })).out, [`http://pi-dispatch.localhost:4790/login/code#${CODE}`]);
});

test("link --port prints the link for the tunnel's local port at pi-dispatch.localhost, over tcp or a unix socket; a bad port mints nothing", async () => {
  for (const listen of ["127.0.0.1:4790", "unix:/tmp/pd.sock"]) {
    const r = await cli(["link", "--name", "alice", "--port", "8080"], { env: deployment({ PI_CONSOLE_LISTEN: listen }).env });
    assert.equal(r.code, 0, listen);
    assert.deepEqual(r.out, [`http://pi-dispatch.localhost:8080/login/code#${CODE}`], listen);
  }
  assert.deepEqual((await cli(["link", "--name", "alice", "--port", "1"])).out, [`http://pi-dispatch.localhost:1/login/code#${CODE}`]);
  assert.deepEqual((await cli(["link", "--name", "alice", "--port", "65535"])).out, [`http://pi-dispatch.localhost:65535/login/code#${CODE}`]);
  assert.deepEqual((await cli(["link", "--name", "alice", "--port", "0080"])).out, [`http://pi-dispatch.localhost:80/login/code#${CODE}`], "the number, not the digits typed");
  for (const bad of ["0", "65536", "99999", "123456", "abc", "80a", " 80", "-1", "8.0", "", "0x50"]) {
    // `--port=<v>`, so a value that starts with a dash reaches the rule rather than the parser's own refusal.
    const r = await cli(["link", "--name", "alice", `--port=${bad}`]);
    assert.equal(r.code, 2, JSON.stringify(bad));
    assert.deepEqual(r.out, [], JSON.stringify(bad));
    assert.ok(r.err.includes("pi-dispatch-console: --port must be a port number (1 to 65535): the local port of your ssh -L tunnel"), `${JSON.stringify(bad)}: ${r.err.join(" | ")}`);
    assert.equal(r.modules.calls.filter((c) => c[0] === "mint").length, 0, `${JSON.stringify(bad)}: no code minted`);
    assert.deepEqual(r.modules.rows, [], `${JSON.stringify(bad)}: nothing audited`);
  }
  // --port with no value is the parser's refusal.
  assert.equal((await cli(["link", "--name", "alice", "--port"])).code, 2);
});

test("--port on any command but link and open is refused before anything runs: it would be ignored, so it is said", async () => {
  for (const argv of [["serve"], ["token", "add", "--name", "a", "--role", "viewer"], ["token", "list"], ["token", "revoke", "--name", "alice"], ["token", "rotate", "--name", "alice"], ["sessions", "end-all"], ["audit", "verify"]]) {
    const r = await cli([...argv, "--port", "8080"], { until: Promise.resolve() });
    assert.equal(r.code, 2, argv.join(" "));
    assert.deepEqual(r.err, ["pi-dispatch-console: --port is for link and open only"], argv.join(" "));
    assert.deepEqual([r.out, r.modules.calls, r.modules.rows], [[], [], []], `${argv.join(" ")}: nothing ran`);
  }
  assert.match(USAGE, /^  link \[--name <name>\] \[--port <n>\] \[--next \/setup\] {2}a one-time sign-in link \(60 seconds\) and a code to type \(5 minutes\)$/m);
});

test("link needs no --name with exactly one operator, says why with none or several, and still refuses an empty one", async () => {
  const tokenOf = (name) => ({ name, role: "operator", sha256: "a".repeat(64), createdAt: "2026-10-01T00:00:00.000Z" });
  const sole = await cli(["link"], { env: deployment({ PI_CONSOLE_LISTEN: "127.0.0.1:4790" }).env });
  assert.equal(sole.code, 0);
  assert.deepEqual(sole.out, [`http://pi-dispatch.localhost:4790/login/code#${CODE}`]);
  const none = await cli(["link"], { modules: fakeModules({ tokens: [] }) });
  assert.equal(none.code, 2);
  assert.match(none.err.join(" "), /no operator token yet/);
  const two = await cli(["link"], { modules: fakeModules({ tokens: [tokenOf("a"), tokenOf("b")] }) });
  assert.equal(two.code, 2);
  assert.match(two.err.join(" "), /2 operator tokens, so name one/);
  assert.equal((await cli(["link", "--name", ""])).code, 2, "a script's empty $NAME is no request for the sole operator");
});

test("open: audit, then mint, hand the link to the browser, print no code, and pass --next", async () => {
  const opened = [];
  const r = await cli(["open", "--next", "/setup"], { env: deployment({ PI_CONSOLE_LISTEN: "127.0.0.1:4790" }).env, isTTY: false, isLocal: () => true, openLink: (url) => { opened.push(url); return {}; } });
  assert.equal(r.code, 0);
  assert.deepEqual(r.out, [], "no code on stdout");
  assert.deepEqual(opened, [`http://pi-dispatch.localhost:4790/login/code#${CODE}&next=/setup`]);
  assert.equal(r.modules.rows.filter((row) => row.action === "login-code").length, 1);
});

test("open: a unix socket is the tunnel path even at the machine's own keyboard, with the tunnel's port in the link", async () => {
  const opened = [];
  const r = await cli(["open"], { env: deployment({ PI_CONSOLE_LISTEN: "unix:/tmp/pd.sock" }).env, isTTY: false, isLocal: () => true, openLink: (url) => { opened.push(url); return {}; } });
  assert.equal(r.code, 2, "no terminal to wait on, so it stops");
  assert.deepEqual(opened, [], "a browser could not have reached it");
  assert.match(r.err.join(" "), /link for a link to pass along/);
});

test("open: over SSH the tunnel line is right for IPv4 and for IPv6", async () => {
  for (const [listen, line] of [["127.0.0.1:4790", "ssh -L 4790:127.0.0.1:4790 <this host>"], ["[::1]:4790", "ssh -L 4790:[::1]:4790 <this host>"]]) {
    const r = await cli(["open"], { env: deployment({ PI_CONSOLE_LISTEN: listen }).env, isTTY: true, isLocal: () => false, enter: { next: async () => false, close() {} } });
    assert.ok(r.err.join(" ").includes(line), `${listen}: ${r.err.join(" ")}`);
  }
});

test("open: over SSH on a socket the printed link carries the tunnel's port, and --port is honoured", async () => {
  let presses = 1;
  const enter = { next: async () => presses-- > 0, close() {} };
  const modules = fakeModules();
  // The link is taken at once, so the watch ends after its first look.
  modules.loginCodes.codePending = () => false;
  const r = await cli(["open"], { modules, env: deployment({ PI_CONSOLE_LISTEN: "unix:/tmp/pd.sock" }).env, isTTY: true, isLocal: () => false, enter, sleep: async () => {} });
  assert.equal(r.code, 0);
  assert.deepEqual(r.out, [`http://pi-dispatch.localhost:4790/login/code#${CODE}`]);
  const opened = [];
  const ported = await cli(["open", "--port", "8080"], { env: deployment({ PI_CONSOLE_LISTEN: "127.0.0.1:4790" }).env, isTTY: false, isLocal: () => true, openLink: (url) => { opened.push(url); return {}; } });
  assert.equal(ported.code, 0);
  assert.deepEqual(opened, [`http://pi-dispatch.localhost:8080/login/code#${CODE}`]);
});

test("open and link name this deployment's own binary when it has one", async () => {
  const d = deployment({ PI_CONSOLE_LISTEN: "127.0.0.1:4790" });
  mkdirSync(join(d.dir, "node_modules", ".bin"), { recursive: true });
  writeFileSync(join(d.dir, "node_modules", ".bin", "pi-dispatch-console"), "");
  const r = await cli(["open"], { dir: d.dir, env: d.env, cwd: d.dir, isTTY: false, isLocal: () => false });
  assert.match(r.err.join(" "), /\.\/node_modules\/\.bin\/pi-dispatch-console link for a link to pass along/);
});

test("open: a token gone by the time of a fresh link gets no code", async () => {
  const modules = fakeModules();
  let reads = 0;
  const readTokensFile = modules.tokens.readTokensFile;
  modules.tokens.readTokensFile = (...args) => { reads += 1; return reads > 1 ? { file: { version: 1, generation: 0, tokens: [] } } : readTokensFile(...args); };
  const r = await cli(["open"], { modules, env: deployment({ PI_CONSOLE_LISTEN: "127.0.0.1:4790" }).env, isTTY: false, isLocal: () => true, openLink: () => ({}) });
  assert.equal(r.code, 2);
  assert.equal(modules.rows.filter((row) => row.action === "login-code").length, 0);
});

test("device list and revoke (#849): ids and names only, audited, and refused where there is nothing to act on", async () => {
  const d = deployment({ PI_CONSOLE_LISTEN: "127.0.0.1:4790" });
  const modules = fakeModules();
  const { makeDeviceTrust } = await import("../src/console/device-trust.mjs");
  modules.deviceTrust = { makeDeviceTrust };
  const trust = makeDeviceTrust({ tokensPath: join(d.dir, "console-tokens.json") });
  const made = trust.remember({ name: "alice", role: "operator", tokenHash: "a".repeat(64), generation: 0, label: "Chrome on macOS" });
  const list = await cli(["device", "list"], { dir: d.dir, env: d.env, modules });
  assert.equal(list.code, 0);
  assert.match(list.out[0], /^[0-9a-f]{12} {2}alice {2}operator {2}Chrome on macOS {2}remembered /);
  assert.ok(!list.out.join(" ").includes(made.secret) && !list.out.join(" ").includes(made.hash), "never a secret, never the whole hash");
  assert.equal((await cli(["device", "revoke"], { dir: d.dir, env: d.env, modules })).code, 2, "needs one of --id or --name");
  assert.equal((await cli(["device", "revoke", "--id", "nope", "--name", "alice"], { dir: d.dir, env: d.env, modules })).code, 2, "not both");
  assert.equal((await cli(["device", "revoke", "--id", "nope"], { dir: d.dir, env: d.env, modules })).code, 2);
  const revoked = await cli(["device", "revoke", "--name", "alice"], { dir: d.dir, env: d.env, modules });
  assert.equal(revoked.code, 0);
  assert.match(revoked.out[0], /stopped remembering 1 device/);
  assert.equal(trust.list().devices[0].ended.reason, "removed");
  assert.equal(modules.rows.filter((r) => r.action === "device-ended").length, 1);
  assert.equal((await cli(["device", "revoke", "--name", "alice"], { dir: d.dir, env: d.env, modules })).code, 2, "an ended device is nothing to revoke");
  assert.match(USAGE, /device revoke --id <id> \| --name <name>/);
});

test("audit verify: intact is 0, a broken chain is 2 naming where", async () => {
  const ok = await cli(["audit", "verify"], { modules: fakeModules({ verify: { ok: true, rows: 3, startsAt: { file: "2026-09.jsonl", seq: 40 } } }) });
  assert.equal(ok.code, 0);
  assert.match(ok.out[0], /3 rows.*intact.*starts at 2026-09.jsonl row 40/);
  // A line whose prev matched the row before it and whose seq does not follow: the line is damaged alone.
  const broken = await cli(["audit", "verify"], { modules: fakeModules({ verify: { ok: false, rows: 7, broken: { file: "2026-10.jsonl", line: 8, reason: "seq 9 follows seq 7" }, last: { file: "2026-10.jsonl", line: 7, seq: 7 }, suspect: null, files: [] } }) });
  assert.equal(broken.code, 2);
  assert.deepEqual(broken.err, ["pi-dispatch-console: the console audit log's chain breaks at 2026-10.jsonl line 8: seq 9 follows seq 7. Rows through row 7 are intact; keep the file for inspection"]);
});

test("audit verify on a broken prev vouches for neither end of the link: the rows before the row before it are intact", async () => {
  // A real log, row 5's outcome edited: row 6's prev no longer matches. Row 5 was read before the break, but the chain
  // cannot tell whether it or line 6 changed, so the sentence vouches for rows through 4 and names both ends. The first
  // version said "Rows before it (5) are intact", vouching for the edited row.
  const { makeConsoleAudit, verifyConsoleAudit } = await import("@edgehero/pi-dispatch/console-audit");
  const dep = deployment();
  const logsDir = join(dep.dir, "logs");
  for (let i = 1; i <= 7; i++) makeConsoleAudit({ logsDir, now: () => T0 + i * 60_000, alive: () => true }).append({ actor: { name: "ops", role: "operator", session: null }, action: "login", outcome: "ok" });
  const file = join(logsDir, "console-audit", "2026-10.jsonl");
  writeFileSync(file, readFileSync(file, "utf8").replace(/^(.*"seq":5,.*)"outcome":"ok"/m, '$1"outcome":"refused"'));
  const seen = [];
  const modules = fakeModules();
  modules.audit.verifyConsoleAudit = (args) => (seen.push(args.withLast), verifyConsoleAudit(args));
  const r = await cli(["audit", "verify"], { modules, dir: dep.dir, env: { ...dep.env, PI_LOGS_DIR: logsDir } });
  assert.equal(r.code, 2);
  assert.deepEqual(seen, [true], "asks the verifier for the ends of the link");
  assert.deepEqual(r.err, ["pi-dispatch-console: the console audit log's chain breaks at 2026-10.jsonl line 6: prev does not match the row before it (seq 5): a row was changed, removed or moved. Row 5 before it (2026-10.jsonl line 5) is not vouched for either: the link between the two does not hold, so the chain cannot tell whether row 5 was changed. Rows through row 4 are intact; keep the file for inspection"]);
  assert.deepEqual(verifyConsoleAudit({ logsDir }), { ok: false, rows: 5, broken: { file: "2026-10.jsonl", line: 6, reason: "prev does not match the row before it (seq 5): a row was changed, removed or moved" } }, "the verifier's own result, without withLast, is as it was");
  // The link's other end is the first row: nothing is vouched for. A directory that cannot be read is no line.
  const first = await cli(["audit", "verify"], { modules: fakeModules({ verify: { ok: false, rows: 1, broken: { file: "2026-10.jsonl", line: 2, reason: "prev does not match the row before it (seq 1): a row was changed, removed or moved" }, last: null, suspect: { file: "2026-10.jsonl", line: 1, seq: 1 }, files: [] } }) });
  assert.match(first.err.join("\n"), /Row 1 before it \(2026-10\.jsonl line 1\) is not vouched for either: the link between the two does not hold, so the chain cannot tell whether row 1 was changed\. No row before it is vouched for; keep the file for inspection$/);
  const dir = await cli(["audit", "verify"], { modules: fakeModules({ verify: { ok: false, rows: 0, broken: { file: null, line: 0, reason: "the audit directory /x/console-audit cannot be read (EACCES)" }, last: null, suspect: null, files: [] } }) });
  assert.deepEqual(dir.err, ["pi-dispatch-console: the console audit log cannot be checked: the audit directory /x/console-audit cannot be read (EACCES)"]);
});

test("audit verify: an edited row followed by a garbled line is not vouched for, whatever the garbled line says", async () => {
  // A real log, row 5's outcome edited and line 6 cut short. Line 6 shows no prev at all, so nothing vouches for row 5:
  // the sentence names it and counts only rows through 4 as intact.
  const { makeConsoleAudit, verifyConsoleAudit } = await import("@edgehero/pi-dispatch/console-audit");
  const dep = deployment();
  const logsDir = join(dep.dir, "logs");
  for (let i = 1; i <= 7; i++) makeConsoleAudit({ logsDir, now: () => T0 + i * 60_000, alive: () => true }).append({ actor: { name: "ops", role: "operator", session: null }, action: "login", outcome: "ok" });
  const file = join(logsDir, "console-audit", "2026-10.jsonl");
  const modules = fakeModules();
  modules.audit.verifyConsoleAudit = verifyConsoleAudit;
  const lines = readFileSync(file, "utf8").split("\n");
  lines[4] = lines[4].replace('"outcome":"ok"', '"outcome":"refused"');
  lines[5] = lines[5].slice(0, 30);
  writeFileSync(file, lines.join("\n"));
  const r = await cli(["audit", "verify"], { modules, dir: dep.dir, env: { ...dep.env, PI_LOGS_DIR: logsDir } });
  assert.equal(r.code, 2);
  assert.deepEqual(r.err, ["pi-dispatch-console: the console audit log's chain breaks at 2026-10.jsonl line 6: the line is not a JSON row (damaged, or written by something else). Row 5 before it (2026-10.jsonl line 5) is not vouched for either: the link between the two does not hold, so the chain cannot tell whether row 5 was changed. Rows through row 4 are intact; keep the file for inspection"]);
});

test("serve refuses to start, exit 2: a public bind, a hostname bind, a bad tokens file, no operator token", async () => {
  const cases = [
    [{ env: deployment({ PI_CONSOLE_LISTEN: "0.0.0.0:4790" }).env }, /PI_CONSOLE_BIND_PUBLIC/],
    [{ env: deployment({ PI_CONSOLE_LISTEN: "localhost:4790" }).env }, /not an IP literal/],
    [{ modules: fakeModules({ tokensRefusal: "the tokens file is readable by others; chmod 600 it" }) }, /chmod 600/],
    [{ modules: fakeModules({ tokens: [{ name: "v", role: "viewer", sha256: "b".repeat(64), createdAt: "2026-10-01T00:00:00.000Z" }] }) }, /no operator token/],
  ];
  for (const [opts, why] of cases) {
    const r = await cli(["serve"], { ...opts, until: Promise.resolve() });
    assert.equal(r.code, 2);
    assert.match(r.err.join("\n"), why);
    assert.deepEqual(r.out, []);
  }
});

test("serve refuses a too-long or permissive unix socket", { skip: process.platform === "win32" ? "unix sockets" : false }, async () => {
  const long = await cli(["serve"], { env: deployment({ PI_CONSOLE_LISTEN: `unix:/${"x".repeat(120)}` }).env, until: Promise.resolve() });
  assert.equal(long.code, 2);
  assert.match(long.err.join("\n"), /bytes, and this platform allows at most/);
  const dep = deployment();
  const sockDir = join(tempDir("pdc-"), "s");
  mkdirSync(sockDir);
  chmodSync(sockDir, 0o755);
  const loose = await cli(["serve"], { dir: dep.dir, env: { ...dep.env, PI_CONSOLE_LISTEN: `unix:${join(sockDir, "c.sock")}` }, until: Promise.resolve() });
  assert.equal(loose.code, 2);
  assert.match(loose.err.join("\n"), /mode 755.*chmod 700/);
});

function get(port, path, host = `127.0.0.1:${port}`) {
  return new Promise((resolve, reject) => {
    request({ host: "127.0.0.1", port, path, headers: { host }, setHost: false }, (res) => {
      let text = "";
      res.on("data", (c) => (text += c));
      res.on("end", () => resolve({ status: res.statusCode, text }));
    }).on("error", reject).end();
  });
}

test("serve prints an enrolled console origin as its address, naming where it listens (issue #882, review)", async (t) => {
  const dep = deployment();
  writeFileSync(join(dep.dir, "sandbox-gateways.json"), JSON.stringify({ version: 1, consoleOrigin: "http://127.0.0.1:4790", hosts: {} }), { mode: 0o600 });
  let stop;
  const until = new Promise((resolve) => (stop = resolve));
  t.after(() => stop());
  let listening;
  const up = new Promise((resolve) => (listening = resolve));
  const out = [];
  const running = runCli(["serve", "--deployment", dep.dir], { env: dep.env, modules: fakeModules(), now: () => T0, uid: process.geteuid?.(), out: (l) => out.push(l), err: () => {}, until, onListening: listening });
  const server = await up;
  assert.equal(out[0], `pi-dispatch console on http://127.0.0.1:4790/ (its address in sandbox-gateways.json; it listens on 127.0.0.1:${server.address().port})`);
  assert.equal(out.length, 2, "no tunnel line: the enrollment names the address a browser uses");
  stop();
  assert.equal(await running, 0);
});

test("serve prints the URL and an ssh -L hint (never a token), answers, holds the lock against a second serve, and releases it", async (t) => {
  const dep = deployment();
  let stop;
  const until = new Promise((resolve) => (stop = resolve));
  // A failed assertion below must still stop the server, or its open listener keeps the run alive forever.
  t.after(() => stop());
  let listening;
  const up = new Promise((resolve) => (listening = resolve));
  const modules = fakeModules();
  const out = [];
  const err = [];
  const running = runCli(["serve", "--deployment", dep.dir], { env: dep.env, modules, now: () => T0, uid: process.geteuid?.(), out: (l) => out.push(l), err: (l) => err.push(l), until, onListening: listening });
  const server = await up;
  const port = server.address().port;
  assert.match(out[0], new RegExp(`^pi-dispatch console on http://pi-dispatch.localhost:${port}/$`));
  assert.match(out[1], new RegExp(`ssh -L ${port}:127\\.0\\.0\\.1:${port} <this host>`));
  assert.equal(out[2], "sign in: pi-dispatch-console link --name <you> prints a one-time link and a code to type; or paste a token (pi-dispatch-console token add --name <you> --role operator makes one)", "how to get in, never a token");
  assert.equal(out.length, 3);
  assert.ok(![...out, ...err].join("\n").includes("pdc_"));
  assert.equal(modules.rows.at(-1).action, "serve-started");
  assert.equal((await get(port, "/healthz")).text, "ok");
  assert.equal((await get(port, "/healthz", "host.docker.internal")).status, 421);
  const lockPath = consoleLockPath(join(dep.dir, "logs"));
  assert.equal(readFileSync(lockPath, "utf8").trim(), String(process.pid));

  const second = await cli(["serve"], { dir: dep.dir, env: dep.env, until: Promise.resolve() });
  assert.equal(second.code, 2);
  assert.match(second.err.join("\n"), /another console \(pid \d+\) is already serving this deployment/);

  stop();
  assert.equal(await running, 0);
  assert.equal(existsSync(lockPath), false, "the lock is released on stop");
  assert.equal(server.listening, false);
});

test("the lock: a dead holder is taken over, a live one refuses, and release never removes another's lock", () => {
  const logsDir = join(tempDir("console-lock-"), "logs");
  const a = acquireConsoleLock({ logsDir, pid: 111, alive: () => true });
  assert.equal(typeof a.release, "function");
  assert.match(acquireConsoleLock({ logsDir, pid: 222, alive: () => true }).refusal, /pid 111/);
  const b = acquireConsoleLock({ logsDir, pid: 222, alive: (pid) => pid !== 111 });
  assert.equal(typeof b.release, "function", "111 is dead, so 222 takes over");
  a.release();
  assert.equal(readFileSync(a.path, "utf8").trim(), "222", "the old holder's release left the new lock alone");
  b.release();
  assert.equal(existsSync(a.path), false);
  writeFileSync(a.path, "garbage\n");
  const c = acquireConsoleLock({ logsDir, pid: 333, alive: () => true });
  assert.equal(typeof c.release, "function", "an unreadable pid is stale");
  c.release();
});

test("serve copies each audit row it writes to the Valkey list after the file holds it, and a Valkey that fails costs only the copy", async (t) => {
  const dep = deployment();
  let stop;
  const until = new Promise((resolve) => (stop = resolve));
  t.after(() => stop());
  let listening;
  const up = new Promise((resolve) => (listening = resolve));
  const modules = fakeModules();
  const pushed = [];
  let disconnected = false;
  const mirrorCalls = [];
  modules.connection = {
    makeRedisClient: (url, opts) => {
      assert.equal(opts.noOfflineQueue, true, "a down Valkey must refuse a row at once, never queue rows in memory");
      assert.equal(opts.freshContext, true, "refused at its start by a .env line, the copy must resume once that line is fixed");
      assert.notEqual(opts.failFast, true, "this client lives as long as the console, and a failFast one ends for good at the first Valkey restart");
      assert.equal(opts.commandTimeoutMs, 5_000, "pages read through this client, so a Valkey that stopped answering must not hang them");
      return { on() {}, disconnect: () => (disconnected = true) };
    },
  };
  modules.audit.mirrorRow = async (redis, row) => {
    mirrorCalls.push(row);
    assert.ok(modules.rows.includes(row), "the file held the row before the copy was pushed");
    pushed.push(row.action);
    return false; // a failing Valkey: the copy is lost, nothing else
  };
  const err = [];
  const running = runCli(["serve", "--deployment", dep.dir], { env: dep.env, modules, now: () => T0, uid: process.geteuid?.(), out: () => {}, err: (l) => err.push(l), until, onListening: listening });
  // A serve that refuses to start resolves `running` and never `up`: say so instead of leaving the test pending.
  const server = await Promise.race([up, running.then((code) => assert.fail(`serve exited ${code} before listening: ${err.join(" ")}`))]);
  const port = server.address().port;
  const refused = await new Promise((resolve, reject) => {
    request({ host: "127.0.0.1", port, path: "/login", method: "POST", headers: { host: "evil.test" }, setHost: false }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode));
    }).on("error", reject).end("{}");
  });
  assert.equal(refused, 421);
  assert.deepEqual(pushed, ["serve-started", "refused"], "the start and the refused write were both copied");
  stop();
  assert.equal(await running, 0);
  assert.equal(disconnected, true, "the Valkey client is closed on stop");
});

// Issue #845, measured on a real console: a VALKEY_URL changed in the deployment's .env under a running console was
// never picked up, and nothing said so. The next page now carries the restart banner, an error page a signed-in person is
// shown too, and the log says it once, by name; the timer says it with no page open, and says when it is over.
test("serve: a VALKEY_URL changed in the deployment's .env under a running console puts the restart banner on the next page and one log line, by name only (#845)", async (t) => {
  const dep = deployment();
  const envPath = join(dep.dir, ".env");
  writeFileSync(envPath, "VALKEY_URL=redis://127.0.0.1:6379/1\n");
  let stop;
  const until = new Promise((resolve) => (stop = resolve));
  t.after(() => stop());
  let listening;
  const up = new Promise((resolve) => (listening = resolve));
  const modules = fakeModules();
  modules.sessions = await import("../src/console/sessions.mjs");
  modules.tokens.findToken = (f, presented) => (presented === TOKEN ? f.tokens[0] : null);
  const drawn = [];
  modules.pages = { ...modules.pages, renderPage: async (name, ctx) => (drawn.push(ctx.restart ?? null), { status: 200, html: `<!doctype html><title>${name}</title>${restartBannerHtml(ctx.restart ?? null) ?? ""}` }) };
  const lines = [];
  let tick = null;
  let cleared = 0;
  const timers = { setInterval: (fn, ms) => ((tick = fn), { ms, unref() {} }), clearInterval: () => (cleared += 1) };
  let clock = T0;
  const err = [];
  const running = runCli(["serve", "--deployment", dep.dir], { env: dep.env, modules, now: () => clock, uid: process.geteuid?.(), out: () => {}, err: (l) => err.push(l), log: (l) => lines.push(l), timers, until, onListening: listening });
  const srv = await Promise.race([up, running.then((code) => assert.fail(`serve exited ${code} before listening: ${err.join(" ")}`))]);
  const port = srv.address().port;
  assert.equal(typeof tick, "function", "the watch's timer is set");
  const login = await http(port, { method: "POST", path: "/login", headers: { origin: `http://127.0.0.1:${port}`, "sec-fetch-site": "same-origin", "content-type": "application/json" }, body: JSON.stringify({ token: TOKEN }) });
  assert.equal(login.status, 200, login.text);
  const cookie = login.headers["set-cookie"][0].split(";")[0];

  const before = await http(port, { path: "/fleet", headers: { cookie } });
  assert.equal(before.status, 200);
  assert.equal(drawn.at(-1), null, "nothing changed: no banner");
  assert.ok(!before.text.includes(RESTART_TITLE));

  writeFileSync(envPath, "VALKEY_URL=redis://:hunter2@127.0.0.1:6379/2\n");
  await http(port, { path: "/fleet", headers: { cookie } });
  assert.equal(drawn.at(-1), null, "inside the recheck window the held answer stands");
  clock += RESTART_RECHECK_MS;
  const after = await http(port, { path: "/fleet", headers: { cookie } });
  assert.ok(after.text.includes(`<p class="banner__t">${RESTART_TITLE}</p>`) && after.text.includes('<span class="code">VALKEY_URL</span> has changed in the deployment'), after.text);
  assert.deepEqual(drawn.at(-1).reasons.map((r) => r.keys), [["VALKEY_URL"]]);
  const said = lines.filter((l) => l.includes("restart needed"));
  assert.equal(said.length, 1, lines.join("\n"));
  assert.match(said[0], /^pi-dispatch-console: restart needed: VALKEY_URL has changed in the deployment's \.env since this console started/);
  for (const text of [after.text, ...lines]) assert.ok(!text.includes("hunter2") && !text.includes("6379/2"), "a name, never a value");
  // An error page a signed-in person is shown carries it too.
  const missing = await http(port, { path: "/no-such-page", headers: { cookie, accept: "text/html" } });
  assert.equal(missing.status, 404);
  assert.ok(missing.text.includes(`<p class="banner__t">${RESTART_TITLE}</p>`), "the 404 page under the signed-in bar");
  assert.ok(!(await http(port, { path: "/no-such-page", headers: { accept: "text/html" } })).text.includes(RESTART_TITLE), "never for an anonymous visitor");
  // The timer, with no page open: the same reasons say nothing more; the file put back says it is over, once.
  tick();
  assert.equal(lines.filter((l) => l.includes("restart needed")).length, 1);
  writeFileSync(envPath, "VALKEY_URL=redis://127.0.0.1:6379/1\n");
  tick();
  tick();
  assert.deepEqual(lines.filter((l) => l.includes("no restart needed")), [`pi-dispatch-console: ${RESTART_CLEARED}`]);
  stop();
  assert.equal(await running, 0);
  assert.equal(cleared, 1, "the watch's timer is stopped with serve");
});

// Issue #845, the review: the wiring each reason rests on. The start's own problem is read at start (a bad line the
// console started with is no reason), and each held client's refused database reaches the banner, the console's own and
// the fleet reader's.
test("serve: a bad line the console started with is no reason, and a database either held client was refused is, and so is a password either declined, each on its own (#845)", async (t) => {
  const dep = deployment();
  // This shell sets no PI_SANDBOX_GATEWAYS_FILE, so a line for it the service's loader reads differently is a problem
  // the console starts with, and still the same one at every page. PI_SANDBOX_HOSTS_FILE reaches the console raw and is
  // compared by the file it names in the deployment folder, which the start's reading must be given too (review of PR
  // #878: without it, the first page called it changed).
  writeFileSync(join(dep.dir, ".env"), "VALKEY_URL=redis://127.0.0.1:6379/1\nPI_SANDBOX_GATEWAYS_FILE=/srv/$USER/gateways.json\nPI_SANDBOX_HOSTS_FILE=hosts.json\n");
  let stop;
  const until = new Promise((resolve) => (stop = resolve));
  t.after(() => stop());
  let listening;
  const up = new Promise((resolve) => (listening = resolve));
  const modules = fakeModules();
  modules.sessions = await import("../src/console/sessions.mjs");
  modules.tokens.findToken = (f, presented) => (presented === TOKEN ? f.tokens[0] : null);
  const own = { refused: null, declined: false, on() {}, disconnect() {} };
  modules.connection = { ...modules.connection, VALKEY_CONTEXT_KEYS, makeRedisClient: () => own, refusedDatabaseOf: (client) => client?.refused ?? null, passwordDeclinedOf: (client) => client?.declined === true };
  modules.audit.mirrorRow = async () => false;
  let fleetRefused = null;
  let fleetDeclined = false;
  modules.fleet.refusedDatabase = () => fleetRefused;
  modules.fleet.passwordDeclined = () => fleetDeclined;
  const drawn = [];
  modules.pages = { ...modules.pages, renderPage: async (name, ctx) => (drawn.push(ctx.restart ?? null), { status: 200, html: `<!doctype html><title>${name}</title>` }) };
  const timers = { setInterval: () => ({ unref() {} }), clearInterval() {} };
  let clock = T0;
  const err = [];
  const running = runCli(["serve", "--deployment", dep.dir], { env: dep.env, modules, now: () => clock, uid: process.geteuid?.(), out: () => {}, err: (l) => err.push(l), log: () => {}, timers, until, onListening: listening });
  const srv = await Promise.race([up, running.then((code) => assert.fail(`serve exited ${code} before listening: ${err.join(" ")}`))]);
  const port = srv.address().port;
  const login = await http(port, { method: "POST", path: "/login", headers: { origin: `http://127.0.0.1:${port}`, "sec-fetch-site": "same-origin", "content-type": "application/json" }, body: JSON.stringify({ token: TOKEN }) });
  const cookie = login.headers["set-cookie"][0].split(";")[0];
  const page = async () => {
    clock += RESTART_RECHECK_MS;
    await http(port, { path: "/fleet", headers: { cookie } });
    return drawn.at(-1)?.reasons.map((r) => [r.kind, r.db ?? null]) ?? [];
  };
  assert.deepEqual(await page(), [], "the bad line it started with is the start's own, not a reason");
  own.refused = { db: 16 };
  assert.deepEqual(await page(), [["database", 16]], "the console's own client");
  own.refused = null;
  fleetRefused = { db: 15 };
  assert.deepEqual(await page(), [["database", 15]], "the fleet reader's client");
  // A changed password either held client declined (review of PR #878), each on its own.
  fleetRefused = null;
  own.declined = true;
  assert.deepEqual(await page(), [["password", null]], "the console's own client declined it");
  own.declined = false;
  fleetDeclined = true;
  assert.deepEqual(await page(), [["password", null]], "the fleet reader's client declined it");
  stop();
  assert.equal(await running, 0);
});

test("serve refuses to start, exit 2, when its start cannot be audited, and releases the lock it took", async () => {
  const dep = deployment();
  const res = await cli(["serve"], { dir: dep.dir, env: dep.env, modules: fakeModules({ auditFails: true }), until: Promise.resolve() });
  assert.equal(res.code, 2);
  assert.match(res.err.join("\n"), /audit log cannot be written .*ENOSPC/);
  assert.equal(existsSync(consoleLockPath(join(dep.dir, "logs"))), false, "the lock is released");
});

// ---- issue #641: the read side, the hub and the pages wired by serve ----

/** One raw request; resolves `{status, headers, text}`. */
function http(port, { method = "GET", path, headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers: { host: `127.0.0.1:${port}`, ...headers }, setHost: false }, (res) => {
      let text = "";
      res.on("data", (c) => (text += c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on("error", reject);
    req.end(body ?? undefined);
  });
}

// Issue #964: the kill switch's own queue is the deployment .env's PI_WORKER_NAME alone, read at each press: never the
// value the console's own environment sets in its place, and none when that environment names another.
test("serve judges a trial of a drafted fix by the deployment's .env as it is now, not by the shell it was started from (#1314)", async (t) => {
  const dep = deployment({ PI_SCOPED_LIMITS_FILE: "/from/the/shell", PI_BACKENDS: "local" }), envFile = join(dep.dir, ".env");
  writeFileSync(envFile, "PI_SCOPED_LIMITS_FILE=/limits.json\nPI_ENVELOPE_FILE=/envelope.json\nPI_BACKENDS=podman\nPI_HOST_MEMORY_BUDGET=8g\n");
  let stop, listening, made = null;
  const until = new Promise((resolve) => (stop = resolve)), up = new Promise((resolve) => (listening = resolve));
  t.after(() => stop());
  const modules = fakeModules(), err = [];
  const real = await loadModules();
  Object.assign(modules, { serviceEnv: real.serviceEnv, readModel: { ...modules.readModel, panelEnv: real.readModel.panelEnv } });
  modules.zeroTouchData = { ...zeroTouchData, makeZeroTouchService: (opts) => { made = opts; return zeroTouchData.makeZeroTouchService(opts); } };
  const running = runCli(["serve", "--deployment", dep.dir], { env: dep.env, modules, now: () => T0, uid: process.geteuid?.(), out: () => {}, err: (l) => err.push(l), until, onListening: listening });
  await Promise.race([up, running.then((code) => assert.fail(`serve exited ${code} before listening: ${err.join(" ")}`))]);
  const { PI_BACKENDS, PI_HOST_MEMORY_BUDGET, PI_SCOPED_LIMITS_FILE } = made.trialEnv();
  assert.deepEqual([PI_BACKENDS, PI_HOST_MEMORY_BUDGET, PI_SCOPED_LIMITS_FILE], ["podman", "8g", "/limits.json"]);
  writeFileSync(envFile, "PI_BACKENDS=local\n");
  // The envelope is one of the settings this console read at its start: taken out of the file, it counts no more.
  assert.deepEqual([made.trialEnv().PI_BACKENDS, made.trialEnv().PI_HOST_MEMORY_BUDGET, made.trialEnv().PI_ENVELOPE_FILE], ["local", undefined, undefined], "read again at each look");
  stop();
  assert.equal(await running, 0);
});

test("serve hands its reader this host's queue from the deployment's .env, none when the console's environment names another, and its actions why (#964)", async (t) => {
  for (const [shell, want, why] of [[undefined, ["pi-jobs@hosta"], null], ["hosta", ["pi-jobs@hosta"], null], ["hostz", [], "PI_WORKER_NAME in this environment is not the one in the deployment's .env, which the service runs"]]) {
    const dep = deployment(shell === undefined ? {} : { PI_WORKER_NAME: shell });
    writeFileSync(join(dep.dir, ".env"), "PI_WORKER_NAME=hosta\n");
    let stop;
    const until = new Promise((resolve) => (stop = resolve));
    t.after(() => stop());
    let listening;
    const up = new Promise((resolve) => (listening = resolve));
    const modules = fakeModules();
    modules.readModel.deploymentOwnQueue = deploymentOwnQueue;
    let captured = null;
    modules.server = { ...server, createConsoleServer: (opts) => { captured = opts; return server.createConsoleServer(opts); } };
    const err = [];
    const running = runCli(["serve", "--deployment", dep.dir], { env: dep.env, modules, now: () => T0, uid: process.geteuid?.(), out: () => {}, err: (l) => err.push(l), until, onListening: listening });
    await Promise.race([up, running.then((code) => assert.fail(`serve exited ${code} before listening: ${err.join(" ")}`))]);
    const { seams } = modules.fleet.built[0];
    assert.deepEqual(seams.ownQueueNamesFn(), want, `the console's environment: ${shell}`);
    assert.equal(captured.actionDeps.ownQueueProblemFn(), why, "and the switch's preview is told why it is left out");
    // Read at each call: an edit to the .env reaches the next press, as the kill switch's VALKEY_URL does.
    writeFileSync(join(dep.dir, ".env"), "# none\n");
    assert.deepEqual(seams.ownQueueNamesFn(), []);
    stop();
    assert.equal(await running, 0);
  }
});

test("serve wires one fleet reader on the deployment, answers /api/state and a live stream, and disposes reader, hub and context on stop", async (t) => {
  const dep = deployment();
  let stop;
  const until = new Promise((resolve) => (stop = resolve));
  t.after(() => stop());
  let listening;
  const up = new Promise((resolve) => (listening = resolve));
  const modules = fakeModules();
  modules.sessions = await import("../src/console/sessions.mjs");
  modules.tokens.findToken = (f, presented) => (presented === TOKEN ? f.tokens[0] : null);
  const auditReads = [];
  modules.audit.readConsoleAudit = (args) => (auditReads.push(args), { rows: [], next: null });
  const verifies = [];
  modules.audit.verifyConsoleAudit = (args) => (verifies.push(args), { ok: true, rows: 0, startsAt: null, last: null });
  const err = [];
  let clock = T0;
  const running = runCli(["serve", "--deployment", dep.dir], { env: dep.env, modules, now: () => clock, uid: process.geteuid?.(), out: () => {}, err: (l) => err.push(l), until, onListening: listening });
  const srv = await Promise.race([up, running.then((code) => assert.fail(`serve exited ${code} before listening: ${err.join(" ")}`))]);
  const port = srv.address().port;

  assert.equal(modules.fleet.built.length, 1, "one reader for the whole serve");
  const { paths, seams } = modules.fleet.built[0];
  assert.equal(paths.logsDir, join(dep.dir, "logs"));
  assert.equal(paths.triggersPath, join(dep.dir, "triggers.json"), "a relative default is the deployment folder's, not the shell's cwd");
  assert.equal(typeof seams.dollarEnvFn, "function");
  assert.equal(seams.readOnly, true, "the console's reader is read-only");
  assert.equal(seams.activeLimit, 50, "the console reads at most 50 active jobs per snapshot");
  // Issue #737: the waiting jobs are not the reader's to read on every snapshot: the overview's load asks for them.
  assert.equal(Object.hasOwn(seams, "waiting"), false, "the reader is not built to read the waiting jobs");
  const installed = modules.calls.filter((c) => c[0] === "valkey-context");
  assert.deepEqual(installed.map((c) => c[1]), ["function"]);
  assert.equal(modules.calls.some((c) => c[0] === "panel-context"), false, "the context is read per client, not at install");
  installed[0][2]();
  assert.deepEqual(modules.calls.find((c) => c[0] === "panel-context"), ["panel-context", dep.dir], "from THIS deployment's .env, not the pointer's");

  const login = await http(port, { method: "POST", path: "/login", headers: { origin: `http://127.0.0.1:${port}`, "sec-fetch-site": "same-origin", "content-type": "application/json" }, body: JSON.stringify({ token: TOKEN }) });
  assert.equal(login.status, 200, login.text);
  const cookie = login.headers["set-cookie"][0].split(";")[0];

  const askedBefore = modules.fleet.asked.length;
  const state = await http(port, { path: "/api/state", headers: { cookie } });
  assert.equal(state.status, 200);
  const body = JSON.parse(state.text);
  assert.equal(body.counts.waiting, 2);
  assert.equal(body.failed.rows[0].failedReason, "boom", "alice is an operator");
  assert.deepEqual(modules.fleet.asked.slice(askedBefore), [{ work: true, refusedHosts: true }], "/api/state reads one snapshot, asks it for no waiting job, and asks for the lanes of work in flight (issue #1309) and the refused hosts' counts (issue #1416)");

  // The page deps the CLI built: the reader, a 30 s insights cache over the real assembler's call shape, the audit read.
  const page = await http(port, { path: "/fleet", headers: { cookie } });
  assert.equal(page.status, 200);
  const deps = modules.pageDepsSeen.at(-1);
  assert.equal(deps.fleet, modules.fleet);
  // The deployment the first run names (issue #737): its last folder alone, never the path.
  assert.deepEqual(deps.deployment, { folder: basename(dep.dir) });
  assert.deepEqual(deploymentOf("/srv/pi-dispatch/acme-prod"), { folder: "acme-prod" }, "the last folder, none of the path before it");
  // Over the deps serve built, pages.mjs's own load asks the reader for the waiting jobs on the overview alone.
  for (const name of ["overview", "fleet", "parked", "config"]) {
    const from = modules.fleet.asked.length;
    const data = await realPages.loadPageData(name, {}, deps);
    // Issue #1356: Home asks the same snapshot for the lanes of work in flight too; issue #1357: Needs you for the waiting jobs
    // and the lanes' cards, which are rows of its list.
    assert.deepEqual(modules.fleet.asked.slice(from), [name === "overview" || name === "parked" ? { waiting: true, work: "cards" } : name === "fleet" ? { waiting: true } : null], name);
    // Needs you also reads the answerer's rows with a client of its own, on the deployment's Valkey (issue
    // #1060: here that was the default address, dialled for real). This deployment names none a client can be built
    // for, so the read fails before it connects; an answer from a Valkey would be that Valkey's state, not this one.
    if (name === "parked") assert.deepEqual(data.answerer, { state: "unavailable", partial: true, rows: [] });
  }
  await deps.insights("7d");
  await deps.insights("7d");
  await deps.insights("30d");
  assert.deepEqual(modules.insightCalls.map((c) => c.window), ["7d", "30d"], "one assembly per window inside the cache");
  assert.deepEqual(Object.keys(modules.insightCalls[0].opts.pricing).sort(), ["getPricedModel", "isZeroRated", "listPricedModels", "piAiVersion", "reprice"]);
  // Issue #1416: the fleet's reader also takes the folder, where everyone's egress lists are.
  assert.deepEqual({ ...modules.insightCalls[0].paths, deploymentDir: dep.dir }, paths);
  // Issue #1356: Home's week asks first now, through the same cache, which says false where no one asked for paths.
  assert.notEqual(modules.insightCalls[0].opts.fullPaths, true, "a names-only assembly asks for no host path");
  // An operator's paths=full is its own entry: a full-path assembly is never handed to a names-only request.
  await deps.insights("7d", { fullPaths: true });
  await deps.insights("7d", { fullPaths: true });
  await deps.insights("7d");
  assert.deepEqual(modules.insightCalls.map((c) => [c.window, c.opts.fullPaths === true]), [["7d", false], ["30d", false], ["7d", true]]);
  // The what-if (REQ-COST-ANALYTICS): the reader over this deployment's logs at the scan's own 92-day ceiling (no
  // display window), and the priced catalog for the form, both wired.
  assert.equal(typeof deps.whatIf, "function");
  assert.deepEqual(deps.pricedModels(), [], "the fake façade lists nothing");
  const answer = await deps.whatIf({ model: "acme/m-1", flow: "tidy" });
  assert.equal(answer.result.class, "seeded", "no ledgered run in an empty scan: the seeded band");
  assert.deepEqual(modules.calls.filter((c) => c[0] === "scan"), [["scan", paths.logsDir, undefined]], "one scan, at the scan's own ceiling");
  // The reader keeps its scan on serve's clock, not the wall clock: past the TTL on the injected clock it scans again.
  await deps.whatIf({ model: "acme/m-1", flow: "tidy" });
  assert.equal(modules.calls.filter((c) => c[0] === "scan").length, 1, "within the TTL, the held scan and answer");
  clock += realWhatif.WHATIF_LIMITS.ttlMs;
  await deps.whatIf({ model: "acme/m-1", flow: "tidy" });
  assert.equal(modules.calls.filter((c) => c[0] === "scan").length, 2, "past it on the injected clock, a new scan");
  await deps.audit({ limit: 5, before: null });
  await deps.audit({ limit: 50, before: "2026-10:7", positions: true });
  assert.deepEqual(auditReads.map((a) => [a.logsDir, a.limit, a.before, a.positions]), [[join(dep.dir, "logs"), 5, null, false], [join(dep.dir, "logs"), 50, "2026-10:7", true]], "positions only when the page asks");
  // The chain verification (issue #737): one walk per 30 s on serve's clock, asking for its last good row, and stamped
  // with when it ran (`checkedAt`, serve's clock), which the audit page's About card shows: a cached answer is that old.
  const walked = clock;
  assert.deepEqual(await deps.auditVerify(), { ok: true, rows: 0, startsAt: null, last: null, checkedAt: walked });
  clock += 1000;
  assert.equal((await deps.auditVerify()).checkedAt, walked, "a cached answer keeps the time of its walk");
  assert.equal(verifies.length, 1, "inside the cache: one walk");
  assert.deepEqual([verifies[0].logsDir, verifies[0].withLast], [join(dep.dir, "logs"), true]);
  clock += AUDIT_VERIFY_CACHE_MS;
  assert.equal((await deps.auditVerify()).checkedAt, clock, "a new walk, a new time");
  assert.equal(verifies.length, 2, "past it on the injected clock, a new walk");
  assert.deepEqual(deps.subscriptions(), { version: 1, subscriptions: [] });
  assert.deepEqual(modules.calls.find((c) => c[0] === "subscriptions"), ["subscriptions", join(dep.dir, "subscriptions.json")]);

  // A live stream: its first panel arrives, and stopping serve ends it rather than holding the close open.
  const streamEnded = new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path: "/api/events?page=overview", headers: { host: `127.0.0.1:${port}`, cookie }, setHost: false }, (res) => {
      assert.equal(res.headers["content-type"], "text/event-stream; charset=utf-8");
      let text = "";
      res.on("data", (c) => {
        text += c;
        if (text.includes("event: panel")) stop();
      });
      res.on("end", () => resolve(text));
      res.on("error", () => resolve(text));
    });
    req.on("error", reject);
    req.end();
  });
  const text = await streamEnded;
  assert.match(text, /event: panel\ndata: \{"id":"p-main","html":"<p>overview operator<\/p>"\}/);
  assert.match(text, /event: end\ndata: \{"ended":"shutdown"\}\n\n$/, "the hub said goodbye on stop: the console stopping, not a sign-out");
  assert.equal(await running, 0);
  assert.equal(modules.fleet.disposed, 1, "the reader is disposed on stop");
  assert.deepEqual(modules.calls.filter((c) => c[0] === "valkey-context").at(-1).slice(0, 2), ["valkey-context", "object"], "the context is put back");
});

test("a fake deployment names no Valkey a client can be built for, so no test here dials the default one (#1060)", () => {
  // The rule, not the site: every serve test in this file runs on `fakeModules` and `deployment()`, and real page deps
  // built over them open their own clients on `paths.valkeyUrl` (Needs you's read does). With the real default
  // there, one test sent that read to 127.0.0.1:6379. Held here: the client factory itself refuses the fake's address,
  // synchronously, so nothing built on it can reach a socket.
  const paths = fakeModules().readModel.resolvePaths(deployment().env);
  assert.equal(paths.valkeyUrl, NO_VALKEY_URL);
  assert.equal(Object.hasOwn(deployment().env, "VALKEY_URL"), false, "and a test deployment sets none of its own");
  // What building a client does: the error it throws, or null. A client that WAS built is closed before anything is
  // asserted, so the day this pin fails it fails, and does not hold the file open on a socket that keeps reconnecting.
  const refusal = (...options) => {
    let client = null;
    try {
      client = makeRedisClient(paths.valkeyUrl, ...options);
      return null;
    } catch (error) {
      return error;
    } finally {
      client?.disconnect();
    }
  };
  assert.equal(refusal()?.code, "ERR_INVALID_URL");
  assert.equal(refusal({ commandTimeoutMs: 5000, disconnectTimeoutMs: 0 })?.code, "ERR_INVALID_URL", "the console's bounded client too");
});

// Issue #842: a stop of the console on a Valkey that stopped answering. The reader's dispose waits on Valkey, and one
// that never resolves held the stop until the service manager killed the process, which left the lock behind.
test("serve stops on its own deadline when the reader's dispose never resolves, says so, and releases the lock all the same (#842)", async () => {
  const dep = deployment();
  let stop;
  const until = new Promise((resolve) => (stop = resolve));
  let listening;
  const up = new Promise((resolve) => (listening = resolve));
  const modules = fakeModules();
  modules.fleet.dispose = () => {
    modules.fleet.disposed += 1;
    return new Promise(() => {});
  };
  const err = [];
  const running = runCli(["serve", "--deployment", dep.dir], { env: dep.env, modules, now: () => T0, uid: process.geteuid?.(), out: () => {}, err: (l) => err.push(l), until, onListening: listening, stopDeadlineMs: 150 });
  const srv = await Promise.race([up, running.then((code) => assert.fail(`serve exited ${code} before listening: ${err.join(" ")}`))]);
  const lockPath = consoleLockPath(join(dep.dir, "logs"));
  assert.equal(existsSync(lockPath), true, "held while it serves");
  const started = Date.now();
  stop();
  let timer;
  const code = await Promise.race([running, new Promise((resolve) => (timer = setTimeout(resolve, 5000, "hung")))]);
  clearTimeout(timer);
  assert.equal(code, 0, "the stop ended though the dispose never did");
  assert.ok(Date.now() - started < 2000, "at the deadline");
  assert.equal(modules.fleet.disposed, 1, "the dispose was started");
  assert.equal(srv.listening, false, "the listener was closed before the reader was asked");
  assert.equal(existsSync(lockPath), false, "the lock is released, not left for the next start to take over");
  assert.deepEqual(err.filter((l) => l.includes("the stop")), ["pi-dispatch-console: the stop did not finish within 0.15 seconds (something it closes did not answer); stopping anyway"]);
  assert.deepEqual(modules.calls.filter((c) => c[0] === "valkey-context").at(-1).slice(0, 2), ["valkey-context", "object"], "and the context is put back");
  assert.equal(STOP_DEADLINE_MS, 10_000, "inside every service manager's stop window (Windows 15 s, systemd and launchd 30 s)");
  // A second console can start on that deployment at once.
  const again = acquireConsoleLock({ logsDir: join(dep.dir, "logs") });
  assert.equal(again.refusal, undefined);
  again.release();
});

test("serve stops within the reader's own bound on a Valkey that stopped answering, through the real fleet reader and BullMQ (#842, VALKEY_TEST_URL)", { skip: process.env.VALKEY_TEST_URL ? false : "needs VALKEY_TEST_URL", timeout: 60_000 }, async () => {
  const { createFleetReader } = await import("../src/read-model.mjs");
  const { freezingProxy } = await import("../../worker/test/helpers/freezing-proxy.mjs");
  const { makeRedisClient } = await import("@edgehero/pi-dispatch/connection");
  // A database no test flushes, and a host queue named for this run: only its own keys are deleted afterwards. Not 7, which
  // render-images.test.mjs needs empty.
  const target = new URL(process.env.VALKEY_TEST_URL);
  target.pathname = "/2";
  const host = `stop-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const proxy = await freezingProxy(target.toString());
  const dep = deployment();
  let stop;
  const until = new Promise((resolve) => (stop = resolve));
  let listening;
  const up = new Promise((resolve) => (listening = resolve));
  const modules = fakeModules();
  let reader = null;
  modules.readModel.createFleetReader = (paths) => {
    assert.equal(paths.logsDir, join(dep.dir, "logs"), "this test's own folder");
    reader = createFleetReader({ ...paths, valkeyUrl: proxy.url }, { readOnly: true, readLiveHostsFn: async () => ({ hosts: [{ name: host, routes: "true" }] }) });
    return reader;
  };
  const err = [];
  const running = runCli(["serve", "--deployment", dep.dir], { env: dep.env, modules, now: () => T0, uid: process.geteuid?.(), out: () => {}, err: (l) => err.push(l), until, onListening: listening });
  try {
    await Promise.race([up, running.then((code) => assert.fail(`serve exited ${code} before listening: ${err.join(" ")}`))]);
    // Two queues, connected and read through the proxy, as a console that has served a page holds them.
    const snap = await reader.snapshot();
    assert.deepEqual(snap.queueCounts.map((q) => q.queue), ["pi-jobs", `pi-jobs@${host}`]);
    proxy.freeze();
    const started = Date.now();
    stop();
    let timer;
    const code = await Promise.race([running, new Promise((resolve) => (timer = setTimeout(resolve, 8000, "hung")))]);
    clearTimeout(timer);
    assert.equal(code, 0, "the stop ended though Valkey answered no QUIT");
    assert.ok(Date.now() - started < 4000, `${Date.now() - started} ms: each queue's close bound, all at once, not the stop's deadline`);
    assert.deepEqual(err.filter((l) => l.includes("the stop")), [], "inside the deadline, so nothing to say");
    assert.equal(existsSync(consoleLockPath(join(dep.dir, "logs"))), false, "the lock is released");
  } finally {
    stop();
    proxy.thaw();
    proxy.close();
    const direct = makeRedisClient(target.toString());
    direct.on("error", () => {});
    // What the two queues wrote: the host queue's keys, and the shared queue's meta hash (BullMQ writes one per queue).
    const keys = [...(await direct.keys(`bull:pi-jobs@${host}:*`)), "bull:pi-jobs:meta"];
    await direct.del(...keys);
    direct.disconnect();
  }
});

/** `serve` on fake modules, with the tracker of confirms in flight it hands its server (issue #842). */
async function servingWithWrites(io = {}, change = () => {}) {
  const dep = deployment();
  let stop;
  const until = new Promise((resolve) => (stop = resolve));
  let listening;
  const up = new Promise((resolve) => (listening = resolve));
  const modules = fakeModules();
  let writes = null;
  modules.server = { ...server, createConsoleServer: (opts) => ((writes = opts.writes), server.createConsoleServer(opts)) };
  change(modules);
  const err = [];
  const running = runCli(["serve", "--deployment", dep.dir], { env: dep.env, modules, now: () => T0, uid: process.geteuid?.(), out: () => {}, err: (l) => err.push(l), until, onListening: listening, ...io });
  const srv = await Promise.race([up, running.then((code) => assert.fail(`serve exited ${code} before listening: ${err.join(" ")}`))]);
  return { dep, modules, writes, srv, stop, running, err, lockPath: consoleLockPath(join(dep.dir, "logs")) };
}

test("serve's stop waits for a confirm in flight, and one that never answers gets its outcome row at the deadline; the lock is released in both (#842)", async () => {
  // A confirm that takes a while: the stop waits for it, and only then closes what it writes through.
  const order = [];
  const a = await servingWithWrites({}, (modules) => {
    modules.fleet.dispose = async () => order.push("the reader is disposed");
  });
  assert.equal(typeof a.writes?.run, "function", "the server is handed the tracker");
  assert.equal(a.writes.stopping(), false);
  let abandoned = 0;
  const started = Date.now();
  const write = a.writes.run(() => (abandoned += 1), () => new Promise((resolve) => setTimeout(() => resolve(order.push("the confirm answered")), 250)));
  a.stop();
  assert.equal(await a.running, 0);
  await write;
  assert.ok(Date.now() - started >= 240, "the stop waited for it");
  assert.deepEqual(order, ["the confirm answered", "the reader is disposed"], "nothing the confirm writes through was closed under it");
  assert.equal(abandoned, 0, "a confirm that answered is not given a second outcome");
  assert.equal(a.writes.stopping(), true, "and from the stop's first step no new confirm is taken, so the wait was for all there would be");
  assert.deepEqual(a.err.filter((l) => l.includes("stop")), []);
  assert.equal(existsSync(a.lockPath), false, "the lock is released");

  // A confirm that never answers: at the deadline it gets its row, once, and the stop ends.
  const b = await servingWithWrites({ stopDeadlineMs: 150 });
  let cut = 0;
  void b.writes.run(() => (cut += 1), () => new Promise(() => {}));
  const at = Date.now();
  b.stop();
  let timer;
  const code = await Promise.race([b.running, new Promise((resolve) => (timer = setTimeout(resolve, 5000, "hung")))]);
  clearTimeout(timer);
  assert.equal(code, 0, "the stop ended inside its deadline though the confirm never answered");
  assert.ok(Date.now() - at < 2000);
  assert.equal(cut, 1, "its outcome row was asked for, once");
  assert.equal(b.modules.fleet.disposed, 0, "the reader was not closed under a write still open");
  assert.deepEqual(b.err.filter((l) => l.includes("stop")), [
    "pi-dispatch-console: the stop did not finish within 0.15 seconds (something it closes did not answer); stopping anyway",
    "pi-dispatch-console: stopped with 1 change still unanswered; the audit log says each may or may not have been made",
  ]);
  assert.equal(existsSync(b.lockPath), false, "the lock is released all the same");
  // The program exits at this point; a test's process does not, so what the cut stop left open is closed by hand.
  await new Promise((resolve) => {
    b.srv.close(() => resolve());
    b.srv.closeAllConnections?.();
  });
});

test("a step of the stop that throws is said, and the stop still ends with the lock released (#842)", async () => {
  let hub = null;
  const c = await servingWithWrites({}, (modules) => {
    modules.live = { ...live, makeLiveHub: (opts) => ((hub = live.makeLiveHub(opts)), Object.assign(Object.create(hub), { close() { throw Object.assign(new Error("the hub would not close"), { code: "EHUB" }); } })) };
  });
  c.stop();
  assert.equal(await c.running, 0);
  assert.deepEqual(c.err.filter((l) => l.includes("stop")), ["pi-dispatch-console: the stop met an error (EHUB); stopping anyway"]);
  assert.equal(existsSync(c.lockPath), false);
  assert.deepEqual(c.modules.calls.filter((call) => call[0] === "valkey-context").at(-1).slice(0, 2), ["valkey-context", "object"], "and the context is put back");
  // The program exits at this point; a test's process does not, so what the stop did not get to is closed by hand.
  hub.close();
  await new Promise((resolve) => {
    c.srv.close(() => resolve());
    c.srv.closeAllConnections?.();
  });
});

test("serve wires the hub's endedReason to the store's pure verdict, and a unix socket's sign-in hint asks for the tunnel's port", { skip: process.platform === "win32" ? "unix sockets" : false }, async (t) => {
  const dep = deployment();
  const sockDir = join(tempDir("pdc-"), "s");
  mkdirSync(sockDir);
  chmodSync(sockDir, 0o700);
  let stop;
  const until = new Promise((resolve) => (stop = resolve));
  t.after(() => stop());
  let listening;
  const up = new Promise((resolve) => (listening = resolve));
  const modules = fakeModules();
  let hubOpts = null;
  modules.live = { ...live, makeLiveHub: (opts) => ((hubOpts = opts), live.makeLiveHub(opts)) };
  const verdicts = [];
  const answers = { a: { ended: "revoked" }, b: { session: { id: "b" } }, c: { unjudged: true }, d: { ended: null } };
  modules.sessions = { ...modules.sessions, makeSessionStore: () => ({ ...fakeModules().sessions.makeSessionStore(), verdict: (id, file) => (verdicts.push([id, file]), answers[id]), get: () => assert.fail("the hub never calls get"), destroy: () => assert.fail("nor destroy") }) };
  const out = [];
  const err = [];
  const running = runCli(["serve", "--deployment", dep.dir], { env: { ...dep.env, PI_CONSOLE_LISTEN: `unix:${join(sockDir, "c.sock")}` }, modules, now: () => T0, uid: process.geteuid?.(), out: (l) => out.push(l), err: (l) => err.push(l), until, onListening: listening });
  await Promise.race([up, running.then((code) => assert.fail(`serve exited ${code} before listening: ${err.join(" ")}`))]);
  const file = { version: 1, generation: 0, tokens: [] };
  assert.deepEqual(["a", "b", "c", "d"].map((id) => hubOpts.endedReason(id, file)), ["revoked", null, null, null]);
  assert.deepEqual(verdicts.map(([id, f]) => [id, f === file]), [["a", true], ["b", true], ["c", true], ["d", true]]);
  assert.equal(out[2], "sign in: pi-dispatch-console link --name <you> --port <your tunnel's local port> prints a one-time link and a code to type; or paste a token (pi-dispatch-console token add --name <you> --role operator makes one)");
  assert.equal(out.length, 3);
  stop();
  assert.equal(await running, 0);
});

test("serve wires remembered devices end to end (#849): a removed device's live stream ends within a tick, and one whose record cannot be read is held, not ended", { skip: process.platform === "win32" ? "no device store on Windows" : false }, async (t) => {
  // The real session store, device store, cookies and hub, through serve's own wiring: each of its three device seams (the server's `devices`, the
  // store's `deviceVerdict`, the hub's `sessionHeld`) is what one of these assertions needs, so none can be dropped unseen.
  const dep = deployment();
  let stop;
  const until = new Promise((resolve) => (stop = resolve));
  t.after(() => stop());
  let listening;
  const up = new Promise((resolve) => (listening = resolve));
  const modules = fakeModules();
  modules.sessions = await import("../src/console/sessions.mjs");
  modules.deviceTrust = await import("../src/console/device-trust.mjs");
  modules.tokens.findToken = (f, presented) => (presented === TOKEN ? f.tokens[0] : null);
  // The real links module's clear, and the server's arguments as serve builds them (part 5: the page's listing and the links folder).
  const realCodes = await import("../src/console/login-codes.mjs");
  modules.loginCodes = { ...modules.loginCodes, clearLoginCodes: realCodes.clearLoginCodes };
  let built = null;
  modules.server = { ...server, createConsoleServer: (args) => ((built = args), server.createConsoleServer(args)) };
  // Part 6: the run page's host and the pages' grant, as serve wires them.
  const named = [];
  modules.readModel = { ...modules.readModel, doctorSelfName: (env) => (named.push(env), "mini-self") };
  const err = [];
  const running = runCli(["serve", "--deployment", dep.dir], { env: dep.env, modules, now: () => T0, uid: process.geteuid?.(), out: () => {}, err: (l) => err.push(l), until, onListening: listening });
  const srv = await Promise.race([up, running.then((code) => assert.fail(`serve exited ${code} before listening: ${err.join(" ")}`))]);
  const port = srv.address().port;
  const writes = { origin: `http://127.0.0.1:${port}`, "sec-fetch-site": "same-origin", "content-type": "application/json" };
  const rememberAlice = async () => {
    const login = await http(port, { method: "POST", path: "/login", headers: writes, body: JSON.stringify({ token: TOKEN, remember: true }) });
    assert.equal(login.status, 200, login.text);
    const cookie = login.headers["set-cookie"].map((c) => c.split(";")[0]).find((c) => c.startsWith("pdc_device_"));
    assert.ok(cookie, "serve passed the device store to the server");
    return cookie;
  };
  /** An overview stream: resolves its text once `until(text)` holds, or after `ms` with what it has. */
  const stream = (cookie) => {
    let text = "";
    const waiters = [];
    const req = request({ host: "127.0.0.1", port, path: "/api/events?page=overview", headers: { host: `127.0.0.1:${port}`, cookie }, setHost: false }, (res) => {
      res.on("data", (c) => {
        text += c;
        for (const w of [...waiters]) if (w.until(text)) w.resolve(text);
      });
    });
    req.end();
    t.after(() => req.destroy());
    return {
      when: (until, ms) => new Promise((resolve) => {
        if (until(text)) return resolve(text);
        waiters.push({ until, resolve });
        setTimeout(() => resolve(text), ms);
      }),
    };
  };

  const first = await rememberAlice();
  // The remembered browsers as pages get them: a short id each, never a hash.
  const forPage = built.pageDeps.devices();
  assert.ok(forPage.devices.length === 1 && forPage.devices.every((d) => !Object.hasOwn(d, "hash") && /^[0-9a-f]{12}$/.test(d.id)), JSON.stringify(forPage));
  // Sign everyone out reaches this deployment's links folder.
  const codes = join(dep.dir, "console-login-codes");
  mkdirSync(codes, { recursive: true, mode: 0o700 });
  writeFileSync(join(codes, `${"c".repeat(64)}.json`), "{}");
  assert.deepEqual(built.actionDeps.loginCodes.clear(), { removed: 1, left: 0 });
  assert.equal(built.pageDeps.selfHost(), "mini-self", "this console's own host, by the read model's rule");
  assert.equal(named.at(-1)?.PI_LOGS_DIR, dep.env.PI_LOGS_DIR, "over the deployment's env, where PI_WORKER_NAME is");
  assert.equal(built.pageDeps.setupGranted(), false, "a console started without --host-setup has no grant");
  const s1 = stream(first);
  assert.match(await s1.when((x) => x.includes("event: panel"), 5000), /event: panel/);
  // `pi-dispatch-console device revoke`, as an operator runs it while serve holds the stream open.
  const revoked = await cli(["device", "revoke", "--name", "alice"], { dir: dep.dir, env: dep.env, modules });
  assert.equal(revoked.code, 0, revoked.err.join(" "));
  assert.match(await s1.when((x) => x.includes("event: end"), 5000), /event: end\ndata: \{"ended":"device"\}/, "the hub's next tick ends it: a device session has no idle limit to do it later");

  const second = await rememberAlice();
  const s2 = stream(second);
  assert.match(await s2.when((x) => x.includes("event: panel"), 5000), /event: panel/);
  const dir = join(dep.dir, "console-devices");
  const listed = (await cli(["device", "list"], { dir: dep.dir, env: dep.env, modules })).out.find((l) => !/ended/.test(l));
  assert.ok(listed, "the second device is listed");
  // Every live record made unreadable: the one this browser holds is among them.
  for (const name of readdirSync(dir)) if (!JSON.parse(readFileSync(join(dir, name), "utf8")).ended) writeFileSync(join(dir, name), "{corrupt");
  const held = await s2.when((x) => x.includes("event: end") || x.includes('"what":"device"'), 5000);
  assert.match(held, /event: stale\ndata: \{"since":[0-9]+,"what":"device"\}/, "held, and told why");
  assert.doesNotMatch(await s2.when((x) => x.includes("event: end"), 2500), /event: end/, "never ended while the record cannot be read");
  stop();
  assert.equal(await running, 0);
});

test("serve shares one page load across the queries pages.mjs's dataQueryOf says draw from the same data (issue #737); a pages module without it loads per query", async (t) => {
  const QUERIES = [{ rows: "host", zoom: "24h" }, { rows: "project", zoom: "1h" }];
  const nullRes = () => ({ writableLength: 0, write: () => true, end() {}, destroy() {} });
  // One serve on its own deployment, its hub driven by hand: two overview streams of one operator, two queries.
  async function loadsOf(pages) {
    const dep = deployment();
    let stop;
    const until = new Promise((resolve) => (stop = resolve));
    t.after(() => stop());
    let listening;
    const up = new Promise((resolve) => (listening = resolve));
    const modules = fakeModules();
    const loads = [];
    modules.pages = { ...pages, loadPageData: async (name, query) => (loads.push([name, query]), {}), pagePanels: async () => [{ id: "p-main", html: "<p>x</p>" }] };
    modules.sessions = { ...modules.sessions, makeSessionStore: () => ({ ...fakeModules().sessions.makeSessionStore(), peek: (id) => ({ id }) }) };
    let hub = null;
    let hubOpts = null;
    modules.live = { ...live, makeLiveHub: (opts) => ((hubOpts = opts), (hub = live.makeLiveHub(opts))) };
    const err = [];
    const running = runCli(["serve", "--deployment", dep.dir], { env: dep.env, modules, now: () => T0, uid: process.geteuid?.(), out: () => {}, err: (l) => err.push(l), until, onListening: listening });
    await Promise.race([up, running.then((code) => assert.fail(`serve exited ${code} before listening: ${err.join(" ")}`))]);
    for (const [i, query] of QUERIES.entries()) hub.subscribe({ res: nullRes(), sessionId: `s${i}`, session: { name: "alice", role: "operator" }, page: "overview", query });
    await hub.tick();
    loads.length = 0;
    await hub.tick();
    stop();
    assert.equal(await running, 0);
    return { loads, hubOpts };
  }
  const asked = [];
  const withIt = await loadsOf({ ...realPages, dataQueryOf: (name, query) => (asked.push([name, query]), name === "overview" ? {} : query) });
  assert.deepEqual(withIt.loads, [["overview", {}]], "one load for both queries, asked with the data's query");
  assert.ok(asked.some(([name, query]) => name === "overview" && query === QUERIES[0]) && asked.some(([, query]) => query === QUERIES[1]), "pages.mjs's own dataQueryOf, asked of each stream's query");
  assert.equal(withIt.hubOpts.dataKeyOf, undefined, "the hub keys the load by queryKeyOf over the data's query");
  const without = Object.fromEntries(Object.entries(realPages).filter(([name]) => name !== "dataQueryOf"));
  const before = await loadsOf(without);
  assert.equal(Object.hasOwn(before.hubOpts, "dataQueryOf"), false, "without it the hub keeps its default");
  assert.ok(before.loads.length >= 1 && before.loads.every(([name, query]) => name === "overview" && QUERIES.includes(query)), "each load asked with a stream's whole query, as before");
});

test("cachedFor: one call within the TTL on the injected clock, a new one after, a rejection not kept, a clock gone backwards a miss", async () => {
  assert.equal(AUDIT_VERIFY_CACHE_MS, 30_000);
  let t = T0;
  let calls = 0;
  let fail = false;
  const cached = cachedFor(async () => {
    calls += 1;
    if (fail) throw new Error("EACCES");
    return calls;
  }, { now: () => t, ttlMs: 1000 });
  assert.equal(await cached(), 1);
  t += 999;
  assert.equal(await cached(), 1);
  t += 1;
  assert.equal(await cached(), 2);
  t -= 5000;
  assert.equal(await cached(), 3, "an entry from the future is not trusted");
  fail = true;
  t += 10_000;
  await assert.rejects(cached(), /EACCES/);
  fail = false;
  assert.equal(await cached(), 5, "a failure is tried again at once, not served for the TTL");
  // A synchronous throw is a rejection too, not a throw at the caller.
  const sync = cachedFor(() => {
    throw new Error("sync");
  }, { now: () => t, ttlMs: 1000 });
  await assert.rejects(sync(), /sync/);
});

test("cachedPerWindow: one call per window within the TTL on the injected clock, a new one after, and a rejection is not kept", async () => {
  let t = T0;
  const seen = [];
  let fail = true;
  const cached = cachedPerWindow(async (w) => {
    seen.push(w);
    if (w === "bad" && fail) throw new Error("x");
    return `v-${w}-${seen.length}`;
  }, { now: () => t });
  assert.equal(await cached("7d"), "v-7d-1");
  t += INSIGHTS_CACHE_MS - 1;
  assert.equal(await cached("7d"), "v-7d-1");
  t += 1;
  assert.equal(await cached("7d"), "v-7d-2");
  await assert.rejects(cached("bad"));
  fail = false;
  assert.equal(await cached("bad"), "v-bad-4", "a failed assembly is tried again, not served for 30 s");
  // Only fullPaths: true is the full-path entry; false or any other value is the names entry, asked with no option.
  const optsSeen = [];
  const names = cachedPerWindow(async (w, o) => (optsSeen.push(o), w), { now: () => t });
  await names("7d");
  await names("7d", { fullPaths: false });
  await names("7d", { fullPaths: "yes" });
  assert.deepEqual(optsSeen, [undefined], "one names-only assembly, asked for no host path");
  await names("7d", { fullPaths: true });
  assert.deepEqual(optsSeen, [undefined, { fullPaths: true }]);
});

test("cachedPerWindow: what was read before a change is dropped, also a read still on its way (#1361)", async () => {
  const answers = [];
  const cached = cachedPerWindow(() => new Promise((resolve) => answers.push(resolve)), { now: () => T0 });
  const before = cached("7d");
  await Promise.resolve();
  cached.clear();
  const after = cached("7d");
  await Promise.resolve();
  assert.equal(answers.length, 2, "the load after the change does not share the read that began before it");
  answers[0]("old");
  answers[1]("new");
  assert.deepEqual([await before, await after, await cached("7d")], ["old", "new", "new"], "nor does the old answer come back");
});

test("cachedFor and cachedPerWindow keep an answer that says a read failed for the short floor from when it came, never a good answer's window, and refuse a floor with no length (#1073)", async () => {
  assert.equal(FAILED_READ_KEEP_MS, 5_000);
  let t = T0;
  let answer = { unreachable: true };
  let calls = 0;
  let gate = null;
  const read = async () => {
    calls += 1;
    if (gate) await gate;
    return answer;
  };
  const failed = (got) => got?.unreachable === true;
  const once = cachedFor(read, { now: () => t, ttlMs: INSIGHTS_CACHE_MS, failed, failedMs: FAILED_READ_KEEP_MS });
  // A failed answer: kept for the floor, then read again.
  assert.deepEqual(await once(), { unreachable: true });
  t += FAILED_READ_KEEP_MS - 1;
  await once();
  assert.equal(calls, 1, "inside the floor the failure is reused, so an outage reads once per floor");
  t += 1;
  answer = { hosts: [] };
  assert.deepEqual(await once(), { hosts: [] }, "past it, read again, and whole");
  assert.equal(calls, 2);
  // A good answer: its whole window, as before.
  t += INSIGHTS_CACHE_MS - 1;
  await once();
  assert.equal(calls, 2, "a good answer is kept its window");
  // The floor is counted from when the failed answer came: a read that took 3 s is kept 5 s past its answer.
  t += 1;
  answer = { unreachable: true };
  let open;
  gate = new Promise((resolve) => { open = resolve; });
  const slow = once();
  t += 3_000;
  open();
  gate = null;
  await slow;
  assert.equal(calls, 3);
  t += FAILED_READ_KEEP_MS - 1;
  await once();
  assert.equal(calls, 3, "kept for the floor from the answer, not from the start");
  t += 1;
  await once();
  assert.equal(calls, 4);
  // Never longer than a good answer's window, and a `failed` that throws counts the answer as failed.
  let short = 0;
  const brief = cachedFor(async () => (short += 1, {}), { now: () => t, ttlMs: 1_000, failed: () => { throw new Error("no"); }, failedMs: FAILED_READ_KEEP_MS });
  await brief();
  t += 999;
  await brief();
  t += 1;
  await brief();
  assert.equal(short, 2, "the window's 1 s, not the floor's 5");
  // Per window too, each key on its own.
  const seen = [];
  const perWindow = cachedPerWindow(async (w) => (seen.push(w), { partsUnread: w === "7d" }), { now: () => t, failed: (got) => got?.partsUnread === true, failedMs: FAILED_READ_KEEP_MS });
  await perWindow("7d");
  await perWindow("30d");
  t += FAILED_READ_KEEP_MS;
  await perWindow("7d");
  await perWindow("30d");
  assert.deepEqual(seen, ["7d", "30d", "7d"], "the view with a part not read is read again past the floor; the whole one is kept");
  // A cache told how to see a failure and not how long to keep one is refused at once.
  assert.throws(() => cachedFor(read, { now: () => t, ttlMs: 1_000, failed }), /failedMs/);
  assert.throws(() => cachedPerWindow(read, { now: () => t, failed }), /failedMs/);
});

test("the console's four cached reads keep a failed answer for the short floor and a good one for their window: a trigger's history, the fleet's run records, the hosts' doctor runs and an Insights view (#1073)", async () => {
  const dep = deployment();
  const modules = fakeModules();
  let t = T0;
  const asked = { scan: 0, fleet: 0, loads: 0, insights: 0 };
  const answers = { scan: { unreachable: "EACCES" }, fleet: { records: [], partial: true, unread: true }, loads: { unreachable: true, hosts: [], more: 0 }, insights: { partsUnread: true } };
  modules.readModel.scanRunRecords = () => (asked.scan += 1, answers.scan);
  modules.readModel.scanFleetRunRecords = async () => (asked.fleet += 1, answers.fleet);
  modules.hostLoadsView = { readHostLoadsView: async () => (asked.loads += 1, answers.loads) };
  modules.insights = { ...modules.insights, assembleInsightsView: async () => (asked.insights += 1, answers.insights) };
  modules.scheduleZones = { readTriggerScheduleZones: async () => ({}) };
  modules.triggerList = { triggerListOf: (args) => args };
  modules.updatesView = { readDeploymentUpdates: async () => ({}) };
  let captured;
  modules.server = { ...server, createConsoleServer: (opts) => { captured = opts; return server.createConsoleServer(opts); } };
  let stop;
  const until = new Promise((resolve) => { stop = resolve; });
  assert.equal(await runCli(["serve", "--deployment", dep.dir], { env: dep.env, modules, now: () => t, uid: process.geteuid?.(), out: () => {}, err: () => {}, until, onListening: () => stop() }), 0);
  const deps = captured.pageDeps;
  const readAll = async () => {
    await deps.triggerList({ triggers: { triggers: [] }, schedulersUnread: true });
    await deps.updates();
    await deps.hostLoads();
    await deps.insights("7d", { view: "spend" });
  };
  await readAll();
  assert.deepEqual(asked, { scan: 1, fleet: 1, loads: 1, insights: 1 });
  t += FAILED_READ_KEEP_MS - 1;
  await readAll();
  assert.deepEqual(asked, { scan: 1, fleet: 1, loads: 1, insights: 1 }, "a failed answer is reused inside the floor");
  // Valkey answers again, and the files can be read: past the floor each is read again, and is whole.
  Object.assign(answers, { scan: [], fleet: { records: [], partial: false }, loads: { hosts: [], more: 0 }, insights: {} });
  t += 1;
  await readAll();
  assert.deepEqual(asked, { scan: 2, fleet: 2, loads: 2, insights: 2 }, "read again once the floor passed");
  t += INSIGHTS_CACHE_MS - 1;
  await readAll();
  assert.deepEqual(asked, { scan: 2, fleet: 2, loads: 2, insights: 2 }, "a good answer keeps its window");
  // A mirror cut at its bound is partial and no failure: it keeps the window too.
  t += 1;
  answers.fleet = { records: [], partial: true };
  await readAll();
  t += FAILED_READ_KEEP_MS;
  await readAll();
  assert.equal(asked.fleet, 3, "a cut read is not read again before its window ends");
});

test("readSideOf: the deployment .env fills the read side's keys, relative paths are the deployment folder's, PI_SESSIONS_DIR turns on sessionsDir", async () => {
  const [readModel, serviceEnv, forges] = await Promise.all([import("../src/read-model.mjs"), import("@edgehero/pi-dispatch/service-env"), import("@edgehero/pi-dispatch/forges")]);
  const m = { readModel, serviceEnv, forges };
  const dir = tempDir("console-side-");
  writeFileSync(join(dir, ".env"), "PI_LOGS_DIR=runlogs\nPI_SESSIONS_DIR=sess\nGITLAB_HOST=https://gl.example.test\nFORGEJO_URL=https://code.example.test\nAZURE_ORG_URL=https://dev.azure.com/acme\n", { mode: 0o600 });
  const side = readSideOf({ m, env: { HOME: dir }, dir, fs: await import("node:fs"), platform: process.platform, uid: process.geteuid?.() });
  assert.equal(side.notice, undefined, String(side.notice));
  assert.equal(side.paths.logsDir, join(dir, "runlogs"));
  assert.equal(side.paths.sessionsDir, join(dir, "sess"));
  assert.equal(side.paths.triggersPath, join(dir, "triggers.json"));
  assert.equal(side.env.GITLAB_HOST, "https://gl.example.test", "forge host variables reach forgeLinkOf");
  // and the names a deployment .env actually sets for its forges, which forgeLinkOf reads first
  assert.equal(side.env.FORGEJO_URL, "https://code.example.test");
  assert.equal(side.env.AZURE_ORG_URL, "https://dev.azure.com/acme");
  assert.equal(readModel.forgeLinkOf({ kind: "forgejo", target: "acme/web#7" }, side.env), "https://code.example.test/acme/web/issues/7");
  const bare = tempDir("console-side-");
  const none = readSideOf({ m, env: { HOME: bare }, dir: bare, fs: await import("node:fs"), platform: process.platform, uid: process.geteuid?.() });
  assert.equal(none.paths.sessionsDir, undefined, "no PI_SESSIONS_DIR, no chain counts");
});

test("readSideOf: this shell's environment outranks the deployment .env (panelEnv's rule), the .env fills the rest, and a panel key they disagree on is named, never valued", async () => {
  const [readModel, serviceEnv, forges] = await Promise.all([import("../src/read-model.mjs"), import("@edgehero/pi-dispatch/service-env"), import("@edgehero/pi-dispatch/forges")]);
  const m = { readModel, serviceEnv, forges };
  const dir = tempDir("console-side-");
  writeFileSync(join(dir, ".env"), "PI_LOGS_DIR=file-logs\nPI_TRIGGERS_FILE=file-triggers.json\nPI_SESSIONS_DIR=file-sess\nFORGEJO_URL=https://file.example.test\n", { mode: 0o600 });
  const shell = { HOME: dir, PI_LOGS_DIR: "/shell/logs", PI_SESSIONS_DIR: "/shell/sess", FORGEJO_URL: "https://shell.example.test" };
  const side = readSideOf({ m, env: shell, dir, fs: await import("node:fs"), platform: process.platform, uid: process.geteuid?.() });
  assert.equal(side.paths.logsDir, "/shell/logs", "the shell's panel key wins");
  assert.equal(side.paths.sessionsDir, "/shell/sess", "and so does its PI_SESSIONS_DIR");
  assert.equal(side.env.FORGEJO_URL, "https://shell.example.test", "and its forge host");
  assert.equal(side.paths.triggersPath, join(dir, "file-triggers.json"), "the .env fills what the shell leaves unset");
  assert.match(String(side.notice), /PI_LOGS_DIR/, "the disagreement is said by name");
  assert.ok(!String(side.notice).includes("/shell/logs") && !String(side.notice).includes("file-logs"), "never by value");
});

test("readSideOf: the keys a reserve estimate reads (PI_ALLOWED_MODELS, PI_MODEL_ENDPOINTS_FILE, ...) come from the deployment .env as the worker reads them", async () => {
  const [readModel, serviceEnv, forges] = await Promise.all([import("../src/read-model.mjs"), import("@edgehero/pi-dispatch/service-env"), import("@edgehero/pi-dispatch/forges")]);
  const dir = tempDir("console-side-");
  writeFileSync(join(dir, ".env"), "PI_ALLOWED_MODELS=ollama/qwen3\nPI_MODEL_ENDPOINTS_FILE=eps.json\nPI_PROVIDER=ollama\nPI_MODEL=qwen3\n", { mode: 0o600 });
  const side = readSideOf({ m: { readModel, serviceEnv, forges }, env: { HOME: dir }, dir, fs: await import("node:fs"), platform: process.platform, uid: process.geteuid?.() });
  for (const [k, v] of Object.entries({ PI_ALLOWED_MODELS: "ollama/qwen3", PI_MODEL_ENDPOINTS_FILE: "eps.json", PI_PROVIDER: "ollama", PI_MODEL: "qwen3" })) assert.equal(side.env[k], v, k);
  assert.ok(RESERVE_ENV_KEYS.includes("PI_MAX_COST_USD"));
});

test("endpointSnapshotFn: the worker's endpoint snapshot, so a job that can only call a declared, free local model previews $0, and the full cap without one", async () => {
  const m = await loadModules();
  assert.equal(typeof m.modelEndpoints.loadModelEndpoints, "function", "loadModules loads the worker's endpoint loader");
  assert.equal(typeof m.modelCatalog.builtinModel, "function", "and the builtin catalog's cost lookup");
  const fs = await import("node:fs");
  const { estimateReserve } = await import("@edgehero/pi-dispatch/reserve-estimate");
  const dir = tempDir("console-eps-");
  const overlay = join(dir, "overlay");
  mkdirSync(overlay);
  writeFileSync(join(overlay, "models.json"), JSON.stringify({ providers: { ollama: { baseUrl: "http://host.docker.internal:11434/v1", api: "openai-completions", models: [{ id: "qwen3" }] } } }));
  const paths = { valkeyUrl: "redis://127.0.0.1:6379/0", globalPiDir: overlay };
  const job = { kind: "github", provider: "ollama", model: "qwen3", maxCostUsd: "1.5" };
  const none = endpointSnapshotFn({ m, env: {}, paths, dir, fs })();
  assert.deepEqual(none, { endpoints: [], models: null }, "no declaration: no endpoint, and the overlay is not even read (the worker's rule)");
  assert.equal(estimateReserve(job, { modelEndpoints: none }).dollarsMicros, 1_500_000, "not declared local: the full cap");
  writeFileSync(join(dir, "model-endpoints.json"), JSON.stringify({ version: 1, endpoints: [{ id: "ollama", host: "host.docker.internal", port: 11434, slots: 2 }] }));
  const snap = endpointSnapshotFn({ m, env: {}, paths, dir, fs })();
  assert.equal(snap.endpoints.length, 1);
  assert.deepEqual(estimateReserve(job, { modelEndpoints: snap, builtinModel: m.modelCatalog.builtinModel }), { slots: 1, dollarsMicros: 0, capMicros: 1_500_000, zeroRated: true });
  // PI_MODEL_ENDPOINTS_FILE names another file, relative to the deployment folder, as the worker resolves it.
  writeFileSync(join(dir, "eps.json"), JSON.stringify({ version: 1, endpoints: [] }));
  assert.deepEqual(endpointSnapshotFn({ m, env: { PI_MODEL_ENDPOINTS_FILE: "eps.json" }, paths, dir, fs })().endpoints, []);
  assert.equal(endpointSnapshotFn({ m: {}, env: {}, paths, dir, fs }), null, "no loader loaded: no snapshot");
});

test("the console bundle does not reach the pi runtime (@earendil-works/pi-coding-agent), directly or through any import", async (t) => {
  const pagesFile = new URL("../src/console/pages.mjs", import.meta.url);
  if (!existsSync(pagesFile)) {
    t.skip("pages.mjs is not in this tree yet");
    return;
  }
  const { build } = await import("esbuild");
  const result = await build({
    entryPoints: [new URL("../src/console/cli.mjs", import.meta.url).pathname],
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    target: "node22",
    external: ["@earendil-works/pi-coding-agent", "bullmq", "ioredis"],
    metafile: true,
    logLevel: "silent",
  });
  const inputs = Object.keys(result.metafile.inputs);
  assert.ok(inputs.some((p) => p.endsWith("src/console/live.mjs")), "the walk saw the console's own modules");
  for (const [path, input] of Object.entries(result.metafile.inputs)) {
    assert.ok(!path.includes("pi-coding-agent"), path);
    for (const imp of input.imports) assert.ok(!imp.path.includes("@earendil-works/pi-coding-agent"), `${path} imports ${imp.path}`);
  }
  for (const output of Object.values(result.metafile.outputs)) {
    for (const imp of output.imports) assert.ok(!imp.path.includes("@earendil-works/pi-coding-agent"), `the bundle imports ${imp.path}`);
  }
});

test("serve gives Fire now the process environment separately from deployment defaults (#750)", async () => {
  const dep = deployment();
  dep.env.PI_DISPATCH_RUN_ROOTS = dep.dir;
  dep.env.PI_DISPATCH_RUN_PER_HOUR = "2";
  const modules = fakeModules();
  let captured;
  modules.server = { ...server, createConsoleServer: (opts) => { captured = opts; return server.createConsoleServer(opts); } };
  let stop;
  const until = new Promise((resolve) => { stop = resolve; });
  const errors = [];
  const code = await runCli(["serve", "--deployment", dep.dir], { env: dep.env, modules, now: () => T0, uid: process.geteuid?.(), out: () => {}, err: (line) => errors.push(line), until, onListening: () => stop() });
  assert.equal(code, 0, errors.join("\n"));
  assert.equal(captured.actionDeps.grantsEnv, dep.env);
  assert.equal(captured.actionDeps.grantsEnv.PI_DISPATCH_RUN_ROOTS, dep.dir);
  assert.equal(captured.actionDeps.grantsEnv.PI_DISPATCH_RUN_PER_HOUR, "2");
  assert.equal(typeof captured.pageDeps.triggerFireCheck, "function");
  // Issue #961: the page's check is a page read with a bound of its own, not a preview's six seconds.
  let asked = null;
  modules.readModel.planTriggerFire = async (args) => ((asked = args), { refusal: "no" });
  modules.readModel.readSettingsView ??= () => ({ overlay: {} });
  await captured.pageDeps.triggerFireCheck(0);
  assert.deepEqual([asked.index, asked.planTimeoutMs, TRIGGER_FIRE_CHECK_TIMEOUT_MS], [0, 2500, 2500]);
});

test("serve's sandbox service reads the hosts file a PI_SANDBOX_HOSTS_FILE set only in the deployment .env names", { skip: process.platform === "win32" ? "posix modes" : false }, async () => {
  const dep = deployment();
  const mapping = { target: "ops@mini1", deployment: "/srv/pi", nodePath: "/usr/bin/node", cliPath: "/srv/pi/cli.mjs", shell: "posix" };
  writeFileSync(join(dep.dir, ".env"), "PI_SANDBOX_HOSTS_FILE=state/hosts.json\n", { mode: 0o600 });
  mkdirSync(join(dep.dir, "state"), { mode: 0o700 });
  writeFileSync(join(dep.dir, "state", "hosts.json"), JSON.stringify({ version: 1, hosts: { mini1: mapping } }), { mode: 0o600 });
  const modules = fakeModules();
  let service;
  modules.sandboxData = { ...sandboxData, makeSandboxService: (args) => (service = sandboxData.makeSandboxService(args)) };
  let stop;
  const until = new Promise((resolve) => { stop = resolve; });
  const errors = [];
  const code = await runCli(["serve", "--deployment", dep.dir], { env: dep.env, modules, now: () => T0, uid: process.geteuid?.(), out: () => {}, err: (line) => errors.push(line), until, onListening: () => stop() });
  assert.equal(code, 0, errors.join("\n"));
  assert.equal(dep.env.PI_SANDBOX_HOSTS_FILE, undefined, "this shell does not set it");
  assert.deepEqual(service.hosts().config?.hosts, { mini1: mapping });
});

test("serve hands each live load's who to loadPageData: a load no operator's stream shows says viewer, one an operator's shows names no role, each is marked live, and the console's readOnly rides along", async (t) => {
  const nullRes = () => ({ writableLength: 0, write: () => true, end() {}, destroy() {} });
  const dep = deployment();
  let stop;
  const until = new Promise((resolve) => (stop = resolve));
  t.after(() => stop());
  let listening;
  const up = new Promise((resolve) => (listening = resolve));
  const modules = fakeModules();
  const loads = [];
  modules.pages = { ...realPages, loadPageData: async (name, query, deps, who) => (loads.push([name, who]), {}), pagePanels: async () => [{ id: "p-main", html: "<p>x</p>" }] };
  modules.sessions = { ...modules.sessions, makeSessionStore: () => ({ ...fakeModules().sessions.makeSessionStore(), peek: (id) => ({ id }) }) };
  let hub = null;
  modules.live = { ...live, makeLiveHub: (opts) => (hub = live.makeLiveHub(opts)) };
  const err = [];
  const running = runCli(["serve", "--deployment", dep.dir], { env: dep.env, modules, now: () => T0, uid: process.geteuid?.(), out: () => {}, err: (l) => err.push(l), until, onListening: listening });
  await Promise.race([up, running.then((code) => assert.fail(`serve exited ${code} before listening: ${err.join(" ")}`))]);
  hub.subscribe({ res: nullRes(), sessionId: "s1", session: { name: "bob", role: "viewer" }, page: "parked", query: {} });
  await hub.tick();
  const viewers = loads.filter(([name]) => name === "parked");
  loads.length = 0;
  hub.subscribe({ res: nullRes(), sessionId: "s2", session: { name: "alice", role: "operator" }, page: "parked", query: {} });
  await hub.tick();
  const operators = loads.filter(([name]) => name === "parked");
  stop();
  assert.equal(await running, 0);
  assert.ok(viewers.length >= 1, JSON.stringify(viewers));
  for (const [, who] of viewers) assert.deepEqual(who, { role: "viewer", readOnly: false, live: true });
  assert.ok(operators.length >= 1, JSON.stringify(operators));
  for (const [, who] of operators) assert.deepEqual(who, { readOnly: false, live: true });
});

test("Spend cache keeps views, projects, roles and path permissions apart and bounds user-chosen keys", async () => {
  let calls = 0;
  let t = T0;
  const cached = cachedPerWindow(async (window, opts) => ({ sequence: ++calls, window, opts }), { now: () => t });
  const args = { view: "budget-split", project: "site", role: "operator", fullPaths: true };
  const first = await cached("7d", args);
  assert.equal((await cached("7d", args)).sequence, first.sequence);
  for (const opts of [{ ...args, role: "viewer", fullPaths: false }, { ...args, fullPaths: false }, { ...args, project: "other" }, { ...args, view: "breakdown" }]) assert.notEqual((await cached("7d", opts)).sequence, first.sequence);
  assert.notEqual((await cached("30d", args)).sequence, first.sequence);
  for (let i = 0; i < 130; i++) await cached("7d", { view: "breakdown", project: `p${i}` });
  assert.notEqual((await cached("7d", args)).sequence, first.sequence, "the oldest entry is evicted after the bounded cache fills");
  const before = calls;
  t += INSIGHTS_CACHE_MS;
  await cached("7d", args);
  assert.equal(calls, before + 1, "an expired answer is recomputed on the injected clock");
});


test("manual console editor metadata reads configured webhooks from deployment .env without widening process grants (#750)", async () => {
  const dep = deployment();
  writeFileSync(join(dep.dir, ".env"), "WEBHOOK_SECRET=PRIVATE_VALUE\nPI_DISPATCH_RUN_ROOTS=/file/grant\nPI_DISPATCH_RUN_PER_HOUR=999\n", { mode: 0o600 });
  const modules = fakeModules();
  modules.readModel.readTriggerEditor = readTriggerEditor;
  modules.readModel.configLocationsOf = configLocationsOf;
  const resolvePaths = modules.readModel.resolvePaths;
  modules.readModel.resolvePaths = (env) => ({ ...resolvePaths(env), settingsFile: join(dep.dir, "settings.json"), triggersPath: join(dep.dir, "triggers.json") });
  let captured;
  modules.server = { ...server, createConsoleServer: (opts) => { captured = opts; return server.createConsoleServer(opts); } };
  let stop;
  const until = new Promise((resolve) => { stop = resolve; });
  const code = await runCli(["serve", "--deployment", dep.dir], { env: dep.env, modules, now: () => T0, uid: process.geteuid?.(), out: () => {}, err: () => {}, until, onListening: () => stop() });
  assert.equal(code, 0);
  const metadata = await captured.pageDeps.triggerEditor();
  assert.deepEqual(metadata.forges, ["github"]);
  assert.doesNotMatch(JSON.stringify(metadata), /PRIVATE_VALUE|file\/grant|999/);
  const locations = captured.pageDeps.configLocations();
  assert.deepEqual(locations, { settings: `.../${basename(dep.dir)}/settings.json`, triggers: `.../${basename(dep.dir)}/triggers.json`, settingsOutsideDeployment: false });
  assert.ok(!JSON.stringify(locations).includes(dep.dir), "the raw deployment path does not enter either role's display");
  assert.equal(captured.actionDeps.grantsEnv.PI_DISPATCH_RUN_ROOTS, undefined);
  assert.equal(captured.actionDeps.grantsEnv.PI_DISPATCH_RUN_PER_HOUR, undefined);
});

test("a page load's deadline reaches each view's own reads through the console's dependencies, and a caller with none names no bound", async () => {
  // Issue #988. `loadPageData` hands each view `within` (a read's own bound, or what is left of the page's deadline);
  // these are the lines of the console's start that pass it on, which no page test boots.
  const dep = deployment();
  const modules = fakeModules();
  const seen = { models: [], connections: [], project: [], zones: [], capacity: [], updates: [] };
  const silent = () => new Promise(() => {});
  modules.modelsView = { readModelsView: async (args) => (seen.models.push(args), {}) };
  modules.connectionsView = { readConnections: async (args) => (seen.connections.push(args), { egress: { allowlist: [], more: 0 } }) };
  modules.projectView = { readProjectView: async (args) => (seen.project.push(args), {}) };
  modules.scheduleZones = { readTriggerScheduleZones: async (args) => (seen.zones.push(args), {}) };
  modules.triggerList = { triggerListOf: (args) => args };
  modules.readModel.readCapacity = async (args) => (seen.capacity.push(args), { report: null });
  // The assembly reads through the reader it is handed, and through its own where it is handed none.
  modules.insights = { ...modules.insights, assembleHostCapacity: async (paths, host, nowMs, options) => { if (options.readCapacityFn) await options.readCapacityFn({ url: paths.valkeyUrl, window: "7d" }); else seen.capacity.push("its own reader"); return { hosts: [] }; } };
  // The fleet's run records never answer here, and neither does the Valkey part of the facts.
  modules.readModel.scanFleetRunRecords = silent;
  modules.updatesView = { readDeploymentUpdates: (args) => (seen.updates.push(args), seen.updates.length === 1 ? silent() : Promise.resolve({ from: "files" })) };
  let captured;
  modules.server = { ...server, createConsoleServer: (opts) => { captured = opts; return server.createConsoleServer(opts); } };
  let stop;
  const until = new Promise((resolve) => { stop = resolve; });
  assert.equal(await runCli(["serve", "--deployment", dep.dir], { env: dep.env, modules, now: () => T0, uid: process.geteuid?.(), out: () => {}, err: () => {}, until, onListening: () => stop() }), 0);
  const deps = captured.pageDeps;
  const own = [];
  const within = (ms) => (own.push(ms), 7);

  await deps.modelsView(null, { within });
  assert.deepEqual([seen.models.at(-1).snapshot, seen.models.at(-1).within], [null, within]);
  await deps.modelsView(null);
  assert.equal(seen.models.at(-1).within, undefined, "no deadline: the view's own bounds");

  await deps.connections(null, { within });
  assert.deepEqual([seen.connections.at(-1).snapshot, seen.connections.at(-1).within, seen.connections.at(-1).publications], [null, within, undefined]);
  await deps.setup({ role: "operator", snapshot: null, within });
  assert.deepEqual([seen.connections.at(-1).within, seen.connections.at(-1).publications], [within, false], "Setup's read of the same view");
  await deps.connections(null);
  assert.equal(seen.connections.at(-1).within, undefined);

  await deps.projectView("web", null, { within });
  assert.deepEqual([seen.project.at(-1).id, seen.project.at(-1).within], ["web", within]);
  await deps.projectView("web", null);
  assert.equal(seen.project.at(-1).within, undefined);

  // Two readers take a bound of their own: each is handed it through the deadline, and left alone without one.
  assert.deepEqual(own, [], "a view asks the deadline; passing it on asks nothing");
  const rules = { triggers: { triggers: [{ type: "cron", id: "nightly", pattern: "0 3 * * *" }] } };
  await deps.triggerList(rules, { within });
  assert.equal(seen.zones.at(-1).timeoutMs, 7);
  await deps.triggerList(rules);
  assert.ok(!Object.hasOwn(seen.zones.at(-1), "timeoutMs"), "the zones' reader keeps its default");
  await deps.hostCapacity("build3", { within });
  assert.deepEqual([seen.capacity.at(-1).timeoutMs, seen.capacity.at(-1).window], [7, "7d"], "the report's own arguments, and the bound");
  await deps.hostCapacity("build3");
  assert.equal(seen.capacity.at(-1), "its own reader");
  assert.deepEqual(own, [SCHEDULE_ZONES_TIMEOUT_MS, HOST_CAPACITY_TIMEOUT_MS]);

  // Updates: the wait for the fleet's run records ends with the deadline (the read goes on, cached, for the next
  // load), and so does the Valkey part of the facts; what is left is the files' answer.
  own.length = 0;
  // Both waits end on the console's own timers, which are unref'd so its reads never hold its process open. With
  // serve already stopped nothing else here keeps the event loop running until they fire, so the test holds it.
  const hold = setInterval(() => {}, 1_000);
  const facts = await deps.updates({ within }).finally(() => clearInterval(hold));
  assert.deepEqual(facts, { from: "files" });
  assert.deepEqual(own, [Infinity, UPDATES_FACTS_TIMEOUT_MS], "what is left of the deadline, then the facts' own end or less");
  assert.deepEqual(seen.updates.map((args) => [args.recordsPartial, args.records]), [[true, []], [true, []]], "the read with Valkey, cut, then the one without");
  assert.equal(seen.updates[1].redis, null);
});

test("the browser terminals' view without a broker says which way its list of open shells is short, over an enrolled gateway registry", async () => {
  // Issue #988: a list that is full, or that holds a registration that does not parse, is not a read that failed, and
  // the run page tells them apart by these three fields beside `partial`. Zeroed, a console with a gateway registry
  // would call a full list unread again.
  const dep = deployment();
  writeFileSync(join(dep.dir, "sandbox-gateways.json"), JSON.stringify({ version: 1, consoleOrigin: "http://localhost:4790", hosts: { mini1: { origin: "http://127.0.0.1:4791" } } }), { mode: 0o600 });
  const modules = fakeModules();
  let shells = null;
  let captured;
  modules.server = { ...server, createConsoleServer: (opts) => { captured = opts; return server.createConsoleServer(opts); } };
  const built = modules.readModel.createFleetReader;
  modules.readModel.createFleetReader = (...args) => Object.assign(built(...args), { sandboxSessions: async () => shells });
  let stop;
  const until = new Promise((resolve) => { stop = resolve; });
  assert.equal(await runCli(["serve", "--deployment", dep.dir], { env: dep.env, modules, uid: process.geteuid?.(), out: () => {}, err: () => {}, until, onListening: () => stop() }), 0);
  const view = async (answer) => { shells = answer; return captured.pageDeps.gatewayView(); };
  const open = { host: "mini1", id: "gh-1" };
  assert.deepEqual(await view({ sessions: [open], more: 0, unreadable: 0 }), { enabledHosts: ["mini1"], sessions: [open], partial: false, unread: false, more: 0, unreadable: 0 }, "read whole");
  assert.deepEqual(await view({ sessions: [open], more: 3, unreadable: 0 }), { enabledHosts: ["mini1"], sessions: [open], partial: true, unread: false, more: 3, unreadable: 0 }, "a full list: cut, and read");
  assert.deepEqual(await view({ sessions: [], more: 0, unreadable: 2 }), { enabledHosts: ["mini1"], sessions: [], partial: true, unread: false, more: 0, unreadable: 2 }, "registrations that do not parse: read");
  assert.deepEqual(await view({ unreachable: true }), { enabledHosts: ["mini1"], sessions: [], partial: true, unread: true, more: 0, unreadable: 0 }, "a read that did not answer: the one that is unread");
});

test("the rules read joins retained local history, mirrored records and verified scheduler clocks without changing shared state", async () => {
  const dep = deployment();
  let t = T0;
  const modules = fakeModules();
  const local = { jobId: "gh-local", endedAt: new Date(T0 - 7 * 86400_000).toISOString() };
  const mirror = { jobId: "gh-mirror", endedAt: new Date(T0).toISOString() };
  const scans = [], checks = [], zoneReads = [];
  modules.readModel.scanRunRecords = (args) => (scans.push(args), [local]);
  modules.readModel.readSubscriptions = () => ({ subscriptions: [{ provider: "plan:test" }] });
  modules.scheduleZones = { readTriggerScheduleZones: async (args) => (zoneReads.push(args), { nightly: { zone: "Europe/Amsterdam" } }) };
  modules.triggerList = { triggerListOf: (args) => args };
  modules.triggerCheck = { matchTriggerEvent: (args) => (checks.push(args), { result: { matched: null }, event: null }) };
  let captured;
  modules.server = { ...server, createConsoleServer: (opts) => { captured = opts; return server.createConsoleServer(opts); } };
  let stop;
  const until = new Promise((resolve) => { stop = resolve; });
  assert.equal(await runCli(["serve", "--deployment", dep.dir], { env: dep.env, modules, now: () => t, uid: process.geteuid?.(), out: () => {}, err: () => {}, until, onListening: () => stop() }), 0);
  const snapshot = { triggers: { triggers: [{ type: "cron", id: "nightly", pattern: "0 3 * * *" }] }, recordDetails: new Map([[mirror.jobId, mirror]]) };
  const read = await captured.pageDeps.triggerList(snapshot);
  assert.deepEqual(read.records, [local, mirror]);
  assert.equal(scans[0].sinceMs, T0 - 30 * 86400_000);
  assert.equal(scans[0].nowMs, T0);
  assert.deepEqual(read.scheduleZones, { nightly: { zone: "Europe/Amsterdam" } });
  assert.deepEqual(zoneReads[0].triggers, snapshot.triggers.triggers);
  assert.equal(zoneReads[0].now(), T0);
  // Issue #988: whole is said only where the window says it of itself; a full local scan alone cannot promise the
  // fleet's history, and neither can a window that carries no word.
  assert.deepEqual([read.coverage.whole, read.coverage.partial], [false, false], "a window that does not say it is whole is not");
  assert.deepEqual(read.subscriptions, [{ provider: "plan:test" }]);
  assert.equal(read.snapshot, snapshot);
  await captured.pageDeps.triggerList(snapshot);
  assert.equal(scans.length, 1, "the retained local scan is cached on the injected clock");
  assert.equal((await captured.pageDeps.triggerList({ ...snapshot, recordsWhole: true })).coverage.whole, true, "the window's own word");
  const sideUnread = await captured.pageDeps.triggerList({ ...snapshot, recordsWhole: false, parkedUnreachable: "the run mirror could not be read" });
  assert.deepEqual([sideUnread.coverage.whole, sideUnread.coverage.partial], [false, "a side of the fleet's run records could not be read"]);
  // No window at all (its fold failed): the newest runs stand in, and nothing says that list is whole.
  const newest = await captured.pageDeps.triggerList({ triggers: snapshot.triggers, runs: [mirror], recordsWhole: true });
  assert.deepEqual([newest.records, newest.coverage.whole], [[local, mirror], false]);
  // A snapshot of the files alone says the fleet's Valkey was not read: the zones are not asked of it a second time.
  const zonesAsked = zoneReads.length;
  const filesOnly = await captured.pageDeps.triggerList({ triggers: snapshot.triggers, schedulersUnread: true });
  assert.equal(zoneReads.length, zonesAsked);
  assert.deepEqual(filesOnly.scheduleZones, {});
  assert.deepEqual(filesOnly.records, [local], "this host's own history is still read");
  const input = { forge: "github", comment: "not persisted" };
  assert.deepEqual(await captured.pageDeps.triggerCheck(input), { matched: null });
  assert.equal(checks[0].input, input);
  assert.ok(checks[0].triggersPath.endsWith("triggers.json"));
  assert.deepEqual(snapshot.recordDetails.get(mirror.jobId), mirror);
  t += INSIGHTS_CACHE_MS + 1;
  modules.readModel.scanRunRecords = () => ({ unreachable: "read failed" });
  const unknown = await captured.pageDeps.triggerList({ triggers: snapshot.triggers });
  assert.equal(unknown.records, null, "an unread local history and absent mirror are not an empty readable history");
  assert.deepEqual([unknown.coverage.partial, unknown.coverage.whole], ["this host's run records could not be read", false], "the side is named");
  const real = await loadModules();
  assert.equal(typeof real.scheduleZones.readTriggerScheduleZones, "function");
  assert.equal(typeof real.triggerCheck.matchTriggerEvent, "function");
  assert.equal(typeof real.triggerList.triggerListOf, "function");
});

test("serve answers an event with what the matched rule would meet, from the deployment's own file, one snapshot and one round trip (#1325)", async () => {
  const dep = deployment();
  writeFileSync(join(dep.dir, "triggers.json"), JSON.stringify({ version: 20, triggers: [1, 2].map(() => ({ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix", locks: ["night-gate"] } })) }));
  writeFileSync(join(dep.dir, ".env"), `PI_LOGS_DIR=${dep.env.PI_LOGS_DIR}\nPI_CONSOLE_LISTEN=${dep.env.PI_CONSOLE_LISTEN}\nPI_DAILY_CAP=7\n`, { mode: 0o600 });
  // A cap this shell sets is not the service's: the worker reads the file.
  const env = { ...dep.env, PI_DAILY_CAP: "99", PI_TRIGGERS_FILE: join(dep.dir, "triggers.json") };
  const real = await loadModules();
  const modules = { ...fakeModules(), serviceEnv: real.serviceEnv, triggerCheck: real.triggerCheck, appliesView: real.appliesView };
  const asked = [];
  let down = false;
  modules.readModel.createFleetReader = () => ({
    snapshot: async () => { if (down) throw new Error("ECONNREFUSED"); return (asked.push("snapshot"), { settings: { overlay: {} }, pauseWindows: { windows: [] }, scopedLimits: { limits: [] }, projects: { projects: [] }, budget: { day: 7, week: 0, month: 0, tokensToday: 0 } }); },
    appliesNow: async (needs) => (asked.push(needs), { canary: false, cooldowns: new Map(), locks: new Map([["night-gate", { held: false, jobId: null }]]), window: { jobId: null, leftMs: -2 } }),
    dispose: async () => {},
  });
  let captured;
  modules.server = { ...server, createConsoleServer: (opts) => { captured = opts; return server.createConsoleServer(opts); } };
  let stop;
  const until = new Promise((resolve) => { stop = resolve; });
  const errors = [];
  assert.equal(await runCli(["serve", "--deployment", dep.dir], { env, modules, now: () => T0, uid: process.geteuid?.(), out: () => {}, err: (line) => errors.push(line), until, onListening: () => stop() }), 0, errors.join("\n"));
  asked.length = 0;
  const input = { forge: "github", event: "issue-labeled", repository: "acme/web", actor: "write", labels: ["pi"], number: 41 };
  const got = await captured.pageDeps.triggerCheck(input, { role: "viewer" });
  assert.equal(got.matched?.index, 0, JSON.stringify(got));
  assert.deepEqual(asked.map((a) => (typeof a === "string" ? a : a.locks)), ["snapshot", ["night-gate"]], "one snapshot and one round trip");
  const jobs = got.meets.rows.find((r) => r.key === "jobs-everyone");
  assert.deepEqual([jobs.says, jobs.state], ["7 of 7 today; no week or month cap", "refuses"], "the cap is the deployment's file's");
  assert.ok(!JSON.stringify(got.meets).includes("night-gate"), "a viewer reads no lock's name");
  assert.match(JSON.stringify(await captured.pageDeps.triggerCheck(input, { role: "operator" })), /night-gate/);
  assert.deepEqual(got.never.notes.map((n) => n.rows), [[2, 1]]);
  asked.length = 0;
  assert.equal((await captured.pageDeps.triggerCheck({ ...input, labels: ["none"] }, { role: "viewer" })).meets, undefined, "an event nothing matches meets nothing");
  assert.deepEqual(asked, ["snapshot"]);
  // A fleet that does not answer costs the check its numbers, never its answer: the match stands, and the rows say not known.
  down = true;
  const dark = await captured.pageDeps.triggerCheck(input, { role: "viewer" });
  assert.deepEqual([dark.matched.index, dark.meets.verdict, dark.meets.rows.find((r) => r.key === "queue").state], [0, "unknown", "unknown"]);
  assert.deepEqual(dark.never.notes.map((n) => n.rows), [[2, 1]], "what the files prove needs no fleet");
  down = false;
  asked.length = 0;
  assert.ok((await captured.pageDeps.triggerCheck({ forge: "github" }, { role: "viewer" })).refusal);
  assert.deepEqual(asked, [], "a refused description reads nothing");
});

test("host setup authority comes only from the serve flag, and production wiring keeps preview/apply separate from page reads", async () => {
  for (const explicit of [false, true]) {
    const dep = deployment({ PI_CONSOLE_HOST_SETUP: "1" });
    writeFileSync(join(dep.dir, ".env"), `PI_CONSOLE_HOST_SETUP=1\nPI_BACKENDS=openshell\nPI_PROVIDER=openai\nPI_LOGS_DIR=${dep.env.PI_LOGS_DIR}\nPI_CONSOLE_LISTEN=${dep.env.PI_CONSOLE_LISTEN}\n`, { mode: 0o600 });
    const modules = fakeModules();
    const { deploymentServiceEnv } = await import("@edgehero/pi-dispatch/service-env");
    modules.serviceEnv = { deploymentServiceEnv };
    modules.readModel.panelEnv = panelEnv;
    modules.readModel.PANEL_SERVICE_KEYS = PANEL_SERVICE_KEYS;
    modules.workerConfig = { ...(await import("@edgehero/pi-dispatch/config")), settingsFilePath: () => join(dep.dir, "settings.json") };
    modules.readModel.readSettingsView = () => ({ overlay: {} });
    let options, pageReads = 0, brokerCalls = 0, exposureContext;
    modules.setupHostClient = { setupWorkerEntry: () => ({ entry: "/installed/worker/src/cli.mjs" }), makeSetupBroker: () => { brokerCalls++; return { close() {} }; } };
    modules.consoleActions = { readSetupExposure: ctx => { exposureContext = ctx; return { complete: true, at: T0, lines: [] }; } };
    modules.setupActions = { SETUP_ACTION_NAMES: ["setup-worker-start", "setup-provider-key", "setup-egress-start"], makeSetupActions: opts => { options = opts; return { state: role => { pageReads++; return { enabled: opts.enabled, actions: role === "operator" && opts.enabled ? opts.operations : [], progress: [] }; }, close() {} }; } };
    let captured;
    modules.server = { ...server, createConsoleServer: opts => { captured = opts; return server.createConsoleServer(opts); } };
    const r = await cli(["serve", ...(explicit ? ["--host-setup"] : [])], { dir: dep.dir, env: dep.env, modules, platform: "linux", until: Promise.resolve() });
    assert.equal(r.code, 0, r.err.join(" "));
    assert.equal(options.enabled, explicit, "neither a shell variable nor deployment .env can grant setup");
    assert.equal(captured.config.hostSetup, explicit);
    assert.equal(brokerCalls, explicit ? 1 : 0);
    if (explicit) {
      assert.equal(typeof options.provider, "function");
      assert.equal(options.provider(), "openai", "safe metadata uses the current actual deployment provider");
      assert.equal(options.deployment, dep.dir, "the viewer lock binds the host-resolved deployment");
      assert.equal(options.operations.includes("setup-egress-start"), false, "gateway-only deployments offer no proxy action");
    }
    await captured.pageDeps.setup({ role: "viewer", snapshot: {} });
    assert.equal(pageReads, 1);
    assert.equal(brokerCalls, explicit ? 1 : 0, "a setup page read never constructs or invokes another child");
    assert.equal((await options.readExposure()).complete, true);
    assert.equal(exposureContext.a, captured.actionDeps, "the actual complete fleet/queue reserve path is wired, not a permanent refusal stub");
    assert.equal(exposureContext.fs.readFileSync, readFileSync);
  }
});

test("the console's own command is what wires a person's trigger change, each read to the fleet it answers from", async () => {
  const dep = deployment();
  const modules = fakeModules();
  const asks = [];
  const fleet = {
    snapshot: async (opts) => (asks.push(["snapshot", opts]), {}),
    waiting: async () => (asks.push(["waiting"]), { rows: ["in-line"] }),
    triggerSkew: async (index, waiting, opts) => (asks.push(["skew", index, waiting, opts]), { rows: [], incomplete: false }),
    dispose: async () => {},
  };
  let fleetSeams;
  modules.readModel.createFleetReader = (_paths, seams) => ((fleetSeams = seams), fleet);
  modules.readModel.workerAllowedModelsOf = workerAllowedModelsOf;
  modules.readModel.readHosts = async (args) => (asks.push(["hosts", args.url]), { hosts: [] });
  let options;
  const service = { preview() {}, apply() {} };
  modules.triggerEnvironmentPlans = { createTriggerEnvironmentActions: (opts) => { options = opts; return service; } };
  let captured;
  modules.server = { ...server, createConsoleServer: (opts) => { captured = opts; return server.createConsoleServer(opts); } };
  const r = await cli(["serve"], { dir: dep.dir, env: dep.env, modules, platform: "linux", until: Promise.resolve() });
  assert.equal(r.code, 0, r.err.join(" "));
  assert.equal(captured.actionDeps.triggerEnvironment, service, "the action reaches it through ctx.a, and a tool's ctx.a carries none");
  assert.ok(options.paths.triggersPath.endsWith("triggers.json"));
  assert.equal(options.env, captured.actionDeps.env);
  const proposed = { proposed: true };
  await options.readSkew(3, proposed);
  assert.deepEqual(asks.slice(0, 2), [["waiting"], ["skew", 3, { rows: ["in-line"] }, { fs: proposed }]], "the jobs in line and no whole snapshot, judged on the proposed file");
  await options.readHosts();
  assert.deepEqual(asks.at(-1), ["hosts", captured.actionDeps.paths.valkeyUrl]);
  assert.equal(await options.readHostLoads(), await captured.pageDeps.hostLoads(), "the page's own read of what each host published");
  // What the worker's pickup check reads on this host: each key by the service's own rule, and a file it cannot trust gives nothing.
  assert.equal(options.deploymentDir, dep.dir);
  const envAsked = [];
  const realEnv = modules.serviceEnv ?? (await loadModules()).serviceEnv;
  modules.serviceEnv = { deploymentServiceEnv: (args) => (envAsked.push([args.dir, args.keys, args.env]), { env: { PI_EGRESS: "0" }, unread: [], hazardSkipped: [] }) };
  assert.deepEqual(options.readHostEnv(["PI_EGRESS"]), { env: { PI_EGRESS: "0" }, unread: [], hazardLine: null });
  assert.deepEqual(envAsked, [[dep.dir, ["PI_EGRESS"], {}]], "the deployment's file alone: this console's shell is not the service's");
  modules.serviceEnv = { deploymentServiceEnv: () => ({ env: {}, unread: [{ key: "A", line: 3 }], hazardSkipped: ["B"], hazard: { line: 7 } }) };
  assert.deepEqual(options.readHostEnv(["A", "B"]), { env: {}, unread: ["A", "B"], hazardLine: 7 }, "names and a line's number, and never a line's text");
  for (const state of [{ unreadable: "EACCES" }, { untrusted: "group-writable" }]) {
    modules.serviceEnv = { deploymentServiceEnv: () => ({ env: { PI_EGRESS: "0" }, unread: [], hazardSkipped: [], ...state }) };
    assert.throws(() => options.readHostEnv(["PI_EGRESS"]));
  }
  // Issue #1078: the fleet reader's pool check reads the allowed-model list through the same reader, at each check: the
  // worker's parse of the file's line, null where the file sets none, and unknown where the file or the line cannot be vouched for.
  const listAsked = [];
  const listFile = (state) => { modules.serviceEnv = { deploymentServiceEnv: (args) => (listAsked.push([args.dir, args.keys, args.env]), { env: {}, unread: [], hazardSkipped: [], ...state }) }; };
  listFile({ env: { PI_ALLOWED_MODELS: "google/gemini-2.5-flash,openai/gpt-5.4" } });
  assert.deepEqual(fleetSeams.allowedModelsFn(), ["google/gemini-2.5-flash", "openai/gpt-5.4"]);
  assert.deepEqual(listAsked, [[dep.dir, ["PI_ALLOWED_MODELS"], {}]], "the deployment's file alone, as for a person's trigger change");
  listFile({});
  assert.equal(fleetSeams.allowedModelsFn(), null, "unset is the worker's unrestricted list");
  for (const state of [{ unreadable: "EACCES" }, { untrusted: "group-writable" }, { unread: [{ key: "PI_ALLOWED_MODELS", line: 2 }] }, { hazardSkipped: ["PI_ALLOWED_MODELS"], hazard: { line: 2 } }, { env: { PI_ALLOWED_MODELS: "no slash" } }]) {
    listFile(state);
    assert.equal(fleetSeams.allowedModelsFn(), undefined, JSON.stringify(state));
  }
  // The real reader over a real file. The shell's values never reach the answer, either way round, and a line the reader cannot
  // vouch for comes back by name and not as absent.
  modules.serviceEnv = realEnv;
  writeFileSync(join(dep.dir, ".env"), "PI_EGRESS=1\nPI_FORWARD_ENV=LINEAR_API_KEY\nLINEAR_API_KEY=ab$cd\nDOCS_KEY=ab#cd\n", { mode: 0o600 });
  const shellHolds = ["PI_EGRESS", "SHELL_ONLY_KEY"];
  for (const key of shellHolds) dep.env[key] = key === "PI_EGRESS" ? "0" : "from the shell";
  assert.deepEqual(options.readHostEnv(["PI_EGRESS", "PI_FORWARD_ENV"]), { env: { PI_EGRESS: "1", PI_FORWARD_ENV: "LINEAR_API_KEY" }, unread: [], hazardLine: null }, "the file wins over the shell that says 0");
  assert.deepEqual(options.readHostEnv(["SHELL_ONLY_KEY"]), { env: {}, unread: [], hazardLine: null }, "a value only this shell holds is no value the worker holds");
  assert.deepEqual(options.readHostEnv(["LINEAR_API_KEY"]), { env: {}, unread: ["LINEAR_API_KEY"], hazardLine: null }, "not absent: a line the reader cannot vouch for");
  // A line the service's loader would run: every key the file spells is unknown, none of them on that line, and the line is what to fix.
  // The wrapper's reading, which a launchd or a shell service gets, whichever machine runs this test.
  modules.serviceEnv = { deploymentServiceEnv: (args) => realEnv.deploymentServiceEnv({ ...args, platform: "darwin" }) };
  writeFileSync(join(dep.dir, ".env"), "PI_EGRESS=0\nPI_FORWARD_ENV=LINEAR_API_KEY\nLINEAR_API_KEY=ab cd\n", { mode: 0o600 });
  assert.deepEqual(options.readHostEnv(["PI_FORWARD_ENV", "PI_EGRESS", "GITLAB_URL"]), { env: {}, unread: ["PI_FORWARD_ENV", "PI_EGRESS"], hazardLine: 3 });
  // A key the file does not spell is still absent, and that is no answer here: such a line can set it without spelling it (`. ./more.env`).
  assert.deepEqual(options.readHostEnv(["GITLAB_URL"]), { env: {}, unread: [], hazardLine: 3 });
  // The other loaders do not run a line, so a hazard there speaks only of the keys it stopped.
  modules.serviceEnv = { deploymentServiceEnv: (args) => realEnv.deploymentServiceEnv({ ...args, platform: "linux" }) };
  writeFileSync(join(dep.dir, ".env"), "PI_EGRESS=0\n. ./more.env\n", { mode: 0o600 });
  assert.deepEqual(options.readHostEnv(["GITLAB_URL"]), { env: {}, unread: [], hazardLine: null });
  // Issue #1078: the allowed-model list over that same file. A sourcing shell's loader runs `. ./more.env`, which can set
  // PI_ALLOWED_MODELS without spelling it: the reader names no unread key, only the line, and the list is unknown there, so a
  // job in line with a pool is not judged and the check says it was incomplete. Read as unset, the list would be the
  // unrestricted one, and the job's pool would be named refused while the worker reads the narrower list.
  const pool = { strategy: "random", candidates: ["google/gemini-2.5-flash", "openai/gpt-5.4"] };
  const poolFile = { readFileSync: () => JSON.stringify({ version: 6, triggers: [{ on: { type: "label", any: ["pi:go"] }, run: { kind: "github", flow: "work", modelSelection: pool } }] }) };
  const inLine = (allowedModels) => readTriggerSkew({ index: 0, waiting: { rows: [{ queue: "q", jobId: "j" }] }, triggersPath: "/t", fs: poolFile, allowedModels, lookupJob: async () => ({ data: { kind: "github", flow: "work", modelSelection: pool, trigger: { matched: { index: 0, type: "label", label: "pi:go" } } } }) });
  modules.serviceEnv = { deploymentServiceEnv: (args) => realEnv.deploymentServiceEnv({ ...args, platform: "darwin" }) };
  assert.deepEqual(options.readHostEnv(["PI_ALLOWED_MODELS"]), { env: {}, unread: [], hazardLine: 2 });
  assert.equal(fleetSeams.allowedModelsFn(), undefined, "a sourced line can set the list: not known, never unrestricted");
  assert.deepEqual(await inLine(fleetSeams.allowedModelsFn()), { rows: [], queued: [{ jobId: "j", queue: "q" }], incomplete: true });
  // The control: systemd does not run that line, so the file sets no list, which is the worker's unrestricted one, and a
  // pool with no run.models has no ceiling it may draw under.
  modules.serviceEnv = { deploymentServiceEnv: (args) => realEnv.deploymentServiceEnv({ ...args, platform: "linux" }) };
  assert.equal(fleetSeams.allowedModelsFn(), null);
  assert.deepEqual(await inLine(fleetSeams.allowedModelsFn()), { rows: [{ jobId: "j", queue: "q", reason: "model-selection-policy-changed" }], queued: [{ jobId: "j", queue: "q" }], incomplete: false });
  writeFileSync(join(dep.dir, ".env"), `PI_EGRESS=0\nPI_ALLOWED_MODELS=${pool.candidates.join(",")}\n`, { mode: 0o600 });
  for (const platform of ["darwin", "linux"]) {
    modules.serviceEnv = { deploymentServiceEnv: (args) => realEnv.deploymentServiceEnv({ ...args, platform }) };
    assert.deepEqual(fleetSeams.allowedModelsFn(), pool.candidates, platform);
    assert.deepEqual(await inLine(fleetSeams.allowedModelsFn()), { rows: [], queued: [{ jobId: "j", queue: "q" }], incomplete: false }, platform);
  }
  for (const key of shellHolds) delete dep.env[key];
  modules.modelEndpoints = { loadModelEndpoints: () => [{ id: "e", host: "h", port: 443 }], readOverlayModels: () => null };
  assert.deepEqual(options.readEndpoints(), [{ id: "e", host: "h", port: 443 }]);
  modules.modelEndpoints = undefined;
  assert.deepEqual(options.readEndpoints(), []);
  const real = await loadModules();
  assert.equal(typeof real.triggerEnvironmentPlans.createTriggerEnvironmentActions, "function");
});
test("the console's own command wires the model role edit preview's jobs in line to the fleet's waiting jobs (issue #1145)", async () => {
  const dep = deployment();
  const modules = fakeModules();
  const asks = [];
  const fleet = {
    snapshot: async (opts) => (asks.push(["snapshot", opts]), {}),
    waiting: async () => (asks.push(["waiting"]), { rows: ["in-line"] }),
    modelRoleSkew: async (waiting, judge) => (asks.push(["roles", waiting, judge]), { rows: [], incomplete: false }),
    dispose: async () => {},
  };
  modules.readModel.createFleetReader = () => fleet;
  let options;
  const service = { preview() {}, apply() {} };
  modules.modelRolePlans = { createModelRoleActions: (opts) => { options = opts; return service; } };
  let captured;
  modules.server = { ...server, createConsoleServer: (opts) => { captured = opts; return server.createConsoleServer(opts); } };
  const r = await cli(["serve"], { dir: dep.dir, env: dep.env, modules, platform: "linux", until: Promise.resolve() });
  assert.equal(r.code, 0, r.err.join(" "));
  assert.equal(captured.actionDeps.modelRoles, service);
  const judge = () => ({});
  assert.deepEqual(await options.readRoleSkew(judge), { rows: [], incomplete: false });
  assert.deepEqual(asks.slice(0, 2), [["waiting"], ["roles", { rows: ["in-line"] }, judge]], "the jobs in line and no whole snapshot, judged by the preview's own judge");
});

test("CLI setup destinations and grants reject misuse before any token or code write", async () => {
  const linked = await cli(["link", "--name", "alice", "--next", "/setup"], { env: deployment({ PI_CONSOLE_LISTEN: "127.0.0.1:4790" }).env });
  assert.equal(linked.code, 0);
  assert.equal(linked.out[0], `http://pi-dispatch.localhost:4790/login/code#${CODE}&next=/setup`);
  for (const argv of [["link", "--name", "alice", "--next", "https://evil.example"], ["link", "--name", "alice", "--next", "/runs"], ["token", "list", "--host-setup"], ["serve", "--next", "/setup"]]) {
    const res = await cli(argv, { until: Promise.resolve() });
    assert.equal(res.code, 2, argv.join(" "));
    assert.deepEqual(res.out, []);
    assert.ok(!res.modules.calls.some(call => ["mint", "add", "rotate", "revoke"].includes(call[0])));
  }
});

test("link audit failure cannot create a code, and a failed mint appends a correlated failed intent without logging the code", async () => {
  const denied = fakeModules({ auditFails: true });
  const refusal = await cli(["link", "--name", "alice", "--next", "/setup"], { modules: denied });
  assert.equal(refusal.code, 1);
  assert.deepEqual(refusal.out, []);
  assert.equal(denied.calls.some(([name]) => name === "mint"), false);
  assert.match(refusal.err.join("\n"), /no sign-in code was minted.*audit row could not be written/);
  for (const throws of [false, true]) {
    const modules = fakeModules();
    modules.loginCodes.mintLoginCode = () => {
      assert.equal(modules.rows.length, 1, "the durable intent precedes the first mint attempt");
      if (throws) throw Object.assign(new Error("fixture mint failure"), { code: "EACCES" });
      return { refusal: "fixture login-code directory is unavailable" };
    };
    const failed = await cli(["link", "--name", "alice"], { modules });
    assert.equal(failed.code, throws ? 1 : 2);
    assert.deepEqual(failed.out, []);
    assert.deepEqual(modules.rows.map(row => [row.action, row.outcome]), [["login-code", "ok"], ["login-code", "failed"]]);
    assert.equal(modules.rows[0].ticket, modules.rows[1].ticket);
    assert.match(modules.rows[0].ticket, /^[0-9a-f]{12}$/);
    assert.equal(modules.rows[1].reason, "login-code-mint-failed");
    assert.ok(!JSON.stringify(modules.rows).includes(CODE));
  }
});


test("setup starts refuse stale reserve context while key-only .env edits preserve current observations", async () => {
  const before = { env: { PI_MAX_COST_USD: "1", PI_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "" }, paths: { valkeyUrl: "redis://local/0", settingsFile: "/deployment/settings.json" } };
  let current = structuredClone(before), reads = 0;
  const read = makeSetupExposureReader({ initial: before, readSide: () => current, readExposure: async () => { reads++; return { complete: true, at: T0 }; } });
  assert.equal((await read()).complete, true);
  current.env.ANTHROPIC_API_KEY = "synthetic-key-never-in-guard-output";
  assert.equal((await read()).complete, true);
  for (const change of [
    side => { side.env.PI_MAX_COST_USD = "10"; },
    side => { side.env.PI_PROVIDER = "openai"; },
    side => { side.env.PI_MODEL = "another"; },
    side => { side.env.PI_ALLOWED_MODELS = "another"; },
    side => { side.env.PI_MODEL_ENDPOINTS_FILE = "another.json"; },
    side => { side.paths.settingsFile = "/deployment/new-settings.json"; },
    side => { side.paths.valkeyUrl = "redis://other/0"; },
  ]) {
    current = structuredClone(before); change(current);
    assert.deepEqual(await read(), { complete: false, reason: "configuration-drift" });
  }
  assert.equal(reads, 2, "no cached reserve scan runs under changed configuration");
  const broken = makeSetupExposureReader({ initial: before, readSide: () => { throw Error("private detail"); }, readExposure: async () => assert.fail("must refuse") });
  assert.deepEqual(await broken(), { complete: false });
});


test("setup key metadata matches shell/file/overlay precedence and refuses invalid sources without a child", async () => {
  const dir = tempDir("setup-provider-metadata-");
  const shellSettings = join(dir, "shell-settings.json"), fileSettings = join(dir, "file-settings.json");
  const workerConfig = await import("@edgehero/pi-dispatch/config");
  const serviceEnv = await import("@edgehero/pi-dispatch/service-env");
  const { readSettingsView } = await import("../src/read-model.mjs");
  const env = { PI_PROVIDER: "openai", PI_SETTINGS_FILE: shellSettings };
  const m = { serviceEnv, workerConfig, readModel: { readSettingsView } };
  const read = () => setupProviderOf({ m, env, dir });
  writeFileSync(join(dir, ".env"), "", { mode: 0o600 });
  assert.equal(read(), "openai", "a shell-only provider matches the child rather than labelling Anthropic");
  writeFileSync(join(dir, ".env"), "PI_PROVIDER=groq\n");
  assert.equal(read(), "groq", "the deployment file overrides the host shell");
  writeFileSync(shellSettings, JSON.stringify({ provider: "openrouter" }));
  assert.equal(read(), "openrouter", "a shell-only settings path is the same source the child reads");
  writeFileSync(fileSettings, JSON.stringify({ provider: "deepseek" }));
  writeFileSync(join(dir, ".env"), `PI_PROVIDER=mistral\nPI_SETTINGS_FILE=${fileSettings}\n`);
  assert.equal(read(), "deepseek", "file-selected overlay overrides both provider defaults");
  writeFileSync(fileSettings, "{");
  assert.equal(read(), null, "invalid overlays never invent a supported key slot");
  writeFileSync(join(dir, ".env"), "PI_PROVIDER=invalid/provider\n");
  env.PI_SETTINGS_FILE = join(dir, "absent-settings.json");
  assert.equal(read(), null, "invalid effective provider refuses metadata");
  chmodSync(join(dir, ".env"), 0o666);
  assert.equal(read(), null, "unsafe deployment metadata refuses without loading a host executor");
});

// Issue #761: what a newer release wrote. Tokens kept for a role this console does not know are listed and refused a
// link; an audit chain with rows a newer console wrote is intact, and the sentence counts them.

test("token list marks an entry of a role this console does not know, and link refuses it naming the role", async () => {
  const kept = [{ name: "aud", role: "auditor", sha256: "b".repeat(64), createdAt: "2026-10-02T00:00:00.000Z", scope: ["runs"] }];
  const list = await cli(["token", "list"], { modules: fakeModules({ kept }) });
  assert.deepEqual([list.code, list.out], [0, ["alice\toperator\t2026-10-01T00:00:00.000Z", "aud\tauditor (not known to this pi-dispatch-console: signs in nowhere here)\t2026-10-02T00:00:00.000Z"]]);
  assert.ok(![...list.out, ...list.err].join("\n").includes("b".repeat(64)), "never a hash");
  // A file holding only kept entries is not "no tokens": they are listed.
  const only = await cli(["token", "list"], { modules: fakeModules({ tokens: [], kept }) });
  assert.deepEqual(only.out, ["aud\tauditor (not known to this pi-dispatch-console: signs in nowhere here)\t2026-10-02T00:00:00.000Z"]);
  const link = await cli(["link", "--name", "aud"], { modules: fakeModules({ kept }) });
  assert.equal(link.code, 2);
  assert.deepEqual(link.err, ['pi-dispatch-console: the token "aud" has the role `auditor`, which this pi-dispatch-console does not know, so it signs in nowhere here and no link is made for it']);
  assert.deepEqual([link.out, link.modules.calls.filter((c) => c[0] === "mint"), link.modules.rows], [[], [], []], "no code minted, nothing audited");
  // A name the file does not hold at all is still the missing token, kept entries beside it or not.
  const gone = await cli(["link", "--name", "nobody"], { modules: fakeModules({ kept }) });
  assert.deepEqual([gone.code, gone.err], [2, ['pi-dispatch-console: there is no token named "nobody"; see pi-dispatch-console token list']]);
  assert.deepEqual(gone.modules.calls.filter((c) => c[0] === "mint"), [], "no code minted");
});

test("serve hands the server the tokens module's keptTokens, which a login code's refusal reads", async () => {
  const dep = deployment();
  const modules = fakeModules();
  let captured;
  modules.server = { ...server, createConsoleServer: (opts) => { captured = opts; return server.createConsoleServer(opts); } };
  let stop;
  const until = new Promise((resolve) => { stop = resolve; });
  const errors = [];
  const code = await runCli(["serve", "--deployment", dep.dir], { env: dep.env, modules, now: () => T0, uid: process.geteuid?.(), out: () => {}, err: (line) => errors.push(line), until, onListening: () => stop() });
  assert.equal(code, 0, errors.join("\n"));
  assert.equal(captured.keptTokens, modules.tokens.keptTokens);
});

test("audit verify: an intact chain with rows a newer console wrote is 0, and the sentence counts them, in the singular for one", async () => {
  const r = await cli(["audit", "verify"], { modules: fakeModules({ verify: { ok: true, rows: 12, startsAt: null, unknown: 3 } }) });
  assert.equal(r.code, 0);
  assert.deepEqual(r.out, ["the console audit log holds 12 rows and its chain is intact, and 3 of them name an action or outcome this pi-dispatch-console does not know (a newer release writes such rows)"]);
  const one = await cli(["audit", "verify"], { modules: fakeModules({ verify: { ok: true, rows: 12, startsAt: null, unknown: 1 } }) });
  assert.deepEqual([one.code, one.out], [0, ["the console audit log holds 12 rows and its chain is intact, and 1 of them names an action or outcome this pi-dispatch-console does not know (a newer release writes such rows)"]]);
  const plain = await cli(["audit", "verify"], { modules: fakeModules({ verify: { ok: true, rows: 12, startsAt: null } }) });
  assert.deepEqual(plain.out, ["the console audit log holds 12 rows and its chain is intact"]);
});

test("serve's package facts read has one end for its Valkey reads, falls back to the files and the run records past it, and hands on a history it could not read as partial (#961)", async () => {
  const dep = deployment();
  const modules = fakeModules();
  let captured;
  modules.server = { ...server, createConsoleServer: (opts) => { captured = opts; return server.createConsoleServer(opts); } };
  const asked = [];
  let hang = 0;
  modules.updatesView = { readDeploymentUpdates: (args) => {
    asked.push({ valkey: args.redis !== null, recordsPartial: args.recordsPartial, records: args.records, audit: Array.isArray(args.audit) });
    // The read that is told to hang is the one over a Valkey that does not answer; the next is the fallback.
    if (hang > 0) return (hang -= 1), new Promise(() => {});
    return Promise.resolve({ read: asked.length });
  } };
  // An audit log that was read and holds no row: one that could not be read is handed on as null (the next test).
  modules.audit = { ...modules.audit, readConsoleAudit: () => ({ rows: [], next: null }) };
  // A history that throws: no records is then partial, never "no canary ran".
  modules.readModel = { ...modules.readModel, scanFleetRunRecords: async () => { throw new Error("Command timed out"); } };
  let stop;
  const until = new Promise((resolve) => { stop = resolve; });
  const errors = [];
  let facts = null;
  const code = await runCli(["serve", "--deployment", dep.dir], { env: dep.env, modules, now: () => T0, uid: process.geteuid?.(), out: () => {}, err: (line) => errors.push(line), until, updatesFactsTimeoutMs: 80, onListening: async () => {
    try {
      const whole = await captured.actionDeps.updates.read();
      hang = 1;
      const started = Date.now();
      const late = await captured.actionDeps.updates.read();
      facts = { whole, late, ms: Date.now() - started };
    } finally {
      stop();
    }
  } });
  assert.equal(code, 0, errors.join("\n"));
  assert.deepEqual(facts.whole, { read: 1 });
  assert.deepEqual([asked[0].recordsPartial, asked[0].records, asked[0].audit], [true, [], true], "a history that threw is handed on as partial");
  assert.deepEqual(facts.late, { read: 3 }, "past the bound the answer is the second read's");
  assert.ok(facts.ms < 2000, `${facts.ms} ms`);
  assert.deepEqual(asked.at(-1), { valkey: false, recordsPartial: true, records: [], audit: true }, "which is asked without a Valkey, with the run records and the audit rows it already has");
});

test("serve's package facts read hands on an audit log it could not read as null, never as an empty list; a log that was read and holds no row is that list (#962)", async () => {
  const handed = async (readConsoleAudit) => {
    const dep = deployment();
    const modules = fakeModules();
    let captured;
    modules.server = { ...server, createConsoleServer: (opts) => { captured = opts; return server.createConsoleServer(opts); } };
    modules.audit = { ...modules.audit, readConsoleAudit };
    let audit;
    modules.updatesView = { readDeploymentUpdates: (args) => { audit = args.audit; return Promise.resolve({}); } };
    let stop;
    const until = new Promise((resolve) => { stop = resolve; });
    const errors = [];
    const code = await runCli(["serve", "--deployment", dep.dir], { env: dep.env, modules, now: () => T0, uid: process.geteuid?.(), out: () => {}, err: (line) => errors.push(line), until, onListening: async () => {
      try { await captured.actionDeps.updates.read(); } finally { stop(); }
    } });
    assert.equal(code, 0, errors.join("\n"));
    return audit;
  };
  assert.equal(await handed(() => ({ rows: [], next: null, unreadable: "the audit directory cannot be read (EACCES)" })), null, "the reader's own word for a log it could not read");
  assert.equal(await handed(() => { throw new Error("EIO"); }), null, "a read that threw");
  assert.deepEqual(await handed(() => ({ rows: [], next: null })), [], "read, and empty");
  assert.deepEqual(await handed(() => ({ rows: [{ seq: 1 }], next: null })), [{ seq: 1 }]);
});

test("serve hands the Secrets page's read the file views beside the snapshot, with the deployment's env (#962)", async () => {
  const dep = deployment();
  const modules = fakeModules();
  let captured;
  modules.server = { ...server, createConsoleServer: (opts) => { captured = opts; return server.createConsoleServer(opts); } };
  const asked = [];
  modules.secretsView = { secretsView: (args) => (asked.push(args), { filesKnown: true }) };
  let stop;
  const until = new Promise((resolve) => { stop = resolve; });
  const errors = [];
  const files = { triggers: { triggers: [] } };
  let view;
  const code = await runCli(["serve", "--deployment", dep.dir], { env: dep.env, modules, now: () => T0, uid: process.geteuid?.(), out: () => {}, err: (line) => errors.push(line), until, onListening: async () => {
    try { view = await captured.pageDeps.secretsView(null, files); await captured.pageDeps.secretsView({ settings: {} }); } finally { stop(); }
  } });
  assert.equal(code, 0, errors.join("\n"));
  assert.deepEqual(view, { filesKnown: true });
  assert.equal(asked[0].snapshot, null);
  assert.equal(asked[0].files, files, "the file views reach the view where the snapshot failed");
  assert.equal(typeof asked[0].env, "object");
  assert.deepEqual([asked[1].snapshot, asked[1].files], [{ settings: {} }, null], "and none is invented beside a snapshot");
});

test("issue #1606: the console's command reads the models of its .env as the file is now, for a credit's preview", async () => {
  const dep = deployment(), modules = fakeModules(), asked = [];
  modules.readModel.readModelsEnv = (args) => (asked.push(args), null);
  let captured;
  modules.server = { ...server, createConsoleServer: (opts) => { captured = opts; return server.createConsoleServer(opts); } };
  const r = await cli(["serve"], { dir: dep.dir, env: dep.env, modules, platform: "linux", until: Promise.resolve() });
  assert.equal(r.code, 0, r.err.join(" "));
  assert.equal(captured.actionDeps.modelsEnv(), null);
  assert.deepEqual([asked.length, asked[0].deploymentDir, asked[0].platform], [1, dep.dir, "linux"], "asked at the preview, not as the console starts");
});

test("issue #1008: the console's command wires the published subscription status, outside a snapshot, into the trigger page and the reserve estimates", async () => {
  const dep = deployment();
  const modules = fakeModules();
  const asks = [];
  modules.readModel.createFleetReader = () => ({ snapshot: async () => (asks.push(["snapshot"]), {}), dispose: async () => {} });
  modules.readModel.readSubscriptionStatusOf = async (args) => (asks.push(["status", args.url]), { state: "ready", partial: false, connections: [] });
  let options;
  modules.triggerEnvironmentPlans = { createTriggerEnvironmentActions: (opts) => { options = opts; return { preview() {}, apply() {} }; } };
  let captured;
  modules.server = { ...server, createConsoleServer: (opts) => { captured = opts; return server.createConsoleServer(opts); } };
  const r = await cli(["serve"], { dir: dep.dir, env: dep.env, modules, platform: "linux", until: Promise.resolve() });
  assert.equal(r.code, 0, r.err.join(" "));
  const url = captured.actionDeps.paths.valkeyUrl;
  assert.deepEqual(await options.readSubscriptionStatus(), { state: "ready", partial: false, connections: [] });
  assert.deepEqual(await captured.actionDeps.readSubscriptionStatus(), { state: "ready", partial: false, connections: [] });
  assert.deepEqual(asks.filter(([what]) => what === "status"), [["status", url], ["status", url]], "both read the deployment's Valkey");
  assert.equal(asks.some(([what]) => what === "snapshot"), false, "no whole snapshot for it");
});
