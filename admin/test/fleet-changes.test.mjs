/**
 * What the pages that change the fleet read and say (issue #1361): the reader beside the snapshot (`fleet-changes-read.mjs`), and the
 * words of the pages to add, retire, rename and upgrade where a wrong one would send a person the wrong way.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { systemdReading } from "@edgehero/pi-dispatch/env-file";
import { hostChangingKey } from "@edgehero/pi-dispatch/machine-names";
import { consoleQueueConnection, hostQueueName, makeQueue } from "@edgehero/pi-dispatch/queue";
import { BOUND_WORDS, MACHINE_ACTIONS } from "../src/console/machine-actions.mjs";
import { hostRetiredKey } from "@edgehero/pi-dispatch/machine-journal";
import { makeGoneMachines } from "../src/gone-machines.mjs";
import { ENDED_SHOWN_MS, makeFleetChangeReads, valkeyPlace } from "../src/console/fleet-changes-read.mjs";
import { newFleetUpgrade } from "../src/fleet-upgrade.mjs";
import { FLEET_DRAW } from "./helpers/fleet-goldens.mjs";
import { parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { dataUnread } from "../src/console/panels/common.mjs";
import { upgradeBars, upgradeLine, upgradeOrder } from "../src/console/panels/fleet-upgrade.mjs";
import { retired, upgradeRead, upgradeRecord, valkeyAt } from "./helpers/fleet-change-fixture.mjs";
import { wordsOf } from "./helpers/real-console.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { clockHtml } from "../src/console/when.mjs";

const AT = 1_800_000_000_000;
/** The words as they are read, a tag no space. */
const plain = (html) => String(html).replace(/<[^>]*>/g, "");
const clock = (ms) => plain(clockHtml(ms, AT));
/** Redis as the reader uses it, over a Map, with what was asked of it. */
function mapRedis(entries = {}) {
  const kept = new Map(Object.entries(entries)), asked = [];
  return {
    kept, asked,
    scan: async (_cursor, _match, pattern) => { asked.push("scan"); return ["0", [...kept.keys()].filter((k) => k.startsWith(pattern.slice(0, -1)))]; },
    mget: async (...keys) => { asked.push("mget"); return keys.map((k) => kept.get(k) ?? null); },
    get: async (key) => kept.get(key) ?? null,
  };
}

test("valkeyPlace: the address whole but for its password, by each of the four schemes, what is this machine alone, and null for text that is no address", () => {
  const plain = { scheme: "redis", user: null, db: null, encrypted: false, inUrl: false };
  assert.deepEqual(valkeyPlace(null), { ...plain, host: "127.0.0.1", port: 6379, local: true });
  assert.deepEqual(valkeyPlace("redis://:s3cret@10.0.0.5:6380/2"), { ...plain, host: "10.0.0.5", port: 6380, db: "2", local: false, inUrl: true });
  assert.deepEqual(valkeyPlace("rediss://valkey.lan"), { ...plain, scheme: "rediss", host: "valkey.lan", port: 6379, local: false, encrypted: true });
  for (const [scheme, encrypted] of [["redis", false], ["rediss", true], ["valkey", false], ["valkeys", true]]) {
    const got = valkeyPlace(`${scheme}://fleet%40ops:s3cret@valkey.lan:6399`);
    assert.deepEqual(got, { scheme, user: "fleet%40ops", host: "valkey.lan", port: 6399, db: null, local: false, encrypted, inUrl: true });
    assert.doesNotMatch(JSON.stringify(got), /s3cret/);
  }
  assert.equal(valkeyPlace("redis://[::1]:6379").local, true);
  for (const bad of ["10.0.0.5:6379", "http://10.0.0.5", "redis://", "nonsense"]) assert.equal(valkeyPlace(bad), null, bad);
});

test("valkey: a file that was not read is unread, an address of this very machine is here, and only a local one asks how its change ended", () => {
  const of = (env, over = {}) => makeFleetChangeReads({ readEnv: () => ({ env, unread: [] }), self: () => "m1", hostSetup: () => true, finished: () => "closed", interfaces: () => ({ en0: [{ address: "10.0.0.5" }] }), ...over }).valkey();
  assert.deepEqual(of({ PI_VALKEY_LISTEN: "10.0.0.5" }), { scheme: "redis", user: null, host: "127.0.0.1", port: 6379, db: null, local: true, encrypted: false, inUrl: false, here: true, listen: "10.0.0.5", self: "m1", hostSetup: true, finished: "closed" });
  assert.deepEqual([of({ VALKEY_URL: "redis://10.0.0.5:6379" }).here, of({ VALKEY_URL: "redis://10.0.0.5:6379" }).finished], [true, null]);
  assert.equal(of({ VALKEY_URL: "redis://10.0.0.6:6379" }).here, false);
  assert.deepEqual(of({}, { readEnv: () => ({ env: {}, unread: ["VALKEY_URL"] }) }), { unread: true });
  assert.deepEqual(of({}, { readEnv: () => { throw new Error("EACCES"); } }), { unread: true });
  assert.deepEqual(of({ VALKEY_URL: "not an address" }), { unread: true });
  // A console that cannot tell its own name says so, and does not throw.
  assert.equal(of({}, { self: () => { throw new Error("no name"); } }).self, null);
});

