import { test, after } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openHostArtifactTransfer, readHostArtifactsList, readHostArtifactsManifest, serveArtifacts } from "@edgehero/pi-dispatch/artifacts-channel";
import { serveHistory } from "@edgehero/pi-dispatch/history-reader";
import { runRecordKey } from "@edgehero/pi-dispatch/run-mirror";
import { ARTIFACT_DOUBT_REFUSALS, ARTIFACT_REQUEST_REFUSAL, getArtifact, getArtifactFrame } from "../src/console/artifact-api.mjs";
import { ARTIFACT_DOUBT_TEXT, ARTIFACT_REQUEST_TEXT } from "../src/console/panels/artifact.mjs";
import { PIN_ACTIONS } from "../src/console/pin-actions.mjs";
import { loadPageData, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { createFleetReader } from "../src/read-model.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/**
 * Issue #1271: a run that ran on two hosts, an attempt on each, keeps files on both, under one id and often one name. A link
 * that names a host is about that host's file and no other's: its words, its frame, its download and its pin.
 *
 * This console is mini1's, over its own store; mini2 answers on the real channels, over a pub/sub in this process.
 */
const NOW = Date.parse("2026-11-20T09:00:00Z");
const RUN = "gh-both";
const iso = (ms) => new Date(ms).toISOString();

function bus(get) {
  const clients = new Set();
  const make = () => {
    const c = new EventEmitter();
    c.channels = new Set();
    clients.add(c);
    c.duplicate = make;
    c.subscribe = async (channel) => { c.channels.add(channel); };
    c.publish = async (channel, body) => { for (const peer of clients) if (peer.channels.has(channel)) peer.emit("message", channel, body); };
    c.disconnect = () => clients.delete(c);
    c.quit = async () => {};
    c.get = get;
    return c;
  };
  return make();
}

const entries = (dir, files) => files.map(([name, text, over = {}]) => {
  writeFileSync(join(dir, "files", name), text);
  return { name, size: Buffer.byteLength(text), sha256: createHash("sha256").update(text).digest("hex"), type: "text/plain", scrubbed: true, ...over };
});
/** A run's folder as the collector leaves it. */
function keepRun(store, jobId, files, at = NOW - 60_000) {
  const dir = join(store, jobId);
  mkdirSync(join(dir, "files"), { recursive: true });
  const listed = entries(dir, files);
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({ v: listed.some((f) => f.request) ? 2 : 1, jobId, createdAt: iso(at), keepUntil: iso(at + 86_400_000), files: listed, dropped: {} }));
}
/** A resident's pages as its worker leaves them. */
function keepPages(store, resident, files) {
  const dir = join(store, ".residents", resident);
  mkdirSync(join(dir, "files"), { recursive: true });
  const listed = entries(dir, files).map((f) => ({ ...f, changedAt: iso(NOW - 60_000), leftAt: null, keepUntil: null }));
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({ v: 1, resident, readAt: iso(NOW), maxFiles: 20, files: listed, dropped: {} }));
}

const ASKED = { type: "image/png", request: true };
const HERE = { "same.txt": "from mini1\n", "one.txt": "only on mini1\n", "shot.png": "mini1's shot" };
const THERE = { "same.txt": "from mini2, the later attempt\n", "two.txt": "only on mini2\n", "shot.png": "the picture mini2's request shows" };
const PAGES = { mini1: "triage's page on mini1\n", mini2: "triage's page on mini2, moved there\n" };
const RECORD = { v: 1, jobId: RUN, attempt: 2, kind: "github", target: "acme/web#7", host: "mini2", outcome: "completed", startedAt: iso(NOW - 120_000), endedAt: iso(NOW - 60_000), artifacts: { kept: 3, bytes: 90, dropped: {} } };
const IMAGES = { priority: "high", blocks: 0, choices: 2, details: 1, links: 0, images: 1 };

const closers = [];
after(async () => { for (const close of closers) await close(); });

