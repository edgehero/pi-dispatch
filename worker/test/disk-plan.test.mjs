import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { IMAGE_KEPT_REASONS } from "../src/disk-marks.mjs";
import { keptWords, namedImages, planImages, readImagePlan } from "../src/disk-plan.mjs";
import { IMAGE_RECORD_FILE, adoptImages, familyOfTag, forgetImages, readImageRecord, recordPulled } from "../src/image-record.mjs";

const id = (n) => `sha256:${String(n).padStart(64, "0")}`;
const image = (n, created, tags = [], over = {}) => ({ id: id(n), tags, created, size: 100, family: "pi-job", release: null, ...over });
const pulled = (release = null) => ({ by: "pulled", family: "pi-job", release, at: 1, tags: [] });
const adopted = (tags, family) => ({ by: "adopted", family, release: null, at: 1, tags });
const plan = (over) => planImages({ images: [], record: {}, named: [], used: new Set(), ...over });
const kept = (p) => Object.fromEntries(p.keep.map((k) => [k.id, k.reason]));

test("an image nobody recorded is never removed, whatever its name, label or age", () => {
	const p = plan({ images: [image(1, 1, ["ghcr.io/edgehero/pi-job:5.0.0"]), image(2, 1, []), image(3, 2, ["mine:1"]), image(4, 9, ["pi-job:latest"])], record: { [id(4)]: pulled() }, named: [{ id: id(4), by: { what: "default", name: null } }] });
	assert.deepEqual(p.remove, []);
	assert.deepEqual(kept(p), { [id(1)]: "not-marked", [id(2)]: "not-marked", [id(3)]: "not-marked", [id(4)]: "named" });
});

test("of the recorded ones, the one in use and the version before it stay, and older ones go oldest first, without a name first", () => {
	const record = { [id(1)]: pulled("5.6.0"), [id(2)]: pulled("5.7.0"), [id(3)]: pulled("5.7.1"), [id(4)]: pulled("5.8.0"), [id(5)]: pulled("5.8.1"), [id(6)]: pulled("5.9.0") };
	const images = [image(2, 20, ["ghcr.io/edgehero/pi-job:5.7.0"]), image(1, 10, ["pi-job:5.6.0"]), image(3, 30, []), image(4, 40, ["pi-job:5.8.0"]), image(5, 50, ["pi-job:latest"]), image(6, 60, ["pi-job:5.9.0"])];
	const p = plan({ images, record, named: [{ id: id(5), by: { what: "default", name: null } }] });
	assert.deepEqual(p.remove.map((r) => [r.id, r.why]), [[id(3), "dangling"], [id(1), "superseded"], [id(2), "superseded"]]);
	assert.deepEqual(kept(p), { [id(4)]: "previous", [id(5)]: "named", [id(6)]: "newer" });
});

test("the version before stays when it has no name any more", () => {
	const p = plan({ images: [image(1, 10, []), image(2, 20, ["pi-job:latest"])], record: { [id(1)]: pulled(), [id(2)]: pulled() }, named: [{ id: id(2), by: { what: "default", name: null } }] });
	assert.deepEqual([p.remove, kept(p)[id(1)]], [[], "previous"]);
});

test("each family keeps its own version before, and a family nothing names keeps its newest", () => {
	const record = { [id(1)]: adopted(["pi-job:acme-5.6.0"], "pi-job:acme"), [id(2)]: adopted(["pi-job:acme-5.7.0"], "pi-job:acme"), [id(3)]: adopted(["pi-job:shop-5.6.0"], "pi-job:shop"), [id(4)]: pulled(), [id(5)]: pulled() };
	const images = [image(1, 10, ["pi-job:acme-5.6.0"]), image(2, 20, ["pi-job:acme-5.7.0"]), image(3, 5, ["pi-job:shop-5.6.0"]), image(4, 30, ["pi-job:latest"]), image(5, 25, ["pi-job:5.7.0"])];
	const p = plan({ images, record, named: [{ id: id(4), by: { what: "default", name: null } }] });
	assert.deepEqual(p.remove.map((r) => r.id), [id(1)]);
	assert.deepEqual([kept(p)[id(2)], kept(p)[id(3)], kept(p)[id(5)]], ["previous", "previous", "previous"]);
});

