// Outcomes in a REAL console over a LIVE Valkey (issue #1308; VALKEY_TEST_URL, required in CI): what a worker kept is what the pages
// draw, on every page the same, and the page after a change of what this machine follows shows it, though the read is kept a while.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { OUTCOME_PREFIX, makeOutcomeStore } from "@edgehero/pi-dispatch/outcome-store";
import { makeTouchStore } from "@edgehero/pi-dispatch/touch-state";
import { makeRunMirror } from "@edgehero/pi-dispatch/run-mirror";
import { runCli } from "../src/console/cli.mjs";
import { cardDocument, cardText } from "./helpers/card-structure.mjs";
import { missedRun, outcomeWorld } from "./helpers/outcome-goldens.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const VALKEY = process.env.VALKEY_TEST_URL;
if (!VALKEY && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS) throw new Error("outcomes-wired.test REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS is set");
// Database 3, where no other file keeps a run and none empties the database. Not 8, which the page renders need empty
// (helpers/console-pages-harness.mjs): the files of the suite run beside each other on one Valkey.
const databaseUrl = () => { const url = new URL(VALKEY); url.pathname = "/3"; return url.href; };
const NOW = 1_800_000_000_000, DAY = 86_400_000;
const text = (doc, id) => { const d = cardDocument(doc); return d.byId.has(id) ? cardText(String(d.within(d.byId.get(id)))).replace(/&#39;/g, "'") : ""; };

function httpTo(port) {
  return (path, { body = null, cookie = null } = {}) => new Promise((resolve, reject) => {
    const data = body === null ? null : JSON.stringify(body);
    const headers = { host: `127.0.0.1:${port}`, ...(cookie ? { cookie } : {}), ...(data === null ? {} : { "content-type": "application/json", origin: `http://127.0.0.1:${port}`, "sec-fetch-site": "same-origin", "content-length": Buffer.byteLength(data) }) };
    const req = request({ host: "127.0.0.1", port, method: data === null ? "GET" : "POST", path, headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString() }));
    });
    req.on("error", reject);
    req.end(data ?? undefined);
  });
}

