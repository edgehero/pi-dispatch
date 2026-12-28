// Spend in a REAL console over a LIVE Valkey (issue #1361; VALKEY_TEST_URL, required in CI): the page a Confirm lands on shows what was
// just written. The assembly is kept for 30 s, and only here do the console's own cache and its own actions meet.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { runCli } from "../src/console/cli.mjs";
import { makeOutcomeStore } from "@edgehero/pi-dispatch/outcome-store";
import { makeRunMirror } from "@edgehero/pi-dispatch/run-mirror";
import { OPUS, POOL_A, POOL_B, POOL_WORK, PRICES, ROLE_WORK, SONNET, followed as runsOf } from "./helpers/comparison-fixture.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const VALKEY = process.env.VALKEY_TEST_URL;
if (!VALKEY && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS) throw new Error("spend-wired.test REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS is set");
// Database 14, where no other file keeps a run: the runs, their outcomes and the plan have fixed names, which this file deletes again.
// Not 6: updates-wired keeps a run there, and each took the other's away. The shared queue's own key, which every console makes, stays.
const databaseUrl = () => {
  const url = new URL(VALKEY);
  url.pathname = "/14";
  return url.href;
};
const NOW = 1_800_000_000_000;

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

test("the page after a Confirm shows what was just written, not what was read before it", { skip: VALKEY ? false : "needs VALKEY_TEST_URL (CI sets it)", timeout: 60_000 }, async () => {
  let direct = null, running = null;
  let stop = () => {};
  try {
    direct = makeRedisClient(databaseUrl(), {});
    const dir = tempDir("spend-wired-");
    mkdirSync(join(dir, "logs"), { recursive: true });
    writeFileSync(join(dir, "triggers.json"), JSON.stringify({ triggers: [] }));
    const env = { PATH: process.env.PATH, HOME: dir, VALKEY_URL: databaseUrl(), PI_LOGS_DIR: join(dir, "logs"), PI_TRIGGERS_FILE: join(dir, "triggers.json"), PI_SUBSCRIPTIONS_FILE: join(dir, "subscriptions.json"), PI_CONSOLE_LISTEN: "127.0.0.1:0", PI_WORKER_NAME: "host-a", PI_DISPATCH_DEPLOYMENT_FILE: join(dir, "pointer.json") };
    const err = [], printed = [];
    const io = { env, now: () => NOW, uid: process.geteuid?.(), err: (line) => err.push(line) };
    assert.equal(await runCli(["token", "add", "--name", "ops", "--role", "operator", "--deployment", dir], { ...io, out: (line) => printed.push(line) }), 0, err.join("\n"));
    const token = printed.join("\n").match(/pdc_[A-Za-z0-9_-]+/)?.[0];
    const until = new Promise((resolve) => (stop = resolve));
    let listening;
    const up = new Promise((resolve) => (listening = resolve));
    running = runCli(["serve", "--deployment", dir], { ...io, out: () => {}, until, onListening: listening });
    const call = httpTo((await up).address().port);
    const login = await call("/login", { body: { token } });
    const cookie = [].concat(login.headers["set-cookie"]).map((c) => c.split(";")[0]).join("; ");
    const noPlan = async () => {
      const page = await call("/spend/breakdown", { cookie });
      assert.equal(page.status, 200, page.text.slice(0, 300));
      return page.text.includes("No plan is set up here");
    };
    const act = async (name, body) => {
      const preview = await call(`/api/act/${name}/preview`, { cookie, body });
      assert.equal(preview.status, 200, preview.text.slice(0, 400));
      const confirm = await call(`/api/act/${name}/confirm`, { cookie, body: { ticket: JSON.parse(preview.text).ticket } });
      assert.equal(confirm.status, 200, confirm.text.slice(0, 400));
    };
    // The clock stands still, so nothing here is shown because the 30 s ran out.
    assert.equal(await noPlan(), true);
    await act("plan-save", { was: "", id: "max-200", vendor: "anthropic", provider: "anthropic", amount: "200", currency: "USD" });
    assert.equal(await noPlan(), false, "the plan is there");
    await act("plan-remove", { id: "max-200" });
    assert.equal(await noPlan(), true, "and gone");
    // A split a manager wrote, on a deployment that names no envelope any more: it is said, removed, and then gone.
    const split = async () => {
      const { text } = await call("/spend/budget-split", { cookie });
      return { kept: text.includes("but a split is still stored"), none: text.includes("so there is no split"), remove: text.includes('data-action="split-remove"') };
    };
    assert.deepEqual(await split(), { kept: false, none: true, remove: false });
    await direct.set("alloc:plan", JSON.stringify({ v: 1, planId: "0123456789abcdef" }));
    await act("plan-save", { was: "", id: "max-200", vendor: "anthropic", provider: "anthropic", amount: "200", currency: "USD" });
    assert.deepEqual(await split(), { kept: true, none: false, remove: true });
    await act("split-remove", {});
    assert.equal(await direct.exists("alloc:plan"), 0);
    assert.deepEqual(await split(), { kept: false, none: true, remove: false });
    // Models > Change reads and writes the deployment's own file of checks (issue #1361), and an old page's form is refused.
    const seen = async () => { const page = await call("/spend/models/edit", { cookie }); assert.equal(page.status, 200, page.text.slice(0, 300)); return /name="seen" value="([a-f0-9]{64})"/.exec(page.text)[1]; };
    const first = await seen();
    const asks = { anthropic: false, openai: false, proxyUrl: "", noticeDays: "30", replacements: "", routes: "" };
    await act("model-checks-save", { ...asks, seen: first });
    assert.deepEqual(JSON.parse(readFileSync(join(dir, "model-proposals.json"), "utf8")), { version: 1, lifecycleProviders: [], noticeDays: 30 });
    assert.notEqual(await seen(), first, "the page after it is drawn from the file as it is now");
    assert.equal((await call("/api/act/model-checks-save/preview", { cookie, body: { ...asks, seen: first } })).status, 409, "a second person's form over the first's change");
    assert.equal((await call("/spend/models?days=90", { cookie })).status, 200);
    assert.deepEqual(err.filter((line) => /unexpected failure|TypeError/.test(line)), []);
  } finally {
    stop();
    await running?.catch(() => {});
    for (const pattern of ["console:audit", "alloc:plan"]) {
      const keys = await direct?.keys(pattern).catch(() => []) ?? [];
      if (keys.length > 0) await direct.del(...keys).catch(() => {});
    }
    direct?.disconnect();
  }
});

