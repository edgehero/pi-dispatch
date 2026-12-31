import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { foundTitle } from "../src/found-issues.mjs";
import { makeLookFirst, makeOwnTried, makeTrusts } from "../src/look-first.mjs";
import { surelySame } from "../src/same-task.mjs";
import { workFactsKey, workTitleKey, workTitlesKey } from "../src/work-record.mjs";

/** Issue #1835 (REQ-LOOK-FIRST): before pi opens an issue by itself it looks for the same one, with the rules of New task, and no model reads what it finds. */

const M = "github:acme/web";
const AT = Date.parse("2026-12-30T10:00:00Z");
const TITLE = "The export button keeps the old file name";

/** What pi-dispatch keeps: `[{ n, title, facts }]` of `at`. */
function kept(rows, { down = false, at = M } = {}) {
	const values = new Map(rows.flatMap(({ n, title, facts = null }) => [[workTitleKey(`${at}#${n}`), `${title}\nsomeone`], ...(facts === null ? [] : [[workFactsKey(`${at}#${n}`), JSON.stringify(facts)]])]));
	const fail = () => { throw Object.assign(new Error("down"), { code: "ECONNRESET" }); };
	return {
		zrevrange: async (key) => (down ? fail() : key === workTitlesKey(at) ? rows.flatMap(({ n }) => [`${at}#${n}`, String(AT + n)]) : []),
		mget: async (...keys) => (down ? fail() : keys.map((k) => values.get(k) ?? null)),
	};
}
function world({ own = [], found = [], tell = () => null, open = null, down = false, serves = true, earlier = [], timeoutMs = 200, at = M, labels = [], trusted = () => true, ...more } = {}) {
	const seen = { asked: [], read: [], logged: [], trusts: [] };
	const look = makeLookFirst({
		redis: kept(own, { down, at }), timeoutMs, trusts: async (of) => { seen.trusts.push(of); return trusted(of); }, serves: () => serves, log: (event, fields) => seen.logged.push([event, fields]),
		requestFor: async () => async () => assert.fail("the searcher is a fake"),
		searchers: Object.fromEntries(["github", "gitlab", "forgejo"].map((kind) => [kind, () => ({ find: async (repo, asked) => { seen.asked.push([repo, asked]); return typeof found === "function" ? found() : found; }, tell: async (repo, n) => tell(n) })])),
		openNow: async ({ member, ref }) => { seen.read.push(ref); const n = Number(ref.split("#")[1]); const is = open === null ? found.find?.((r) => r.number === n)?.state === "open" || own.find((r) => r.n === n)?.facts?.itemState === "open" : open(n); return is ? { scope: { kind: "github", repo: member.slice(7) }, item: { state: "open", labels } } : { why: "not-open" }; },
		cameBack: { of: async () => ({ tried: earlier }) }, ...more,
	});
	return { seen, look };
}
const row = (number, title, more = {}) => ({ number, title, body: "", state: "open", at: AT, ...more });

