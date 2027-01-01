import assert from "node:assert/strict";
import { chmodSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { AGENT_KEEPS } from "../src/agent-apart.mjs";
import { askSignIn, askUse, signInText } from "../src/agent-ask.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Where the real program keeps it, measured with 1.6.7 (issue #1871). It says that nobody is signed in where the empty file is not there.
const TOKEN = ".gemini/antigravity-cli/antigravity-oauth-token-unified", BESIDE = `${TOKEN}-session`, SETTINGS = ".gemini/antigravity-cli/settings.json";
/** A program that plays the agent: `body` is a shell script, its own folder in $HOME. */
const place = (body) => { const base = tempDir("ask-"), bin = join(base, "agy"); writeFileSync(bin, `#!/bin/sh\necho "$*" >> "${base}/args"\nenv | cut -d= -f1 | sort > "${base}/env"\n${body}\n`); chmodSync(bin, 0o755); return { agent: "antigravity", base, bin, open: () => null, args: () => readFileSync(join(base, "args"), "utf8").trim().split("\n") }; };
const left = ({ base }) => readdirSync(base).filter((name) => name.startsWith("ask-"));

test("its limits are asked of the program itself, with the sign-in it was handed and paid credits off, and a renewed sign-in comes back (issue #1843)", async () => {
	const at = place(`cp "$HOME/${SETTINGS}" "$(dirname "$0")/settings"; [ "$1" = login ] && { [ -f "$HOME/${BESIDE}" ] && [ ! -s "$HOME/${BESIDE}" ] && grep -q OLD "$HOME/${TOKEN}" && exit 0; echo "Error: not signed in" >&2; exit 1; }; echo '{"status":"SUCCESS"}'; echo '{"token":"NEW"}' > "$HOME/${TOKEN}"`);
	process.env.ASK_SECRET = "x";
	try { assert.deepEqual(await askUse({ ...at, signIn: '{"token":"OLD"}' }), { signedIn: true, usage: { status: "SUCCESS" }, signIn: '{"token":"NEW"}\n' }); } finally { delete process.env.ASK_SECRET; }
	assert.deepEqual(at.args(), ["login --status", "usage --json"]);
	assert.equal(JSON.parse(readFileSync(join(at.base, "settings"), "utf8")).useG1Credits, false);
	assert.ok(!readFileSync(join(at.base, "env"), "utf8").includes("ASK_SECRET"));
	assert.deepEqual(left(at), []);
});

test("one that is signed out is asked nothing more, and one that does not answer is not known (issue #1843)", async () => {
	const out = place("echo \"Error: not signed in (saved credentials are expired or revoked); run 'agy login' to sign in\" >&2; exit 1");
	assert.deepEqual(await askUse({ ...out, signIn: "{}" }), { signedIn: false, usage: null, signIn: null });
	assert.deepEqual(out.args(), ["login --status"]);
	// Google was away, seen with 1.6.7: that says nothing of the sign-in, which nobody has to make again.
	assert.equal((await askUse({ ...place("echo \"Error: could not verify saved credentials: oauth2: cannot fetch token: 503 Service Unavailable\" >&2; exit 1"), signIn: '{"a":1}' })).signedIn, null);
	assert.deepEqual((await askUse({ ...place("exit 7"), signIn: '{"a":1}' })).signedIn, null);
	assert.deepEqual((await askUse({ ...place("sleep 20"), signIn: '{"a":1}', timeoutMs: 200 })).signedIn, null);
	assert.deepEqual(await askUse({ ...place('[ "$1" = login ] && exit 0; echo no-json'), signIn: '{"a":1}' }), { signedIn: true, usage: null, signIn: '{"a":1}' });
});

test("a sign-in shows its address, takes the code a person types, and answers with what the program kept (issue #1843)", async () => {
	const at = place(`echo "Open https://example.test/"; read code; [ "$code" = right ] || { echo "that code is wrong" >&2; exit 1; }; echo "1. Ultra, which plan?"; read plan; [ "$plan" = 1 ] || exit 1; echo '{"token":"FRESH"}' > "$HOME/${TOKEN}"; : > "$HOME/${BESIDE}"`);
	const sign = async (code) => { const input = new PassThrough(), said = []; const got = askSignIn({ ...at, input, say: (text) => { said.push(text); if (text.includes("Open")) input.write(`${code}\n`); if (text.includes("which plan")) input.write("1\n"); } }); return { got: await got, said: said.join("") }; };
	assert.deepEqual(await sign("right"), { got: { signIn: '{"token":"FRESH"}\n', elsewhere: false }, said: "Open https://example.test/\n1. Ultra, which plan?\n" });
	assert.deepEqual(await sign("wrong"), { got: { signIn: null, elsewhere: false }, said: "Open https://example.test/\nthat code is wrong\n" });
	// One that ended well and kept it under another name, as 1.6.7 did for the file this looked for before: that is said, for Google counts the person as signed in.
	const moved = place('echo \'{"token":"FRESH"}\' > "$HOME/.gemini/antigravity-cli/antigravity-oauth-token"');
	assert.deepEqual(await askSignIn({ ...moved, input: new PassThrough(), say: () => {} }), { signIn: null, elsewhere: true });
	assert.deepEqual(left(moved), []);
	assert.deepEqual(at.args(), ["login --no-browser", "login --no-browser"]);
	assert.deepEqual(left(at), []);
	const leave = new AbortController();
	const waits = askSignIn({ ...place("exec sleep 30"), input: new PassThrough(), say: () => {}, signal: leave.signal });
	setTimeout(() => leave.abort(), 100);
	assert.deepEqual(await waits, { signIn: null, elsewhere: false });
});

test("only a whole sign-in is one, and nothing is asked where somebody else may write above the folder (issue #1843)", async () => {
	for (const text of ["", "{", "[]", "{}", "null", '"x"', `{"a":"${"x".repeat(70_000)}"}`]) assert.equal(signInText(text), null, text.slice(0, 10));
	assert.equal(signInText('{"a":1}'), '{"a":1}');
	await assert.rejects(askUse({ ...place("exit 0"), signIn: '{"a":1}', open: () => "/tmp" }), { code: "agent-apart-open" });
	assert.equal(AGENT_KEEPS.antigravity.settings.useG1Credits, false);
	// As anybody else than the agent's own user it does nothing.
	const here = spawnSync(process.execPath, [fileURLToPath(new URL("../agent-ask.mjs", import.meta.url)), "antigravity", "use"], { input: "{}" });
	assert.deepEqual([here.status, String(here.stderr)], [2, "the agent is asked as its own user alone\n"]);
});
