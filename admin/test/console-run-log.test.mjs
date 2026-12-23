import { test } from "node:test";
import assert from "node:assert/strict";
import nodeFs, { appendFileSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { ROUTES } from "../src/console/server.mjs";
import { RUN_LOG_CSP, getRunLog, parseRunLogQuery } from "../src/console/run-log-api.mjs";
import { RUN_LOG_LINES, RUN_LOG_PATH, RUN_LOG_WORDS, runLogHref } from "../src/console/run-log-words.mjs";
import { RUN_LOG_LINE_CHARS, RUN_LOG_TAIL_BYTES, readRunLog, runLogRedactor, runLogSecrets, runLogState } from "../src/run-log.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/**
 * Issue #1360, a run's captured raw log on the console (INT-CONSOLE-RUN-LOG): what is read of it, what is taken out, who is
 * answered and with what. The same over the real program and real HTTP is `console-run-log.integration.test.mjs`.
 */
const ID = "gh-4c2e";
const folder = (files = {}) => {
  const logsDir = join(tempDir("run-log-"), "logs");
  mkdirSync(logsDir);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(logsDir, name), text);
  return logsDir;
};
const read = (text, over = {}) => readRunLog({ logsDir: folder({ [`${ID}.log`]: text }), jobId: ID, ...over });

test("a log's last lines are read, blank lines dropped as /dispatch logs drops them, and what was left out is told", () => {
  assert.deepEqual(read("one\n\ntwo\n   \nthree\n"), { lines: ["one", "two", "three"], cut: false, more: false });
  const many = Array.from({ length: RUN_LOG_LINES + 5 }, (_, i) => `line ${i}`);
  const got = read(`${many.join("\n")}\n`);
  assert.deepEqual([got.lines.length, got.lines[0], got.lines.at(-1), got.cut, got.more], [RUN_LOG_LINES, "line 5", `line ${RUN_LOG_LINES + 4}`, false, true]);
  assert.deepEqual(read(""), { lines: [], cut: false, more: false });
});

test("a huge log is read by its end alone, in one bounded read, and its first, partial line is dropped", () => {
  const asked = [];
  const fs = { ...nodeFs, readSync: (fd, buffer, offset, length, position) => { asked.push(length); return nodeFs.readSync(fd, buffer, offset, length, position); } };
  const got = read(`${"x".repeat(99)}\n`.repeat(200_000), { fs });
  assert.deepEqual(asked, [RUN_LOG_TAIL_BYTES]);
  assert.equal(got.cut, true);
  assert.ok(got.lines.every((line) => line === "x".repeat(99)), "no half line");
});

test("one long line is cut and the cut is counted, a pair of surrogates never halved; one longer than the window is dropped", () => {
  const [long] = read(`${"a".repeat(RUN_LOG_LINE_CHARS + 1_234)}\n`).lines;
  assert.equal(long, `${"a".repeat(RUN_LOG_LINE_CHARS)} [1,234 more characters of this line are not shown]`);
  const [emoji] = read(`${"a".repeat(RUN_LOG_LINE_CHARS - 1)}\u{1F600}tail\n`).lines;
  assert.ok(emoji.startsWith(`${"a".repeat(RUN_LOG_LINE_CHARS - 1)} [6 more`), emoji.slice(-60));
  assert.deepEqual(read("z".repeat(RUN_LOG_TAIL_BYTES + 10)), { lines: [], cut: true, more: false });
});

test("no control, terminal escape or text-direction character passes, and markup stays the text it is", () => {
  const [line] = read("\u001b[31mred\u001b[0m\u001b]0;title\u0007 \u0000\r\u009b2J \u202Eevil\u202C \u2066x\u2069 <img src=x onerror=alert(1)>\n").lines;
  assert.doesNotMatch(line, /[\u0000-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]/);
  assert.ok(line.includes("<img src=x onerror=alert(1)>"));
});

