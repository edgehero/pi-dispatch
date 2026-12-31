// Issue #1792: what people said on an item, for the story on its task's page (item-said.mjs, INT-WORK-SAID).
import assert from "node:assert/strict";
import { test } from "node:test";
import { answerTrailComment } from "../src/console-answer.mjs";
import { commentOf } from "../src/forge-comments.mjs";
import { ITEM_SAID_AGAIN_MS, ITEM_SAID_MAX, ITEM_SAID_REPLIES, firstWordsOf, itemSaidOf, makeItemSaid, repliesOf } from "../src/item-said.mjs";
import * as forgejo from "../src/merge-gate-forgejo-reads.mjs";
import * as gitlab from "../src/merge-gate-gitlab-reads.mjs";
import * as github from "../src/merge-gate-reads.mjs";
import { emptyWorkRecord } from "../src/work-record.mjs";
import { lookAt } from "../src/pr-look.mjs";
import { STATUS_OUTCOMES } from "../src/status-comment.mjs";
import { WORK_KEPT_MS } from "../src/retention.mjs";

const ITEM = "github:acme/api#184";
const T = Date.parse("2026-12-01T10:00:00Z");
const iso = (minutes) => new Date(T + minutes * 60_000).toISOString();

/** A Valkey of one kind of key, with what was written and how long it is kept. */
function fakeRedis() {
	const held = new Map();
	return {
		held,
		get: async (key) => held.get(key)?.value ?? null,
		set: async (key, value, _px, ttl) => void held.set(key, { value, ttl }),
		pexpire: async (key, ttl) => (held.has(key) ? ((held.get(key).ttl = ttl), 1) : 0),
	};
}

test("the first sentence of a text: markdown, code, quotes, headings and form noise taken off, and cut at a length", () => {
	for (const [raw, said] of [
		["Should the limit be per key or per account? I think key.", "Should the limit be per key or per account?"],
		["### What happened\n\n_No response_\n\n### Wanted\n\nPer **account**, please: see [the docs](https://x.test/a). Our team shares keys.", "Per account, please: see the docs."],
		["> what you said\n\nyes, `src/limits/rate_me.ts` it is", "yes, src/limits/rate_me.ts it is"],
		["```js\ncode here.\n```\nThen version v1.2 is fine. Next", "Then version v1.2 is fine."],
		["first line\ngoes on here. And more", "first line goes on here."],
		["- [ ] do this\n\nLater", "do this"],
		["<!-- a form's note --> Hello", "Hello"],
		["- # Title\n\nThe words", "The words"],
		["**1.** Do the thing. Then", "1. Do the thing."],
		["1. Do the thing. Then", "Do the thing."],
		["snake_case and 2*3*4 stay", "snake_case and 2*3*4 stay"],
		["~~~\ncode\n```\nmore\n~~~\nAfter it.", "After it."],
		["````\ncode\n```\nmore\n````\nAfter it.", "After it."],
		["```inline``` words. Then", "inline words."],
		["- | a | b |\n\nUnder it.", "Under it."],
		["- - # A heading\n\nUnder it.", "Under it."],
	]) assert.equal(firstWordsOf(raw), said, raw);
	for (const raw of ["", "   ", "![a picture](x.png)", "```\nonly code\n```", "```\nnever closed\nmore", "> only a quote", "---", null, 7, undefined]) assert.equal(firstWordsOf(raw), null, String(raw));
	for (const line of ["*".repeat(16_000), "[".repeat(16_000), "<a ".repeat(5_000), "`_~".repeat(5_000), "![".repeat(8_000), "`".repeat(16_384), "~".repeat(16_384), "- ".repeat(8_000), `${"a.".repeat(999)}\n`.repeat(9), "a plain line that has no end to it\n".repeat(400), `${"x. ".repeat(400)}\n`.repeat(12), `a.${" ".repeat(1_900)}\n`.repeat(8)]) {
		// The quickest of up to five: a machine with much to do is late once, a pattern that goes back over its text each time.
		let ms = Infinity;
		for (let i = 0; i < 5 && ms >= 60; i++) {
			const from = performance.now();
			firstWordsOf(line);
			ms = Math.min(ms, performance.now() - from);
		}
		assert.ok(ms < 60, `${line.slice(0, 3)} takes too long: ${ms} ms`);
	}
	const long = firstWordsOf("word ".repeat(200));
	assert.equal([...long].length <= ITEM_SAID_MAX, true);
	assert.match(long, /…$/);
	const key = `ghp_${"aB3dE5fG7h".repeat(4)}`;
	assert.equal((firstWordsOf(`<!--${"x".repeat(16_384 - 24)}--> ${key} here`) ?? "").includes("ghp_"), false, "a value over the end of what is looked at is out whole");
	assert.equal(firstWordsOf(long), long, "what is kept reads the same when it is read again");
});