test("a container, a name nobody saw and an image that says no time each hold it", () => {
	const record = Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [id(n), n === 4 ? adopted(["mine:1"], "mine") : pulled()]));
	const images = [image(1, 1, ["pi-job:5.0.0"]), image(2, 2, ["pi-job:5.0.1", "backup:before"]), image(3, 0, ["pi-job:5.0.2"]), image(4, 3, ["mine:1", "mine:keep"]), image(5, 50, ["pi-job:latest"]), image(6, 49, ["pi-job:5.0.9"])];
	const p = plan({ images, record, named: [{ id: id(5), by: { what: "default", name: null } }], used: new Set([id(1)]) });
	assert.deepEqual(p.remove, []);
	assert.deepEqual([1, 2, 3, 4].map((n) => kept(p)[id(n)]), ["in-use", "other-name", "undated", "other-name"]);
	for (const row of p.keep) assert.ok(IMAGE_KEPT_REASONS.includes(row.reason) && keptWords(row).length > 8);
});

test("every place that names an image is one of the sources, once each", () => {
	const named = namedImages({ jobImage: "pi-job:latest", triggers: [{ on: { id: "t1" }, run: { image: "a:1" } }, { on: { id: "t2" }, run: { image: "a:1" } }, { id: "t3", run: {} }], residents: { eva: { image: "r@sha256:1" } }, sandboxes: [{ jobId: "j1", image: "s:1" }], queued: [{ id: "q1", image: "q:1" }], questions: [{ id: "x", image: "w:1" }] });
	assert.deepEqual(named.map((n) => [n.ref, n.by.what, n.by.name]), [["pi-job:latest", "default", null], ["a:1", "trigger", "t1"], ["r@sha256:1", "resident", "eva"], ["s:1", "sandbox", "j1"], ["q:1", "queued", "q1"], ["w:1", "question", "x"]]);
});

test("with any part of it not read there is no plan, so no image goes", async () => {
	const good = { images: async () => [image(1, 1, ["pi-job:5.0.0"]), image(2, 2, ["pi-job:latest"]), image(3, 1.5, ["pi-job:5.0.1"])], usedImages: async () => new Set(), resolve: async (ref) => (ref === "pi-job:latest" ? id(2) : { absent: true }), exchange: async (mine) => (said.push(mine), new Set()) };
	const said = [], deployment = { by: "a", list: "l" };
	const record = () => ({ ok: true, images: { [id(1)]: pulled(), [id(2)]: pulled(), [id(3)]: pulled() } });
	const references = async () => ({ jobImage: "pi-job:latest", triggers: [{ id: "t", run: { image: "gone:1" } }] });
	const whole = await readImagePlan({ docker: good, record, references, deployment });
	assert.deepEqual(whole.remove.map((r) => r.id), [id(1)]);
	assert.deepEqual(said, [{ by: "a", list: "l", named: [id(2)], recorded: [id(1), id(2), id(3)] }]);
	const shared = await readImagePlan({ docker: { ...good, exchange: async () => new Set([id(1)]) }, record, references, deployment });
	assert.deepEqual([shared.remove, shared.keep.find((k) => k.id === id(1)).reason], [[], "other-deployment"]);
	for (const [what, over] of [
		["docker", { docker: { ...good, images: async () => null } }],
		["docker", { docker: { ...good, usedImages: async () => null } }],
		["docker", { docker: { ...good, resolve: async () => null } }],
		["deployments", { docker: { ...good, exchange: async () => null } }],
		["triggers", { references: async () => ({ unread: "triggers" }) }],
		["references", { references: async () => null }],
		["image-record", { record: () => ({ ok: false, reason: "newer" }) }],
	]) {
		const got = await readImagePlan({ docker: good, record, references, deployment, ...over });
		assert.equal(got.unread, what);
		assert.equal(got.remove, undefined);
	}
});

