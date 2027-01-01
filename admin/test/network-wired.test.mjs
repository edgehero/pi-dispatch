// Fleet > Network in a REAL console over a LIVE Valkey (issue #1416; VALKEY_TEST_URL, required in CI): what a worker's own store wrote is
// what the page draws, every form it draws is posted with exactly the fields it draws, a Confirm shows on the next page of this console
// and of another, and what a job typed is on no page, in no document and in no address of anyone but an operator.
import { ROOMS, faults } from "./helpers/ask-rules.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { requestKeyOf } from "@edgehero/pi-dispatch/request-address";
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { makeRefusalStore, reachedKeyFor } from "@edgehero/pi-dispatch/egress-refusals";
import { makeHostRegistry } from "@edgehero/pi-dispatch/host-registry";
import { askerRunDigest } from "@edgehero/pi-dispatch/pickup-file-gates";
import { makeQuestionStore } from "@edgehero/pi-dispatch/question-record";
import { makeRunMirror } from "@edgehero/pi-dispatch/run-mirror";
import { automationMark } from "@edgehero/pi-dispatch/trigger-identity";
import { parseTriggers } from "@edgehero/pi-dispatch/triggers";
import { runCli } from "../src/console/cli.mjs";
import { makeTodoSite } from "../src/console/todo-site-actions.mjs";
import { makeEgressActions } from "../src/console/egress-actions.mjs";
import { todoClosedSites } from "../src/console/todo-part.mjs";
import { openedOn } from "../src/egress-view.mjs";
import { createFleetReader } from "../src/read-model.mjs";
import { cardDocument, cardText } from "./helpers/card-structure.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const VALKEY = process.env.VALKEY_TEST_URL;
if (!VALKEY && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS) throw new Error("network-wired.test REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS is set");
// Database 2, where no other file empties the database or takes every key of a queue: the files of the suite run beside each other on one
// Valkey, and on another database one of those took this one's run away while it read it ("Run not found"). The test at the end holds them
// all to it.
const DATABASE = 2;
const databaseUrl = () => { const url = new URL(VALKEY); url.pathname = `/${DATABASE}`; return url.href; };
const MIN = 60_000;
// A week of its own each run: the refusals are kept by day, and a run that was cut off leaves its days behind.
const NOW = 1_800_000_000_000 + randomInt(1, 400) * 8 * 1440 * MIN;
const text = (html, id) => { const d = cardDocument(html); return d.byId.has(id) ? cardText(String(d.within(d.byId.get(id)))).replace(/&#39;/g, "'") : ""; };
const unescaped = (v) => v.replace(/&#39;/g, "'").replace(/&quot;/g, "\"").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
/** Every form of `action` on `html`, as the body a browser's script posts: its fields and no other, typed as the page says. */
const formsOf = (html, action) => [...html.matchAll(new RegExp(`<form\\b[^>]*data-action="${action}"[^]*?</form>`, "g"))].map(([form]) => Object.fromEntries([...form.matchAll(/<input\b[^>]*>/g)].map(([tag]) => {
  const value = unescaped(/\svalue="([^"]*)"/.exec(tag)?.[1] ?? "");
  return [/\sname="([^"]*)"/.exec(tag)[1], / data-type="int"/.test(tag) ? Number(value) : / data-type="json"/.test(tag) ? JSON.parse(value) : value];
})));

function httpTo(port) {
  return (path, { body = null, cookie = null, headers: extra = {} } = {}) => new Promise((resolve, reject) => {
    const data = body === null ? null : JSON.stringify(body);
    const headers = { ...extra, host: `127.0.0.1:${port}`, ...(cookie ? { cookie } : {}), ...(data === null ? {} : { "content-type": "application/json", origin: `http://127.0.0.1:${port}`, "sec-fetch-site": "same-origin", "content-length": Buffer.byteLength(data) }) };
    const req = request({ host: "127.0.0.1", port, method: data === null ? "GET" : "POST", path, headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString() }));
    });
    req.on("error", reject);
    req.end(data ?? undefined);
  });
}
const RUN = "gh-77b1", BAD = "<b>canary</b>.example.com";

/** The questions these tests asked and the repositories they are on, each world's its own: what they leave is found by them. */
const mine = new Set();
/** Deletes this file's own keys: its week's refusals, its run, its questions and the jobs that answer them. */
async function forget(direct) {
  const day = (key) => { const at = /^egress:(?:refused|reached):(\d{4}-\d\d-\d\d)$/.exec(key); return at !== null && Math.abs(Date.parse(at[1]) - NOW) < 9 * 1440 * MIN; };
  const own = [];
  for (const key of await direct.keys("*")) {
    const job = /^bull:pi-jobs:((?:gh-|console-)[^:]+)$/.exec(key)?.[1];
    const ours = (text) => [...mine].some((id) => text.includes(id));
    if (job !== undefined && ours((await direct.hget(key, "data").catch(() => null)) ?? "")) {
      own.push(key);
      for (const list of ["wait", "paused", "active"]) await direct.lrem(`bull:pi-jobs:${list}`, 0, job).catch(() => {});
    } else if (day(key) || ours(key) || key === `runs:rec:${RUN}` || key === "work:sp:web" || key === "egress:opened" || /^egress:refused:run:(?:gh-77b1|gh-2|gh-3)$/.test(key)) own.push(key);
  }
  await direct.zrem("runs:index", RUN);
  // The lists that name a question outlive its record, and a page reads 200 open ones at most: left here, they would hide the next run's.
  for (const key of ["run:question:open", "run:question:due", ...(await direct.keys("run:question:item:*"))]) for (const id of mine) await direct[(await direct.type(key)) === "zset" ? "zrem" : "srem"](key, id).catch(() => {});
  if (own.length > 0) await direct.del(...own);
}

/** Two consoles over one Valkey and the same two files, a worker's refusals, and the open question of the run that was refused. */
async function world(t, { project = {}, member = (repo) => `github:${repo}`, triggers = (entry) => [entry], packages = null } = {}) {
  const repo = `acme/net-${randomInt(1, 1e9)}`;
  mine.add(repo);
  const direct = makeRedisClient(databaseUrl(), {});
  await forget(direct);
  const stops = [], running = [];
  t.after(async () => {
    for (const stop of stops) stop();
    await Promise.allSettled(running);
    await forget(direct);
    direct.disconnect();
  });
  const dir = tempDir("network-wired-");
  mkdirSync(join(dir, "logs"), { recursive: true });
  const entry = { name: "Fix frontend issues", on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "frontend-fix", awaitInput: true, secrets: { TOKEN: "op://vault/ref" } } };
  const files = { triggers: join(dir, "triggers.json"), projects: join(dir, "projects.json") };
  writeFileSync(files.triggers, JSON.stringify({ version: 24, triggers: triggers(entry) }));
  writeFileSync(files.projects, JSON.stringify({ version: project.anySite ? 10 : 5, projects: [{ id: "web", members: [member(repo)], ...project }] }));
  writeFileSync(join(dir, "egress-allowlist.conf"), "api.anthropic.com\n");
  const env = { PATH: process.env.PATH, HOME: dir, VALKEY_URL: databaseUrl(), PI_LOGS_DIR: join(dir, "logs"), PI_TRIGGERS_FILE: files.triggers, PI_PROJECTS_FILE: files.projects, PI_CONSOLE_LISTEN: "127.0.0.1:0", PI_WORKER_NAME: "mini1", ...(packages === null ? {} : { PI_GLOBAL_PI_DIR: join(dir, "overlay") }) };
  if (packages !== null) {
    mkdirSync(join(dir, "overlay", "packages"), { recursive: true });
    writeFileSync(join(dir, "overlay", "packages", "packages.json"), JSON.stringify({ stagedAt: new Date(NOW).toISOString(), packages }));
  }

  const row = (host, over = {}) => ({ row: { host, reason: "unlisted", project: "web", automation: { mark: automationMark(entry), type: "label", flow: "frontend-fix" }, ...over }, jobId: RUN, at: NOW - MIN, first: true });
  const store = makeRefusalStore({ redis: direct, host: "mini1" });
  await store.record({ rows: [row("registry.yarnpkg.com"), row(BAD), row("[redacted].evil.example", { hidden: true })], untied: 2, held: 0 }, NOW);
  for (const jobId of ["gh-2", "gh-3"]) await store.record({ rows: [{ ...row("registry.yarnpkg.com"), jobId }], untied: 0, held: 0 }, NOW);

  // The run that was refused there, which asked to reach one of them and waits for an answer.
  const ran = { jobId: RUN, kind: "github", target: `${repo}#7`, project: "web", flow: "frontend-fix", triggerIndex: 0, triggerType: "label", outcome: "completed", reason: "awaiting-input", provider: "anthropic", model: "claude-sonnet-5-5", startedAt: new Date(NOW - 9 * MIN).toISOString(), endedAt: new Date(NOW - MIN).toISOString(), costUsd: 0.4 };
  const matched = { index: 0, type: "label", label: "pi" };
  const askerRun = askerRunDigest(parseTriggers(readFileSync(files.triggers, "utf8"), files.triggers)[0]);
  const ask = (hosts, { at = NOW - MIN, runId = RUN, number = 7, over = {} } = {}) => makeQuestionStore({ redis: direct, now: () => at }).publish({
    kind: "github", repo, target: { type: "issue", number }, flow: "frontend-fix", key: "registry", cue: "input", options: "free-text", mode: "fresh", runId, at, text: "May I reach the package registry?",
    request: { egressHosts: hosts }, triggerIndex: 0, asker: { flow: entry.run.flow, matched, run: askerRun },
    continueJob: { kind: "github", repo, flow: "frontend-fix", target: { type: "issue", number, title: "", body: "" }, awaitInput: true, trigger: { event: "issues", action: "labeled", deliveryId: `d-${runId}`, matched } }, queue: "pi-jobs", ...over,
  });
  const asked = await ask(["registry.yarnpkg.com"]);
  assert.equal(asked.refused, undefined, JSON.stringify(asked));
  mine.add(asked.record.id);
  // The mirror answers false where its write did not land, and a page would then say, truly, that there is no such run.
  const kept = await makeRunMirror({ redis: direct, retentionDays: 90, now: () => NOW, timeoutMs: 30_000 }).mirror({ ...ran, question: { id: asked.record.id, generation: 1, role: "ask", mode: "fresh", cue: "input" } }, RUN);
  assert.equal(kept, true, "the run is written");

  // A folder runs one console: the second is another machine's, over the same Valkey and the same two files.
  const err = [];
  let clock = NOW;
  const start = async (folder) => {
    const printed = [], io = { env: { ...env, HOME: folder, PI_LOGS_DIR: join(folder, "logs") }, now: () => clock, uid: process.geteuid?.(), err: (line) => err.push(line) };
    for (const [name, role] of [["ops", "operator"], ["watcher", "viewer"], ["helper", "agent"]]) assert.equal(await runCli(["token", "add", "--name", name, "--role", role, "--deployment", folder], { ...io, out: (line) => printed.push(line) }), 0, err.join("\n"));
    const tokens = printed.join("\n").match(/pdc_[A-Za-z0-9_-]+/g);
    let listening;
    const up = new Promise((resolve) => (listening = resolve));
    mkdirSync(join(folder, "logs"), { recursive: true });
    const served = runCli(["serve", "--deployment", folder], { ...io, out: () => {}, until: new Promise((resolve) => stops.push(resolve)), onListening: listening });
    running.push(served);
    const call = httpTo((await Promise.race([up, served.then((code) => assert.fail(`the console ended (${code}): ${err.join("\n")}`))])).address().port);
    const cookies = [];
    for (const secret of tokens) cookies.push([].concat((await call("/login", { body: { token: secret } })).headers["set-cookie"]).map((c) => c.split(";")[0]).join("; "));
    return { call, cookies, page: async (path, who = 0) => { const got = await call(path, { cookie: cookies[who] }); assert.equal(got.status, 200, `${path}: ${got.text.slice(0, 300)}`); return got.text; } };
  };
  const one = await start(dir), two = await start(tempDir("network-wired-two-"));
  const both = async (action, body) => {
    const preview = await one.call(`/api/act/${action}/preview`, { cookie: one.cookies[0], body });
    if (preview.status !== 200) return { preview };
    return { preview, confirm: await one.call(`/api/act/${action}/confirm`, { cookie: one.cookies[0], body: { ticket: JSON.parse(preview.text).ticket } }) };
  };
  return { direct, dir, repo, entry, files, asked, ask, err, one, two, both, wait: (ms) => { clock += ms; } };
}

