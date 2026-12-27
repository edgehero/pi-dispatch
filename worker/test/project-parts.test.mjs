import assert from "node:assert/strict";
import { test } from "node:test";
import { isRepair, partFits, partsIn, partsOf } from "../src/project-parts.mjs";
import { parseProjects, projectsFingerprint, projectsFingerprintInput } from "../src/projects.mjs";

// Issue #1668: the parts a person names of a project, and which task belongs to which.
const WEB = "github:acme/web";
const API = "github:acme/api";
const CHECKOUT = { id: "checkout", name: "Checkout", test: "order something and pay", label: "Checkout", files: ["src/pay/**"] };
const parse = (progress, more = {}, version = 8) => parseProjects(JSON.stringify({ version, projects: [{ id: "shop", members: [WEB, API], progress, ...more }] }), "projects.json")[0];
const refused = (progress, re, more) => assert.throws(() => parse(progress, more), (e) => e.piDispatchConfig === true && re.test(e.message), String(re));

test("a project's parts are read whole, and a project without them holds none", () => {
	const project = parse({ parts: [CHECKOUT, { id: "sign-in", name: " Sign in ", label: "auth", repo: API, check: "e2e / sign in" }], repair: ["bug"] });
	assert.deepEqual(partsOf(project), [CHECKOUT, { id: "sign-in", name: "Sign in", label: "auth", repo: API, check: "e2e / sign in" }]);
	assert.deepEqual(project.progress.repair, ["bug"]);
	assert.deepEqual([partsOf(parse(undefined)), partsOf(parse({})), partsOf(null)], [[], [], []]);
	assert.equal(Object.hasOwn(parse({ parts: [] }), "progress"), false, "an empty one is none");
});

test("a part that nothing can belong to, or that a reader could mistake for another, is refused with its place", () => {
	for (const [part, re] of [
		[{ id: "a", name: "A" }, /part 1: needs a label, files or both/], [{ id: "A b", name: "A", label: "x" }, /part 1: id must be/], [{ id: "a", name: "x".repeat(41), label: "x" }, /name must be 1 to 40/],
		[{ id: "a", name: "A\nB", label: "x" }, /name must be on one line/], [{ id: "a", name: "A", label: "x", test: "t".repeat(201) }, /test must be 1 to 200/], [{ id: "a", name: "A", files: [] }, /files must be 1 to 10/],
		[{ id: "a", name: "A", files: ["a/**", "a/**"] }, /name one path twice/], [{ id: "a", name: "A", label: "x", repo: "github:acme/other" }, /repo must be one of the project's own/], [{ id: "a", name: "A", label: "x", since: 3 }, /nothing else/],
	]) refused({ parts: [part] }, re);
	refused({ parts: [CHECKOUT, { ...CHECKOUT, name: "Other" }] }, /part 2: an earlier part has its id/);
	refused({ parts: [CHECKOUT, { ...CHECKOUT, id: "b", name: "check OUT" }].map((p, i) => (i === 1 ? { ...p, name: "CHECKOUT" } : p)) }, /part 2: an earlier part has its name/);
	refused({ parts: Array.from({ length: 11 }, (_, i) => ({ id: `p${i}`, name: `P${i}`, label: "x" })) }, /at most 10/);
	refused({ repair: ["bug", "Bug"] }, /names one label twice/);
	refused({ parts: [], done: 1 }, /takes parts and repair and nothing else/);
	refused(undefined, /did you mean "progress"/, { parts: [CHECKOUT] });
	assert.throws(() => parse({ parts: [CHECKOUT] }, {}, 7), /version/, "a file that says version 7 can not hold them");
});

test("a task belongs to a part by its label or by a file its pull request changes, and what nobody read is not known", () => {
	const fits = (part, more) => partFits(part, { member: WEB, ...more });
	assert.equal(fits(CHECKOUT, { labels: ["checkout"] }), true, "the label, without letter case");
	assert.equal(fits(CHECKOUT, { labels: [], paths: ["src/pay/card.js"] }), true, "or a file");
	assert.equal(fits(CHECKOUT, { labels: [], paths: ["src/list.js"] }), false);
	assert.equal(fits(CHECKOUT, { labels: [], paths: ["src/list.js"], whole: false }), null, "a list that was cut may hold one");
	assert.equal(fits(CHECKOUT, { labels: null, paths: ["src/list.js"] }), null, "labels nobody read");
	assert.equal(fits({ files: ["src/**"] }, { labels: ["checkout"] }), null, "files alone say nothing before a pull request");
	assert.equal(fits({ label: "checkout", repo: API }, { labels: ["checkout"] }), false, "another repository's");
	assert.equal(fits({ label: "checkout", repo: "github:Acme/Web" }, { labels: ["checkout"] }), true);
	const project = parse({ parts: [CHECKOUT, { id: "b", name: "B", label: "b", repo: API }], repair: ["bug"] });
	assert.deepEqual([partsIn(project, WEB).map((p) => p.id), partsIn(project, API).map((p) => p.id)], [["checkout"], ["checkout", "b"]]);
	assert.deepEqual([isRepair(project, ["bug", "x"]), isRepair(project, ["x"]), isRepair(project, null), isRepair(parse({ parts: [CHECKOUT] }), null)], [true, false, null, false]);
});

test("two hosts whose parts differ are seen to differ, and a fleet without parts keeps the fingerprint it had", () => {
	const [plain, one, other] = [undefined, { parts: [CHECKOUT] }, { parts: [{ ...CHECKOUT, label: "pay" }] }].map((p) => [parse(p)]);
	assert.deepEqual(projectsFingerprintInput(plain), [{ id: "shop", members: projectsFingerprintInput(plain)[0].members }]);
	assert.equal(new Set([plain, one, other].map(projectsFingerprint)).size, 3);
	assert.equal(JSON.stringify(projectsFingerprintInput(one)).includes("Checkout"), false, "no word of a person leaves the host");
});