test("a value the redactor takes out is out before anything is cut, also where markdown split it", () => {
	const token = `ghp_${"aB3dE5fG7h".repeat(4)}`;
	const at = "x".repeat(ITEM_SAID_MAX - 10);
	for (const raw of [`${at} ${token} and more`, `my **${token}** leaked`, `[${token}](https://x.test)`]) {
		const said = firstWordsOf(raw);
		assert.equal(said.includes(token.slice(0, 12)), false, said);
	}
});

test("replies: the newest people wrote, in order, with what pi-dispatch wrote itself left out by its account and its words together", () => {
	const own = Object.values(STATUS_OUTCOMES).flatMap((v) => (typeof v === "string" ? [v] : [])).find((v) => v.includes(" ")) ?? "Over the daily token cap (1/2 tokens). Not run.";
	const comments = [
		commentOf("sam", iso(1), "Per account, please. Our team shares keys.", { by: 7 }),
		commentOf("pi-bot", iso(2), own, { by: 2 }),
		commentOf("pi-bot", iso(3), answerTrailComment("ops", "Per account."), { by: 2 }),
		commentOf("pi-bot", iso(4), "I opened a pull request. It counts by account.", { by: 2 }),
		commentOf("lee", iso(5), own, { by: 9 }),
		commentOf("a b", iso(6), "![shot](x.png)", { by: 10 }),
		commentOf("late", null, "no time", { by: 11 }),
	];
	const got = repliesOf({ comments, older: 0 }, { selfId: 2 });
	assert.deepEqual(got.replies.map((r) => [r.by, r.at]), [["sam", T + 60_000], ["pi-bot", T + 240_000], ["lee", T + 300_000], [null, T + 360_000]], "the same words from somebody else are theirs");
	assert.deepEqual([got.replies[0].say, got.replies[3].say, got.more], ["Per account, please.", null, 0], "a picture alone is a reply with no words");
	const many = Array.from({ length: 12 }, (_, i) => commentOf("sam", iso(i), `Reply ${i}.`, { by: 7 }));
	const cut = repliesOf({ comments: many, older: 30 }, { selfId: 2 });
	assert.deepEqual([cut.replies.length, cut.replies[0].say, cut.more], [ITEM_SAID_REPLIES, "Reply 7.", 37]);
	assert.equal(repliesOf({ comments: many, older: null }).more, null, "a forge that did not say how many is not none");
	assert.equal(repliesOf({ comments, older: 0 }, { selfId: null }).replies.length, ITEM_SAID_REPLIES, "with its own account not known, nothing is taken for its own");
});

