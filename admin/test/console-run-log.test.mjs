import { test } from "node:test";
import assert from "node:assert/strict";
import nodeFs, { appendFileSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { ROUTES } from "../src/console/server.mjs";
import { RUN_LOG_CSP, getRunLog, parseRunLogQuery } from "../src/console/run-log-api.mjs";
import { RUN_LOG_LINES, RUN_LOG_PATH, RUN_LOG_WORDS, runLogExtent, runLogHref, runLogSaid } from "../src/console/run-log-words.mjs";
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
  assert.deepEqual(read("one\n\ntwo\n   \nthree\n"), { lines: ["one", "two", "three"], cut: false, more: false, blanked: false, shortened: false });
  const many = Array.from({ length: RUN_LOG_LINES + 5 }, (_, i) => `line ${i}`);
  const got = read(`${many.join("\n")}\n`);
  assert.deepEqual([got.lines.length, got.lines[0], got.lines.at(-1), got.cut, got.more], [RUN_LOG_LINES, "line 5", `line ${RUN_LOG_LINES + 4}`, false, true]);
  assert.deepEqual(read(""), { lines: [], cut: false, more: false, blanked: false, shortened: false });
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
  assert.deepEqual(read("z".repeat(RUN_LOG_TAIL_BYTES + 10)), { lines: [], cut: true, more: false, blanked: false, shortened: false });
});

test("no control, terminal escape or text-direction character passes, and markup stays the text it is", () => {
  const [line] = read("\u001b[31mred\u001b[0m\u001b]0;title\u0007 \u0000\r\u009b2J \u202Eevil\u202C \u2066x\u2069 <img src=x onerror=alert(1)>\n").lines;
  assert.doesNotMatch(line, /[\u0000-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]/);
  assert.ok(line.includes("<img src=x onerror=alert(1)>"));
});

test("a secret goes before a line is cut: this deployment's values, the token shapes, a URL's password and a private key's block", () => {
  const dir = tempDir("run-log-env-");
  writeFileSync(join(dir, ".env"), "ANTHROPIC_API_KEY=plain-deployment-secret-1\nVALKEY_URL=redis://user:hunter2hunter2@db:6380\nPI_JOB_IMAGE=ghcr.io/edgehero/image\n", { mode: 0o600 });
  const redact = runLogRedactor(runLogSecrets({ dir, env: { GH_TOKEN: "another-plain-secret-22", HOME: "/home/someone-long" } }).values);
  const key = `-----BEGIN RSA PRIVATE KEY-----\n${"QUJD".repeat(16)}\n-----END RSA PRIVATE KEY-----`;
  const lines = read(`key plain-deployment-secret-1 end\nother another-plain-secret-22\nghp_${"a1".repeat(18)}\n${key}\nimage ghcr.io/edgehero/image\nredis://user:hunter2hunter2@db:6380\nlast\n`, { redact }).lines.join("\n");
  for (const secret of ["plain-deployment-secret-1", "another-plain-secret-22", "ghp_a1", "QUJD", "hunter2hunter2"]) assert.ok(!lines.includes(secret), secret);
  assert.ok(lines.includes("image ghcr.io/edgehero/image") && lines.endsWith("last"), "what is no secret stays");
  // The secret straddles the place a long line is cut: it is gone before the cut, so no half of it is left.
  const straddling = read(`${"a".repeat(RUN_LOG_LINE_CHARS - 10)}plain-deployment-secret-1\n`, { redact }).lines[0];
  assert.ok(!straddling.includes("plain-depl"), straddling.slice(-80));
});

/** A key's lines as a tool prints them: whole lines of 64 characters, then a shorter one. */
const KEY_BODY = `${`${"QUJD".repeat(16)}\n`.repeat(6)}QUJDRA==\n`;
const BEGIN = "-----BEGIN PRIVATE KEY-----", END = "-----END PRIVATE KEY-----";
/** `text` at the end of a log longer than what is read of one, so the read begins inside it. */
const late = (text, over = {}) => read(`${"x".repeat(RUN_LOG_TAIL_BYTES)}\n${text}`, over);