test("the same is what says the same words in the same order: small words and the s of more than one may differ, nothing else may", () => {
	for (const other of [TITLE, "The export button keeps the old file name.", "Export button keeps old file names", "\u201cExport\u201d buttons keep the old (file) name!"]) assert.equal(surelySame(TITLE, other), true, other);
	for (const other of ["The export button does not keep the old file name", "The old file name keeps the export button", "The export button keeps the file name", "The import button keeps the old file name", "Export button", ""]) assert.equal(surelySame(TITLE, other), false, other);
	assert.equal(surelySame("A key gets 60 exports", "A key gets 10 exports"), false);
	assert.equal(surelySame("The export of a report is not ready", "The export of a report is ready"), false, "a not says the opposite");
	assert.equal(surelySame("Export fails", "Export fails"), true, "word for word is the same from two words on");
	assert.equal(surelySame("Exports fail", "Export fails"), false, "in other forms it takes three");
	// What New task shows a person as the same, and is not (the review of #1835).
	for (const [one, other] of [
		["The order is not printed", "The order notes are printed"], ["Past orders are hidden", "Paste orders are hidden"], ["The export button is kept there", "The export button is keeping there"], ["The new page is slow", "The news page is slow"],
		["Build fails for C++ files", "Build fails for C# files"], ["Rate limit > 60 is ignored", "Rate limit < 60 is ignored"], ["a != b is taken as true", "a == b is taken as true"], ["a !== b is taken as true", "a == b is taken as true"], ["It answers -5 for none", "It answers 5 for none"], ["Wait 1.5 seconds first", "Wait 15 seconds first"],
		// A sign that stands alone is what it is about, and a capital inside a title may be a name.
		["A title with ' in it is cut", 'A title with " in it is cut'], ["A , in a name breaks the export", "A ; in a name breaks the export"], ["An answer of [] is taken as none", "An answer of () is taken as none"], ["Column A is hidden for viewers", "Column is hidden for viewers"], ["The Teams link is broken", "The team link is broken"],
		["\u0915\u093f \u0915\u093e \u0915\u0940", "\u0915\u0940 \u0915\u093f \u0915\u093e"], ["\u0e02\u0e48\u0e32\u0e27 \u0e40\u0e01\u0e48\u0e32", "\u0e02\u0e49\u0e32\u0e27 \u0e40\u0e01\u0e48\u0e32"],
	]) assert.equal(surelySame(one, other), false, `${one} / ${other}`);
	// One that was cut says nothing of its rest, not even beside itself.
	const cut = foundTitle(`${"The export of a long report keeps its old name ".repeat(3)}after a filter.`);
	assert.match(cut, /\u2026$/);
	assert.equal(surelySame(cut, cut), false);
	// A sentence with no space in it is one, and a short word is none.
	assert.equal(surelySame("\u5bfc\u51fa\u6309\u94ae\u4fdd\u7559\u65e7\u7684\u6587\u4ef6\u540d", "\u5bfc\u51fa\u6309\u94ae\u4fdd\u7559\u65e7\u7684\u6587\u4ef6\u540d"), true);
	assert.equal(surelySame("\u5bfc\u51fa\u6309\u94ae", "\u5bfc\u51fa\u6309\u94ae"), false);
	assert.equal(surelySame("Export", "Export"), false);
});

test("an open task that is surely the same is where it goes, read again on its forge first", async () => {
	const { seen, look } = world({ found: [row(12, "Export button keeps old file names"), row(13, "The export button is slow")] });
	const got = await look(M, { title: TITLE });
	assert.deepEqual([got.to?.ref, got.to?.number, got.to?.scope.repo, got.back, got.like, got.blind], [`${M}#12`, 12, "acme/web", null, [], false]);
	assert.deepEqual(seen.read, [`${M}#12`]);
	assert.equal(seen.asked.length, 1);
	assert.ok(seen.asked[0][1].words.every((w) => !w.includes(" ")), "loose words alone go to the forge");
});

test("one that pi-dispatch knows itself is found with no answer of the forge, and is still read there", async () => {
	const { look, seen } = world({ own: [{ n: 7, title: TITLE, facts: { itemState: "open" } }], found: () => { throw Object.assign(new Error("no"), { status: 502 }); } });
	const got = await look(M, { title: TITLE });
	assert.equal(got.to?.ref, `${M}#7`);
	assert.deepEqual(seen.logged, [["look_first_unread", { kind: "github", code: 502 }]], "a code, and none of the words");
	// Its state is not known here: the forge says.
	const unsure = world({ own: [{ n: 7, title: TITLE }], open: () => true });
	assert.equal((await unsure.look(M, { title: TITLE })).to?.ref, `${M}#7`);
	// One the forge just said is closed, or is somewhere else now, is not named either: nobody is to keep that one and close the new one.
	const facts = { itemState: "open" };
	for (const why of ["not-open", "moved"]) {
		const gone = await world({ own: [{ n: 7, title: TITLE, facts }], found: () => { throw new Error("down"); }, openNow: async () => ({ why }) }).look(M, { title: TITLE });
		assert.deepEqual([gone.to, gone.like], [null, []], why);
	}
	const unread = await world({ own: [{ n: 7, title: TITLE }], openNow: async () => ({ why: "unread" }) }).look(M, { title: TITLE });
	assert.deepEqual([unread.to, unread.like], [null, [`${M}#7`]], "one nobody could read is named, its state unknown here or not");
});

