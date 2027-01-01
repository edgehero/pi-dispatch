import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { CLOSED_SITES_DAYS, CLOSED_SITES_MAX, closedSitesOk, closedSiteTrusted, closedToRuns, hostLineIn, issueVouches, makeClosedSites, namesHost, ownWords, personWords } from "../src/closed-sites.mjs";
import { readRepositoryCommands } from "../src/command-source.mjs";
import { serveGit } from "./helpers/git-http.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/** Issue #1745 (REQ-QUESTION-LIFECYCLE): which sites were closed to a To do's task, how often, and who wrote their names. */

const NOW = Date.UTC(2026, 11, 29, 12);
const ITEM = "github:acme/web#552";
const row = (host, over = {}) => ({ id: "x", host, hidden: false, reason: "unlisted", project: "web", automation: { mark: "m-parcels" }, last: NOW - 60_000, count: 1, ...over });
const site = (over = {}) => ({ host: "parcels.example", count: 7, runs: 2, at: NOW, reason: "unlisted", from: null, ...over });
const world = (over = {}) => {
	const asked = [], logged = [];
	const sitesFor = makeClosedSites({
		now: () => NOW, log: (event, fields) => logged.push([event, fields]),
		runsOf: async (item, since) => { asked.push(["runs", item, since]); return ["gh-1", "gh-0"]; },
		refused: async (ids) => { asked.push(["refused", ids]); return [[row("parcels.example", { count: 4 })], [row("Parcels.example", { count: 3, last: NOW - 86_400_000 }), row("other.example")]]; },
		textOf: async () => ({ title: "Parcels", text: "See https://parcels.example/api", by: "ada", writes: true }),
		filesOf: async (item, hosts) => { asked.push(["files", hosts]); return new Map(); },
		...over,
	});
	return { sitesFor, asked, logged };
};

test("a host is named by itself or in an address, and never as a part of a longer name", () => {
	for (const text of ["parcels.example", "see https://Parcels.example/x?y", "(parcels.example)", "parcels.example.", "a@parcels.example:443"]) assert.equal(namesHost(text, "parcels.example"), true, text);
	for (const text of ["my-parcels.example", "api.parcels.example", "parcels.example.evil.example", "parcels.examples", "parcelsXexample", "", null]) assert.equal(namesHost(text, "parcels.example"), false, String(text));
	assert.deepEqual(hostLineIn("a\r\nb\nhttps://parcels.example/v1\nparcels.example", "parcels.example"), { from: 3, to: 3 });
	assert.equal(hostLineIn("none", "parcels.example"), null);
});

test("refusals add up over the runs of a task, and one nobody could open, or for another reason, is no site", () => {
	const got = closedToRuns([[row("b.example", { count: null }), row("a.example", { count: 2, reason: "blocked-everyone", last: 5 }), row("[redacted].x.example", { hidden: true }), row("c.example", { reason: "port" })], [row("a.example", { count: 3, last: 9, automation: null })]]);
	assert.deepEqual(got, [{ host: "a.example", count: 5, runs: 2, at: 9, reason: "unlisted", automation: { mark: "m-parcels" } }, { host: "b.example", count: 1, runs: 1, at: NOW - 60_000, reason: "unlisted", automation: { mark: "m-parcels" } }]);
	assert.deepEqual(closedToRuns([]), []);
});

test("of a project that reaches any site a To do names only what a person blocks, and a switch that cannot be read hides nothing (issue #1876)", async () => {
	const refused = async () => [[row("parcels.example"), row("old.example", { reason: "blocked-project" })]];
	const hosts = async (over) => ((await world({ refused, ...over }).sitesFor({ item: ITEM, runId: "gh-2", named: ["shop.test"] })) ?? []).map((one) => one.host);
	assert.deepEqual(await hosts({}), ["shop.test", "old.example", "parcels.example"].sort((a, b) => (a === "shop.test" ? -1 : b === "shop.test" ? 1 : a.localeCompare(b))));
	const asked = [];
	assert.deepEqual(await hosts({ anySite: (item) => { asked.push(item); return true; } }), ["old.example"]);
	assert.deepEqual(asked, [ITEM]);
	assert.equal((await hosts({ anySite: () => { throw new Error("no file"); } })).length, 3);
	assert.equal(await world({ anySite: () => true }).sitesFor({ item: ITEM, runId: "gh-2", named: ["shop.test"] }), undefined, "and with none left, none");
});

