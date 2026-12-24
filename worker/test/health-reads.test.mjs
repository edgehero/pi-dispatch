import assert from "node:assert/strict";
import { test } from "node:test";
import { HEALTH_PAGES, readForgeTarget, readLabelled } from "../src/health-reads.mjs";

const SHA = "a".repeat(40);
const NOW = Date.UTC(2026, 11, 20);
const DAY = 86_400_000;
const item = (n, labels = ["bug"], days = 1) => ({ number: n, labels: labels.map((name) => ({ name })), created_at: new Date(NOW - days * DAY).toISOString() });
/** GitHub's request: `rows` pages of issues, or a branch whose checks are `runs`. Records what was asked. */
const github = ({ pages = [], runs = [], statuses = [], asked = [], status = null }) => async (route, params) => {
	asked.push(route);
	if (status !== null) throw Object.assign(new Error("no"), { status });
	assert.match(route, /^GET /, "a target only reads");
	if (route.endsWith("/issues")) return { data: pages[params.page - 1] ?? [] };
	if (route.endsWith("/check-runs")) return { data: { check_runs: runs } };
	if (route.endsWith("/status")) return { data: { statuses } };
	if (route.endsWith("/branches/{branch}")) return { data: { commit: { sha: SHA } } };
	return { data: { default_branch: "main" } };
};
const rest = (answer, asked = []) => async (method, path) => {
	assert.equal(method, "GET", "a target only reads");
	asked.push(path);
	return answer(path);
};
const count = (kind, request, label = "bug") => readLabelled({ kind, request, repo: "acme/web", label });

test("GitHub: issues and pull requests with the label are counted over the pages, a label compared without its case", async () => {
	const full = Array.from({ length: 100 }, (_, i) => item(i + 1));
	const got = await count("github", github({ pages: [full, [item(101, ["Bug"], 9), item(102, ["docs"], 50)]] }));
	assert.deepEqual(got, { count: 101, oldest: NOW - 9 * DAY, cut: false });
});

test("a list longer than the pages read answers a least number, and never a full one", async () => {
	const full = Array.from({ length: 100 }, (_, i) => item(i + 1));
	const request = github({ pages: Array(HEALTH_PAGES + 5).fill(full) });
	assert.deepEqual(await readForgeTarget({ measure: "open-items", repo: "github:acme/web", label: "bug" }, { request, now: NOW }), { value: 1000, atLeast: true });
	assert.deepEqual(await readForgeTarget({ measure: "oldest-open-days", repo: "github:acme/web", label: "bug" }, { request, now: NOW }), { value: 1, atLeast: true });
});

test("Forgejo: read to an empty page, and an item the forge answered without the label is not counted", async () => {
	const pages = [[item(1), item(2, [])], [item(3)], []];
	const asked = [];
	const got = await count("forgejo", rest((path) => pages[Number(/page=(\d+)/.exec(path)[1]) - 1], asked));
	assert.deepEqual([got.count, got.cut, asked.length], [2, false, 3]);
	assert.match(asked[0], /^\/repos\/acme\/web\/issues\?state=open&labels=bug&/);
});

test("GitLab: issues and merge requests are two lists, and labels are plain words", async () => {
	const row = (days) => ({ iid: 1, labels: ["bug"], created_at: new Date(NOW - days * DAY).toISOString() });
	const asked = [];
	const got = await count("gitlab", rest((path) => (path.includes("/merge_requests") ? [row(3)] : [row(1), row(2)]), asked));
	assert.deepEqual([got.count, got.oldest], [3, NOW - 3 * DAY]);
	assert.ok(asked.every((path) => path.startsWith("/projects/acme%2Fweb/")));
});

