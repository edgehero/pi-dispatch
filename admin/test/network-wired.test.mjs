// Fleet > Network in a REAL console over a LIVE Valkey (issue #1416; VALKEY_TEST_URL, required in CI): what a worker's own store wrote is
// what the page draws, every form it draws is posted with exactly the fields it draws, a Confirm shows on the next page of this console
// and of another, and what a job typed is on no page, in no document and in no address of anyone but an operator.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { makeRefusalStore } from "@edgehero/pi-dispatch/egress-refusals";
import { askerRunDigest } from "@edgehero/pi-dispatch/pickup-file-gates";
import { makeQuestionStore } from "@edgehero/pi-dispatch/question-record";
import { makeRunMirror } from "@edgehero/pi-dispatch/run-mirror";
import { automationMark } from "@edgehero/pi-dispatch/trigger-identity";
import { parseTriggers } from "@edgehero/pi-dispatch/triggers";
import { runCli } from "../src/console/cli.mjs";
import { createFleetReader } from "../src/read-model.mjs";
import { cardDocument, cardText } from "./helpers/card-structure.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const VALKEY = process.env.VALKEY_TEST_URL;
if (!VALKEY && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS) throw new Error("network-wired.test REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS is set");
// Database 10: every file of the suite runs beside the others on one Valkey, and some empty a whole database between their tests. This one
// was on 4 with one of those, which took its run away while it read it ("Run not found"). In 10 each file deletes its own keys alone, as
// this one does, and the test at the end holds them all to it.
const DATABASE = 10;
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
const RUN = "gh-77b1", BAD = "<b>canary</b>.example.com";

/** The questions these tests asked and the repositories they are on, each world's its own: what they leave is found by them. */
const mine = new Set();
/** Deletes this file's own keys: its week's refusals, its run, its questions and the jobs that answer them. */
async function forget(direct) {
  const day = (key) => { const at = /^egress:refused:(\d{4}-\d\d-\d\d)$/.exec(key); return at !== null && Math.abs(Date.parse(at[1]) - NOW) < 9 * 1440 * MIN; };
  const own = [];
  for (const key of await direct.keys("*")) {
    const job = /^bull:pi-jobs:((?:gh-|console-)[^:]+)$/.exec(key)?.[1];
    const ours = (text) => [...mine].some((id) => text.includes(id));
    if (job !== undefined && ours((await direct.hget(key, "data").catch(() => null)) ?? "")) {
      own.push(key);
      for (const list of ["wait", "paused", "active"]) await direct.lrem(`bull:pi-jobs:${list}`, 0, job).catch(() => {});
    } else if (day(key) || ours(key) || key === `runs:rec:${RUN}` || /^egress:refused:run:(?:gh-77b1|gh-2|gh-3)$/.test(key)) own.push(key);
  }
  await direct.zrem("runs:index", RUN);
  if (own.length > 0) await direct.del(...own);
}

