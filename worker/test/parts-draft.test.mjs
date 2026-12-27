import assert from "node:assert/strict";
import { test } from "node:test";
import { DRAFT_OVERHEAD_TOKENS, partsDraftRequestBytes } from "../src/task-draft-cost.mjs";
import { PARTS_DRAFT_FOLDERS, PARTS_DRAFT_KEEP_MS, PARTS_DRAFT_LABELS, PARTS_DRAFT_README_BYTES, PARTS_DRAFT_REPOS, PARTS_DRAFT_RUN_MS, PARTS_DRAFT_WAIT_MS, partsDraftAsk, partsDraftDigest, partsDraftMembers, partsDraftStands, proposedPartsOf, storedPartsDraft } from "../src/parts-draft.mjs";
import { foldersOf, labelNamesOf } from "../src/parts-draft-read.mjs";
import { PARTS_MAX, PART_FILES_MAX, PART_NAME_MAX, PART_TEST_MAX, parseProgress } from "../src/project-parts.mjs";
import { isFixDraft } from "../src/fix-draft-ref.mjs";
import { isPartsDraft, isPartsDraftJobId, isTaskDraft, partsDraftJobId } from "../src/task-draft-ref.mjs";
import { jobDataNewer, withJobDataVersion } from "../src/job-data-version.mjs";
import { PARTS_DRAFT_MAX_TOKENS, PARTS_LIMITS, executePartsDraft } from "../../image/runner/src/parts-draft.mjs";
import { TASK_DRAFT_MAX_TOKENS } from "../../image/runner/src/task-draft.mjs";

// Issue #1668 (INT-PARTS-DRAFTS): what may be proposed as a project's parts, and what is made of it.
const WEB = "github:acme/web", API = "github:acme/api";
const repo = (key, member, names, labels = []) => ({ key, member, labels, paths: foldersOf(names).paths });
const REPOS = [repo("repo-1", WEB, ["src/checkout/pay.js", "src/login/form.js", "README.md"], ["checkout"]), repo("repo-2", API, ["invoices/new.js"], ["billing"])];
const one = (over = {}) => ({ name: "Checkout", test: "paying", label: "checkout", files: ["src/checkout/**"], repo: "repo-1", ...over });
const read = (parts, more = {}) => proposedPartsOf({ version: 1, parts }, { repositories: REPOS, room: 10, ...more });

test("what a model wrote is held to what is in the repositories, and what is left reads as parts of the file", () => {
	assert.deepEqual(read([one(), one({ name: "Invoices", test: null, label: "checkout", files: ["invoices/*.js", "invoices/new.js", "bills/**", "**/pay.js", "*.js", "../x/**", "invoices/none.js"], repo: "repo-2" })]), [
		{ name: "Checkout", test: "paying", label: "checkout", files: ["src/checkout/**"], repo: WEB },
		{ name: "Invoices", files: ["invoices/*.js", "invoices/new.js"], repo: API },
	], "a label of another repository, a folder that is not there and a rule for everything go");
	assert.equal(read([one({ label: "nope", files: ["nope/**"] })]), null, "a part with neither left is no part, and none left is no proposal");
	assert.deepEqual(read([one({ repo: null, label: "billing", files: [] })]), [{ name: "Checkout", test: "paying", label: "billing" }], "a label of any of them, for a part that is in each");
	assert.equal(read([one()], { repositories: [REPOS[0]] })[0].repo, undefined, "with one repository it is not named");
	assert.deepEqual([read([one({ repo: null })], { repositories: [REPOS[0]], several: true })[0].repo, read([one({ repo: null, label: null, files: ["src/**"] })], { several: true })[0].repo], [WEB, undefined], "one found where the others could not be read is of the one that was");
	for (const file of ["src/checkout", "src/checkout/", "src/checkout//**", "src/checkout/ (1 file)", "src/checkout/ (1 file)/**"]) assert.deepEqual(read([one({ files: [file, "src/checkout/**"] })])[0].files, ["src/checkout/**"], `${file} is that folder`);
	assert.deepEqual(read([one({ files: ["README.md/**", "src/checkout/pay.js"] })])[0].files, ["README.md", "src/checkout/pay.js"], "and a file is itself");
	assert.deepEqual(read([one(), one({ name: "checkout " }), one({ name: "Sign in", files: ["src/login/**"] })], { taken: ["sign  IN"] }).map((p) => p.name), ["Checkout"], "a name twice, and one the project has");
	assert.deepEqual(read([one(), one({ name: "B" }), one({ name: "C" })], { room: 2 }).map((p) => p.name), ["Checkout", "B"]);
	assert.equal(read([one({ name: "Check\u200Bout" })])[0].name, "Checkout", "what nobody sees is taken out");
	const got = read([one(), one({ name: "Invoices", files: ["invoices/**"], label: null, repo: "repo-2" })]).map((part, i) => ({ id: `p-${i}`, ...part }));
	assert.equal(parseProgress({ progress: { parts: got } }, "x", "f", { write: true, members: [WEB, API] }).parts.length, 2);
});

