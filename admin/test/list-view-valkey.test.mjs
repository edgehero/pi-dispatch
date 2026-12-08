import assert from "node:assert/strict";
import { test } from "node:test";
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { makeRoadmapLists } from "@edgehero/pi-dispatch/roadmap-lists";
import { ROADMAP_LISTS_KEY, roadmapListKeys } from "@edgehero/pi-dispatch/roadmap-store";
import { makeListsService } from "../src/list-view.mjs";

// Central lists in the console against a LIVE Valkey (VALKEY_TEST_URL, required in CI): a list's preview writes nothing
// (REQ-OPERATOR-CONSOLE-ACTIONS), so the drop of a project projects.json no longer names is written only by a read that
// keeps it (an edit's confirm, the Lists tab), never by a preview's read.
const URL = process.env.VALKEY_TEST_URL;

test("a list's preview read leaves a dropped project unwritten; a read that keeps it writes it, audited", { skip: URL ? false : "needs VALKEY_TEST_URL", timeout: 30_000 }, async (t) => {
	const redis = makeRedisClient(URL, {});
	const id = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
	t.after(async () => {
		await redis.srem(ROADMAP_LISTS_KEY, id);
		await redis.del(...Object.values(roadmapListKeys(id)).filter((k) => typeof k === "string"));
		redis.disconnect();
	});
	const rows = [];
	const audit = { append: (row) => rows.push(row) };
	assert.equal((await makeRoadmapLists({ redis, audit, host: "setup", keepDrops: true }).add({ id, name: "Launch", projects: ["web", "api"] }, { by: "ops" })).outcome, "added");
	const config = roadmapListKeys(id).config;
	const stored = await redis.get(config);
	const added = rows.length;
	const service = makeListsService({ redis, audit, store: { items: async () => null, current: async () => null } });
	// projects.json now names web alone: a preview's read sees api gone and writes nothing.
	const peeked = await service.declaration(id, { projectIds: ["web"] });
	assert.deepEqual(peeked.list.projects, ["web"], "the answer leaves the dropped project out");
	assert.equal(await redis.get(config), stored, "the stored declaration is as it was");
	assert.equal(rows.length, added, "no audit row");
	const board = await service.read(id, { projectIds: ["web"] });
	assert.equal(board.unreadable, undefined);
	assert.equal(await redis.get(config), stored, "a preview's board read writes nothing either");
	// A read that keeps it writes the drop, audited first.
	await service.declaration(id, { projectIds: ["web"], keep: true });
	assert.deepEqual(JSON.parse(await redis.get(config)).projects, ["web"]);
	assert.ok(rows.length > added, "the drop is audited");
});