test("a secret goes before a line is cut: this deployment's values, the token shapes, a URL's password and a private key's block", () => {
  const dir = tempDir("run-log-env-");
  writeFileSync(join(dir, ".env"), "ANTHROPIC_API_KEY=plain-deployment-secret-1\nVALKEY_URL=redis://user:hunter2hunter2@db:6380\nPI_JOB_IMAGE=ghcr.io/edgehero/image\n", { mode: 0o600 });
  const redact = runLogRedactor(runLogSecrets({ dir, env: { GH_TOKEN: "another-plain-secret-22", HOME: "/home/someone-long" } }));
  const key = `-----BEGIN RSA PRIVATE KEY-----\n${"QUJD".repeat(16)}\n-----END RSA PRIVATE KEY-----`;
  const lines = read(`key plain-deployment-secret-1 end\nother another-plain-secret-22\nghp_${"a1".repeat(18)}\n${key}\nimage ghcr.io/edgehero/image\nredis://user:hunter2hunter2@db:6380\nlast\n`, { redact }).lines.join("\n");
  for (const secret of ["plain-deployment-secret-1", "another-plain-secret-22", "ghp_a1", "QUJD", "hunter2hunter2"]) assert.ok(!lines.includes(secret), secret);
  assert.ok(lines.includes("image ghcr.io/edgehero/image") && lines.endsWith("last"), "what is no secret stays");
  // The secret straddles the place a long line is cut: it is gone before the cut, so no half of it is left.
  const straddling = read(`${"a".repeat(RUN_LOG_LINE_CHARS - 10)}plain-deployment-secret-1\n`, { redact }).lines[0];
  assert.ok(!straddling.includes("plain-depl"), straddling.slice(-80));
  // A key whose first line is before the window, and one whose last line was not written yet.
  assert.doesNotMatch(read(`${"QUJD".repeat(16)}\n-----END PRIVATE KEY-----\nafter\n`, { redact }).lines.join("\n"), /QUJD/);
  assert.doesNotMatch(read(`before\n-----BEGIN PRIVATE KEY-----\n${"QUJD".repeat(16)}\n`, { redact }).lines.join("\n"), /QUJD/);
});

test("what is taken out is read of the deployment's file as it is then, by any spelling, and a file that cannot be read shows no log", () => {
  const dir = tempDir("run-log-env-");
  const secrets = (text) => { writeFileSync(join(dir, ".env"), text, { mode: 0o600 }); return runLogSecrets({ dir }); };
  assert.deepEqual(runLogSecrets({ dir: join(dir, "none") }), [], "no file, nothing of it");
  const found = secrets(`# A_KEY=in-a-comment\nexport A_KEY="double quoted value"\nB_TOKEN='single-quoted' # why\r\nC_SECRET=plain-value # why\nD_PASSWORD=has#hash\nPLAIN=not-taken\nHTTPS_PROXY=http://me:proxy-password@proxy:3128\n`);
  for (const value of ["double quoted value", "single-quoted", "plain-value", "has#hash", "proxy-password"]) assert.ok(found.includes(value), value);
  assert.ok(!found.includes("not-taken") && !found.includes("in-a-comment"));
  assert.ok(secrets("A_KEY=changed-since\n").includes("changed-since"));
  assert.throws(() => runLogSecrets({ dir, readEnvFile: () => ({ bytes: null, absent: false, unreadable: "EACCES" }) }), { code: "RUN_LOG_SECRETS_UNREAD" });
});

test("only the run's own regular file is read: a link, a folder and a pipe are refused, without waiting", { timeout: 10_000 }, () => {
  const logsDir = folder({ "secret.txt": "outside" });
  symlinkSync(join(logsDir, "secret.txt"), join(logsDir, "gh-link.log"));
  mkdirSync(join(logsDir, "gh-dir.log"));
  execFileSync("mkfifo", [join(logsDir, "gh-pipe.log")]);
  for (const jobId of ["gh-link", "gh-dir", "gh-pipe"]) {
    assert.deepEqual(readRunLog({ logsDir, jobId }), { refused: true }, jobId);
    assert.deepEqual(runLogState({ logsDir, record: { jobId, host: "mini1" }, self: "mini1" }), { state: "none" }, `${jobId}: and the page offers none`);
  }
  assert.deepEqual(readRunLog({ logsDir, jobId: "gh-nothing" }), { missing: true });
  // A name that would walk out of the folder names a file in it instead, which is not there.
  writeFileSync(join(logsDir, "..", "outside.log"), "walked out");
  for (const jobId of ["../outside", "/etc/passwd", "..%2Foutside", "gh-1\u0000x"]) assert.deepEqual(readRunLog({ logsDir, jobId }), { missing: true }, jobId);
});