test("the age is whole days and hundredths, 0 where nothing is open, and an answer that is no list is no answer", async () => {
	const age = (pages) => readForgeTarget({ measure: "oldest-open-days", repo: "github:acme/web", label: "bug" }, { request: github({ pages }), now: NOW });
	assert.deepEqual([await age([[item(1, ["bug"], 14.119)]]), await age([])], [{ value: 14.11 }, { value: 0 }]);
	await assert.rejects(count("forgejo", rest(() => ({ message: "x" }))), /no list/);
	await assert.rejects(count("forgejo", rest(() => [{ labels: [{ name: "bug" }] }])), /no creation time/);
});

test("the default branch: failed with when it failed, passed, running, no checks, and a read that was refused", async () => {
	const ci = (options) => readForgeTarget({ measure: "ci-red-hours", repo: "github:acme/web" }, { request: github(options), now: NOW });
	const run = (name, conclusion, at = null, status = "completed") => ({ name, status, conclusion, completed_at: at });
	assert.deepEqual(await ci({ runs: [run("a", "success"), run("b", "failure", "2026-12-19T03:00:00Z"), run("c", "timed_out", "2026-12-19T02:00:00Z")] }), { red: true, since: Date.UTC(2026, 11, 19, 2) });
	assert.deepEqual(await ci({ runs: [run("a", "success")], statuses: [{ context: "s", state: "failure", updated_at: "2026-12-18T00:00:00Z" }] }), { red: true, since: Date.UTC(2026, 11, 18) });
	assert.deepEqual(await ci({ runs: [run("a", "success"), run("a", "failure")] }), { red: true, since: null }, "a name by its worst state");
	assert.deepEqual([await ci({ runs: [run("a", "success")] }), await ci({ runs: [run("a", null, null, "in_progress")] }), await ci({})], [{ red: false }, { waiting: "checks-pending" }, { waiting: "no-checks" }]);
	assert.deepEqual(await ci({ status: 404 }), { unknown: "forge-unreadable" });
	await assert.rejects(ci({ status: 502 }), { status: 502 }, "the measurer writes this down as unreadable");
	await assert.rejects(readForgeTarget({ measure: "open-items", repo: "github:acme/web", label: "bug" }, { request: github({ status: 429 }), now: NOW }), { status: 429 });
});

test("Forgejo and GitLab say when a failed check ended", async () => {
	const forgejo = rest((path) => (path.includes("/status") ? (/page=1$/.test(path) ? { statuses: [{ context: "ci", status: "failure", updated_at: "2026-12-19T00:00:00Z" }] } : { statuses: [] }) : path.includes("/branches/") ? { commit: { id: SHA } } : { default_branch: "main" }));
	assert.deepEqual(await readForgeTarget({ measure: "ci-red-hours", repo: "forgejo:acme/web" }, { request: forgejo, now: NOW }), { red: true, since: Date.UTC(2026, 11, 19) });
	const gitlab = rest((path) => (path.includes("/pipelines") ? (/[?&]page=[2-9]/.test(path) ? [] : [{ id: 7, status: "failed", updated_at: "2026-12-19T05:00:00Z" }]) : path.includes("/branches/") ? { commit: { id: SHA } } : { default_branch: "main" }));
	assert.deepEqual(await readForgeTarget({ measure: "ci-red-hours", repo: "gitlab:acme/web" }, { request: gitlab, now: NOW }), { red: true, since: Date.UTC(2026, 11, 19, 5) });
});

const LABEL = { measure: "open-items", repo: "", label: "bug" };
const zero = (repo, request) => readForgeTarget({ ...LABEL, repo }, { request, now: NOW });
const refused = (status) => Object.assign(new Error("no"), { status });

