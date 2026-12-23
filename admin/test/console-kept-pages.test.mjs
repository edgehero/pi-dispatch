import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { loadPageData, pageOfPath, pagePanels, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { hrefOf } from "../src/console/addresses.mjs";
import { pageForChat } from "../src/chat-reads.mjs";
import { KEPT_WORDS } from "../src/console/panels/kept.mjs";
import { createFleetReader, HOST_ARTIFACT_BUSY_WAITS_MS, KEPT_FILES_HOSTS_MAX, KEPT_FILES_PAGE } from "../src/read-model.mjs";
import { KEPT_ENTRIES, KEPT_WHOLE, drawKept } from "./helpers/kept-goldens.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1271: Runs > Kept pages, `/runs/kept-pages`. The reader over this host's real store and other hosts' answers, the
// address, and the page. No connection is dialled: a host's channel is a function here (its own tests are the worker's).

const MIN = 60_000;
const T0 = Date.parse("2026-11-20T09:00:00Z");
const iso = (ms) => new Date(ms).toISOString();
const entry = (run, at, over = {}) => ({ run, name: "a.txt", size: 5, type: "text/plain", at: iso(at), until: null, ...over });
const listOf = (entries, over = {}) => ({ list: { entries, more: false, cut: false, unread: 0, ...over } });

/** A reader named mini1 over its own store, `live` the registry's other hosts, `answers` what each says when asked. */
function deployment({ live = [], answers = {}, registry = null, records = [], artifactsDir = undefined, manifests = {} } = {}) {
  const root = tempDir("pi-console-kept-");
  const dir = join(root, "artifacts");
  const logs = join(root, "logs");
  mkdirSync(logs, { recursive: true });
  for (const r of records) writeFileSync(join(logs, `${r.jobId}.json`), JSON.stringify(r));
  const asked = [];
  const waits = [];
  const reader = createFleetReader({ artifactsDir: artifactsDir === undefined ? dir : artifactsDir, logsDir: logs, valkeyUrl: "redis://unused" }, {
    makeQueueFn: () => ({ name: "pi-jobs", getJob: async () => null, close: async () => {} }), parseConnectionFn: () => ({}),
    redisFn: () => ({ on() {}, disconnect() {}, quit: async () => {} }),
    readLiveHostsFn: registry ?? (async () => ({ hosts: live.map((name) => ({ name })) })),
    discoverHostQueuesFn: async () => ({ names: [], incomplete: null }), dollarEnvFn: () => ({ PI_WORKER_NAME: "mini1" }),
    readHostArtifactsListFn: async ({ host, limit, after, operator, timeoutMs }) => {
      asked.push({ host, limit, after, operator, timeoutMs });
      const said = answers[host];
      return typeof said === "function" ? said({ limit, after, operator, n: asked.filter((a) => a.host === host).length }) : said ?? { error: "host-unavailable" };
    },
    readHostArtifactsManifestFn: async ({ host, jobId }) => (manifests[jobId] ? { manifest: manifests[jobId] } : { error: "host-unavailable" }),
    artifactsWaitFn: async (ms) => { waits.push(ms); },
    nowFn: () => T0,
  });
  /** A run's folder as the collector leaves it. */
  const put = (jobId, at, files, until = null, over = {}) => {
    const run = join(dir, jobId);
    mkdirSync(join(run, "files"), { recursive: true });
    const listed = files.map((f) => ({ size: 5, sha256: "a".repeat(64), type: "text/plain", scrubbed: true, ...(typeof f === "string" ? { name: f } : f) }));
    writeFileSync(join(run, "manifest.json"), JSON.stringify({ v: listed.some((f) => f.request) ? 2 : 1, jobId, createdAt: iso(at), keepUntil: until, files: listed, dropped: {}, ...over }));
    return run;
  };
  return { reader, put, dir, asked, waits };
}
/** Whether the page draws this sentence, as text. */
const says = (page, words) => page.replaceAll("&#39;", "'").includes(words);
const named = (got) => got.entries.map((e) => `${e.host}:${e.run ?? e.resident}/${e.name}`);

test("one page of what every host keeps, newest first, each file under the host that answered", async () => {
  const d = deployment({ live: ["mini1", "mini2", "build3"], answers: {
    mini2: listOf([{ resident: "triage", name: "p.html", size: 9, type: "text/plain", at: iso(T0 - 2 * MIN), until: null }, entry("gh-7", T0 - 9 * MIN)]),
    build3: listOf([entry("gh-8", T0 - 5 * MIN)]),
  } });
  d.put("gh-1", T0 - 3 * MIN, ["b.txt", "a.txt"], iso(T0 + 60 * MIN));
  const got = await d.reader.keptFiles();
  assert.deepEqual(named(got), ["mini2:triage/p.html", "mini1:gh-1/a.txt", "mini1:gh-1/b.txt", "build3:gh-8/a.txt", "mini2:gh-7/a.txt"]);
  assert.deepEqual(got.entries[1], { run: "gh-1", name: "a.txt", size: 5, type: "text/plain", at: iso(T0 - 3 * MIN), until: iso(T0 + 60 * MIN), host: "mini1" });
  assert.deepEqual(got.hosts, [{ name: "mini1", self: true, state: "read", cut: false, unread: 0 }, { name: "build3", self: false, state: "read", cut: false, unread: 0 }, { name: "mini2", self: false, state: "read", cut: false, unread: 0 }]);
  assert.deepEqual([got.next, got.stopped, got.registry], [null, [], "read"]);
  assert.deepEqual(d.asked.map((a) => [a.host, a.limit, a.after, a.operator]), [["build3", 50, null, false], ["mini2", 50, null, false]], "this host is never asked over the channel");
  assert.equal(KEPT_FILES_PAGE, 50);
});

test("the pages behind the first hold every file once, and two hosts' files the cursor cannot tell apart stay on one page", async () => {
  const theirs = Array.from({ length: 70 }, (_, i) => entry(`gh-b${String(i).padStart(3, "0")}`, T0 - (2 * i + 1) * MIN));
  const own = Array.from({ length: 40 }, (_, i) => [`gh-a${String(i).padStart(3, "0")}`, T0 - 2 * i * MIN]);
  const behind = (after) => (after === null ? theirs : theirs.filter((e) => Date.parse(e.at) < Date.parse(after.at)));
  const d = deployment({ live: ["mini1", "mini2"], answers: { mini2: ({ limit, after }) => listOf(behind(after).slice(0, limit), { more: behind(after).length > limit }) } });
  for (const [id, at] of own) d.put(id, at, ["a.txt"]);
  const seen = [];
  let after = null;
  for (let page = 0; page < 5; page += 1) {
    const got = await d.reader.keptFiles({ after });
    seen.push(...named(got));
    assert.ok(got.entries.length <= KEPT_FILES_PAGE);
    after = got.next;
    if (after === null) break;
  }
  assert.equal(after, null);
  assert.equal(seen.length, 110);
  assert.equal(new Set(seen).size, 110);
  // A full page from one host with more behind it, and nothing more in what was sent: there is a next page all the same.
  const full = await deployment({ live: ["mini1", "mini2"], answers: { mini2: listOf(theirs.slice(0, KEPT_FILES_PAGE), { more: true }) } }).reader.keptFiles();
  assert.deepEqual(full.next, { at: theirs[49].at, run: "gh-b049", name: "a.txt" });
  // One automation that ran on two hosts, its page under one name and time on both, at the page's very end.
  const tie = { resident: "triage", name: "p.html", size: 9, type: "text/plain", at: iso(T0 - 100 * MIN), until: null };
  const first = Array.from({ length: 49 }, (_, i) => entry(`gh-c${String(i).padStart(3, "0")}`, T0 - i * MIN));
  const t = deployment({ live: ["mini1", "mini2", "mini3"], answers: { mini2: listOf([...first, tie]), mini3: listOf([tie, entry("gh-old", T0 - 200 * MIN)]) } });
  const got = await t.reader.keptFiles();
  assert.deepEqual(named(got).slice(-2), ["mini2:triage/p.html", "mini3:triage/p.html"]);
  assert.equal(got.entries.length, 51);
  assert.deepEqual(got.next, { at: tie.at, resident: "triage", name: "p.html" });
});

test("each host that gave no list is named with why, and one that is busy is asked again", async () => {
  const d = deployment({ live: ["mini1", "a", "b", "c", "d", "e"], answers: {
    a: { error: "host-unavailable" }, b: { error: "host-busy" }, c: { error: "host-earlier" }, d: { error: "artifacts-unreadable" },
    e: ({ n }) => (n === 1 ? { error: "host-busy" } : listOf([entry("gh-9", T0)], { cut: "any", unread: 2 })),
  } });
  const got = await d.reader.keptFiles();
  assert.deepEqual(got.hosts.map((h) => [h.name, h.state, h.why ?? null]), [["mini1", "read", null], ["a", "unread", "no-answer"], ["b", "unread", "busy"], ["c", "unread", "earlier"], ["d", "unread", "unreadable"], ["e", "read", null]]);
  assert.deepEqual([got.hosts[5].cut, got.hosts[5].unread], ["any", 2]);
  assert.deepEqual(named(got), ["e:gh-9/a.txt"]);
  assert.equal(d.asked.filter((a) => a.host === "b").length, HOST_ARTIFACT_BUSY_WAITS_MS.length + 1);
  // This host's own store: a file where its folder should be is unread, a folder not made yet keeps nothing.
  const file = join(tempDir("pi-console-kept-"), "store");
  writeFileSync(file, "not a folder");
  assert.deepEqual((await deployment({ artifactsDir: file }).reader.keptFiles()).hosts, [{ name: "mini1", self: true, state: "unread", why: "unreadable" }]);
  assert.deepEqual((await deployment({ artifactsDir: null }).reader.keptFiles()).hosts, [{ name: "mini1", self: true, state: "unread", why: "unreadable" }]);
  assert.deepEqual((await deployment().reader.keptFiles()).hosts, [{ name: "mini1", self: true, state: "read", cut: false, unread: 0 }]);
});

test("a registry that did not answer, a host that stopped and a fleet past the bound are said, never left out in silence", async () => {
  const down = await deployment({ registry: async () => { throw new Error("ETIMEDOUT"); } }).reader.keptFiles();
  assert.equal(down.registry, "unread");
  assert.deepEqual(down.hosts.map((h) => h.name), ["mini1"]);
  const ran = (jobId, host, kept) => ({ v: 1, jobId, host, repo: "acme/web", outcome: "completed", startedAt: iso(T0 - 20 * MIN), endedAt: iso(T0 - 10 * MIN), artifacts: { kept, bytes: kept, dropped: {} } });
  const stopped = await deployment({ live: ["mini1", "mini2"], answers: { mini2: listOf([]) }, records: [ran("gh-1", "gone", 2), ran("gh-2", "gone-too-but-kept-none", 0), ran("gh-3", "mini2", 1)] }).reader.keptFiles();
  assert.deepEqual(stopped.stopped, ["gone"]);
  const many = Array.from({ length: KEPT_FILES_HOSTS_MAX + 2 }, (_, i) => `h${String(i).padStart(2, "0")}`);
  const wide = deployment({ live: ["mini1", ...many], answers: Object.fromEntries(many.map((h) => [h, listOf([])])) });
  const got = await wide.reader.keptFiles();
  assert.equal(wide.asked.length, KEPT_FILES_HOSTS_MAX);
  assert.deepEqual(got.hosts.filter((h) => h.why === "not-asked").map((h) => h.name), many.slice(-2));
});

test("a file a run's request named is in an operator's list alone, and a host that sends one unasked is not believed", async () => {
  const mark = { name: "secret-plan.png", type: "image/png", request: true };
  const d = deployment({ live: ["mini1", "mini2"], answers: { mini2: listOf([entry("gh-2", T0 - MIN, { name: "their-plan.png", request: true }), entry("gh-3", T0 - 2 * MIN)]) } });
  d.put("gh-1", T0, [mark, "a.txt"]);
  const theirs = await d.reader.keptFiles();
  assert.deepEqual(named(theirs), ["mini1:gh-1/a.txt", "mini2:gh-3/a.txt"]);
  assert.ok(!JSON.stringify(theirs).includes("plan.png"));
  for (const operator of [undefined, "true", 1]) assert.ok(!JSON.stringify(await d.reader.keptFiles({ operator })).includes("plan.png"), "only the word true is an operator");
  assert.deepEqual(named(await d.reader.keptFiles({ operator: true })), ["mini1:gh-1/a.txt", "mini1:gh-1/secret-plan.png", "mini2:gh-2/their-plan.png", "mini2:gh-3/a.txt"]);
  assert.deepEqual(d.asked.map((a) => a.operator), [false, false, false, false, true]);
  // A viewer's and an operator's load at one time are two reads; two viewers' are one.
  d.asked.length = 0;
  const [op, one, two] = await Promise.all([d.reader.keptFiles({ operator: true }), d.reader.keptFiles(), d.reader.keptFiles()]);
  assert.deepEqual(d.asked.map((a) => a.operator).sort(), [false, true]);
  assert.equal(one, two);
  assert.notEqual(op, one);
  // An answer that says it came from another host is still that of the host asked.
  const liar = deployment({ live: ["mini1", "mini2"], answers: { mini2: listOf([{ ...entry("gh-3", T0), host: "mini1" }]) } });
  assert.deepEqual(named(await liar.reader.keptFiles()), ["mini2:gh-3/a.txt"]);
  // No digest is in the list for anyone: the page has no use for one.
  assert.ok(!JSON.stringify(await d.reader.keptFiles({ operator: true })).includes("sha256"));
});

test("the address: under Runs, beside the kept page's own, and its query is one file's place in the order", () => {
  assert.equal(hrefOf("kept-pages"), "/runs/kept-pages");
  assert.equal(pageOfPath("/runs/kept-pages", new URLSearchParams())?.name, "kept-pages");
  assert.equal(pageOfPath("/runs/kept", new URLSearchParams("id=gh-1&name=a.txt"))?.name, "artifact");
  const q = (text) => parsePageQuery("kept-pages", new URLSearchParams(text));
  assert.deepEqual(q("").query, { after: null });
  assert.deepEqual(q(`before=${T0}&id=gh-1&name=a.txt`).query, { after: { at: iso(T0), run: "gh-1", name: "a.txt" } });
  assert.deepEqual(q(`before=${T0}&resident=triage&name=a.txt`).query, { after: { at: iso(T0), resident: "triage", name: "a.txt" } });
  for (const bad of [`before=${T0}`, `before=${T0}&name=a.txt`, "id=gh-1&name=a.txt", `before=${T0}&id=gh-1&resident=triage&name=a.txt`, "before=x&id=gh-1&name=a.txt", "before=99999999999999999&id=gh-1&name=a.txt", `before=${T0}&id=../x&name=a.txt`, `before=${T0}&id=gh-1&name=../manifest.json`, `before=${T0}&id=gh-1&name=a%2Fb`, `before=${T0}&resident=..&name=a.txt`, `before=${T0}&id=gh-1&id=gh-2&name=a.txt`, "host=mini2", "path=/etc"]) {
    assert.equal(typeof q(bad).refusal, "string", bad);
    assert.equal(q(bad).query, undefined, bad);
  }
});

test("an agent's session gets no list: nothing is asked for it, the page refuses it, and the chat's page read too", async () => {
  const fleet = { parkedCount: async () => 0, keptFiles: async () => assert.fail("not read for an agent") };
  const data = await loadPageData("kept-pages", { after: null }, { now: () => NOW, env: {}, fleet }, { role: "agent" });
  assert.equal(data.keptFiles, undefined);
  const page = await renderPage("kept-pages", { session: { id: "s-agent", name: "bot", role: "agent" }, query: { after: null }, data: { ...data, keptFiles: KEPT_WHOLE }, readOnly: false });
  const main = /<main[^]*<\/main>/.exec(String(page.html))[0];
  assert.equal(page.status, 403);
  for (const e of KEPT_ENTRIES) assert.ok(!main.includes(e.name), e.name);
  assert.ok(!main.includes("mini2"));
  const chat = await pageForChat({ path: "/runs/kept-pages" }, { pages: await import("../src/console/pages.mjs"), pageDeps: { now: () => NOW, env: {}, fleet } }, { role: "agent", name: "bot" });
  assert.match(JSON.stringify(chat), /a person's page: an agent's session does not open it/);
});

test("who asks is what the reader is told, and an operator's file never reaches a viewer's page or panels", async () => {
  const told = [];
  const kept = (asked) => { told.push(asked.operator); return KEPT_WHOLE; };
  await drawKept({ role: "operator", kept });
  const viewer = await drawKept({ role: "viewer", kept });
  assert.deepEqual(told, [true, false]);
  assert.ok(says(viewer, KEPT_WORDS.requests), "the page says such files are left out, whether or not there are any");
  assert.ok(!says(await drawKept({ role: "operator", kept }), KEPT_WORDS.requests));
  const panels = await pagePanels("kept-pages", { session: { id: "s-v", name: "w", role: "viewer" }, query: { after: null }, data: { now: NOW, keptFiles: KEPT_WHOLE }, readOnly: false });
  assert.deepEqual(panels.map((p) => p.id).filter((id) => id.startsWith("p-wkl")), ["p-wkl-list", "p-wkl-hosts"]);
});

test("nothing is kept is never said where request files were not asked for: a viewer and an operator's fleet chat read one sentence, whether or not there are any", async () => {
  const mark = { name: "secret-plan.png", type: "image/png", request: true };
  const d = deployment({ live: ["mini1"] });
  const none = deployment({ live: ["mini1"] });
  d.put("gh-1", T0, [mark]);
  const lists = [await d.reader.keptFiles(), await none.reader.keptFiles()];
  assert.deepEqual(lists[0], lists[1], "the lists themselves are one and the same");
  assert.deepEqual([lists[0].requestFiles, (await d.reader.keptFiles({ operator: true })).requestFiles], [false, true]);
  for (const [query, whole, shown] of [["", KEPT_WORDS.empty, KEPT_WORDS.emptyShown], [`before=${T0}&id=gh-1&name=a.txt`, KEPT_WORDS.emptyBehind, KEPT_WORDS.emptyShownBehind]]) {
    for (const who of [{ role: "viewer" }, { role: "operator", chat: true }]) {
      const page = await drawKept({ ...who, query, kept: lists[0] });
      assert.equal(page, await drawKept({ ...who, query, kept: lists[1] }));
      assert.ok(says(page, shown) && says(page, KEPT_WORDS.requests), JSON.stringify(who));
      assert.ok(!says(page, whole) && !/nothing (older )?is kept/i.test(page), JSON.stringify(who));
    }
    const operator = await drawKept({ query, kept: { ...KEPT_WHOLE, entries: [] } });
    assert.ok(says(operator, whole) && !says(operator, shown) && !says(operator, KEPT_WORDS.requests));
  }
  // Short of a host, the same holds of its own sentence; and a list with files says it too.
  for (const who of [{ role: "viewer" }, { role: "operator", chat: true }]) {
    const part = await drawKept({ ...who, kept: { ...KEPT_WHOLE, entries: [], stopped: ["gone"] } });
    assert.ok(says(part, KEPT_WORDS.emptyShownPart) && !says(part, KEPT_WORDS.emptyPart));
    assert.ok(says(await drawKept(who), KEPT_WORDS.requests), JSON.stringify(who));
  }
  // What the fleet chat is handed, by the page read itself.
  const chat = JSON.stringify(await pageForChat({ path: "/runs/kept-pages" }, { pages: await import("../src/console/pages.mjs"), pageDeps: { now: () => NOW, env: {}, fleet: { parkedCount: async () => 0, keptFiles: d.reader.keptFiles } } }, { role: "operator", name: "ops" })).replaceAll("&#39;", "'");
  assert.ok(chat.includes(KEPT_WORDS.emptyShown) && chat.includes(KEPT_WORDS.requests), chat.slice(0, 600));
  assert.ok(!chat.includes("secret-plan") && !chat.includes(KEPT_WORDS.empty));
});

test("a host that stopped at a bound says which files can be missing: the oldest, or any where it did not look at every folder", async () => {
  const page = (cut) => drawKept({ kept: { ...KEPT_WHOLE, hosts: [{ ...KEPT_WHOLE.hosts[0], cut }] } });
  const older = await page("older");
  assert.ok(says(older, "its oldest files may be missing here") && !says(older, "the newest too"));
  const any = await page("any");
  assert.ok(says(any, "any of its files may be missing here, the newest too") && !says(any, "oldest"));
  assert.ok(!says(await page(false), "may be missing"));
});

test("Open leads to the file for each file of the list, for each role, when the run's record is gone: this host's store and another host's", async () => {
  const mark = { name: "secret-plan.png", type: "image/png", request: true };
  const mine = deployment({ live: ["mini1", "mini2"], answers: { mini2: listOf([entry("gh-far", T0 - MIN), entry("gh-far", T0 - MIN, { name: "far-plan.png", request: true })]) }, manifests: {
    "gh-far": { v: 2, jobId: "gh-far", createdAt: iso(T0 - MIN), keepUntil: null, dropped: {}, files: [{ name: "a.txt", size: 5, sha256: "a".repeat(64), type: "text/plain", scrubbed: true }, { name: "far-plan.png", size: 5, sha256: "b".repeat(64), type: "image/png", scrubbed: false, request: true }] },
  } });
  mine.put("gh-near", T0, ["a.txt", mark]);
  // Every file of a run whose request could not be read is marked, so the mark alone tells who may open it.
  mine.put("gh-all", T0 - 2 * MIN, [{ ...mark, name: "x.png" }], null, { requestUnread: true });
  // As `runById` answers: a run nothing holds, and one whose record the host the link names cannot give.
  const runById = async (id) => (id === "gh-far" ? { unreadable: "the host could not provide this run's record" } : { missing: true });
  const deps = { now: () => T0, env: {}, fleet: { ...mine.reader, runById }, artifactSettings: () => ({ renderHtml: true, scripts: true }), selfHost: () => "mini1", pins: { read: async () => ({ pins: [], unreadable: 0 }) } };
  const open = async (role, query) => {
    const data = await loadPageData("artifact", query, deps, { role });
    const page = String((await renderPage("artifact", { session: { id: `s-${role}`, name: role, role }, query, data, readOnly: false })).html);
    return { entry: data.artifactEntry, page };
  };
  const listed = {};
  for (const role of ["operator", "viewer"]) {
    const { entries } = await mine.reader.keptFiles({ operator: role === "operator" });
    listed[role] = entries.map((e) => `${e.run}/${e.name}`);
    for (const e of entries) {
      const { entry: got, page } = await open(role, { id: e.run, name: e.name, host: e.host === "mini1" ? null : e.host });
      assert.deepEqual([got.state, got.host, got.record], ["kept", e.host, e.run === "gh-far" ? "unread" : "gone"], `${role} ${e.run}/${e.name}`);
      assert.ok(!page.includes("No run with this id is kept"));
      assert.doesNotMatch(page, /action="[^"]*artifact-pin|\bartifact-pin\b/, "a pin is put by the run's record");
      assert.equal(says(page, "a run whose record is no longer kept"), e.run !== "gh-far");
      if (role === "viewer") assert.ok(!page.includes("plan.png"), "no word of the file its request named");
    }
  }
  assert.deepEqual(listed.operator, ["gh-near/a.txt", "gh-near/secret-plan.png", "gh-far/a.txt", "gh-far/far-plan.png", "gh-all/x.png"]);
  assert.deepEqual(listed.viewer, ["gh-near/a.txt", "gh-far/a.txt"]);
  // What the viewer's list leaves out, the page refuses: the same rule, by the same mark.
  for (const query of [{ id: "gh-near", name: "secret-plan.png", host: null }, { id: "gh-far", name: "far-plan.png", host: "mini2" }, { id: "gh-all", name: "x.png", host: null }]) {
    const { entry: got, page } = await open("viewer", query);
    assert.equal(got.state, "operators", query.id);
    assert.ok(says(page, "only an operator opens"));
  }
  // An id nobody kept is still that; a host that does not answer is not known, and never "no longer kept".
  assert.equal((await open("viewer", { id: "gh-none", name: "a.txt", host: null })).entry.state, "no-run");
  const silent = await open("viewer", { id: "gh-none", name: "a.txt", host: "mini2" });
  assert.equal(silent.entry.state, "elsewhere");
  assert.ok(says(silent.page, "Not known: no record of this run is kept, and mini2 did not answer in time") && !silent.page.includes("No longer kept:"));
});