test("a private key that is cut goes whole at either end of the read, as it stands and in one line of JSON", () => {
  const redact = runLogRedactor([]);
  // Its start was not read: whole lines and the last one, or the last one alone.
  for (const body of [KEY_BODY, "QUJDRA==\n", KEY_BODY.replaceAll("\n", "\r\n"), KEY_BODY.replaceAll(/^/gm, "  ").trimEnd().concat("\n")]) {
    const { lines, cut } = late(`${body}${END}\nafter\n`, { redact });
    assert.equal(cut, true);
    assert.doesNotMatch(lines.join("\n"), /QUJD|PRIVATE KEY/, JSON.stringify(body.slice(0, 20)));
    assert.equal(lines.at(-1), "after");
  }
  // Its end was not written yet, wherever the writer stands: after its first line, in a line, after a few characters.
  for (const body of [`${KEY_BODY}`, KEY_BODY.slice(0, 200), KEY_BODY.slice(0, 64), "QUJ", "QUJ\n", ""]) for (const from of [read, late]) {
    const { lines } = from(`before\n${BEGIN}\n${body}`, { redact });
    assert.doesNotMatch(lines.join("\n"), /QUJ|PRIVATE KEY/, JSON.stringify(body.slice(-20)));
    assert.equal(lines[0], "before");
  }
  const json = (text) => JSON.stringify({ key: text });
  for (const text of [json(`${BEGIN}\n${KEY_BODY}${END}\n`), json(`${BEGIN}\n${KEY_BODY}`), json(`${BEGIN}\n${KEY_BODY}`).slice(0, 150)]) assert.doesNotMatch(read(`${text}\n`, { redact }).lines.join("\n"), /QUJD|PRIVATE KEY/, text.slice(-30));
  // A log that goes on after a key nothing ended: the key goes, and the rest is still there.
  const went = read(`${BEGIN}\n${KEY_BODY}npm test\n12 passed\n`, { redact });
  assert.deepEqual([went.lines.slice(-2), went.lines.join("\n").includes("QUJD")], [["npm test", "12 passed"], false]);
});

test("the end of a key without its beginning goes in a log read from its first byte too: what `tail` of a key's file prints", () => {
  const redact = runLogRedactor([]);
  const long = "QUJD".repeat(16);
  for (const eol of ["\n", "\r\n"]) for (const tail of [`${long}${eol}${long}${eol}${long}${eol}`, `${long}${eol}${long}${eol}QUJDRA==${eol}`, `${long}${eol}`, `  ${long}${eol}  QUJDRA==${eol}`]) {
    const got = read(`$ tail -4 id_rsa${eol}${tail}${END}${eol}after${eol}`, { redact });
    assert.equal(got.cut, false);
    assert.doesNotMatch(got.lines.join("\n"), /QUJD|PRIVATE KEY/, JSON.stringify(tail.slice(-20)));
    assert.deepEqual([got.lines[0].trimEnd(), got.lines.at(-1).trimEnd(), runLogExtent(got)], ["$ tail -4 id_rsa", "after", "altered"]);
  }
  assert.doesNotMatch(read(`${JSON.stringify({ out: `${long}\n${long}\nQUJDRA==\n${END}\n` })}\n`, { redact }).lines.join("\n"), /QUJD/, "in one line of JSON");
  // A second one, after a key that stood there whole.
  assert.doesNotMatch(read(`${BEGIN}\n${KEY_BODY}${END}\nand again\n${KEY_BODY}${END}\n`, { redact }).lines.join("\n"), /QUJD/);
  // Only what stands right before that END: a sum of a commit further up is no part of a key, in either read.
  const sum = `commit ${"0123456789".repeat(4)}\nand then a word\n`;
  for (const from of [read, late]) assert.equal(from(`${sum}found ${END}\nafter\n`, { redact }).lines.join("\n"), `${sum}found [redacted]\nafter`);
  const inJson = JSON.stringify({ out: `${sum}found ${END}\nafter` });
  assert.equal(read(`${inJson}\n`, { redact }).lines.join("\n"), inJson.replace(END, "[redacted]"), "nor in one line of JSON");
});

