/**
 * Issue #1840: every job that asks a model with no pi session runs on a login, over the real runner. ChatGPT and Google AI Ultra need no package; a Claude login needs its
 * reviewed one, which is staged here from the repository's own copy of it and loaded alone. Every request is answered in the process (fixtures/
 * draft-provider.mjs), with a made-up token: no provider, no key, no network.
 *
 * Gated like loaded.integration.test.mjs: a skip is NOT a pass, and CI sets PI_DISPATCH_REQUIRE_LOADER_TESTS=1.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { tempDir } from "./helpers/temp-dir.mjs";

let smoke, drafts, importError;
try {
	smoke = await import("./fixtures/login-alone-smoke.mjs");
	drafts = await Promise.all(["task", "fix", "parts", "goals", "plan", "steps"].map(async (kind) => [kind, await import(`./fixtures/${kind}-draft-smoke.mjs`)]));
} catch (error) {
	importError = error;
}
if (!smoke && process.env.PI_DISPATCH_REQUIRE_LOADER_TESTS === "1") throw new Error(`the login proof is REQUIRED here but pi could not be imported.\n${importError}`);
const skip = smoke ? false : `pi not installed (node ${process.version}); CI runs these`;

const CLAUDE_TOKEN = "sk-ant-oat01-fixture-not-a-token";
const PACKAGE = "/opt/pi-global/packages/pi-anthropic-auth";
/** The reviewed Claude package in `root`, staged and approved as `import-pi` leaves it, and another staged package beside it that must never load. */
async function claudeLogin(root) {
	const { prepareCommunityAuthAdapter } = await import("../src/community-auth-patches.mjs");
	const dir = join(root, PACKAGE);
	mkdirSync(dir, { recursive: true });
	execFileSync("tar", ["-xzf", fileURLToPath(new URL("../../../worker/test/fixtures/community-auth/gotgenes-pi-anthropic-auth-3.4.3.tar.gz", import.meta.url)), "--strip-components=1", "-C", dir]);
	const { digest } = prepareCommunityAuthAdapter({ adapter: "@gotgenes/pi-anthropic-auth@3.4.3", root: dir });
	for (const [folder, words] of [["opt/pi-global/packages/other", "OTHER-PACKAGE-EXECUTED"], ["opt/pi-global/extensions/overlay", "OVERLAY-EXTENSION-EXECUTED"]]) {
		mkdirSync(join(root, folder), { recursive: true });
		writeFileSync(join(root, folder, "package.json"), JSON.stringify({ name: words.toLowerCase(), version: "1.0.0", type: "module", pi: { extensions: ["./index.js"] } }));
		writeFileSync(join(root, folder, "index.js"), `console.log("${words}"); export default function () {}\n`);
	}
	return { provider: "anthropic", model: "claude-sonnet-5-5", token: CLAUDE_TOKEN, digest, env: (over = {}) => ({ PI_SUBSCRIPTION_AUTH: JSON.stringify([smoke.loginEntry({ provider: "anthropic", adapter: "@gotgenes/pi-anthropic-auth@3.4.3", root: PACKAGE, digest, ...over })]), PI_PACKAGES: PACKAGE, ANTHROPIC_OAUTH_TOKEN: CLAUDE_TOKEN, ANTHROPIC_API_KEY: "", OPENAI_API_KEY: "", GEMINI_API_KEY: "" }) };
}
const LOGINS = [["ChatGPT", async () => smoke.CHATGPT], ["Google AI Ultra", async () => smoke.GOOGLE], ["Claude", claudeLogin]];
/** What every such job must hold, whatever it wrote: the login's own token on each call, nothing else loaded, and its spend counted as the plan's. */
function heldTo(job, login, said) {
	assert.ok(job.requests.length > 0, said);
	for (const request of job.requests) {
		assert.equal(request.bearer, login.token, said);
		assert.equal(request.tools, 0, "and no tool offered");
		if (login.provider === "anthropic") assert.ok(request.agent.startsWith("claude-cli/") && request.system.startsWith("x-anthropic-billing-header"), "in the reviewed package's own shape, as a session's call is");
	}
	assert.ok(!/EXECUTED/.test(job.out), "no other package, no extension of the overlay and nothing of the repository");
	assert.equal(job.line.loaded.at, "none");
	assert.deepEqual([job.line.tokens.calls, job.line.tokens.modelRefused, job.line.tokens.costRefused, job.line.tokens.childProcesses], [job.requests.length, 0, 0, 0], said);
	assert.ok(job.line.tokens.costNotional > 0 && job.line.tokens.costChargedMicros === 0, "counted at its list price and charged to nobody");
}