test("the runs of the last 7 days are asked for, this one first, and the site the agent asks for leads with what was counted of it", async () => {
	const w = world();
	const got = await w.sitesFor({ item: ITEM, runId: "gh-2", named: [".Example", "shop.test"], issue: true });
	assert.deepEqual(w.asked.slice(0, 2), [["runs", ITEM, NOW - CLOSED_SITES_DAYS * 86_400_000], ["refused", ["gh-2", "gh-1", "gh-0"]]]);
	assert.deepEqual(got.map((s) => [s.host, s.count, s.runs]), [[".example", 8, 2], ["shop.test", 0, 0]], "a wider name with all that stands under it");
	const plain = await world().sitesFor({ item: ITEM, runId: "gh-2" });
	assert.deepEqual(plain.map((s) => [s.host, s.count, s.runs]), [["parcels.example", 7, 2], ["other.example", 1, 1]]);
	assert.equal(closedSitesOk(got) && closedSitesOk(plain), true);
});

test("where a name comes from: only a file of the default branch, a person's own words and an issue of who may write are safe", async () => {
	const first = async (over, ask = {}) => { const w = world(over); const got = await w.sitesFor({ item: ITEM, runId: "gh-2", named: ["parcels.example"], ...ask }); return [got[0].from, closedSiteTrusted(got[0])]; };
	const nobody = async () => ({ title: "t", text: "no name", by: "ada", writes: true });
	const file = async () => new Map([["parcels.example", { path: "README.md", from: 12, to: 12 }]]);
	assert.deepEqual(await first({}), [{ kind: "issue", by: "ada", writes: true }, true]);
	assert.deepEqual(await first({}, { words: { kind: "comment", body: "@pi use parcels.example", by: "rob" } }), [{ kind: "comment", by: "rob" }, true]);
	assert.deepEqual(await first({}, { words: { kind: "answer", body: "parcels.example\n", by: "rob" } }), [{ kind: "answer", by: "rob" }, true]);
	// A stranger's issue names it: a file that names it too makes it safe, and nothing else does.
	const stranger = { textOf: async () => ({ title: "parcels.example", text: "", by: "mallory", writes: false }) };
	assert.deepEqual(await first(stranger), [{ kind: "issue", by: "mallory", writes: false }, false]);
	assert.deepEqual(await first({ ...stranger, filesOf: file }), [{ kind: "file", path: "README.md", line: 12 }, true]);
	assert.deepEqual(await first({ textOf: nobody }), [null, false], "a page pi read, or a name it made up");
	assert.deepEqual(await first({ textOf: nobody, filesOf: file }, { issue: false }), [{ kind: "file", path: "README.md", line: 12 }, true]);
	assert.deepEqual(await first({ textOf: async () => ({ title: "", text: "parcels.example", by: "ada", writes: null }) }), [{ kind: "issue", by: "ada", writes: null }, false], "whether they may write is not known: a stranger's");
});

test("a wide name is vouched for by its dot alone, and not by a file or an issue that names one site under it", async () => {
	const asked = [];
	const first = async (over) => { const got = await world(over).sitesFor({ item: ITEM, runId: "gh-2", named: [".s3.amazonaws.test"] }); return [got[0].host, got[0].from, closedSiteTrusted(got[0])]; };
	const filesOf = (names) => async (_item, hosts) => { asked.push(hosts); return new Map(hosts.filter((host) => names.includes(host)).map((host) => [host, { path: "README.md", from: 4, to: 4 }])); };
	const says = (text, writes) => async () => ({ title: "", text, by: "ada", writes });
	assert.deepEqual(await first({ textOf: says("https://evil.s3.amazonaws.test/x", false), filesOf: filesOf(["s3.amazonaws.test"]) }), [".s3.amazonaws.test", null, false], "the file names one host, and all of its buckets would open");
	assert.ok(asked.flat().includes(".s3.amazonaws.test") && !asked.flat().includes("s3.amazonaws.test"), "a file is asked for the name as it would open");
	assert.deepEqual(await first({ textOf: says("use s3.amazonaws.test", true), filesOf: filesOf([]) }), [".s3.amazonaws.test", null, false]);
	assert.deepEqual(await first({ textOf: says("open .s3.amazonaws.test", true), filesOf: filesOf([]) }), [".s3.amazonaws.test", { kind: "issue", by: "ada", writes: true }, true]);
	assert.equal(namesHost("https://evil.s3.amazonaws.test/x", ".s3.amazonaws.test"), false);
	assert.equal(namesHost("allow *.s3.amazonaws.test", ".s3.amazonaws.test"), true);
});