test("one thing out of place in its form is no proposal at all", () => {
	for (const bad of [null, [], { version: 2, parts: [] }, { version: 1, parts: [], more: 1 }, { version: 1, parts: Array(11).fill(one()) }]) assert.equal(proposedPartsOf(bad, { repositories: REPOS, room: 10 }), null);
	for (const over of [{ name: "" }, { name: 7 }, { name: "x".repeat(41) }, { test: "x".repeat(201) }, { test: 7 }, { label: 7 }, { files: "src/**" }, { files: [7] }, { repo: "repo-9" }, { check: "x" }]) assert.equal(read([one(), one({ name: "B", ...over })]), null, JSON.stringify(over));
});

test("the runner's limits are the worker's", () => {
	assert.deepEqual(PARTS_LIMITS, { parts: PARTS_MAX, nameChars: PART_NAME_MAX, testChars: PART_TEST_MAX, files: PART_FILES_MAX, repositories: PARTS_DRAFT_REPOS, folders: PARTS_DRAFT_FOLDERS, labels: PARTS_DRAFT_LABELS, readmeBytes: PARTS_DRAFT_README_BYTES });
	assert.equal(PARTS_DRAFT_MAX_TOKENS, TASK_DRAFT_MAX_TOKENS, "the answer the console weighs (`draftNeedsMicros`)");
	assert.ok(DRAFT_OVERHEAD_TOKENS > 0);
});

test("the bytes the console weighs hold the least request the runner makes, whatever the repositories are, and not much more", async () => {
	const full = { folders: Array.from({ length: 400 }, (_, i) => `src/f${i}/ (2 files)`), labels: Array.from({ length: 100 }, (_, i) => `label ${i}`), readme: "word \n\"quoted\"\n".repeat(500) };
	const chat = { provider: "x", id: "m", api: "anthropic-messages", maxTokens: 9999, contextWindow: 1_000_000 };
	for (const n of [1, 2, 3, 4, 5]) for (const taken of [[], ["Sign in"], Array.from({ length: 9 }, (_, i) => `Part "${i}" é`)]) {
		const [project, name] = ["The shop", "acme/a-long-repository-name"];
		let least = 0;
		const input = { version: 1, project, room: 10 - taken.length, taken, repositories: Array.from({ length: n }, (_, i) => ({ key: `repo-${i + 1}`, name, ...full })) };
		const got = await executePartsDraft({ input, provider: "x", model: "m", capMicros: 1, env: {}, runtime: { getModel: () => chat }, bound: (_call, _model, context) => { least = Buffer.byteLength(JSON.stringify(context)); return Infinity; } });
		assert.equal(got.refused, "cost-cap");
		const over = partsDraftRequestBytes({ project, repositories: Array(n).fill(name), taken }) - least;
		assert.ok(over >= 0 && over < 400, `${over} over, ${n} repositories, ${taken.length} parts`);
	}
});

test("a repository is shown by its own folders, the shallow and the large first, and never by what others wrote", () => {
	const names = ["a.md", "src/x/1.js", "src/x/2.js", "src/y/z/deep/er/3.js", "node_modules/left/i.js", "src/vendor/q.js", ".github/w.yml", "lib/one.js", "b\nd/x.js"];
	const { folders, paths } = foldersOf(names);
	assert.deepEqual(folders, ["src/ (4 files)", "lib/ (1 file)", "src/x/ (2 files)", "src/y/ (1 file)", "src/y/z/ (1 file)"]);
	assert.ok(["src/y/z/deep/er", "src/x/1.js", "node_modules/left"].every((p) => paths.has(p)), "but a rule is held to all of it");
	assert.equal(foldersOf(Array.from({ length: 900 }, (_, i) => `f${i}/x`)).folders.length, PARTS_DRAFT_FOLDERS);
});

