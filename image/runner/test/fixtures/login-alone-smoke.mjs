/**
 * Offline proof of the `loginAlone` capability (issue #1840): a job that asks a model with no pi session runs on a login.
 *
 *   ChatGPT     a look at the goals over the runner itself, on a sign-in and no key: one call, with the sign-in's token, and a signed answer
 *   Claude      a stand-in for the reviewed package, loaded alone: its provider is the one that answers, a session or not, and until it is
 *               opened the same call is refused
 *   nothing else   a package that registers nothing, and one that is not under the overlay's packages, end the job before a call
 *
 * The real packages are not in the image, so the repository's own tests load those (login-alone.integration.test.mjs). Run directly, as the image's
 * conformance script does, with no network, no key and nothing to spend.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as pi from "@earendil-works/pi-coding-agent";
import { installSubscriptionRegistrationGuard } from "../../src/community-auth-adapter.mjs";
import { openLoginsAlone } from "../../src/login-alone.mjs";
import { createJobModelRuntime, loadPiAuthStorage } from "../../src/model-runtime.mjs";
import { goalsDraftJob } from "./goals-draft-smoke.mjs";

export const ADAPTER = "pi-anthropic-oauth@0.3.11";
/** One login's snapshot as the worker hands it over, on no paid extra usage. `over` its provider, adapter, root and digest. */
export const loginEntry = (over) => { const at = Date.now(); return { connectionId: "fixture", generation: 1, expiresAt: at + 7_200_000, deadlineAt: at + 1_800_000, notional: true, ...over }; };
/** What a job on a ChatGPT login is started with: the sign-in, and no key of the API. */
export const CHATGPT = Object.freeze({ provider: "openai", model: "gpt-4.1", token: "fixture.oauth.access", env: () => ({ PI_SUBSCRIPTION_AUTH: JSON.stringify([loginEntry({ provider: "openai", adapter: "openai-chatgpt" })]), OPENAI_API_KEY: "fixture.oauth.access", ANTHROPIC_API_KEY: "", GEMINI_API_KEY: "" }) });
/** The same on a Google AI Ultra login, whose sign-in has an environment name of its own. */
export const GOOGLE = Object.freeze({ provider: "google-ai-ultra", model: "gemini-4-hydrogen", token: "ya29.fixture-not-a-token", env: () => ({ PI_SUBSCRIPTION_AUTH: JSON.stringify([loginEntry({ provider: "google-ai-ultra", adapter: "google-ai-ultra" })]), PI_DISPATCH_GOOGLE_AI_ULTRA_TOKEN: "ya29.fixture-not-a-token" }) });

/** A package that registers the provider as the approved adapter does, or (`marker` null) one that registers nothing. */
function standIn(dir, { marker = ADAPTER } = {}) {
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "stand-in", version: "1.0.0", type: "module", pi: { extensions: ["./index.js"] } }));
	writeFileSync(join(dir, "index.js"), marker === null ? "export default function () {}\n" : `export default function (pi) {
	const streamSimple = (...args) => globalThis.STAND_IN(...args);
	Object.defineProperty(streamSimple, Symbol.for("pi-dispatch.subscription-adapter"), { value: ${JSON.stringify(marker)} });
	pi.registerProvider("anthropic", { api: "anthropic-messages", streamSimple });
}
`);
	return dir;
}