test("changes: who is renamed or retired and how a retirement ended, a day long; a live load scans nothing, and a failed read is unread", async () => {
  let now = AT;
  const redis = mapRedis({
    [hostChangingKey("m1")]: "rename", [hostChangingKey("m2")]: "retire", [hostChangingKey("m3")]: "another-word",
    [hostRetiredKey("m2")]: JSON.stringify(retired({ host: "m2", at: AT - 1000 })), [hostRetiredKey("m4")]: JSON.stringify(retired({ host: "m4", at: AT - 1000 })),
    [hostRetiredKey("m5")]: JSON.stringify(retired({ host: "m5", at: AT - ENDED_SHOWN_MS })), [hostRetiredKey("m6")]: "{not json", [hostRetiredKey("m7")]: JSON.stringify(retired({ host: "another", at: AT })),
  });
  const reads = makeFleetChangeReads({ redis, now: () => now });
  // A live load knows only the rows' names, and scans no keyspace.
  assert.deepEqual(await reads.changes([{ name: "m1" }], { live: true }), { changing: [{ host: "m1", op: "rename" }], ended: [] });
  assert.deepEqual(redis.asked, ["mget"]);
  const got = await reads.changes([{ name: "m1" }]);
  assert.deepEqual(got.changing, [{ host: "m1", op: "rename" }, { host: "m2", op: "retire" }]);
  assert.deepEqual(got.ended.map((r) => r.host), ["m4"], "not one that leaves again, that is a day old, that does not read or that is of another");
  // One scan (of two kinds of key) a minute, however often a person asks.
  await reads.changes([]);
  assert.equal(redis.asked.filter((x) => x === "scan").length, 2);
  now += 60_000;
  await reads.changes([]);
  assert.equal(redis.asked.filter((x) => x === "scan").length, 4);
  // What is kept of every machine that ever retired takes no place from the ones of today, however many there are.
  const years = Object.fromEntries(Array.from({ length: 700 }, (_, i) => [hostRetiredKey(`a${i}`), JSON.stringify(retired({ host: `a${i}`, at: AT - 400 * ENDED_SHOWN_MS }))]));
  const many = makeFleetChangeReads({ redis: mapRedis({ ...years, [hostRetiredKey("z1")]: JSON.stringify(retired({ host: "z1", at: AT - 1000 })) }), now: () => AT });
  assert.deepEqual((await many.changes([])).ended.map((r) => r.host), ["z1"]);
  redis.mget = async () => { throw new Error("down"); };
  assert.deepEqual(await reads.changes([]), { unread: true });
  assert.deepEqual(await makeFleetChangeReads({}).changes([]), { unread: true });
  assert.deepEqual(await makeFleetChangeReads({ redis: mapRedis(), now: () => now }).changes([]), { changing: [], ended: [] });
});

test("leaving: unread is never free, for each part that did not read", async () => {
  assert.deepEqual(await makeFleetChangeReads({}).leaving("m1"), { unread: true });
  const redis = mapRedis();
  const gone = (over) => ({ facts: async () => ({ facts: { live: false, bound: [], failed: 0, cut: 0, upgrading: false } }), ...over });
  assert.deepEqual(await makeFleetChangeReads({ redis, gone: gone() }).leaving("m1"), { live: false, bound: [], failed: 0, cut: 0, upgrading: false, changing: null });
  assert.deepEqual(await makeFleetChangeReads({ redis, gone: gone({ facts: async () => ({ unknown: true }) }) }).leaving("m1"), { unknown: true, changing: null });
  assert.deepEqual(await makeFleetChangeReads({ redis, gone: gone({ facts: async () => { throw new Error("down"); } }) }).leaving("m1"), { unread: true });
  assert.deepEqual(await makeFleetChangeReads({ redis: { ...redis, get: async () => { throw new Error("down"); } }, gone: gone() }).leaving("m1"), { unread: true });
  // What a page that stays open asks again within five seconds is the answer it had, and whether it is changing is read each time.
  let asked = 0, now = AT;
  const reads = makeFleetChangeReads({ redis, now: () => now, gone: gone({ facts: async () => { asked += 1; return { unknown: true }; } }) });
  await reads.leaving("m1"); await reads.leaving("m1");
  redis.kept.set(hostChangingKey("m1"), "retire");
  assert.deepEqual([await reads.leaving("m1"), asked], [{ unknown: true, changing: "retire" }, 1]);
  now += 5_000;
  await reads.leaving("m1");
  assert.equal(asked, 2);
  // Issue #1715: jobs this console just gave away are not still there on its next look.
  reads.forget("m1");
  await reads.leaving("m1");
  assert.equal(asked, 3);
});

test("gone machines: who keeps what holds a machine is told of a move, also of one that broke off", async () => {
  const told = [];
  const away = makeGoneMachines({ redis: { hgetall: async () => { throw new Error("down"); }, smembers: async () => { throw new Error("down"); } }, url: "redis://127.0.0.1:1", open: () => ({ close: async () => {} }), moved: (host) => told.push(host) });
  await assert.rejects(away.give("m1", ["gh-1"]));
  assert.deepEqual(told, ["m1"]);
});

test("leaving: how long a machine that is changing is without a row, by this console's looks, and from anew once it reports", async () => {
  let now = AT, up = false;
  const redis = mapRedis({ [hostChangingKey("m1")]: "retire" });
  const reads = makeFleetChangeReads({ redis, now: () => now, gone: { facts: async () => ({ facts: { live: up, bound: [], failed: 0, cut: 0, upgrading: false } }), reads: {}, automations: async () => [] } });
  const away = async () => (await reads.leaving("m1")).awayMs;
  assert.equal(await away(), 0);
  now += 95_000;
  assert.equal(await away(), 95_000);
  redis.kept.delete(hostChangingKey("m1"));
  assert.equal(await away(), undefined);
  redis.kept.set(hostChangingKey("m1"), "retire");
  assert.equal(await away(), 0);
});