test("what a worker's store wrote is on the page, each form it draws is one its action takes, and a Confirm shows on the next page of either console", { skip: VALKEY ? false : "needs VALKEY_TEST_URL (CI sets it)", timeout: 90_000 }, async (t) => {
  const { repo, direct, dir, entry, files, asked, err, one, two, both, wait } = await world(t);
  const first = await one.page("/fleet/network");
  const refused = text(first, "p-wnc-all");
  assert.match(refused, /7 requests to at least 3 hosts, on 1 machine/, refused);
  assert.match(refused, /registry\.yarnpkg\.com on no list Fix frontend issues web on mini1 Refused 3 Runs 3 Last 1m 0?s? ?ago/, refused);
  assert.match(refused, /2 more requests could not be tied to one run/);
  assert.ok(first.includes("&lt;b&gt;canary&lt;/b&gt;.example.com") && !first.includes(BAD), "what a job typed is text");
  assert.match(text(first, "p-wnc-suggest"), /Allow registry\.yarnpkg\.com for Fix frontend issues/);
  assert.match(text(first, "p-wnc-states"), /No machine runs now/);
  assert.match(text(first, "p-wnc-listall"), /Everyone Allows api\.anthropic\.com/, "everyone's lists are this console's own folder's");
  assert.match(text(await one.page(`/run?id=${RUN}`), "p-wr-hosts"), /Hosts it was refused 3 .*registry\.yarnpkg\.com on no list/);

  // The read behind the pages gives nobody else one either, so no page has to leave it out.
  const reader = createFleetReader({ valkeyUrl: databaseUrl(), logsDir: join(dir, "logs"), triggersPath: files.triggers, projectsFile: files.projects, deploymentDir: dir }, { readOnly: true, nowFn: () => NOW });
  try {
    assert.equal((await reader.runRefusals(RUN, "operator")).rows.length, 3);
    for (const role of ["viewer", "agent", undefined]) {
      assert.deepEqual(await reader.runRefusals(RUN, role), { count: 3 }, String(role));
      assert.doesNotMatch(JSON.stringify(await reader.refusedHosts(role)), /yarnpkg|canary|evil\.example|api\.anthropic/, String(role));
    }
  } finally { await reader.dispose(); }

  // Nobody else reads a host, whichever page or document it is; no address holds one for anyone.
  const others = async (when) => {
    // What an agent may read at all is its own document: the numbers, and it does answer.
    for (const at of [one, two]) assert.equal(JSON.parse((await at.call("/api/state", { cookie: at.cookies[2] })).text).refusedHosts.requests, 7, when);
    for (const at of [one, two]) for (const who of [1, 2]) for (const path of paths) {
      const got = await at.call(path, { cookie: at.cookies[who] });
      if (who === 1) assert.equal(got.status, path === "/settings/audit" ? 403 : 200, path);
      assert.doesNotMatch(got.text, /yarnpkg|canary|evil\.example|api\.anthropic\.com/, `${path} as ${["", "a viewer", "an agent"][who]}, ${when}`);
    }
  };
  const paths = ["/", "/tasks", "/runs", "/fleet/network", "/fleet/network?by=project", `/run?id=${RUN}`, "/fleet", "/api/state", "/projects/web", "/automation/triggers/1/edit", "/settings/audit", "/api/run?id=" + RUN];
  await others("before a change");
  assert.match(text(await one.page("/fleet/network", 1), "p-wnc-all"), /refused 7 requests to at least 3 hosts/);
  assert.match(text(await one.page(`/run?id=${RUN}`, 1), "p-wr-hosts"), /refused 3 hosts to this run/);
  for (const path of paths.slice(0, 7)) for (const [, href] of (await one.page(path)).matchAll(/href="([^"]*)"/g)) assert.doesNotMatch(decodeURIComponent(href), /yarnpkg|canary|evil/, href);

  // Every form the page and the lists it opens draw is taken as it is drawn: a 400 is a form that left a field out.
  const pages = [first, await one.page("/fleet/network?list=project-web"), await one.page("/fleet/network?list=automation-0"), await one.page("/automation/triggers/1/edit")];
  let posted = 0;
  for (const action of ["egress-allow", "egress-block", "egress-remove"]) for (const html of pages) for (const drawn of formsOf(html, action)) {
    const body = drawn.names === "" ? { ...drawn, names: "typed.example.com" } : drawn;
    const got = await one.call(`/api/act/${action}/preview`, { cookie: one.cookies[0], body });
    // Everyone's lists are a machine's to change, and none runs here.
    if (body.level === "everyone") assert.match(got.text, /No machine runs now/, JSON.stringify(body)); else assert.equal(got.status, 200, `${JSON.stringify(body)}: ${got.text}`);
    posted += 1;
  }
  assert.ok(posted >= 14, String(posted));

  // What Allow opens under its line (issue #1875): the short preview, with the project picked. Its words are the stored page's (`network-allow`).
  const line = formsOf(first.slice(first.indexOf('<section id="p-wnc-ref"')), "egress-allow").find((b) => b.levels !== undefined && b.names === "registry.yarnpkg.com");
  assert.deepEqual({ ...line, pageDigest: null }, { level: "project", levels: "project automation everyone", project: "web", index: 0, pageDigest: null, run: "gh-3", names: "registry.yarnpkg.com" });
  const opened = await one.call("/api/act/egress-allow/preview", { cookie: one.cookies[0], body: line });
  assert.equal(opened.status, 200, opened.text);
  const allowFile = new URL("./fixtures/console/network-allow-preview.json", import.meta.url), allowHtml = JSON.parse(opened.text).html.replaceAll(repo, "acme/web").replaceAll(repo.split("/")[1], "web");
  if (process.env.UPDATE_CONSOLE_FIXTURES === "1") writeFileSync(allowFile, `${JSON.stringify({ html: allowHtml }, null, 2)}\n`);
  assert.equal(JSON.parse(readFileSync(allowFile, "utf8")).html, allowHtml, "run with UPDATE_CONSOLE_FIXTURES=1, then draw the goldens again");

  // Allowed from its row: the next page of this console and of the other show the list, and the suggestion is gone.
  const allow = formsOf(first, "egress-allow").find((b) => b.level === "automation" && b.names === "registry.yarnpkg.com");
  const allowed = await both("egress-allow", allow);
  assert.equal(allowed.confirm?.status, 200, (allowed.confirm ?? allowed.preview).text);
  assert.deepEqual(JSON.parse(readFileSync(files.triggers, "utf8")).triggers[0], { ...entry, run: { ...entry.run, egress: { allow: ["registry.yarnpkg.com"] } } });
  for (const at of [one, two]) {
    const html = await at.page("/fleet/network?list=automation-0");
    assert.match(text(html, "p-wnc-all"), /registry\.yarnpkg\.com a list allows it by now/);
    assert.match(text(html, "p-wnc-listall"), /Fix frontend issues Allows registry\.yarnpkg\.com Blocks nothing: it only allows/);
    const takeOff = formsOf(html, "egress-remove").filter((b) => typeof b.names === "string");
    assert.deepEqual(takeOff.map(({ pageDigest: _d, ...b }) => b), [{ level: "automation", index: 0, list: "allow", names: "registry.yarnpkg.com" }]);
    // This console also draws the undo of what was just done: the same press, taken as it is drawn.
    for (const undo of formsOf(html, "egress-remove")) assert.equal((await at.call("/api/act/egress-remove/preview", { cookie: at.cookies[0], body: undo })).status, 200, JSON.stringify(undo));
    assert.doesNotMatch(text(html, "p-wnc-suggest"), /yarnpkg/);
  }
  await others("after a change");
  // The form as it was drawn before that change is refused, and nothing is written over what another person did.
  assert.equal((await both("egress-allow", { ...allow, names: "late.example.com" })).preview.status, 409);
  const off = await both("egress-remove", formsOf(await one.page("/automation/triggers/1/edit"), "egress-remove").find((b) => typeof b.names === "string"));
  assert.equal(off.confirm?.status, 200, (off.confirm ?? off.preview).text);
  assert.deepEqual(JSON.parse(readFileSync(files.triggers, "utf8")).triggers[0], entry, "the file is as it was");

  // The question asks for the same host: its form names the question alone, and one press opens the host and answers.
  const asks = await one.page(`/run?id=${RUN}`);
  const drawn = formsOf(asks, "egress-answer");
  assert.deepEqual(drawn, [{ questionId: asked.record.id, generation: 1 }], text(asks, "p-question"));
  assert.match(text(asks, "p-question"), /Hosts it asks to reach registry\.yarnpkg\.com Allow and answer/);
  for (const who of [1, 2]) assert.equal((await one.call("/api/act/egress-answer/preview", { cookie: one.cookies[who], body: drawn[0] })).status, 403, "a person who takes changes, and nobody else");
  const seen = await one.call("/api/act/egress-answer/preview", { cookie: one.cookies[0], body: drawn[0] });
  assert.equal(seen.status, 200, seen.text);
  assert.match(seen.text, /may reach registry\.yarnpkg\.com, on port 443/);
  assert.deepEqual(JSON.parse(readFileSync(files.triggers, "utf8")).triggers[0], entry, "a preview opens nothing");
  const done = await one.call("/api/act/egress-answer/confirm", { cookie: one.cookies[0], body: { ticket: JSON.parse(seen.text).ticket } });
  assert.equal(done.status, 200, done.text);
  assert.deepEqual(JSON.parse(readFileSync(files.triggers, "utf8")).triggers[0].run.egress, { allow: ["registry.yarnpkg.com"] });
  const jobs = await Promise.all((await direct.keys("bull:pi-jobs:*")).filter((key) => /:gh-|:console-/.test(key)).map((key) => direct.hgetall(key).catch(() => ({}))));
  assert.ok(jobs.some((job) => /Allowed\. A person opened the host this question asks to reach/.test(job.data ?? "") && !/yarnpkg/.test(JSON.stringify(job)) && JSON.parse(job.data).questionAnswer.id === asked.record.id), "pi is answered that it is open");
  // The other console keeps its read of the questions for some seconds.
  wait(30_000);
  for (const at of [one, two]) assert.deepEqual(formsOf(await at.page(`/run?id=${RUN}`), "egress-answer"), [], "an answer waits in line, so neither console asks for one");
  await others("after the answer");
  // No name a job or a question brought is in a log line of the console or in its audit trail.
  const trail = readdirSync(join(dir, "logs"), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => readFileSync(join(f.parentPath, f.name), "utf8")).join("\n");
  assert.match(trail, /egress-answer/, "the press is on the trail");
  for (const [where, said] of [["the trail", trail], ["a log line", err.join("\n")]]) assert.doesNotMatch(said, /yarnpkg|canary|evil\.example/, where);
});

