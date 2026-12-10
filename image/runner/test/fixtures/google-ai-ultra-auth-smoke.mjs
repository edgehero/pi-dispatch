/**
 * Offline proof of the `googleAiUltraAuth` capability (issue #1397) against the image's pinned runtime: the job's
 * ModelRuntime as run-job.mjs builds it (createJobModelRuntime over pi's in-memory AuthStorage), the request wrapper,
 * the registration guard and the credential drop reader, with Google's endpoints answered by a stub fetch. No network.
 *
 *   - A plan call carries exactly one `Authorization` header, `Bearer <the access token from the environment>`, and no
 *     other header or the body holds the token or the store's stand-in. The token leaves the environment once read, so
 *     no tool or child the job starts inherits it.
 *   - A caller's own `Authorization` is refused before anything is sent.
 *   - A drop row renews the token, and the next call carries the new one.
 *   - At the lease's deadline no call is made, and nothing ever reaches Google's token endpoint: pi never renews the
 *     stand-in, and a job's own auth.json entry for the plan is dropped.
 */
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { installSubscriptionRegistrationGuard, verifySubscriptionAuthEntries } from "../../src/community-auth-adapter.mjs";
import { createCredentialRefresher, parseCredentialDrop } from "../../src/credential-refresh.mjs";
import { createJobModelRuntime, loadPiAuthStorage } from "../../src/model-runtime.mjs";
import { SUBSCRIPTION_STORE_KEY, installSubscriptionCredentials } from "../../src/subscription-credentials.mjs";
import { subscriptionRoute } from "../../src/subscription-routes.mjs";

const PROVIDER = "google-ai-ultra";
const MODEL = "gemini-4-hydrogen";
const ENDPOINT = `${subscriptionRoute(PROVIDER).baseUrl}/interactions:createPerUserQuota`;

/** One complete interaction in Google's event stream: a text step that says "ok", then `interaction.completed`. */
export const GOOGLE_INTERACTION_SSE = [
	{ event_type: "step.start", index: 0, step: { type: "model_output" } },
	{ event_type: "step.delta", index: 0, delta: { type: "text", text: "ok" } },
	{ event_type: "step.stop", index: 0 },
	{ event_type: "interaction.completed", interaction: { id: "interaction-proof", status: "completed", usage: { total_input_tokens: 5, total_output_tokens: 1, total_tokens: 6 } } },
].map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") + "data: [DONE]\n\n";

/**
 * A stub of Google's endpoints: the plan's interactions endpoint answers one complete interaction; anything else (the
 * token endpoint above all) is counted and answered 500. Every request's url, headers and body are kept.
 */
export function googleStub() {
	const calls = [];
	const fetch = async (input, init = {}) => {
		const url = String(input?.url ?? input);
		const headers = Object.fromEntries(new Headers(init.headers ?? {}).entries());
		calls.push({ url, headers, body: typeof init.body === "string" ? init.body : "" });
		if (url !== ENDPOINT) return new Response("{}", { status: 500 });
		return new Response(GOOGLE_INTERACTION_SSE, { status: 200, headers: { "content-type": "text/event-stream" } });
	};
	return { calls, fetch, interactions: () => calls.filter((call) => call.url === ENDPOINT), elsewhere: () => calls.filter((call) => call.url !== ENDPOINT) };
}

/** The one bearer a call carried, after checking it is the only credential and nothing else holds `secrets`. */
export function soleBearer(call, secrets) {
	const auth = Object.entries(call.headers).filter(([name]) => name.toLowerCase() === "authorization");
	assert.equal(auth.length, 1, "exactly one Authorization header");
	for (const name of ["x-goog-api-key", "x-goog-user-project", "x-api-key", "api-key"]) assert.equal(call.headers[name], undefined, `no ${name}`);
	for (const [name, value] of Object.entries(call.headers)) {
		if (name.toLowerCase() === "authorization") continue;
		for (const secret of secrets) assert.ok(!value.includes(secret), `header ${name} holds no secret`);
	}
	for (const secret of secrets) assert.ok(!call.body.includes(secret), "the body holds no secret");
	assert.ok(!auth[0][1].includes(SUBSCRIPTION_STORE_KEY), "never the store's stand-in");
	const match = /^Bearer (\S+)$/.exec(auth[0][1]);
	assert.ok(match, "a plain bearer");
	return match[1];
}

const context = () => ({ messages: [{ role: "user", content: "Reply with the single word ok.", timestamp: 0 }] });

