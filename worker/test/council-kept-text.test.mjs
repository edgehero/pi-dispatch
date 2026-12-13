// Issue #1240 (INT-COUNCIL-RECORD): the run's copy of the issue is kept for the members to read, so no ended council has one, however it
// ended, and one nobody ends does not keep it for longer than a council can take.
import assert from "node:assert/strict";
import { test } from "node:test";
import { COUNCIL_ITEM_KEPT_MS, councilId } from "../src/council-record.mjs";
import { COUNCIL_SETTLE_GRACE_MS, COUNCIL_START_MS } from "../src/council-runtime.mjs";
import { COUNCIL_MINUTES_MAX } from "../src/council-settings.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { councilWorld, hex, NOW, question, settingsOf } from "./helpers/council-world.mjs";
const Q = councilId({ kind: "question", id: hex("q"), generation: 1 });
const job = (w) => [...w.jobs].at(-1);
const resolve = async (w) => { const [jobId, j] = job(w); return w.runtime.resolve(j.data, jobId); };
const cases = {
	"a person answered while it waited": async (w) => { const q = question({ state: "answered", answer: { decisionId: "gh-9", actor: { kind: "operator", id: hex("ops") }, text: "/choose per-key", choice: "per-key", at: NOW + 1000 } }); w.requests.question.set(q.id, q); await w.runtime.decided({ kind: "question", id: hex("q") }); },
	"the settings changed": async (w) => { w.projects[0].council = settingsOf({ rounds: 1 }); await resolve(w); },
	"no files": async (w) => { w.files = {}; await w.runtime.prepare((await resolve(w)).data, { jobDir: tempDir("kept-") }); },
	"too late": async (w) => { w.clock.at = NOW + COUNCIL_START_MS + 60_000; await resolve(w); },
	"a cap refused it": async (w) => { await w.runtime.refused(job(w)[1].data, { outcome: "policy", reason: "over-budget" }); },
	"its worker died": async (w) => { const { data } = await resolve(w); await w.runtime.prepare(data, { jobDir: tempDir("kept-") }); await w.runtime.hold(data); w.states.set(job(w)[0], "missing"); w.clock.at = NOW + 3_600_000; await w.runtime.tick(); },
};
for (const [name, act] of Object.entries(cases)) test(`an ended council keeps no copy of the issue: ${name}`, async () => {
	const w = await councilWorld(); w.given = { title: "T", body: "PRIVATE ISSUE BODY" };
	await w.ask(); assert.equal((await w.store.readText(Q)).item.body, "PRIVATE ISSUE BODY"); await act(w);
	assert.equal((await w.store.read(Q)).state, "finished"); assert.equal((await w.store.readText(Q)).item, undefined);
});

test("an ended council keeps no copy of the issue: its votes were counted", async () => {
	const w = await councilWorld(); w.given = { title: "T", body: "PRIVATE ISSUE BODY" };
	w.item = { ...w.item, title: "T", body: w.given.body };
	await w.ask(); await w.run();
	assert.deepEqual([(await w.store.read(Q)).state, (await w.store.readText(Q)).item, (await w.store.readText(Q)).reasons.length], ["finished", undefined, 4]);
});

test("a copy nobody takes away goes by itself, after the longest a council can take and not much later", async () => {
	const longest = COUNCIL_START_MS + (COUNCIL_MINUTES_MAX + 5) * 60_000 + COUNCIL_SETTLE_GRACE_MS;
	assert.ok(COUNCIL_ITEM_KEPT_MS >= longest && COUNCIL_ITEM_KEPT_MS <= longest + 30 * 60_000, `${COUNCIL_ITEM_KEPT_MS} for ${longest}`);
	const w = await councilWorld();
	await w.ask();
	assert.equal(w.redis.ttls.get(`council:i:${Q}`), COUNCIL_ITEM_KEPT_MS);
	assert.ok(!JSON.stringify([...w.redis.strings].filter(([key]) => !key.startsWith("council:i:"))).includes(w.given.body), "and no other key holds a word of it");
});
