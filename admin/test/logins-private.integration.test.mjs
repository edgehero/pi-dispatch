/**
 * What a person called a login, the plan they wrote on it and the slot of its credit's key are an operator's to read (issues #1605 and
 * #1606): the real console over real HTTP, on a Valkey that holds what two machines publish, asked everything it answers by a viewer's
 * session, an agent token's and an operator's. The last proves that the words are there to be found.
 *
 * The Valkey is VALKEY_TEST_URL's database 10, which other files are on too: what this one writes is removed by its name.
 * The audit's mirror (`console:audit`) is read here too and left standing: console-run-log.integration.test.mjs waits for its own rows in it.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { HOST_SET, hostKey } from "@edgehero/pi-dispatch/host-registry";
import { makeRecordWriter } from "@edgehero/pi-dispatch/run-history";
import { SKILL_ASKS_KEY } from "@edgehero/pi-dispatch/skill-asks";
import { subscriptionStatusKey } from "@edgehero/pi-dispatch/subscription-status";
import { PAGES } from "../src/console/pages.mjs";
import { deploymentOn, servedConsole } from "./helpers/console-serve.mjs";
import { loginsFixture } from "./helpers/logins-fixture.mjs";

const BASE = process.env.VALKEY_TEST_URL;
const STORE = BASE ? String(Object.assign(new URL(BASE), { pathname: "/10" })) : null;
const HOSTS = ["mini1", "mini2"];
/** No word of these is a part of another text the console writes. */
const WORDS = { names: ["Zilver login", "Koper login"], plans: ["Gouden plan", "Groene plan"], slots: ["PI_PLAN_CREDIT_KEY_ZILVER"], address: ["someone@example.invalid"] };
/** Every page there is, by the console's own table, so one that comes later is asked too. */
const WITH = { dispatchers: ["?id=none"], run: ["?id=gh-1", "?id=gh-2"], host: ["?name=mini1"], "host-disk": ["?name=mini1"], "host-settings": ["?name=mini1"], "host-retire": ["?name=mini1"], artifact: ["?id=gh-1"] };
const PAGES_ASKED = Object.entries(PAGES).flatMap(([name, { path }]) => (WITH[name] ?? [""]).map((query) => `${path.replace(":index", "1").replace("/:item", name === "task" ? "/github%3Aacme%2Fweb%23516" : "/item-1").replace(":id", "web").replace(":name", "desk")}${query}`));
const APIS = ["/api/state", "/api/run?id=gh-1", "/api/run?id=gh-2", "/api/spend", "/api/spend?range=30d", "/api/zero-touch", "/api/outcomes", "/api/lifecycle-feed"];