test("one that waits for an answer, and one of a stranger, are named and never written on", async () => {
	// The next comment there is taken for the answer, whatever it says, and starts a run.
	const waits = world({ found: [row(12, TITLE)], labels: ["bug", "Pi-Awaiting-Input"] });
	const got = await waits.look(M, { title: TITLE });
	assert.deepEqual([got.to, got.like, waits.seen.trusts], [null, [`${M}#12`], []]);
	assert.deepEqual(waits.seen.logged, [["look_first_named", { kind: "github", why: "waits" }]]);
	for (const [name, trusted] of [["may not write", () => false], ["not known", () => null], ["no answer", () => { throw new Error("down"); }], ["too late", () => new Promise(() => {})]]) {
		const other = world({ found: [row(12, TITLE), row(9, TITLE, { state: "fixed", pr: 10, at: AT - 5e8 })], trusted, timeoutMs: 40 });
		const named = await other.look(M, { title: TITLE });
		assert.deepEqual([named.to, named.like, named.back?.map((t) => t.ref)], [null, [`${M}#12`], [`${M}#9`]], `${name}: and what was tried is still said`);
		assert.deepEqual(other.seen.trusts, [{ kind: "github", repo: "acme/web", number: 12 }]);
	}
	// A run that goes on there may ask within minutes, and the receiver keeps a comment for that.
	const works = await world({ found: [row(12, TITLE)], labels: ["pi-working"] }).look(M, { title: TITLE });
	assert.deepEqual([works.to, works.like], [null, [`${M}#12`]]);
	// The next one that is somebody's who may write there takes it.
	const two = await world({ found: [row(12, TITLE), row(11, TITLE, { at: AT - 1 })], trusted: ({ number }) => number === 11 }).look(M, { title: TITLE });
	assert.equal(two.to?.ref, `${M}#11`);
});

test("on Azure DevOps a kept title is found under its project and named: nobody there says whether it is open", async () => {
	const own = [{ n: 12, title: TITLE, facts: { itemState: null } }];
	const seen = [];
	const openNow = async ({ member, ref }) => { seen.push([member, ref]); return { scope: { kind: "azure" }, item: { state: null, labels: [] } }; };
	// One a job worked on is kept by the repository, and one that pi-dispatch opened by its project.
	assert.deepEqual((await world({ own, at: "azure:shop/api", openNow }).look("azure:Shop/api", { title: TITLE })).like, ["azure:Shop#12"]);
	seen.length = 0;
	const w = world({ own, at: "azure:shop", openNow });
	const got = await w.look("azure:Shop/api", { title: TITLE });
	assert.deepEqual([got.to, got.like, got.blind, seen], [null, ["azure:Shop#12"], true, [["azure:Shop/api", "azure:Shop#12"]]]);
	// What was tried before one that is back is kept under the name it was made by.
	const fixed = [{ n: 12, title: TITLE, facts: { itemState: "closed", closedAt: AT, closedAs: "completed", pr: { number: 14, state: "merged" } } }];
	for (const name of ["azure:shop#12", "azure:shop/api#12"]) {
		const { back } = await world({ own: fixed, at: "azure:shop/api", cameBack: { of: async (item) => ({ tried: item === name ? [{ ref: "azure:Shop#3", title: "Older", at: AT - 9e8, pr: 4 }] : [] }) } }).look("azure:Shop/api", { title: TITLE });
		assert.deepEqual(back?.map((t) => t.ref), ["azure:Shop#3", "azure:Shop#12"], name);
	}
	assert.deepEqual(w.seen.logged.at(-1), ["look_first_named", { kind: "azure", why: "unsaid" }]);
	for (const not of ["azure:shop#12", "azure:shop/api#12"]) assert.deepEqual((await w.look("azure:Shop/api", { title: TITLE, not: [not] })).like, [], not);
});

test("the forge's word on whether it is open holds over what pi-dispatch kept, and a pull request is no task", async () => {
	const { look, seen } = world({ own: [{ n: 7, title: TITLE, facts: { itemState: "open" } }], found: [row(7, TITLE, { state: "closed" })], open: () => true });
	assert.equal((await look(M, { title: TITLE })).to, null);
	assert.deepEqual(seen.read, []);
	const pr = world({ own: [{ n: 8, title: TITLE, facts: { type: "pull_request", itemState: "open" } }] });
	assert.equal((await pr.look(M, { title: TITLE })).to, null);
});