/**
 * `record`: the run's record in the fleet's mirror, `null` where no host has one any more, `"unreadable"` where the mirror does not
 * answer. `own`: the record mini1 keeps of the attempt it ran, none unless given.
 */
async function world(record, own = null) {
  const root = tempDir("pi-kept-hosts-");
  const [here, there] = [join(root, "mini1"), join(root, "mini2")];
  keepRun(here, RUN, [["same.txt", HERE["same.txt"]], ["one.txt", HERE["one.txt"]], ["shot.png", HERE["shot.png"], { type: "image/png" }]]);
  keepRun(there, RUN, [["same.txt", THERE["same.txt"]], ["two.txt", THERE["two.txt"]], ["shot.png", THERE["shot.png"], ASKED]]);
  mkdirSync(join(root, "logs"));
  if (own !== null) writeFileSync(join(root, "logs", `${RUN}.json`), JSON.stringify(own));
  keepPages(here, "triage", [["report.html", PAGES.mini1]]);
  keepPages(there, "triage", [["report.html", PAGES.mini2]]);
  const redis = bus(async (key) => {
    if (record === "unreadable") throw new Error("ETIMEDOUT");
    return record !== null && key === runRecordKey(RUN) ? JSON.stringify(record) : null;
  });
  const services = [await serveArtifacts({ redis, host: "mini2", storeDir: there }), await serveHistory({ redis, host: "mini2", reader: { page: async () => ({ missing: true }), close: async () => {} } })];
  closers.push(async () => { for (const s of services) await s.close(); });
  const fleet = createFleetReader({ artifactsDir: here, logsDir: join(root, "logs"), valkeyUrl: "redis://unused" }, {
    makeQueueFn: () => ({ name: "pi-jobs", getJob: async () => null, close: async () => {} }), parseConnectionFn: () => ({}), redisFn: () => redis,
    readLiveHostsFn: async () => ({ hosts: [{ name: "mini1" }, { name: "mini2" }] }), discoverHostQueuesFn: async () => ({ names: [], incomplete: null }), dollarEnvFn: () => ({ PI_WORKER_NAME: "mini1" }),
    readHostArtifactsManifestFn: readHostArtifactsManifest, openHostArtifactTransferFn: openHostArtifactTransfer, readHostArtifactsListFn: readHostArtifactsList, artifactsWaitFn: async () => {}, nowFn: () => NOW,
  });
  const deps = { now: () => NOW, env: {}, fleet, artifactSettings: () => ({ renderHtml: true, scripts: true }), selfHost: fleet.selfHost, pins: { read: async () => ({ pins: [], unreadable: 0 }) } };
  /** What a route answers `role` for `query`: `{ status, text }`. */
  const get = async (path, role) => {
    const url = new URL(path, "http://console");
    const res = Object.assign(new EventEmitter(), { headersSent: false, destroyed: false, chunks: [], writeHead(status) { this.status = status; this.headersSent = true; }, write(b) { this.chunks.push(b); return true; }, end(b) { if (b !== undefined) this.chunks.push(b); this.emit("close"); }, destroy() { this.destroyed = true; } });
    let said = null;
    const route = url.pathname === "/api/artifact/frame" ? getArtifactFrame : getArtifact;
    await route({ res, session: { name: role, role }, searchParams: url.searchParams, deps: { pageDeps: deps, config: { renderHtml: true, scripts: true } }, json: (status, body) => { said = { status, text: body.error }; } });
    return said ?? { status: res.status, text: Buffer.concat(res.chunks).toString("utf8").replace(/\n$/, ""), cut: res.destroyed };
  };
  const draw = async (name, search, role) => {
    const { query } = parsePageQuery(name, new URLSearchParams(search));
    const data = await loadPageData(name, query, deps, { role });
    return { data, page: String((await renderPage(name, { session: { id: `s-${role}`, name: role, role }, query, data, readOnly: false })).html).replaceAll("&amp;", "&").replaceAll("&#39;", "'") };
  };
  const pin = (body) => PIN_ACTIONS.find((a) => a.name === "artifact-pin").preview(body, { session: { name: "ops", role: "operator" }, a: { fleet, pins: { read: async () => ({ pins: [] }) }, residents: { block: () => ({ entries: { triage: { worker: "mini2" } } }) } } });
  return { here, there, fleet, get, draw, pin };
}