test("a viewer and an agent token read a login's id at most, in no page, address, log, audit row or run record its name, plan, key slot or account", { skip: BASE ? false : "needs VALKEY_TEST_URL", timeout: 240_000 }, async (t) => {
  const redis = makeRedisClient(STORE), now = Date.now();
  t.after(async () => { await redis.srem(HOST_SET, ...HOSTS); await redis.del(...HOSTS.flatMap((host) => [hostKey(host), subscriptionStatusKey(host)]), SKILL_ASKS_KEY); redis.disconnect(); });
  const { text } = loginsFixture(now, (s, { row }) => {
    Object.assign(row("claude-team"), { name: WORDS.names[0], plan: WORDS.plans[0], account: WORDS.address[0], email: WORDS.address[0] });
    row("claude-team").credit.slot = WORDS.slots[0];
    row("claude-team").credit.key = "ok";
    Object.assign(row("claude-own"), { name: WORDS.names[1], plan: WORDS.plans[1] });
  });
  for (const host of HOSTS) {
    const beat = { version: "5.9.0", image: "pi-job:latest", concurrency: "2", pid: "1", beatAt: String(now), startedAt: String(now - 3_600_000), jobs: "[]" };
    await redis.sadd(HOST_SET, host);
    await redis.hset(hostKey(host), beat);
    const connections = text.connections.filter((row) => row.ownerHost === host || host === "mini1").map((row) => (row.ownerHost === host ? row : { id: row.id, provider: row.provider, ownerHost: row.ownerHost, state: "other-host", active: false }));
    await redis.set(subscriptionStatusKey(host), JSON.stringify({ state: "ready", partial: false, connections, bindings: host === "mini1" ? { anthropic: "claude-team" } : {} }), "PX", 600_000);
  }
  const run = { kind: "github", flow: "fix", maxCostUsd: "2.00", planCredit: true, logins: { anthropic: "claude-team" } };
  const dep = deploymentOn(STORE, { triggers: [{ on: { type: "label", any: ["pi"] }, run }], prefix: "logins-private-" });
  writeFileSync(join(dep.dir, ".env"), `${readFileSync(join(dep.dir, ".env"), "utf8")}${WORDS.slots[0]}=not-a-key\nPI_PROJECTS_FILE=${join(dep.dir, "projects.json")}\n`);
  // A project and an always-on automation that chose a login too, so their pages are there to be asked.
  const desk = { purpose: "sorts new issues", image: `ghcr.io/edgehero/pi-job@sha256:${"e".repeat(64)}`, command: "/triage", folder: join(dep.dir, "desk"), worker: "mini1", venue: "local", project: "web", models: ["anthropic/claude-opus-4-1"], dayHoldUsd: "1", logins: { anthropic: "claude-team" } };
  writeFileSync(dep.triggersPath, JSON.stringify({ version: 24, triggers: [{ on: { type: "label", any: ["pi"] }, run }], residents: { desk } }));
  writeFileSync(join(dep.dir, "projects.json"), JSON.stringify({ version: 5, projects: [{ id: "web", members: ["github:acme/web"], logins: { anthropic: "claude-team" } }] }));
  const record = makeRecordWriter({ logsDir: dep.logsDir });
  const base = { kind: "github", target: "acme/web#516", host: "mini1", backend: "local", flow: "fix", provider: "anthropic", model: "claude-opus-4-1", outcome: "completed", reason: null, attempt: 1, startedAt: new Date(now - 600_000).toISOString(), endedAt: new Date(now - 60_000).toISOString() };
  // One row brings more than an id, which no worker writes: what reads a record may not hand it on either.
  await record({ ...base, jobId: "gh-1", logins: [{ provider: "anthropic", id: "claude-team", why: "automation", name: WORDS.names[0], plan: WORDS.plans[0] }], mainCredential: { source: "subscription" }, notionalProviders: ["anthropic"] });
  await record({ ...base, jobId: "gh-2", target: "acme/web#517", logins: [{ provider: "anthropic", id: "claude-own", why: "next" }], mainCredential: { source: "plan-credit" }, planCredit: { login: "claude-own", start: now - 86_400_000, end: now + 86_400_000, reservedMicros: 2_000_000, settledMicros: 420_000, basis: "metered" } });

  const served = await servedConsole(dep);
  t.after(() => served.stop());
  const all = Object.values(WORDS).flat();
  const found = async (role, path) => {
    const got = await served.ask(path, { cookie: served.cookies[role] });
    assert.ok([200, 400, 403, 404].includes(got.status), `${role} ${path}: ${got.status}`);
    return { status: got.status, words: all.filter((word) => got.text.includes(word)), ids: ["claude-team", "claude-own"].filter((id) => got.text.includes(id)) };
  };
  const missing = [], reads = { viewer: [], agent: [], operator: [] };
  for (const path of [...PAGES_ASKED, ...APIS]) for (const role of ["viewer", "agent", "operator"]) {
    const got = await found(role, path);
    if (role !== "operator") assert.deepEqual(got.words, [], `${role} ${path}`);
    if (path.startsWith("/api/")) assert.deepEqual(got.words, [], `${role} ${path}: an address for a program names no login, whoever asks`);
    if (got.words.some((word) => WORDS.names.includes(word)) || (role !== "operator" && got.ids.length > 0)) reads[role].push(path);
    if (role === "operator" && got.status !== 200) missing.push(path);
  }
  assert.deepEqual(missing, ["/runs/kept?id=gh-1", "/automation/watch/board", "/goals/web", "/projects/web/roadmap/item-1"], "the pages of what is not in this deployment; every other one was read");
  assert.ok(reads.operator.includes("/settings/connections") && reads.operator.includes("/spend") && reads.operator.includes("/automation/triggers/1/edit") && reads.operator.includes("/projects/web/settings/money"), `an operator reads the names, or this proves nothing: ${reads.operator}`);
  assert.ok(reads.viewer.includes("/settings/connections") && reads.viewer.includes("/projects/web/settings/money") && !reads.agent.includes("/projects/web/settings/money") && reads.viewer.includes("/api/run?id=gh-1") && reads.viewer.includes("/api/spend"), `a viewer reads the ids: ${reads.viewer}`);
  // A change of a name, refused since no worker is there: its row and the console's log say which login and never the text.
  const asked = await served.preview("host-auth-edit", { host: "mini1", connection: "claude-team", name: WORDS.names[1], plan: WORDS.plans[1] });
  assert.notEqual(asked.status, 200);
  for (const role of ["viewer", "agent"]) assert.equal((await served.preview("host-auth-edit", { host: "mini1", connection: "claude-team", name: "x" }, { cookie: served.cookies[role] })).status, 403);
  const files = readdirSync(dep.logsDir, { recursive: true, withFileTypes: true }).filter((file) => file.isFile()).map((file) => join(file.parentPath, file.name));
  const written = [["the console's log", served.out()], ["the audit's mirror", JSON.stringify(await redis.lrange("console:audit", 0, -1))], ...files.map((file) => [file.slice(dep.logsDir.length + 1), readFileSync(file, "utf8")])];
  assert.ok(written.some(([, body]) => body.includes("host-auth-edit")) && written[1][1].includes("host-auth-edit"), "the asks are in the audit and its mirror");
  assert.ok(written.some(([name, body]) => name.includes("gh-1") && body.includes("claude-team")), "and the runs in their records");
  // gh-1's file is as this test wrote it, with a name no worker writes (`recordedLogins`, held by worker/test/role-choice-record.test.mjs), so that
  // every reader above met one.
  for (const [name, body] of written.filter(([file]) => file !== "gh-1.json")) assert.deepEqual(all.filter((word) => body.includes(word)), [], name);
});