test("upgrade: the record with what is left once it is over, a refused run that ran again not among them", async () => {
  const record = { ...newFleetUpgrade({ to: "5.9.0", by: "ann", at: 1_000, pausedBefore: [], machines: [{ name: "m1", from: "5.8.1" }] }) };
  const service = (over = {}) => ({ version: "5.9.0", consoleManaged: () => true, read: async () => ({ record }), skewed: async (...at) => { service.at = at; return { runs: [{ jobId: "a" }, { jobId: "b" }], short: true }; }, reruns: async () => ({ a: "a.r1" }), ...over });
  const of = (svc) => makeFleetChangeReads({ upgrade: () => svc, self: () => "m1" }).upgrade();
  assert.deepEqual(await of(service()), { record, stranded: false, unreadable: false, version: "5.9.0", managed: true, self: "m1" });
  const over = { ...record, state: "ended", resumedAt: 2_000, endedAt: 3_000 };
  assert.deepEqual((await of(service({ read: async () => ({ record: over }) }))).left, { runs: ["b"], claimed: 1, short: true });
  assert.deepEqual(service.at, [1_000, 3_000]);
  // The record was read and the runs were not: the first is drawn, the second says so.
  const half = await of(service({ read: async () => ({ record: over }), skewed: async () => { throw new Error("down"); } }));
  assert.deepEqual([half.record.state, half.left], ["ended", { unread: true }]);
  assert.deepEqual(await of(service({ read: async () => { throw new Error("down"); } })), { unread: true });
  assert.deepEqual(await of(null), { unread: true });
});