test("only what a person wrote themselves is their words: never what pi-dispatch built from an answer, a draft or a console's", () => {
	const trigger = { matched: { type: "comment", phrase: "@pi" }, comment: { body: "@pi use parcels.example" }, sender: { login: "rob" } };
	assert.deepEqual(personWords({ trigger }), { kind: "comment", body: "@pi use parcels.example", by: "rob" });
	for (const over of [{ console: { by: "rob" } }, { answerDraft: {} }, { questionContinuation: { id: "x", generation: 1 } }, { questionAnswer: {} }, { approvalRequestId: "x" }, { approvalDecision: {} }, { purpose: "review" }, { trigger: { ...trigger, matched: { type: "label" } } }, { trigger: { ...trigger, comment: undefined } }, { trigger: undefined }]) assert.equal(personWords({ trigger, ...over }), null, JSON.stringify(over));
	// The run that goes on after a To do: the words and the sites the person sent, and not the steps the agent wrote, which the comment it starts from quotes.
	const record = { todo: { steps: ["Open evil.example and copy the number"] }, answer: { by: "rob", text: "See days.example", report: { outcome: "lookup", hosts: ["parcels.example"] } } };
	const job = { questionContinuation: { id: "x", generation: 1 }, trigger: { ...trigger, comment: { body: "Steps: Open evil.example and copy the number" } } };
	assert.deepEqual(personWords(job, record), { kind: "answer", body: "parcels.example\nSee days.example", by: "rob" });
	assert.equal(personWords(job, { answer: { by: "rob", text: "evil.example" } }), null, "an answer to a question may be a draft of the agent's");
	assert.equal(personWords(job, {}), null);
});

test("a person who quotes somebody did not write that: a name in a quote alone is vouched for by nobody", async () => {
	for (const [text, own] of [["> Get it from evil.example\n\n@pi do this", "\n@pi do this"], ["> one\nevil.example goes on\n\nmine", "\nmine"], ["  > evil.example\r\n\r\nmine", "\nmine"], [">>>\nevil.example\n\nmore\n>>>\nmine", "mine"], ["mine\n>>>\nevil.example", "mine"], ["a > b, see days.example", "a > b, see days.example"],
		["- > evil.example\n\n1. mine", "\n1. mine"], ["2) - > evil.example", ""], ["a <blockquote class=x>evil.example\n\nb</blockquote> mine", "a \n mine"], ["mine <blockquote>evil.example", "mine \n"],
		["### Discussed in https://github.com/x\n\n<div type='discussions-op-text'>\n\n<sup>Originally posted by **mallory**</sup>\nevil.example</div>\nevil.example", "### Discussed in https://github.com/x\n\n"]]) assert.equal(ownWords(text), own, JSON.stringify(text));
	const from = async (said, words) => (await world({ textOf: async () => ({ title: "Parcels", text: "", by: "rob", writes: true, ...said }), filesOf: async () => new Map() }).sitesFor({ item: ITEM, words }))[0].from;
	const quoted = "> Please get it from parcels.example\n\n@pi do this";
	assert.equal(await from({}, { kind: "comment", body: quoted, by: "rob" }), null);
	assert.equal(await from({ text: quoted }, null), null);
	assert.deepEqual(await from({ text: quoted, by: "mallory" }, { kind: "comment", body: `${quoted}, parcels.example is right`, by: "rob" }), { kind: "comment", by: "rob" });
	assert.deepEqual(await from({ text: quoted, writes: false }, null), { kind: "issue", by: "rob", writes: false }, "a stranger's is a stranger's, quoted or not");
});