/** The body a page's own form sends for `action`, read from its markup by the rules of the browser script: an empty field that does not say it is sent is left out. */
function sentBy(page, action, chosen = {}) {
  const form = [...page.matchAll(/<form\b[^>]*data-action="([^"]+)"[^]*?<\/form>/g)].find((m) => m[1] === action)?.[0];
  assert.ok(form, `the page has a form for ${action}`);
  const body = {}, text = (v) => v.replaceAll("&quot;", '"').replaceAll("&amp;", "&");
  for (const [, attrs, inner] of form.matchAll(/<select\b([^>]*)>([^]*?)<\/select>/g)) {
    const name = /name="([^"]+)"/.exec(attrs)[1], options = [...inner.matchAll(/<option\b[^>]*value="([^"]*)"([^>]*)>/g)];
    const value = chosen[name] ?? (options.find(([, , rest]) => /\bselected\b/.test(rest)) ?? options[0])[1];
    assert.ok(options.some(([, v]) => v === value), `${name} offers ${value}`);
    if (value !== "") body[name] = value;
  }
  for (const [tag] of form.matchAll(/<input\b[^>]*>/g)) {
    const of = (attr) => tag.match(new RegExp(`\\s${attr}="([^"]*)"`))?.[1], [name, value, type] = [of("name"), text(of("value") ?? ""), of("data-type")];
    if (value === "" && !tag.includes("data-sends-empty")) continue;
    body[name] = type === "json" ? JSON.parse(value) : type === "list" ? value.split(/[\s,]+/).filter(Boolean) : value;
  }
  return body;
}