/** Every address a page holds of a kept file, drawn, framed or downloaded. */
const addresses = (page) => [...new Set([...page.matchAll(/(?:href|src)="(\/api\/artifact[^"]*)"/g)].map((m) => m[1]))];
const factOf = (page, name) => (new RegExp(`<dt>${name}</dt><dd>([^]*?)</dd>`).exec(page)?.[1] ?? "").replace(/<[^>]+>/g, "").trim();
const trimmed = (text) => text.replace(/\n$/, "");

for (const [state, record] of [["held", RECORD], ["held, its request showing images", { ...RECORD, request: IMAGES }], ["gone", null], ["unreadable", "unreadable"]]) {
  test(`a link that names a host is that host's file alone, for each role: the page, the frame, the download and the pin; the record ${state}`, { timeout: 30_000 }, async () => {
    const w = await world(record);
    const asks = record?.request !== undefined;
    for (const [host, files] of [["mini1", HERE], ["mini2", THERE]]) {
      for (const [name, text] of Object.entries(files)) {
        for (const role of ["operator", "viewer"]) {
          const why = `${host} ${name} ${role}`;
          const { data, page } = await w.draw("artifact", `id=${RUN}&name=${name}&host=${host}`, role);
          const entry = data.artifactEntry;
          const marked = host === "mini2" && name === "shot.png";
          // The mark, the record of an attempt that asked on another host, and a record that could say so and was not read.
          const doubt = state === "unreadable" ? "record" : asks && host === "mini1" ? "images" : null;
          const query = `id=${RUN}&name=${name}&host=${host}`;
          if (role === "viewer" && (marked || doubt !== null)) {
            assert.equal(entry.state, "operators", why);
            assert.equal(entry.host, host, why);
            assert.ok(page.includes(doubt === null ? ARTIFACT_REQUEST_TEXT : ARTIFACT_DOUBT_TEXT[doubt]), why);
            assert.deepEqual(addresses(page), [], why);
            for (const path of [`/api/artifact?${query}`, `/api/artifact/frame?${query}`]) {
              const refused = await w.get(path, role);
              assert.equal(refused.status, 403, `${why} ${path}`);
              assert.equal(refused.text, marked ? ARTIFACT_REQUEST_REFUSAL : ARTIFACT_DOUBT_REFUSALS[doubt], why);
            }
            continue;
          }
          assert.deepEqual([entry.state, entry.host, entry.size], ["kept", host, Buffer.byteLength(text)], why);
          assert.equal(factOf(page, "Kept on"), host, why);
          assert.equal(factOf(page, "Size"), `${Buffer.byteLength(text)} B`, why);
          assert.ok(!page.includes("No longer kept:"), why);
          const at = addresses(page);
          assert.ok(at.length > 0 && at.every((a) => a.endsWith(`&host=${host}`)), `${why}: ${at}`);
          for (const path of at) assert.deepEqual(await w.get(path, role), { status: 200, text: trimmed(text), cut: false }, `${why} ${path}`);
          // What is kept with it is that host's too, each under that host's name.
          const beside = [...page.matchAll(/href="\/runs\/kept\?id=gh-both&name=([^"&]*)([^"]*)"/g)].filter(([, , rest]) => !rest.includes("Reload")).map((m) => [m[1], m[2]]);
          assert.ok(beside.every(([n, rest]) => Object.hasOwn(files, n) && rest === `&host=${host}`), `${why}: ${JSON.stringify(beside)}`);
        }
        const said = await w.pin({ id: RUN, name, host });
        if (state === "gone" || state === "unreadable") assert.equal(typeof said.refusal, "string", "a pin is put by the run's record");
        else if (name === "shot.png" && host === "mini2" || asks && host === "mini1") assert.match(said.refusal, /only an operator sees/, `${host} ${name}`);
        else assert.deepEqual([said.payload?.pin.host, said.payload?.pin.type], [host, name === "shot.png" ? "image/png" : "text/plain"], `${host} ${name}`);
      }
    }
    // A name only the other host keeps is not this link's.
    for (const [host, name] of [["mini1", "two.txt"], ["mini2", "one.txt"]]) {
      const { data, page } = await w.draw("artifact", `id=${RUN}&name=${name}&host=${host}`, "operator");
      assert.deepEqual([data.artifactEntry.state, data.artifactEntry.host], ["missing", host]);
      assert.ok(page.includes(`No longer kept: ${host} keeps no file of this name for ${RUN}.`));
      assert.equal((await w.get(`/api/artifact?id=${RUN}&name=${name}&host=${host}`, "operator")).status, 404);
    }
  });
}

test("Kept pages lists both hosts' files, and Open of each, by its own link, is the file of its row", { timeout: 30_000 }, async () => {
  const w = await world({ ...RECORD, host: "mini2" });
  const { data, page } = await w.draw("kept-pages", "", "operator");
  assert.equal(data.keptFiles.entries.length, 8);
  const rows = [...page.matchAll(/<a class="sk-name" href="\/runs\/kept\?([^"]*)">/g)].map((m) => m[1]);
  assert.equal(new Set(rows).size, 8, "no two rows share a link");
  for (const [i, e] of data.keptFiles.entries.entries()) {
    assert.ok(rows[i].endsWith(`&host=${e.host}`), "each names its host, this console's own too");
    const opened = await w.draw("artifact", rows[i], "operator");
    assert.deepEqual([opened.data.artifactEntry.state, opened.data.artifactEntry.host, opened.data.artifactEntry.size], ["kept", e.host, e.size], rows[i]);
  }
});

test("a link that names no host finds the file as it did: this host's first, then the record's, and says which", { timeout: 30_000 }, async () => {
  const w = await world(RECORD);
  const old = await w.draw("artifact", `id=${RUN}&name=same.txt`, "viewer");
  assert.deepEqual([old.data.artifactEntry.host, old.data.artifactEntry.size], ["mini1", Buffer.byteLength(HERE["same.txt"])], "the words are of the host that answered, never the record's over this one's file");
  for (const path of addresses(old.page)) assert.equal((await w.get(path, "viewer")).text, "from mini1", path);
  assert.deepEqual([(await w.pin({ id: RUN, name: "same.txt" })).payload.pin.host], ["mini1"]);
  rmSync(join(w.here, RUN), { recursive: true });
  const then = await w.draw("artifact", `id=${RUN}&name=same.txt`, "viewer");
  assert.deepEqual([then.data.artifactEntry.host, then.data.artifactEntry.size], ["mini2", Buffer.byteLength(THERE["same.txt"])]);
  const at = addresses(then.page);
  assert.ok(at.length > 0 && at.every((a) => a.endsWith("&host=mini2")));
  for (const path of at) assert.equal((await w.get(path, "viewer")).text, trimmed(THERE["same.txt"]), path);
  assert.deepEqual([(await w.pin({ id: RUN, name: "same.txt" })).payload.pin.host], ["mini2"]);
});

test("the run's page shows one host's files, and each link, image and Pin of its card is that host's", { timeout: 30_000 }, async () => {
  for (const [host, files] of [["mini1", HERE], ["mini2", THERE]]) {
    const w = await world(RECORD);
    if (host === "mini2") rmSync(join(w.here, RUN), { recursive: true });
    const { page } = await w.draw("run", `id=${RUN}`, "operator");
    const at = addresses(page);
    assert.ok(at.some((a) => a.includes("shot.png")), host);
    for (const path of at) {
      const name = new URL(path, "http://c").searchParams.get("name");
      assert.equal((await w.get(path, "operator")).text, trimmed(files[name]), path);
    }
    const pins = [...page.matchAll(/data-action="artifact-pin"[^]*?name="name" value="([^"]*)"[^]*?name="host" value="([^"]*)"/g)].map((m) => [m[1], m[2]]);
    assert.ok(pins.length > 0 && pins.every(([, h]) => h === host), JSON.stringify(pins));
    for (const [name, h] of pins) assert.equal((await w.get(`/api/artifact?id=${RUN}&name=${name}&host=${h}`, "viewer")).text, trimmed(files[name]), name);
  }
});

test("a viewer's run page names no file of an attempt here where the record is of one elsewhere whose request shows images", { timeout: 30_000 }, async () => {
  const w = await world({ ...RECORD, request: IMAGES });
  const viewer = await w.draw("run", `id=${RUN}`, "viewer");
  assert.ok(!viewer.page.includes("one.txt") && !viewer.page.includes("shot.png"));
  assert.ok(viewer.page.includes("3 files are for an operator only: this run's request shows images, and nothing says which of these they are."));
  const operator = await w.draw("run", `id=${RUN}`, "operator");
  assert.ok(operator.page.includes("one.txt") && operator.page.includes("this run's request shows images, and this may be one"));
  assert.ok(!operator.page.includes('data-action="artifact-pin"'), "a pin shows a file to every viewer");
  // The record of the host that answers: its own marks are the account, and settle it.
  rmSync(join(w.here, RUN), { recursive: true });
  const theirs = await w.draw("run", `id=${RUN}`, "viewer");
  assert.ok(theirs.page.includes("two.txt") && !theirs.page.includes("shot.png"));
});

test("marks of one attempt are no account of another's request: with the record of mini1's, mini2's unmarked files are an operator's too", { timeout: 30_000 }, async () => {
  const w = await world({ ...RECORD, host: "mini1", request: IMAGES });
  for (const [host, name] of [["mini2", "two.txt"], ["mini1", "one.txt"]]) {
    const query = `id=${RUN}&name=${name}&host=${host}`;
    assert.deepEqual((({ state, requestDoubt }) => [state, requestDoubt])((await w.draw("artifact", query, "viewer")).data.artifactEntry), ["operators", "images"], host);
    assert.deepEqual(await w.get(`/api/artifact?${query}`, "viewer"), { status: 403, text: ARTIFACT_DOUBT_REFUSALS.images }, host);
    assert.equal((await w.get(`/api/artifact?${query}`, "operator")).status, 200, host);
  }
});

test("on the host of the first attempt, whose own record knows no request, the later attempt's record still decides", { timeout: 30_000 }, async () => {
  const first = { ...RECORD, attempt: 1, host: "mini1", outcome: "failed" };
  const later = { ...RECORD, request: IMAGES };
  const seen = async (mirror, own, role = "viewer") => {
    const w = await world(mirror, own);
    const out = [];
    for (const named of ["&host=mini1", ""]) {
      const query = `id=${RUN}&name=shot.png${named}`;
      const entry = (await w.draw("artifact", query, role)).data.artifactEntry;
      const got = await w.get(`/api/artifact?${query}`, role);
      out.push([entry.state, entry.requestDoubt, got.status]);
      if (got.status === 403) assert.equal(got.text, ARTIFACT_DOUBT_REFUSALS.images);
    }
    assert.deepEqual(out[0], out[1], "a link that names this host and one that names none");
    return out[0];
  };
  assert.deepEqual(await seen(later, first), ["operators", "images", 403]);
  assert.deepEqual(await seen(later, first, "operator"), ["kept", "images", 200]);
  const w = await world(later, first);
  assert.equal((await w.pin({ id: RUN, name: "shot.png", host: "mini1" })).status, 409, "a pin shows a file to every viewer");
  const run = await w.draw("run", `id=${RUN}`, "viewer");
  assert.ok(!run.page.includes("shot.png") && !run.page.includes("one.txt"), "nor does the run's page name one");
  // Only a LATER attempt has a say, and a mirror that says nothing takes no file from a fleet of one host.
  assert.deepEqual(await seen({ ...later, attempt: 1 }, { ...first, attempt: 2 }), ["kept", undefined, 200]);
  for (const mirror of [null, "unreadable", first]) assert.deepEqual(await seen(mirror, first), ["kept", undefined, 200], JSON.stringify(mirror));
});

test("a request's image is asked of the host the request names, though this one keeps a file of that name", { timeout: 30_000 }, async () => {
  const w = await world(RECORD);
  assert.deepEqual(await w.fleet.requestImages([{ runId: RUN, host: "mini2" }]), { [RUN]: { state: "kept", files: { "shot.png": { type: "image/png", size: Buffer.byteLength(THERE["shot.png"]) } } } });
  assert.deepEqual(await w.fleet.requestImages([{ runId: RUN, host: "mini1" }]), { [RUN]: { state: "kept", files: {} } }, "no request named one here");
});

test("an always-on automation's page kept on two hosts: the link's host decides the page, the frame, the download and the pin; without one, this host's first", { timeout: 30_000 }, async () => {
  const w = await world(RECORD);
  for (const [search, host] of [["&host=mini1", "mini1"], ["&host=mini2", "mini2"], ["", "mini1"]]) {
    for (const role of ["operator", "viewer"]) {
      const { data, page } = await w.draw("artifact", `resident=triage&name=report.html${search}`, role);
      assert.deepEqual([data.artifactEntry.state, data.artifactEntry.host, data.artifactEntry.size], ["kept", host, Buffer.byteLength(PAGES[host])], `${search} ${role}`);
      const at = addresses(page);
      assert.ok(at.length > 0);
      for (const path of at) assert.equal((await w.get(path, role)).text, trimmed(PAGES[host]), path);
    }
    if (search !== "") assert.equal((await w.pin({ resident: "triage", name: "report.html", host })).payload.pin.host, host);
  }
});

test("Back leads to a run's page while it has a record to show, and to Kept pages once nothing holds one", { timeout: 30_000 }, async () => {
  const back = async (record, search) => /<a class="back" href="([^"]*)">(?:<svg[^]*?<\/svg>)?([^<]*)</.exec((await (await world(record)).draw("artifact", search, "viewer")).page).slice(1);
  assert.deepEqual(await back(RECORD, `id=${RUN}&name=same.txt&host=mini2`), [`/run?id=${RUN}`, RUN]);
  assert.deepEqual(await back(null, `id=${RUN}&name=same.txt&host=mini2`), ["/runs/kept-pages", "Kept pages"]);
  assert.deepEqual(await back(null, "id=gh-nobody&name=same.txt"), ["/runs/kept-pages", "Kept pages"]);
  assert.deepEqual(await back("unreadable", `id=${RUN}&name=same.txt&host=mini2`), [`/run?id=${RUN}`, RUN], "a record that could not be read may be there on the next load");
  assert.deepEqual(await back(null, "resident=triage&name=report.html"), ["/automation/residents/triage", "triage"]);
});

test("a viewer's images of one far host ask its history one at a time", { timeout: 30_000 }, async () => {
  const w = await world(null);
  const got = await Promise.all(Array.from({ length: 6 }, () => w.get(`/api/artifact?id=${RUN}&name=two.txt&host=mini2`, "viewer")));
  assert.deepEqual(got.map((g) => g.status), Array(6).fill(200), "a history answers one question at a time, and a busy one would have read as a record nobody could read");
});
