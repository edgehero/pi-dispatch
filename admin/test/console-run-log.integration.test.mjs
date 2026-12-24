import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, readdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { makeLogSink, makeRecordWriter } from "@edgehero/pi-dispatch/run-history";
import { RUN_LOG_WORDS } from "../src/console/run-log-words.mjs";
import { endedRecord } from "./helpers/run-ended-goldens.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/**
 * Issue #1360, a run's raw log over the real program and real HTTP: `pi-dispatch-console serve` as a child process on a
 * deployment of this test's own, with a run's record and its captured log written by the worker's own writers. Who reads a line,
 * who does not, and that nothing else this console sends, stores or prints holds one (INT-CONSOLE-RUN-LOG).
 *
 * The Valkey is VALKEY_TEST_URL's database 10, which no test empties: each file on it removes its own keys. The console writes one key there, the
 * mirror of its audit log; the tests read it, and take it away when they end.
 */
const BASE = process.env.VALKEY_TEST_URL;
const live = { skip: BASE ? false : "needs VALKEY_TEST_URL", timeout: 120_000 };
const CLI = fileURLToPath(new URL("../src/console/cli.mjs", import.meta.url));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const ID = "gh-4c2e";
const MARK = "RAW-LINE-9c1e2f4d";
const DEPLOYMENT_KEY = "deployment-model-key-1b2c3d4e5f";
// Under a name that is no secret's: the deployment hands it to its jobs (PI_FORWARD_ENV), so a log can hold it.
const FORWARDED = "bob-the-builder-5e6f";
const SHAPED = `ghp_${"a1B2".repeat(9)}`;

const STORE = BASE ? Object.assign(new URL(BASE), { pathname: "/10" }) : null;
const inStore = async (ask) => {
  const { default: IORedis } = await import("ioredis");
  const redis = new IORedis(String(STORE), { maxRetriesPerRequest: 1 });
  try { return await ask(redis); } finally { redis.disconnect(); }
};
after(() => (STORE === null ? null : inStore((redis) => redis.del("console:audit"))));

function deployment({ readOnly = false } = {}) {
  const dir = tempDir("console-run-log-");
  const logsDir = join(dir, "logs");
  mkdirSync(logsDir);
  writeFileSync(join(dir, ".env"), `VALKEY_URL=${STORE}\nPI_WORKER_NAME=mini1\nPI_LOGS_DIR=${logsDir}\nPI_CONSOLE_LISTEN=127.0.0.1:0\nANTHROPIC_API_KEY=${DEPLOYMENT_KEY}\nPI_FORWARD_ENV=STAGING_LOGIN\nSTAGING_LOGIN=${FORWARDED}\n${readOnly ? "PI_CONSOLE_READ_ONLY=1\n" : ""}`);
  chmodSync(join(dir, ".env"), 0o600);
  writeFileSync(join(dir, "triggers.json"), '{ "triggers": [] }\n');
  const record = makeRecordWriter({ logsDir });
  const write = (over) => record(endedRecord({ loaded: null, startedAt: new Date(Date.now() - 600_000).toISOString(), endedAt: new Date(Date.now() - 60_000).toISOString(), ...over }));
  const env = { PATH: process.env.PATH, HOME: dir, VALKEY_URL: String(STORE), PI_DISPATCH_DEPLOYMENT_FILE: join(dir, "no-pointer.json"), ...(process.env.NODE_OPTIONS && { NODE_OPTIONS: process.env.NODE_OPTIONS, DIAL_GUARD_OWN: process.env.DIAL_GUARD_OWN ?? "", DIAL_GUARD_LOG: process.env.DIAL_GUARD_LOG ?? "" }) };
  return { dir, logsDir, env, write };
}