test("a log that grows is read to the size it had, one that shrinks or vanishes while it is read to what is left", () => {
  const logsDir = folder({ "gh-1.log": "first\nsecond\n" });
  const path = join(logsDir, "gh-1.log");
  const during = (act) => {
    let done = false;
    return { ...nodeFs, fstatSync: (fd) => { const st = nodeFs.fstatSync(fd); if (!done) { done = true; act(); } return st; } };
  };
  assert.deepEqual(readRunLog({ logsDir, jobId: "gh-1", fs: during(() => appendFileSync(path, "third\n")) }).lines, ["first", "second"]);
  assert.deepEqual(readRunLog({ logsDir, jobId: "gh-1", fs: during(() => truncateSync(path, 6)) }).lines, ["first"]);
  writeFileSync(path, "first\nsecond\n");
  assert.deepEqual(readRunLog({ logsDir, jobId: "gh-1", fs: during(() => nodeFs.unlinkSync(path)) }).lines, ["first", "second"]);
  assert.deepEqual(readRunLog({ logsDir, jobId: "gh-1" }), { missing: true });
});

test("the file is closed however the read ends", () => {
  let open = 0;
  const fs = { ...nodeFs, openSync: (...args) => { const fd = nodeFs.openSync(...args); open += 1; return fd; }, closeSync: (fd) => { open -= 1; nodeFs.closeSync(fd); }, readSync: () => { throw Object.assign(new Error("EIO"), { code: "EIO" }); } };
  assert.throws(() => read("one\n", { fs }), { code: "EIO" });
  assert.equal(open, 0);
});

test("whether a machine holds a run's log: here, here though the record is another machine's, elsewhere, none, or not read", () => {
  const logsDir = folder({ "gh-1.log": "x" });
  const of = (jobId, host, over = {}) => runLogState({ logsDir, record: { jobId, host }, self: "mini1", ...over });
  assert.deepEqual(of("gh-1", "mini1"), { state: "here" });
  assert.deepEqual(of("gh-1", "mini2"), { state: "here", elsewhere: "mini2" });
  assert.deepEqual(of("gh-2", "mini2"), { state: "elsewhere", host: "mini2" });
  assert.deepEqual(of("gh-2", "mini1"), { state: "none" });
  assert.deepEqual(of("gh-2", null), { state: "none" });
  assert.deepEqual(of("gh-2", "mini2", { self: null }), { state: "none" }, "a console that does not know its own name claims no other's");
  assert.deepEqual(of("gh-2", "mini1", { logsDir: join(logsDir, "not-a-folder") }), { state: "none" });
  assert.deepEqual(of("gh-2", "mini1", { fs: { lstatSync: () => { throw Object.assign(new Error("EACCES"), { code: "EACCES" }); } } }), { state: "unread" });
});

/** The route's context, answers recorded: the dispatcher has already held the session to an operator's. */
function asked(query, { record = { jobId: ID, host: "mini1" }, got = record === null ? { missing: true } : { record }, state = { state: "here" }, log = { lines: ["one", "two"], cut: false, more: false }, method = "GET", ...deps } = {}) {
  const said = { reads: 0, status: null, headers: null, body: null, json: null };
  const ctx = {
    req: { method }, searchParams: new URLSearchParams(query), session: { role: "operator" },
    res: { writeHead: (status, headers) => Object.assign(said, { status, headers }), end: (body) => (said.body = body) },
    json: (status, body) => Object.assign(said, { status, json: body }),
    deps: { pageDeps: { fleet: { runById: async () => { if (got instanceof Error) throw got; return got; } }, runLog: { state: () => { if (state instanceof Error) throw state; return state; }, read: () => { said.reads += 1; if (log instanceof Error) throw log; return log; } }, ...deps } },
  };
  return getRunLog(ctx).then(() => said);
}