test("a look reads the comments once for each change of the item, and a list it could not read is never an empty one", async () => {
	const redis = fakeRedis();
	const asked = [];
	let answer = async () => ({ title: "t", body: "Should it be per key? Yes.", comments: [commentOf("sam", iso(1), "Per account, please.", { by: 7 })], older: 0 });
	let clock = T;
	const said = makeItemSaid({ redis, now: () => clock, read: async (what) => { asked.push([what.kind, what.repo, what.type, what.number]); assert.ok(what.signal instanceof AbortSignal); return answer(); } });
	const look = (seen, etag = null) => said.look({ item: ITEM, kind: "github", repo: "acme/api", type: "issue", number: 184, seen, etag, selfId: 2 });
	assert.equal(await look(null), "none", "nothing is kept yet, so the next look reads it in full");
	assert.equal(await look({ openedAt: T, stamp: "1@5" }), "ok");
	assert.deepEqual(asked, [["github", "acme/api", "issue", 184]]);
	assert.deepEqual(await said.of(ITEM), { stamp: "1@5", etag: null, readAt: T, openedAt: T, say: "Should it be per key?", replies: [{ by: "sam", at: T + 60_000, say: "Per account, please." }], more: 0 });
	assert.equal([...redis.held.values()][0].ttl, WORK_KEPT_MS);
	assert.deepEqual([await look({ openedAt: T, stamp: "1@5" }), await look(null), asked.length], ["ok", "ok", 1], "an item nobody wrote on is not read again");
	answer = async () => { throw Object.assign(new Error("busy"), { status: 502 }); };
	assert.equal(await look({ openedAt: T, stamp: "2@6" }), "none");
	assert.equal((await said.of(ITEM)).stamp, "1@5", "what was known stays until it can be read");
	// A rate limit is a 403 too: in a header, in the quota, or in words alone.
	for (const busy of [{ response: { headers: { "retry-after": "60" } } }, { response: { headers: { "x-ratelimit-remaining": "0" } } }, { message: "You have exceeded a secondary rate limit" }]) {
		answer = async () => { throw Object.assign(new Error(busy.message ?? "no"), { status: 403, ...busy }); };
		assert.equal(await look({ openedAt: T, stamp: "2@6" }), "none");
		assert.equal((await said.of(ITEM)).replies.length, 1, "nobody's reply is lost to it");
	}
	answer = async () => { throw Object.assign(new Error("no"), { status: 403 }); };
	assert.equal(await look({ openedAt: T, stamp: "2@6" }), "ok");
	assert.deepEqual(await said.of(ITEM), { stamp: "2@6", etag: null, readAt: T, openedAt: T, say: "Should it be per key?", replies: null, more: null }, "refused is not no reply");
	assert.equal(await look(null), "ok");
	clock += ITEM_SAID_AGAIN_MS;
	assert.equal(await look(null), "none", "what was refused is asked for again in some hours, though nobody wrote");
	clock -= 2 * ITEM_SAID_AGAIN_MS;
	assert.equal(await look(null), "none", "and what was read on a clock that is ahead");
	clock += ITEM_SAID_AGAIN_MS;
	answer = async () => ({ body: "Should it be per key? Yes.", comments: [commentOf("sam", iso(1), "Per key, then.", { by: 7 })], older: 0 });
	assert.equal(await look({ openedAt: T, stamp: "3@7" }, "e1"), "ok");
	const reads = asked.length;
	assert.equal(await look(null, "e1"), "ok");
	assert.equal(await look(null, "e2"), "none", "the record has an ETag that nothing kept is of: a look stopped halfway, or an older worker made it");
	assert.equal(await look({ openedAt: T, stamp: "3@7" }, "e2"), "ok");
	assert.deepEqual([(await said.of(ITEM)).etag, (await said.of(ITEM)).replies[0].say, asked.length], ["e2", "Per key, then.", reads], "the same item by another ETag costs no read");
	clock += ITEM_SAID_AGAIN_MS;
	answer = async () => ({ body: "Should it be per key? Yes.", comments: [commentOf("sam", iso(1), "Per account after all.", { by: 7 })], older: 0 });
	assert.equal(await look({ openedAt: T, stamp: "3@7" }, "e2"), "ok");
	assert.equal((await said.of(ITEM)).replies[0].say, "Per account after all.", "an edit that leaves no trace on the item is found within hours");
	const held = [...redis.held.values()][0];
	held.ttl = 5;
	assert.deepEqual([await look("unread", null), held.ttl], ["ok", 5], "what the forge does not show any more is not kept longer");
	assert.deepEqual([await said.of("nonsense"), await said.of("local:t-1"), await said.of("github:acme/api#1")], [null, null, null]);
	assert.deepEqual(await makeItemSaid({ redis: { get: async () => { throw Object.assign(new Error("x"), { code: "ECONNRESET" }); } } }).of(ITEM), { error: "ECONNRESET" });
});