const run = (args, env) => new Promise((resolve) => {
  const child = spawn(process.execPath, [CLI, ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  for (const s of [child.stdout, child.stderr]) s.on("data", (c) => (out += c));
  child.on("exit", (code) => resolve({ code, out }));
});

/** The console of `dep` with three signed-in sessions; `ask` sends one request and reads its answer whole, or for `forMs`. */
async function serving(dep) {
  const tokens = {};
  for (const role of ["operator", "viewer", "agent"]) {
    const made = await run(["token", "add", "--name", `the-${role}`, "--role", role, "--deployment", dep.dir], dep.env);
    assert.equal(made.code, 0);
    tokens[role] = made.out.split("\n").find((line) => line.startsWith("pdc_")).trim();
  }
  const child = spawn(process.execPath, [CLI, "serve", "--deployment", dep.dir], { env: dep.env, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  for (const s of [child.stdout, child.stderr]) s.on("data", (c) => (out += c));
  let port = null;
  for (let i = 0; port === null && i < 400; i += 1) {
    port = /pi-dispatch console on http:\/\/[^:]+:(\d+)\//.exec(out)?.[1] ?? null;
    if (port === null) await sleep(50);
  }
  const stop = async () => { const gone = new Promise((resolve) => child.on("exit", resolve)); child.kill("SIGKILL"); await gone; };
  if (port === null) { await stop(); assert.fail(`serve did not start: ${out}`); }
  const ask = (path, { cookie = null, method = "GET", body = null, forMs = null, headers = {} } = {}) => new Promise((resolve) => {
    const text = body === null ? null : JSON.stringify(body);
    const from = body === null ? {} : { origin: `http://127.0.0.1:${port}`, "sec-fetch-site": "same-origin", "content-type": "application/json", "content-length": Buffer.byteLength(text) };
    const req = request({ host: "127.0.0.1", port, method, path, headers: { host: `127.0.0.1:${port}`, ...from, ...(cookie && { cookie }), ...headers } }, (res) => {
      const chunks = [];
      const answer = () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString("utf8") });
      res.on("data", (c) => chunks.push(c));
      res.on("end", answer);
      if (forMs !== null) setTimeout(() => { answer(); req.destroy(); }, forMs);
    });
    req.on("error", () => resolve({ status: "gone", headers: {}, text: "" }));
    req.end(text);
  });
  const cookies = {};
  for (const [role, token] of Object.entries(tokens)) {
    const got = await ask("/login", { method: "POST", body: { token } });
    assert.equal(got.status, 200, role);
    cookies[role] = got.headers["set-cookie"][0].split(";")[0];
  }
  return { ask, cookies, tokens, stop, out: () => out };
}

const everyFile = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath ?? e.path, e.name));

