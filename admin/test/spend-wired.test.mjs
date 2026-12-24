// Spend in a REAL console over a LIVE Valkey (issue #1361; VALKEY_TEST_URL, required in CI): the page a Confirm lands on shows what was
// just written. The assembly is kept for 30 s, and only here do the console's own cache and its own actions meet.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { runCli } from "../src/console/cli.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const VALKEY = process.env.VALKEY_TEST_URL;
if (!VALKEY && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS) throw new Error("spend-wired.test REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS is set");
// Database 6, which no test flushes (updates-wired's reason); the keys a console writes by serving at all are deleted again.
const databaseUrl = () => {
  const url = new URL(VALKEY);
  url.pathname = "/6";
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
    for (const pattern of ["console:audit", "bull:pi-jobs:*", "alloc:plan"]) {
      const keys = await direct?.keys(pattern).catch(() => []) ?? [];
      if (keys.length > 0) await direct.del(...keys).catch(() => {});
    }
    direct?.disconnect();
  }
});
