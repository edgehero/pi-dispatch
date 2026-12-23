// Issue #1240: what the council store promises, run once on the in-memory stand-in and once on a real Valkey.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { councilEnded, takeCouncilOver } from "../../src/council-end.mjs";
import { COUNCIL_DECISIONS_KEPT, COUNCIL_DECISIONS_KEPT_MS, COUNCIL_KEPT_MS, COUNCIL_LISTED, councilId, councilJobId, councilRecordOf, councilTextOf, makeCouncilStore } from "../../src/council-record.mjs";

const AT = Date.UTC(2026, 11, 13, 10, 0, 0);
const hex = (text) => createHash("sha256").update(text).digest("hex");
export const TEXT = Object.freeze({ ask: "Per key, or per account?", summary: null, choices: [{ key: "per-key", label: "Per API key", effect: null }, { key: "per-account", label: "Per account", effect: null }], reasons: [] });
export function recordOf(over = {}, name = "q", generation = 1) {
	const request = { kind: "question", id: hex(name), generation, runId: "gh-2f6a", item: "github:acme/api#131", gate: null, choices: ["per-key", "per-account"] };
	const id = councilId(request);
	return { v: 1, id, project: "api", mode: "shadow", state: "queued", request, members: [{ role: "risk", model: "anthropic/claude-opus-5-5" }, { role: "cost", model: "openrouter/openai/gpt-5.2" }], rounds: 2, capMicros: 300_000, dayMicros: 3_000_000, minutes: 5, mandate: { classes: ["convention"], gates: [] }, at: AT, jobId: councilJobId(id), votes: [], classed: null, person: null, ...over };
}

