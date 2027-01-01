import assert from "node:assert/strict";
import { test } from "node:test";
import { OPENED_KEPT_MS, SITES_OPENED_KEY, makeSitesOpened, markOf, openedBy, parseOpened } from "../src/sites-opened.mjs";

// INT-SITES-OPENED-KEY (issue #1872): who opened a site and when, for the line of a To do that met it.

const NOW = Date.parse("2027-01-01T12:00:00Z");
/** The four commands of a hash this module uses, over a map. */
function hash(at = {}) {
  const calls = [];
  const redis = {
    hgetall: async (key) => (calls.push(["hgetall", key]), { ...at }),
    hset: async (key, ...pairs) => { calls.push(["hset", key]); for (let i = 0; i < pairs.length; i += 2) at[pairs[i]] = pairs[i + 1]; },
    hdel: async (key, ...names) => { calls.push(["hdel", key, ...names]); for (const name of names) delete at[name]; },
    pexpire: async (key, ms) => { calls.push(["pexpire", key, ms]); },
  };
  return { redis, at, calls };
}

test("an opening is kept with its list, by whom and when, the newest of a host alone, and goes with the host when it is closed", async () => {
  const { redis, at, calls } = hash();
  let now = NOW;
  const store = makeSitesOpened({ redis, now: () => now });
  await store.opened({ names: ["parcels.example.com", ".docs.example"], level: "project", of: "web", by: "rob" });
  assert.deepEqual((await store.read()).rows, { "parcels.example.com": { level: "project", of: "web", by: "rob", at: NOW }, ".docs.example": { level: "project", of: "web", by: "rob", at: NOW } });
  now += 60_000;
  await store.opened({ names: ["parcels.example.com"], level: "everyone", by: "sam" });
  assert.deepEqual((await store.read()).rows["parcels.example.com"], { level: "everyone", of: null, by: "sam", at: now });
  await store.opened({ names: ["x.example"], level: "automation", of: "1f".repeat(8), by: "sam" });
  assert.equal((await store.read()).rows["x.example"].of, "1f".repeat(8));
  // Closed for one project, it stays known who opened it for everyone.
  await store.closed({ names: ["parcels.example.com"], level: "project", of: "web" });
  await store.closed({ names: ["x.example"], level: "automation", of: "2e".repeat(8) });
  assert.equal(Object.keys(at).length, 3);
  await store.closed({ names: ["parcels.example.com", "never.example"], level: "everyone" });
  assert.deepEqual(Object.keys(at).sort(), [".docs.example", "x.example"]);
  assert.ok(calls.every(([, key]) => key === SITES_OPENED_KEY));
  assert.ok(calls.some(([name, , ms]) => name === "pexpire" && ms === OPENED_KEPT_MS), "and the whole goes by itself");
});

test("what is older than it is kept, or that this console did not write, goes at the next opening and is never read", async () => {
  const line = (over) => JSON.stringify({ v: 1, level: "everyone", by: "rob", at: NOW - 1000, ...over });
  const { redis, at } = hash({ "old.example": line({ at: NOW - OPENED_KEPT_MS - 1 }), "young.example": line({}), "odd.example": "{", "later.example": line({ v: 2 }) });
  const store = makeSitesOpened({ redis, now: () => NOW });
  assert.deepEqual(Object.keys((await store.read()).rows).sort(), ["old.example", "young.example"]);
  await store.opened({ names: ["new.example"], level: "everyone", by: "rob" });
  assert.deepEqual(Object.keys(at).sort(), ["new.example", "young.example"]);
  for (const bad of ["", "null", "[]", line({ level: "fleet" }), line({ by: "Rob <b>" }), line({ at: "soon" }), line({ at: 0 }), line({ level: "project" })]) assert.equal(parseOpened(bad), null, bad);
});

test("nothing it does stops a press: a store that fails or does not answer is no error, and a name it could not read back is not written", async () => {
  const failing = makeSitesOpened({ redis: { hgetall: async () => { throw Object.assign(new Error("gone"), { code: "ECONNREFUSED" }); } } });
  assert.deepEqual(await failing.read(), { unread: "ECONNREFUSED" });
  assert.equal(await failing.opened({ names: ["a.example"], level: "everyone", by: "rob" }), false);
  const silent = makeSitesOpened({ redis: { hgetall: () => new Promise(() => {}), hdel: () => new Promise(() => {}) }, commandMs: 20 });
  assert.deepEqual(await silent.read(), { unread: "ETIMEDOUT" });
  assert.equal(await silent.closed({ names: ["a.example"], level: "everyone" }), false);
  const { redis, at, calls } = hash();
  await makeSitesOpened({ redis }).opened({ names: ["a.example"], level: "everyone", by: "No Such <name>" });
  await makeSitesOpened({ redis }).opened({ names: [], level: "everyone", by: "rob" });
  await makeSitesOpened({ redis }).closed({ names: [], level: "everyone" });
  assert.deepEqual([at, calls], [{}, []]);
});

test("two automations that are known by the same mark get no name: whose opening it was can't be told", async () => {
  const on = (repository, tag = "pi") => ({ on: { type: "label", any: [tag] }, run: { kind: "azure", repository, flow: "fix" } });
  const entries = [on("api"), on("shop"), on("docs", "write")];
  assert.deepEqual([markOf(entries, 0), markOf(entries, 1)], [null, null]);
  assert.match(markOf(entries, 2), /^[0-9a-f]+$/);
  const { redis, at } = hash();
  const store = makeSitesOpened({ redis, now: () => NOW });
  await store.opened({ names: ["a.example"], level: "automation", of: markOf(entries, 1), by: "rob" });
  assert.deepEqual(at, {}, "nothing is kept of it");
  assert.equal(openedBy({ "a.example": { level: "automation", of: "1f", by: "rob", at: NOW } }, { host: "a.example", open: { level: "automation", index: 0 }, mark: null }), null);
});

test("a name is said only of the list that lets the site in now", () => {
  const row = { level: "project", of: "web", by: "rob", at: NOW };
  const rows = { "a.example": row, "b.example": { ...row, level: "automation", of: "1f".repeat(8) }, "c.example": { ...row, level: "everyone", of: null } };
  const who = { by: "rob", at: NOW };
  assert.deepEqual(openedBy(rows, { host: "a.example", open: { level: "project", project: "web" } }), who);
  assert.deepEqual(openedBy(rows, { host: "b.example", open: { level: "automation", index: 5 }, mark: "1f".repeat(8) }), who, "wherever its row moved to");
  assert.deepEqual(openedBy(rows, { host: "c.example", open: { level: "everyone" } }), who);
  for (const site of [{ host: "a.example" }, { host: "a.example", open: { level: "project", project: "shop" } }, { host: "a.example", open: { level: "everyone" } }, { host: "b.example", open: { level: "automation", index: 3 }, mark: "2e".repeat(8) }, { host: "toString", open: { level: "everyone" } }]) assert.equal(openedBy(rows, site), null, JSON.stringify(site));
  assert.equal(openedBy(null, { host: "a.example", open: { level: "everyone" } }), null);
});