const BASE = process.env.VALKEY_TEST_URL;
if (!BASE && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("fleet-changes REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
const skip = BASE ? false : "needs VALKEY_TEST_URL";
// Database 2, which no test flushes: every key and queue here carries this file's own names. Not 8, which the page renders need empty.
const live = BASE ? (() => { const u = new URL(BASE); u.pathname = "/2"; return u.toString(); })() : null;
const client = live ? makeRedisClient(live) : null;
const KEYS = ["pd-fc-a", "pd-fc-b"].flatMap((n) => [hostChangingKey(n), hostRetiredKey(n)]);
after(async () => { if (client) { await client.del(...KEYS); client.disconnect(); } });

test("over a real Valkey: a name nobody has is unknown, and a retirement is found by its key alone", { skip }, async () => {
  await client.del(...KEYS);
  await client.set(hostChangingKey("pd-fc-a"), "retire");
  await client.set(hostRetiredKey("pd-fc-b"), JSON.stringify(retired({ host: "pd-fc-b", at: Date.now() })));
  const reads = makeFleetChangeReads({ redis: client, gone: makeGoneMachines({ redis: client, url: live }) });
  const got = await reads.changes([]);
  assert.ok(got.changing.some((c) => c.host === "pd-fc-a" && c.op === "retire"));
  assert.ok(got.ended.some((r) => r.host === "pd-fc-b"));
  assert.deepEqual(await reads.leaving("pd-fc-nobody"), { unknown: true, changing: null });
});

test("over a real Valkey: Valkey's own machine is not retired as gone where this console knows it, another is, and where it cannot tell it says so", { skip }, async () => {
  const names = ["pd-fc-holder", "pd-fc-other"];
  const keys = names.flatMap((n) => [hostChangingKey(n), hostRetiredKey(n)]);
  const queues = names.map((n) => makeQueue(consoleQueueConnection(live), { name: hostQueueName(n), metaWrite: false }));
  const clear = async () => { await client.del(...keys); for (const q of queues) await q.obliterate({ force: true }); };
  const at = (over) => makeGoneMachines({ redis: client, url: live, valkeyAt: () => valkeyAt({ self: names[0], ...over }) });
  const action = MACHINE_ACTIONS.find((a) => a.name === "host-retire-gone");
  const ctx = (goneMachines) => ({ session: { name: "ann" }, now: () => Date.now(), a: { goneMachines } });
  try {
    await clear();
    // Cut short while it retired: the mark stands, its queue is paused, and it does not report.
    for (const [i, n] of names.entries()) { await queues[i].pause(); await client.set(hostChangingKey(n), "retire"); }
    const here = at({});
    const refused = await action.preview({ host: names[0] }, ctx(here));
    assert.equal(refused.refusal, `${names[0]} holds the Valkey every machine reads, so it is not retired from here. Nothing was changed.`);
    assert.deepEqual(await here.retire({ host: names[0], jobs: "none", by: "ann" }), { state: "refused", reason: "holds-valkey" });
    for (const [over, address] of [[{ local: false, here: false, host: "10.0.0.5", port: 6380 }, "10.0.0.5:6380"], [{ unread: true }, "an address this console could not read"]]) {
      const maybe = await action.preview({ host: names[0] }, ctx(at(over)));
      assert.ok(maybe.summary.includes(`Whether ${names[0]} holds the Valkey every machine reads cannot be told from here. Valkey answers at ${address}: if that is ${names[0]}, do not do this. That machine is on then, and only its worker does not report: start that instead.`), maybe.refusal);
    }
    const seen = await action.preview({ host: names[1] }, ctx(here));
    assert.doesNotMatch(seen.summary.join("\n"), /holds the Valkey/);
    assert.deepEqual(await action.apply({ payload: seen.payload }, ctx(here)), { ok: true, state: "applied", host: names[1] });
    assert.equal(await client.get(hostChangingKey(names[1])), null, "what was cut short is over");
    assert.equal(JSON.parse(await client.get(hostRetiredKey(names[1]))).from, "console");
  } finally { await clear(); for (const q of queues) await q.close(); }
});

// ---- the pages ------------------------------------------------------------------------------------------------------------------

const drawn = async (state) => { const page = await FLEET_DRAW[state](); return page.slice(page.indexOf("<main"), page.indexOf("</main>")); };
const actions = (page) => [...page.matchAll(/data-action="([a-z-]+)"/g)].map((m) => m[1]);
const say = async (state) => wordsOf(await drawn(state)).replace(/\s+/g, " ");

test("Retire: no button on the machine that holds Valkey, while it leaves, is renamed or an upgrade is open, or where nothing was read", async () => {
  const ops = ["host-retire", "host-rename", "host-retire-gone"];
  const has = async (state) => actions(await drawn(state)).filter((a) => ops.includes(a));
  for (const state of ["valkey", "changing", "renaming", "upgrading", "unread", "no-snapshot", "read-only", "retired"]) assert.deepEqual(await has(`host-retire-${state}.operator`), [], state);
  // Each stands twice (issue #1715): on the page with what pi-dispatch would choose, and behind it with every choice.
  assert.deepEqual((await has("host-retire.operator")).sort(), ["host-rename", "host-rename", "host-retire", "host-retire"]);
  assert.deepEqual(await has("host-retire-gone.operator"), ["host-retire-gone", "host-retire-gone"]);
});

test("Retire: what was not read is not known, never nothing bound", async () => {
  const unread = await say("host-retire-unread.operator");
  assert.match(unread, /It was not read\./);
  assert.doesNotMatch(unread, /Nothing that this page can see/);
  assert.match(await say("host-retire-free.operator"), /Nothing that this page can see/);
});

const retirePage = async ({ row = {}, leaving = {}, name = "m1", hosts, retiredAt = null, readOnly = false, degraded = null } = {}) => {
  const hostBudgets = hosts ?? [{ name, staleMs: 1_000, hostRequests: 1, sandboxes: [], sandboxesMore: 0, sandboxRetentionHours: 24, mcpSignIns: [], ...row }];
  const data = { now: AT, page: "host-retire", hostName: name, snapshot: { hostBudgets, queue: { fleetDegraded: degraded }, hostsReadAt: AT, doctor: { hosts: [] } }, leaving: { live: true, bound: [], failed: 0, automations: [], changing: null, ...leaving }, valkeyAt: valkeyAt({ self: "mini1" }), fleetUpgrade: { record: null }, machine: { disk: null, retired: retiredAt }, hostHistory: { records: [] } };
  const got = await renderPage("host-retire", { query: { name }, session: { name: "ops", role: "operator" }, data, readOnly, theme: null, maxStreams: 4 });
  const page = String(got.html);
  return page.slice(page.indexOf("<main"), page.indexOf("</main>"));
};
const flat = (html) => plain(html.replace(/<\/(?:td|th|li|p|h2|h3|div|tr)>/g, " ")).replaceAll("&#39;", "'").replace(/\s+/g, " ");
const HOUR = 3_600_000;

test("Retire: each finished run's workspace stands with its run and its time, the last one too, and the way to have them go sooner", async () => {
  const sandboxes = [{ id: "gh-late", v: "local", until: AT + 6 * HOUR, pin: false }, { id: "gh-pin", v: "local", until: AT + 72 * HOUR, pin: true }, { id: "gh-over", v: "local", until: AT - HOUR, pin: false }, { id: "sb-1", v: "local", until: AT + HOUR, pin: false, prepared: true }, { id: "sha256:0123456789abcdef", v: "local", until: null, pin: false }];
  const html = await retirePage({ row: { sandboxes: sandboxes.slice(0, 4), sandboxesMore: 2 } });
  const text = flat(html);
  assert.match(text, new RegExp(`6 finished runs' workspaces are kept on it gh-late, gh-pin, gh-over, sb-1 and 2 more each goes at its own time, which stands below`));
  assert.ok(text.includes(`Run Kept until gh-over its time was over ${clock(AT - HOUR)} sb-1, prepared by hand ${clock(AT + HOUR)} gh-late ${clock(AT + 6 * HOUR)} gh-pin pinned until ${clock(AT + 72 * HOUR)}`), text);
  assert.ok(text.includes(`The last of those listed: ${clock(AT + 72 * HOUR)}. Its worker then removes it in its next sweep, once a day as shipped, or when it starts.`), text);
  assert.match(text, /2 older ones not listed here\. On that machine, pi-dispatch sandbox --list shows them\./);
  assert.match(html, /href="\/fleet\/host\/settings\?name=m1#p-whsc-f4"/);
  assert.match(text, /The pinned ones stay until their time, and one that is open in a terminal until it is closed\. That restart also closes a sandbox that waits for an answer\./);
  // Neither the page nor a refusal sends a person to Sandboxes, which ends none.
  assert.doesNotMatch(html.slice(html.indexOf("p-whrc-all"), html.indexOf("p-whrc-now")), /href="\/sandboxes"/);
  assert.doesNotMatch(BOUND_WORDS.sandbox.join(" "), /end it|Sandboxes/);
  const unknown = flat(await retirePage({ row: { sandboxes } }));
  assert.match(unknown, /a run whose id is not published its time is not published/);
  assert.doesNotMatch(unknown, /The last of/);
  assert.doesNotMatch(flat(await retirePage()), /When its workspaces go/);
});

test("Retire: a card that offers nothing \"for the reason on top\" has that reason on top, whatever else is said there (#1715)", async () => {
  const late = { beatAt: AT - 70_000, staleMs: 70_000 };
  const cases = [
    ["an upgrade", {}, { upgrading: true }, /An upgrade of the fleet is open,/], ["a late beat and an upgrade", late, { upgrading: true }, /An upgrade of the fleet is open,/],
    ["a late beat while it leaves", late, { changing: "retire" }, /Its beat is late\..*It is leaving the fleet now\./], ["a late beat while it is renamed", late, { changing: "rename" }, /Its beat is late\..*It is being renamed now\./],
    ["a row not read while it leaves", {}, { changing: "retire", degraded: "unreachable" }, /Its row was not read\..*It is leaving the fleet now\./], ["a row not read while it is renamed", {}, { changing: "rename", degraded: "unreachable" }, /Its row was not read\..*It is being renamed now\./],
    ["a late beat and a console that may not", late, { readOnly: true }, /This console is read-only|may not|cannot/], ["a late beat and facts that were not read", late, { unread: true }, /could not be read|until it can be read/], ["a late beat and an older worker", { ...late, hostRequests: null }, {}, /Upgrade its worker there first/],
    ["a gone machine and a console that may not", null, { live: false, cut: [], readOnly: true }, /This console is read-only/], ["a gone machine and facts that were not read", null, { live: false, cut: [], unread: true }, /Nothing is offered until it can be read/],
    ["a gone machine and an upgrade", null, { live: false, cut: [], upgrading: true }, /An upgrade of the fleet is open,/], ["it has no name", { routes: "false", named: false }, {}, null],
  ];
  for (const [what, row, leaving, reason] of cases) {
    const { readOnly = false, degraded = null, ...facts } = leaving;
    const text = flat(await retirePage({ ...(row === null ? { hosts: [] } : { row }), leaving: facts, readOnly, degraded }));
    const at = text.indexOf("for the reason that stands on top of this page");
    if (reason === null && at < 0) continue;
    assert.ok(at > 0, `${what}: ${text.slice(0, 600)}`);
    assert.match(text.slice(0, at), reason ?? /no name of its own/, what);
  }
});

test("Retire: an automation that names the machine holds its retirement and never its rename", async () => {
  const cards = (html) => { const part = (id) => flat(html.slice(html.indexOf(`id="${id}"`)).split("</section>")[0]); return ["p-whrc-steps", "p-whrc-renamef"].map(part); };
  const [retire, rename] = cards(await retirePage({ leaving: { automations: ["nightly"] } }));
  assert.match(flat(await retirePage({ leaving: { automations: ["nightly"] } })), /a rename starts without it/);
  assert.match(retire, /The preview is refused until/);
  assert.doesNotMatch(rename, /The preview is refused until/);
  assert.match(cards(await retirePage({ leaving: { automations: ["nightly"], bound: [{ what: "question", count: 1, names: ["q"] }] } }))[1], /The preview is refused until/);
});

test("Retire: while a machine is renamed or leaves it is changing and never gone, and 90 seconds without it there is a way on", async () => {
  for (const [changing, live, away] of [["rename", /It is live, and is being renamed\./, /Its worker starts again under its new name\./], ["retire", /It is live, and is leaving the fleet\./, /Its worker has stopped, and what is left of it is taken down\./]]) {
    assert.match(flat(await retirePage({ leaving: { changing } })), live, changing);
    const short = await retirePage({ hosts: [], leaving: { live: false, cut: [], changing, awayMs: 89_000 } });
    assert.match(flat(short), away, changing);
    assert.doesNotMatch(flat(short), /It is gone|leave it: it comes back|did not come back|did not finish/, changing);
    assert.deepEqual(actions(short).filter((a) => a.startsWith("host-re")), [], changing);
    const long = await retirePage({ hosts: [], leaving: { live: false, cut: [], changing, awayMs: 90_000 } });
    assert.match(flat(long), changing === "rename" ? /It was being renamed and did not come back\./ : /It was leaving the fleet and did not finish\./);
    assert.doesNotMatch(flat(long), /leave it: it comes back|is being renamed now|is leaving the fleet now/, changing);
    assert.deepEqual(actions(long).filter((a) => a.startsWith("host-re")), ["host-retire-gone", "host-retire-gone"], changing);
  }
});

test("Add: joined is said of a row this read answered, and never of one it did not reach", async () => {
  const at = async (queue, row = {}) => {
    const data = { now: AT, page: "host-add", hostName: "m4", snapshot: { hostBudgets: [{ name: "m4", staleMs: 1_000, ...row }], queue, hostsReadAt: AT, doctor: { hosts: [] } }, valkeyAt: valkeyAt({ listen: "10.0.0.5" }), consoleVersion: "5.9.0" };
    return flat(String((await renderPage("host-add", { query: { name: "m4" }, session: { name: "ops", role: "operator" }, data, readOnly: false, theme: null, maxStreams: 4 })).html));
  };
  assert.match(await at({ fleetDegraded: null }), /m4 joined/);
  for (const [queue, row] of [[{ fleetDegraded: "registry" }, {}], [{ fleetDegraded: "registry", registryReadInPart: true }, { notRead: true }]]) {
    const text = await at(queue, row);
    assert.doesNotMatch(text, /m4 joined/);
    assert.match(text, /Whether it is here is not known\./);
  }
  assert.match(await at({ fleetDegraded: "registry", registryReadInPart: true }), /m4 joined/, "a read in part that did reach it");
});

test("Add: the address goes to the new machine with its scheme, user, port and database, no password, and what is encrypted only where it is", async () => {
  const step = await say("host-add-elsewhere.operator");
  assert.ok(step.includes("VALKEY_URL=valkeys://valkey.lan:6399/2"), step);
  // The whole way: this deployment's own .env, read and drawn.
  const at = makeFleetChangeReads({ readEnv: () => ({ env: { VALKEY_URL: "rediss://fleet:s3cret@valkey.lan:6399/2" }, unread: [] }), self: () => "m1" }).valkey();
  const data = { now: AT, page: "host-add", hostName: "m4", snapshot: { hostBudgets: [], queue: { fleetDegraded: null }, hostsReadAt: AT, doctor: { hosts: [] } }, valkeyAt: at, consoleVersion: "5.9.0" };
  const page = String((await renderPage("host-add", { query: { name: "m4" }, session: { name: "ops", role: "operator" }, data, readOnly: false, theme: null, maxStreams: 4 })).html);
  assert.match(page, /VALKEY_URL=rediss:\/\/fleet@valkey\.lan:6399\/2\n/);
  assert.doesNotMatch(page, /s3cret/);
  assert.match(step, /What goes over the network to it is encrypted\./);
  assert.doesNotMatch(step, /Nothing on the way is encrypted/);
  assert.match(step, /It stands in VALKEY_URL, right before the @/);
  const plainly = await say("host-add-step.operator");
  assert.match(plainly, /Nothing on the way is encrypted/);
  assert.match(plainly, /It is the line VALKEY_PASSWORD in the \.env/);
});
test("Add: a password written as the step says arrives whole, whatever signs it has, in each reader of that file", () => {
  for (const state of ["host-add-elsewhere.operator", "host-add-step.operator"]) assert.ok(FLEET_DRAW[state], state);
  const dir = tempDir("env-readers-");
  const file = join(dir, ".env");
  const print = "process.stdout.write(JSON.stringify(process.env.VALKEY_PASSWORD ?? null))";
  const env = { PATH: process.env.PATH, HOME: "/h" };
  /** Node for `up`, the shell for the worker's service on a Mac, and systemd's reading for it on Linux. */
  const read = (line) => {
    writeFileSync(file, `VALKEY_PASSWORD=${line}\nZ=1\n`);
    const run = (bin, args) => { const got = spawnSync(bin, args, { env, encoding: "utf8" }); return got.stdout === "" ? null : JSON.parse(got.stdout); };
    return [run(process.execPath, [`--env-file=${file}`, "-e", print]), run("/bin/sh", ["-c", `set -a; . "$1"; set +a; exec "$2" -e "$3"`, "sh", file, process.execPath, print]), systemdReading(readFileSync(file, "utf8"), "VALKEY_PASSWORD")?.value ?? null];
  };
  for (const password of ["ab#cd", "#ab", "ab #cd", "ab cd", "ab$HOME", "ab\\cd", "ab\\", "ab\"cd", "ab`cd", "%2F"]) assert.deepEqual(read(`'${password}'`), [password, password, password], password);
  assert.deepEqual(read(`"it's #1"`), ["it's #1", "it's #1", "it's #1"]);
  // Why the page says no less: bare is cut by Node, double quotes are the shell's to change, and a single quote ends its own.
  assert.equal(read("ab#cd")[0], "ab");
  for (const [line, password] of [["\"ab$HOME'\"", "ab$HOME'"], ["\"ab`cd'\"", "ab`cd'"], ["'it's'", "it's"]]) assert.ok(read(line).some((got) => got !== password), password);
});
test("Add: the step says how a password is written, on both kinds of address", async () => {
  for (const state of ["host-add-elsewhere.operator", "host-add-step.operator"]) {
    const step = await say(state);
    assert.ok(step.includes("VALKEY_PASSWORD=''"), step);
    assert.match(step, /Write it between the quotes: there every sign arrives as it is, but a single quote\./);
    assert.ok(step.includes("goes between double quotes instead, and then it may not have $, `, &quot; or \\ in it."), step);
  }
});

test("Add: the step names the address, the release and the name, and no password; it is not drawn before there is an address", async () => {
  const step = await say("host-add-step.operator");
  for (const words of ["@edgehero/pi-dispatch@5.9.0", "PI_WORKER_NAME=build4", "VALKEY_URL=redis://10.0.0.5:6379"]) assert.ok(step.includes(words), words);
  assert.match(await drawn("host-add-step.operator"), /VALKEY_PASSWORD=&#39;&#39;<\/pre>/);
  // Issue #1631: in that folder a terminal's command takes the address and the password from its .env.
  for (const command of ["up", "doctor"]) assert.ok(step.includes(`npx pi-dispatch ${command}`), command);
  assert.doesNotMatch(step, /--env-file/);
  for (const state of ["no-setup", "unread", "read-only"]) assert.doesNotMatch(await say(`host-add-${state}.operator`), /PI_WORKER_NAME=/, state);
  // Valkey's address is a button only in a console that may set its machine up.
  assert.ok(actions(await drawn("host-add-closed.operator")).includes("valkey-listen"));
  for (const state of ["no-setup", "elsewhere", "read-only"]) assert.ok(!actions(await drawn(`host-add-${state}.operator`)).includes("valkey-listen"), state);
});

test("Upgrade: each state's own buttons, and none where a newer console keeps it or it was not read", async () => {
  const has = async (state) => [...new Set(actions(await drawn(`upgrade-${state}.operator`)).filter((a) => a.startsWith("fleet-upgrade-")))].sort();
  assert.deepEqual(await has("none"), ["fleet-upgrade-start"]);
  assert.deepEqual(await has("running"), ["fleet-upgrade-stop"]);
  assert.deepEqual(await has("stopped"), ["fleet-upgrade-back", "fleet-upgrade-end", "fleet-upgrade-go-on"]);
  assert.ok((await has("stranded")).includes("fleet-upgrade-go-on"));
  for (const state of ["unread", "newer-console", "busy", "read-only", "no-snapshot"]) assert.deepEqual(await has(state), [], state);
  assert.match(await say("upgrade-unread.operator"), /It was not read\./);
  assert.match(await say("upgrade-newer-console.operator"), /A newer console keeps this upgrade/);
  for (const state of ["none", "running", "done"]) assert.match(await say(`upgrade-${state}.operator`), /What stays yours/, state);
});

test("Upgrade: Podman's units are said of a machine that runs Podman alone, a kept image as kept, and no next machine after the last", () => {
  const viewOf = (record) => ({ now: AT, role: "operator", session: { role: "operator" }, readOnly: false, data: { fleetUpgrade: upgradeRead(record), snapshot: { hostBudgets: [] } } });
  const at = (podman) => viewOf(upgradeRecord({}, { build3: { step: "units", state: "going", podman } }));
  assert.match(plain(upgradeLine(at(true)).text), /its Podman units/);
  assert.match(wordsOf(String(upgradeOrder(at(true)))), /its units are yours/);
  assert.doesNotMatch(`${upgradeLine(at(false)).text} ${wordsOf(String(upgradeOrder(at(false))))}`, /Podman|units/);
  // Each machine's own row too, and a console only where this one runs there and does not go back (#1715).
  const row = (step, over) => { const view = viewOf(upgradeRecord({}, { build3: { step, state: "going", ...over } })); return `${upgradeLine(view).text} ${wordsOf(String(upgradeBars(view)))}`; };
  for (const [step, over] of [["units", { podman: false }], ["console", { own: false }], ["console", { own: true, back: true }]]) {
    assert.match(row(step, over), /goes to the next step\..*goes to the next step/);
    assert.doesNotMatch(row(step, over), /its Podman units|its console starts again/);
  }
  assert.match(row("units", { podman: true }), /build3 now: its Podman units\..*its Podman units/);
  assert.match(row("console", { own: true }), /build3 now: its console starts again\..*its console starts again/);
  const all = (over) => viewOf(upgradeRecord({}, Object.fromEntries(["mini2", "build3", "mini1"].map((n) => [n, { state: "done", step: "doctor", ...over }]))));
  assert.equal(upgradeLine(all({})).text, "Every machine is done.");
  assert.match(wordsOf(String(upgradeOrder(all({ back: true, notes: ["image-kept"] })))), /left as it is/);
});

test("Upgrade: a machine that does not report at its step says since when, by its heartbeat or by when it was seen gone, and never why", () => {
  const MIN = 60_000;
  const step = { step: "worker", state: "going", asked: AT - 10 * MIN };
  const viewOf = (hostBudgets, over = {}, more = {}) => ({ now: AT, role: "operator", session: { role: "operator" }, readOnly: false, data: { fleetUpgrade: upgradeRead(upgradeRecord({}, { build3: { ...step, ...over } })), snapshot: { hostBudgets, ...more } } });
  const line = (...at) => { const got = upgradeLine(viewOf(...at)); return [got.fix, plain(got.text)]; };
  const beat = (staleMs) => [{ name: "build3", staleMs }];
  assert.deepEqual(line(beat(5_000)), [false, "build3 now: its packages, then its receiver and worker start again."]);
  // 45 minutes from when it was asked, on both.
  assert.deepEqual(line(beat(80_000)), [true, `build3 now: its packages, then its receiver and worker start again. build3 does not report since ${clock(AT - 80_000)}. If that stays so, this stops by itself at ${clock(AT + 35 * MIN)}.`]);
  assert.deepEqual(line([], { silent: AT - 4 * MIN }), [true, `build3 now: its packages, then its receiver and worker start again. build3 does not report since ${clock(AT - 4 * MIN)}. If that stays so, this stops by itself at ${clock(AT + 35 * MIN)}.`]);
  assert.equal(line([], { silent: AT - 10_000 })[0], false, "a restart has no row for a moment");
  assert.match(line([], { step: "doctor" })[1], /build3 does not report now\. If that stays so/);
  // A registry that was not read says nothing of it, and one that stands still has its own words.
  for (const queue of [{ fleetDegraded: "registry" }, { fleetDegraded: "registry", registryReadInPart: true }]) assert.doesNotMatch(line([], { silent: AT - 4 * MIN }, { queue })[1], /does not report/);
  assert.doesNotMatch(String(upgradeLine({ ...viewOf([]), data: { ...viewOf([]).data, fleetUpgrade: upgradeRead(upgradeRecord({ state: "stopped", reason: "timed-out" }, { build3: step })) } }).text), /does not report/);
});

test("Upgrade: whose console drives and which are a person's, on every console; and a machine that was put back is never under done", () => {
  const drawnBy = (record, self) => plain(upgradeOrder({ now: AT, role: "operator", session: { role: "operator" }, readOnly: false, data: { fleetUpgrade: upgradeRead(record, { self }), snapshot: { hostBudgets: [] } } }));
  const running = upgradeRecord({}, { build3: { console: true } });
  assert.match(drawnBy(running, "mini1"), /yours to restart.*This console runs on mini1 and starts again there\. This page comes back by itself\./);
  assert.match(drawnBy(running, "build3"), /The console on mini1 does this, and starts again there\./);
  assert.doesNotMatch(drawnBy(running, "build3"), /This page comes back/);
  const over = (machines) => upgradeRecord({ state: "done", phase: "resume", endedAt: AT - 60_000 }, Object.fromEntries(["mini2", "build3", "mini1"].map((n) => [n, { state: "done", step: "doctor", ...machines[n] }])));
  assert.match(drawnBy(over({}), "mini1"), /The upgrade to 5\.9\.0 is done,/);
  const one = drawnBy(over({ build3: { back: true } }), "mini1");
  assert.match(one, /The upgrade to 5\.9\.0 is over, 1m ago\. Put back: build3 to 4\.3\.1\./);
  assert.doesNotMatch(one, /is done|No machine runs/);
  const back = { back: true };
  assert.match(drawnBy(over({ mini2: back, build3: back, mini1: back }), "mini1"), /is over, 1m ago\. Put back: mini2 to 4\.3\.1, build3 to 4\.3\.1, mini1 to 4\.3\.1\. No machine runs 5\.9\.0 by it\./);
  assert.match(drawnBy({ ...over({ build3: back }), state: "ended" }, "mini1"), /was ended early, 1m ago\. Put back: build3 to 4\.3\.1\. A machine that was not done/);
});

test("Fleet: a viewer sees that the fleet changes, with no link, no reason and no way out; unread is said", async () => {
  const viewer = await drawn("fleet-changing.viewer");
  assert.match(wordsOf(viewer), /The upgrade to 5\.9\.0 stands still/);
  assert.doesNotMatch(viewer, /fleet\/(?:host\/retire|upgrade|add)/);
  assert.doesNotMatch(wordsOf(viewer), /Quadlet|service install/);
  assert.match(await drawn("fleet-changing.operator"), /fleet\/upgrade/);
  assert.match(await say("fleet-changes-unread.operator"), /could not be read|not read/);
});

test("a machine that is gone: its page links an operator to its retirement", async () => {
  assert.match(await drawn("host-gone.operator"), /fleet\/host\/retire\?name=/);
});

test("the live pill: Not live only where the page says what it could not read", () => {
  const rows = (names) => names.map((name) => ({ name, staleMs: 0 }));
  const cut = (over = {}) => ({ hostBudgets: rows(["m1"]), queue: { fleetDegraded: "registry", registryReadInPart: true }, ...over });
  // Add waits for one machine: the others' rows are none of its page's, and before it has a name nothing of the registry is.
  assert.equal(dataUnread({ page: "host-add", snapshot: cut() }), false);
  assert.equal(dataUnread({ page: "host-add", hostName: "m1", snapshot: cut() }), false);
  assert.equal(dataUnread({ page: "host-add", hostName: "m2", snapshot: cut() }), true);
  assert.equal(dataUnread({ page: "host-add", hostName: "m1", snapshot: cut({ hostBudgets: [], queue: { fleetDegraded: "registry" } }) }), true);
  // Upgrade draws the machines' rows and who changes only where one may be started.
  const at = (fleetUpgrade, over = {}) => dataUnread({ page: "upgrade", fleetUpgrade, snapshot: cut(), ...over });
  assert.equal(at({ record: null }), true);
  assert.equal(at({ record: { state: "running" } }, { changes: { unread: true } }), false);
  assert.equal(at({ record: null, unreadable: true }), false);
  // A viewer's Fleet says nothing of a read behind an operator's line.
  const fleet = { page: "fleet", changes: { unread: true }, snapshot: { hostBudgets: [], queue: { fleetDegraded: null } } };
  assert.deepEqual([dataUnread(fleet, "fleet", "operator"), dataUnread(fleet, "fleet", "viewer")], [true, false]);
});

test("a deployment that was not read: nothing is started or changed from these pages, though their own reads answered; Stop it stays", async () => {
  const draw = async (page, over, { name = null, readOnly = false } = {}) => {
    const query = parsePageQuery(page, new URLSearchParams(name === null ? "" : { name })).query;
    const got = String((await renderPage(page, { query, session: { name: "ada", role: "operator" }, readOnly, data: { page, now: AT, env: {}, snapshot: null, readFailed: true, ...over } })).html);
    const main = got.slice(got.indexOf("<main"), got.indexOf("</main>"));
    return { does: [...new Set([...main.matchAll(/data-action="([^"]+)"/g)].map((m) => m[1]))], words: wordsOf(main) };
  };
  const upgrade = (state, left = null) => ({ fleetUpgrade: { ...upgradeRead(upgradeRecord({ state })), ...(left === null ? {} : { left }) }, changes: { changing: [], ended: [] } });
  const SAYS = "The deployment could not be read, so nothing is started or put back from here. Reload to try again.";
  assert.deepEqual((await draw("upgrade", upgrade("running"))).does, ["fleet-upgrade-stop"]);
  const stopped = await draw("upgrade", upgrade("stopped"));
  assert.deepEqual([stopped.does, stopped.words.split(SAYS).length - 1], [[], 3], "on top, beside each step, and under Roll back");
  const done = await draw("upgrade", upgrade("done", { runs: ["gh-1"], claimed: 0, short: false }));
  assert.deepEqual([done.does, done.words.split(SAYS).length - 1], [[], 2]);
  assert.ok(!(await draw("upgrade", upgrade("stopped"), { readOnly: true })).words.includes(SAYS));
  const add = await draw("host-add", { valkeyAt: valkeyAt() }, { name: "build9" });
  assert.deepEqual([add.does, add.words.includes("so the address is not changed from here"), add.words.includes("was not started to set its machine up")], [[], true, false]);
  assert.ok((await draw("host-add", { valkeyAt: valkeyAt(), readFailed: false, snapshot: { hostBudgets: [], queue: { fleetDegraded: null } } }, { name: "build9" })).does.includes("valkey-listen"));
});
