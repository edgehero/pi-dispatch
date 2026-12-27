/** Issue #1311: a job's forge tokens end with it (`forge-token-end.mjs`), driven with a stand-in for GitHub's answer. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { FORGE_TOKEN_ENDS, FORGE_TOKEN_REVOKE_MS, makeForgeTokens } from "../src/forge-token-end.mjs";

const gone = { ok: true, status: 204 };

/** Tokens whose revocation `answer(token)` decides, with every one asked about. */
function tokens(answer = () => gone, more = {}) {
	const asked = [];
	const logged = [];
	const it = makeForgeTokens({ revoke: async (token) => (asked.push(token), answer(token)), log: (event, fields) => logged.push([event, fields]), ...more });
	return { it, asked, logged };
}

test("the end revokes the first token and every renewal, once, and says how it went", async () => {
	const { it, asked } = tokens();
	it.hold("first");
	assert.equal(it.word, null, "nothing has ended yet");
	let n = 0;
	const mint = it.renewing(async () => ({ token: `renewed-${++n}`, expiresAt: Date.now() + 3_600_000 }));
	assert.equal((await mint()).token, "renewed-1");
	await mint();
	assert.equal(await it.end(), "revoked");
	assert.deepEqual(asked, ["first", "renewed-1", "renewed-2"]);
	assert.equal(await it.end(), "revoked");
	assert.equal(asked.length, 3, "a second end asks nothing again");
});

test("each word of the record: one failure outweighs the rest, and a revocation outweighs a token GitHub no longer took", async () => {
	const word = async (answers) => {
		const { it, logged } = tokens((token) => answers[token]);
		for (const token of Object.keys(answers)) it.hold(token);
		return [await it.end(), logged];
	};
	assert.deepEqual(await word({ a: { ok: true, status: 401 } }), ["rejected", []]);
	assert.deepEqual(await word({ a: { ok: true, status: 401 }, b: gone }), ["revoked", []]);
	assert.deepEqual(await word({ a: gone, b: { ok: false, status: 503 } }), ["revoke-failed", [["forge_token_revoke_failed", { status: 503 }]]]);
	assert.deepEqual(await word({ a: { ok: false, status: null, why: "unreachable" } }), ["revoke-failed", [["forge_token_revoke_failed", { status: null, reason: "unreachable" }]]]);
	assert.deepEqual(await word({ a: null }), ["not-revocable", []]);
	assert.deepEqual(await word({}), [null, []], "an attempt that was handed no token says nothing");
	assert.deepEqual(FORGE_TOKEN_ENDS, ["revoked", "rejected", "revoke-failed", "not-revocable"]);
});

test("nothing holds up or breaks the end: an answer that never comes is left at its bound, and a throw is a failure", async () => {
	assert.equal(FORGE_TOKEN_REVOKE_MS, 2_000);
	const never = tokens(() => new Promise(() => {}), { boundMs: 20 });
	never.it.hold("a");
	never.it.hold("b");
	const from = performance.now();
	assert.equal(await never.it.end(), "revoke-failed");
	assert.ok(performance.now() - from < 1_000, "all of them at once");
	const throws = tokens(() => { throw new Error("ghs_secret in a message"); });
	throws.it.hold("a");
	assert.equal(await throws.it.end(), "revoke-failed");
	assert.doesNotMatch(JSON.stringify(throws.logged), /ghs_secret/);
});

test("a pause revokes what is held and the job goes on with a new token, which its end revokes", async () => {
	const { it, asked } = tokens();
	it.hold("first");
	await it.release();
	assert.deepEqual(asked, ["first"]);
	await it.renewing(async () => ({ token: "after", expiresAt: Date.now() + 3_600_000 }))();
	assert.equal(await it.end(), "revoked");
	assert.deepEqual(asked, ["first", "after"]);
});

test("a token a slow pause still revokes takes nothing from the one minted meanwhile", async () => {
	let answer;
	const { it, asked } = tokens((token) => (token === "first" ? new Promise((resolve) => (answer = resolve)) : gone));
	it.hold("first");
	const first = it.release();
	it.hold("second");
	const second = it.release();
	await it.renewing(async () => ({ token: "live", expiresAt: Date.now() + 3_600_000 }))();
	answer(gone);
	await Promise.all([first, second]);
	assert.equal(asked.includes("live"), false);
	await it.end();
	assert.equal(asked.at(-1), "live");
});

test("one a pause could not revoke is asked for again at the end", async () => {
	let up = false;
	const { it, asked } = tokens(() => (up ? gone : { ok: false, status: 502 }));
	it.hold("first");
	await it.release();
	up = true;
	assert.equal(await it.end(), "revoked");
	assert.deepEqual(asked, ["first", "first"]);
});

test("a renewal that arrives after the job ended, or after it paused, is revoked at once and never handed on", async () => {
	for (const stop of ["end", "release"]) {
		const { it, asked } = tokens();
		let arrive;
		const late = it.renewing(() => new Promise((resolve) => (arrive = resolve)))();
		await it[stop]();
		arrive({ token: "late", expiresAt: Date.now() + 3_600_000 });
		await assert.rejects(late, /after its job stopped using it/);
		assert.deepEqual(asked, ["late"], stop);
	}
});

test("a renewal that ran out by itself is not asked about, and without a way to revoke nothing is kept or said", async () => {
	let at = 1_000;
	const { it, asked } = tokens(undefined, { now: () => at });
	it.hold("old", 2_000);
	at = 3_000;
	it.hold("new", 9_000);
	assert.equal(await it.end(), "revoked");
	assert.deepEqual(asked, ["new"]);
	const plain = makeForgeTokens();
	plain.hold("a");
	assert.equal(await plain.end(), null);
});