export async function verifyLoginAlone({ ownProcesses = false } = {}) {
	const base = realpathSync(mkdtempSync(join(tmpdir(), "login-alone-smoke-")));
	const asked = [];
	try {
		const job = await goalsDraftJob({ root: join(base, "a"), provider: CHATGPT.provider, model: CHATGPT.model, env: CHATGPT.env(), ownProcesses });
		assert.deepEqual([job.code, job.signed, job.requests.map((r) => [r.api, r.bearer, r.tools])], [0, true, [["openai", CHATGPT.token, 0]]], job.out);
		assert.ok(job.draft.changes.length > 0 && job.line.answerDraftDigest === job.digest && job.line.loaded.at === "none" && job.line.tokens.calls === 1 && job.line.tokens.costNotional > 0, JSON.stringify(job.line));

		globalThis.STAND_IN = (model, context) => {
			asked.push({ model: model.id, rules: JSON.stringify(context).includes("THE-RULES") });
			const message = { role: "assistant", content: [{ type: "text", text: "ok" }], api: model.api, provider: model.provider, model: model.id, usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "stop", timestamp: Date.now() };
			return { result: async () => message, async *[Symbol.asyncIterator]() { yield { type: "done", reason: "stop", message }; } };
		};
		const agentDir = join(base, "agent");
		// What pi finds by itself, in the job's own agent folder: it must not load beside the login's package.
		mkdirSync(join(agentDir, "extensions"), { recursive: true });
		writeFileSync(join(agentDir, "extensions", "found.js"), "globalThis.FOUND_BY_PI = true; export default function () {}\n");
		const globalPiDir = join(base, "global");
		const attempt = async (root, more = {}) => {
			const entries = [loginEntry({ provider: "anthropic", adapter: ADAPTER, root, digest: "a".repeat(64) })];
			const runtime = await createJobModelRuntime({ ModelRuntime: pi.ModelRuntime, AuthStorage: await loadPiAuthStorage(), agentDir, modelsPath: join(agentDir, "models.json"), subscriptionAuth: entries, env: { ANTHROPIC_OAUTH_TOKEN: "sk-ant-oat01-fixture-not-a-token" } });
			const registration = installSubscriptionRegistrationGuard({ ModelRuntime: pi.ModelRuntime, entries });
			const call = () => runtime.completeSimple(runtime.getModel("anthropic", "claude-sonnet-5-5"), { systemPrompt: "THE-RULES", messages: [{ role: "user", content: "hello", timestamp: Date.now() }] }, { maxTokens: 16 });
			const before = await (async () => call())().then((answer) => answer.stopReason, () => "refused");
			let after = null, failed = null;
			try {
				await openLoginsAlone({ entries, runtime, registration, log: () => {}, agentDir, globalPiDir, ...more });
				after = (await call()).stopReason;
			} catch (error) {
				failed = error.message;
			} finally {
				registration.uninstall();
			}
			return { before, after, failed };
		};
		assert.deepEqual(await attempt(standIn(join(globalPiDir, "packages/stand-in"))), { before: "refused", after: "stop", failed: null });
		assert.deepEqual(asked, [{ model: "claude-sonnet-5-5", rules: true }], "only the opened login's own package was asked, once");
		assert.equal(globalThis.FOUND_BY_PI, undefined, "nothing that pi finds by itself was loaded");
		// And a loader that brings something else all the same ends the job before its call.
		class Finds extends pi.DefaultResourceLoader { getExtensions() { const got = super.getExtensions(); return { ...got, extensions: [...got.extensions, { ...got.extensions[0], path: join(agentDir, "extensions", "found.js") }] }; } }
		const beside = await attempt(join(globalPiDir, "packages/stand-in"), { Loader: Finds });
		assert.deepEqual([beside.before, beside.after], ["refused", null]);
		assert.match(beside.failed, /something else than the selected subscription adapter loaded/);
		assert.equal(asked.length, 1, "and nothing was asked");
		for (const [root, why] of [[standIn(join(globalPiDir, "packages/says-nothing"), { marker: null }), /conflicts with its approved adapter/], [standIn(join(globalPiDir, "packages/another"), { marker: "another" }), /conflicts with its approved adapter/], [standIn(join(base, "elsewhere")), /did not load/], [join(globalPiDir, "packages/not-there"), /did not load/]]) {
			const got = await attempt(root);
			assert.ok(got.before === "refused" && got.after === null && why.test(got.failed), `${root}: ${JSON.stringify(got)}`);
		}
		assert.equal(asked.length, 1, "and none of those was asked anything");
	} finally {
		delete globalThis.STAND_IN;
		rmSync(base, { recursive: true, force: true });
	}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	await verifyLoginAlone();
	process.stdout.write("login alone capability holds\n");
}