const live = { skip: VALKEY ? false : "needs VALKEY_TEST_URL (CI sets it)", timeout: 90_000 };
const HOST = "registry.yarnpkg.com", NOT_OPENED = /This press opened no host and sent no answer\.$/;
const allowsOf = (w) => JSON.parse(readFileSync(w.files.triggers, "utf8")).triggers.map((t) => t.run.egress?.allow ?? null);
const press = (at, action, step, body) => at.call(`/api/act/${action}/${step}`, { cookie: at.cookies[0], body });
const ticketOf = async (at, action, body) => { const got = await press(at, action, "preview", body); assert.equal(got.status, 200, got.text); return { ticket: JSON.parse(got.text).ticket }; };
/** What pi was told, off every job in line for this world's item. */
const answersOf = async (w) => {
  const jobs = await Promise.all((await w.direct.keys("bull:pi-jobs:*")).filter((key) => /:(?:gh|console)-[^:]+$/.test(key)).map((key) => w.direct.hget(key, "data").catch(() => null)));
  return jobs.filter((job) => job?.includes(w.repo)).map((job) => JSON.parse(job).trigger.comment.body);
};
const trailOf = (w) => readdirSync(join(w.dir, "logs"), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => readFileSync(join(f.parentPath, f.name), "utf8")).join("\n");