test("the route is an operator's, changes nothing, and answers plain text no page may frame, run or keep", async () => {
  const route = ROUTES.find((r) => r.path === RUN_LOG_PATH);
  assert.deepEqual([route.method, route.auth, route.write], ["GET", "operator", false]);
  assert.equal(ROUTES.filter((r) => r.handler === getRunLog).length, 1);
  const ok = await asked(`id=${ID}`);
  assert.equal(ok.status, 200);
  assert.equal(ok.body, "one\ntwo\n");
  assert.deepEqual(ok.headers, { "content-type": "text/plain; charset=utf-8", "content-security-policy": RUN_LOG_CSP, "x-content-type-options": "nosniff", "cache-control": "no-store", "x-run-log": "whole" });
  assert.match(RUN_LOG_CSP, /^sandbox; default-src 'none';.*frame-ancestors 'none'$/);
  assert.equal((await asked(`id=${ID}`, { log: { lines: ["a"], cut: false, more: true } })).headers["x-run-log"], "tail");
  assert.equal((await asked(`id=${ID}`, { method: "HEAD" })).body, undefined);
  assert.equal((await asked(`id=${ID}`, { log: { lines: [], cut: false, more: false } })).body, "Its raw log is empty.\n");
  assert.match((await asked(`id=${ID}`, { log: { lines: [], cut: true, more: false } })).body, /longer than what is read/);
});

test("the route reads no file for a bad id, a run nobody knows, a record that could not be read or another machine's run", async () => {
  for (const query of ["", "id=", "id=gh-1&id=gh-2", "id=gh-1&path=/etc/passwd", "name=gh-1", "id=../../.env", "id=gh-1%00", "id=a/b"]) {
    const got = await asked(query);
    assert.deepEqual([got.status, got.reads], [400, 0], query);
  }
  assert.deepEqual(parseRunLogQuery(new URLSearchParams("id=gh-1%3Ar2")), { id: "gh-1:r2" });
  const refusals = [
    [{ record: null }, 404, /^no run has that id$/],
    // A record of a file that only looks like this run's: `worker.out` is no run's id.
    [{ record: { jobId: "gh-other" } }, 404, /^no run has that id$/],
    [{ got: { unreachable: true } }, 503, /record could not be read/],
    [{ got: new Error("ECONNREFUSED 10.0.0.9") }, 503, /record could not be read/],
    [{ state: { state: "elsewhere", host: "mini2" } }, 404, /^it ran on mini2: a raw log stays on the machine that wrote it$/],
    [{ state: { state: "none" } }, 404, /^This machine holds no captured log/],
    [{ state: { state: "unread" } }, 503, /could not be read/],
  ];
  for (const [over, status, words] of refusals) {
    const got = await asked(`id=${ID}`, over);
    assert.deepEqual([got.status, got.reads], [status, 0], String(words));
    assert.match(got.json.error, words);
  }
});

test("a log that vanished, is no file or could not be read is a fixed sentence, never the error's own words", async () => {
  assert.deepEqual((await asked(`id=${ID}`, { log: { missing: true } })).json, { error: RUN_LOG_WORDS.none });
  assert.equal((await asked(`id=${ID}`, { log: { refused: true } })).status, 409);
  const failed = await asked(`id=${ID}`, { log: new Error("EIO /srv/pi/logs/gh-4c2e.log: secret line") });
  assert.deepEqual([failed.status, failed.json], [503, { error: "its raw log could not be read; try again" }]);
  assert.equal((await asked(`id=${ID}`, { runLog: undefined })).status, 503);
});

test("the address is one encoded id, and nothing but the route reads a line of a log", () => {
  assert.equal(runLogHref("gh-1:r2 &x"), "/api/run-log?id=gh-1%3Ar2%20%26x");
  // The one wiring (cli.mjs) and the one caller: a page's data, the live stream, the state document, the chat and the tools
  // hold no reader of it, only whether there is one.
  const src = new URL("../src/", import.meta.url);
  const files = readdirSync(src, { recursive: true }).filter((name) => name.endsWith(".mjs") || name.endsWith(".ts")).filter((name) => statSync(new URL(name, src)).isFile());
  const holding = (re) => files.filter((name) => re.test(readFileSync(new URL(name, src), "utf8"))).sort();
  assert.deepEqual(holding(/\breadRunLog\b/), ["console/cli.mjs", "run-log.mjs"]);
  assert.deepEqual(holding(/runLog\??\.read\b/), ["console/run-log-api.mjs"]);
  assert.deepEqual(holding(/\bgetRunLog\b/), ["console/run-log-api.mjs", "console/server.mjs"]);
});