/** Two consoles over one Valkey and the same two files, a worker's refusals, and the open question of the run that was refused. */
async function world(t, { project = {}, member = (repo) => `github:${repo}`, triggers = (entry) => [entry] } = {}) {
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
  writeFileSync(files.projects, JSON.stringify({ version: 5, projects: [{ id: "web", members: [member(repo)], ...project }] }));
  writeFileSync(join(dir, "egress-allowlist.conf"), "api.anthropic.com\n");
  const env = { PATH: process.env.PATH, HOME: dir, VALKEY_URL: databaseUrl(), PI_LOGS_DIR: join(dir, "logs"), PI_TRIGGERS_FILE: files.triggers, PI_PROJECTS_FILE: files.projects, PI_CONSOLE_LISTEN: "127.0.0.1:0", PI_WORKER_NAME: "mini1" };

  const row = (host, over = {}) => ({ row: { host, reason: "unlisted", project: "web", automation: { mark: automationMark(entry), type: "label", flow: "frontend-fix" }, ...over }, jobId: RUN, at: NOW - MIN, first: true });
  const store = makeRefusalStore({ redis: direct, host: "mini1" });
  await store.record({ rows: [row("registry.yarnpkg.com"), row(BAD), row("[redacted].evil.example", { hidden: true })], untied: 2, held: 0 }, NOW);
  for (const jobId of ["gh-2", "gh-3"]) await store.record({ rows: [{ ...row("registry.yarnpkg.com"), jobId }], untied: 0, held: 0 }, NOW);

  // The run that was refused there, which asked to reach one of them and waits for an answer.
  const ran = { jobId: RUN, kind: "github", target: `${repo}#7`, project: "web", flow: "frontend-fix", triggerIndex: 0, triggerType: "label", outcome: "completed", reason: "awaiting-input", provider: "anthropic", model: "claude-sonnet-5-5", startedAt: new Date(NOW - 9 * MIN).toISOString(), endedAt: new Date(NOW - MIN).toISOString(), costUsd: 0.4 };
  const matched = { index: 0, type: "label", label: "pi" };
  const askerRun = askerRunDigest(parseTriggers(readFileSync(files.triggers, "utf8"), files.triggers)[0]);
  const ask = (hosts, { at = NOW - MIN, runId = RUN } = {}) => makeQuestionStore({ redis: direct, now: () => at }).publish({
    kind: "github", repo, target: { type: "issue", number: 7 }, flow: "frontend-fix", key: "registry", cue: "input", options: "free-text", mode: "fresh", runId, at, text: "May I reach the package registry?",
    request: { egressHosts: hosts }, triggerIndex: 0, asker: { flow: entry.run.flow, matched, run: askerRun },
    continueJob: { kind: "github", repo, flow: "frontend-fix", target: { type: "issue", number: 7, title: "", body: "" }, awaitInput: true, trigger: { event: "issues", action: "labeled", deliveryId: `d-${runId}`, matched } }, queue: "pi-jobs",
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
  const { direct, dir, entry, files, asked, err, one, two, both, wait } = await world(t);
  const first = await one.page("/fleet/network");
  const refused = text(first, "p-wnet-refused");
  assert.match(refused, /7 requests to at least 3 hosts, on 1 machine/, refused);
  assert.match(refused, /registry\.yarnpkg\.com on no list Fix frontend issues web on mini1 Refused 3 Runs 3 Last 1m 0?s? ?ago/, refused);
  assert.match(refused, /2 more requests could not be tied to one run/);
  assert.ok(first.includes("&lt;b&gt;canary&lt;/b&gt;.example.com") && !first.includes(BAD), "what a job typed is text");
  assert.match(text(first, "p-wnet-suggest"), /Allow registry\.yarnpkg\.com for Fix frontend issues/);
  assert.match(text(first, "p-wnet-states"), /No machine runs now/);
  assert.match(text(first, "p-wnet-lists"), /Everyone Allows api\.anthropic\.com/, "everyone's lists are this console's own folder's");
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
  assert.match(text(await one.page("/fleet/network", 1), "p-wnet-refused"), /refused 7 requests to at least 3 hosts/);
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

  // Allowed from its row: the next page of this console and of the other show the list, and the suggestion is gone.
  const allow = formsOf(first, "egress-allow").find((b) => b.level === "automation" && b.names === "registry.yarnpkg.com");
  const allowed = await both("egress-allow", allow);
  assert.equal(allowed.confirm?.status, 200, (allowed.confirm ?? allowed.preview).text);
  assert.deepEqual(JSON.parse(readFileSync(files.triggers, "utf8")).triggers[0], { ...entry, run: { ...entry.run, egress: { allow: ["registry.yarnpkg.com"] } } });
  for (const at of [one, two]) {
    const html = await at.page("/fleet/network?list=automation-0");
    assert.match(text(html, "p-wnet-refused"), /registry\.yarnpkg\.com a list allows it by now/);
    assert.match(text(html, "p-wnet-lists"), /Fix frontend issues Allows registry\.yarnpkg\.com Blocks nothing: it only allows/);
    const takeOff = formsOf(html, "egress-remove").filter((b) => typeof b.names === "string");
    assert.deepEqual(takeOff.map(({ pageDigest: _d, ...b }) => b), [{ level: "automation", index: 0, list: "allow", names: "registry.yarnpkg.com" }]);
    // This console also draws the undo of what was just done: the same press, taken as it is drawn.
    for (const undo of formsOf(html, "egress-remove")) assert.equal((await at.call("/api/act/egress-remove/preview", { cookie: at.cookies[0], body: undo })).status, 200, JSON.stringify(undo));
    assert.doesNotMatch(text(html, "p-wnet-suggest"), /yarnpkg/);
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

test("no other test file empties the database this one shares, which is what took its run away (#1416)", () => {
  const files = ["admin", "worker", "receiver", "gateway", "image/runner"].map((dir) => new URL(`../../${dir}/test/`, import.meta.url)).flatMap((dir) => readdirSync(dir, { recursive: true }).filter((f) => String(f).endsWith(".mjs")).map((f) => new URL(String(f), dir)));
  assert.ok(files.length > 300, "the files were found");
  const takes = new RegExp(`(?:pathname["']?\\s*[=:]\\s*|concat\\()["'\`]/${DATABASE}["'\`]|\\}/${DATABASE}[\`"']`);
  assert.ok(takes.test(`{ pathname: "/${DATABASE}" }`) && takes.test(`url.pathname = "/${DATABASE}"`));
  assert.deepEqual(files.filter((f) => { const source = readFileSync(f, "utf8"); return takes.test(source) && /flushdb|flushall/i.test(source); }).map((f) => f.pathname.split("/").at(-1)), []);
});