test("Adopt, as Models draws it, writes the role beside an automation with a pool, and its Undo puts it back (#1361, #1313)", { skip: VALKEY ? false : "needs VALKEY_TEST_URL (CI sets it)", timeout: 90_000 }, async (t) => {
  const DAY = 86_400_000, direct = makeRedisClient(databaseUrl(), {});
  // The fixture's work, on models the catalog knows: a role edit is checked against it.
  const real = { [POOL_B]: "openai/gpt-4o", [SONNET]: "anthropic/claude-sonnet-5-5" }, as = (ref) => real[ref] ?? ref;
  const work = (rows) => rows.map(([ref, end, count, next]) => [as(ref), end, count, ...(next ? [as(next)] : [])]), prices = Object.fromEntries(Object.entries(PRICES).map(([ref, usd]) => [as(ref), usd]));
  const pool = { strategy: "random", candidates: [POOL_A, as(POOL_B)] };
  const worlds = [runsOf(work(POOL_WORK), { now: NOW, prices, over: { modelWhy: "random", modelSelection: pool } }), runsOf(work(ROLE_WORK), { now: NOW, prices, from: 2001, over: { triggerIndex: 0, flow: "fix", modelRole: "editor", modelWhy: "primary" } })];
  const before = new Set(await direct.keys("*"));
  let stop = () => {}, running = null;
  t.after(async () => {
    stop(); await running?.catch(() => {});
    const mine = (await direct.keys("*")).filter((key) => !before.has(key) && /^(?:runs:|outcome|console:audit)/.test(key));
    if (mine.length > 0) await direct.del(...mine);
    direct.disconnect();
  });
  // What a worker that follows its runs left there, a run of each model on record since the window began.
  await makeOutcomeStore({ redis: direct, now: () => NOW - 85 * DAY, retentionDays: 90 }).initialize();
  const outcomes = makeOutcomeStore({ redis: direct, now: () => NOW, retentionDays: 90 }), mirror = makeRunMirror({ redis: direct, retentionDays: 90, now: () => NOW });
  for (const w of worlds) { for (const r of w.records) await mirror.mirror(r, r.jobId); for (const o of w.outcomes) await outcomes.create(o); }
  const dir = tempDir("models-wired-"), file = join(dir, "triggers.json");
  mkdirSync(join(dir, "logs"), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ version: 24, modelRoles: { default: { editor: OPUS } }, triggers: [
    { on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix", model: "role:editor" } },
    { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "review" } },
    { on: { type: "label", any: ["triage"] }, run: { kind: "github", flow: "triage", modelSelection: pool, models: pool.candidates } },
  ] }, null, 2)}\n`);
  const env = { PATH: process.env.PATH, HOME: dir, VALKEY_URL: databaseUrl(), PI_LOGS_DIR: join(dir, "logs"), PI_TRIGGERS_FILE: file, PI_CONSOLE_LISTEN: "127.0.0.1:0", PI_WORKER_NAME: "build1", PI_DISPATCH_DEPLOYMENT_FILE: join(dir, "pointer.json") };
  const err = [], printed = [], io = { env, now: () => NOW, uid: process.geteuid?.(), err: (line) => err.push(line) };
  assert.equal(await runCli(["token", "add", "--name", "ops", "--role", "operator", "--deployment", dir], { ...io, out: (line) => printed.push(line) }), 0, err.join("\n"));
  const until = new Promise((resolve) => (stop = resolve));
  let listening;
  const up = new Promise((resolve) => (listening = resolve));
  running = runCli(["serve", "--deployment", dir], { ...io, out: () => {}, until, onListening: listening });
  const call = httpTo((await up).address().port);
  const login = await call("/login", { body: { token: printed.join("\n").match(/pdc_[A-Za-z0-9_-]+/)?.[0] } });
  const cookie = [].concat(login.headers["set-cookie"]).map((c) => c.split(";")[0]).join("; ");
  const page = async (path) => { const got = await call(path, { cookie }); assert.equal(got.status, 200, got.text.slice(0, 300)); return got.text; };
  // Whether outcomes are followed is the worker's line in the deployment's `.env`, which Models' own switch changes: the page after it says
  // what the file says now, with no restart of the console, and offers the switch where it is off. What the machines followed still shows.
  const followed = async () => { const text = await page("/spend/models/all?days=30"); return { off: text.includes("own machine does not follow its runs"), form: text.includes('name="key" value="PI_OUTCOMES"'), shares: text.includes(">Paid, each merged<") }; };
  for (const [line, want] of [["PI_OUTCOMES=0", { off: true, form: true, shares: true }], ["PI_OUTCOMES=1", { off: false, form: false, shares: true }]]) {
    writeFileSync(join(dir, ".env"), `${line}\n`, { mode: 0o600 });
    assert.deepEqual(await followed(), want, line);
  }
  const roleNow = () => JSON.parse(readFileSync(file, "utf8")).modelRoles.default.editor;

  const models = await page("/spend/models/all?days=30");
  const link = /href="([^"]*\/spend\/models\/edit\?[^"]*)"[^>]*>(?:<[^>]*>)*\s*Adopt/.exec(models)?.[1].replaceAll("&amp;", "&");
  assert.ok(link, "an advice with its Adopt");
  const body = sentBy(await page(link), "model-role-edit", { scope: "default" });
  assert.deepEqual([body.role, body.model, body.comparison.days], ["editor", as(SONNET), 30]);
  // An advice of another time, or one nobody gave, writes nothing.
  assert.equal((await call("/api/act/model-role-edit/preview", { cookie, body: { ...body, comparison: { days: 30, digest: "0".repeat(64) } } })).status, 409);
  const act = async (name, of) => {
    const preview = await call(`/api/act/${name}/preview`, { cookie, body: of });
    assert.equal(preview.status, 200, preview.text.slice(0, 600));
    const confirm = await call(`/api/act/${name}/confirm`, { cookie, body: { ticket: JSON.parse(preview.text).ticket } });
    assert.equal(confirm.status, 200, confirm.text.slice(0, 600));
    return { preview: JSON.parse(preview.text), done: JSON.parse(confirm.text) };
  };
  const { done } = await act("model-role-edit", body);
  assert.equal(roleNow(), as(SONNET));
  assert.doesNotMatch(await page("/spend/models/all?days=30"), />\s*Adopt\s*</, "the role is on it now, so the page after it advises it no more");
  const late = await call("/api/act/model-role-edit/preview", { cookie, body });
  assert.deepEqual([late.status, JSON.parse(late.text).unchanged, JSON.parse(late.text).ticket], [200, true, undefined], "a second person's form of the same advice has nothing to confirm");
  await act(done.change.inverse.action, done.change.inverse.body);
  assert.equal(roleNow(), OPUS);
  assert.equal((await call("/api/act/model-role-edit/preview", { cookie, body: done.change.inverse.body })).status, 409, "an Undo of what is undone");
  assert.deepEqual(err.filter((line) => /unexpected failure|TypeError/.test(line)), []);
});