test("one that was fixed and says the same is back: what was tried, the ones before it too", async () => {
	const before = { ref: `${M}#3`, title: "Older", at: AT - 9e8, pr: 4 };
	const { look } = world({ found: [row(12, TITLE, { state: "fixed", pr: 14, change: "Name it by the filter" }), row(9, TITLE, { state: "fixed", pr: 10, at: AT - 5e8 })], earlier: [before] });
	const got = await look(M, { title: TITLE });
	assert.deepEqual([got.to, got.back.map((t) => [t.ref, t.pr])], [null, [[`${M}#3`, 4], [`${M}#12`, 14]]]);
	// A forge that lists it as closed alone is asked how.
	const asked = world({ found: [row(12, TITLE, { state: "closed" })], tell: (n) => ({ state: "fixed", pr: n + 1 }) });
	assert.deepEqual((await asked.look(M, { title: TITLE })).back.map((t) => [t.ref, t.pr]), [[`${M}#12`, 13]]);
	// A pull request of another repository fixed it too, and has no number here.
	const far = { state: "fixed" };
	assert.deepEqual((await world({ found: [row(12, TITLE, far)] }).look(M, { title: TITLE })).back.map((t) => [t.ref, t.pr]), [[`${M}#12`, undefined]]);
	assert.deepEqual((await world({ found: [row(12, TITLE, { state: "closed" })], tell: () => far }).look(M, { title: TITLE })).back.map((t) => [t.ref, t.pr]), [[`${M}#12`, undefined]]);
	// What only looks the same is said beside it, and that a forge did not answer.
	const beside = await world({ own: [{ n: 12, title: TITLE, facts: { itemState: "closed", closedAt: AT, closedAs: "completed", pr: { number: 14, state: "merged" } } }, { n: 13, title: "The export button and its old file name", facts: { itemState: "open" } }], found: () => { throw new Error("down"); } }).look(M, { title: TITLE });
	assert.deepEqual([beside.back?.map((t) => t.ref), beside.like, beside.blind], [[`${M}#12`], [`${M}#13`], true]);
	// Closed with no change, or not planned, is not solved, so it is not back.
	for (const state of ["closed", "not-planned"]) assert.equal((await world({ found: [row(12, TITLE, { state })] }).look(M, { title: TITLE })).back, null, state);
	// Where one is open too, it goes there.
	const both = world({ found: [row(12, TITLE, { state: "fixed", pr: 14 }), row(20, TITLE)] });
	assert.deepEqual([(await both.look(M, { title: TITLE })).to?.ref, (await both.look(M, { title: TITLE })).back], [`${M}#20`, null]);
});

test("what only looks the same is named and never written on: three at most, the open ones alone", async () => {
	const near = [row(21, "Export button keeps an old name of the file"), row(22, "The export button: old file name is kept after a filter"), row(23, "Old file name on the export button in Safari"), row(24, "Old file name behind the export button"), row(25, "The export button and its old file name", { state: "fixed", pr: 26 })];
	const { look, seen } = world({ found: near });
	const got = await look(M, { title: TITLE });
	assert.equal(got.to, null);
	assert.deepEqual(seen.read, []);
	assert.equal(got.like.length, 3);
	assert.ok(got.like.every((ref) => near.slice(0, 4).some((r) => ref === `${M}#${r.number}`)), got.like.join());
});

test("a task it is about itself is never the one it goes to, nor named", async () => {
	const { look } = world({ found: [row(12, TITLE)] });
	const got = await look(M, { title: TITLE, not: ["GitHub:acme/web#12".toLowerCase()] });
	assert.deepEqual([got.to, got.back, got.like], [null, null, []]);
});

test("where nobody could look it says so: no answer, too late, no credential, Azure DevOps, or its own store and the forge both", async () => {
	for (const [name, options, member] of [
		["an error", { found: () => { throw new Error("x"); } }], ["too late", { found: () => new Promise(() => {}), timeoutMs: 20 }], ["no credential", { serves: false }], ["Azure", {}, "azure:org/web"],
	]) {
		const got = await world(options).look(member ?? M, { title: TITLE });
		assert.deepEqual([got.to, got.back, got.like, got.blind], [null, null, [], true], name);
	}
	// What the forge found still counts where its own store does not answer.
	const got = await world({ down: true, found: [row(12, TITLE)] }).look(M, { title: TITLE });
	assert.deepEqual([got.to?.ref, got.blind], [`${M}#12`, false]);
	// And one whose own state could not be read is written on by nobody.
	const unread = world({ found: [row(12, TITLE)], openNow: async () => { throw new Error("down"); } });
	assert.deepEqual([(await unread.look(M, { title: TITLE })).to, (await unread.look(M, { title: TITLE })).like], [null, [`${M}#12`]], "it is named instead");
});