test("nothing found under a label that is not there is unknown, and 0 where it is", async () => {
	const onGithub = (label) => async (route, params) => {
		assert.match(route, /^GET /);
		if (route.endsWith("/labels/{name}")) { assert.equal(params.name, "bug"); if (label instanceof Error) throw label; return { data: { name: "Bug" } }; }
		return { data: [] };
	};
	assert.deepEqual(await zero("github:acme/web", onGithub(true)), { value: 0 });
	assert.deepEqual(await zero("github:acme/web", onGithub(refused(404))), { unknown: "no-label" });
	await assert.rejects(zero("github:acme/web", onGithub(refused(502))), { status: 502 }, "a label that could not be read is not known to be gone");
	assert.deepEqual(await readForgeTarget({ measure: "oldest-open-days", repo: "github:acme/web", label: "bug" }, { request: onGithub(refused(404)), now: NOW }), { unknown: "no-label" });

	const onGitlab = (label) => rest((path) => { if (!path.includes("/labels/")) return []; if (label instanceof Error) throw label; return label; });
	assert.deepEqual(await zero("gitlab:acme/web", onGitlab({ name: "bug" })), { value: 0 });
	assert.deepEqual(await zero("gitlab:acme/web", onGitlab(refused(404))), { unknown: "no-label" });
	assert.deepEqual(await zero("gitlab:acme/web", onGitlab({ name: "other" })), { unknown: "no-label" }, "GitLab takes a number for an id too");
});

test("Forgejo: a label is looked for in the repository and then in its organization, each to its end", async () => {
	const page = (path) => Number(/[?&]page=(\d+)/.exec(path)[1]);
	const asked = [];
	const forge = ({ repo = [], org = [], items = [] }) => rest((path) => {
		if (path.includes("/issues?state=open")) return [];
		if (path.includes("/issues?state=all&labels=bug&")) { asked.push(path); return (items[page(path) - 1] ?? []).map((name) => ({ labels: [{ name }] })); }
		const list = path.startsWith("/orgs/") ? org : repo;
		if (list instanceof Error) throw list;
		return (list[page(path) - 1] ?? []).map((name) => ({ name }));
	});
	const answer = (options) => zero("forgejo:acme/web", forge(options));
	assert.deepEqual(await answer({ repo: [["a", "b"], ["bug"]] }), { value: 0 }, "a short page is no last one");
	assert.deepEqual(await answer({ repo: [["a"]], org: [["bug"]] }), { value: 0 });
	assert.deepEqual(await answer({ repo: [["Bug"]], org: refused(404) }), { unknown: "no-label" }, "a person's repository has no organization");
	await assert.rejects(answer({ repo: [["a"]], org: refused(500) }), { status: 500 });
	assert.deepEqual(await answer({ repo: Array(30).fill(["a"]) }), { unknown: "label-unread" }, "a list that was cut proves nothing");
	assert.equal(asked.length, 0, "and no item is read where the lists were");
	// The token docs/forgejo.md asks for may not read an organization's labels: an item that has it says it is there.
	const org = refused(403);
	assert.deepEqual(await answer({ org, items: [["a"], ["b", "bug"]] }), { value: 0 }, "any item, open or closed");
	assert.deepEqual(await answer({ org, items: [["a"], ["Bug"]] }), { unknown: "no-label" }, "every item was read and none has it");
	asked.length = 0;
	assert.deepEqual(await answer({ org, items: Array(30).fill(["a"]) }), { unknown: "label-unread" }, "more items than are read");
	assert.equal(asked.length, HEALTH_PAGES);
});

test("a time before 1970 is no time: a failed check's is left out, and an item with one is no answer", async () => {
	const run = (at) => ({ name: at, status: "completed", conclusion: "failure", completed_at: at });
	const ci = (runs) => readForgeTarget({ measure: "ci-red-hours", repo: "github:acme/web" }, { request: github({ runs }), now: NOW });
	assert.deepEqual(await ci([run("0001-01-01T00:00:00Z"), run("2026-12-19T03:00:00Z"), run("1970-01-01T00:00:00Z")]), { red: true, since: Date.UTC(2026, 11, 19, 3) });
	assert.deepEqual(await ci([run("0001-01-01T00:00:00Z")]), { red: true, since: null });
	await assert.rejects(count("forgejo", rest((path) => (/page=1$/.test(path) ? [{ labels: [{ name: "bug" }], created_at: "0001-01-01T00:00:00Z" }] : []))), /no creation time/);
});