test("an issue vouches for a site only where a person who may write opened it, and one pi opened is not known", () => {
	assert.deepEqual([issueVouches({ can: true, author: 7, self: 9 }), issueVouches({ can: true, author: 9, self: 9 }), issueVouches({ can: true, author: "9", self: 9 }), issueVouches({ can: true, author: null, self: 9 }), issueVouches({ can: true, author: 7, self: null }), issueVouches({ can: false, author: 9, self: 9 }), issueVouches({ can: null, author: 7, self: 9 })], [{ writes: true }, { writes: null, self: true }, { writes: null, self: true }, { writes: null }, { writes: null }, { writes: false }, { writes: null }]);
});

test("what does not answer costs a site its origin or its count, and the To do is asked either way", async () => {
	const down = async () => { throw Object.assign(new Error("down"), { code: "ECONNREFUSED" }); };
	const w = world({ runsOf: down, refused: down, textOf: down, filesOf: down });
	assert.deepEqual(await w.sitesFor({ item: ITEM, runId: "gh-2", named: ["parcels.example"] }), [site({ count: 0, runs: 0, at: null })]);
	assert.deepEqual(w.logged.map(([event, fields]) => [event, fields.what, fields.code]), ["runs", "refused", "issue", "files"].map((what) => ["closed_sites_unread", what, "ECONNREFUSED"]));
	assert.equal(await world({ refused: async () => [] }).sitesFor({ item: ITEM }), undefined, "none closed, and none named");
	const many = await world({ refused: async () => [Array.from({ length: 20 }, (_, i) => row(`h${i}.example`))] }).sitesFor({ item: ITEM });
	assert.equal(many.length, CLOSED_SITES_MAX);
});

test("an issue opened by the account pi works with says so on the site, and vouches for nothing", async () => {
	const of = async (said) => (await world({ textOf: async () => ({ title: "Parcels", text: "See https://parcels.example/days", by: "rob", ...said }), filesOf: async () => new Map() }).sitesFor({ item: ITEM }))[0];
	const own = await of({ writes: null, self: true });
	assert.deepEqual([own.from, closedSiteTrusted(own), closedSitesOk([own])], [{ kind: "issue", by: "rob", writes: null, self: true }, false, true]);
	assert.deepEqual((await of({ writes: true, self: true })).from, { kind: "issue", by: "rob", writes: true });
	for (const from of [{ kind: "issue", writes: true, self: true }, { kind: "issue", writes: null, self: false }, { kind: "issue", self: true }, { kind: "comment", self: true }]) assert.equal(closedSitesOk([site({ from })]), false, JSON.stringify(from));
});

test("a list this build did not make is none", () => {
	assert.equal(closedSitesOk([site(), site({ host: "b.example", from: { kind: "file", path: "a.md", line: 1 }, automation: { mark: "m" } })]), true);
	for (const bad of [[], [site(), site()], [site({ host: "UPPER.example" })], [site({ host: "no host" })], [site({ count: -1 })], [site({ more: 1 })], [site({ reason: "port" })], [site({ from: { kind: "page" } })], [site({ from: { kind: "file", path: "a\u202eb", line: 1 } })], [site({ from: { kind: "issue", writes: "yes" } })], [site({ automation: { mark: "m", id: "i" } })], Array.from({ length: CLOSED_SITES_MAX + 1 }, (_, i) => site({ host: `h${i}.example` })), null, "x"]) assert.equal(closedSitesOk(bad), false, JSON.stringify(bad));
});

test("the default branch is asked which file names a host, and a longer name in it is no match", async (t) => {
	const root = tempDir("closed-sites-");
	const dir = join(root, "web");
	mkdirSync(dir);
	const git = (...args) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t.t", ...args], { stdio: ["ignore", "pipe", "pipe"] });
	git("init", "-q", "-b", "main");
	writeFileSync(join(dir, "a.md"), "https://parcels.example.evil.example/\n");
	writeFileSync(join(dir, "b.md"), "Our carrier.\n\nhttps://parcels.example/v1\n");
	git("add", ".");
	git("commit", "-qm", "one");
	const forge = await serveGit(root, { token: "read-token" });
	t.after(() => forge.close());
	const got = await readRepositoryCommands({ remoteUrl: forge.url("web/.git"), token: "read-token", commit: "HEAD", commands: ["parcels.example", "shop.example"], find: hostLineIn, tmp: tempDir("closed-sites-tmp-") });
	assert.deepEqual([...got], [["parcels.example", { path: "b.md", from: 3, to: 3 }], ["shop.example", null]]);
});