test("a raw log reaches the operator who asked, and no other person, answer, file or line of output", live, async () => {
  const dep = deployment();
  dep.write({ jobId: ID });
  dep.write({ jobId: "gh-elsewhere", host: "mini2" });
  dep.write({ jobId: "gh-nolog" });
  const sink = makeLogSink({ logsDir: dep.logsDir, enabled: true });
  const nasty = `${MARK} \u001b[31mred\u001b[0m \u202Etfel\u202C <script>alert(1)</script> ${DEPLOYMENT_KEY} ${FORWARDED} ${SHAPED}`;
  const logPath = join(dep.logsDir, `${ID}.log`);
  writeFileSync(logPath, `${nasty}\nlast line\n`);
  assert.equal(typeof sink, "function", "the worker's sink is the writer whose name this file has");
  writeFileSync(join(dep.logsDir, "worker.out"), `${MARK} the worker's own output\n`);
  writeFileSync(join(dep.logsDir, "worker.log"), `${MARK} no run's\n`);
  dep.write({ jobId: "gh-link" });
  symlinkSync(join(dep.dir, ".env"), join(dep.logsDir, "gh-link.log"));
  dep.write({ jobId: "gh-pipe" });
  execFileSync("mkfifo", [join(dep.logsDir, "gh-pipe.log")]);
  const c = await serving(dep);
  try {
    const { operator, viewer, agent } = c.cookies;
    const path = `/api/run-log?id=${ID}`;

    // The operator who asked.
    const got = await c.ask(path, { cookie: operator });
    assert.equal(got.status, 200);
    assert.ok(got.text.includes(MARK) && got.text.endsWith("last line\n"));
    assert.ok(got.text.includes("<script>alert(1)</script>"), "markup is the text it is");
    assert.doesNotMatch(got.text, /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/);
    for (const secret of [DEPLOYMENT_KEY, FORWARDED, SHAPED]) assert.ok(!got.text.includes(secret));
    assert.deepEqual([got.headers["x-run-log"], got.headers["x-run-log-said"]], ["altered", "From its first line, but not every character. What looks like a secret reads [redacted]."]);
    assert.equal(got.headers["content-type"], "text/plain; charset=utf-8");
    assert.equal(got.headers["cache-control"], "no-store");
    assert.equal(got.headers["x-content-type-options"], "nosniff");
    assert.match(got.headers["content-security-policy"], /^sandbox; default-src 'none'/);
    assert.equal(got.headers.etag ?? got.headers["last-modified"] ?? null, null, "nothing a browser could keep it by");
    assert.equal((await c.ask(path, { cookie: operator, method: "HEAD" })).text, "");

    // Everyone else, on the route itself: nobody signed in, a viewer, an agent's session and an agent's token as a bearer.
    for (const [who, over] of [["nobody", {}], ["a viewer", { cookie: viewer }], ["an agent", { cookie: agent }], ["an agent's bearer token", { headers: { authorization: `Bearer ${c.tokens.agent}` } }]]) {
      const refused = await c.ask(path, over);
      assert.ok([302, 303, 401, 403].includes(refused.status), `${who}: ${refused.status}`);
      assert.ok(!refused.text.includes(MARK), who);
    }
    // A write to it is no route, and a page of another site is not answered with it.
    assert.ok([403, 404, 405].includes((await c.ask(path, { cookie: operator, method: "POST", body: {} })).status));
    assert.ok(!Object.keys(got.headers).some((name) => name.startsWith("access-control-")));

    // Every id that is not a run's, or would leave the folder.
    for (const id of ["..%2F..%2F.env", "%2Fetc%2Fpasswd", "..", "worker", "worker.out", "worker.log", `${ID}%00`, `${ID}.log`, `${ID}%2F..%2F${ID}`, "gh-nobody"]) {
      const bad = await c.ask(`/api/run-log?id=${id}`, { cookie: operator });
      assert.ok([400, 404].includes(bad.status), `${id}: ${bad.status}`);
      assert.ok(!bad.text.includes(MARK) && !bad.text.includes("VALKEY_URL"), id);
    }
    // A link and a pipe under a run's own name: neither is opened, and the pipe holds nothing up.
    for (const id of ["gh-link", "gh-pipe", "gh-nolog"]) {
      const bad = await c.ask(`/api/run-log?id=${id}`, { cookie: operator });
      assert.equal(bad.status, 404, id);
      assert.ok(!bad.text.includes("VALKEY_URL"), id);
    }
    const elsewhere = await c.ask("/api/run-log?id=gh-elsewhere", { cookie: operator });
    assert.deepEqual([elsewhere.status, JSON.parse(elsewhere.text)], [404, { error: "it ran on mini2: a raw log stays on the machine that wrote it" }]);
    assert.ok((await c.ask("/run?id=gh-elsewhere", { cookie: operator })).text.includes("mini2"));

    // Every other answer, asked while the log is there and after it was read: the page, the state, the stream, for each role.
    for (const [role, cookie] of Object.entries(c.cookies)) {
      for (const other of [`/run?id=${ID}`, "/runs", "/", `/api/state?view=run&id=${ID}`, "/api/state", "/settings/audit"]) {
        const page = await c.ask(other, { cookie });
        assert.ok(!page.text.includes(MARK), `${role} ${other}`);
      }
      const stream = await c.ask(`/api/events?page=run&id=${ID}`, { cookie, forMs: 1_500 });
      assert.ok(!stream.text.includes(MARK), `${role}: the live stream`);
    }
    const page = (await c.ask(`/run?id=${ID}`, { cookie: operator })).text;
    assert.ok(page.includes(`href="/api/run-log?id=${ID}"`), "the operator's page offers it");
    for (const cookie of [viewer, agent]) assert.ok(!(await c.ask(`/run?id=${ID}`, { cookie })).text.includes("run-log"), "and theirs says nothing of it");

    // Its settings file is gone: the log is still shown, and it says first that the deployment's keys are not known here.
    renameSync(join(dep.dir, ".env"), join(dep.dir, "moved.env"));
    const blind = await c.ask(path, { cookie: operator });
    renameSync(join(dep.dir, "moved.env"), join(dep.dir, ".env"));
    assert.deepEqual([blind.status, blind.text.split("\n")[0], blind.text.endsWith("last line\n")], [200, `[${RUN_LOG_WORDS.keysUnknown}]`, true]);
    assert.ok(blind.headers["x-run-log-said"].endsWith(RUN_LOG_WORDS.keysUnknown) && !blind.text.includes(SHAPED));

    // A log that is deleted between the page and the button.
    execFileSync("rm", [logPath]);
    assert.equal((await c.ask(path, { cookie: operator })).status, 404);

    // Neither this server's output nor any file it wrote (the audit log among them) holds a line, or a secret of it.
    assert.ok(!c.out().includes(MARK) && !c.out().includes(DEPLOYMENT_KEY), "the server's own output");
    // The mirror is written beside an answer, and a row is left out of it while nothing is connected: on a busy machine that can be
    // every sign-in above, so another is made until one is copied.
    let kept = "";
    for (let tries = 0; tries < 40 && !kept.includes("console:audit"); tries += 1) {
      if (tries > 0) { await sleep(250); if (tries % 4 === 0) await c.ask("/login", { method: "POST", body: { token: c.tokens.viewer } }); }
      kept = await inStore(async (redis) => JSON.stringify([await redis.keys("*"), await redis.lrange("console:audit", 0, -1)]));
    }
    assert.ok(kept.includes("console:audit"), "the audit's mirror in Valkey was written");
    assert.ok(!kept.includes(MARK) && !kept.includes(DEPLOYMENT_KEY), "the audit's mirror in Valkey holds no line and no secret");
    for (const file of everyFile(dep.dir)) {
      if (/worker\.(?:out|log)$|\.env$|gh-(?:link|pipe)\.log$/.test(file)) continue;
      assert.ok(!readFileSync(file, "utf8").includes(MARK), file);
    }
  } finally {
    await c.stop();
  }
});

