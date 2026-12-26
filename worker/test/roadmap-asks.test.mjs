import assert from "node:assert/strict";
import { test } from "node:test";
import { ROADMAP_ASKS_MAX, ROADMAP_ASK_KEEP_MS, ROADMAP_ASK_MS, ROADMAP_ASK_NO_HOST, ROADMAP_MAKE_FORGES, askOf, itemsNamed, makeFieldsOf, makeRefused, makeRoadmapAskTaker, makeRoadmapAsks, tidied } from "../src/roadmap-asks.mjs";
import { makeRoadmapCadence } from "../src/roadmap-cadence.mjs";
import { emptyRoadmap, roadmapId } from "../src/roadmap-plan.mjs";

// Issue #1294, the add half: a person's asks of the host that keeps a project's roadmap (add an item the last read does
// not hold, make a new issue), taken once, never twice on a forge, and their words kept only until they settle.

const T0 = Date.parse("2026-12-08T10:00:00Z");
const R = (n) => `github:acme/web#${n}`;
const MEMBERS = ["github:acme/web", "github:acme/api", "gitlab:grp/sub/ui", "forgejo:human/docs", "azure:Proj/repo", "/srv/folder"];

test("an item is named as a person writes it: #n, repo#n, owner/repo#n, kind:owner/repo#n, or a forge address, against the project's members", () => {
	const one = (text, members = ["github:acme/web"], o = {}) => itemsNamed(text, members, o);
	assert.deepEqual(one("#1589"), { refs: [{ ref: R(1589), member: "github:acme/web" }] });
	assert.deepEqual(one(" web#12 ").refs.map((r) => r.ref), [R(12)], "trimmed, and the repository's own name");
	assert.deepEqual(one("acme/web#12").refs.map((r) => r.ref), [R(12)]);
	assert.deepEqual(one("ACME/Web#12").refs.map((r) => r.ref), [R(12)], "case is not a repository's: the member's spelling is kept");
	assert.deepEqual(one("github:acme/web#12").refs.map((r) => r.ref), [R(12)]);
	assert.deepEqual(one("https://github.com/acme/web/issues/12").refs.map((r) => r.ref), [R(12)]);
	assert.deepEqual(one("https://github.com/acme/web/pull/40/files?w=1#diff").refs.map((r) => r.ref), [R(40)], "a pull request's address, its tabs and query left aside");
	// Several repositories: #n could be any's, and the caller asks which; a repository named narrows it.
	const several = itemsNamed("#7", MEMBERS);
	assert.deepEqual(several.refs.map((r) => r.ref), ["github:acme/web#7", "github:acme/api#7", "gitlab:grp/sub/ui#7", "forgejo:human/docs#7", "azure:Proj#7"], "every forge repository, a folder never");
	assert.deepEqual(itemsNamed("#7", MEMBERS, { repository: "github:acme/api" }).refs, [{ ref: "github:acme/api#7", member: "github:acme/api" }]);
	assert.match(itemsNamed("#7", MEMBERS, { repository: "github:acme/nope" }).refusal, /is not one of the project's repositories/);
	assert.deepEqual(itemsNamed("api#7", MEMBERS).refs.map((r) => r.ref), ["github:acme/api#7"]);
	// GitLab: # an issue, ! a merge request, a nested group's whole path, and its addresses (work_items is an issue's newer one).
	assert.deepEqual(itemsNamed("ui!3", MEMBERS).refs.map((r) => r.ref), ["gitlab:grp/sub/ui!3"]);
	assert.deepEqual(itemsNamed("grp/sub/ui#5", MEMBERS).refs.map((r) => r.ref), ["gitlab:grp/sub/ui#5"]);
	for (const [address, ref] of [["https://gitlab.example/grp/sub/ui/-/issues/5", "gitlab:grp/sub/ui#5"], ["https://gitlab.example/grp/sub/ui/-/work_items/6", "gitlab:grp/sub/ui#6"], ["https://gitlab.example/grp/sub/ui/-/merge_requests/3", "gitlab:grp/sub/ui!3"]]) assert.deepEqual(itemsNamed(address, MEMBERS).refs.map((r) => r.ref), [ref], address);
	// Forgejo's pulls, and an issues address GitHub or Forgejo could hold: the members say whose.
	assert.deepEqual(itemsNamed("http://127.0.0.1:3702/human/docs/pulls/6", MEMBERS).refs.map((r) => r.ref), ["forgejo:human/docs#6"]);
	assert.deepEqual(itemsNamed("http://127.0.0.1:3702/human/docs/issues/9", MEMBERS).refs.map((r) => r.ref), ["forgejo:human/docs#9"]);
	// Azure DevOps: a work item is its project's, a pull request its repository's.
	assert.deepEqual(itemsNamed("https://dev.azure.com/org/Proj/_workitems/edit/77", MEMBERS).refs.map((r) => r.ref), ["azure:Proj#77"]);
	assert.deepEqual(itemsNamed("https://dev.azure.com/org/Proj/_git/repo/pullrequest/5", MEMBERS).refs.map((r) => r.ref), ["azure:Proj/repo!5"]);
	assert.deepEqual(itemsNamed("azure:Proj#77", MEMBERS).refs.map((r) => r.ref), ["azure:Proj#77"]);
	// Refused, by what is wrong.
	for (const text of ["", "1589", "#0", "fix the export", "https://example.com/a/b", "github:acme/web"]) assert.ok(itemsNamed(text, MEMBERS).refusal, text);
	assert.match(itemsNamed("other#3", MEMBERS).refusal, /names no repository of this project \(github:acme\/web, github:acme\/api/);
});

test("a new item's title is one line of 1 to 256 characters and its description at most 8 KiB, line ends as \\n", () => {
	assert.deepEqual(makeFieldsOf({ title: "  Retry exports on 429 ", body: "First line\r\nSecond" }), { title: "Retry exports on 429", body: "First line\nSecond" });
	assert.deepEqual(makeFieldsOf({ title: "A", body: "   " }), { title: "A", body: null }, "a blank description is none");
	assert.deepEqual(makeFieldsOf({ title: "x".repeat(256) }).title.length, 256);
	for (const title of ["", "   ", "x".repeat(257), "two\nlines", "tab\tin it", 12]) assert.ok(makeFieldsOf({ title }).refusal, JSON.stringify(title));
	// A work item's title on Azure DevOps holds 255, counted in UTF-16, so the forge is never asked for one it refuses.
	const member = "azure:Platform/runbooks";
	assert.equal(makeFieldsOf({ title: "x".repeat(255), member }).title.length, 255);
	for (const title of ["x".repeat(256), "\u{1F600}".repeat(128)]) assert.match(makeFieldsOf({ title, member }).refusal, /1 to 255 characters on Azure DevOps/);
	assert.equal([...makeFieldsOf({ title: "\u{1F600}".repeat(256), member: "github:acme/web" }).title].length, 256);
	assert.match(makeFieldsOf({ title: "A", body: "é".repeat(4097) }).refusal, /at most 8 KiB/, "bytes, not characters");
	assert.equal(makeFieldsOf({ title: "A", body: "x".repeat(8192) }).body.length, 8192);
	assert.match(makeFieldsOf({ title: "A", body: "a\u0007bell" }).refusal, /control character/);
});

/** The asks hash and its one script, in memory, as SWAP_SCRIPT answers: 1 swapped, 0 not as read, -1 full. */
function memoryAsks() {
	const h = new Map();
	const ttl = [];
	return {
		h, ttl,
		async hgetall() { return Object.fromEntries(h); },
		async eval(script, n, key, id, before, after, keepMs, max) {
			const cur = h.get(id) ?? "";
			if (cur !== before) return 0;
			if (after === "") h.delete(id);
			else {
				if (cur === "" && h.size >= Number(max)) return -1;
				h.set(id, after);
			}
			ttl.push(Number(keepMs));
			return 1;
		},
	};
}

const ids = () => {
	let n = 0;
	return () => (n += 1).toString(16).padStart(16, "0");
};

test("the asks store: an ask is added pending, at most 10 a project, and tidying expires one no host took and drops one settled long ago", async () => {
	const redis = memoryAsks();
	let at = T0;
	const asks = makeRoadmapAsks({ redis, now: () => at, newId: ids() });
	const add = (extra = {}) => asks.add("web", { kind: "add", ref: R(5), member: "github:acme/web", lane: "next", position: null, above: null, below: null, by: "ops", role: "person", ...extra });
	const got = await add();
	assert.equal(got.outcome, "added");
	assert.deepEqual(await asks.list("web"), [{ v: 1, id: "0000000000000001", kind: "add", ref: R(5), member: "github:acme/web", lane: "next", position: null, above: null, below: null, by: "ops", role: "person", at: new Date(T0).toISOString(), state: "pending" }]);
	assert.deepEqual(redis.ttl, [ROADMAP_ASK_KEEP_MS], "every write sets the key to expire after it");
	for (let i = 1; i < ROADMAP_ASKS_MAX; i += 1) assert.equal((await add()).outcome, "added");
	assert.equal((await add()).outcome, "full", `at most ${ROADMAP_ASKS_MAX}`);
	// A make's words, then the window passes with no host: expired, its words gone, "no host took it".
	redis.h.clear();
	await add({ kind: "make", ref: undefined, title: "Retry exports on 429", body: "Back off and try again." });
	at += ROADMAP_ASK_MS + 1;
	await asks.tidy("web");
	const [expired] = await asks.list("web");
	assert.equal(expired.state, "expired");
	assert.equal(expired.result.sentence, ROADMAP_ASK_NO_HOST);
	assert.ok(!JSON.stringify([...redis.h.values()]).includes("Retry exports"), "the person's words are not kept past the window");
	// Settled and kept past its keep: gone at the next write's tidy.
	at += ROADMAP_ASK_KEEP_MS + 1;
	await add();
	assert.deepEqual((await asks.list("web")).map((a) => a.state), ["pending"]);
	// An ask this release cannot read is never acted on, and an ask that does not read back is never written.
	assert.equal(askOf("{not json"), null);
	assert.equal(askOf(JSON.stringify({ v: 2 })), null);
	await assert.rejects(asks.add("web", { kind: "add", ref: "nope", member: "github:acme/web", lane: "next", by: "ops", role: "person" }), /does not read back/);
});

test("tidying: a taken ask its host never settled is unknown, never taken again", () => {
	const a = { v: 1, id: "a".repeat(16), kind: "make", member: "github:acme/web", lane: "next", by: "ops", role: "person", at: new Date(T0).toISOString(), state: "taken", host: "w1", takenAt: new Date(T0).toISOString(), title: "T", made: R(9) };
	assert.equal(tidied(a, T0 + 60_000), a, "within the window it is the host's");
	const late = tidied(a, T0 + ROADMAP_ASK_MS + 1);
	assert.equal(late.state, "unknown");
	assert.match(late.result.sentence, /stopped before it said what became of it; it had made github:acme\/web#9: look on the forge/);
	assert.equal(late.title, undefined);
});

/** A roadmap store over plain state: the facts, the roadmap's compare and set, the pins and the audit rows. */
function memoryStore({ lanes = { now: [], next: [R(1)], later: [], notPlanned: [] }, facts = { at: "t", cut: false, repos: [{ member: "github:acme/web", state: "read" }], items: [{ ref: R(1), member: "github:acme/web", kind: "issue" }] }, staleFirst = 0 } = {}) {
	const roadmap = { ...emptyRoadmap("web"), lanes };
	const s = { current: { id: roadmapId(roadmap), roadmap }, facts, pins: {}, audit: [], writes: [], order: [], stale: staleFirst };
	return {
		s,
		async current() { return structuredClone(s.current); },
		async pins() { return { ...s.pins }; },
		async items() { return structuredClone(s.facts); },
		async setItems(p, f) { s.facts = f; s.order.push("facts"); },
		record(row) { s.audit.push(row); s.order.push(`audit:${row.outcome}`); },
		async write(p, { roadmap: next, expectedId, writer, row, touched }) {
			if (s.stale > 0) { s.stale -= 1; s.current = { ...s.current, id: "0".repeat(16) }; return { outcome: "stale" }; }
			if (s.current.id !== expectedId) return { outcome: "stale" };
			s.current = { id: roadmapId(next), roadmap: next };
			s.writes.push({ writer, row, touched });
			s.order.push("write");
			return { outcome: "applied", id: s.current.id };
		},
		async pin(p, ref, lane) { s.pins[ref] = lane; },
		async unpin(p, ref) { delete s.pins[ref]; },
	};
}

function setup({ store = memoryStore(), readItem, makeItem, members = ["github:acme/web", "azure:Proj/repo"], mode = "keep" } = {}) {
	const redis = memoryAsks();
	let at = T0;
	const asks = makeRoadmapAsks({ redis, now: () => at, newId: ids() });
	const calls = { read: [], make: [] };
	const projects = [{ id: "web", members, roadmap: { mode, nowLimit: 2 } }];
	const taker = makeRoadmapAskTaker({
		asks, store, projects: () => projects, host: "w1", now: () => at,
		readItem: async (member, ref) => { calls.read.push(ref); store.s.order.push("read"); return readItem ? readItem(member, ref) : { item: { ref, member, kind: "issue", draft: false, updatedAt: T0, blockedBy: [], blocks: [], parent: null, children: [], closes: [] } }; },
		makeItem: async (member, fields) => { calls.make.push({ member, fields }); store.s.order.push("make"); return makeItem ? makeItem(member, fields) : { number: 77 }; },
	});
	const ask = (fields) => asks.add("web", { member: "github:acme/web", lane: "next", position: null, above: null, below: null, by: "ops", role: "person", ...fields });
	return { redis, asks, taker, store, calls, ask, projects, advance: (ms) => { at += ms; } };
}

test("an add the last read did not hold: read alone, kept beside the facts, and placed as the person's move, once", async () => {
	const t = setup();
	await t.ask({ kind: "add", ref: R(5), lane: "next", position: 1 });
	const [settled] = await t.taker.take("web");
	assert.equal(settled.state, "placed");
	assert.deepEqual(settled.result, { ref: R(5), from: null, fromAt: null, to: "next", toAt: 1 });
	assert.deepEqual(t.store.s.current.roadmap.lanes.next, [R(5), R(1)]);
	assert.deepEqual(t.store.s.writes[0], { writer: { kind: "person", by: "ops" }, row: { outcome: "applied", kind: "person-move", ref: R(5), from: null, to: "next", ask: "add" }, touched: [R(5)] }, "the person's, as a move is (it counts for drive in Now)");
	const fact = t.store.s.facts.items.find((i) => i.ref === R(5));
	assert.deepEqual(fact, { ref: R(5), member: "github:acme/web", kind: "issue", draft: false, updatedAt: T0, blockedBy: [], blocks: [], parent: null, children: [], closes: [], entered: T0 }, "its facts, no title, no text");
	assert.deepEqual(t.store.s.order, ["read", "facts", "write"]);
	// Taken once: the next tick finds it settled and does nothing.
	assert.deepEqual(await t.taker.take("web"), []);
	assert.equal(t.calls.read.length, 1);
	// Its line on the page holds the place it came from, for the Undo.
	assert.equal((await t.asks.list("web"))[0].state, "placed");
});

test("a make: the audit row first, the issue made once, its reference written before it is placed, and the person's words gone after", async () => {
	const t = setup();
	await t.ask({ kind: "make", title: "Retry exports on 429", body: "Back off.", lane: "now", position: null });
	const writes = [];
	const swap = t.asks.swap;
	t.asks.swap = async (p, id, before, after) => { writes.push(after); t.store.s.order.push(`ask:${after === "" ? "gone" : JSON.parse(after).state}${after.includes('"made"') ? "+made" : ""}`); return swap(p, id, before, after); };
	const [settled] = await t.taker.take("web");
	assert.equal(settled.state, "placed");
	assert.deepEqual(t.calls.make, [{ member: "github:acme/web", fields: { title: "Retry exports on 429", body: "Back off." } }]);
	assert.equal(settled.made, R(77));
	assert.deepEqual(t.store.s.order, ["ask:taken", "audit:make", "make", "audit:made", "ask:taken+made", "read", "facts", "write", "ask:placed+made"], "made, recorded, then read and placed");
	assert.deepEqual(t.store.s.current.roadmap.lanes.now, [R(77)]);
	assert.equal(t.store.s.writes[0].row.ask, "make");
	assert.deepEqual(t.store.s.audit.map((r) => [r.outcome, r.ref ?? null, r.writer]), [["make", null, { kind: "person", by: "ops" }], ["made", R(77), { kind: "person", by: "ops" }]]);
	assert.ok(!JSON.stringify(t.store.s.audit).includes("Retry exports"), "the audit file holds no words of the issue");
	assert.ok(writes.slice(1).every((w) => !w.includes("Retry exports") && !w.includes("Back off")), "once made, the ask holds none of the person's words");
});

test("a make whose answer does not say it was refused is unknown and never asked again; a refusal says it made nothing", async () => {
	for (const [error, state, said] of [
		[Object.assign(new Error("timeout"), { name: "TimeoutError" }), "unknown", /not known whether github:acme\/web made the issue \(no answer\): look on the forge before asking again/],
		[Object.assign(new Error("server"), { status: 502 }), "unknown", /\(HTTP 502\)/],
		[Object.assign(new Error("octokit's fetch failure"), { status: 500 }), "unknown", /\(HTTP 500\)/],
		[Object.assign(new Error("forbidden"), { status: 403 }), "refused", /refused to make the issue \(HTTP 403\); nothing was made/],
		[Object.assign(new Error("no credentials"), { notSent: true }), "refused", /could not reach github:acme\/web with its own forge identity, so nothing was made/],
	]) {
		const t = setup({ makeItem: async () => { throw error; } });
		await t.ask({ kind: "make", title: "Retry exports on 429", body: null, lane: "next" });
		const [settled] = await t.taker.take("web");
		assert.equal(settled.state, state, String(error.message));
		assert.match(settled.result.sentence, said);
		assert.equal(settled.title, undefined);
		assert.deepEqual(t.calls.read, [], "nothing is read or placed");
		assert.equal(t.store.s.writes.length, 0);
		t.advance(60_000);
		await t.taker.take("web");
		assert.equal(t.calls.make.length, 1, "never asked again");
		assert.equal(t.store.s.audit.at(-1).outcome, state === "unknown" ? "make-unknown" : "make-refused");
	}
	// A 201 with no number: not known either.
	const t = setup({ makeItem: async () => ({}) });
	await t.ask({ kind: "make", title: "T", lane: "next" });
	assert.equal((await t.taker.take("web"))[0].state, "unknown");
	assert.ok(makeRefused({ status: 422 }) && !makeRefused({ status: 408 }) && !makeRefused({ status: 500 }) && !makeRefused(new Error("x")));
});

test("Azure DevOps makes a work item too, its project's; refusals: a closed or missing item is not placed, a member gone, an ask past its window", async () => {
	let t = setup();
	await t.ask({ kind: "make", member: "azure:Proj/repo", title: "T", lane: "next" });
	let [s] = await t.taker.take("web");
	assert.deepEqual([s.state, s.result.ref, s.made], ["placed", "azure:Proj#77", "azure:Proj#77"], "a work item belongs to its project, not to the repository");
	assert.deepEqual([t.calls.make.length, ROADMAP_MAKE_FORGES], [1, ["github", "gitlab", "forgejo", "azure"]]);
	// An add on Azure DevOps reads it, as any forge's.
	t = setup();
	await t.ask({ kind: "add", member: "azure:Proj/repo", ref: "azure:Proj#77", lane: "later" });
	assert.equal((await t.taker.take("web"))[0].state, "placed");
	for (const [answer, said] of [[{ closed: true }, /github:acme\/web#5 is closed on the forge, and only an open item goes on the roadmap; nothing was placed/], [{ missing: true }, /github:acme\/web#5 is no item of github:acme\/web; nothing was placed/], [{ noReader: true }, /this host does not read github/]]) {
		t = setup({ readItem: async () => answer });
		await t.ask({ kind: "add", ref: R(5), lane: "next" });
		[s] = await t.taker.take("web");
		assert.equal(s.state, "refused");
		assert.match(s.result.sentence, said);
		assert.equal(t.store.s.writes.length, 0);
	}
	t = setup({ readItem: async () => { throw Object.assign(new Error("down"), { status: 503 }); } });
	await t.ask({ kind: "add", ref: R(5), lane: "next" });
	assert.match((await t.taker.take("web"))[0].result.sentence, /could not be read on the forge \(HTTP 503\); nothing was placed: try again/);
	// A just-made issue whose read failed is still placed: it is open, as just made.
	t = setup({ readItem: async () => { throw new Error("down"); } });
	await t.ask({ kind: "make", title: "T", lane: "next" });
	assert.equal((await t.taker.take("web"))[0].state, "placed");
	// A repository that is no longer a member.
	t = setup();
	await t.ask({ kind: "add", ref: R(5), lane: "next" });
	t.projects[0].members = ["github:acme/api"];
	assert.match((await t.taker.take("web"))[0].result.sentence, /github:acme\/web is no longer a repository of web; nothing was added/);
	// Past its window: no host took it, and nothing is read.
	t = setup();
	await t.ask({ kind: "add", ref: R(5), lane: "next" });
	t.advance(ROADMAP_ASK_MS + 1);
	assert.deepEqual(await t.taker.take("web"), []);
	assert.equal((await t.asks.list("web"))[0].state, "expired");
	assert.equal(t.calls.read.length, 0);
	// A roadmap that is off takes nothing.
	t = setup({ mode: "off" });
	await t.ask({ kind: "add", ref: R(5), lane: "next" });
	assert.deepEqual(await t.taker.take("web"), []);
	assert.equal((await t.asks.list("web"))[0].state, "pending");
});

test("a place the person named is judged as a move is, an agent's ask is the agent's, and a roadmap that moved is planned again", async () => {
	let t = setup();
	await t.ask({ kind: "add", ref: R(5), lane: "next", above: R(9) });
	const [s] = await t.taker.take("web");
	assert.equal(s.state, "refused");
	assert.match(s.result.sentence, /github:acme\/web#9 is not in Next, so nothing can go above it there/);
	t = setup();
	await t.ask({ kind: "add", ref: R(5), lane: "now", role: "agent", by: "fleet-chat" });
	await t.taker.take("web");
	assert.deepEqual(t.store.s.writes[0].writer, { kind: "agent", by: "fleet-chat" });
	t = setup({ store: memoryStore({ staleFirst: 1 }) });
	await t.ask({ kind: "add", ref: R(5), lane: "later" });
	assert.equal((await t.taker.take("web"))[0].state, "placed", "a stale write is planned again from the roadmap as it is");
});

test("two takers on one ask: the claim is one compare and set, so only one reads and places it", async () => {
	const t = setup();
	await t.ask({ kind: "add", ref: R(5), lane: "next" });
	const other = makeRoadmapAskTaker({ asks: t.asks, store: t.store, projects: () => t.projects, host: "w2", now: () => T0, readItem: async () => { throw new Error("the other host acted"); }, makeItem: async () => ({ number: 1 }) });
	// Both read the ask pending; the first swap wins, the second finds it no longer as read.
	const rows = await t.asks.rows("web");
	t.asks.rows = async () => rows;
	const [a, b] = await Promise.all([t.taker.take("web"), other.take("web")]);
	assert.equal(a.length + b.length, 1, JSON.stringify([a, b]));
	assert.equal(t.store.s.writes.length, 1);
});

test("the cadence takes the asks of each project it serves and is on, once a tick, before its dues", async () => {
	const taken = [];
	const projects = [{ id: "web", members: ["github:acme/web"], roadmap: { mode: "keep" } }, { id: "off", members: [], roadmap: { mode: "off" } }];
	const served = [{ schedulerId: "a", data: { roadmap: { project: "web" } } }, { schedulerId: "b", data: { roadmap: { project: "web" } } }, { schedulerId: "c", data: { roadmap: { project: "off" } } }, { schedulerId: "d", unserved: "elsewhere" }];
	const redis = { zrangebyscore: async () => [], hget: async () => null, hset: async () => 1, zadd: async () => 1, eval: async () => 0 };
	const store = { last: async () => null, current: async () => null, items: async () => null, setItems: async () => {} };
	const cadence = makeRoadmapCadence({ redis, projects: () => projects, served: () => served, store, readItems: async () => ({ items: [], repos: [], cut: true }), enqueue: async () => {}, takeAsks: async (p) => { taken.push(p); }, now: () => T0 });
	await cadence.tick();
	assert.deepEqual(taken, ["web"], "once for a project two triggers keep; never for one that is off or another host's");
	// A taker that throws is logged, never the tick's end.
	const quiet = makeRoadmapCadence({ redis, projects: () => projects, served: () => served, store, readItems: async () => ({ items: [], repos: [], cut: true }), enqueue: async () => {}, takeAsks: async () => { throw Object.assign(new Error("down"), { code: "ECONNREFUSED" }); }, now: () => T0, log: (event, fields) => taken.push([event, fields.code]) });
	await quiet.tick();
	assert.deepEqual(taken.at(-1), ["roadmap_asks_failed", "ECONNREFUSED"]);
});

test("a make on GitHub mints a token for that repository that may open an issue and read metadata, and nothing else (#1294)", async () => {
	const { readFileSync } = await import("node:fs");
	const { ROADMAP_MAKE_GITHUB_PERMISSIONS } = await import("../src/roadmap-asks.mjs");
	const { TAKE_OUT_GITHUB_PERMISSIONS } = await import("../src/main-check-forges.mjs");
	assert.deepEqual({ ...ROADMAP_MAKE_GITHUB_PERMISSIONS }, { issues: "write", metadata: "read" });
	assert.ok(Object.isFrozen(ROADMAP_MAKE_GITHUB_PERMISSIONS));
	// The maker's one mint in start.mjs takes exactly these, for the item's own repository.
	const src = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	const maker = src.slice(src.indexOf("const forgeWriteRequest = async"), src.indexOf("const makeItemNow = async"));
	assert.match(maker, /async \(kind, repo, permissions = ROADMAP_MAKE_GITHUB_PERMISSIONS\)/);
	assert.match(maker, /auth\.mintToken\(\{ kind, repo, permissions: \{ \.\.\.permissions \} \}\)/);
	// Two callers ask for more: what a person ended by closing it (issue #1568), which may also write its pull request, and taking a merge out of
	// the default branch (issue #1581), whose permissions are main-check-forges.mjs's own closed set.
	assert.deepEqual([...src.matchAll(/forgeWriteRequest\(kind, repo, (\w+)\)/g)].map((m) => m[1]), ["CLOSE_GITHUB_PERMISSIONS", "permissions"]);
	assert.deepEqual({ ...TAKE_OUT_GITHUB_PERMISSIONS }, { contents: "write", pull_requests: "write", metadata: "read" });
	assert.equal((maker.match(/mintToken\(/g) ?? []).length, 2, "one mint for GitHub, one for the other forges' tokens");
});