test("what a worker kept is drawn the same on Outcomes, Runs, Spend, the run's page and its list, and the page after a change of the setting says what is so now", { skip: VALKEY ? false : "needs VALKEY_TEST_URL (CI sets it)", timeout: 90_000 }, async (t) => {
  const direct = makeRedisClient(databaseUrl(), {});
  const before = new Set(await direct.keys("*"));
  let stop = () => {}, running = null;
  t.after(async () => {
    stop(); await running?.catch(() => {});
    const mine = (await direct.keys("*")).filter((key) => !before.has(key) && /^(?:runs:|outcome:|touch:|skills:asks$|console:audit$)/.test(key));
    if (mine.length > 0) await direct.del(...mine);
    direct.disconnect();
  });
  const world = outcomeWorld({ now: NOW });
  // Both indexes and the touches began long before these days, so nothing here is short.
  const early = { redis: direct, now: () => NOW - 85 * DAY, retentionDays: 90 };
  await makeOutcomeStore(early).initialize();
  await makeTouchStore(early).initialize();
  const oldest = world.records.at(-1);
  await makeRunMirror(early).mirror({ ...oldest, jobId: "gh-first", kind: "local", target: "/srv/notes", endedAt: new Date(NOW - 85 * DAY).toISOString() }, "gh-first");
  const outcomes = makeOutcomeStore({ redis: direct, now: () => NOW, retentionDays: 90 }), mirror = makeRunMirror({ redis: direct, retentionDays: 90, now: () => NOW });
  for (const r of world.records) await mirror.mirror({ ...r, ...(r.triggerIndex === null ? {} : { triggerType: ["label", "comment"][r.triggerIndex] }) }, r.jobId);
  for (const o of world.outcomes) await outcomes.create(o);
  const dir = tempDir("outcomes-wired-");
  mkdirSync(join(dir, "logs"), { recursive: true });
  writeFileSync(join(dir, "triggers.json"), JSON.stringify({ version: 24, triggers: [
    { name: "Fix frontend issues", on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "frontend-fix" } },
    { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix" } },
  ] }));
  let clock = NOW;
  const env = { PATH: process.env.PATH, HOME: dir, VALKEY_URL: databaseUrl(), PI_LOGS_DIR: join(dir, "logs"), PI_TRIGGERS_FILE: join(dir, "triggers.json"), PI_CONSOLE_LISTEN: "127.0.0.1:0", PI_WORKER_NAME: "build1", PI_LOG_RETENTION_DAYS: "90", PI_DISPATCH_DEPLOYMENT_FILE: join(dir, "pointer.json") };
  const err = [], printed = [], io = { env, now: () => clock, uid: process.geteuid?.(), err: (line) => err.push(line) };
  for (const [name, role] of [["ops", "operator"], ["helper", "agent"]]) assert.equal(await runCli(["token", "add", "--name", name, "--role", role, "--deployment", dir], { ...io, out: (line) => printed.push(line) }), 0, err.join("\n"));
  const [token, agent] = printed.join("\n").match(/pdc_[A-Za-z0-9_-]+/g);
  const until = new Promise((resolve) => (stop = resolve));
  let listening;
  const up = new Promise((resolve) => (listening = resolve));
  running = runCli(["serve", "--deployment", dir], { ...io, out: () => {}, until, onListening: listening });
  const call = httpTo((await up).address().port);
  const enter = async (secret) => [].concat((await call("/login", { body: { token: secret } })).headers["set-cookie"]).map((c) => c.split(";")[0]).join("; ");
  const cookie = await enter(token);
  const page = async (path, as = cookie) => { const got = await call(path, { cookie: as }); assert.equal(got.status, 200, got.text.slice(0, 300)); return got.text; };

  const first = await page("/runs/outcomes?days=30"), numbers = text(first, "p-woc-table");
  assert.match(numbers, /Merged\s+\d+ /);
  const merged = /Merged\s+(\d+)/.exec(numbers)[1];
  assert.ok(Number(merged) > 20, numbers);
  assert.match(text(await page("/runs/outcomes?days=30&by=trigger"), "p-woc-table"), /Fix frontend issues/, "an automation by the name the file gives it now");
  // The same count on Spend and on the automation's own part of it.
  assert.match(text(await page("/spend?range=30d"), "p-ws-tiles") || await page("/spend?range=30d"), new RegExp(`href="/runs/outcomes\\?days=30">${merged}</a>|Merged, 30 days ${merged}`));
  const week = /Merged\s+(\d+)/.exec(text(await page("/runs/outcomes"), "p-woc-table"))[1];
  assert.match(text(await page("/runs"), "p-wrsn-out"), new RegExp(`Merged ${week},`));
  const own = /Merged\s+(\d+)/.exec(text(await page("/runs/outcomes?days=30&trigger=rule:0"), "p-woc-table"))[1];
  assert.match(text(await page("/automation/triggers/1"), "p-wa1c-did"), new RegExp(`Last 30 days.* ${own} merged\\b.*Merged ${own}\\b`));
  // One run that changed nothing: its own page, and its row in the list.
  const quiet = world.outcomes.find((o) => o.change === "none" && world.records.find((r) => r.jobId === o.runId).outcome === "completed" && world.records.find((r) => r.jobId === o.runId).reason === undefined).runId;
  assert.match(text(await page(`/run?id=${quiet}`), "p-wr-outcome"), /Completed, no change/);
  assert.match(await page("/runs"), /Completed, no change/);
  assert.doesNotMatch(await page("/runs/outcomes?by=repository", await enter(agent)), /acme\//, "an agent's page names no repository");
  // The same numbers for a dashboard (issue #1312), off the same store and the same triggers file.
  const json = await call("/api/outcomes?range=30", { cookie: await enter(agent) }), dash = JSON.parse(json.text);
  assert.deepEqual([json.status, dash.state, String(dash.totals.merged.n)], [200, "ready", merged]);
  assert.deepEqual(dash.byAutomation.filter((g) => g.row === 1).map((g) => g.kind), ["label"], "its row and kind, as the file has it now");
  assert.doesNotMatch(json.text, /acme|Fix frontend issues/);

  // This machine's own setting, as its Confirm writes it: the next page says it, with no wait for what is kept, and the numbers stand.
  const setting = async (line) => { writeFileSync(join(dir, ".env"), `${line}\n`, { mode: 0o600 }); return page("/runs/outcomes?days=30"); };
  const off = await setting("PI_OUTCOMES=0");
  assert.match(text(off, "p-woc-missed"), /This console's own machine does not follow its runs/);
  assert.equal(/Merged\s+(\d+)/.exec(text(off, "p-woc-table"))[1], merged, "what was followed is still counted");
  // The form, posted with exactly the fields it draws, is one its action takes.
  const form = /<form\b[^>]*data-action="host-env-set"[^]*?<\/form>/.exec(off)[0], body = {};
  for (const [tag] of form.matchAll(/<input\b[^>]*>/g)) body[/\sname="([^"]*)"/.exec(tag)[1]] = /\svalue="([^"]*)"/.exec(tag)[1];
  // An option with no value of its own sends its words, as a browser does.
  for (const [, name, inner] of form.matchAll(/<select\b[^>]*\sname="([^"]*)"[^>]*>([^]*?)<\/select>/g)) {
    const [, attrs, words] = [...inner.matchAll(/<option\b([^>]*)>([^<]*)/g)].find((m, i, all) => /\bselected\b/.test(m[1]) || !all.some((o) => /\bselected\b/.test(o[1])));
    body[name] = /value="([^"]*)"/.exec(attrs)?.[1] ?? words;
  }
  assert.deepEqual(body, { key: "PI_OUTCOMES", host: "build1", value: "1", restart: "drained" });
  const preview = await call("/api/act/host-env-set/preview", { cookie, body });
  // Every field is taken; what is missing here is the machine itself, whose worker would answer.
  assert.deepEqual([preview.status, JSON.parse(preview.text).error], [409, "No worker on build1 is running now, so nothing there can answer. Nothing was asked."]);
  const on = await setting("PI_OUTCOMES=1");
  assert.doesNotMatch(on, /own machine does not follow its runs/);

  // A name changed on the page is on the next one, though the read is kept; and a row deleted takes its runs' name with it, never the
  // next row's: the names are of the same reading of the file as the numbers they stand beside.
  const byTrigger = async () => text(await page("/runs/outcomes?days=90&by=trigger"), "p-woc-table");
  const confirm = async (action, fields) => {
    const pageDigest = /name="pageDigest"[^>]*value="([^"]*)"/.exec(await page("/automation/triggers/1"))[1];
    const asked = await call(`/api/act/${action}/preview`, { cookie, body: { ...fields, pageDigest } });
    assert.equal(asked.status, 200, asked.text);
    const done = await call(`/api/act/${action}/confirm`, { cookie, body: { ticket: JSON.parse(asked.text).ticket } });
    assert.equal(done.status, 200, done.text);
  };
  const countOf = (words, name) => new RegExp(`${name}\\s+(\\d+)`).exec(words)?.[1];
  const named = await byTrigger();
  await confirm("trigger-name", { index: 0, name: "Fix the pages" });
  const renamed = await byTrigger();
  assert.doesNotMatch(renamed, /Fix frontend issues/);
  assert.equal(countOf(renamed, "Fix the pages"), countOf(named, "Fix frontend issues"));
  // The file changed by hand, which no Confirm tells of: read again at once, for a page names an automation from the file as it is.
  const file = join(dir, "triggers.json"), held = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify({ ...held, triggers: [{ ...held.triggers[1], name: "By hand" }] }));
  const moved = await byTrigger();
  assert.doesNotMatch(moved, /Fix the pages/);
  // The first row is another automation now, so no run of the one that stood there is given its name, and row 2 is gone.
  assert.deepEqual([countOf(moved, "By hand"), countOf(moved, "no automation on record")], [undefined, String(Number(countOf(renamed, "fix \\(Trigger 2\\)")) + Number(countOf(renamed, "Fix the pages")))]);
  writeFileSync(file, JSON.stringify(held));
  assert.equal(await byTrigger(), renamed);

  // A read that failed is kept for a short while, not as long as an answer: Valkey is asked again after it.
  const index = `${OUTCOME_PREFIX}:index`, aside = `${index}:aside`;
  await direct.rename(index, aside);
  await direct.set(index, "not an index");
  clock += 30_001;
  const unread = async () => /could not be read now/.test(text(await page("/runs/outcomes?days=30"), "p-woc-held"));
  assert.equal(await unread(), true);
  await direct.del(index);
  await direct.rename(aside, index);
  assert.equal(await unread(), true, "one look, not one a load");
  clock += 5_001;
  assert.equal(await unread(), false);

  // A run nobody followed, seen once the kept read is over: every count is at least what it says.
  const missed = missedRun(1, { target: "acme/web#990" }, NOW);
  await mirror.mirror(missed, missed.jobId);
  clock += 30_001;
  const short = await page("/runs/outcomes?days=90");
  assert.match(text(short, "p-woc-missed"), /1 run was not followed/);
  assert.match(text(short, "p-woc-table"), /Merged\s+≥\d+/);
  assert.deepEqual(err.filter((line) => /unexpected failure|TypeError/.test(line)), []);
});
