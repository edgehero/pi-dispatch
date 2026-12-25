// Issue #1422: a person's Clean up and their ticks, through the same plan, digest and apply as every host request.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { makeDiskOperations } from "../src/host-disk.mjs";
import { makeHostOperations } from "../src/host-operations.mjs";
import { IMAGE_RECORD_FILE, readImageRecord } from "../src/image-record.mjs";
import { DISK_OPERATIONS, HOST_OPERATIONS, hostInputOf, SETUP_EFFECTS, SETUP_REASONS, validHostResult } from "../src/setup-contract.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const id = (n) => `sha256:${String(n).padStart(64, "0")}`;
const row = (n, tag = `pi-job:${n}.0.0`) => ({ id: id(n), tags: [tag], family: "pi-job", release: `${n}.0.0`, created: n, size: 1 });
function world(over = {}) {
	const w = {
		dir: tempDir("pi-host-disk-"), running: false, cleaned: [],
		survey: { images: [row(1), row(2)], kept: [{ ...row(3), reason: "named", by: { what: "trigger", name: "a" } }, { ...row(4), reason: "named", by: { what: "trigger", name: "b" } }, { ...row(5), reason: "previous" }], sandboxes: ["gh-1", "gh-2"], usage: [{ id: "build-cache", bytes: 9, removable: 4 }], volumes: [{ id: "jobs", read: true, free: 10, total: 100 }], unread: [] },
		images: [row(1), row(7, "acme/job:1.2.0"), row(8, "acme/job:1.1.0")], ...over,
	};
	w.keeping = {
		survey: async () => w.survey, guard: { running: () => w.running, cleanNow: (only) => { w.cleaned.push(only); return true; } },
		imagesNow: async () => { const marks = readImageRecord(w.dir); return marks.ok && w.images ? { images: w.images, marks: marks.images } : null; },
	};
	w.ops = makeHostOperations({ host: "mini1", disk: makeDiskOperations({ host: "mini1", dir: w.dir, keeping: w.keeping, cacheHours: 72, now: () => 5 }) });
	return w;
}
/** Every answer goes through the wire's own allowlist, as the console reads it. */
const ask = async (w, phase, op, input = {}, expected) => {
	assert.notEqual(hostInputOf(op, input), null);
	const got = await w.ops[phase](op, input, expected);
	assert.equal(validHostResult({ version: 1, id: "a".repeat(32), op, phase, ...got }), true, JSON.stringify(got));
	return got;
};