test("what stands in the key is judged again as it is read", () => {
	for (const raw of [null, "", "{", "[]", "7", "null", JSON.stringify({ v: 2 })]) assert.equal(itemSaidOf(raw), null, String(raw));
	const got = itemSaidOf(JSON.stringify({ v: 1, stamp: 4, openedAt: "x", say: { a: 1 }, replies: [null, 3, { at: "x" }, { by: "<b>", at: T, say: `a\u202eb` }], more: -1 }));
	assert.deepEqual(got, { stamp: null, etag: null, readAt: null, openedAt: null, say: null, replies: [{ by: null, at: T, say: "ab" }], more: null });
});

test("each measured forge says when an item was opened and what tells that somebody wrote on it; one that counts no comments says nothing", async () => {
	const at = "2026-12-01T10:00:00Z";
	const github1 = await github.itemStateOf({ request: async () => ({ headers: {}, data: { state: "open", title: "x", user: { login: "lee" }, comments: 3, created_at: at, updated_at: iso(5) } }), repo: "acme/api", number: 184 });
	const forgejo1 = await forgejo.itemStateOf({ request: async () => ({ state: "open", title: "x", user: { login: "lee" }, comments: 3, created_at: at, updated_at: iso(5) }), repo: "acme/api", number: 184 });
	const gitlab1 = await gitlab.itemStateOf({ request: async () => ({ state: "opened", title: "x", author: { username: "lee" }, user_notes_count: 3, created_at: at, updated_at: iso(5) }), repo: "acme/api", number: 184 });
	for (const got of [github1, forgejo1, gitlab1]) assert.deepEqual([got.openedBy, got.openedAt, got.said], ["lee", T, `3@${T + 300_000}`]);
	const forge = { kind: "github", reads: async () => ({ request: async () => ({}) }), selfId: () => 2, read: { ...github, findWorkPullRequest: async () => null, itemStateOf: async () => github1 } };
	const record = { ...emptyWorkRecord(ITEM, 1), type: "issue", pr: null };
	assert.deepEqual((await lookAt({ record, forge, at: 5 })).said, { openedAt: T, stamp: `3@${T + 300_000}` });
	assert.equal((await lookAt({ record, forge: { ...forge, read: { ...forge.read, itemStateOf: async () => ({ notModified: true }) } }, at: 5 })).said, null);
	assert.equal((await lookAt({ record, forge: { ...forge, read: { ...forge.read, itemStateOf: async () => null } }, at: 5 })).said, "unread");
	// Work that began on a pull request is that pull request's own words, with its own ETag.
	const pull = { ...emptyWorkRecord(ITEM, 1), type: "pull_request", pr: { number: 184, state: "open", draft: false, head: "a".repeat(40), baseHash: null, ours: true, closedAt: null, movedAt: 1 } };
	const shown = { ...forge, read: { ...forge.read, lookPullRequestOf: async () => null } };
	assert.equal((await lookAt({ record: pull, forge: shown, at: 5 })).said, "unread", "one the forge does not show renews nothing");
	assert.equal(JSON.stringify((await lookAt({ record, forge, at: 5 })).facts).includes("lee"), false, "and none of it is a fact of the record");
});
