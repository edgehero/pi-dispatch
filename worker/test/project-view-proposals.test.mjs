import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { proposingAutomation, makeCollectView } from "../src/project-view-collect.mjs";
import { PROJECT_VIEW_MAX_BYTES } from "../src/project-view.mjs";
import { RESIDENT_VIEWS_BYTES, RESIDENT_VIEWS_MAX, makeResidentViewsSync, readResidentViewsFile, residentViewsKey } from "../src/resident-views.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1328: what a job and an always-on automation propose. Both files are a model's: a proposal at most, and never a throw.

const spec = (id, over = {}) => ({ id, layout: "table", source: "work", ...over });
const fakeStore = (answer = () => ({ outcome: "applied" })) => {
	const asked = [];
	return { asked, propose: async (project, view, { by }) => { asked.push({ project, view, by }); return answer(view); } };
};

test("a completed job's file becomes one proposal in the run's name", async () => {
	const outboxDir = tempDir("vp-");
	const store = fakeStore();
	const collect = makeCollectView({ store });
	const job = { kind: "local", trigger: { id: "nightly" } };
	const ask = { prepared: { outboxDir }, project: "pay", jobId: "gh-1", job };
	assert.equal(await collect(ask), null, "no file, nothing said");
	assert.equal(await collect({ ...ask, prepared: { outboxDir: join(outboxDir, "none") } }), null);
	writeFileSync(join(outboxDir, "view.json"), JSON.stringify(spec("lanes", { title: "By lane" })));
	assert.deepEqual(await collect(ask), { project: "pay", outcome: "proposed", reason: null, view: "lanes" });
	assert.deepEqual([store.asked[0].project, store.asked[0].by, store.asked[0].view.title], ["pay", { kind: "job", name: "gh-1", automation: proposingAutomation(job) }, "By lane"]);
});

test("a job's file that is no view is refused by a closed word, and a store that fails is no throw", async () => {
	const outboxDir = tempDir("vp-");
	const at = join(outboxDir, "view.json");
	const store = fakeStore();
	const said = [];
	const collect = makeCollectView({ store, log: (event, fields) => said.push(JSON.stringify([event, fields])) });
	const ask = { prepared: { outboxDir }, project: "pay", jobId: "gh-1" };
	for (const [bytes, reason, field] of [["{", "view-invalid", "spec"], [JSON.stringify(spec("a", { filter: { model: "s3cret" } })), "view-invalid", "filter"], [" ".repeat(PROJECT_VIEW_MAX_BYTES + 1), "view-oversize"], [Buffer.from([0xff, 0xfe]), "view-invalid", "spec"]]) {
		writeFileSync(at, bytes);
		assert.deepEqual(await collect(ask), { project: "pay", outcome: "refused", reason, ...(field && { field }) });
	}
	renameSync(at, `${at}.moved`);
	writeFileSync(join(outboxDir, "elsewhere"), JSON.stringify(spec("a")));
	symlinkSync(join(outboxDir, "elsewhere"), at);
	assert.equal((await collect(ask)).reason, "view-not-regular-file");
	assert.deepEqual(store.asked, []);
	assert.doesNotMatch(said.join(""), /s3cret/);
	const other = join(tempDir("vp-"));
	writeFileSync(join(other, "view.json"), JSON.stringify(spec("a")));
	const inOther = { ...ask, prepared: { outboxDir: other } };
	assert.equal((await makeCollectView({ store: { propose: async () => { throw new Error("down"); } } })(inOther)).reason, "view-store-unread");
	for (const [outcome, reason] of [["full", "view-full"], ["busy", "view-busy"], ["corrupt", "view-store-unread"], ["odd", "view-store-unread"]]) assert.equal((await makeCollectView({ store: fakeStore(() => ({ outcome })) })(inOther)).reason, reason);
	assert.equal((await makeCollectView({ store: fakeStore(() => ({ outcome: "unchanged" })) })(inOther)).outcome, "unchanged");
});

function resident(answer) {
	const pages = tempDir("vp-pages-");
	const inbox = tempDir("vp-inbox-");
	const kept = new Map();
	const redis = { get: async (k) => kept.get(k) ?? null, set: async (k, v) => kept.set(k, v), del: async (k) => kept.delete(k) };
	const store = fakeStore(answer);
	const make = () => makeResidentViewsSync({ store, redis, now: () => 0 });
	let sync = make();
	return {
		store, kept, pages,
		write: (views) => writeFileSync(join(pages, "views.json"), JSON.stringify({ version: 1, views })),
		restart: () => { sync = make(); },
		pass: (over = {}) => sync.sync({ name: "watcher", project: "pay", file: readResidentViewsFile(pages), inbox, ...over }),
		answer: () => (existsSync(join(inbox, "views.json")) ? JSON.parse(readFileSync(join(inbox, "views.json"), "utf8")) : null),
	};
}

test("a resident's view is proposed once, whatever it is asked again, and again once its words are others", async () => {
	const r = resident();
	assert.deepEqual(await r.pass(), { views: [] });
	r.write([spec("a"), spec("b")]);
	await r.pass();
	await r.pass();
	r.restart();
	await r.pass();
	assert.deepEqual(r.store.asked.map((a) => [a.view.id, a.by.kind, a.by.name]), [["a", "resident", "watcher"], ["b", "resident", "watcher"]], "a person who dismissed one is not asked again");
	r.write([spec("a"), spec("b", { limit: 3 })]);
	await r.pass();
	assert.equal(r.store.asked.length, 3);
	assert.deepEqual(r.answer(), { version: 1, project: "pay", views: [{ id: "a", outcome: "proposed" }, { id: "b", outcome: "proposed" }], at: "1970-01-01T00:00:00.000Z" });
	r.write([]);
	await r.pass();
	assert.equal(r.kept.has(residentViewsKey("watcher")), false);
	// Of another project, the same words are another ask.
	r.write([spec("a")]);
	await r.pass();
	await r.pass({ project: "ops" });
	assert.deepEqual(r.store.asked.slice(3).map((a) => a.project), ["pay", "ops"]);
});

test("one turned away for room is asked again, and one that is no view says which field", async () => {
	let outcome = "full";
	const r = resident(() => ({ outcome }));
	r.write([spec("a"), spec("b", { query: 1 })]);
	assert.deepEqual((await r.pass()).views.map((v) => [v.id, v.reason, v.field]), [["a", "view-full", undefined], [null, "view-invalid", "spec"]]);
	outcome = "applied";
	assert.equal((await r.pass()).views[0].outcome, "proposed");
	assert.equal(r.store.asked.length, 2);
	assert.deepEqual(await r.pass({ held: () => false }), { skipped: true }, "a worker without the lease asks nothing");
});

test("a resident's file that is not one is refused whole", async () => {
	const r = resident();
	const at = join(r.pages, "views.json");
	const refused = async () => { assert.ok((await r.pass()).refused); assert.ok(r.answer().refused); };
	for (const text of ["{", "[]", JSON.stringify({ version: 2, views: [] }), JSON.stringify({ version: 1, views: [], more: 1 }), JSON.stringify({ version: 1, views: Array.from({ length: RESIDENT_VIEWS_MAX + 1 }, (_, i) => spec(`v${i}`)) }), " ".repeat(RESIDENT_VIEWS_BYTES + 1), Buffer.from([0xff])]) {
		writeFileSync(at, text);
		await refused();
	}
	renameSync(at, `${at}.moved`);
	symlinkSync(`${at}.moved`, at);
	await refused();
	assert.deepEqual(r.store.asked, []);
});