test("the words around a key alone take nothing else away, and what was taken is never called all of it", () => {
  const redact = runLogRedactor([]);
  const said = (text, over) => { const got = read(text, { redact, ...over }); return [got.lines.join("\n"), runLogExtent(got), runLogSaid(got)]; };
  const story = "one thing after another\ntests/keys/app.pem holds it\n0123456789abcdef is a short sum\n";
  const altered = "From its first line, but not every character. What looks like a secret reads [redacted].";
  assert.deepEqual(said(`${story}grep found ${END}\n${story}`), [`${story}grep found [redacted]\n${story.trimEnd()}`, "altered", altered], "an END with nothing before it");
  assert.deepEqual(said(`grep found ${BEGIN} in a file\n${story}`), [`grep found [redacted] in a file\n${story.trimEnd()}`, "altered", altered], "a BEGIN nothing ends");
  // A log read from its first byte lacks no beginning, so what stands before an END there is no key's end.
  assert.deepEqual(said(`${story}done\n${END}\nnext\n`)[0], `${story}done\n[redacted]\nnext`);
  const cut = late(`${story}grep found ${END}\n${story}`, { redact });
  assert.deepEqual([cut.lines.join("\n"), runLogExtent(cut)], [`${story}grep found [redacted]\n${story.trimEnd()}`, "tail"], "nor in a read that began past the file's start");
  // A BEGIN and an END a whole log apart are not one key.
  const apart = read(`${BEGIN}\n${story.repeat(600)}${END}\nlast\n`, { redact, lines: 5_000 });
  assert.ok(apart.lines.length > 1_800 && apart.lines.includes("tests/keys/app.pem holds it"));
  assert.deepEqual(said(story), [story.trimEnd(), "whole", "All of it."]);
  const long = read(`${"a b ".repeat(2_000)}\n`, { redact });
  assert.deepEqual([runLogExtent(long), runLogSaid(long)], ["altered", "From its first line, but not every character. A long line is cut, and says so."]);
});

test("no log makes the console wait: the whole read of 256 KB of any worst case takes a moment", () => {
  const redact = runLogRedactor(["a-deployment-secret-value", "another-secret-value"]);
  const line = "QUJD".repeat(16);
  for (const unit of ["a.", "a-", "a", "sk-", "authorization:", "authorization: ", "bearer ", " ", "\t", "://", "a://u", "@", "-----BEGIN ", BEGIN, `${BEGIN}\n`, END, `${END}\n`, `${BEGIN}\n${line}\n`, `${line}\n${END}\n`, `${line}\n`, `${line.slice(0, 39)}\n`, "a\n", "\n", "\\n", "\\", "a.\n", "sk-\n", "\u001b[", "[redacted]"]) for (const [head, tail] of [["", ""], ["", " x"], [`${BEGIN}\n`, " x"], ["", `\n${END}`]]) {
    const text = `${head}${unit.repeat(Math.ceil((RUN_LOG_TAIL_BYTES - 200) / unit.length))}${tail}`.slice(-RUN_LOG_TAIL_BYTES);
    for (const whole of [text, `${"x".repeat(RUN_LOG_TAIL_BYTES)}\n${text.slice(100)}`]) {
      const logsDir = folder({ [`${ID}.log`]: whole });
      const began = performance.now();
      readRunLog({ logsDir, jobId: ID, redact });
      const took = performance.now() - began;
      // Some 10 ms each; one long line of `a.` took 19 seconds, and held up every other page meanwhile.
      assert.ok(took < 1_500, `${JSON.stringify([head, unit, tail])}: ${Math.round(took)} ms`);
    }
  }
});