test("a family is read from the name before its version", () => {
	for (const [tag, family] of [["pi-job:5.8.1", "pi-job"], ["pi-job:latest", "pi-job"], ["pi-job:acme-5.8.1", "pi-job:acme"], ["pi-job:acme-v5", "pi-job:acme"], ["pi-job:before-5.7.0", "pi-job:before"], ["localhost:5000/x/y:1.2", "localhost:5000/x/y"], ["pi-job", "pi-job"], [undefined, null], ["-bad", null]]) assert.equal(familyOfTag(tag), family, String(tag));
});

const LABELS = { "dev.pi-dispatch.family": "pi-job", "org.opencontainers.image.version": "5.9.0" };
test("only an image pulled from the official repository with our label is recorded, by its id", async () => {
	const dir = tempDir("image-record-");
	const inspect = async () => ({ id: id(7), labels: LABELS });
	assert.equal((await recordPulled({ dir, ref: "example.com/pi-job:latest", inspect })).reason, "not-official");
	assert.equal((await recordPulled({ dir, ref: "ghcr.io/edgehero/pi-job-other:1", inspect })).reason, "not-official");
	assert.equal((await recordPulled({ dir, ref: "ghcr.io/edgehero/pi-job:latest", inspect: async () => ({ id: id(7), labels: {} }) })).reason, "no-label");
	assert.equal((await recordPulled({ dir, ref: "ghcr.io/edgehero/pi-job:latest", inspect: async () => { throw new Error("no"); } })).reason, "not-read");
	assert.deepEqual(readImageRecord(dir).images, Object.create(null));
	assert.equal((await recordPulled({ dir, ref: "ghcr.io/edgehero/pi-job:latest", inspect, now: () => 5 })).ok, true);
	assert.deepEqual({ ...readImageRecord(dir).images }, { [id(7)]: { by: "pulled", family: "pi-job", release: "5.9.0", at: 5, tags: [] } });
	if (process.platform !== "win32") assert.equal(statSync(join(dir, IMAGE_RECORD_FILE)).mode & 0o777, 0o600);
});

test("a person ticks an image and takes the tick away; one pi-dispatch pulled stays as it is", async () => {
	const dir = tempDir("image-record-");
	await recordPulled({ dir, ref: "ghcr.io/edgehero/pi-job:1", inspect: async () => ({ id: id(1), labels: LABELS }), now: () => 1 });
	adoptImages({ dir, rows: [{ id: id(1), tags: [] }, { id: id(2), tags: ["pi-job:acme-5.7.0"] }, { id: id(3), tags: [] }], adopted: true, now: () => 2 });
	const all = readImageRecord(dir).images;
	assert.deepEqual([all[id(1)].by, all[id(2)], all[id(3)].family], ["pulled", { by: "adopted", family: "pi-job:acme", release: null, at: 2, tags: ["pi-job:acme-5.7.0"] }, null]);
	adoptImages({ dir, rows: [{ id: id(1), tags: [] }, { id: id(2), tags: [] }], adopted: false });
	assert.deepEqual(Object.keys(readImageRecord(dir).images), [id(1), id(3)]);
	forgetImages({ dir, gone: [id(3)] });
	assert.deepEqual(Object.keys(readImageRecord(dir).images), [id(1)]);
});

test("a record that does not read marks nothing and is never written over", () => {
	const dir = tempDir("image-record-");
	const path = join(dir, IMAGE_RECORD_FILE);
	for (const [text, reason] of [["{", "invalid"], [JSON.stringify({ version: 2, images: {} }), "newer"], [JSON.stringify({ version: 1, images: { "sha256:1": pulled() } }), "invalid"], [JSON.stringify({ version: 1, images: { [id(1)]: { by: "someone", family: null, at: 1 } } }), "invalid"]]) {
		writeFileSync(path, text);
		assert.deepEqual(readImageRecord(dir), { ok: false, reason });
		assert.equal(adoptImages({ dir, rows: [{ id: id(2), tags: [] }], adopted: true }).reason, reason);
		assert.equal(readFileSync(path, "utf8"), text);
	}
	if (process.platform !== "win32" && process.getuid?.() !== 0) {
		chmodSync(path, 0o000);
		assert.equal(readImageRecord(dir).reason, "unread");
		chmodSync(path, 0o600);
	}
});