test("the image's proof: a look on a ChatGPT login, and a login's package that loads alone", { skip, timeout: 120_000 }, async () => {
	await smoke.verifyLoginAlone({ ownProcesses: true });
	const docker = readFileSync(new URL("../../Dockerfile", import.meta.url), "utf8");
	const script = readFileSync(new URL("../../verify-image.sh", import.meta.url), "utf8");
	assert.match(docker, /LABEL dev\.pi-dispatch\.capabilities="[^"\n]*\bloginAlone\b/);
	assert.match(script, /\n\t\t\tloginAlone\)[\s\S]*?--network none[\s\S]*?login-alone-smoke\.mjs[\s\S]*?'\^login alone capability holds\$'/);
});

for (const [name, loginOf] of LOGINS) {
	test(`every draft and look is written on a ${name} login, by that login alone (issue #1840)`, { skip, timeout: 240_000 }, async () => {
		for (const [kind, module] of drafts) {
			const root = tempDir(`login-alone-${kind}-`);
			const login = await loginOf(root);
			const run = kind === "task" ? module.draftJob : module[`${kind}DraftJob`];
			const job = await run({ root, ownProcesses: true, provider: login.provider, model: login.model, env: login.env() });
			assert.deepEqual([job.code, job.signed, job.draft !== null, job.line.answerDraftDigest], [0, true, true, job.digest], `${kind}: ${job.out}`);
			heldTo(job, login, `${kind}: ${job.out}`);
		}
	});

	test(`a pool check and a council's votes run on a ${name} login (issue #1840)`, { skip, timeout: 120_000 }, async () => {
		const { INPUT } = await import("./fixtures/council-smoke.mjs");
		const vote = JSON.stringify({ choice: "per-key", sure: "likely", enough: true, flagged: false, reason: "The docs say per key." });
		for (const [mode, inputOf] of [
			["model-pool-check", (model) => ({ version: 1, model })],
			["council", (model) => ({ ...INPUT, look: false, rounds: 1, decisionModel: null, asks: null, members: INPUT.members.map((member) => ({ ...member, model })) })],
		]) {
			const root = tempDir(`login-alone-${mode}-`);
			const login = await loginOf(root);
			const { draftJob } = await import("./fixtures/task-draft-smoke.mjs");
			const job = await draftJob({ root, ownProcesses: true, mode, provider: login.provider, model: login.model, input: inputOf({ provider: login.provider, id: login.model }), look: [], answers: [vote], capMicros: 1_000_000, env: login.env() });
			assert.equal(job.code, 0, `${mode}: ${job.out}`);
			heldTo(job, login, `${mode}: ${job.out}`);
		}
	});
}

test("a watch rule's agent runs on a Claude login with that package and no other, and its record names it (issue #1840)", { skip, timeout: 120_000 }, async () => {
	const root = tempDir("login-alone-watch-");
	const login = await claudeLogin(root);
	mkdirSync(join(root, "job"), { recursive: true });
	mkdirSync(join(root, "opt/pi-dispatch"), { recursive: true });
	for (const name of ["HARD_RULES.md", "OUTBOX_PROTOCOL.md", "PORTFOLIO_PROTOCOL.md", "ARTIFACTS_PROTOCOL.md"]) writeFileSync(join(root, "opt/pi-dispatch", name), "GUARDRAILS-SENTINEL\n");
	writeFileSync(join(root, "job/watch.json"), JSON.stringify({ version: 1, mode: "investigate" }));
	const { draftJob } = await import("./fixtures/task-draft-smoke.mjs");
	const job = await draftJob({ root, ownProcesses: true, mode: "unused", provider: login.provider, model: login.model, answers: ["Nothing is wrong."], prompt: "Look at what fired.\n", capMicros: 50_000_000, env: { ...login.env(), PI_GLOBAL_ALLOW_EXTENSIONS: "0" } });
	assert.equal(job.code, 0, job.out);
	assert.deepEqual(job.requests.map((request) => request.bearer), [CLAUDE_TOKEN], job.out);
	assert.ok(!/EXECUTED/.test(job.out), "the other staged package, the overlay's extension and the repository's stayed out");
	assert.equal(job.line.loaded.at, "ready");
	assert.deepEqual(job.line.loaded.packages.map((row) => row[0]), [1], "one package, with the one extension it brought");
});

test("a Claude login whose package is not the approved one, or is not there, ends every such job before a call", { skip, timeout: 120_000 }, async () => {
	const { goalsDraftJob } = await import("./fixtures/goals-draft-smoke.mjs");
	for (const over of [{ digest: "b".repeat(64) }, { root: "/opt/pi-global/packages/not-there" }]) {
		const root = tempDir("login-alone-wrong-");
		const login = await claudeLogin(root);
		const job = await goalsDraftJob({ root, ownProcesses: true, provider: login.provider, model: login.model, env: login.env(over) });
		assert.notEqual(job.code, 0, job.out);
		assert.deepEqual([job.requests, job.draft, existsSync(join(root, "outbox/goals-draft.json"))], [[], null, false], job.out);
	}
});