test("a clean up shows what would go and why the rest stays, and removes no more than it showed", async () => {
	const w = world();
	const plan = await ask(w, "plan", "disk-clean");
	assert.equal(plan.state, "planned");
	assert.deepEqual(plan.plan.images.map((r) => [r.id, r.release]), [[id(1), "1.0.0"], [id(2), "2.0.0"]]);
	assert.deepEqual(plan.plan.kept, [{ reason: "named", by: "trigger", count: 2 }, { reason: "previous", by: null, count: 1 }]);
	assert.equal(plan.plan.sandboxes, 2);
	assert.deepEqual(w.cleaned, [], "a plan changes nothing");
	const done = await ask(w, "apply", "disk-clean", {}, plan.digest);
	assert.deepEqual([done.state, done.effects], ["applied", ["start-disk-clean"]]);
	assert.deepEqual(w.cleaned.map((o) => [[...o.images], [...o.sandboxes]]), [[[id(1), id(2)], ["gh-1", "gh-2"]]]);
});
test("anything that changed since the preview refuses it: an image, its name, a sandbox", async () => {
	for (const change of [(s) => { s.images.push(row(9)); }, (s) => { s.images[0] = { ...s.images[0], tags: ["pi-job:1.0.0", "mine:1"] }; }, (s) => { s.sandboxes = ["gh-1"]; }]) {
		const w = world();
		const { digest } = await ask(w, "plan", "disk-clean");
		change(w.survey);
		assert.equal((await ask(w, "apply", "disk-clean", {}, digest)).reason, "plan-stale");
		assert.deepEqual(w.cleaned, []);
	}
});
test("what did not read is said and does not go; nothing read at all is no preview; nothing to remove is said", async () => {
	const w = world();
	w.survey = { ...w.survey, images: null, kept: null, unread: ["docker"] };
	const plan = await ask(w, "plan", "disk-clean");
	assert.deepEqual([plan.state, plan.plan.images, plan.plan.unread], ["planned", [], ["docker"]]);
	w.survey = { ...w.survey, sandboxes: null, unread: ["docker", "questions"] };
	assert.equal((await ask(w, "plan", "disk-clean")).reason, "images-unread");
	w.survey = { images: [], kept: [], sandboxes: [], usage: [{ id: "build-cache", bytes: 9, removable: 0 }], volumes: [], unread: [] };
	assert.deepEqual([(await ask(w, "plan", "disk-clean")).state, (await ask(w, "apply", "disk-clean", {}, "0".repeat(64))).reason], ["unchanged", "nothing-to-remove"]);
	w.running = true;
	assert.equal((await ask(w, "apply", "disk-clean", {}, "0".repeat(64))).reason, "running");
	assert.deepEqual(w.cleaned, []);
});
test("a machine whose Docker has no image left can still be asked to clean up: its disk is named as not measured", async () => {
	const w = world();
	w.survey = { ...w.survey, volumes: [{ id: "docker", read: false, free: null, total: null, unmeasured: true }] };
	const plan = await ask(w, "plan", "disk-clean");
	assert.deepEqual([plan.state, plan.plan.volumes], ["planned", [{ id: "docker", read: false, free: null, total: null, unmeasured: true }]]);
	// Only that one mark, and only as true: any other shape is still no answer.
	const answer = (volume) => validHostResult({ version: 1, id: "a".repeat(32), op: "disk-clean", phase: "plan", ...plan, plan: { ...plan.plan, volumes: [volume] } });
	assert.deepEqual([{ ...plan.plan.volumes[0], unmeasured: false }, { ...plan.plan.volumes[0], more: 1 }].map(answer), [false, false]);
});
test("a tick puts the image on the list by its id, and taking it back removes it; nothing is removed from the machine", async () => {
	const w = world();
	const input = { ids: [id(7)], adopted: true };
	const plan = await ask(w, "plan", "image-adopt", input);
	assert.deepEqual(plan.plan.images, [{ id: id(7), tags: ["acme/job:1.2.0"], family: "acme/job" }]);
	assert.deepEqual(plan.plan.candidates.map((r) => r.adopted), [false, false, false]);
	assert.deepEqual(readImageRecord(w.dir).images[id(7)], undefined, "a plan writes nothing");
	assert.deepEqual((await ask(w, "apply", "image-adopt", input, plan.digest)).effects, ["write-image-list"]);
	assert.equal(readImageRecord(w.dir).images[id(7)].by, "adopted");
	assert.equal((await ask(w, "plan", "image-adopt", input)).state, "unchanged");
	assert.deepEqual((await ask(w, "plan", "image-adopt", { ids: [], adopted: true })).plan.candidates.map((r) => [r.id, r.adopted]), [[id(7), true], [id(1), false], [id(8), false]], "the list to tick, the ticked first");
	const back = { ids: [id(7)], adopted: false };
	await ask(w, "apply", "image-adopt", back, (await ask(w, "plan", "image-adopt", back)).digest);
	assert.equal(readImageRecord(w.dir).images[id(7)], undefined);
	assert.deepEqual(w.cleaned, []);
});
test("a tick is refused for an image that is gone, one pi-dispatch pulled, one renamed since, and a list that does not read", async () => {
	const w = world();
	assert.equal((await ask(w, "plan", "image-adopt", { ids: [id(99)], adopted: true })).reason, "image-gone");
	const { digest } = await ask(w, "plan", "image-adopt", { ids: [id(7)], adopted: true });
	w.images[1] = { ...w.images[1], tags: ["other:1"] };
	assert.equal((await ask(w, "apply", "image-adopt", { ids: [id(7)], adopted: true }, digest)).reason, "plan-stale");
	writeFileSync(join(w.dir, IMAGE_RECORD_FILE), JSON.stringify({ version: 1, images: { [id(1)]: { by: "pulled", family: "pi-job", release: "1.0.0", at: 1, tags: [] } } }));
	assert.equal((await ask(w, "plan", "image-adopt", { ids: [id(1)], adopted: false })).reason, "image-pulled");
	writeFileSync(join(w.dir, IMAGE_RECORD_FILE), "{");
	assert.equal((await ask(w, "plan", "image-adopt", { ids: [id(7)], adopted: true })).reason, "images-unread");
});
test("the contract takes whole ids alone, and a host without the operations says so", async () => {
	for (const bad of [{ ids: ["sha256:12"], adopted: true }, { ids: [id(1), id(1)], adopted: true }, { ids: [id(1)] }, { ids: id(1), adopted: true }, { ids: [id(1)], adopted: true, force: true }, { ids: Array.from({ length: 33 }, (_, i) => id(i)), adopted: true }]) assert.equal(hostInputOf("image-adopt", bad), null, JSON.stringify(bad).slice(0, 60));
	assert.equal(hostInputOf("disk-clean", { all: true }), null);
	for (const op of DISK_OPERATIONS) {
		assert.ok(HOST_OPERATIONS.includes(op));
		assert.equal((await makeHostOperations({ host: "mini1" }).plan(op, { ids: [], adopted: true })).reason, "unsupported");
	}
	for (const r of ["nothing-to-remove", "image-gone", "image-pulled", "images-unread"]) assert.ok(SETUP_REASONS.includes(r));
	for (const e of ["start-disk-clean", "write-image-list"]) assert.ok(SETUP_EFFECTS.includes(e));
});