test("words that say too little are looked for among its own titles alone, and then it says that nobody could look", async () => {
	const { look, seen } = world({ own: [{ n: 7, title: "It is not", facts: { itemState: "open" } }] });
	assert.deepEqual([(await look(M, { title: "It is not" })).to?.ref, seen.asked.length], [`${M}#7`, 0]);
	assert.equal((await look(M, { title: "It is so" })).blind, true);
	// Words that half the titles here have are all there is to ask for, so they are asked.
	const common = world({ own: [1, 2, 3, 4].map((n) => ({ n, title: `Export report ${n}`, facts: { itemState: "closed" } })), found: [row(12, "Export report")] });
	assert.deepEqual([(await common.look(M, { title: "Export report" })).to?.ref, common.seen.asked[0][1].words.sort()], [`${M}#12`, ["export", "report"]]);
});

test("a fix that starts by itself takes along only what it opened itself and a pull request fixed: nobody else's words reach that run", async () => {
	const fixed = (n) => ({ itemState: "closed", closedAt: AT + n, closedAs: "completed", pr: { number: n + 1, state: "merged" } });
	const rows = [{ n: 7, title: TITLE, facts: fixed(7) }, { n: 9, title: TITLE, facts: fixed(9) }, { n: 11, title: TITLE, facts: fixed(11) }, { n: 13, title: TITLE, facts: { itemState: "open" } }];
	const by = { [`${M}#7`]: "pi-dispatch", [`${M}#9`]: "pi-dispatch", [`${M}#11`]: "sam", [`${M}#13`]: "pi-dispatch" };
	const own = (over = {}) => makeOwnTried({ redis: kept(rows), by: "pi-dispatch", recordOf: async (item) => ({ openedFor: { by: by[item] } }), cameBack: { of: async () => ({ tried: [] }) }, ...over });
	assert.deepEqual((await own()(M, TITLE)).map((t) => [t.ref, t.pr, t.at]), [[`${M}#9`, 10, AT + 9]], "its own newest");
	assert.equal(await own()(M, "The export button is slow today"), null);
	assert.equal(await own({ redis: kept([rows[3]]) })(M, TITLE), null, "one that is open is no try that ended");
	assert.equal(await own({ recordOf: async () => null })(M, TITLE), null, "one whose record is gone is nobody's");
	// Its titles are made by one rule, so one that was cut is its own again.
	const cut = foundTitle(`${"The export of a long report keeps its old name ".repeat(3)}after a filter.`);
	assert.deepEqual((await own({ redis: kept([{ ...rows[0], title: cut }]) })(M, cut)).map((t) => t.ref), [`${M}#7`]);
	const logged = [];
	assert.equal(await own({ redis: kept(rows, { down: true }), log: (...l) => logged.push(l) })(M, TITLE), null);
	assert.deepEqual(logged, [["look_first_unkept", { kind: "github", code: "ECONNRESET" }]]);
});

test("who opened an issue is trusted where they may write there, or where it is this worker's own account", async () => {
	const asked = [];
	const trusts = (can, { author = 7, self = 9 } = {}) => makeTrusts({
		canWrite: async (kind, args) => { asked.push([kind, args]); return can; },
		forges: { github: { reads: async (repo) => ({ request: `r ${repo}`, admin: "a" }), selfId: () => self, read: { issueAuthorIdOf: async ({ request, number }) => (request === "r acme/web" && number === 12 ? author : null) } } },
	})({ kind: "github", repo: "acme/web", number: 12 });
	assert.deepEqual([await trusts(true), await trusts(false), await trusts(null), await trusts(false, { author: 9 }), await trusts(null, { author: "9" }), await trusts(false, { author: null, self: null }), await trusts(false, { author: null })], [true, false, false, true, true, false, false]);
	assert.deepEqual(asked[0], ["github", { request: "r acme/web", admin: "a", repo: "acme/web", number: 12 }]);
});

test("the worker looks with who may write there, and writes no comment whose words would start a run (by the shape of start.mjs)", () => {
	const source = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	assert.match(source, /makeLookFirst\(\{\n[^\n]*openNow: openItemNow, requestFor: forgeRoadmapRequest,\n\t\ttrusts: makeTrusts\(\{ forges: gateForges, canWrite: authorCanWrite \}\),/);
	assert.match(source, /makeFoundIssues\(\{[^]{0,500}look: \(member, words\) => lookFirst\(member, words\), addComment: \(\.\.\.args\) => commentItemNow\(\.\.\.args\)[^]{0,200}\n\t\tstarts: makeWordsStart\(\(\) => parseTriggersDocument\(readFileSync\(onceTriggersFile, "utf8"\), onceTriggersFile\)\.triggers\),/);
});