export function councilStoreContract(test, where, connect) {
	const on = (name, body, now = () => AT) => test(`${name} (${where})`, async () => {
		const { redis, prefix, close } = await connect();
		try { await body(makeCouncilStore({ redis, prefix, now }), redis, prefix); } finally { await close(); }
	});

	on("a request has one council: the first write wins, and asked again it is another", async (store) => {
		const first = recordOf();
		assert.equal(await store.open(first, TEXT), true);
		assert.equal(await store.open({ ...first, state: "finished" }, TEXT), false);
		assert.equal((await store.read(first.id)).state, "queued");
		const again = recordOf({}, "q", 2);
		assert.notEqual(again.id, first.id);
		assert.equal(await store.open(again, TEXT), true);
		assert.deepEqual((await store.list("api")).records.map((r) => r.request.generation).sort(), [1, 2]);
		assert.deepEqual(await store.readText(first.id), TEXT);
		await assert.rejects(store.open({ ...first, request: { ...first.request, id: hex("other") } }, TEXT), /malformed/, "an id that is not its request's");
		await assert.rejects(store.open({ ...recordOf({}, "big"), read: { files: "x".repeat(40_000) } }, TEXT), /too large/);
	});

	on("a change is a compare-and-set: the loser reads again and decides from what is there now", async (store, redis, prefix) => {
		const record = recordOf();
		await store.open(record, TEXT, { open: AT - 1 });
		const key = `${prefix}r:${record.id}`;
		const states = [];
		const lost = await store.update(record.id, (r) => {
			states.push(r.state);
			// Another worker's write, landing between this one's read and its script.
			if (states.length === 1) { const other = JSON.stringify({ ...r, state: "voting" }); if (redis.set) redis.set(key, other); else redis.strings.set(key, other); }
			return r.state === "queued" ? { record: { ...r, state: "finished" }, open: null, hold: 7, spend: 3, day: "2026-12-13", decisions: [{ at: AT, kind: "question", by: "person", ask: "x" }] } : null;
		});
		assert.deepEqual(states, ["queued", "voting"], "called again with the record as it is");
		assert.ok(lost.declined);
		assert.equal((await store.read(record.id)).state, "voting", "what it had decided before is written nowhere");
		assert.deepEqual(await store.day("api", "2026-12-13"), { held: 0, spent: 0, councils: 0 }, "nor is the money that went with it");
		assert.deepEqual(await store.due("open"), [record.id]);
		assert.deepEqual(await store.decisions("api"), []);
	});

	on("a field a later release adds survives a change made here, and no reader is handed it", async (store) => {
		const record = { ...recordOf(), later: { x: 1 } };
		await store.open(record, TEXT);
		await store.update(record.id, (r) => ({ record: { ...r, state: "voting" } }));
		assert.deepEqual((await store.stored(record.id)).later, { x: 1 });
		assert.equal((await store.read(record.id)).later, undefined);
		assert.deepEqual(councilRecordOf({ v: 3, id: record.id }), { newer: true, id: record.id });
		const vote = { member: 0, round: 1, choice: "per-key", sure: "likely", enough: true, costMicros: 1, ms: 1 };
		assert.deepEqual(councilRecordOf({ ...record, votes: [vote, { ...vote, member: 7 }, { ...vote, choice: "../x" }] }).votes, [{ ...vote, flagged: true }], "a vote that does not say it is clean is not");
		assert.equal((await store.update(hex("none"), () => ({}))).missing, true);
		assert.equal(await store.read("../../x"), null);
	});

	on("the day: a hold under its cap, refused above it with nothing written, settled on the day it was taken", async (store) => {
		const day = "2026-12-13";
		const hold = (id) => store.update(id, (r) => ({ record: { ...r, state: "voting" }, hold: 2_000_000, count: 1, day, dayLimit: 3_000_000 }));
		const [one, two] = [recordOf({}, "1"), recordOf({}, "2")];
		await store.open(one, TEXT);
		await store.open(two, TEXT);
		assert.ok((await hold(one.id)).ok);
		assert.equal((await hold(two.id)).capped, true);
		assert.equal((await store.read(two.id)).state, "queued", "the refused one is as it was");
		assert.deepEqual(await store.day("api", day), { held: 2_000_000, spent: 0, councils: 1 });
		await store.update(one.id, (r) => ({ record: { ...r, state: "finished" }, hold: -2_000_000, spend: 1_000_000, day }));
		assert.deepEqual(await store.day("api", day), { held: 0, spent: 1_000_000, councils: 1 });
		assert.ok((await hold(two.id)).ok, "exactly the cap fits");
		const three = recordOf({}, "3");
		await store.open(three, TEXT);
		assert.equal((await store.update(three.id, (r) => ({ record: r, hold: 1, day, dayLimit: 3_000_000 }))).capped, true, "what is spent counts beside what is held");
		assert.deepEqual(await store.day("web", day), { held: 0, spent: 0, councils: 0 }, "another project's day is its own");
	});

	on("the indexes: what is due is found, moved and taken out, and nothing is put back that is not there", async (store) => {
		const record = recordOf();
		await store.open(record, TEXT, { open: AT - 1, waiting: AT + 5000 });
		assert.deepEqual(await store.due("open"), [record.id]);
		assert.deepEqual(await store.due("waiting"), []);
		await store.lookAgain("open", record.id, AT + 1);
		assert.deepEqual(await store.due("open"), []);
		await store.update(record.id, (r) => ({ record: r, open: null, waiting: AT }));
		assert.deepEqual(await store.due("waiting"), [record.id]);
		await store.lookAgain("open", record.id, AT - 5);
		assert.deepEqual(await store.due("open"), [], "a council that ended is not looked at again");
		await store.update(record.id, (r) => ({ record: r, waiting: null }));
		assert.deepEqual(await store.due("waiting"), []);
		await store.update(record.id, (r) => ({ record: r, waiting: AT }));
		await store.lookAgain("waiting", record.id, null);
		assert.deepEqual(await store.due("waiting"), []);
	});

	on("earlier decisions: the newest fifty of ninety days, rebuilt, with the decision in the change that noted it", async (store) => {
		const record = recordOf();
		await store.open(record, TEXT);
		const decision = (i, at) => ({ at, kind: "question", class: "convention", gate: null, choice: "per-key", label: "Per API key", by: "person", who: hex("ops"), ask: `Ask ${i}`, said: null, runId: "gh-1", secret: "x" });
		const add = (d) => store.update(record.id, (r) => ({ record: r, decisions: [d] }));
		await add(decision("old", AT - COUNCIL_DECISIONS_KEPT_MS - 1));
		assert.deepEqual(await store.decisions("api"), [], "one past its time is never read");
		for (let i = 0; i < COUNCIL_DECISIONS_KEPT + 3; i++) await add(decision(i, AT - 10_000 + i));
		const kept = await store.decisions("api");
		assert.equal(kept.length, COUNCIL_DECISIONS_KEPT);
		assert.equal(kept[0].ask, `Ask ${COUNCIL_DECISIONS_KEPT + 2}`, "newest first");
		assert.equal(kept[0].secret, undefined);
		await add({ ...decision("bad", AT), by: "nobody" });
		assert.equal((await store.decisions("api")).length, COUNCIL_DECISIONS_KEPT, "nothing that is not a decision is kept");
	});

	on("the private half: rewritten with the votes' reasons, and only ever its own shape", async (store, redis, prefix) => {
		const record = recordOf();
		await store.open(record, TEXT);
		await store.update(record.id, (r) => ({ record: r, text: { ...TEXT, reasons: [{ member: 1, round: 2, text: "Because.", token: "x" }], extra: 1 } }));
		assert.deepEqual(await store.readText(record.id), { ...TEXT, reasons: [{ member: 1, round: 2, text: "Because." }] });
		assert.ok(!(await redis.get(`${prefix}t:${record.id}`)).includes("token"), "nor is anything else written");
		assert.equal(councilTextOf(null), null);
	});

	on("the issue is a key of its own that no ended council has, and no other key holds a word of it", async (store, redis, prefix) => {
		const item = { title: "T", body: "PRIVATE ISSUE BODY", cut: false };
		const [live, ended] = [recordOf(), recordOf({ state: "finished" }, "ended")];
		await store.open(live, { ...TEXT, item });
		await store.open(ended, { ...TEXT, item });
		assert.deepEqual([(await store.readText(live.id)).item, (await store.readText(ended.id)).item], [item, undefined], "one that had ended when it was written never had it");
		const others = async () => JSON.stringify([await redis.get(`${prefix}r:${live.id}`), await redis.get(`${prefix}t:${live.id}`)]);
		assert.ok(!(await others()).includes("PRIVATE"));
		await store.update(live.id, (r) => ({ record: { ...r, state: "voting" }, text: { ...TEXT, item } }));
		assert.deepEqual((await store.readText(live.id)).item, item, "a write that does not end it leaves it");
		assert.ok(!(await others()).includes("PRIVATE"), "and one that hands it back writes it nowhere else");
		await store.update(live.id, (r) => ({ record: { ...r, state: "finished" } }));
		assert.equal((await store.readText(live.id)).item, undefined);
		assert.equal(await redis.get(`${prefix}i:${live.id}`), null);
	});

	on("many councils in one read: those that are there, by their ids, whatever was asked for", async (store, redis, prefix) => {
		const [one, two] = [recordOf({}, "1"), recordOf({ state: "finished" }, "2")];
		await store.open(one, TEXT);
		await store.open(two, TEXT);
		const astray = `${prefix}r:../x`;
		if (redis.set) await redis.set(astray, JSON.stringify(one)); else redis.strings.set(astray, JSON.stringify(one));
		const got = await store.readMany([one.id, hex("none"), two.id, one.id, "../x", null]);
		assert.deepEqual([...got].map(([id, r]) => [id, r.state]), [[one.id, "queued"], [two.id, "finished"]]);
		assert.equal((await store.readMany([])).size, 0);
		// A damaged one is left out as one that is not there is, unless the reader asks which of the two it is.
		const key = `${prefix}r:${two.id}`;
		if (redis.set) await redis.set(key, "{damaged"); else redis.strings.set(key, "{damaged");
		assert.deepEqual([...(await store.readMany([one.id, two.id, hex("none")])).keys()], [one.id]);
		assert.deepEqual((await store.readMany([two.id, hex("none")], { damaged: true })), new Map([[two.id, { damaged: true, id: two.id }]]));
	});

	on("how long ago a request was put to its council, by the store's own clock, and nothing of one whose life nobody can tell", async (store, redis, prefix) => {
		const [one, two] = [recordOf({}, "1"), recordOf({}, "2")];
		await store.open(one, TEXT);
		await store.open(two, TEXT);
		const left = async (id, ms) => (redis.lives ? redis.lives.set(`${prefix}r:${id}`, ms) : ms === -1 ? redis.persist(`${prefix}r:${id}`) : redis.pexpire(`${prefix}r:${id}`, ms));
		await left(one.id, COUNCIL_KEPT_MS - 90_000);
		await left(two.id, -1);
		const got = await store.ages([one.id, two.id, hex("none"), "../x"]);
		assert.deepEqual([...got.keys()], [one.id], "one with no end and one that is gone say nothing");
		assert.ok(got.get(one.id) >= 90_000 && got.get(one.id) < 95_000, String(got.get(one.id)));
		await left(one.id, COUNCIL_KEPT_MS + 60_000);
		assert.equal((await store.ages([one.id])).size, 0, "a life this release did not give");
	});

	on("a council in a mode this build does not count is never ended or marked here, and says which mode", async (store) => {
		for (const state of ["queued", "voting"]) {
			const record = recordOf({ state, mode: "a-later-mode" }, state);
			await store.open(record, TEXT);
			const got = await takeCouncilOver({ store, id: record.id, now: () => AT });
			assert.deepEqual([got.ok, got.mode, (await store.read(record.id)).state, (await store.read(record.id)).taken], [undefined, "a-later-mode", state, null]);
		}
	});

	on("a council a person takes over and one that finishes at that moment: one of the two is written", async (store) => {
		for (let i = 0; i < 12; i++) {
			const record = recordOf({ state: "voting", setup: hex("s"), knows: { notes: true, decisions: 5, whole: true, files: 1 } }, `w${i}`);
			await store.open(record, TEXT);
			const [person, worker] = await Promise.all([
				takeCouncilOver({ store, id: record.id, now: () => AT }),
				store.update(record.id, (r) => (r.state === "voting" ? { record: councilEnded(r, { stop: "lost" }, { at: AT }), open: null } : null)),
			]);
			assert.ok(worker.ok, "the worker always has the last word on its own council");
			const end = await store.read(record.id);
			assert.deepEqual([end.state, end.outcomes.includes("taken-over"), end.taken !== null], ["finished", person.ok === true, person.ok === true]);
			if (!person.ok) assert.equal(person.finished, true);
		}
	});

	on("a project's list is newest first, bounded, and says what it could not read", async (store, redis, prefix) => {
		const ids = [];
		for (let i = 0; i < 4; i++) { const r = recordOf({ at: AT + i }, `l${i}`); ids.push(r.id); await store.open(r, TEXT); }
		assert.deepEqual((await store.list("api")).records.map((r) => r.id), [...ids].reverse());
		assert.equal((await store.list("api", { limit: 2 })).records.length, 2);
		const key = `${prefix}r:${ids[0]}`;
		if (redis.set) await redis.set(key, "{"); else redis.strings.set(key, "{");
		const got = await store.list("api", { limit: COUNCIL_LISTED + 50 });
		assert.deepEqual([got.records.length, got.unreadable], [3, 1]);
	});
}