test("one page of a forge's labels, by its own address; a forge without such a list has none, and no list is an error", async () => {
	const asked = [];
	const request = (data) => async (...args) => { asked.push(args.slice(0, 2).map((a) => (typeof a === "object" ? [a.owner, a.repo, a.per_page] : a))); return data; };
	const rows = [{ name: "bug" }, { name: "bug" }, { name: "" }, {}, null, { name: "area/pay" }];
	assert.deepEqual(await labelNamesOf({ kind: "github", repo: "acme/web", request: request({ data: rows }) }), ["bug", "area/pay"]);
	assert.deepEqual(await labelNamesOf({ kind: "forgejo", repo: "acme/web", request: request(rows) }), ["bug", "area/pay"]);
	assert.deepEqual(await labelNamesOf({ kind: "gitlab", repo: "acme/sub/web", request: request(rows) }), ["bug", "area/pay"]);
	assert.deepEqual(await labelNamesOf({ kind: "azure", repo: "o/p/r", request: () => assert.fail("not asked") }), []);
	assert.deepEqual(asked, [["GET /repos/{owner}/{repo}/labels", ["acme", "web", 100]], ["GET", "/repos/acme/web/labels?limit=50&page=1"], ["GET", "/projects/acme%2Fsub%2Fweb/labels?per_page=100"]]);
	await assert.rejects(labelNamesOf({ kind: "github", repo: "a/b", request: request({ data: { message: "no" } }) }));
});

test("the ask is the project as it is: its repositories on a forge, and its parts", () => {
	const project = { id: "shop", members: ["local:/srv/x", WEB, API, "slack:C1"], progress: { parts: [{ id: "a", name: "A", label: "a" }], repair: [] } };
	assert.deepEqual(partsDraftAsk(project), { project: "shop", members: [WEB, API], parts: ["a"] });
	assert.equal(partsDraftMembers({ members: Array.from({ length: 9 }, (_, i) => `github:a/${i}`) }).length, 5);
	const same = partsDraftDigest(partsDraftAsk(project));
	assert.equal(same, partsDraftDigest({ project: "shop", members: [API, WEB], parts: ["a"] }));
	for (const other of [{ ...project, id: "x" }, { ...project, members: [WEB] }, { ...project, progress: null }]) assert.notEqual(partsDraftDigest(partsDraftAsk(other)), same);
});

const RECORD = { v: 1, id: "a".repeat(16), at: "2026-12-27T10:00:00.000Z", by: "sam", state: "drafted", same: "b".repeat(64), project: "shop", members: [WEB], parts: [], provider: "anthropic", model: "claude-x", capMicros: 50_000, proposed: [{ name: "Checkout", label: "checkout" }], read: [WEB], costMicros: 9, host: "mini1", startedAt: "2026-12-27T10:00:01.000Z", endedAt: "2026-12-27T10:00:09.000Z" };
test("a kept one is rebuilt from its closed fields, one that does not read is none, and the clock ends what nobody ended", () => {
	assert.deepEqual(storedPartsDraft(JSON.stringify({ ...RECORD, extra: 1 })), RECORD);
	for (const over of [{ v: 2 }, { id: "x" }, { state: "done" }, { at: "x" }, { by: "" }, { same: "x" }, { project: "../x" }, { members: [] }, { members: ["local:/srv"] }, { parts: ["../x"] }, { parts: Array(10).fill("a") }, { model: "" }, { capMicros: 0 }, { capMicros: 1_000_001 }, { proposed: [] }, { proposed: [{ name: "A" }] }, { proposed: [{ name: "A", label: "x", repo: API }] }, { proposed: [{ name: "A", files: ["/x"] }] }, { read: [] }]) assert.equal(storedPartsDraft(JSON.stringify({ ...RECORD, ...over })), null, JSON.stringify(over));
	assert.equal(storedPartsDraft("{"), null);
	const at = Date.parse(RECORD.at);
	const [pending, running] = [{ ...RECORD, state: "pending" }, { ...RECORD, state: "running" }];
	assert.equal(partsDraftStands(pending, at + PARTS_DRAFT_WAIT_MS), pending);
	assert.equal(partsDraftStands(pending, at + PARTS_DRAFT_WAIT_MS + 1).state, "expired");
	assert.equal(partsDraftStands(running, at + PARTS_DRAFT_RUN_MS + 1001).state, "lost");
	assert.equal(partsDraftStands(RECORD, at + PARTS_DRAFT_KEEP_MS + 1), null);
});

test("its job is a draft of a task about another subject, under an id of its own, and an older worker leaves it", () => {
	const data = { kind: "task-draft", taskDraft: { id: "a".repeat(16), parts: true } };
	assert.deepEqual([isTaskDraft(data), isPartsDraft(data), isFixDraft(data), isPartsDraft({ ...data, taskDraft: { id: "a".repeat(16) } })], [true, true, false, false]);
	assert.ok(isPartsDraftJobId(partsDraftJobId("a".repeat(16))) && !isPartsDraftJobId(`task-draft-${"a".repeat(16)}`));
	const stamped = withJobDataVersion(data);
	assert.equal(stamped.dataVersion, 29);
	assert.ok(jobDataNewer(stamped, { supported: 28 }));
	assert.equal(withJobDataVersion({ kind: "task-draft", taskDraft: { id: "a".repeat(16) } }).dataVersion, 24, "a task's keeps its own");
});