// Issue #1416, after its review: each of these opened the host, or told pi it was open while a block shut it.
const CHANGED = [
  ["the question was withdrawn on the other console", async (w, body) => assert.equal((await press(w.two, "question-withdraw", "confirm", await ticketOf(w.two, "question-withdraw", body))).status, 200), /^This question is no longer open \(withdrawn\)\. /, 0],
  ["the question was answered No on the other console", async (w, body) => assert.equal((await press(w.two, "question-answer", "confirm", await ticketOf(w.two, "question-answer", { ...body, text: "No, never open that." }))).status, 200), /^ops answered this question already: gh-console-[0-9a-f]+ is in line with the answer\. To send another one, withdraw that first\. /, 1],
  ["pi asked again, for another host", async (w) => assert.equal((await w.ask(["other.example.com"], { at: NOW, runId: "gh-77b2" })).record.generation, 2), /^This question was asked again since the page was drawn\. /, 0],
  ["its project blocks the host by now", async (w) => writeFileSync(w.files.projects, JSON.stringify({ version: 5, projects: [{ id: "web", members: [`github:${w.repo}`], egress: { block: [HOST] } }] })), /^web's block list has the host, and a block wins over every allow, so pi could not reach it\. /, 0],
  ["everyone's block list has the host by now", async (w) => writeFileSync(join(w.dir, "egress-blocklist.conf"), ".yarnpkg.com\n"), /^Everyone's block list has the host, and a block wins over every allow, so pi could not reach it\. /, 0],
  ["the automation's list was changed by hand", async (w) => writeFileSync(w.files.triggers, JSON.stringify({ version: 24, triggers: [{ ...w.entry, run: { ...w.entry.run, egress: { allow: ["else.example.com"] } } }] })), /^The automation this goes on under changed since the preview, its list or another setting of it\. /, 0, ["else.example.com"]],
];
for (const [what, change, says, inLine, list = null] of CHANGED) test(`Allow and answer looks again at its Confirm: ${what}`, live, async (t) => {
  const w = await world(t), body = { questionId: w.asked.record.id, generation: 1 };
  const ticket = await ticketOf(w.one, "egress-answer", body);
  await change(w, body);
  const done = await press(w.one, "egress-answer", "confirm", ticket);
  assert.equal(done.status, 409, done.text);
  assert.match(JSON.parse(done.text).error, says);
  assert.match(JSON.parse(done.text).error, NOT_OPENED);
  assert.deepEqual(allowsOf(w), [list], "no host is opened");
  const answers = await answersOf(w);
  assert.equal(answers.length, inLine);
  assert.ok(answers.every((text) => !text.startsWith("Allowed")), "pi is not told that it is");
  assert.doesNotMatch(trailOf(w), /yarnpkg/, "the refusal's row names no host");
  // A new preview says the same, before anybody presses again.
  if (list === null) assert.notEqual((await press(w.one, "egress-answer", "preview", body)).status, 200);
});

test("Allow and answer pressed on two consoles at once: one opens the host and answers, the other is told (#1416)", live, async (t) => {
  const w = await world(t), body = { questionId: w.asked.record.id, generation: 1 };
  const tickets = [await ticketOf(w.one, "egress-answer", body), await ticketOf(w.two, "egress-answer", body)];
  const done = await Promise.all([w.one, w.two].map((at, i) => press(at, "egress-answer", "confirm", tickets[i])));
  assert.deepEqual(done.map((d) => d.status).sort(), [200, 409], done.map((d) => d.text.slice(0, 300)).join("\n"));
  assert.deepEqual(allowsOf(w), [[HOST]]);
  assert.equal((await answersOf(w)).length, 1, "pi is answered once");
  assert.match(JSON.parse(done.find((d) => d.status === 409).text).error, NOT_OPENED);
});

test("a project's block holds whichever way its repository is spelled, as it does for the worker (#1416)", live, async (t) => {
  const w = await world(t, { member: (repo) => `github:${repo.replace("acme/net", "Acme/Net")}`, project: { egress: { block: [HOST] } } });
  const got = await press(w.one, "egress-answer", "preview", { questionId: w.asked.record.id, generation: 1 });
  assert.equal(got.status, 409, got.text);
  assert.match(JSON.parse(got.text).error, /^web's block list has registry\.yarnpkg\.com, and a block wins over every allow/);
});

// ---- no to a To do, and the site that was closed to pi (issue #1745) -------------------------------------------------------------
const SITE = "parcels.example.com", SEEN = "registry.example.com";
const closed = (host, over = {}) => ({ host, count: 4, runs: 2, at: NOW - 5 * MIN, reason: "unlisted", from: { kind: "issue", by: "sam", writes: true }, ...over });
/** A To do on this world's item, with the sites that were closed to its runs. */
async function todoOn(w, { sites = [closed(SITE), closed(SEEN, { from: null, count: 1 })], runId = RUN, number = 7 } = {}) {
  const asked = await w.ask(undefined, { runId, number, over: { key: "carrier", cue: "action", options: "todo", text: "Can someone ask the carrier for the days?", request: { todo: { steps: ["Mail the carrier"] } }, ...(sites === null ? {} : { closedSites: sites }) } });
  assert.equal(asked.refused, undefined, JSON.stringify(asked));
  mine.add(asked.record.id);
  return { questionId: asked.record.id, generation: 1 };
}
const NO_SITE = /This press opened no site and sent no answer\.$/;

test("a person lets pi read the site that was closed to it, for whom they say, and the To do ends (#1745)", live, async (t) => {
  const w = await world(t, { triggers: (entry) => [{ ...entry, run: { ...entry.run, maxCostUsd: 1 } }] }), at = await todoOn(w), body = { ...at, sites: [SITE], level: "" };
  for (const who of [1, 2]) assert.equal((await w.one.call("/api/act/todo-site/preview", { cookie: w.one.cookies[who], body })).status, 403);
  const seen = await press(w.one, "todo-site", "preview", body);
  assert.equal(seen.status, 200, seen.text);
  const drawn = JSON.parse(seen.text);
  assert.match(drawn.html, /<h2>Let pi read parcels\.example\.com\?<\/h2>/);
  assert.match(drawn.html, /It stands in the issue, written by sam/);
  assert.match(drawn.html, /aria-pressed="true" data-put="level" data-put-value="project"[^>]*>.*?Project web.*?data-put-value="automation".*?Fix frontend issues.*?data-put-value="everyone"/, "the project is picked: its next automation would meet the same site (#1875)");
  assert.match(drawn.ask.button, /^Allow it, and let pi go on/);
  assert.doesNotMatch(drawn.html, /pv--stop|btn--danger/, "for its own project, of a site somebody who may start a job named");
  assert.deepEqual(allowsOf(w), [null], "a preview opens nothing");
  // The stored page of this preview (`task-todo-site-preview`): these words, with the example's own names.
  const kept = JSON.parse((await press(w.one, "todo-site", "preview", { ...body, note: "Look at page 2." })).text).html.replaceAll(w.repo, "acme/web").replaceAll(w.repo.split("/")[1], "web").replaceAll(SITE, "parcels.example");
  const file = new URL("./fixtures/console/todo-site-preview.json", import.meta.url);
  if (process.env.UPDATE_CONSOLE_FIXTURES === "1") writeFileSync(file, `${JSON.stringify({ html: kept }, null, 2)}\n`);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).html, kept, "run with UPDATE_CONSOLE_FIXTURES=1, then draw the goldens again");
  // Everyone's list is the one that is marked; the project's is picked again and sent.
  assert.match(JSON.parse((await press(w.one, "todo-site", "preview", { ...body, level: "automation" })).text).html, /aria-pressed="true" data-put="level" data-put-value="automation"/);
  const wide = await press(w.one, "todo-site", "preview", { ...body, level: "project" });
  assert.equal(wide.status, 200, wide.text);
  assert.match(JSON.parse(wide.text).html, /aria-pressed="true" data-put="level" data-put-value="project"/);
  assert.doesNotMatch(JSON.parse(wide.text).html, /btn--danger/);
  // A page a job wrote fills the field itself: its site is nobody's own words, and opening it for more than one automation is marked.
  const wrote = { ...at, site: "evil.example", level: "project" };
  const [own, filled] = [{}, { "x-pi-dispatch-asked-by": "id=gh-9575&name=report.html&host=mini1" }].map((headers) => w.one.call("/api/act/todo-site/preview", { cookie: w.one.cookies[0], body: wrote, headers }));
  assert.match(JSON.parse((await own).text).html, /You wrote it yourself/);
  const page = JSON.parse((await filled).text);
  assert.doesNotMatch(page.html, /You wrote it yourself/, page.html);
  assert.match(page.html, /Where pi has it from is not known/);
  assert.equal(page.danger, true);
  const done = await press(w.one, "todo-site", "confirm", { ticket: JSON.parse(wide.text).ticket });
  assert.equal(done.status, 200, done.text);
  assert.deepEqual(JSON.parse(readFileSync(w.files.projects, "utf8")).projects[0].egress, { allow: [SITE] });
  assert.deepEqual(allowsOf(w), [null], "and no other list");
  const answers = await answersOf(w);
  assert.equal(answers.length, 1);
  assert.match(answers[0], /^This is no work for a person: look it up yourself\./);
  assert.match(answers[0], /Open to you now: parcels\.example\.com\./);
  assert.match(trailOf(w), /todo-site/);
  assert.doesNotMatch(trailOf(w), /parcels/, "the trail names no site");
});

test("a site that is open by now: its To dos say who opened it, and pi looks again for all of them in one press that changes no list (#1872)", live, async (t) => {
  const w = await world(t, { triggers: (entry) => [{ ...entry, run: { ...entry.run, maxCostUsd: 1 } }] });
  const [first, second, other] = [await todoOn(w, { number: 11 }), await todoOn(w, { number: 8, runId: "gh-2" }), await todoOn(w, { number: 9, runId: "gh-3", sites: [closed(SEEN)] })];
  const of = (...all) => ({ host: SITE, questions: all.map((at) => [at.questionId, 1, "project"]) });
  // Not open yet: nothing to look at again, and nothing opens by asking.
  const early = await press(w.one, "todo-look", "preview", of(first, second));
  assert.equal(early.status, 409, early.text);
  assert.match(early.text, /is open for none of them now\. Nothing was changed\./);
  assert.equal((await press(w.one, "egress-allow", "confirm", await ticketOf(w.one, "egress-allow", { level: "project", names: [SITE], project: "web" }))).status, 200);
  const list = () => JSON.parse(readFileSync(w.files.projects, "utf8")).projects[0].egress;
  assert.deepEqual(list(), { allow: [SITE] });
  assert.deepEqual(Object.entries(await w.direct.hgetall("egress:opened")).map(([host, line]) => [host, { ...JSON.parse(line), at: 0 }]), [[SITE, { v: 1, level: "project", of: "web", by: "ops", at: 0 }]]);

  // The page of either To do has the press for both, and the fields it posts are ones the action takes.
  const page = await w.one.page(`/tasks/${encodeURIComponent(`github:${w.repo}#8`)}`);
  assert.match(page, /parcels\.example\.com is open now/);
  assert.match(cardText(page.slice(page.indexOf("is open now"), page.indexOf("is open now") + 600)), /By ops at /);
  const [body] = formsOf(page, "todo-look");
  assert.deepEqual([body.host, body.questions.map(([id, generation, level]) => [id, generation, level]).sort()], [SITE, of(first, second).questions.sort()], "the third met another site");
  for (const who of [1, 2]) assert.equal((await w.one.call("/api/act/todo-look/preview", { cookie: w.one.cookies[who], body })).status, 403);

  // One that it is not open for is left out, and said so; the rest are each answered by themselves.
  const seen = await press(w.one, "todo-look", "preview", { ...body, questions: [...body.questions, [other.questionId, 1, "project"]] });
  assert.equal(seen.status, 200, seen.text);
  assert.match(seen.text, /1 To do/);
  const { ask } = JSON.parse(seen.text);
  assert.deepEqual(faults({ ...ask, go: ask.button }, { undoable: ask.undoable }), [], JSON.stringify(ask));
  assert.deepEqual([ask.lines.at(-1).words, ask.lines.at(-1).small], ["You can take each back", "on its own To do, until its run starts"]);
  const done = await press(w.one, "todo-look", "confirm", { ticket: JSON.parse(seen.text).ticket });
  assert.equal(done.status, 200, done.text);
  // What came of each is told by its task, and the job of its answer stays out of what the browser gets.
  const told = JSON.parse(done.text);
  assert.match(cardText(told.html), /2 of 2 (?=.*#11: done).*#8: done/, told.html);
  assert.ok(told.results.every((r) => !Object.hasOwn(r, "sent")));
  // At once: the words of a To do are kept for some seconds, and a page that still asked would invite a second answer.
  const after = cardText(await w.one.page(`/tasks/${encodeURIComponent(`github:${w.repo}#8`)}`));
  assert.match(after, /is in line\. Audit row \d+/);
  const answers = await answersOf(w);
  assert.equal(answers.length, 2);
  for (const answer of answers) assert.match(answer, /Open to you now: parcels\.example\.com\./);
  assert.deepEqual(list(), { allow: [SITE] }, "and no list changed");
  assert.equal(trailOf(w).split("\n").filter((line) => line.includes('"todo-look"') || line.includes('"todo-site"')).length >= 2, true, "each has its own row");
  assert.doesNotMatch(trailOf(w), /parcels/, "the trail names no site");
  // Both are answered now, so neither is asked for again.
  assert.equal((await press(w.one, "todo-look", "preview", body)).status, 409);

  for (const bad of [{}, { host: SITE }, { host: "", questions: body.questions }, { host: SITE, questions: [] }, { host: SITE, questions: [["x", 1, "project"]] }, { host: SITE, questions: [[first.questionId, 1, "fleet"]] }, { host: SITE, questions: [body.questions[0], body.questions[0]] }, { host: SITE, questions: Array.from({ length: 21 }, (_, i) => [String(i).padStart(64, "0"), 1, "project"]) }]) assert.equal((await press(w.one, "todo-look", "preview", bad)).status, 400, JSON.stringify(bad).slice(0, 90));
});

test("a press that names no list, as the chat's /open, opens a site no wider than it stands open already (#1872)", live, async (t) => {
  const w = await world(t, { triggers: (entry) => [{ ...entry, run: { ...entry.run, egress: { allow: [SITE] } } }] }), at = await todoOn(w);
  const seen = await press(w.one, "todo-site", "preview", { ...at, site: SITE });
  assert.equal(seen.status, 200, seen.text);
  const words = cardText(JSON.parse(seen.text).html);
  assert.match(words, /is on that list already/);
  assert.doesNotMatch(words, /The site opens within/);

  // Closed between the preview and the Confirm, it is neither called open nor opened again: a person looks first.
  const text = JSON.parse(readFileSync(w.files.triggers, "utf8"));
  const shut = { ...text, triggers: text.triggers.map(({ run: { egress, ...run }, ...entry }) => ({ ...entry, run: { ...run, egress: { allow: ["cdn.example.com"] } } })) };
  writeFileSync(w.files.triggers, JSON.stringify(shut));
  const done = await press(w.one, "todo-site", "confirm", { ticket: JSON.parse(seen.text).ticket });
  assert.match(done.text, /This press opened no site and sent no answer/);
  assert.deepEqual(await answersOf(w), []);
  assert.deepEqual(JSON.parse(readFileSync(w.files.triggers, "utf8")), shut);
});

test("the chat's /open goes through: the site it names is opened, or is open already, and the answer is sent (#1872)", live, async (t) => {
  for (const open of [false, true]) {
    const w = await world(t, { project: open ? { egress: { allow: [SITE] } } : {} }), at = await todoOn(w);
    const before = readFileSync(w.files.projects, "utf8");
    // What `parseTodoInput` makes of "/open parcels.example.com for project" and of the same with no list.
    const seen = await press(w.one, "todo-site", "preview", { ...at, site: SITE, ...(open ? {} : { level: "project" }) });
    assert.equal(seen.status, 200, seen.text);
    const done = await press(w.one, "todo-site", "confirm", { ticket: JSON.parse(seen.text).ticket });
    assert.equal(done.status, 200, done.text);
    assert.match((await answersOf(w))[0], /parcels\.example\.com/);
    assert.deepEqual(JSON.parse(readFileSync(w.files.projects, "utf8")).projects[0].egress, { allow: [SITE] });
    if (open) assert.equal(readFileSync(w.files.projects, "utf8"), before, "nothing was written");
  }
  // Closed between the two, its answer would send pi to a site that is shut.
  const w = await world(t, { project: { egress: { allow: [SITE] } } }), at = await todoOn(w);
  const { ticket } = JSON.parse((await press(w.one, "todo-site", "preview", { ...at, site: SITE })).text);
  const doc = JSON.parse(readFileSync(w.files.projects, "utf8"));
  doc.projects[0].egress = { allow: ["cdn.example.com"] };
  writeFileSync(w.files.projects, JSON.stringify(doc));
  assert.match((await press(w.one, "todo-site", "confirm", { ticket })).text, /The site was open at the preview and is closed by now\. This press opened no site and sent no answer/);
  assert.deepEqual(await answersOf(w), []);
});

test("pi looks again on a site that everyone's list has while no machine runs: nothing of that list has to change (#1872)", live, async (t) => {
  const w = await world(t), at = await todoOn(w);
  writeFileSync(join(w.dir, "egress-allowlist.conf"), `api.anthropic.com\n${SITE}\n`);
  for (const level of [undefined, "everyone"]) {
    const seen = await press(w.one, "todo-site", "preview", { ...at, site: SITE, ...(level === undefined ? {} : { level }) });
    assert.equal(seen.status, 200, seen.text);
    assert.match(cardText(JSON.parse(seen.text).html), /is on that list already/);
  }
});

test("pi's own search is named as that on the page and in its preview, which asks nobody to look at the name first (#1872)", live, async (t) => {
  const staged = [{ name: "pi-web-access", version: "0.49.0", dir: "pi-web-access" }];
  for (const [packages, known] of [[staged, true], [null, false]]) {
    const w = await world(t, { packages }), at = await todoOn(w, { sites: [closed("mcp.exa.ai", { from: null })] });
    const page = cardText(await w.one.page(`/tasks/${encodeURIComponent(`github:${w.repo}#7`)}`));
    assert.equal(/It could not search the web/.test(page), known);
    assert.equal(/Check this site/.test(page), !known);
    const seen = await press(w.one, "todo-site", "preview", { ...at, sites: ["mcp.exa.ai"], level: "" });
    assert.equal(seen.status, 200, seen.text);
    const { ask, danger, html } = JSON.parse(seen.text);
    assert.equal(ask.title, known ? "Let pi search the web?" : "Let pi read mcp.exa.ai?", JSON.stringify(ask));
    assert.equal(danger === true, !known, "a name nobody vouches for is marked");
    assert.equal(/Look at this name before you open it/.test(html), !known);
    if (known) assert.match(cardText(html), /pi-web-access/);
    assert.deepEqual(faults({ ...ask, go: ask.button }, { undoable: ask.undoable, lines: ROOMS["todo-site"] }), [], JSON.stringify(ask));
  }
});

test("the last choice of a To do for a site is any site for its project, in one press with the answer, and never a page's (#1876)", live, async (t) => {
  const w = await world(t, { project: { egress: { allow: ["cdn.example.com"] } } }), at = await todoOn(w), body = { ...at, sites: [SITE], level: "any-site" };
  // The answer says that the site is open, so it is refused while no machine can give it, and so it is where one of them can't.
  const none = await press(w.one, "todo-site", "preview", body);
  assert.deepEqual([none.status, /No machine runs now/.test(none.text)], [409, true], none.text);
  await machine(t, "mini1", true);
  writeFileSync(join(w.dir, ".env"), "PI_FORWARD_ENV=NPM_TOKEN\n", { mode: 0o600 });
  const project = () => JSON.parse(readFileSync(w.files.projects, "utf8")).projects[0];
  const offered = JSON.parse((await press(w.one, "todo-site", "preview", { ...body, level: "" })).text).html;
  assert.match(offered, /data-put-value="everyone".*data-put="level" data-put-value="any-site".*?Any site, for project web<\/b><small>pi never asks web for a site again/);
  // A page a job wrote is offered none, and is refused where it asks for it.
  const headers = { "x-pi-dispatch-asked-by": "id=gh-9575&name=report.html&host=mini1" };
  const paged = await w.one.call("/api/act/todo-site/preview", { cookie: w.one.cookies[0], body: { ...body, level: "project" }, headers });
  assert.equal(paged.status, 200, paged.text);
  assert.doesNotMatch(JSON.parse(paged.text).html, /any-site/);
  assert.equal((await w.one.call("/api/act/todo-site/preview", { cookie: w.one.cookies[0], body, headers })).status, 403);

  const seen = await press(w.one, "todo-site", "preview", body);
  assert.equal(seen.status, 200, seen.text);
  const { ask, html, ticket } = JSON.parse(seen.text);
  assert.match(html, /<h2>Let web reach any site\?<\/h2>/);
  assert.deepEqual(ask.lines.slice(0, 4).map((l) => l.words), ["Every public site opens, within 30 seconds", "What its jobs hold can be sent anywhere", "Who may write an issue there is not known", "These stay shut"]);
  assert.match(ask.lines[1].small, /NPM_TOKEN/, "what this machine hands to every job, from the deployment's own .env");
  assert.equal(project().anySite, undefined, "a preview opens nothing");
  const old = await machine(t, "old1", false);
  const late = await press(w.one, "todo-site", "confirm", { ticket });
  assert.deepEqual([late.status === 200, /old1 can't give any site yet/.test(late.text), project().anySite, await answersOf(w)], [false, true, undefined, []], late.text);
  assert.match((await press(w.one, "todo-site", "preview", body)).text, /old1 can't give any site yet.*Open the site for project web alone/);
  await old();
  const done = await press(w.one, "todo-site", "confirm", { ticket: JSON.parse((await press(w.one, "todo-site", "preview", body)).text).ticket });
  assert.equal(done.status, 200, done.text);
  assert.equal(typeof project().anySite.since, "string");
  assert.deepEqual(project().egress, { allow: ["cdn.example.com"] }, "no list was changed");
  assert.match((await answersOf(w))[0], /^This is no work for a person: look it up yourself\./);
});

/** A machine with one egress proxy, as it registers itself: `any` whether that proxy said it can give a job any site. */
async function machine(t, name, any, held = "docker=held") {
  // A connection of its own: the world closes its own one first, and a row that stays is a machine in the next test.
  const redis = makeRedisClient(databaseUrl()), registry = makeHostRegistry({ redis, name });
  await registry.start({ egressLists: held, egressAnySite: `docker=${any ? "yes" : "no"}`, pid: "1", started: String(Date.now()) });
  let gone = false;
  const close = async () => { if (gone) return; gone = true; await registry.close(); redis.disconnect(); };
  t.after(close);
  return close;
}

test("a site that was closed to a To do is open by now where its project reaches any site, but not one that is blocked (#1876)", live, async (t) => {
  const w = await world(t, { project: { anySite: {}, egress: { block: [SEEN] } } }), at = await todoOn(w);
  await machine(t, "mini1", true);
  const reader = createFleetReader({ valkeyUrl: databaseUrl(), logsDir: join(w.dir, "logs"), triggersPath: w.files.triggers, projectsFile: w.files.projects, deploymentDir: w.dir }, { readOnly: true, nowFn: () => NOW });
  t.after(() => reader.dispose());
  const { todo } = (await reader.requestTexts({ questions: [at.questionId] })).texts[at.questionId];
  assert.deepEqual(todo.closedSites.map((site) => [site.host, site.open]), [[SITE, { level: "any-site", project: "web" }], [SEEN, undefined]]);
  const drawn = String(todoClosedSites(todo, { project: "web" }).html);
  assert.match(drawn, /<a class="link" href="[^"]*list=project-web">web reaches any site<\/a>/);
  assert.equal(drawn.match(/reaches any site/g).length, 1);

  // Its line has the press to look again (#1872), which opens nothing and says why it need not.
  const [look] = formsOf(await w.one.page(`/tasks/${encodeURIComponent(`github:${w.repo}#7`)}`), "todo-site").filter((form) => form.level === "any-site");
  const again = await press(w.one, "todo-site", "preview", look);
  assert.equal(again.status, 200, again.text);
  assert.deepEqual([JSON.parse(again.text).ask.title, JSON.parse(again.text).ask.lines[1].words], ["Let pi read parcels.example.com?", "web reaches any site already"]);
  // So has the chat's /open, which names no list: nothing is put on one.
  const typed = await press(w.one, "todo-site", "preview", { ...at, site: SITE });
  assert.equal(typed.status, 200, typed.text);
  assert.match(cardText(JSON.parse(typed.text).html), /web reaches any site already|Any site is on for web already/);
  // And a page that a job wrote: what is open needs no list, and turning it on is still no page's.
  const headers = { "x-pi-dispatch-asked-by": "id=gh-9575&name=report.html&host=mini1" };
  const paged = await w.one.call("/api/act/todo-site/preview", { cookie: w.one.cookies[0], body: { ...at, sites: [SITE] }, headers });
  assert.equal(paged.status, 200, paged.text);
  assert.match(cardText(JSON.parse(paged.text).html), /web reaches any site already|Any site is on for web already/);
  const all = await press(w.one, "todo-look", "preview", { host: SITE, questions: [[at.questionId, 1, "any-site"]] });
  assert.equal(all.status, 200, all.text);

  // A question that asked for a site before the switch went on has none to open by now, so it is answered in words; a blocked one it still names.
  const sites = async (questionId) => (await reader.requestTexts({ questions: [questionId] })).texts[questionId];
  const plain = await w.ask([SITE], { runId: "gh-8", over: { key: "other", target: { type: "issue", number: 8 } } });
  const both = await w.ask([SITE, SEEN], { runId: "gh-9", over: { key: "both", target: { type: "issue", number: 9 } } });
  assert.deepEqual([(await sites(plain.record.id)).request?.egressHosts, (await sites(both.record.id)).request.egressHosts], [undefined, [SEEN]]);

  // A To do that asked for a site itself, which no run was refused, has it open as well.
  const own = await w.ask(undefined, { runId: "gh-10", number: 10, over: { key: "own", cue: "action", options: "todo", text: "Can someone ask?", request: { todo: { steps: ["Mail them"], egressHosts: ["shop.example.com"] } } } });
  assert.equal(own.refused, undefined, JSON.stringify(own));
  mine.add(own.record.id);
  const asks = (await sites(own.record.id)).todo;
  assert.deepEqual(asks.closedSites?.map((site) => [site.host, site.open]), [["shop.example.com", { level: "any-site", project: "web" }]], JSON.stringify(asks));

  // One machine with an older proxy keeps its jobs to the lists, so the site is not called open any more, and the question asks for it again.
  await machine(t, "old1", false);
  assert.deepEqual((await sites(at.questionId)).todo.closedSites.map((site) => site.open), [undefined, undefined]);
  assert.deepEqual((await sites(plain.record.id)).request.egressHosts, [SITE]);
  // No answer then says that it is open: not for one To do, not for several, and one that names no list is for the project's.
  const shut = await press(w.one, "todo-site", "preview", look);
  assert.deepEqual([shut.status, /old1 can't give any site yet/.test(shut.text)], [409, true], shut.text);
  assert.equal((await press(w.one, "todo-look", "preview", { host: SITE, questions: [[at.questionId, 1, "any-site"]] })).status, 409);
  const plainly = await press(w.one, "todo-site", "preview", { ...at, site: SITE });
  assert.equal(JSON.parse(plainly.text).ask.lines.some((line) => /reaches any site already/.test(line.words)), false, plainly.text);
});

test("a project that reaches any site says so on Network, since when and by whom; what it reached is an operator's, with a Block (#1876)", live, async (t) => {
  const since = new Date(NOW - 3 * 1440 * MIN).toISOString();
  const w = await world(t, { project: { anySite: { since, by: "ops" }, egress: { block: ["gist.example.com"] } } });
  const reached = (host, at, over = {}) => ({ row: { host, reason: "any-site", project: "web", automation: { mark: automationMark(w.entry), type: "label", flow: "frontend-fix" }, ...over }, jobId: "gh-5", at, first: true });
  const store = makeRefusalStore({ redis: w.direct, host: "mini1", keyFor: reachedKeyFor, runKeyFor: null });
  await machine(t, "mini1", true);
  await store.record({ rows: [reached("docs.example.org", NOW - MIN), reached("registry.example.net", NOW - 2 * 1440 * MIN), reached("gist.example.com", NOW - 2 * 1440 * MIN), reached("other.example.net", NOW - MIN, { project: "api" })], untied: 0, held: 0 }, NOW);
  const path = "/fleet/network?list=project-web", page = await w.one.page(path), card = text(page, "p-wnc-open");
  assert.match(card, /web reaches any site/);
  assert.match(card, /since .*, by ops/);
  assert.match(card, /Reached in 7 days\s*3 sites, 1 new today/);
  assert.ok(card.indexOf("docs.example.org") < card.indexOf("registry.example.net"), "the new ones first");
  assert.match(card, /gist\.example\.com\s*you block it by now/);
  assert.doesNotMatch(page.slice(page.indexOf("p-wnc-open"), page.indexOf("p-wnc-ref")), /other\.example\.net/, "no other project's");
  assert.deepEqual(formsOf(page, "project-any-site"), [{ project: "web", on: false }]);
  const block = formsOf(page, "egress-block").filter((form) => form.names === "docs.example.org" && form.levels === "project everyone");
  assert.equal(block.length, 1);
  assert.equal((await press(w.one, "egress-block", "preview", block[0])).status, 200);
  assert.match(text(page, "p-wnc-lists"), /web\s*any site, since/);
  // What was refused there before is open by now, so no line of it asks for an Allow.
  assert.deepEqual(formsOf(page, "egress-allow").filter((form) => form.project === "web" && form.names !== ""), []);
  // A viewer reads that it does and since when; an agent none of it.
  const viewer = await w.one.page(path, 1);
  assert.match(text(viewer, "p-wnc-open"), /web reaches any site.*since/);
  assert.match(text(viewer, "p-wnc-lists"), /any site, since/);
  for (const who of [1, 2]) {
    const got = await w.one.page(path, who);
    assert.doesNotMatch(got, /docs\.example\.org|registry\.example\.net/, String(who));
    assert.deepEqual(formsOf(got, "project-any-site"), []);
  }
  const off = await w.both("project-any-site", { project: "web", on: false });
  assert.equal(off.confirm.status, 200, off.confirm.text);
  assert.doesNotMatch(await w.two.page(path), /p-wnc-open"[^>]*>\s*<[^>]*>.*reaches any site/, "switched off, it is gone");
  assert.deepEqual(JSON.parse(readFileSync(w.files.projects, "utf8")).projects[0].egress, { block: ["gist.example.com"] });
});

test("an automation's own list can be picked for a site, and a site a person writes counts as theirs (#1745)", live, async (t) => {
  const w = await world(t), at = await todoOn(w);
  const seen = await press(w.one, "todo-site", "preview", { ...at, site: "tracking.example.com", level: "automation", note: "Their help page has a table" });
  // Its question, its button and its lines keep the rules every preview is held to (`HELD_ELSEWHERE`).
  const { ask } = JSON.parse(seen.text);
  assert.deepEqual(faults({ ...ask, go: ask.button }, { undoable: ask.undoable, lines: ROOMS["todo-site"] }), [], JSON.stringify(ask));
  assert.equal(seen.status, 200, seen.text);
  assert.match(JSON.parse(seen.text).html, /You wrote it yourself/);
  assert.equal((await press(w.one, "todo-site", "confirm", { ticket: JSON.parse(seen.text).ticket })).status, 200);
  assert.deepEqual(allowsOf(w), [["tracking.example.com"]]);
  assert.match((await answersOf(w))[0], /They add: Their help page has a table/);
});

test("where a site came from a stranger, or nobody knows, the preview says so before it says anything else (#1745)", live, async (t) => {
  const w = await world(t), at = await todoOn(w, { sites: [closed(SITE, { from: { kind: "issue", by: "stranger", writes: false } }), closed(SEEN, { from: null })] });
  const of = async (host) => JSON.parse((await press(w.one, "todo-site", "preview", { ...at, sites: [host] })).text).ask.lines[0];
  assert.deepEqual([(await of(SITE)).words, (await of(SITE)).small], ["Look at this name before you open it", "It stands in the issue, written by stranger, who can't write to this repository"]);
  assert.match((await of(SEEN)).small, /^Where pi has it from is not known/);
});

test("somebody whose rights are not known is a stranger, and of several sites the preview names the ones a stranger may have named (#1745)", live, async (t) => {
  const w = await world(t);
  const at = await todoOn(w, { sites: [closed(SITE, { from: { kind: "issue", by: "mallory", writes: null } }), closed(SEEN, { from: { kind: "issue", by: "stranger", writes: false } }), closed("docs.example.com", { from: { kind: "file", path: "README.md", line: 4 } })] });
  const of = async (sites, level = "automation") => { const got = JSON.parse((await press(w.one, "todo-site", "preview", { ...at, sites, level })).text); return { lines: got.ask.lines.map((l) => [l.words, l.small]), html: got.html }; };
  const unknown = await of([SITE]);
  assert.deepEqual(unknown.lines[0], ["Look at this name before you open it", "It stands in the issue, written by mallory. Their rights here are not known"]);
  assert.match(unknown.html, /btn--danger/, "never drawn calm, though it is for one project");
  assert.match((await of([SITE, "docs.example.com"])).lines[0][1], /^parcels\.example\.com: named by mallory, whose rights here are not known$/);
  assert.deepEqual((await of([SITE, SEEN])).lines[0], ["Look first: a stranger may have named these", "parcels.example.com, registry.example.com"]);
  const safe = await of(["docs.example.com"]);
  assert.deepEqual(safe.lines.slice(0, 2), [["Where pi has this site from", "It stands in README.md, line 4, a file of the repository"], ["The site opens within 30 seconds", "what its jobs hold can then be sent there too; you close it on Network"]]);
  assert.doesNotMatch(safe.html, /btn--danger/);
  // A wider list says whose jobs, and more than one site is not called the site.
  assert.deepEqual((await of(["docs.example.com", SITE], "project")).lines[1], ["The sites open within 30 seconds", "what any job of web holds can then be sent there too; you close them on Network"]);
});

test("where pi works with a person's own account the preview says whose account wrote the issue, and does not call it theirs or a stranger's (#1745)", live, async (t) => {
  const w = await world(t), at = await todoOn(w, { sites: [closed(SITE, { from: { kind: "issue", by: "rob", writes: null, self: true } })] });
  const seen = await press(w.one, "todo-site", "preview", { ...at, sites: [SITE], level: "" });
  assert.equal(seen.status, 200, seen.text);
  assert.deepEqual([JSON.parse(seen.text).ask.lines[0].words, JSON.parse(seen.text).ask.lines[0].small], ["Look at this name before you open it", "It stands in the issue, written by rob, the account pi works with. pi may have copied it"]);
});

test("another automation that asks the same way would lose the To do its asker, so the site opens for the project, and never for the automation (#1745)", live, async (t) => {
  const w = await world(t, { triggers: (entry) => [entry, { ...entry, name: "Its twin" }] }), at = await todoOn(w);
  const seen = await press(w.one, "todo-site", "preview", { ...at, sites: [SITE], level: "" });
  assert.equal(seen.status, 200, seen.text);
  assert.match(JSON.parse(seen.text).html, /aria-pressed="true" data-put="level" data-put-value="project"/);
  const own = await press(w.one, "todo-site", "preview", { ...at, sites: [SITE], level: "automation" });
  assert.equal(own.status, 409, own.text);
  assert.match(JSON.parse(own.text).error, /^Another automation asks the same way as the one that asked this/);
});

test("taken back before its run starts, the answer leaves its site open, and both the preview and the To do say so (#1745)", live, async (t) => {
  const w = await world(t), at = await todoOn(w);
  const reader = createFleetReader({ valkeyUrl: databaseUrl(), logsDir: join(w.dir, "logs"), triggersPath: w.files.triggers, projectsFile: w.files.projects, deploymentDir: w.dir }, { readOnly: true, nowFn: () => NOW });
  t.after(() => reader.dispose());
  const opens = async () => (await reader.requestTexts({ questions: [at.questionId] })).texts[at.questionId].todo.closedSites.map((site) => [site.host, site.open]);
  assert.deepEqual(await opens(), [[SITE, undefined], [SEEN, undefined]]);
  const done = await press(w.one, "todo-site", "confirm", await ticketOf(w.one, "todo-site", { ...at, sites: [SITE], level: "automation" }));
  assert.equal(done.status, 200, done.text);
  const { inverse } = JSON.parse(done.text).change;
  assert.equal(inverse?.action, "answer-withdraw", done.text.slice(0, 600));
  const seen = await press(w.one, "answer-withdraw", "preview", inverse.body);
  assert.equal(seen.status, 200, seen.text);
  assert.ok(JSON.parse(seen.text).ask.lines.some((l) => l.words === "What you opened stays open" && l.small === "parcels.example.com, until you close it"), seen.text);
  // Closed again before the answer is taken back: that preview no longer says that anything stays open.
  const lists = readFileSync(w.files.triggers, "utf8");
  assert.equal((await press(w.one, "egress-remove", "confirm", await ticketOf(w.one, "egress-remove", { ...(await opens())[0][1], list: "allow" }))).status, 200);
  const shut = await press(w.one, "answer-withdraw", "preview", inverse.body);
  assert.equal(shut.status, 200, shut.text);
  assert.doesNotMatch(shut.text, /stays open/);
  // Where its automation can't be told any more, the site is named: it may well be open.
  writeFileSync(w.files.triggers, lists.replace(/"flow":\s*"[^"]*"/, '"flow": "another"'));
  assert.match((await press(w.one, "answer-withdraw", "preview", inverse.body)).text, /What you opened stays open/);
  writeFileSync(w.files.triggers, lists);
  assert.equal((await press(w.one, "answer-withdraw", "confirm", { ticket: JSON.parse(seen.text).ticket })).status, 200);
  // At once, though the words of a To do are kept for some seconds.
  const [[, open], [, other]] = await opens();
  assert.deepEqual([open?.level, open?.index, open?.names, other], ["automation", 0, SITE, undefined]);
  // Close the site again, by the body the page draws with it.
  assert.equal((await press(w.one, "egress-remove", "confirm", await ticketOf(w.one, "egress-remove", { ...open, list: "allow" }))).status, 200);
  assert.deepEqual([await opens(), allowsOf(w)], [[[SITE, undefined], [SEEN, undefined]], [null]]);
  // A block wins over a list that has it, and a wider name opens it with nothing to take off by its own.
  writeFileSync(join(w.dir, "egress-allowlist.conf"), "api.anthropic.com\n.example.com\n");
  assert.deepEqual(await opens(), [[SITE, { level: "everyone" }], [SEEN, { level: "everyone" }]]);
  writeFileSync(w.files.projects, JSON.stringify({ version: 5, projects: [{ id: "web", members: [`github:${w.repo}`], egress: { block: [SITE] } }] }));
  assert.deepEqual(await opens(), [[SITE, undefined], [SEEN, { level: "everyone" }]]);
});

/** A To do of an always-on automation about this world's item: `works` are the automations whose runs were refused each site. */
async function residentTodo(w, works) {
  const fence = { key: `run:keeper-${randomInt(1, 1e9)}:lease`, value: "1:w1:u" };
  await w.direct.set(fence.key, fence.value);
  const asked = await makeQuestionStore({ redis: w.direct, now: () => NOW - MIN }).publish({ resident: "keeper", mode: "page", key: `carrier-${randomInt(1, 1e9)}`, cue: "action", options: "todo", runId: "a".repeat(64), at: NOW - MIN, worker: "w1", item: `github:${w.repo}#7`, text: "Can someone ask the carrier?", request: { todo: { steps: ["Mail the carrier"] } }, closedSites: works.map(([host, entry]) => closed(host, entry === null ? {} : { automation: { mark: automationMark(entry) } })) }, { fence });
  await w.direct.del(fence.key);
  assert.equal(asked.ok, true, JSON.stringify(asked));
  mine.add(asked.record.id);
  return { questionId: asked.record.id, generation: 1 };
}

test("of an always-on automation's To do the site opens for the automation that works on the issue, and it hears why (#1745)", live, async (t) => {
  const other = { name: "Write the docs", on: { type: "label", any: ["docs"] }, run: { kind: "github", flow: "docs" } };
  const w = await world(t, { triggers: (entry) => [other, entry] });
  const at = await residentTodo(w, [[SITE, w.entry], [SEEN, other]]);
  const seen = await press(w.one, "todo-site", "preview", { ...at, sites: [SITE], level: "automation", note: "Look at page 2" });
  assert.equal(seen.status, 200, seen.text);
  const drawn = JSON.parse(seen.text);
  assert.match(drawn.html, /<h2>Open parcels\.example\.com for Fix frontend issues\?<\/h2>/, "whom it opens for, and not who asked");
  assert.doesNotMatch(drawn.html, /can&#39;t ask for the same again|can't ask for the same again/, "nothing holds it to that");
  // Two sites that were closed to two automations: neither is guessed.
  const both = JSON.parse((await press(w.one, "todo-site", "preview", { ...at, sites: [SITE, SEEN] })).text);
  assert.match(both.html, /aria-pressed="true" data-put="level" data-put-value="project"/);
  assert.doesNotMatch(both.html, /data-put-value="automation"/);
  assert.equal((await press(w.one, "todo-site", "confirm", { ticket: drawn.ticket })).status, 200);
  assert.deepEqual(allowsOf(w), [null, [SITE]]);
  const { record } = await makeQuestionStore({ redis: w.direct, now: () => NOW }).read(at.questionId);
  assert.deepEqual([record.answer.report, record.answer.text], [{ outcome: "lookup", hosts: [SITE] }, "Look at page 2"]);
  assert.deepEqual(await answersOf(w), [], "and no run starts: it reads its inbox");
});

test("where the automation that works on the issue is not known, the site opens for the project or for everyone, and Needs you says what is open by now (#1872)", live, async (t) => {
  const w = await world(t);
  const at = await residentTodo(w, [[SITE, null]]);
  const seen = JSON.parse((await press(w.one, "todo-site", "preview", { ...at, sites: [SITE] })).text);
  assert.match(seen.html, /aria-pressed="true" data-put="level" data-put-value="project"[^]*data-put-value="everyone"/);
  assert.doesNotMatch(seen.html, /data-put-value="automation"/);
  const needs = async () => w.one.page(`/tasks?pick=${requestKeyOf(at.questionId)}&do=no`);
  const said = async () => text(await needs(), "p-wtc-you");
  assert.match(await said(), /keeper[^]*parcels\.example\.com closed to it/);
  // Another hand opens it for the project: the To do that stands there still says so at once.
  const was = readFileSync(w.files.projects, "utf8"), doc = JSON.parse(was);
  doc.projects[0].egress = { allow: [SITE] };
  writeFileSync(w.files.projects, JSON.stringify({ ...doc, version: Math.max(5, doc.version) }));
  assert.match(await said(), /parcels\.example\.com open now/);
  // In one press for several, each of its To dos is known by the task it is about, and not by who asks alone.
  const all = JSON.parse((await press(w.one, "todo-look", "preview", { host: SITE, questions: [[at.questionId, at.generation ?? 1, "project"]] })).text);
  assert.match(all.ask?.lines?.[0]?.words ?? JSON.stringify(all), /^A To do of keeper on net-\d+#\d+$/);
  assert.deepEqual([all.ask.lines.at(-1).words, all.ask.lines.at(-1).small], ["No Undo", "Each is written into the inbox of its automation; no run starts, so there is nothing to withdraw"]);
  writeFileSync(w.files.projects, was);
  assert.equal((await press(w.one, "todo-site", "confirm", { ticket: seen.ticket })).status, 200);
  assert.deepEqual(JSON.parse(readFileSync(w.files.projects, "utf8")).projects[0].egress, { allow: [SITE] });
  assert.deepEqual(await answersOf(w), [], "and no run starts");
});

test("the two halves of one press: an answer that is refused shuts the site again, one that may have gone leaves it, and nothing opens while the line can't be read (#1745)", live, async (t) => {
  const w = await world(t), at = await todoOn(w);
  const doc = JSON.parse(readFileSync(w.files.triggers, "utf8"));
  const pressed = async ({ answer, lineUnread = false }) => {
    const did = [];
    const plan = { level: "automation", index: 0, after: "digest-after", change: "add", list: "allow", names: [SITE], row: "Fix frontend issues" };
    const act = makeTodoSite({
      allow: { needs: [], preview: async () => (did.push("allow?"), { plan, target: "x", payload: {}, summary: ["It opens"], danger: true, policyEvidence: { after: doc } }), apply: async () => (did.push("allow"), { ok: true }) },
      remove: { preview: async (body) => (did.push(["remove?", body.names, body.list]), { payload: {} }), apply: async () => (did.push("remove"), { ok: true }) },
      report: { needs: [], preview: async () => ({ payload: { plan: { lineUnread }, keep: null }, summary: ["Told"] }), apply: async () => (did.push("answer"), answer) },
    });
    const ctx = { a: { paths: { valkeyUrl: databaseUrl(), triggersPath: w.files.triggers, projectsFile: w.files.projects }, rm: { readProjects: () => ({ projects: JSON.parse(readFileSync(w.files.projects, "utf8")).projects }) } }, config: { dir: w.dir }, now: () => NOW, session: { name: "ops" } };
    const out = await act.preview({ ...at, sites: [SITE], level: "automation" }, ctx);
    return { did, out, ended: out.payload ? await act.apply({ payload: out.payload }, ctx) : null };
  };
  const refused = await pressed({ answer: { invalid: "This To do was asked again." } });
  assert.match(refused.ended.invalid, /^The answer was not sent: This To do was asked again\. The site was open for a moment and is closed again\.$/);
  assert.deepEqual(refused.did.slice(-4), ["allow", "answer", ["remove?", [SITE], "allow"], "remove"]);
  const maybe = await pressed({ answer: { invalid: "Valkey did not answer", partial: true } });
  assert.equal(maybe.ended.partial, true);
  assert.match(maybe.ended.invalid, /^1 site is open now\. Whether the answer went with it is not known/);
  assert.equal(maybe.did.at(-1), "answer");
  const unread = await pressed({ answer: { ok: true }, lineUnread: true });
  assert.equal(unread.out.status, 503);
  assert.deepEqual(unread.did, [], "before a list is even looked at");
});

test("any site, turned on with an answer that is refused, is off again; another person's is left, and one whose answer may have gone stays on and says so (#1876)", live, async (t) => {
  const w = await world(t), at = await todoOn(w);
  const pressed = async ({ answer, sinceNow = "then", filledIn = false, on = false, offStops = false, went = false }) => {
    const did = [];
    const anySite = {
      unheld: async () => null,
      preview: async (body) => (did.push(`${body.on ? "on" : "off"}?`), body.on && on && !went ? { unchanged: "on already" } : { plan: { project: "web", on: body.on, since: body.on ? "then" : sinceNow }, target: "x", payload: {}, summary: ["It opens"] }),
      apply: async (entry) => { did.push(entry.plan?.on === false ? "off" : "on"); if (offStops && entry.plan?.on === false) throw new Error("no write"); return { ok: true }; },
    };
    const act = makeTodoSite({ allow: { needs: [] }, remove: {}, anySite, report: { needs: [], preview: async () => ({ payload: { plan: {}, keep: null }, summary: ["Told"] }), apply: async () => (did.push("answer"), answer) } });
    const projects = () => JSON.parse(readFileSync(w.files.projects, "utf8")).projects.map((p) => (on ? { ...p, anySite: {} } : p));
    const ctx = { filledIn, a: { paths: { valkeyUrl: databaseUrl(), triggersPath: w.files.triggers, projectsFile: w.files.projects }, rm: { readProjects: () => ({ projects: projects() }) } }, config: { dir: w.dir }, now: () => NOW, session: { name: "ops" } };
    const out = await act.preview({ ...at, sites: [SITE], ...(filledIn ? {} : { level: "any-site" }) }, ctx);
    return { did, out, ended: out.payload ? await act.apply({ payload: out.payload }, ctx) : null };
  };
  const again = { invalid: "This To do was asked again." };
  const refused = await pressed({ answer: again });
  assert.equal(refused.ended.invalid, "The answer was not sent: This To do was asked again. Any site was on for a moment and is off again.");
  assert.deepEqual(refused.did.slice(-4), ["on", "answer", "off?", "off"]);
  for (const left of [await pressed({ answer: again, sinceNow: "later" }), await pressed({ answer: again, offStops: true })]) {
    assert.equal(left.ended.partial, true);
    assert.match(left.ended.invalid, /^Any site is on for web now\. The answer did not go with it, and the To do may still be open: This To do was asked again\./);
  }
  const maybe = await pressed({ answer: { invalid: "Valkey did not answer", partial: true } });
  assert.match(maybe.ended.invalid, /^Any site is on for web now\. Whether the answer went with it is not known: Valkey did not answer\./);
  assert.equal(maybe.did.at(-1), "answer", "it is not taken back from under an answer that may have gone");
  // A page a job wrote, where the switch is on already: its answer goes, and nothing is turned on.
  const page = await pressed({ answer: { ok: true }, filledIn: true, on: true });
  assert.deepEqual([page.out.payload?.level, page.ended, page.did.includes("on")], ["any-site", { ok: true }, false]);
  // Switched off while its preview was made, that page would show one that turns it on.
  const late = await pressed({ answer: { ok: true }, filledIn: true, on: true, went: true });
  assert.deepEqual([late.out.status, late.out.payload, late.did.includes("on")], [403, undefined, false]);
});

test("everyone's list is each machine's own file: what this folder has is not taken for the others, and a machine that lacks the site is asked to open it (#1872)", live, async (t) => {
  const w = await world(t), at = await todoOn(w);
  writeFileSync(join(w.dir, "egress-allowlist.conf"), `${SITE}\n`);
  const plan = { level: "everyone", list: "allow", change: "add", names: [SITE] };
  const pressed = async (said, level) => {
    const asked = [];
    const act = makeTodoSite({
      allow: { needs: [], preview: async (body) => (asked.push(body.level), said) }, remove: {},
      report: { needs: [], preview: async () => ({ payload: { plan: {}, keep: null }, summary: ["Told"] }) },
    });
    const ctx = { a: { paths: { valkeyUrl: databaseUrl(), triggersPath: w.files.triggers, projectsFile: w.files.projects }, rm: { readProjects: () => ({ projects: JSON.parse(readFileSync(w.files.projects, "utf8")).projects }) } }, config: { dir: w.dir }, now: () => NOW, session: { name: "ops" } };
    return { asked, out: await act.preview({ ...at, sites: [SITE], level }, ctx) };
  };
  const other = await pressed({ plan, target: "everyone's allow list on mini2", payload: {}, summary: ["On mini2"] }, "everyone");
  assert.deepEqual([other.asked, other.out.payload.opens?.target], [["everyone"], "everyone's allow list on mini2"]);
  const none = await pressed({ refusal: "No machine runs now, so there is no list to change.", status: 409, noList: true }, "everyone");
  assert.equal(none.out.payload.opens, null);
  const silent = await pressed({ refusal: "mini2 did not answer.", status: 504 }, "everyone");
  assert.equal(silent.out.refusal, "mini2 did not answer.", "one that did not answer is no machine that has it");
});

test("a registry that was read in part is no proof that no machine runs: everyone's list is then not taken as it stands (#1872)", async () => {
  const snapshots = [{ hostBudgets: [], queue: {} }, { hostBudgets: [], queue: { fleetDegraded: true } }, { hostBudgets: [], queue: { registryReadInPart: true } }];
  const said = [];
  for (const snapshot of snapshots) {
    const [allow] = makeEgressActions({ fileAction: () => ({ needs: [] }), snapshotOf: async () => ({ snapshot }) });
    said.push(await allow.preview({ level: "everyone", names: [SITE] }, { a: {}, session: { name: "ops" } }));
  }
  assert.deepEqual(said.map((out) => [out.status, out.noList === true]), [[409, true], [503, false], [503, false]]);
  assert.match(said[1].refusal, /^Not every machine could be read just now/);
});

test("pi looks again for a job's To do and an always-on automation's in one press: each way of reading it is said, and which can be taken back (#1872)", live, async (t) => {
  const w = await world(t, { project: { egress: { allow: [SITE] } } });
  const job = await todoOn(w), keeper = await residentTodo(w, [[SITE, w.entry]]);
  const seen = JSON.parse((await press(w.one, "todo-look", "preview", { host: SITE, questions: [[job.questionId, 1, "project"], [keeper.questionId, 1, "project"]] })).text);
  const lines = seen.ask.lines.map((l) => [l.words, l.small]);
  assert.ok(lines.some(([words, small]) => words === "Each goes on with this site" && small === "1 in a run of its own, 1 in an inbox"), JSON.stringify(lines));
  assert.deepEqual(lines.at(-1), ["Withdraw takes back what starts a run", "on its own To do, until that run starts"]);
  assert.deepEqual(faults({ ...seen.ask, go: seen.ask.button }, { undoable: seen.ask.undoable }), []);
  assert.match(cardText(seen.html), /The one that goes into an inbox can't be taken back/);
});

test("Close the site again names a list only where it is certain: two automations that have the site are neither's (#1745)", () => {
  const lists = (...allows) => ({ everyone: { allow: [], block: [] }, projects: [{ id: "web", allow: [SITE], block: [] }], automations: allows.map((allow, index) => ({ index, allow, pageDigest: `d${index}` })) });
  assert.deepEqual(openedOn(lists([SITE], []), [SITE], "web"), { level: "automation", index: 0, pageDigest: "d0", list: "allow", names: SITE });
  assert.equal(openedOn(lists([SITE], [SITE]), [SITE], "web"), null);
  assert.equal(openedOn(lists([], []), [SITE], "web").level, "project");
});

const REFUSED_SITES = [
  ["one that is not on the To do", { sites: ["evil.example.com"] }, /^The sites this To do names are others by now/],
  ["none at all", {}, /^Tick a site that pi may read, or write one/],
  ["an address that is no name", { site: "http://127.0.0.1/" }, /./],
  ["a level that does not exist", { sites: [SITE], level: "world" }, /^level must be automation, project or everyone/],
  ["for everyone, with no machine that runs", { sites: [SITE], level: "everyone" }, /No machine runs now/],
];
for (const [what, over, says] of REFUSED_SITES) test(`a site that can't be opened is refused by name: ${what} (#1745)`, live, async (t) => {
  const w = await world(t), got = await press(w.one, "todo-site", "preview", { ...(await todoOn(w)), ...over });
  assert.notEqual(got.status, 200, got.text);
  assert.match(JSON.parse(got.text).error, says);
  assert.deepEqual(allowsOf(w), [null]);
});

const CHANGED_TODO = [
  ["it was reported on the other console", async (w, at) => assert.equal((await press(w.two, "todo-report", "confirm", await ticketOf(w.two, "todo-report", { ...at, outcome: "done" }))).status, 200), 1],
  ["it was withdrawn", async (w, at) => assert.equal((await press(w.two, "question-withdraw", "confirm", await ticketOf(w.two, "question-withdraw", at))).status, 200), 0],
  ["its project blocks the site by now", async (w) => writeFileSync(w.files.projects, JSON.stringify({ version: 5, projects: [{ id: "web", members: [`github:${w.repo}`], egress: { block: [SITE] } }] })), 0],
  ["the automation's list was changed by hand", async (w) => writeFileSync(w.files.triggers, JSON.stringify({ version: 24, triggers: [{ ...w.entry, run: { ...w.entry.run, egress: { allow: ["else.example.com"] } } }] })), 0, ["else.example.com"]],
];
for (const [what, change, inLine, list = null] of CHANGED_TODO) test(`opening a site looks again at its Confirm: ${what} (#1745)`, live, async (t) => {
  const w = await world(t), at = await todoOn(w), ticket = await ticketOf(w.one, "todo-site", { ...at, sites: [SITE], level: "automation" });
  await change(w, at);
  const done = await press(w.one, "todo-site", "confirm", ticket);
  assert.equal(done.status, 409, done.text);
  assert.match(JSON.parse(done.text).error, NO_SITE);
  assert.deepEqual(allowsOf(w), [list], "no site is opened");
  assert.equal((await answersOf(w)).length, inLine);
});

test("every other way ends the To do too, in one run each, and a rule stands on the project once (#1745)", live, async (t) => {
  for (const [outcome, note, says] of [["self", null, /do it yourself, with what you have/], ["another", "Read their status page", /In their words: Read their status page/], ["leave", null, /leave it out and go on without it/], ["lookup", null, /look it up yourself/]]) {
    const w = await world(t), at = await todoOn(w, { sites: null });
    const rule = "Look on a site before you ask a person.";
    const seen = await press(w.one, "todo-report", "preview", { ...at, outcome, ...(note === null ? {} : { note }), keep: "web", rule });
    assert.equal(seen.status, 200, seen.text);
    assert.match(JSON.parse(seen.text).html, /This To do ends/);
    assert.match(JSON.parse(seen.text).html, /web keeps it as a rule/);
    const done = await press(w.one, "todo-report", "confirm", { ticket: JSON.parse(seen.text).ticket });
    assert.equal(done.status, 200, done.text);
    const answers = await answersOf(w);
    assert.equal(answers.length, 1, outcome);
    assert.match(answers[0], says);
    const kept = JSON.parse(await w.direct.get("work:sp:web"));
    assert.deepEqual(kept.answers.filter((e) => e.source === "rule").map((e) => e.answer), [rule], "the same rule stands once");
    await w.direct.del("work:sp:web");
  }
});

test("a rule is changed in one write and taken back, and only the rule the person saw (#1745)", live, async (t) => {
  const w = await world(t), at = await todoOn(w);
  const both = async (console_, action, body) => { const seen = await press(console_, action, "preview", body); assert.equal(seen.status, 200, seen.text); return { html: JSON.parse(seen.text).html, go: () => press(console_, action, "confirm", { ticket: JSON.parse(seen.text).ticket }) }; };
  const rules = async () => JSON.parse((await w.direct.get("work:sp:web")) ?? '{"answers":[]}').answers.filter((e) => e.source === "rule");
  assert.equal((await (await both(w.one, "todo-report", { ...at, outcome: "leave", keep: "web", rule: "Look on a site first." })).go()).status, 200);
  const [was] = await rules();
  const change = await both(w.one, "settled-rule-change", { project: "web", id: was.id, rule: "Look on a site first.\nIf it is closed to you, ask for the site." });
  assert.match(change.html, /Every later run reads these words/);
  const late = await both(w.two, "settled-rule-change", { project: "web", id: was.id, rule: "Never ask." });
  assert.equal((await change.go()).status, 200);
  const [now, ...others] = await rules();
  assert.deepEqual([others.length, now.answer, now.question, now.item], [0, "Look on a site first.\nIf it is closed to you, ask for the site.", "Look on a site first.", was.item]);
  const refused = await late.go();
  assert.match(refused.text, /someone changed it or took it back/, "the other console saw a rule that is gone");
  assert.equal((await rules()).length, 1);
  for (const [body, says] of [[{ rule: now.answer }, /already/], [{ rule: "" }, /Write what pi has to do/], [{ rule: "x", id: "ab".repeat(8) + "-1" }, /must name a rule/], [{ rule: "x", id: was.id }, /not the project's any more/]]) {
    const got = await press(w.one, "settled-rule-change", "preview", { project: "web", id: now.id, ...body });
    assert.notEqual(got.status, 200, JSON.stringify(body));
    assert.match(JSON.parse(got.text).error, says);
  }
  const gone = await both(w.one, "settled-project-drop", { project: "web", id: now.id });
  assert.match(gone.html, /Later runs no longer read this rule/);
  assert.equal((await gone.go()).status, 200);
  assert.deepEqual(await rules(), []);
  await w.direct.del("work:sp:web");
});

test("a rule with a long first line and an emoji in it is kept, and changing one to it loses neither (#1745)", live, async (t) => {
  const w = await world(t), at = await todoOn(w);
  const rules = async () => JSON.parse((await w.direct.get("work:sp:web")) ?? '{"answers":[]}').answers.filter((e) => e.source === "rule");
  const long = `Look on a site before you ask a person to write to somebody 📦, and ${"ask for the site when it is closed, ".repeat(5)}📦 always.`;
  assert.ok(long.length > 200);
  assert.equal((await press(w.one, "todo-report", "confirm", await ticketOf(w.one, "todo-report", { ...at, outcome: "leave", keep: "web", rule: "Look on a site first." }))).status, 200);
  const [was] = await rules();
  assert.equal((await press(w.one, "settled-rule-change", "confirm", await ticketOf(w.one, "settled-rule-change", { project: "web", id: was.id, rule: long }))).status, 200);
  const kept = await rules();
  assert.deepEqual(kept.map((e) => e.answer), [long]);
  assert.ok(kept[0].question.length <= 200 && kept[0].question.endsWith("…"));
  // The cut falls in the middle of an emoji: none of it is left.
  const cut = `${"x".repeat(198)}📦 and the rest of it`;
  assert.equal((await press(w.one, "settled-rule-change", "confirm", await ticketOf(w.one, "settled-rule-change", { project: "web", id: kept[0].id, rule: cut }))).status, 200);
  assert.equal((await rules())[0].question, `${"x".repeat(198)}…`);
});

test("a rule is a person's own words, and is never kept with Done or for another project (#1745)", live, async (t) => {
  const w = await world(t), at = await todoOn(w);
  for (const [over, says] of [
    [{ outcome: "done", keep: "web", rule: "x" }, /Done/], [{ outcome: "leave", keep: "shop", rule: "x" }, /not in shop/], [{ outcome: "leave", keep: "web", rule: "  " }, /Write what pi has to do every time/],
    [{ outcome: "leave", keep: "web", rule: `a${String.fromCodePoint(0xe0041)}b` }, /a character nobody sees/], [{ outcome: "leave", keep: "web", rule: "y".repeat(501) }, /at most 500/], [{ outcome: "another" }, /say how pi is to do it/i], [{ outcome: "lookup", hosts: [SITE] }, /hosts/],
  ]) {
    const got = await press(w.one, "todo-report", "preview", { ...at, ...over });
    assert.notEqual(got.status, 200, JSON.stringify(over));
    assert.match(JSON.parse(got.text).error, says, JSON.stringify(over));
  }
  assert.equal((await answersOf(w)).length, 0);
});

test("no other test file clears the database this one shares, which is what took its run away (#1416)", () => {
  const files = ["admin", "worker", "receiver", "gateway", "image/runner"].map((dir) => new URL(`../../${dir}/test/`, import.meta.url)).flatMap((dir) => readdirSync(dir, { recursive: true }).filter((f) => String(f).endsWith(".mjs")).map((f) => new URL(String(f), dir)));
  assert.ok(files.length > 300, "the files were found");
  const takes = new RegExp(`(?:pathname["']?\\s*[=:]\\s*|concat\\()["'\`]/${DATABASE}["'\`]|\\}/${DATABASE}[\`"']`);
  assert.ok(takes.test(`{ pathname: "/${DATABASE}" }`) && takes.test(`url.pathname = "/${DATABASE}"`));
  assert.deepEqual(files.filter((f) => { const source = readFileSync(f, "utf8"); return takes.test(source) && /flushdb|flushall|["'`]bull:pi-jobs:?\*|keys\("\*"\)/i.test(source); }).map((f) => f.pathname.split("/").at(-1)), []);
});