test("a read-only console still shows it, to its operator alone; a huge log is answered by its end, while it grows", live, async () => {
  const dep = deployment({ readOnly: true });
  dep.write({ jobId: ID });
  const logPath = join(dep.logsDir, `${ID}.log`);
  writeFileSync(logPath, `${"x".repeat(1_023)}\n`.repeat(40 * 1_024) + `${MARK}\n`);
  const c = await serving(dep);
  let writing = true;
  const grow = (async () => { while (writing) { writeFileSync(logPath, `${MARK} more\n`, { flag: "a" }); await sleep(5); } })();
  try {
    const path = `/api/run-log?id=${ID}`;
    const got = await c.ask(path, { cookie: c.cookies.operator });
    assert.equal(got.status, 200);
    assert.equal(got.headers["x-run-log"], "tail");
    assert.ok(Buffer.byteLength(got.text) <= 256 * 1_024 && got.text.includes(MARK), `${got.text.length} characters of a file of 40 MB`);
    assert.ok(got.text.split("\n").length <= 201);
    for (const role of ["viewer", "agent"]) assert.equal((await c.ask(path, { cookie: c.cookies[role] })).status, 403, role);
    // One line of a megabyte with no end.
    writing = false;
    await grow;
    writeFileSync(logPath, "y".repeat(1_048_576));
    const one = await c.ask(path, { cookie: c.cookies.operator });
    assert.deepEqual([one.status, one.text], [200, "Its last line is longer than what is read of a log, so none is shown.\n"]);
  } finally {
    writing = false;
    await grow;
    await c.stop();
  }
});
