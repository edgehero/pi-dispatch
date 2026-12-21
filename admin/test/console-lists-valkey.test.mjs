import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { makeRoadmapLists } from "@edgehero/pi-dispatch/roadmap-lists";
import { ROADMAP_LISTS_KEY, makeRoadmapAudit, makeRoadmapListStore, roadmapListKeys } from "@edgehero/pi-dispatch/roadmap-store";
import { loadPageData, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { makeRoadmapService } from "../src/roadmap-view.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Central lists, the console half, against a LIVE Valkey (VALKEY_TEST_URL, required in CI): opening Projects > Lists or
// the fleet's Timeline is a GET, and a GET writes nothing. A list naming a project projects.json no longer names is
// drawn without it and with its note, but the drop is stored only by the list's next confirm (a read that keeps it), and
// no audit row is written by the page. The keeping read at the end shows this probe sees a write when there is one.
const URL = process.env.VALKEY_TEST_URL;
const NOW = Date.UTC(2026, 11, 8, 12, 0, 0);
const W = (n) => `github:acme/web#${n}`;

test("opening the Lists tab and the fleet's Timeline writes nothing: a project that left is noted, never stored, and no audit row", { skip: URL ? false : "needs VALKEY_TEST_URL", timeout: 30_000 }, async (t) => {
  const redis = makeRedisClient(URL, {});
  const id = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  t.after(async () => {
    await redis.srem(ROADMAP_LISTS_KEY, id);
    await redis.del(...Object.values(roadmapListKeys(id)).filter((k) => typeof k === "string"));
    redis.disconnect();
  });
  const logsDir = tempDir("pd-lists-page-");
  const audit = makeRoadmapAudit({ logsDir });
  // Declared with a project, "gone", that projects.json below does not name; its lanes hold one item of web.
  assert.equal((await makeRoadmapLists({ redis, audit, host: "setup", keepDrops: true, now: () => NOW - 3_600_000 }).add({ id, name: "Launch", projects: ["web", "gone"] }, { by: "ops" })).outcome, "added");
  const store = makeRoadmapListStore({ redis, audit, host: "setup" });
  const roadmap = { version: 1, list: id, lanes: { now: [W(1)], next: [], later: [], notPlanned: [] }, why: {}, forecast: {}, dependsOn: {} };
  assert.equal((await store.write(id, { roadmap, expectedId: null, writer: { kind: "person", by: "ops" }, row: { outcome: "applied", kind: "person-move", ref: W(1), from: null, to: "now" }, now: NOW - 3_000_000, touched: [W(1)] })).outcome, "applied");

  // Every key of the list, as Valkey holds it, and every roadmap audit row on disk.
  const keys = async () => {
    const out = {};
    for (const k of (await redis.keys(`roadmap-list:${id}*`)).sort()) {
      const type = await redis.type(k);
      out[k] = type === "string" ? await redis.get(k) : type === "hash" ? await redis.hgetall(k) : type === "list" ? await redis.lrange(k, 0, -1) : type;
    }
    out.index = await redis.sismember(ROADMAP_LISTS_KEY, id);
    return out;
  };
  const audited = () => {
    const dir = join(logsDir, "roadmaps");
    return existsSync(dir) ? readdirSync(dir).sort().map((f) => readFileSync(join(dir, f), "utf8")).join("") : "";
  };
  const before = await keys();
  const rowsBefore = audited();

  const snapshot = { projects: { projects: [{ id: "web", members: ["github:acme/web"] }] }, triggers: { triggers: [] }, parked: [] };
  const deps = { fleet: { snapshot: async () => snapshot }, roadmap: makeRoadmapService({ redis, logsDir, now: () => NOW }), now: () => NOW };
  const query = parsePageQuery("projects-lists", new URLSearchParams(`id=${id}`)).query;
  const data = await loadPageData("projects-lists", query, deps, { role: "operator" });
  const read = data.listBoard.read;
  assert.equal(read.unreadable, undefined);
  assert.deepEqual(read.list.projects, ["web"], "the project that left is left out");
  assert.deepEqual(read.list.dropped.map((d) => d.project), ["gone"], "and noted");
  assert.deepEqual(read.current.roadmap.lanes.now, [W(1)]);
  const page = String((await renderPage("projects-lists", { query, session: { name: "ops", role: "operator" }, data, readOnly: false, theme: null, maxStreams: 4 })).html);
  assert.match(page, /gone left on <time datetime="2026-12-08T[^"]+" data-time="exact">2026-12-08 \d\d:\d\d UTC<\/time>/, "the page says so");
  // Issue #1363: the tab reads every list's lanes for its table's Now; the fleet chat's read of the same page does not.
  assert.deepEqual(data.centralLists.lists.find((l) => l.id === id).current.roadmap.lanes.now, [W(1)]);
  assert.match(page, /<td class="num">1<\/td>/, "the table says how full its Now is");
  const chat = await loadPageData("projects-lists", query, deps, { role: "operator", chat: true });
  assert.equal("current" in chat.centralLists.lists.find((l) => l.id === id), false, "the chat's copy holds no lanes of every list");
  // The fleet's Timeline reads every list with its lanes, the same way.
  const timeline = await loadPageData("projects-timeline", parsePageQuery("projects-timeline", new URLSearchParams("")).query, deps, { role: "operator" });
  assert.deepEqual(timeline.centralLists.lists.find((l) => l.id === id).list.projects, ["web"]);

  assert.deepEqual(await keys(), before, "no key of the list moved");
  assert.equal(audited(), rowsBefore, "no audit row");

  // A confirm's read keeps the drop: the declaration is written again without the project, after an audit row.
  await deps.roadmap.lists.read(id, { projectIds: ["web"], keep: true });
  assert.deepEqual(JSON.parse(await redis.get(roadmapListKeys(id).config)).projects, ["web"]);
  assert.ok(audited().length > rowsBefore.length, "the drop is audited");
});