test("what is taken out is read of the deployment's file as it is then, by any spelling, and a file that cannot be read shows no log", () => {
  const dir = tempDir("run-log-env-");
  const secrets = (text) => { writeFileSync(join(dir, ".env"), text, { mode: 0o600 }); const { values, known } = runLogSecrets({ dir }); assert.equal(known, true); return values; };
  assert.deepEqual(runLogSecrets({ dir: join(dir, "none") }), { values: [], known: false }, "no file, nothing of it, and it says so");
  assert.deepEqual(runLogSecrets({ dir: join(dir, "none"), env: { A_KEY: "of-the-environment" } }), { values: ["of-the-environment"], known: false });
  const found = secrets(`# A_KEY=in-a-comment\nexport A_KEY="double quoted value"\nB_TOKEN='single-quoted' # why\r\nC_SECRET=plain-value # why\nD_PASSWORD=has#hash\nPLAIN=not-taken\nHTTPS_PROXY=http://me:proxy-password@proxy:3128\n`);
  for (const value of ["double quoted value", "single-quoted", "plain-value", "has#hash", "proxy-password"]) assert.ok(found.includes(value), value);
  assert.ok(!found.includes("not-taken") && !found.includes("in-a-comment"));
  assert.ok(secrets("A_KEY=changed-since\n").includes("changed-since"));
  // What the deployment hands its jobs, whatever it is called, and a password under a short name.
  const handed = secrets("PI_FORWARD_ENV=STAGING_LOGIN\nSTAGING_LOGIN=bob-the-builder\nDB_PWD=pwd-of-the-db\nOTHER=stays-as-it-is\n");
  assert.deepEqual(["bob-the-builder", "pwd-of-the-db", "stays-as-it-is"].map((value) => handed.includes(value)), [true, true, false]);
  // A value of several lines is looked for line by line, however it is written; a quote nothing closes takes no other line.
  for (const text of ['APP_KEY="first-line-of-it\nsecond-line-of-it\nlast-line-of-it"\nPLAIN=not-taken\n', 'APP_KEY="first-line-of-it\\nsecond-line-of-it\\nlast-line-of-it"\nPLAIN=not-taken\n']) {
    const several = secrets(text);
    for (const value of ["first-line-of-it", "second-line-of-it", "last-line-of-it"]) assert.ok(several.includes(value), `${text}: ${value}`);
    assert.ok(!several.includes("not-taken"));
  }
  assert.ok(!secrets("A_KEY='open\nPLAIN=not-taken\n").some((value) => value.includes("not-taken")));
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
  assert.deepEqual(ok.headers, { "content-type": "text/plain; charset=utf-8", "content-security-policy": RUN_LOG_CSP, "x-content-type-options": "nosniff", "cache-control": "no-store", "x-run-log": "whole", "x-run-log-said": "All of it." });
  assert.match(RUN_LOG_CSP, /^sandbox; default-src 'none';.*frame-ancestors 'none'$/);
  assert.equal((await asked(`id=${ID}`, { log: { lines: ["a"], cut: false, more: true } })).headers["x-run-log"], "tail");
  const altered = await asked(`id=${ID}`, { log: { lines: ["a [redacted]"], cut: false, more: false, blanked: true } });
  assert.deepEqual([altered.headers["x-run-log"], altered.headers["x-run-log-said"]], ["altered", "From its first line, but not every character. What looks like a secret reads [redacted]."]);
  // No settings file was there: the log is shown, and what is not known stands in it, for a reader with no script too.
  const unknown = await asked(`id=${ID}`, { log: { lines: ["one"], cut: false, more: false, keysKnown: false } });
  assert.equal(unknown.body, `[${RUN_LOG_WORDS.keysUnknown}]\n\none\n`);
  assert.equal(unknown.headers["x-run-log-said"], `All of it. ${RUN_LOG_WORDS.keysUnknown}`);
  assert.match(RUN_LOG_WORDS.keysUnknown, /no settings file \(\.env\).*does not know the deployment's keys: they may stand in this log/);
  // eslint-disable-next-line no-control-regex
  for (const said of [altered, unknown].map((got) => got.headers["x-run-log-said"])) assert.match(said, /^[\x20-\x7e]+$/, "a header holds it");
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