test("a name is text: what a host or a manifest calls itself never becomes markup or an address of its own", async () => {
  // The reader holds each to its charset; the page still escapes what it is handed.
  const evil = '"><img src=x onerror=alert(1)>';
  const page = await drawKept({ kept: { ...KEPT_WHOLE, entries: [{ ...KEPT_ENTRIES[1], run: evil, name: evil, host: evil }, { ...KEPT_ENTRIES[0], resident: evil }], hosts: [{ name: evil, self: true, state: "read", cut: false, unread: 0 }], stopped: [evil] } });
  assert.ok(!page.includes("<img src=x"));
  for (const [, href] of page.matchAll(/class="sk-name" href="([^"]*)"/g)) assert.ok(href.startsWith("/runs/kept?"), href);
});

test("Kept is an age like every past time, and Until a whole time", async () => {
  const page = await drawKept({});
  assert.match(page, /<td class="kl-at"><time [^>]*title="2026-10-08 15:33 UTC"[^>]*>6m ago<\/time><\/td><td class="kl-until">[^]*?while it is there/);
  assert.match(page, /<td class="kl-until">(?:<span[^>]*>until <\/span>)?[^<]*<time [^>]*>2027-01-06 15:39 UTC<\/time>/);
  assert.ok((await drawKept({ kept: { ...KEPT_WHOLE, entries: [{ ...KEPT_ENTRIES[1], until: null }] } })).includes("no end set"));
});

test("nothing is kept is said only where every host was read whole", async () => {
  const none = (over) => drawKept({ kept: { ...KEPT_WHOLE, entries: [], ...over } });
  const host = (over) => [{ ...KEPT_WHOLE.hosts[0], ...over }];
  assert.ok(says(await none({}), KEPT_WORDS.empty));
  for (const over of [{ hosts: host({ cut: "older" }) }, { hosts: host({ cut: "any" }) }, { hosts: host({ unread: 1 }) }, { hosts: [{ name: "mini1", self: true, state: "unread", why: "busy" }] }, { stopped: ["gone"] }, { registry: "unread" }, { registry: "partial" }]) {
    const page = await none(over);
    assert.ok(!says(page, KEPT_WORDS.empty), JSON.stringify(over));
    assert.ok(says(page, KEPT_WORDS.emptyPart), JSON.stringify(over));
  }
  for (const kept of [null, { unreadable: true }, new Error("ECONNREFUSED")]) {
    const page = await drawKept({ kept });
    assert.ok(says(page, KEPT_WORDS.unreadable));
    assert.ok(!says(page, KEPT_WORDS.empty) && !says(page, KEPT_WORDS.emptyPart));
  }
});