export async function verifyGoogleAiUltraAuth() {
	const minute = 60_000;
	const issued = 1_800_000_000_000;
	let at = issued;
	const now = () => at;
	const entries = [{ provider: PROVIDER, connectionId: "ultra-proof", adapter: PROVIDER, generation: 1, expiresAt: issued + 60 * minute, deadlineAt: issued + 30 * minute }];
	verifySubscriptionAuthEntries(entries, { now });
	const original = "ya29.synthetic-original-access-0001";
	const env = { [subscriptionRoute(PROVIDER).env]: original };
	const stub = googleStub();
	const realFetch = globalThis.fetch;
	globalThis.fetch = stub.fetch;
	let guard = null;
	let registration = null;
	try {
		// The job's auth.json holds a sign-in of its own for the plan, expired, so pi would renew it at once: it is dropped.
		const jobAuth = JSON.stringify({ [PROVIDER]: { type: "oauth", access: "ya29.job-written-access", refresh: "1//job-written-refresh", expires: 0 } });
		const runtime = await createJobModelRuntime({ ModelRuntime, AuthStorage: await loadPiAuthStorage(), agentDir: "/nonexistent-agent-dir", modelsPath: null, readFile: () => jobAuth, subscriptionAuth: entries, env });
		guard = installSubscriptionCredentials({ ModelRuntime, entries, env, now });
		assert.equal(Object.hasOwn(env, subscriptionRoute(PROVIDER).env), false, "read once, then out of the environment a tool inherits");
		registration = installSubscriptionRegistrationGuard({ ModelRuntime, entries });
		registration.seal(runtime);
		assert.equal(runtime.hasConfiguredAuth(PROVIDER), true, "pi counts the plan signed in, on the stand-in");
		const model = runtime.getModels(PROVIDER).find((row) => row.id === MODEL);
		assert.ok(model, `the pinned catalog holds ${PROVIDER}/${MODEL}`);

		const first = await runtime.complete(model, context(), {});
		assert.equal(first.stopReason, "stop", first.errorMessage);
		assert.equal(first.content.map((block) => block.text ?? "").join(""), "ok");
		assert.equal(stub.interactions().length, 1);
		assert.equal(soleBearer(stub.interactions()[0], [original]), original, "the bearer is the access token the job was handed");

		// A caller's own Authorization is an override, refused before anything is sent.
		await assert.rejects(runtime.prepareRequest(model, { headers: { Authorization: "Bearer caller-chosen" } }), /auth-request-override/);
		const refused = await runtime.complete(model, context(), { headers: { authorization: "Bearer caller-chosen" } });
		assert.equal(refused.stopReason, "error");
		assert.equal(stub.interactions().length, 1, "nothing sent for an overridden call");

		// A renewal through the drop: the next call carries the new token, past the first lease's deadline.
		const renewed = { provider: PROVIDER, connectionId: "ultra-proof", generation: 2, expiresAt: issued + 90 * minute, deadlineAt: issued + 45 * minute, token: "ya29.synthetic-renewed-access-0002" };
		const drop = parseCredentialDrop(JSON.stringify({ v: 1, seq: 1, forge: null, subscriptions: [renewed] }));
		assert.ok(drop, "the drop parses");
		const reader = createCredentialRefresher({ read: () => drop, env, subscriptions: guard });
		assert.equal(reader.apply(), true);
		assert.equal(Object.hasOwn(env, subscriptionRoute(PROVIDER).env), false, "the renewal reaches the next call alone, never a tool's environment");
		at = issued + 40 * minute;
		const second = await runtime.complete(model, context(), {});
		assert.equal(second.stopReason, "stop", second.errorMessage);
		assert.equal(stub.interactions().length, 2);
		assert.equal(soleBearer(stub.interactions()[1], [original, renewed.token]), renewed.token, "the renewed token, never the first");

		// At the renewed deadline: no call is made.
		at = renewed.deadlineAt;
		await assert.rejects(runtime.prepareRequest(model, {}), /auth-request-override/);
		const late = await runtime.complete(model, context(), {});
		assert.equal(late.stopReason, "error");
		assert.equal(stub.interactions().length, 2, "no call past the deadline");
		assert.deepEqual(stub.elsewhere(), [], "nothing reached Google's token endpoint or anywhere else");
		return { interactions: stub.interactions().length, elsewhere: stub.elsewhere().length };
	} finally {
		globalThis.fetch = realFetch;
		guard?.uninstall();
		registration?.uninstall();
	}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	await verifyGoogleAiUltraAuth();
	console.log("GOOGLE-AI-ULTRA-AUTH-VERIFIED");
}
