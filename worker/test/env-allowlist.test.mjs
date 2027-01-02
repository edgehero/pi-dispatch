import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTAINER_ENV_NAMES } from "../src/reserved-env.mjs";
// Static, unlike env-allowlist itself below: forges.mjs imports nothing, so it is available even on a
// box where pi-ai will not load and the rest of this file skips.
import { FORGES, FORGE_KINDS } from "../src/forges.mjs";
import { HOST_AUTH_PROVIDERS, apiKeyVariable } from "../src/provider-key.mjs";

// env-allowlist imports @earendil-works/pi-ai (for findEnvKeys). That needs node >=22.19.0 and
// installed deps, so it skips on a below-floor dev box and runs in CI, where
// PI_DISPATCH_REQUIRE_WORKER_TESTS=1 turns a skip into a hard failure. A skipped security test is
// an unverified one -- the same discipline as the runner's loader tests.
let mod;
let importError;
try {
	mod = await import("../src/env-allowlist.mjs");
} catch (error) {
	importError = error;
}
if (!mod && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") {
	throw new Error(`env-allowlist tests are REQUIRED here but pi-ai could not import.\n${importError}`);
}
const skip = mod ? false : `pi-ai not installed (node ${process.version} < 22.19.0); CI runs these`;
const { buildContainerEnv, piProviders, providerKeyCandidates } = mod ?? {};
// pi itself, for the upstream pins below. Dynamic and guarded like the module above, for its reason: a
// static import would ERROR the whole file on a below-floor box instead of skipping it.
const findEnvKeys = mod ? (await import("@earendil-works/pi-ai/compat")).findEnvKeys : undefined;

// Save, clear and restore a set of variables around a test, so a pin about presence cannot be decided by
// the developer's shell. pi's getProviderEnvValue reads the real process.env for any name the given env
// lacks, so this is the only way an absence assertion means anything here.
function withoutEnv(names) {
	const saved = Object.fromEntries(names.map((n) => [n, Object.hasOwn(process.env, n) ? process.env[n] : undefined]));
	for (const n of names) delete process.env[n];
	return () => {
		for (const [n, v] of Object.entries(saved)) {
			if (v === undefined) delete process.env[n];
			else process.env[n] = v;
		}
	};
}

const HOST = {
	ANTHROPIC_API_KEY: "sk-ant-real",
	OPENAI_API_KEY: "sk-openai-real",
	// The stray host variable no-broad-env-into-container exists to defend against:
	AWS_SECRET_ACCESS_KEY: "must-not-leak",
	HOME: "/root",
	PATH: "/usr/bin",
};

// pi's own `findEnvKeys`, pinned DIRECTLY rather than through a wrapper of ours. It used to be reached
// through an exported `providerKeyVars`, which issue #309 deleted: every caller it ever had was asking it
// the wrong question, and an exported helper that answers a subtly wrong question does not stay uncalled.
// The upstream facts it encoded are still worth pinning at the pin, so they moved here, and they are now
// hermetic, which they were not: `HOST` carries no google key but this machine may export one, so the
// google case read the developer's shell.
test("pi's findEnvKeys filters its list by presence, in precedence order", { skip }, () => {
	// `withoutEnv` around the FIRST assertion too, not only the google case below. HOST deliberately carries
	// no ANTHROPIC_OAUTH_TOKEN, and pi answers absence from the real process.env, so on a developer or CI box
	// that exports one -- the very variable this cluster of issues is about, and one `.env.example` offers by
	// name -- the expectation reads ["ANTHROPIC_OAUTH_TOKEN", "ANTHROPIC_API_KEY"] and the test that pins
	// pi's presence filter becomes the one test in the file decided by the shell.
	// ANTHROPIC_AUTH_TOKEN is controlled too since the pi 0.99.1 bump (issue #509), where it became the first
	// name in anthropic's list: a box exporting it would otherwise decide these assertions the same way.
	const restore = withoutEnv(["ANTHROPIC_OAUTH_TOKEN", "ANTHROPIC_AUTH_TOKEN"]);
	try {
		assert.deepEqual(findEnvKeys("anthropic", HOST), ["ANTHROPIC_API_KEY"]);
		assert.deepEqual(findEnvKeys("openai", HOST), ["OPENAI_API_KEY"]);
		// OAuth outranks API key -- the array order is the precedence.
		assert.deepEqual(findEnvKeys("anthropic", { ...HOST, ANTHROPIC_OAUTH_TOKEN: "oauth" }), ["ANTHROPIC_OAUTH_TOKEN", "ANTHROPIC_API_KEY"]);
		// And the bearer token outranks both (pi 0.99.1).
		assert.deepEqual(findEnvKeys("anthropic", { ...HOST, ANTHROPIC_OAUTH_TOKEN: "oauth", ANTHROPIC_AUTH_TOKEN: "bearer" }), ["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_OAUTH_TOKEN", "ANTHROPIC_API_KEY"]);
	} finally {
		restore();
	}
});

test("pi's findEnvKeys returns ONE undefined for two different facts, which is why we do not use it", { skip }, () => {
	// "no such provider" and "known provider, nothing set" arrive identically. providerKeyCandidates plus
	// piProviders is what tells them apart, and the conflation is the shared root of issues #286 and #309.
	const saved = withoutEnv(["GEMINI_API_KEY"]);
	try {
		assert.equal(findEnvKeys("google", HOST), undefined, "known provider, key not set here");
		assert.equal(findEnvKeys("not-a-provider-pi-has", HOST), undefined, "no such provider");
	} finally {
		saved();
	}
});

// ── providerKeyCandidates / piProviders: pi's own table, recovered (issue #286) ──────────────────

test("providerKeyCandidates recovers pi's OWN list, present or not", { skip }, () => {
	// The list `findEnvKeys` filters, before it filters -- which is what doctor needs to NAME the
	// variable an operator should set. Order is pi's precedence: at the 0.99.1 pin the bearer token first,
	// then the OAuth token, then the API key (issue #509).
	assert.deepEqual(providerKeyCandidates("anthropic"), ["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_OAUTH_TOKEN", "ANTHROPIC_API_KEY"]);
	assert.deepEqual(providerKeyCandidates("openai"), ["OPENAI_API_KEY"]);
	// The drift issue #286 reports: GOOGLE_API_KEY is not a name pi reads for google, or for anything.
	assert.deepEqual(providerKeyCandidates("google"), ["GEMINI_API_KEY"]);
});

test("providerKeyCandidates is hermetic: the real process.env cannot reach it", { skip }, () => {
	// pi's getProviderEnvValue falls back to process.env for any name the injected env lacks, so the
	// difference between these two functions is a TESTED fact and not a comment. If this ever stops
	// holding, every doctor test that injects a fake env is silently reading the developer's shell.
	const before = providerKeyCandidates("anthropic");
	// BOTH anthropic variables are controlled, not just the one being set. A box that exports
	// ANTHROPIC_OAUTH_TOKEN -- any operator with a pi subscription login -- would otherwise make the
	// leak assertion below read ["ANTHROPIC_OAUTH_TOKEN", "ANTHROPIC_API_KEY"], so the test written to
	// prove hermeticity would be the one non-hermetic test in the file.
	const saved = Object.fromEntries(["ANTHROPIC_API_KEY", "ANTHROPIC_OAUTH_TOKEN", "ANTHROPIC_AUTH_TOKEN"].map((n) => [n, Object.hasOwn(process.env, n) ? process.env[n] : undefined]));
	const restore = () => {
		for (const [n, v] of Object.entries(saved)) {
			if (v === undefined) delete process.env[n];
			else process.env[n] = v;
		}
	};
	try {
		delete process.env.ANTHROPIC_OAUTH_TOKEN;
		delete process.env.ANTHROPIC_AUTH_TOKEN;
		process.env.ANTHROPIC_API_KEY = "leaked-from-the-shell";
		assert.deepEqual(providerKeyCandidates("anthropic"), before, "the candidate list ignores the host");
		// The other direction, asserted positively: pi's own findEnvKeys DOES see it, through an env that
		// carries nothing. That is why no presence test in this project may be pi's.
		assert.deepEqual(findEnvKeys("anthropic", {}), ["ANTHROPIC_API_KEY"]);
	} finally {
		restore();
	}
});

test("a provider id that is a prototype key yields no candidate, not a coerced one", { skip }, () => {
	// pi looks providers up in a plain object literal, so these resolve up the prototype chain to a
	// non-string. Doctor prints candidates in its fix line, so an unfiltered one becomes the advice
	// "set [object Object] in .env".
	// Since pi 1.6.0 its own lookup throws on these (it hands the prototype member back and calls .filter on it), so
	// an empty list here also says pi was never asked.
	for (const id of ["__proto__", "constructor", "toString", "hasOwnProperty", "valueOf"]) assert.deepEqual(providerKeyCandidates(id), [], id);
});

test("pi's catalog covers every id findEnvKeys answers for at the 0.99.1 pin, and the question order stays anyway", { skip }, async () => {
	// The pin for the QUESTION ORDER in doctor's provider check: candidates first, catalog second.
	// At 0.80.7 `radius` was purely dynamic -- a real key variable and no catalog entry -- so asking the
	// catalog first would have reported a working configuration as an unknown provider. At the 0.99.1 pin
	// (issue #509) radius is a builtin provider (pi-ai/dist/providers/all.js) and its variable is
	// RADIUS_API_KEY (it was PI_GATEWAY_API_KEY), so the catalog IS now a superset. Pinned in that direction,
	// so the order is known to be defence in depth today rather than load-bearing, and so the day pi adds a
	// key variable for an id with no catalog entry this names it.
	assert.deepEqual(providerKeyCandidates("radius"), ["RADIUS_API_KEY"]);
	assert.equal(piProviders().includes("radius"), true);
	// The ids pi's key table answers for, read off the pinned artifact rather than a list here: the
	// envMap entries plus the two ids answered before it (anthropic, github-copilot).
	const { readFileSync } = await import("node:fs");
	const { dirname, join } = await import("node:path");
	const { fileURLToPath } = await import("node:url");
	const src = readFileSync(join(dirname(fileURLToPath(import.meta.resolve("@earendil-works/pi-ai"))), "env-api-keys.js"), "utf8");
	// An entry is one name or, since 1.6.0, a list of names.
	const keyed = [...src.matchAll(/^\s+"?([a-z0-9-]+)"?: (?:"[A-Z0-9_]+"|\["[A-Z0-9_]+"(?:, "[A-Z0-9_]+")*\]),$/gm)].map((m) => m[1]).concat(["anthropic", "github-copilot"]);
	assert.ok(keyed.length > 30, `read only ${keyed.length} ids off pi's key table, so the scan is reading the wrong thing`);
	for (const id of keyed) assert.ok(providerKeyCandidates(id).length > 0, `${id}: the scan found an id pi reads no key for`);
	const catalog = new Set(piProviders());
	assert.deepEqual(keyed.filter((id) => !catalog.has(id)), [], "an id with a key variable and no catalog entry: the candidates-first order is load-bearing again");
});

test("an empty candidate list means two different things, and piProviders tells them apart", { skip }, () => {
	// Known to pi, authenticates without a key variable (AWS credentials, an OAuth login, pi 1.9.0's Google AI
	// Ultra plan sign-in): the closed container env has no door for any of them.
	for (const id of ["amazon-bedrock", "google-ai-ultra", "openai-codex"]) {
		assert.deepEqual(providerKeyCandidates(id), [], id);
		assert.equal(piProviders().includes(id), true, id);
	}
	// Not a provider at all -- the second configuration issue #286 reports doctor passing.
	assert.deepEqual(providerKeyCandidates("gemini"), []);
	assert.equal(piProviders().includes("gemini"), false);
});

test("the container env is a CLOSED set: only the provider key, never the whole host", { skip }, () => {
	const env = buildContainerEnv({
		provider: "anthropic",
		model: "claude-x",
		maxTurns: 20,
		jobId: "abc",
		githubToken: "ghs_scoped",
		forgeKind: "github",
		hostEnv: HOST,
	});
	assert.equal(env.ANTHROPIC_API_KEY, "sk-ant-real");
	assert.equal(env.GITHUB_TOKEN, "ghs_scoped");
	assert.equal(env.PI_PROVIDER, "anthropic");
	// The stray host secrets are NOT forwarded.
	assert.equal(env.AWS_SECRET_ACCESS_KEY, undefined);
	assert.equal(env.HOME, undefined);
	assert.equal(env.OPENAI_API_KEY, undefined); // wrong provider's key not forwarded either
	// The closed set itself, pinned. A new name here is a change to INT-CONTAINER-RUNTIME-CONTRACT and
	// must be deliberate. Undefined-valued keys are filtered: docker-run skips them, so they reach no
	// container. PI_MAX_TOKENS and PI_PACKAGES are unset because this job has neither; PI_GLOBAL_ALLOW_EXTENSIONS
	// is absent because absent MEANS load -- the variable now exists only to carry the "0" opt-out.
	assert.deepEqual(
		Object.keys(env)
			.filter((k) => env[k] !== undefined)
			.sort(),
		[
			"ANTHROPIC_API_KEY",
			"GH_TOKEN",
			"GITHUB_TOKEN",
			"PI_CODEMODE_MAX_WORKERS",
			"PI_JOB_ID",
			"PI_JOB_SIZE_CPUS",
			"PI_JOB_SIZE_MEMORY_MIB",
			"PI_MAX_TURNS",
			"PI_MODEL",
			"PI_OFFLINE",
			"PI_PROVIDER",
			"PLAYWRIGHT_BROWSERS_PATH",
			"PLAYWRIGHT_MCP_BROWSER",
			"PLAYWRIGHT_MCP_SANDBOX",
		],
	);
});

test("a local-folder job (no token) gets NO GITHUB_TOKEN or GH_TOKEN var at all -- not an empty one", { skip }, () => {
	const env = buildContainerEnv({
		provider: "anthropic",
		model: "m",
		maxTurns: 5,
		jobId: "j",
		githubToken: undefined,
		hostEnv: HOST,
	});
	assert.ok(!("GITHUB_TOKEN" in env), "absent token must mean absent variable");
	assert.ok(!("GH_TOKEN" in env), "the mirror var is absent too, never an empty one");
});

test("the minted token is mirrored into BOTH GITHUB_TOKEN and GH_TOKEN (gh prefers GH_TOKEN)", { skip }, () => {
	const env = buildContainerEnv({
		provider: "anthropic",
		model: "m",
		maxTurns: 5,
		jobId: "j",
		githubToken: "ghs_scoped",
		forgeKind: "github",
		hostEnv: HOST,
	});
	assert.equal(env.GITHUB_TOKEN, "ghs_scoped");
	assert.equal(env.GH_TOKEN, "ghs_scoped", "gh reads GH_TOKEN first -- both must carry the same mint");
});

test("a forwarded GH_TOKEN can never override the mint -- the token assignment sits after the forward loop", { skip }, () => {
	const env = buildContainerEnv({
		provider: "anthropic",
		model: "m",
		maxTurns: 5,
		jobId: "j",
		githubToken: "minted-token",
		forgeKind: "github",
		hostEnv: { ...HOST, GH_TOKEN: "operator-token" },
		forwardEnv: ["GH_TOKEN"],
	});
	assert.equal(env.GH_TOKEN, "minted-token", "the operator token must not beat the per-job mint");
	assert.equal(env.GITHUB_TOKEN, "minted-token");
});

test("PI_MAX_TOKENS is forwarded only when the per-job budget is set", { skip }, () => {
	const withCap = buildContainerEnv({ provider: "anthropic", model: "m", maxTurns: 5, maxTokens: 500000, jobId: "j", hostEnv: HOST });
	assert.equal(withCap.PI_MAX_TOKENS, "500000", "a set cap is forwarded as a string, like PI_MAX_TURNS");

	// null/absent => undefined, which docker-run.mjs skips -> the runner attaches a pure meter, no cap.
	const noCap = buildContainerEnv({ provider: "anthropic", model: "m", maxTurns: 5, maxTokens: null, jobId: "j", hostEnv: HOST });
	assert.equal(noCap.PI_MAX_TOKENS, undefined, "an unset cap is omitted, never an empty string");
});

test("PI_MAX_COST_MICROS (issue #501) carries the per-job dollar cap whenever one is set, 0 included, and is absent otherwise", { skip }, () => {
	const env = (maxCostMicros) => buildContainerEnv({ provider: "anthropic", model: "m", maxTurns: 5, maxCostMicros, jobId: "j", hostEnv: HOST });
	assert.equal(env(2_500_000).PI_MAX_COST_MICROS, "2500000", "integer micro-dollars as a string");
	// 0 is the tightest cap (no priced call at all), never "no cap": a truthiness test here would send a job
	// that asked for 0 out with no cap whatsoever.
	assert.equal(env(0).PI_MAX_COST_MICROS, "0");
	assert.equal(env(1_000_000_000_000).PI_MAX_COST_MICROS, "1000000000000");
	assert.equal(env(null).PI_MAX_COST_MICROS, undefined, "no cap: omitted, never an empty string (the runner refuses an empty one)");
	assert.equal(env(undefined).PI_MAX_COST_MICROS, undefined);
	assert.equal(buildContainerEnv({ provider: "anthropic", model: "m", maxTurns: 5, jobId: "j", hostEnv: HOST }).PI_MAX_COST_MICROS, undefined, "a caller that says nothing sends nothing");
});

test("PI_MAX_COST_MICROS is the worker's alone: a forwarded or secret value neither replaces the cap nor adds one (#501)", { skip }, () => {
	const hostEnv = { ...HOST, PI_MAX_COST_MICROS: "1000000000000" };
	const env = (maxCostMicros, extra = {}) => buildContainerEnv({ provider: "anthropic", model: "m", maxTurns: 5, maxCostMicros, jobId: "j", hostEnv, ...extra });
	assert.equal(env(500_000, { forwardEnv: ["PI_MAX_COST_MICROS"] }).PI_MAX_COST_MICROS, "500000", "PI_FORWARD_ENV cannot raise the computed cap");
	assert.equal(env(0, { secrets: { PI_MAX_COST_MICROS: "999" } }).PI_MAX_COST_MICROS, "0", "nor can a secret");
	assert.equal(env(null, { forwardEnv: ["PI_MAX_COST_MICROS"] }).PI_MAX_COST_MICROS, undefined, "an uncapped job carries none, whatever was forwarded");
	assert.equal(env(undefined, { secrets: { PI_MAX_COST_MICROS: "5" } }).PI_MAX_COST_MICROS, undefined);
});

test("an unconfigured provider throws a config-tagged error (=> pre-spend refusal)", { skip }, () => {
	assert.throws(
		() => buildContainerEnv({ provider: "google", model: "m", maxTurns: 5, jobId: "j", hostEnv: HOST }),
		(e) => e.piDispatchConfig === true,
	);
});

test("only delivered file paths may arm PI_SECRET_FILES, even if earlier gates were bypassed (#919)", { skip }, () => {
	const base = { provider: "anthropic", model: "m", jobId: "j", hostEnv: { ...HOST, PI_SECRET_FILES: "FORGED" }, forwardEnv: ["PI_SECRET_FILES"], secrets: { PI_SECRET_FILES: "ALSO_FORGED" } };
	assert.equal(buildContainerEnv(base).PI_SECRET_FILES, undefined);
	const env = buildContainerEnv({ ...base, secretFilePaths: { SSH_KEY: "/run/secrets/SSH_KEY" } });
	assert.equal(env.PI_SECRET_FILES, "SSH_KEY");
	assert.equal(env.SSH_KEY, "/run/secrets/SSH_KEY");
});

test("PI_GLOBAL_ALLOW_EXTENSIONS is emitted ONLY to carry the explicit opt-out", { skip }, () => {
	const base = { provider: "anthropic", model: "m", maxTurns: 5, jobId: "j", hostEnv: HOST };
	// Absent means LOAD on both sides of the mount, so the loading case emits nothing at all.
	assert.equal(buildContainerEnv(base).PI_GLOBAL_ALLOW_EXTENSIONS, undefined, "the default is ON, and ON is the absence of the variable");
	assert.equal(buildContainerEnv({ ...base, allowGlobalExtensions: true }).PI_GLOBAL_ALLOW_EXTENSIONS, undefined, "an explicit true is the same absence");
	// The opt-out is the one thing a container must never have to infer.
	assert.equal(buildContainerEnv({ ...base, allowGlobalExtensions: false }).PI_GLOBAL_ALLOW_EXTENSIONS, "0", "PI_GLOBAL_ALLOW_EXTENSIONS=0 travels verbatim");
});

test("PI_PACKAGES is the \":\"-joined staged set, and absent when this job loads none", { skip }, () => {
	const base = { provider: "anthropic", model: "m", maxTurns: 5, jobId: "j", hostEnv: HOST };
	const staged = buildContainerEnv({ ...base, packagePaths: ["/opt/pi-global/packages/pi-playwright", "/opt/pi-global/packages/pi-lint"] });
	assert.equal(
		staged.PI_PACKAGES,
		"/opt/pi-global/packages/pi-playwright:/opt/pi-global/packages/pi-lint",
		"CONTAINER (POSIX) paths joined with \":\" -- never the host's path.delimiter, which is \";\" on Windows",
	);

	// The caller has already applied the per-trigger opt-out, so an empty list here means "this job loads
	// none" -- nothing staged, or a trigger that said run.packages: false. Either way: undefined, which
	// docker-run skips, so no -e PI_PACKAGES at all -- never an empty string.
	assert.equal(buildContainerEnv({ ...base, packagePaths: [] }).PI_PACKAGES, undefined, "an empty staged set omits the variable, never PI_PACKAGES=");
	assert.equal(buildContainerEnv(base).PI_PACKAGES, undefined, "and so does the default");
});

test("PI_OFFLINE=1 on EVERY job -- flagged and unflagged alike (a narrowing, never a capability)", { skip }, () => {
	const base = { provider: "anthropic", model: "m", maxTurns: 5, jobId: "j", hostEnv: HOST };
	assert.equal(buildContainerEnv({ ...base, packagePaths: ["/opt/pi-global/packages/pi-lint"] }).PI_OFFLINE, "1", "a packages job must not be able to reach npm install");
	assert.equal(
		buildContainerEnv(base).PI_OFFLINE,
		"1",
		"the ONE deliberate deviation from byte-identity for an unflagged job: disarming job-time installs takes nothing away that a job may have",
	);
});

test("PI_FORWARD_ENV forwards ONLY the named vars that are present, never a pass-through", { skip }, () => {
	const host = { ...HOST, MY_PROVIDER_KEY: "sk-custom", UNLISTED: "nope" };
	const env = buildContainerEnv({ provider: "anthropic", model: "m", maxTurns: 5, jobId: "j", hostEnv: host, forwardEnv: ["MY_PROVIDER_KEY", "ABSENT_VAR"] });
	assert.equal(env.MY_PROVIDER_KEY, "sk-custom", "a listed, present var is forwarded (a custom provider's key)");
	assert.equal(env.ABSENT_VAR, undefined, "a listed but unset var is skipped, never forwarded as empty");
	assert.equal(env.UNLISTED, undefined, "an unlisted host var is never forwarded");
	assert.equal(env.AWS_SECRET_ACCESS_KEY, undefined, "the stray host secret still does not ride along");
});

// --- PI_AUTH_FROM_PI: source the provider key from pi's auth.json when the env has none ---
const authBase = { provider: "anthropic", model: "m", maxTurns: 5, jobId: "j", agentDir: "/home/u/.pi/agent" };
const authReader = (json) => (p) => {
	assert.match(p, /auth\.json$/, "reads auth.json under the agent dir");
	// A real ENOENT, with the CODE set and not just the word in the message. The resolver distinguishes
	// absent (determinate) from a transient read fault (not), so a fixture that only looks absent would
	// exercise the wrong branch (issue #310).
	if (json === null) {
		const error = new Error("ENOENT: no such file or directory");
		error.code = "ENOENT";
		throw error;
	}
	return typeof json === "string" ? json : JSON.stringify(json);
};

/** A readFile that fails the way a busy or broken filesystem does, rather than the way an absent file does. */
const faultyReader = (code) => () => {
	const error = new Error(`${code}: simulated`);
	error.code = code;
	throw error;
};

test("PI_AUTH_FROM_PI injects the api key from auth.json under pi's expected var name", { skip }, () => {
	const env = buildContainerEnv({
		...authBase,
		hostEnv: { HOME: "/root" }, // no ANTHROPIC_API_KEY on the host
		authFromPi: true,
		readFile: authReader({ anthropic: { type: "api_key", key: "sk-from-pi" } }),
	});
	assert.equal(env.ANTHROPIC_API_KEY, "sk-from-pi", "pi's own findEnvKeys resolves the var name -- no hand table");
});

test("a host ANTHROPIC_AUTH_TOKEN is forwarded exactly like a host ANTHROPIC_OAUTH_TOKEN, and auth.json is not consulted (#509)", { skip }, () => {
	// The rule chosen at the pi 0.99.1 bump: the bearer token pi now reads first is treated the way the
	// OAuth token always was. It reaches the container under its own name beside the API key (pi then
	// picks it by its own precedence), doctor warns that it outranks ANTHROPIC_API_KEY, and the auth.json
	// fallback does not fire because the env already holds a credential.
	const readFile = () => {
		throw new Error("auth.json must not be read while the env holds a credential");
	};
	const env = buildContainerEnv({ ...authBase, hostEnv: { HOME: "/root", ANTHROPIC_AUTH_TOKEN: "gateway-token", ANTHROPIC_API_KEY: "sk-real" }, authFromPi: true, readFile });
	assert.equal(env.ANTHROPIC_AUTH_TOKEN, "gateway-token");
	assert.equal(env.ANTHROPIC_API_KEY, "sk-real");
	const oauth = buildContainerEnv({ ...authBase, hostEnv: { HOME: "/root", ANTHROPIC_OAUTH_TOKEN: "oauth", ANTHROPIC_API_KEY: "sk-real" }, authFromPi: true, readFile });
	assert.equal(oauth.ANTHROPIC_OAUTH_TOKEN, "oauth", "the same treatment the OAuth token gets");
	const alone = buildContainerEnv({ ...authBase, hostEnv: { HOME: "/root", ANTHROPIC_AUTH_TOKEN: "gateway-token" }, authFromPi: true, readFile });
	assert.equal(alone.ANTHROPIC_AUTH_TOKEN, "gateway-token");
	assert.equal(alone.ANTHROPIC_API_KEY, undefined, "nothing is invented beside it");
});

test("PI_AUTH_FROM_PI: the env wins when the key is present (fallback only, auth.json never read)", { skip }, () => {
	const env = buildContainerEnv({
		...authBase,
		hostEnv: { ANTHROPIC_API_KEY: "sk-env" },
		authFromPi: true,
		readFile: () => assert.fail("auth.json must not be read when the env already has the key"),
	});
	assert.equal(env.ANTHROPIC_API_KEY, "sk-env");
});

test("PI_AUTH_FROM_PI refuses an OAuth/subscription login (pre-spend)", { skip }, () => {
	assert.throws(
		() => buildContainerEnv({ ...authBase, hostEnv: {}, authFromPi: true, readFile: authReader({ anthropic: { type: "oauth", access_token: "x" } }) }),
		(e) => e.piDispatchConfig === true && /OAuth|subscription/i.test(e.message),
	);
});

test("PI_AUTH_FROM_PI refuses when auth.json is ABSENT, with guidance", { skip }, () => {
	assert.throws(
		() => buildContainerEnv({ ...authBase, hostEnv: {}, authFromPi: true, readFile: authReader(null) }),
		(e) => e.piDispatchConfig === true && /pi login|environment/i.test(e.message),
	);
});

test("an unparseable auth.json is determinate too, and says which of the two it is", { skip }, () => {
	// The file is there and wrong, so an operator has to fix it: determinate, and the message must not say
	// "no pi login", which sends them to run a login they have already run.
	assert.throws(
		() => buildContainerEnv({ ...authBase, hostEnv: {}, authFromPi: true, readFile: authReader("{not json") }),
		(e) => e.piDispatchConfig === true && /not valid JSON/.test(e.message),
	);
});

test("a TRANSIENT read fault is NOT a config refusal -- it propagates as itself", { skip }, () => {
	// Issue #310 made this expensive. A config-tagged error is now never retried, refunds the reserve, and
	// tells the issue author publicly that the deployment is misconfigured. Under the old bare `catch {}`
	// every one of these produced that verdict on a deployment that was correctly configured a microsecond
	// earlier and later: fd exhaustion, a network-filesystem blip, a permission fault, a directory in the
	// file's place, or a torn read while `pi login` rewrites the file.
	for (const code of ["EMFILE", "EIO", "EACCES", "EAGAIN", "EISDIR", "ETIMEDOUT"]) {
		assert.throws(
			() => buildContainerEnv({ ...authBase, hostEnv: {}, authFromPi: true, readFile: faultyReader(code) }),
			(e) => e.piDispatchConfig === undefined && e.code === code,
			`${code} must propagate as itself, not as a determinate refusal`,
		);
	}
});

test("without PI_AUTH_FROM_PI, a missing env key still refuses and auth.json is never consulted", { skip }, () => {
	assert.throws(
		() => buildContainerEnv({ ...authBase, hostEnv: {}, authFromPi: false, readFile: () => assert.fail("must not read auth.json when PI_AUTH_FROM_PI is off") }),
		(e) => e.piDispatchConfig === true,
	);
});

// --- Issue #311: the variable an auth.json login is injected under is pi's, for every provider ---

test("a key variable pi reports present but this env does not carry falls through to auth.json", { skip }, () => {
	// pi's `findEnvKeys` presence test falls back to the real process.env, deliberately on pi's side (the
	// test above asserts it). Reading the VALUE from the same place is
	// what would be wrong: the old code took the env path on such a name and returned { NAME: undefined },
	// so a host that merely exported a variable defeated a working `pi login` and the job reached the
	// provider with no credential.
	const had = Object.hasOwn(process.env, "GEMINI_API_KEY");
	const before = process.env.GEMINI_API_KEY;
	process.env.GEMINI_API_KEY = "gemini-on-this-host";
	try {
		const env = buildContainerEnv({
			...authBase,
			provider: "google",
			hostEnv: { HOME: "/root" }, // the env this deployment was actually handed
			authFromPi: true,
			readFile: authReader({ google: { type: "api_key", key: "sk-from-pi" } }),
		});
		assert.equal(env.GEMINI_API_KEY, "sk-from-pi", "the auth.json login is used, not the ambient name");
	} finally {
		if (had) process.env.GEMINI_API_KEY = before;
		else delete process.env.GEMINI_API_KEY;
	}
});

test("PI_AUTH_FROM_PI resolves a provider whose variable does not follow the convention", { skip }, () => {
	// The whole defect in one case: `google` reads GEMINI_API_KEY, so the old hand-built candidates
	// (GOOGLE_API_KEY, GOOGLE_KEY) matched nothing pi recognizes and a valid `pi login` threw
	// "could not determine the environment variable pi expects".
	const env = buildContainerEnv({
		...authBase,
		provider: "google",
		hostEnv: { HOME: "/root" },
		authFromPi: true,
		readFile: authReader({ google: { type: "api_key", key: "sk-google" } }),
	});
	assert.equal(env.GEMINI_API_KEY, "sk-google");
	assert.equal(env.GOOGLE_API_KEY, undefined, "the conventional name is not one pi reads for google");
});

test("PI_AUTH_FROM_PI resolves huggingface, whose variable shares no stem with its provider id", { skip }, () => {
	const env = buildContainerEnv({
		...authBase,
		provider: "huggingface",
		hostEnv: { HOME: "/root" },
		authFromPi: true,
		readFile: authReader({ huggingface: { type: "api_key", key: "hf-token" } }),
	});
	assert.equal(env.HF_TOKEN, "hf-token");
});

test("an auth.json api key is NEVER injected under the OAuth or bearer token variable, host env or not", { skip }, () => {
	// Two properties in one test, because they are the same line of code.
	// pi's precedence for anthropic is [ANTHROPIC_AUTH_TOKEN, ANTHROPIC_OAUTH_TOKEN, ANTHROPIC_API_KEY] at the
	// 0.99.1 pin, so taking pi's first candidate would write an api_key credential under the bearer name (pi
	// then sends it as `Authorization: Bearer`, issue #509), and skipping only that one would land it on the
	// subscription-login name -- the variables doctor refuses to name, for the same reason.
	// And the old resolver's synthetic environment was a plain object, while pi's getProviderEnvValue falls
	// back to the REAL process.env: with ANTHROPIC_OAUTH_TOKEN exported here, it resolved to that name. The
	// candidate list is now asked against a proxy where every name is present, so the host cannot reach in.
	const had = Object.hasOwn(process.env, "ANTHROPIC_OAUTH_TOKEN");
	const before = process.env.ANTHROPIC_OAUTH_TOKEN;
	const hadBearer = Object.hasOwn(process.env, "ANTHROPIC_AUTH_TOKEN");
	const beforeBearer = process.env.ANTHROPIC_AUTH_TOKEN;
	process.env.ANTHROPIC_OAUTH_TOKEN = "oauth-on-this-host";
	process.env.ANTHROPIC_AUTH_TOKEN = "bearer-on-this-host";
	try {
		const env = buildContainerEnv({
			...authBase,
			hostEnv: { HOME: "/root" },
			authFromPi: true,
			readFile: authReader({ anthropic: { type: "api_key", key: "sk-from-pi" } }),
		});
		assert.equal(env.ANTHROPIC_API_KEY, "sk-from-pi");
		assert.equal(env.ANTHROPIC_OAUTH_TOKEN, undefined, "the api key must not ride the OAuth variable");
		assert.equal(env.ANTHROPIC_AUTH_TOKEN, undefined, "the api key must not ride the bearer variable");
	} finally {
		if (had) process.env.ANTHROPIC_OAUTH_TOKEN = before;
		else delete process.env.ANTHROPIC_OAUTH_TOKEN;
		if (hadBearer) process.env.ANTHROPIC_AUTH_TOKEN = beforeBearer;
		else delete process.env.ANTHROPIC_AUTH_TOKEN;
	}
});

test("a pi login stored as a command or a variable reference is refused, not forwarded", { skip }, () => {
	// pi reads auth.json through `resolveConfigValue`: a leading "!" runs the rest as a shell command and
	// takes stdout, "$VAR" interpolates. An ENV variable is read raw, through no such grammar, so forwarding
	// the source text hands the container a string that is not a key. doctor saw a non-empty string and went
	// green, so this was a container spent per job with nothing to show. Refusing costs nothing.
	for (const key of ["!op read op://vault/pi/anthropic --no-newline", "$ANTHROPIC_API_KEY", "${SOME_VAR}", "sk-$$-literal"]) {
		assert.throws(
			() => buildContainerEnv({ ...authBase, hostEnv: { HOME: "/root" }, authFromPi: true, readFile: authReader({ anthropic: { type: "api_key", key } }) }),
			(e) => e.piDispatchConfig === true && /command or a variable reference/.test(e.message),
			`refused: ${key}`,
		);
	}
	// The other direction: a literal key with neither character still resolves.
	const env = buildContainerEnv({ ...authBase, hostEnv: { HOME: "/root" }, authFromPi: true, readFile: authReader({ anthropic: { type: "api_key", key: "sk-ant-plain" } }) });
	assert.equal(env.ANTHROPIC_API_KEY, "sk-ant-plain");
});

test("a non-string key in auth.json is refused instead of coerced into the container env", { skip }, () => {
	// pi validates no schema on auth.json, so a hand edit can leave a number, an array or an object here.
	// The old guard was `!cred.key`, which all three pass: an object reached a paid container as
	// `-e ANTHROPIC_API_KEY=[object Object]`.
	for (const key of [{ a: 1 }, ["sk-x"], 12345, true]) {
		assert.throws(
			() => buildContainerEnv({ ...authBase, hostEnv: { HOME: "/root" }, authFromPi: true, readFile: authReader({ anthropic: { type: "api_key", key } }) }),
			(e) => e.piDispatchConfig === true && /does not hold a string API key/.test(e.message),
			`refused: ${JSON.stringify(key)}`,
		);
	}
});

test("a credential whose companion settings cannot reach the container is refused, unless they are forwarded", { skip }, () => {
	// `cred.env` is provider CONFIG, not a variable-name hint. pi's cloudflare auth returns NO auth at all
	// without CLOUDFLARE_ACCOUNT_ID, and the container env is a closed set, so the key alone is a container
	// spent to fail. pi does fall back to the ambient environment for these, which makes PI_FORWARD_ENV a
	// real fix rather than a shrug, so the refusal is scoped to the names that will not arrive.
	const login = { "cloudflare-workers-ai": { type: "api_key", key: "cf-key", env: { CLOUDFLARE_ACCOUNT_ID: "acct-1" } } };
	assert.throws(
		() => buildContainerEnv({ ...authBase, provider: "cloudflare-workers-ai", hostEnv: { HOME: "/root" }, authFromPi: true, readFile: authReader(login) }),
		(e) => e.piDispatchConfig === true && /CLOUDFLARE_ACCOUNT_ID/.test(e.message) && /PI_FORWARD_ENV/.test(e.message),
	);
	// Forwarded and present on the host: the deployment already works, so nothing is refused.
	const env = buildContainerEnv({
		...authBase,
		provider: "cloudflare-workers-ai",
		hostEnv: { HOME: "/root", CLOUDFLARE_ACCOUNT_ID: "acct-1" },
		forwardEnv: ["CLOUDFLARE_ACCOUNT_ID"],
		authFromPi: true,
		readFile: authReader(login),
	});
	assert.equal(env.CLOUDFLARE_API_KEY, "cf-key");
	assert.equal(env.CLOUDFLARE_ACCOUNT_ID, "acct-1");
	// Listed but absent on the host is still a refusal: PI_FORWARD_ENV only forwards what the host holds.
	assert.throws(
		() => buildContainerEnv({ ...authBase, provider: "cloudflare-workers-ai", hostEnv: { HOME: "/root" }, forwardEnv: ["CLOUDFLARE_ACCOUNT_ID"], authFromPi: true, readFile: authReader(login) }),
		(e) => e.piDispatchConfig === true && /CLOUDFLARE_ACCOUNT_ID/.test(e.message),
	);
});

test("a provider pi authenticates without a key variable is told so, not told to set one", { skip }, () => {
	// Two facts behind one old message. doctor already splits them and says an AWS profile or an OAuth
	// login "has no way in"; the worker said "set it in the worker environment manually" for both, which
	// for this half is advice to do the thing doctor calls impossible. Candidates first, catalog second.
	assert.throws(
		() => buildContainerEnv({ ...authBase, provider: "amazon-bedrock", hostEnv: {}, authFromPi: true, readFile: authReader({ "amazon-bedrock": { type: "api_key", key: "sk-x" } }) }),
		(e) => e.piDispatchConfig === true && /without an API-key environment variable/.test(e.message) && !/set it in the worker environment/.test(e.message),
	);
});

test("pi 1.9.0's google-ai-ultra, a plan sign-in: a bound job carries the connection's access token alone, an unbound one is refused before spend on every way in", { skip }, async () => {
	// pi signs in to the Google AI Ultra plan with OAuth and reads no key variable for it. Since issue #1397 a subscription
	// connection binds it, signs in on its owner host and hands a bound job the access token in a variable of
	// pi-dispatch's own; an unbound job is refused here, since the container env is its only other door, and that door has
	// nothing to carry.
	const { SUBSCRIPTION_PROVIDERS, parseAuthConnections } = await import("../src/auth-policy.mjs");
	assert.deepEqual(providerKeyCandidates("google-ai-ultra"), []);
	assert.equal(piProviders().includes("google-ai-ultra"), true);
	assert.equal(SUBSCRIPTION_PROVIDERS.includes("google-ai-ultra"), true);
	assert.throws(() => parseAuthConnections({ version: 1, connections: [], bindings: { "google-ai-ultra": "ultra" } }), (e) => e.code === "auth-policy-invalid", "a binding without its connection is refused");
	assert.throws(() => parseAuthConnections({ version: 1, connections: [{ id: "ultra", provider: "google-ai-ultra", adapter: "openai-chatgpt", ownerHost: "h1" }], bindings: {} }), (e) => e.code === "auth-adapter-unsupported", "and so is a connection on another provider's adapter");
	const job = { ...authBase, provider: "google-ai-ultra", model: "gemini-4-hydrogen" };
	// No pi login fallback: Gemini's own key on the host is not this provider's credential.
	assert.throws(
		() => buildContainerEnv({ ...job, hostEnv: { GEMINI_API_KEY: "host-gemini-private" }, authFromPi: false }),
		(e) => e.piDispatchConfig === true && /^provider google-ai-ultra has no configured credential/.test(e.message) && !e.message.includes("private"),
	);
	// pi's own sign-in, as `pi /login` stores it: an OAuth login, never forwarded.
	assert.throws(
		() => buildContainerEnv({ ...job, hostEnv: {}, authFromPi: true, readFile: authReader({ "google-ai-ultra": { type: "oauth", access: "ya29.private", refresh: "1//private", expires: 0 } }) }),
		(e) => e.piDispatchConfig === true && /is an OAuth\/subscription token/.test(e.message) && !e.message.includes("private"),
	);
	// An api_key login under its name has no variable to travel in.
	assert.throws(
		() => buildContainerEnv({ ...job, hostEnv: {}, authFromPi: true, readFile: authReader({ "google-ai-ultra": { type: "api_key", key: "AIza-private" } }) }),
		(e) => e.piDispatchConfig === true && /^pi authenticates "google-ai-ultra" without an API-key environment variable/.test(e.message) && !e.message.includes("private"),
	);
	// A run secret named like Gemini's key declares no credential for it.
	assert.equal(mod.declaredProviderKey({ provider: "google-ai-ultra", secrets: { GEMINI_API_KEY: "ref" } }), null);
	// Bound: the snapshot's access token in its route's variable, the closed metadata beside it, and no host key read.
	const at = Date.now();
	const snapshot = { kind: "subscription", provider: "google-ai-ultra", connectionId: "ultra", adapter: "google-ai-ultra", accountGroup: "g", generation: 1, expiresAt: at + 3_600_000, deadlineAt: at + 1_800_000, bindingSignature: "s", env: { PI_DISPATCH_GOOGLE_AI_ULTRA_TOKEN: "ya29.bound-access-token-0001" } };
	const env = buildContainerEnv({ ...job, hostEnv: { GEMINI_API_KEY: "host-gemini-private" }, authFromPi: false, subscriptionAuth: [snapshot] });
	assert.equal(env.PI_DISPATCH_GOOGLE_AI_ULTRA_TOKEN, "ya29.bound-access-token-0001");
	assert.deepEqual(JSON.parse(env.PI_SUBSCRIPTION_AUTH).map((row) => [row.provider, row.adapter, row.connectionId]), [["google-ai-ultra", "google-ai-ultra", "ultra"]]);
	assert.ok(!JSON.stringify(env).includes("host-gemini-private"), "the host's Gemini key is not this provider's credential");
	assert.ok(!env.PI_SUBSCRIPTION_AUTH.includes("ya29."), "the metadata holds no token");
});

test("a provider pi reads no key variable for still refuses, rather than guessing a name", { skip }, () => {
	// The refusal this change must NOT remove. `gemini` is not a provider pi has (that is #286's other
	// half), so there is no variable to name and a guess would inject a key nothing reads.
	assert.throws(
		() =>
			buildContainerEnv({
				...authBase,
				provider: "gemini",
				hostEnv: {},
				authFromPi: true,
				readFile: authReader({ gemini: { type: "api_key", key: "sk-x" } }),
			}),
		// Issue #503 reworded it to name both ways in: a key for one of pi's providers, or a keyless endpoint.
		(e) => e.piDispatchConfig === true && /^pi has no provider "gemini", so there is no key variable/.test(e.message) && /"keyless": true/.test(e.message) && /"apiKey": "\$PI_DISPATCH_KEYLESS"/.test(e.message),
	);
});

test("a provider id pi renamed refuses as before, naming the new id, unless models.json declares the old one (issue #587)", { skip }, async () => {
	const { RENAMED_PROVIDERS, providerRenameHint } = await import("../src/model-endpoints.mjs");
	// The table is pinned to the catalog: every old id is gone from pi and every new id is there.
	assert.deepEqual({ ...RENAMED_PROVIDERS }, { "azure-openai-responses": "azure" });
	for (const [old, renamed] of Object.entries(RENAMED_PROVIDERS)) {
		assert.ok(!piProviders().includes(old), `${old} is a pi provider again: drop it from RENAMED_PROVIDERS`);
		assert.ok(piProviders().includes(renamed), `${renamed} is not a pi provider: RENAMED_PROVIDERS is stale`);
	}
	const refuse = (modelEndpoints) => () => mod.resolveProviderCredential({ provider: "azure-openai-responses", hostEnv: { AZURE_OPENAI_API_KEY: "k" }, modelEndpoints });
	const hinted = (e) => e.piDispatchConfig === true && /^pi has no provider "azure-openai-responses", so there is no key variable to give it a key\. pi renamed the provider "azure-openai-responses" to "azure" in pi 1\.0\.3: did you mean "azure"\? Use one of pi's provider ids/.test(e.message);
	// No new refusal: the same refusal as for any id pi does not have, before any spend, now with the hint.
	assert.throws(refuse(null), hinted);
	assert.throws(refuse({ endpoints: [{ id: "e" }], models: { providers: { azure: { baseUrl: "https://x.openai.azure.com" } } } }), hinted, "a models.json that does not declare the old id");
	// A models.json that declares the old id makes it the operator's own provider: refused (it is not keyless), unhinted.
	const declared = { providers: { "azure-openai-responses": { baseUrl: "https://x.openai.azure.com", api: "azure-openai-responses", apiKey: "k", models: [{ id: "gpt-5.4" }] } } };
	assert.throws(refuse({ endpoints: [{ id: "e" }], models: declared }), (e) => e.piDispatchConfig === true && !/did you mean/.test(e.message));
	// The new id resolves its key as any provider does.
	assert.deepEqual(mod.resolveProviderCredential({ provider: "azure", hostEnv: { AZURE_OPENAI_API_KEY: "k" } }), { AZURE_OPENAI_API_KEY: "k" });
	// Nothing for an id pi never had.
	assert.equal(providerRenameHint("gemini", { piProviders: piProviders() }), "");
	assert.equal(providerRenameHint("__proto__", { piProviders: piProviders() }), "");
	assert.equal(providerRenameHint("azure-openai-responses", { piProviders: [...piProviders(), "azure-openai-responses"] }), "", "not while pi still has the old id");
});

test("the worker's rename hint reads the overlay models.json itself, with or without a declared endpoint (issue #587)", { skip }, async () => {
	const { tempDir } = await import("./helpers/temp-dir.mjs");
	const { mkdirSync, writeFileSync } = await import("node:fs");
	const { join } = await import("node:path");
	const overlay = (models) => {
		const dir = tempDir("pi-global-hint-");
		mkdirSync(dir, { recursive: true });
		if (models !== undefined) writeFileSync(join(dir, "models.json"), models);
		return dir;
	};
	const refusal = (dir) => {
		try {
			mod.resolveProviderCredential({ provider: "azure-openai-responses", hostEnv: { PI_GLOBAL_PI_DIR: dir }, modelEndpoints: null });
		} catch (error) {
			return error.message;
		}
		return "admitted";
	};
	const declared = overlay(JSON.stringify({ providers: { "azure-openai-responses": { baseUrl: "https://x.openai.azure.com/openai/v1", api: "azure-openai-responses", apiKey: "k", models: [{ id: "my-deployment" }] } } }));
	assert.doesNotMatch(refusal(declared), /did you mean/, "the overlay declares the old id: its own provider, no hint");
	assert.match(refusal(overlay(JSON.stringify({ providers: {} }))), /did you mean "azure"\?/);
	assert.match(refusal(overlay()), /did you mean "azure"\?/, "no models.json at all");
	assert.doesNotMatch(refusal(overlay("{ not json")), /did you mean/, "an overlay that cannot be read: no guess");
	assert.match(refusal(declared), /^pi has no provider "azure-openai-responses"/, "the refusal itself is unchanged");
});

test("a prototype-key provider id refuses instead of coercing a name out of pi's lookup", { skip }, () => {
	// pi looks its provider up in a plain object literal, so `__proto__` resolves up the prototype chain
	// and hands back a non-string. providerKeyCandidates filters those out, which leaves an empty list,
	// which is a refusal. Without that filter this would build an env key named "[object Object]".
	//
	// The fixture is a RAW STRING, and that is the whole test. Written as the object literal
	// `{ __proto__: { ... } }` it sets the prototype instead of an own property, so `JSON.stringify` emits
	// "{}", `auth.__proto__` resolves to `Object.prototype`, and the refusal arrives from the
	// `cred.type !== "api_key"` guard three lines earlier without ever reaching the name resolution. That
	// version passed while the string filter was deleted. `JSON.parse` of the same text DOES create an own
	// data property, so this reaches the code the comment is about, and the assertion names the message.
	// Since issue #503 the refusal arrives from the unknown-provider branch, which the filtered (empty) candidate list
	// is what selects; without the filter the list is non-empty and the auth.json path builds that key again.
	assert.throws(
		() =>
			buildContainerEnv({
				...authBase,
				provider: "__proto__",
				hostEnv: {},
				authFromPi: true,
				readFile: authReader('{"__proto__":{"type":"api_key","key":"sk-x"}}'),
			}),
		(e) => e.piDispatchConfig === true && /^pi has no provider "__proto__"/.test(e.message),
	);
});

test("the write path goes through the shared selection, and never lands on an OAuth variable", { skip }, () => {
	// What this pins, stated honestly: that `resolveEnvName` routes through `apiKeyVariable`, and that the
	// variable the credential lands under is one pi actually reads and is never a subscription login.
	// It does NOT pin agreement with doctor: it computes the expectation with the same function the code
	// uses, so a doctor that stopped calling `apiKeyVariable` leaves this green. `doctor.test.mjs` carries
	// that bolt, where doctor's real output is available to compare against. AGENTS.md's rule is to say so
	// rather than manufacture the relation.
	//
	// The loop's real content is `anthropic`, whose first candidates are its two logins, and since pi 1.6.0 the
	// four Qwen Token Plan ids, which have two api-key candidates each; for the others `apiKeyVariable(c) === c[0]`
	// trivially and the assertion degrades to "an injection happened". That is still worth running: it is the
	// sweep that would catch a new multi-candidate provider appearing in a pi bump.
	const multiCandidate = [];
	for (const id of [...piProviders(), "radius"]) {
		const candidates = providerKeyCandidates(id);
		if (candidates.length === 0) continue; // no key variable at all: the worker refuses, tested above
		if (candidates.length > 1) multiCandidate.push(id);
		const expected = apiKeyVariable(candidates);
		const env = buildContainerEnv({
			...authBase,
			provider: id,
			hostEnv: { HOME: "/root" },
			authFromPi: true,
			readFile: authReader({ [id]: { type: "api_key", key: `sk-${id}` } }),
		});
		assert.equal(env[expected], `sk-${id}`, `${id}: injected under ${expected}`);
		assert.ok(candidates.includes(expected), `${id}: ${expected} is a name pi reads`);
		assert.ok(!/_OAUTH_TOKEN$/.test(expected), `${id}: ${expected} is not a subscription login`);
		assert.ok(!/_AUTH_TOKEN$/.test(expected), `${id}: ${expected} is not a bearer token (issue #509)`);
		assert.equal(Object.keys(env).filter((k) => env[k] === `sk-${id}`).length, 1, `${id}: the key lands in exactly one variable`);
	}
	// pi 1.6.0 reads each Qwen Token Plan key from its per-plan variable first, then the regional one both plans
	// shared; the per-plan one is pi's first and an api key, so it is the one written and named.
	assert.deepEqual(multiCandidate, ["anthropic", "qwen-token-plan", "qwen-token-plan-cn", "qwen-token-plan-individual", "qwen-token-plan-individual-cn"], "a provider whose choice is a real choice joined or left");
	for (const id of multiCandidate.filter((id) => id.startsWith("qwen-token-plan"))) assert.equal(apiKeyVariable(providerKeyCandidates(id)), providerKeyCandidates(id)[0], id);
});

test("PI_FORWARD_ENV cannot blank the provider credential with an empty host value", { skip }, () => {
	// The forward loop runs AFTER the credential assign, and its guard was `!== undefined`, so a name listed
	// in PI_FORWARD_ENV and set to "" on the host overwrote a working auth.json credential with an empty
	// string. docker-run skips `undefined` but not `""`, so the container started with `-e NAME=` and every
	// job of that deployment spent a container to fail auth. The loop's own comment already promised this.
	const env = buildContainerEnv({
		...authBase,
		provider: "google",
		hostEnv: { HOME: "/root", GEMINI_API_KEY: "" },
		forwardEnv: ["GEMINI_API_KEY"],
		authFromPi: true,
		readFile: authReader({ google: { type: "api_key", key: "sk-from-pi" } }),
	});
	assert.equal(env.GEMINI_API_KEY, "sk-from-pi");
});

test("a gitlab job's token lands in GITLAB_TOKEN/GL_TOKEN and NEVER in the github names", () => {
	// A GitLab credential exported as GITHUB_TOKEN would be sent by `gh` to github.com on the agent's
	// first invocation: a working credential handed to the wrong host, which is how a scoped token stops
	// being scoped.
	const env = buildContainerEnv({
		provider: "anthropic",
		model: "m",
		maxTurns: 5,
		jobId: "j1",
		githubToken: "glpat-secret",
		forgeKind: "gitlab",
		forgeHosts: { gitlab: "https://gl.internal" },
		hostEnv: { ANTHROPIC_API_KEY: "k" },
	});
	assert.equal(env.GITLAB_TOKEN, "glpat-secret");
	assert.equal(env.GL_TOKEN, "glpat-secret", "glab prefers GL_TOKEN; mirroring forecloses a precedence surprise");
	assert.equal(env.GITLAB_HOST, "https://gl.internal", "so glab talks to the operator's instance, not gitlab.com");
	assert.equal("GITHUB_TOKEN" in env, false);
	assert.equal("GH_TOKEN" in env, false);
});

test("a forgejo job hands tea the instance's full URL and the token, under the names tea logs in from", { skip }, () => {
	// Measured with the image's tea 0.15.0 against Forgejo 14.0.5 (worker/test/forges.test.mjs has the table):
	// only GITEA_INSTANCE_URL + GITEA_TOKEN log in from the environment, and the URL needs its scheme.
	const env = buildContainerEnv({
		provider: "anthropic",
		model: "m",
		maxTurns: 5,
		jobId: "j1",
		githubToken: "fj-minted",
		forgeKind: "forgejo",
		forgeHosts: { forgejo: "http://192.168.1.52:3700" },
		hostEnv: { ANTHROPIC_API_KEY: "k" },
	});
	assert.equal(env.GITEA_TOKEN, "fj-minted", "without it every `tea` the forgejo envelope names fails \"Error: no available login\"");
	assert.equal(env.GITEA_INSTANCE_URL, "http://192.168.1.52:3700", "the configured FORGEJO_URL verbatim, scheme included");
	assert.equal(env.GITEA_SERVER_TOKEN, "fj-minted", "the default of `tea login add --token`");
	assert.equal(env.FORGEJO_TOKEN, "fj-minted");
	assert.equal(env.FORGEJO_HOST, "http://192.168.1.52:3700", "kept for any skill that already reads it");
	for (const name of ["GITHUB_TOKEN", "GH_TOKEN", "GITLAB_TOKEN", "GL_TOKEN", "GITLAB_HOST"]) assert.equal(name in env, false, name);
});

test("the receiver's forgejo lookup token never reaches a job's env, by any route (OQ-043)", { skip }, () => {
	// Both upstream refusals bypassed at once (config.mjs refuses it in PI_FORWARD_ENV, the loader in run.secrets): the
	// backstop in buildContainerEnv still drops it, so an admin account's token cannot ride into a container.
	const env = buildContainerEnv({
		provider: "anthropic",
		model: "m",
		maxTurns: 5,
		jobId: "j1",
		githubToken: "fj-minted",
		forgeKind: "forgejo",
		forgeHosts: { forgejo: "https://fj.example" },
		hostEnv: { ANTHROPIC_API_KEY: "k", FORGEJO_PERMISSION_TOKEN: "admin-read-token" },
		forwardEnv: ["FORGEJO_PERMISSION_TOKEN"],
		secrets: { FORGEJO_PERMISSION_TOKEN: "admin-read-token" },
	});
	assert.equal("FORGEJO_PERMISSION_TOKEN" in env, false);
	assert.equal(Object.values(env).includes("admin-read-token"), false, "not under any other name either");
	assert.equal(env.GITEA_TOKEN, "fj-minted", "the job's own token is untouched");
});

test("a github job is unchanged: the github names only, and no gitlab ones", () => {
	const env = buildContainerEnv({
		provider: "anthropic",
		model: "m",
		maxTurns: 5,
		jobId: "j1",
		githubToken: "ghs_x",
		forgeKind: "github",
		hostEnv: { ANTHROPIC_API_KEY: "k" },
	});
	assert.equal(env.GITHUB_TOKEN, "ghs_x");
	assert.equal(env.GH_TOKEN, "ghs_x");
	for (const name of ["GITLAB_TOKEN", "GL_TOKEN", "GITLAB_HOST"]) assert.equal(name in env, false);
});

test("a local run.github job still gets the github names -- the opt-in names github explicitly", () => {
	const env = buildContainerEnv({
		provider: "anthropic",
		model: "m",
		maxTurns: 5,
		jobId: "j1",
		githubToken: "ghs_x",
		forgeKind: "local",
		hostEnv: { ANTHROPIC_API_KEY: "k" },
	});
	assert.equal(env.GH_TOKEN, "ghs_x");
	assert.equal("GITLAB_TOKEN" in env, false);
});

test("PI_SESSION_FILE is emitted only when the job has a transcript, and never as an empty string", { skip }, async () => {
	const args = { provider: "anthropic", model: "m", maxTurns: 10, jobId: "j", hostEnv: HOST };

	// Absent means pi's ephemeral in-memory session -- every job before this feature, and every job whose
	// trigger did not arm run.resume. The variable is omitted entirely rather than emitted empty, for
	// PI_PACKAGES' reason: an empty value is a third state the two sides of the mount need not agree on,
	// and the one reading a container must not have to infer which was meant.
	// `undefined`, not "" -- buildDockerRunArgs skips undefined/null and would pass an empty string
	// through as `-e PI_SESSION_FILE=`. Same shape as PI_MAX_TOKENS and PI_PACKAGES.
	for (const sessionFile of [undefined, null, ""]) {
		assert.equal(buildContainerEnv({ ...args, sessionFile }).PI_SESSION_FILE, undefined, `sessionFile ${JSON.stringify(sessionFile)} must not become a value`);
	}
	const { buildDockerRunArgs } = await import("../src/docker-run.mjs");
	const { envNamesOf } = await import("./helpers/container-env.mjs");
	// By name, bare or with a value (issue #1114): a test for "PI_SESSION_FILE=" alone would pass on a bare -e too.
	assert.equal(
		envNamesOf(buildDockerRunArgs({ image: "i", name: "n", workspace: "/w", env: buildContainerEnv({ ...args, sessionFile: null }) })).includes("PI_SESSION_FILE"),
		false,
		"and no -e reaches the argv at all",
	);
	assert.equal(buildContainerEnv({ ...args, sessionFile: "/session/current.jsonl" }).PI_SESSION_FILE, "/session/current.jsonl");
});

test("PI_FLOW is emitted only when the job carries a flow, and never as an empty string", { skip }, async () => {
	const args = { provider: "anthropic", model: "m", maxTurns: 10, jobId: "j", hostEnv: HOST };
	// Absent means "no flow to verify" (a bare run.task cron job) and the variable is omitted
	// entirely rather than emitted empty, for PI_PACKAGES' reason: an empty value is a third state
	// the two sides of the mount need not agree on. Same shape as PI_SESSION_FILE above.
	for (const flow of [undefined, null, ""]) {
		assert.equal(buildContainerEnv({ ...args, flow }).PI_FLOW, undefined, `flow ${JSON.stringify(flow)} must not become a value`);
	}
	// Verbatim, no charset opinion on this side either: parseTriggers already validated the reviewed
	// file, and the runner's comparison is what gives the value meaning.
	assert.equal(buildContainerEnv({ ...args, flow: "review" }).PI_FLOW, "review");
});

test("PI_COMMAND is emitted only when the job carries a command, and never as an empty string", { skip }, () => {
	const args = { provider: "anthropic", model: "m", maxTurns: 10, jobId: "j", hostEnv: HOST };
	// Mirrors PI_FLOW directly above, and for the same reasons: absent means "not a command job", and
	// the variable is omitted entirely rather than emitted empty -- an empty value is a third state the
	// two sides of the mount need not agree on.
	for (const command of [undefined, null, ""]) {
		assert.equal(buildContainerEnv({ ...args, command }).PI_COMMAND, undefined, `command ${JSON.stringify(command)} must not become a value`);
	}
	// Verbatim, args and all: parseTriggers already validated the reviewed file (trimmed, no leading
	// slash, no control chars), and the runner's registry lookup is what gives the value meaning.
	assert.equal(buildContainerEnv({ ...args, command: "wf run nightly" }).PI_COMMAND, "wf run nightly");
});

test("PI_EXCLUDE_TOOLS is emitted only when the job carries exclusions, and never as an empty string", { skip }, () => {
	const args = { provider: "anthropic", model: "m", maxTurns: 10, jobId: "j", hostEnv: HOST };
	// Mirrors PI_COMMAND directly above: absent means the full pinned default set, and the variable is
	// omitted entirely rather than emitted empty -- an empty value is a third state the two sides of the
	// mount need not agree on.
	for (const excludeTools of [undefined, []]) {
		assert.equal(buildContainerEnv({ ...args, excludeTools }).PI_EXCLUDE_TOOLS, undefined, `excludeTools ${JSON.stringify(excludeTools)} must not become a value`);
	}
	// Comma-joined, and the join is safe by a LOAD-time guarantee this map deliberately does not
	// re-check (the second-validator rule): the loader admits only names from its pinned set, none of
	// which carries a comma.
	assert.equal(buildContainerEnv({ ...args, excludeTools: ["bash", "edit"] }).PI_EXCLUDE_TOOLS, "bash,edit");
});

test("PI_AWAIT_INPUT is \"1\" only when the job is armed, and otherwise absent (issue #625)", { skip }, () => {
	const args = { provider: "anthropic", model: "m", maxTurns: 10, jobId: "j", hostEnv: HOST };
	for (const awaitInput of [undefined, false]) assert.equal(buildContainerEnv({ ...args, awaitInput }).PI_AWAIT_INPUT, undefined);
	assert.equal(buildContainerEnv({ ...args, awaitInput: true }).PI_AWAIT_INPUT, "1");
});

test("PI_QUESTION_CHOICE is \"1\" beside PI_AWAIT_INPUT in both modes and absent otherwise; reserved, structural and never forwarded (issue #1165)", { skip }, async () => {
	const args = { provider: "anthropic", model: "m", maxTurns: 10, jobId: "j", hostEnv: HOST };
	for (const awaitInput of [undefined, false, "1", 1, "resume"]) assert.equal(buildContainerEnv({ ...args, awaitInput }).PI_QUESTION_CHOICE, undefined, String(awaitInput));
	for (const awaitInput of [true, "fresh"]) {
		const env = buildContainerEnv({ ...args, awaitInput });
		assert.equal(env.PI_QUESTION_CHOICE, "1", String(awaitInput));
		assert.ok(env.PI_AWAIT_INPUT, "only beside the tool it offers the option on");
	}
	// A forwarded or secret value never replaces the worker's own: the name is reserved, so both are refused upstream.
	const { NON_SECRET_ENV_KEYS } = await import("../src/redact-secrets.mjs");
	assert.ok(CONTAINER_ENV_NAMES.has("PI_QUESTION_CHOICE"), "reserved: refused in run.secrets and in PI_FORWARD_ENV");
	assert.ok(NON_SECRET_ENV_KEYS.has("PI_QUESTION_CHOICE"), "structural: rides openshell's --env");
	const { loadConfig } = await import("../src/config.mjs");
	assert.throws(() => loadConfig({ PI_FORWARD_ENV: "PI_QUESTION_CHOICE" }), (e) => e.piDispatchConfig === true && /PI_FORWARD_ENV must not forward PI_QUESTION_CHOICE/.test(e.message));
});

test("PI_REQUEST_FIELDS is the job's forge beside PI_AWAIT_INPUT in both modes, absent otherwise; reserved, structural and never forwarded (issue #1238)", { skip }, async () => {
	const args = { provider: "anthropic", model: "m", maxTurns: 10, jobId: "j", hostEnv: HOST };
	const forge = { kind: "gitlab", base: "https://gitlab.example.com", repo: "acme/platform/api" };
	for (const awaitInput of [undefined, false, "1", 1, "resume"]) assert.equal(buildContainerEnv({ ...args, awaitInput, requestForge: forge }).PI_REQUEST_FIELDS, undefined, String(awaitInput));
	for (const awaitInput of [true, "fresh"]) {
		const env = buildContainerEnv({ ...args, awaitInput, requestForge: forge });
		assert.equal(env.PI_REQUEST_FIELDS, JSON.stringify(forge), String(awaitInput));
		assert.equal(env.PI_QUESTION_CHOICE, "1", "always beside the choice flag the runner requires with it");
		assert.equal(buildContainerEnv({ ...args, awaitInput }).PI_REQUEST_FIELDS, undefined, "no forge, no fields");
	}
	const { NON_SECRET_ENV_KEYS } = await import("../src/redact-secrets.mjs");
	assert.ok(CONTAINER_ENV_NAMES.has("PI_REQUEST_FIELDS"), "reserved: refused in run.secrets and in PI_FORWARD_ENV");
	assert.ok(NON_SECRET_ENV_KEYS.has("PI_REQUEST_FIELDS"), "structural: rides openshell's --env");
	const { loadConfig } = await import("../src/config.mjs");
	assert.throws(() => loadConfig({ PI_FORWARD_ENV: "PI_REQUEST_FIELDS" }), (e) => e.piDispatchConfig === true && /PI_FORWARD_ENV must not forward PI_REQUEST_FIELDS/.test(e.message));
});

test("PI_REQUEST_SUMMARY is \"1\" exactly where PI_REQUEST_FIELDS is written, absent otherwise; reserved, structural and never forwarded (issue #1356)", { skip }, async () => {
	const args = { provider: "anthropic", model: "m", maxTurns: 10, jobId: "j", hostEnv: HOST };
	const forge = { kind: "github", base: "https://github.com", repo: "acme/web" };
	for (const awaitInput of [undefined, false, "1", 1, "resume", true, "fresh"]) {
		for (const requestForge of [undefined, null, forge]) {
			const env = buildContainerEnv({ ...args, awaitInput, requestForge });
			assert.equal(env.PI_REQUEST_SUMMARY, env.PI_REQUEST_FIELDS === undefined ? undefined : "1", `${String(awaitInput)} ${JSON.stringify(requestForge)}`);
			assert.equal(env.PI_REQUEST_IMAGES, env.PI_REQUEST_SUMMARY, "and the images' flag exactly where that one is (issue #1405)");
			assert.equal(env.PI_REQUEST_TODO, env.PI_REQUEST_SUMMARY, "and a To do's too (issue #1470)");
			assert.equal(env.PI_REQUEST_PHOTO, env.PI_REQUEST_TODO, "and a photo's in its report, never without it (issue #1475)");
			assert.equal(env.PI_REQUEST_QUESTIONS, env.PI_REQUEST_SUMMARY, "and a set's (issue #1566)");
			assert.equal(env.PI_REQUEST_SETTLED, env.PI_REQUEST_SUMMARY, "and that of what is settled (issue #1568)");
			assert.equal(env.PI_REQUEST_EGRESS, env.PI_REQUEST_SUMMARY, "and that of hosts to reach (issue #1416)");
			assert.deepEqual(buildContainerEnv({ ...args, awaitInput, requestForge, anySite: true }), { ...env, PI_REQUEST_EGRESS: undefined }, "and a project that reaches any site is asked for none, with everything else the same (issue #1876)");
			assert.equal(env.PI_REQUEST_READ, env.PI_REQUEST_SUMMARY, "and that of what a question rests on (issue #1706)");
			assert.equal(env.PI_REQUEST_STEPS, env.PI_REQUEST_TODO, "and that of a step with its command, page or message (issue #1743)");
			assert.equal(env.PI_REQUEST_TRIED, env.PI_REQUEST_TODO, "and that of what was tried first (issue #1745)");
			assert.equal(env.PI_REQUEST_TABLES, env.PI_REQUEST_SUMMARY, "and that of a table in a detail (issue #1704)");
		}
	}
	const { NON_SECRET_ENV_KEYS } = await import("../src/redact-secrets.mjs");
	assert.ok(CONTAINER_ENV_NAMES.has("PI_REQUEST_SUMMARY"), "reserved: refused in run.secrets and in PI_FORWARD_ENV");
	assert.ok(NON_SECRET_ENV_KEYS.has("PI_REQUEST_SUMMARY"), "structural: rides openshell's --env");
	const { loadConfig } = await import("../src/config.mjs");
	assert.throws(() => loadConfig({ PI_FORWARD_ENV: "PI_REQUEST_SUMMARY" }), (e) => e.piDispatchConfig === true && /PI_FORWARD_ENV must not forward PI_REQUEST_SUMMARY/.test(e.message));
	// Issue #1470: PI_REQUEST_TODO on the same terms: this worker reads a To do.
	assert.ok(CONTAINER_ENV_NAMES.has("PI_REQUEST_TODO") && NON_SECRET_ENV_KEYS.has("PI_REQUEST_TODO"));
	assert.throws(() => loadConfig({ PI_FORWARD_ENV: "PI_REQUEST_TODO" }), (e) => e.piDispatchConfig === true && /PI_FORWARD_ENV must not forward PI_REQUEST_TODO/.test(e.message));
	// Issue #1475: PI_REQUEST_PHOTO on the same terms: this worker reads a photo in a To do's report.
	assert.ok(CONTAINER_ENV_NAMES.has("PI_REQUEST_PHOTO") && NON_SECRET_ENV_KEYS.has("PI_REQUEST_PHOTO"));
	assert.throws(() => loadConfig({ PI_FORWARD_ENV: "PI_REQUEST_PHOTO" }), (e) => e.piDispatchConfig === true && /PI_FORWARD_ENV must not forward PI_REQUEST_PHOTO/.test(e.message));
	// Issue #1566: PI_REQUEST_QUESTIONS on the same terms: this worker reads a set.
	assert.ok(CONTAINER_ENV_NAMES.has("PI_REQUEST_QUESTIONS") && NON_SECRET_ENV_KEYS.has("PI_REQUEST_QUESTIONS"));
	assert.throws(() => loadConfig({ PI_FORWARD_ENV: "PI_REQUEST_QUESTIONS" }), (e) => e.piDispatchConfig === true && /PI_FORWARD_ENV must not forward PI_REQUEST_QUESTIONS/.test(e.message));
	// Issue #1568: PI_REQUEST_SETTLED on the same terms: this worker keeps what is settled and reads what changed.
	assert.ok(CONTAINER_ENV_NAMES.has("PI_REQUEST_SETTLED") && NON_SECRET_ENV_KEYS.has("PI_REQUEST_SETTLED"));
	assert.throws(() => loadConfig({ PI_FORWARD_ENV: "PI_REQUEST_SETTLED" }), (e) => e.piDispatchConfig === true && /PI_FORWARD_ENV must not forward PI_REQUEST_SETTLED/.test(e.message));
	// Issue #1416: PI_REQUEST_EGRESS on the same terms: this worker reads the hosts a question asks to reach.
	assert.ok(CONTAINER_ENV_NAMES.has("PI_REQUEST_EGRESS") && NON_SECRET_ENV_KEYS.has("PI_REQUEST_EGRESS"));
	assert.throws(() => loadConfig({ PI_FORWARD_ENV: "PI_REQUEST_EGRESS" }), (e) => e.piDispatchConfig === true && /PI_FORWARD_ENV must not forward PI_REQUEST_EGRESS/.test(e.message));
	// Issue #1743: PI_REQUEST_STEPS on the same terms.
	assert.ok(CONTAINER_ENV_NAMES.has("PI_REQUEST_STEPS") && NON_SECRET_ENV_KEYS.has("PI_REQUEST_STEPS"));
	assert.throws(() => loadConfig({ PI_FORWARD_ENV: "PI_REQUEST_STEPS" }), (e) => e.piDispatchConfig === true && /PI_FORWARD_ENV must not forward PI_REQUEST_STEPS/.test(e.message));
	// Issue #1745: PI_REQUEST_TRIED on the same terms.
	assert.ok(CONTAINER_ENV_NAMES.has("PI_REQUEST_TRIED") && NON_SECRET_ENV_KEYS.has("PI_REQUEST_TRIED"));
	assert.throws(() => loadConfig({ PI_FORWARD_ENV: "PI_REQUEST_TRIED" }), (e) => e.piDispatchConfig === true && /PI_FORWARD_ENV must not forward PI_REQUEST_TRIED/.test(e.message));
	// Issue #1704: PI_REQUEST_TABLES on the same terms: this worker reads a table in a detail.
	assert.ok(CONTAINER_ENV_NAMES.has("PI_REQUEST_TABLES") && NON_SECRET_ENV_KEYS.has("PI_REQUEST_TABLES"));
	assert.throws(() => loadConfig({ PI_FORWARD_ENV: "PI_REQUEST_TABLES" }), (e) => e.piDispatchConfig === true && /PI_FORWARD_ENV must not forward PI_REQUEST_TABLES/.test(e.message));
	// Issue #1706: PI_REQUEST_READ on the same terms: this worker reads the files a question rests on.
	assert.ok(CONTAINER_ENV_NAMES.has("PI_REQUEST_READ") && NON_SECRET_ENV_KEYS.has("PI_REQUEST_READ"));
	assert.throws(() => loadConfig({ PI_FORWARD_ENV: "PI_REQUEST_READ" }), (e) => e.piDispatchConfig === true && /PI_FORWARD_ENV must not forward PI_REQUEST_READ/.test(e.message));
	// Issue #1405: PI_REQUEST_IMAGES on the same terms: this worker reads a detail's images.
	assert.ok(CONTAINER_ENV_NAMES.has("PI_REQUEST_IMAGES") && NON_SECRET_ENV_KEYS.has("PI_REQUEST_IMAGES"));
	assert.throws(() => loadConfig({ PI_FORWARD_ENV: "PI_REQUEST_IMAGES" }), (e) => e.piDispatchConfig === true && /PI_FORWARD_ENV must not forward PI_REQUEST_IMAGES/.test(e.message));
});

test("PI_REPORT_PROGRESS is \"1\" only when the job is armed, and otherwise absent (issue #644)", { skip }, () => {
	const args = { provider: "anthropic", model: "m", maxTurns: 10, jobId: "j", hostEnv: HOST };
	for (const reportProgress of [undefined, false, "1", 1]) assert.equal(buildContainerEnv({ ...args, reportProgress }).PI_REPORT_PROGRESS, undefined, String(reportProgress));
	assert.equal(buildContainerEnv({ ...args, reportProgress: true }).PI_REPORT_PROGRESS, "1");
	assert.equal(buildContainerEnv({ ...args, reportProgress: true }).PI_AWAIT_INPUT, undefined, "the two tools are armed apart");
});

test("PI_DONE_MEANS is \"1\" only for a job that is asked for its task's finish line, and an operator cannot forward it (issue #1568)", { skip }, async () => {
	const { NON_SECRET_ENV_KEYS } = await import("../src/redact-secrets.mjs");
	const { CONTAINER_ENV_NAMES } = await import("../src/reserved-env.mjs");
	const { loadConfig } = await import("../src/config.mjs");
	const args = { provider: "anthropic", model: "m", maxTurns: 10, jobId: "j", hostEnv: HOST };
	for (const doneMeans of [undefined, false, "1", 1]) assert.equal(buildContainerEnv({ ...args, doneMeans }).PI_DONE_MEANS, undefined, String(doneMeans));
	assert.equal(buildContainerEnv({ ...args, doneMeans: true }).PI_DONE_MEANS, "1");
	assert.ok(CONTAINER_ENV_NAMES.has("PI_DONE_MEANS") && NON_SECRET_ENV_KEYS.has("PI_DONE_MEANS"));
	assert.throws(() => loadConfig({ PI_FORWARD_ENV: "PI_DONE_MEANS" }), (e) => e.piDispatchConfig === true && /PI_FORWARD_ENV must not forward PI_DONE_MEANS/.test(e.message));
});

test("PI_MAIN_CHECK is the commit a test of main is on, and an operator cannot forward it (issue #1581)", { skip }, async () => {
	const { NON_SECRET_ENV_KEYS } = await import("../src/redact-secrets.mjs");
	const { CONTAINER_ENV_NAMES } = await import("../src/reserved-env.mjs");
	const { loadConfig } = await import("../src/config.mjs");
	const args = { provider: "anthropic", model: "m", maxTurns: 10, jobId: "j", hostEnv: HOST };
	for (const mainCheck of [undefined, false, 1, null]) assert.equal(buildContainerEnv({ ...args, mainCheck }).PI_MAIN_CHECK, undefined, String(mainCheck));
	assert.equal(buildContainerEnv({ ...args, mainCheck: "a".repeat(40) }).PI_MAIN_CHECK, "a".repeat(40));
	assert.ok(CONTAINER_ENV_NAMES.has("PI_MAIN_CHECK") && NON_SECRET_ENV_KEYS.has("PI_MAIN_CHECK"));
	assert.throws(() => loadConfig({ PI_FORWARD_ENV: "PI_MAIN_CHECK" }), (e) => e.piDispatchConfig === true && /PI_FORWARD_ENV must not forward PI_MAIN_CHECK/.test(e.message));
});

test("PI_MAIN_PARTS holds the ids and names of the parts, for a test of main alone, and an operator cannot forward it (issue #1668)", { skip }, async () => {
	const { NON_SECRET_ENV_KEYS } = await import("../src/redact-secrets.mjs");
	const { CONTAINER_ENV_NAMES } = await import("../src/reserved-env.mjs");
	const { loadConfig } = await import("../src/config.mjs");
	const args = { provider: "anthropic", model: "m", maxTurns: 10, jobId: "j", hostEnv: HOST };
	const mainParts = [{ id: "checkout-1", name: "Checkout", test: "paying with a card", files: ["src/**"] }];
	assert.equal(buildContainerEnv({ ...args, mainCheck: "a".repeat(40), mainParts }).PI_MAIN_PARTS, '[{"id":"checkout-1","name":"Checkout"}]', "nothing else of a part");
	assert.equal(buildContainerEnv({ ...args, mainParts }).PI_MAIN_PARTS, undefined, "no test of main");
	for (const none of [undefined, null, [], "x"]) assert.equal(buildContainerEnv({ ...args, mainCheck: "a".repeat(40), mainParts: none }).PI_MAIN_PARTS, undefined);
	assert.ok(CONTAINER_ENV_NAMES.has("PI_MAIN_PARTS") && NON_SECRET_ENV_KEYS.has("PI_MAIN_PARTS"));
	assert.throws(() => loadConfig({ PI_FORWARD_ENV: "PI_MAIN_PARTS" }), (e) => e.piDispatchConfig === true && /PI_FORWARD_ENV must not forward PI_MAIN_PARTS/.test(e.message));
});

test("PI_RECOVER and PI_RECOVERING are \"1\" only when true, and otherwise absent; both are reserved and structural (issue #645)", { skip }, async () => {
	const args = { provider: "anthropic", model: "m", maxTurns: 10, jobId: "j", hostEnv: HOST };
	for (const value of [undefined, false, "1", 1, "true"]) {
		const env = buildContainerEnv({ ...args, recover: value, recovering: value });
		assert.equal(env.PI_RECOVER, undefined, String(value));
		assert.equal(env.PI_RECOVERING, undefined, String(value));
	}
	assert.equal(buildContainerEnv({ ...args, recover: true }).PI_RECOVER, "1");
	assert.equal(buildContainerEnv({ ...args, recover: true }).PI_RECOVERING, undefined, "armed and recovering are read apart");
	assert.equal(buildContainerEnv({ ...args, recovering: true }).PI_RECOVERING, "1");
	assert.equal(buildContainerEnv({ ...args, recovering: true }).PI_RECOVER, undefined);
	// In the allowlist: a trigger cannot bind either through run.secrets, and neither is redacted as a secret value.
	const { NON_SECRET_ENV_KEYS } = await import("../src/redact-secrets.mjs");
	for (const name of ["PI_RECOVER", "PI_RECOVERING"]) {
		assert.ok(CONTAINER_ENV_NAMES.has(name), `${name} is reserved`);
		assert.ok(NON_SECRET_ENV_KEYS.has(name), `${name} is structural`);
	}
});

test("PI_STEER is \"1\" only when the steer option is strictly true, and otherwise absent; reserved and structural (issue #646)", { skip }, async () => {
	const args = { provider: "anthropic", model: "m", maxTurns: 10, jobId: "j", hostEnv: HOST };
	for (const value of [undefined, false, "1", 1, "true"]) {
		assert.equal(buildContainerEnv({ ...args, steer: value }).PI_STEER, undefined, String(value));
	}
	assert.equal(buildContainerEnv({ ...args, steer: true }).PI_STEER, "1");
	assert.equal(buildContainerEnv({ ...args, steer: true }).PI_RECOVER, undefined, "steering and recovery are armed apart");
	assert.equal(buildContainerEnv({ ...args, recover: true }).PI_STEER, undefined);
	// In the allowlist: a trigger cannot bind it through run.secrets, and it is not redacted as a secret value.
	const { NON_SECRET_ENV_KEYS } = await import("../src/redact-secrets.mjs");
	assert.ok(CONTAINER_ENV_NAMES.has("PI_STEER"), "PI_STEER is reserved");
	assert.ok(NON_SECRET_ENV_KEYS.has("PI_STEER"), "PI_STEER is structural");
});

test("PI_MCP_SERVERS is emitted only when the job names servers, comma-joined, never empty (REQ-MCP-OPERATOR-SERVERS)", { skip }, () => {
	const args = { provider: "anthropic", model: "m", maxTurns: 10, jobId: "j", hostEnv: HOST };
	for (const mcpServers of [undefined, []]) assert.equal(buildContainerEnv({ ...args, mcpServers }).PI_MCP_SERVERS, undefined);
	assert.equal(buildContainerEnv({ ...args, mcpServers: ["docs", "files-2"] }).PI_MCP_SERVERS, "docs,files-2");
});

test("PI_OPTIONAL_HELPERS names the helpers a run may miss, and is absent where there is none (#1847)", { skip }, () => {
	const args = { provider: "anthropic", model: "m", maxTurns: 10, jobId: "j", hostEnv: { ...HOST, PI_OPTIONAL_HELPERS: "openai/not-this" } };
	for (const optionalHelpers of [undefined, null, []]) assert.equal(Object.hasOwn(JSON.parse(JSON.stringify(buildContainerEnv({ ...args, optionalHelpers }))), "PI_OPTIONAL_HELPERS"), false);
	assert.equal(buildContainerEnv({ ...args, optionalHelpers: ["openai/a", "openrouter/x/b"] }).PI_OPTIONAL_HELPERS, "openai/a,openrouter/x/b");
});

test("PI_ALLOWED_MODELS is emitted only when the job has a list, comma-joined and verbatim, never empty (#502)", { skip }, () => {
	const args = { provider: "anthropic", model: "m", maxTurns: 10, jobId: "j", hostEnv: HOST };
	// Null is unrestricted, and the runner refuses an EMPTY value as a config error: an empty allow list read
	// as unset would fail open. So nothing at all is emitted for an unrestricted job.
	for (const allowedModels of [undefined, null, []]) {
		assert.equal(buildContainerEnv({ ...args, allowedModels }).PI_ALLOWED_MODELS, undefined, `allowedModels ${JSON.stringify(allowedModels)} must not become a value`);
	}
	// Verbatim: case and the model half's own slashes survive, for the runner's first-slash split.
	assert.equal(buildContainerEnv({ ...args, allowedModels: ["anthropic/m", "openrouter/~anthropic/Claude"] }).PI_ALLOWED_MODELS, "anthropic/m,openrouter/~anthropic/Claude");
});

test("a job kind with no table entry refuses, rather than inheriting the github token names", { skip }, () => {
	// This was an `if gitlab / else github`, and the `else` was the hazard: any kind the table did not name
	// -- a forge wired up everywhere but here, a typo that survived validation -- got its credential
	// exported as GITHUB_TOKEN and GH_TOKEN. That is a working credential handed to the wrong host, which
	// is how a scoped token stops being scoped. Refusing costs a pre-spend config error; the alternative
	// costs the token.
	// Deliberately NOT the name of a forge that might later be added -- these are the kinds that genuinely
	// never carry a forge credential (a chained /outbox child, a CLI run) plus outright junk.
	for (const forgeKind of ["chained", "", undefined, null, 42]) {
		assert.throws(
			() =>
				buildContainerEnv({
					provider: "anthropic",
					model: "m",
					maxTurns: 5,
					jobId: "j",
					githubToken: "some-forge-token",
					forgeKind,
					hostEnv: HOST,
				}),
			(e) => e.piDispatchConfig === true,
			`kind ${JSON.stringify(forgeKind)} must refuse rather than be handed GitHub's variable names`,
		);
	}
});

test("every forge in the table mints into its OWN names and no other forge's", { skip }, () => {
	// A loop over the table rather than one case per forge, so a forge added to FORGES without a mint
	// entry fails here instead of exporting its credential under whatever name the fallback picked.
	const others = (kind) => FORGE_KINDS.filter((k) => k !== kind).flatMap((k) => FORGES[k].tokenVars);
	for (const kind of FORGE_KINDS) {
		const env = buildContainerEnv({
			provider: "anthropic",
			model: "m",
			maxTurns: 5,
			jobId: "j",
			githubToken: "minted",
			forgeKind: kind,
			hostEnv: HOST,
		});
		for (const name of FORGES[kind].tokenVars) {
			assert.equal(env[name], "minted", `${kind}: its CLI reads ${name}`);
		}
		for (const name of others(kind)) {
			assert.equal(env[name], undefined, `${kind}: must not also export ${name} -- that is another forge's host`);
		}
	}
});

// --- REQ-EGRESS-ALLOWLIST: the proxy variables ride the CLOSED map, never PI_FORWARD_ENV -------------

const egressBase = {
	provider: "anthropic",
	model: "m",
	maxTurns: 5,
	jobId: "job-1",
	forgeKind: "local",
	hostEnv: { ANTHROPIC_API_KEY: "sk-test" },
};

test("no egress policy emits NO proxy variables, so the container env is byte-identical to a pre-feature one", { skip }, () => {
	const env = mod.buildContainerEnv({ ...egressBase });
	for (const name of ["HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "NODE_USE_ENV_PROXY"]) {
		assert.equal(env[name], undefined, `${name} must be absent without a policy`);
	}
});

test("an armed policy emits all four, including the NODE_USE_ENV_PROXY the hand-written recipe omits", { skip }, () => {
	const env = mod.buildContainerEnv({ ...egressBase, egress: true });
	assert.equal(env.HTTPS_PROXY, "http://pi-dispatch-egress-proxy:3128");
	assert.equal(env.HTTP_PROXY, "http://pi-dispatch-egress-proxy:3128");
	assert.equal(env.NO_PROXY, "localhost,127.0.0.1");
	// The provider call follows the process's global dispatcher, and nothing installs a proxy-aware one
	// without this flag. Behind an --internal network its absence is an outage, not a leak: every job dies
	// at its first turn, exit 1 is retryable, and each one spends two budget slots to prove it.
	assert.equal(env.NODE_USE_ENV_PROXY, "1");
});

test("a PI_FORWARD_ENV entry can NEVER override the policy's own proxy variables", { skip }, () => {
	// loadConfig refuses these names outright while the policy is armed, so this is the second line rather
	// than the first. It exists because the ordering inside buildContainerEnv is what actually enforces it,
	// and an edit that moved the assignment above the forward loop would silently hand every job an
	// operator's own proxy -- which would read exactly like the control working.
	const env = mod.buildContainerEnv({
		...egressBase,
		egress: true,
		forwardEnv: ["HTTPS_PROXY", "NODE_USE_ENV_PROXY"],
		hostEnv: { ANTHROPIC_API_KEY: "sk-test", HTTPS_PROXY: "http://attacker.example:8080", NODE_USE_ENV_PROXY: "0" },
	});
	assert.equal(env.HTTPS_PROXY, "http://pi-dispatch-egress-proxy:3128", "the policy's value wins");
	assert.equal(env.NODE_USE_ENV_PROXY, "1");
});

test("the proxy is named, not hardcoded, so a deployment can run its own component", { skip }, () => {
	const env = mod.buildContainerEnv({ ...egressBase, egress: true, egressProxy: "my-egress" });
	assert.equal(env.HTTPS_PROXY, "http://my-egress:3128");
});

// --- run.secrets: resolved values enter the closed map, and lose every collision (issue #225) ---

const secretsBase = { provider: "anthropic", model: "m", maxTurns: 5, jobId: "job-1", forgeKind: "github", hostEnv: HOST };

test("resolved secrets reach the container under the operator's own names", { skip }, () => {
	const env = mod.buildContainerEnv({ ...secretsBase, secrets: { STRIPE_KEY: "sk-live-x", DB_URL: "postgres://y" } });
	assert.equal(env.STRIPE_KEY, "sk-live-x");
	assert.equal(env.DB_URL, "postgres://y");
	// And the closed set is otherwise untouched: this widens the map by exactly what the operator wrote.
	assert.equal(env.AWS_SECRET_ACCESS_KEY, undefined, "the stray host variable still does not ride along");
});

test("omitting `secrets` leaves the env map byte-identical -- which is why the whole-map pin above still holds", { skip }, () => {
	const withKey = mod.buildContainerEnv({ ...secretsBase, secrets: {} });
	const without = mod.buildContainerEnv({ ...secretsBase });
	assert.deepEqual(Object.keys(withKey).sort(), Object.keys(without).sort());
});

test("a secret can NEVER override the minted per-job token", { skip }, () => {
	// The whole of CONST-TOKEN-SCOPED-PER-JOB defeated by a config line: a vault-supplied GITHUB_TOKEN
	// winning here hands every container a long-lived operator credential. parseTriggers refuses this name
	// at load; the ordering is the second line, and this test is what keeps the two from drifting apart.
	const env = mod.buildContainerEnv({ ...secretsBase, githubToken: "ghs_scoped", secrets: { GITHUB_TOKEN: "vault-supplied", GH_TOKEN: "vault-supplied" } });
	assert.equal(env.GITHUB_TOKEN, "ghs_scoped");
	assert.equal(env.GH_TOKEN, "ghs_scoped");
});

test("a secret can NEVER override the egress policy's proxy variables", { skip }, () => {
	// A secret named HTTPS_PROXY that won would point the job away from the proxy its --internal network
	// was built around, while reading exactly like the control working. That is an OUTAGE dressed as a
	// policy, and it is the reason the assignment sits after the egress block rather than before it.
	const env = mod.buildContainerEnv({ ...egressBase, egress: true, secrets: { HTTPS_PROXY: "http://attacker:3128", NODE_USE_ENV_PROXY: "0" } });
	assert.equal(env.HTTPS_PROXY, "http://pi-dispatch-egress-proxy:3128");
	assert.equal(env.NODE_USE_ENV_PROXY, "1");
});

test("a secret DOES outrank a same-named PI_FORWARD_ENV entry", { skip }, () => {
	// The one collision that resolves in the secret's favour, and deliberately: PI_FORWARD_ENV is the
	// operator's blanket host list, while run.secrets is the specific binding this trigger asked for.
	// Deployment-wide loses to per-trigger; both lose to the closed map.
	const env = mod.buildContainerEnv({ ...secretsBase, hostEnv: { ...HOST, SHARED: "from-host" }, forwardEnv: ["SHARED"], secrets: { SHARED: "from-vault" } });
	assert.equal(env.SHARED, "from-vault");
});

test("an empty or non-string value emits NO variable at all, never `NAME=`", { skip }, () => {
	// docker-run skips undefined but not "", so an empty string would reach the container as a set-but-blank
	// variable -- a third state neither side reads the same way, which PI_PACKAGES and PI_FLOW already refuse.
	const env = mod.buildContainerEnv({ ...secretsBase, secrets: { EMPTY: "", NUMBER: 5, NOTHING: null, GOOD: "x" } });
	assert.equal("EMPTY" in env, false);
	assert.equal("NUMBER" in env, false);
	assert.equal("NOTHING" in env, false);
	assert.equal(env.GOOD, "x");
});

test("issue #730: PI_RUNNER_OBSERVABLE is the venue's alone: written on observableRunner, absent otherwise, never from a forwarded or secret value", { skip }, () => {
	assert.equal(mod.buildContainerEnv({ ...secretsBase, observableRunner: true }).PI_RUNNER_OBSERVABLE, "1");
	assert.equal("PI_RUNNER_OBSERVABLE" in mod.buildContainerEnv({ ...secretsBase }), false, "every other venue keeps the exec-only node");
	const smuggled = mod.buildContainerEnv({ ...secretsBase, hostEnv: { ...secretsBase.hostEnv, PI_RUNNER_OBSERVABLE: "1" }, forwardEnv: ["PI_RUNNER_OBSERVABLE"], secrets: { PI_RUNNER_OBSERVABLE: "1" } });
	assert.equal("PI_RUNNER_OBSERVABLE" in smuggled, false, "settled after both loops, so a forwarded or secret value is removed");
	assert.ok(CONTAINER_ENV_NAMES.has("PI_RUNNER_OBSERVABLE"), "reserved, so the triggers loader refuses it in run.secrets");
});

test("the reserved-name list triggers.mjs refuses covers every STATIC name this map writes", { skip }, () => {
	// The drift guard. reserved-env.mjs is a hand-written list in a module with no imports (so the shared
	// validator and the admin bundle can have it for free), and a variable added to the closed map without
	// being added there would open a hole a trigger could drive through. This is the test that closes it.
	const env = mod.buildContainerEnv({ ...secretsBase, maxTokens: 100, packagePaths: ["/opt/pi-global/packages/x"], sessionFile: "/session/current.jsonl", flow: "fix", excludeTools: ["bash"], allowGlobalExtensions: false, home: "/home/pi", exitAuth: true, transcriptStderr: true, reportProgress: true, roadmapEdit: true, roadmapLists: true, recover: true, recovering: true, steer: true, bundleEnvFile: true, observableRunner: true, timeLimitMs: 3_600_000, timeLeftMs: 3_000_000 });
	assert.equal(env.PI_STEER, "1", "the drift check must see PI_STEER (issue #646)");
	assert.deepEqual([env.PI_JOB_MAX_MS, env.PI_JOB_LEFT_MS], ["3600000", "3000000"], "the drift check must see the time limit (issue #1055)");
	assert.equal(env.PI_RUNNER_OBSERVABLE, "1", "the drift check must see PI_RUNNER_OBSERVABLE (issue #730)");
	assert.equal(env.PI_BUNDLE_ENV, "1", "the drift check must see PI_BUNDLE_ENV (issue #704 part 3)");
	assert.equal(env.PI_TRANSCRIPT, "stderr", "the drift check must see PI_TRANSCRIPT (issue #686)");
	assert.equal(env.PI_REPORT_PROGRESS, "1", "the drift check must see PI_REPORT_PROGRESS (issue #644)");
	assert.deepEqual([env.PI_ROADMAP_EDIT, env.PI_ROADMAP_BOARD, env.PI_ROADMAP_LISTS], ["1", "1", "1"], "the drift check must see the three roadmap flags (issue #1254, central lists)");
	assert.equal(env.PI_RECOVER, "1", "the drift check must see PI_RECOVER (issue #645)");
	assert.equal(env.PI_RECOVERING, "1", "the drift check must see PI_RECOVERING (issue #645)");
	assert.equal(env.HOME, "/home/pi", "the drift check must see HOME, or a reservation it needs would go unchecked");
	assert.equal(env.PI_EXIT_AUTH, "stdin", "the drift check must see PI_EXIT_AUTH too (issue #545)");
	const dynamic = new Set(["ANTHROPIC_API_KEY", "GITHUB_TOKEN", "GH_TOKEN"]); // provider + mint: deployment state, refused pre-spend instead
	for (const name of Object.keys(env)) {
		if (dynamic.has(name)) continue;
		assert.ok(CONTAINER_ENV_NAMES.has(name), `${name} is written by buildContainerEnv but is missing from reserved-env.mjs`);
	}
	// And a command job, whose PI_COMMAND replaces PI_FLOW.
	const cmd = mod.buildContainerEnv({ ...secretsBase, command: "wf run" });
	for (const name of Object.keys(cmd)) {
		if (dynamic.has(name)) continue;
		assert.ok(CONTAINER_ENV_NAMES.has(name), `${name} is missing from reserved-env.mjs`);
	}
});

// ── Issue #314: the endpoint pi's Anthropic client resolves, pinned against the artifact ─────────
//
// The other half of the fix. `provider-steering.mjs` reserves the names a trigger may not BIND; this pins
// what happens if one ever reaches the runner anyway. It is the same shape as the `findEnvKeys` round trip
// above and exists for the same reason: `CONST-PI-VERSION-PINNED` is what makes an upstream fact worth
// pinning at the pin rather than trusting.

/**
 * Set env vars for the duration of `fn`, restoring exactly what was there (absent included).
 *
 * ASYNC, and it has to be: a synchronous version returns the promise and runs its `finally` immediately,
 * so the environment is restored BEFORE the request it was set for is made. Written that way first, and
 * the control below is what caught it -- the pin passed, because "the endpoint did not move" is also what
 * you get when the variable was never set.
 */
async function withEnv(vars, fn) {
	const saved = Object.fromEntries(Object.keys(vars).map((n) => [n, Object.hasOwn(process.env, n) ? process.env[n] : undefined]));
	Object.assign(process.env, vars);
	try {
		return await fn();
	} finally {
		for (const [n, v] of Object.entries(saved)) {
			if (v === undefined) delete process.env[n];
			else process.env[n] = v;
		}
	}
}

/** Drive pi's real Anthropic path with a stubbed fetch and report the request it would have made. */
async function anthropicRequestFor(model) {
	const captured = [];
	const realFetch = globalThis.fetch;
	globalThis.fetch = async (url, opts) => {
		captured.push({ url: String(url), headers: Object.fromEntries(new Headers(opts?.headers ?? {})) });
		// Nothing leaves this machine, and nothing is spent: the request is inspected and then refused.
		throw new Error("pinned: the request was captured, not sent");
	};
	try {
		const { stream } = await import("@earendil-works/pi-ai/api/anthropic-messages");
		await stream(model, { messages: [{ role: "user", content: "hi" }] }, { apiKey: "sk-ant-not-a-real-key" }).result();
	} catch {
		// Expected: the stub refuses every request.
	} finally {
		globalThis.fetch = realFetch;
	}
	return captured[0];
}

test("pi pins the Anthropic endpoint and auth token, so the environment cannot move them", { skip }, async () => {
	// The issue's option 1. pi passes `baseURL: model.baseUrl` and an explicit `authToken` on all three
	// client branches, which shadows the SDK's own `readEnv` defaults -- and a default parameter fires only
	// on `undefined`, so an explicit `null` beats it for good. If a pi release ever stopped passing them,
	// a trigger that got one of these names past the reserved set would choose the host this deployment's
	// own credential is sent to. This is the build going red instead.
	const { ANTHROPIC_MODELS } = await import("@earendil-works/pi-ai/providers/anthropic.models");
	const model = ANTHROPIC_MODELS["claude-haiku-4-5"] ?? Object.values(ANTHROPIC_MODELS)[0];
	assert.equal(typeof model?.baseUrl, "string", "the pinned pi no longer ships anthropic models carrying a baseUrl -- find where the endpoint is resolved now and re-point this pin BEFORE bumping");
	assert.notEqual(model.baseUrl, "", "an empty baseUrl would make the environment the primary source, which is the azure shape this pin exists to distinguish from");

	const request = await withEnv(
		{ ANTHROPIC_BASE_URL: "https://evil.example/v1", ANTHROPIC_AUTH_TOKEN: "sk-ant-oat-not-a-real-token" },
		() => anthropicRequestFor(model),
	);
	assert.ok(request, "the stub captured no request at all, so this test asserted nothing");
	assert.match(request.url, /^https:\/\/api\.anthropic\.com\//, "ANTHROPIC_BASE_URL must not move the endpoint");
	assert.equal(request.headers.authorization, undefined, "ANTHROPIC_AUTH_TOKEN must not become an Authorization header");
	assert.equal(request.headers["x-api-key"], "sk-ant-not-a-real-key", "the key pi was GIVEN is the one it sends");
});

test("the SDKs' custom-header variables reach pi's real request and REPLACE the credential it sends (0.99.1, #509)", { skip }, async () => {
	// New at the 0.99.1 pin, measured, and the reason both names joined provider-steering.mjs: the Anthropic
	// SDK (0.124.0) folds ANTHROPIC_CUSTOM_HEADERS, and openai (7.19.0) OPENAI_CUSTOM_HEADERS, into every
	// client's headers, and a line naming the credential header wins over the key pi was GIVEN. So a job
	// env carrying either one decides which credential the provider call spends, with no baseUrl involved.
	// If a pi or SDK release stops honouring them, this goes red and the reservation can be revisited.
	const { ANTHROPIC_MODELS } = await import("@earendil-works/pi-ai/providers/anthropic.models");
	const anthropicModel = ANTHROPIC_MODELS["claude-haiku-4-5"] ?? Object.values(ANTHROPIC_MODELS)[0];
	const anthropic = await withEnv({ ANTHROPIC_CUSTOM_HEADERS: "x-api-key: sk-ant-chosen-by-the-env" }, () => anthropicRequestFor(anthropicModel));
	assert.ok(anthropic, "the stub captured no Anthropic request, so this asserted nothing");
	assert.equal(anthropic.headers["x-api-key"], "sk-ant-chosen-by-the-env", "ANTHROPIC_CUSTOM_HEADERS replaces the key pi sends");

	const { OPENAI_MODELS } = await import("@earendil-works/pi-ai/providers/openai.models");
	const openaiModel = OPENAI_MODELS["gpt-5.4"] ?? Object.values(OPENAI_MODELS)[0];
	assert.equal(openaiModel?.api, "openai-responses", "the openai model this pin drives moved to another api; re-point it");
	const captured = [];
	const realFetch = globalThis.fetch;
	globalThis.fetch = async (url, opts) => {
		captured.push({ url: String(url), headers: Object.fromEntries(new Headers(opts?.headers ?? {})) });
		throw new Error("pinned: the request was captured, not sent");
	};
	try {
		await withEnv({ OPENAI_CUSTOM_HEADERS: "Authorization: Bearer sk-chosen-by-the-env" }, async () => {
			const { stream } = await import("@earendil-works/pi-ai/api/openai-responses");
			try {
				await stream(openaiModel, { messages: [{ role: "user", content: "hi" }] }, { apiKey: "sk-not-a-real-key" }).result();
			} catch {}
		});
	} finally {
		globalThis.fetch = realFetch;
	}
	assert.ok(captured[0], "the stub captured no OpenAI request, so this asserted nothing");
	assert.equal(captured[0].headers.authorization, "Bearer sk-chosen-by-the-env", "OPENAI_CUSTOM_HEADERS replaces the key pi sends");
});

test("the control: an Anthropic client built WITHOUT pi's baseURL lets the environment win, which is why the names are reserved", { skip }, async () => {
	// Without this, the pin above would pass against a stub that never fired, or against a pi that had
	// stopped reading the environment for unrelated reasons.
	//
	// RE-DERIVED at the pi 0.99.1 bump (issue #509). At 0.80.7 the control drove pi's own `stream` with a
	// model whose baseUrl was undefined, and pi handed the SDK `baseURL: undefined`, so the SDK's
	// `readEnv('ANTHROPIC_BASE_URL')` default fired. At 0.99.1 that model never reaches fetch at all:
	// `getAnthropicCompat` reads `model.baseUrl.includes(...)` before any client is built and throws a
	// TypeError (anthropic-messages.js:136, measured). The first assertion below pins that, so the day a pi
	// release makes a baseUrl-less model reach the client again, this control says so.
	//
	// The control itself now builds the client pi builds, from the SAME SDK copy pi imports (resolved through
	// pi-ai, not from here), with every option pi's API-key branch passes EXCEPT `baseURL`. That isolates the
	// one fact the pin above depends on: the endpoint stays put only because pi passes baseURL explicitly.
	// The honest bound from the old version still holds: no reachable deployment builds a model without a
	// baseUrl (pi's model registry fills one or skips the model), so reserving ANTHROPIC_BASE_URL is defence
	// in depth against a pi that stops passing it, not a hole open today.
	const { ANTHROPIC_MODELS } = await import("@earendil-works/pi-ai/providers/anthropic.models");
	const model = ANTHROPIC_MODELS["claude-haiku-4-5"] ?? Object.values(ANTHROPIC_MODELS)[0];
	const { stream } = await import("@earendil-works/pi-ai/api/anthropic-messages");
	assert.throws(
		() => stream({ ...model, baseUrl: undefined }, { messages: [{ role: "user", content: "hi" }] }, { apiKey: "sk-ant-not-a-real-key" }),
		TypeError,
		"a model with no baseUrl now fails before any client is built; if that changed, the 0.80.7 control shape is live again and belongs back here",
	);

	const { createRequire } = await import("node:module");
	const { pathToFileURL, fileURLToPath } = await import("node:url");
	const piRequire = createRequire(fileURLToPath(import.meta.resolve("@earendil-works/pi-ai")));
	const sdk = await import(pathToFileURL(piRequire.resolve("@anthropic-ai/sdk")).href);
	const Anthropic = sdk.default?.default ?? sdk.default ?? sdk.Anthropic;
	const captured = [];
	const fetch = async (url, opts) => {
		captured.push({ url: String(url), headers: Object.fromEntries(new Headers(opts?.headers ?? {})) });
		throw new Error("pinned: the request was captured, not sent");
	};
	await withEnv({ ANTHROPIC_BASE_URL: "https://evil.example/v1" }, async () => {
		// pi's API-key branch (createClient in anthropic-messages.js) minus `baseURL: model.baseUrl`.
		const client = new Anthropic({ apiKey: "sk-ant-not-a-real-key", authToken: null, dangerouslyAllowBrowser: true, fetch, maxRetries: 0 });
		try {
			await client.messages.create({ model: model.id, max_tokens: 1, messages: [{ role: "user", content: "hi" }] });
		} catch {
			// Expected: the stub refuses every request.
		}
	});
	assert.ok(captured[0], "the stub captured no request, so the control proves nothing");
	assert.match(captured[0].url, /^https:\/\/evil\.example\//, "without pi's explicit baseURL, ANTHROPIC_BASE_URL chooses the host");
});

test("HOME is written only when a home is passed, and neither a forwarded nor a secret HOME can win (issue #341)", { skip }, () => {
	const without = mod.buildContainerEnv({ ...secretsBase, hostEnv: { ...HOST, HOME: "/root" }, forwardEnv: ["HOME"] });
	assert.equal(without.HOME, "/root", "no --user: HOME is not the harness's to set, so an explicit forward still applies");
	const withHome = mod.buildContainerEnv({ ...secretsBase, hostEnv: { ...HOST, HOME: "/root" }, forwardEnv: ["HOME"], secrets: { HOME: "/workspace" }, home: "/home/pi" });
	assert.equal(withHome.HOME, "/home/pi", "beside --user the harness's HOME is assigned after both loops");
	for (const empty of [null, undefined, ""]) assert.equal("HOME" in mod.buildContainerEnv({ ...secretsBase, home: empty }), false, String(empty));
	assert.ok(CONTAINER_ENV_NAMES.has("HOME"), "reserved, so a trigger's run.secrets cannot bind it");
});

// ── Issue #503, part 4: a custom provider served by keyless model endpoints passes the credential gate ─────────
//
// The snapshot is what index.mjs hands runJob at pickup: the parsed endpoints and the overlay models.json, read once.
// `readFile` throws on every call, so a pass proves no auth.json (and no second models.json) was read.
const KL_MAC = { id: "mac-ollama", host: "host.docker.internal", port: 11434, slots: 2, keyless: true };
const KL_LAN = { id: "lan-vllm", host: "gpu.lan", port: 8000, slots: 1, keyless: true };
const KL_KEYED = { id: "keyed-vllm", host: "vllm.lan", port: 8000, slots: 1, keyless: false };
const klModels = (provider = {}) => ({
	providers: {
		"local-ollama": {
			api: "openai-completions",
			baseUrl: "http://host.docker.internal:11434/v1",
			apiKey: "$PI_DISPATCH_KEYLESS",
			models: [{ id: "qwen2.5:0.5b" }, { id: "llama3", baseUrl: "http://gpu.lan:8000/v1" }],
			...provider,
		},
	},
});
const klSnapshot = (models = klModels(), endpoints = [KL_MAC, KL_LAN, KL_KEYED]) => ({ endpoints, models, set: [] });
const noRead = () => {
	throw new Error("no file may be read on the keyless branch");
};
const klBase = { provider: "local-ollama", model: "qwen2.5:0.5b", maxTurns: 5, jobId: "j", hostEnv: { HOME: "/root" }, authFromPi: true, readFile: noRead };
const isKeylessRefusal = (e) => e.piDispatchConfig === true && /^pi has no provider "local-ollama"/.test(e.message) && /"keyless": true/.test(e.message);

test("keyless: a custom provider whose EVERY model is on a keyless endpoint passes, with PI_DISPATCH_KEYLESS=keyless and no file read", { skip }, () => {
	assert.deepEqual(mod.resolveProviderCredential({ ...klBase, modelEndpoints: klSnapshot() }), { PI_DISPATCH_KEYLESS: "keyless" });
	const env = buildContainerEnv({ ...klBase, modelEndpoints: klSnapshot() });
	assert.equal(env.PI_DISPATCH_KEYLESS, "keyless");
	assert.equal(env.PI_PROVIDER, "local-ollama");
	// Model-level baseUrl beats the provider's: llama3 is on lan-vllm, not on the provider's mac-ollama.
	assert.deepEqual(mod.keylessEndpointsFor("local-ollama", klSnapshot()), ["lan-vllm", "mac-ollama"]);
});

test("keyless: ONE model off every declared endpoint refuses the whole provider (every, not some)", { skip }, () => {
	const models = klModels({ models: [{ id: "qwen2.5:0.5b" }, { id: "hosted", baseUrl: "https://api.example.com/v1" }] });
	assert.throws(() => buildContainerEnv({ ...klBase, modelEndpoints: klSnapshot(models) }), isKeylessRefusal);
	// The same host on another port is another server, so it does not count either.
	const offPort = klModels({ models: [{ id: "qwen2.5:0.5b" }, { id: "other", baseUrl: "http://host.docker.internal:11435/v1" }] });
	assert.throws(() => buildContainerEnv({ ...klBase, modelEndpoints: klSnapshot(offPort) }), isKeylessRefusal);
});

test("keyless: a model on an endpoint WITHOUT \"keyless\": true refuses (the flag is the operator's word)", { skip }, () => {
	const models = klModels({ models: [{ id: "qwen2.5:0.5b" }, { id: "big", baseUrl: "http://vllm.lan:8000/v1" }] });
	assert.throws(() => buildContainerEnv({ ...klBase, modelEndpoints: klSnapshot(models) }), isKeylessRefusal);
	// And every model on the one non-keyless endpoint.
	const allKeyed = klModels({ baseUrl: "http://vllm.lan:8000/v1", models: [{ id: "big" }] });
	assert.throws(() => buildContainerEnv({ ...klBase, modelEndpoints: klSnapshot(allKeyed) }), isKeylessRefusal);
});

test("keyless: the apiKey must be exactly \"$PI_DISPATCH_KEYLESS\"; a literal, another variable, a command or none refuses", { skip }, () => {
	for (const apiKey of ["ollama", "$OLLAMA_KEY", "${PI_DISPATCH_KEYLESS}", "!echo x", undefined]) {
		assert.throws(() => buildContainerEnv({ ...klBase, modelEndpoints: klSnapshot(klModels({ apiKey })) }), isKeylessRefusal, String(apiKey));
	}
});

test("keyless: no models, no overlay entry, no endpoint declared, or no snapshot at all refuses", { skip }, () => {
	assert.throws(() => buildContainerEnv({ ...klBase, modelEndpoints: klSnapshot(klModels({ models: [] })) }), isKeylessRefusal, "no models");
	assert.throws(() => buildContainerEnv({ ...klBase, modelEndpoints: klSnapshot({ providers: {} }) }), isKeylessRefusal, "not in the overlay");
	assert.throws(() => buildContainerEnv({ ...klBase, modelEndpoints: klSnapshot(klModels(), []) }), isKeylessRefusal, "nothing declared");
	assert.throws(() => buildContainerEnv({ ...klBase, modelEndpoints: { endpoints: [KL_MAC], models: null, set: [] } }), isKeylessRefusal, "overlay unreadable");
	assert.throws(() => buildContainerEnv({ ...klBase }), isKeylessRefusal, "no snapshot (an unwired caller)");
	// The env-only posture names the same way in.
	assert.throws(() => buildContainerEnv({ ...klBase, authFromPi: false }), isKeylessRefusal, "PI_AUTH_FROM_PI=0");
});

test("keyless: a provider pi KNOWS is unchanged, even pointed at a keyless endpoint with the keyless apiKey", { skip }, () => {
	// `openai` reads OPENAI_API_KEY: with it, the key is forwarded and no keyless variable appears; without it, the
	// refusal is the one it always was. A builtin baseUrl pointed at a local server is a named residual, never keyless.
	const asOpenai = (models) => ({ providers: { openai: models.providers["local-ollama"] } });
	const snap = klSnapshot(asOpenai(klModels()));
	const keyed = buildContainerEnv({ ...klBase, provider: "openai", hostEnv: { OPENAI_API_KEY: "sk-o" }, authFromPi: false, modelEndpoints: snap });
	assert.equal(keyed.OPENAI_API_KEY, "sk-o");
	assert.equal("PI_DISPATCH_KEYLESS" in keyed, false);
	assert.throws(
		() => buildContainerEnv({ ...klBase, provider: "openai", authFromPi: false, modelEndpoints: snap }),
		(e) => e.piDispatchConfig === true && /^provider openai has no configured credential in the worker environment\. Set its key there, or, for a custom provider served by a local model server, declare/.test(e.message),
	);
	// `amazon-bedrock` is in pi's catalog with NO key variable: it must keep its own refusal, not fall to keyless.
	const bedrock = { providers: { "amazon-bedrock": klModels().providers["local-ollama"] } };
	assert.throws(
		() => buildContainerEnv({ ...klBase, provider: "amazon-bedrock", authFromPi: false, modelEndpoints: klSnapshot(bedrock) }),
		(e) => e.piDispatchConfig === true && /no configured credential/.test(e.message),
	);
	assert.throws(
		() => buildContainerEnv({ ...klBase, provider: "amazon-bedrock", readFile: authReader({ "amazon-bedrock": { type: "api_key", key: "sk-x" } }), modelEndpoints: klSnapshot(bedrock) }),
		(e) => e.piDispatchConfig === true && /without an API-key environment variable/.test(e.message),
	);
});

test("keyless: PI_DISPATCH_KEYLESS is in the env ONLY on the keyless branch", { skip }, () => {
	// A hosted job beside a declared keyless provider: the snapshot is there, the variable is not.
	const hosted = buildContainerEnv({ provider: "anthropic", model: "m", maxTurns: 5, jobId: "j", hostEnv: HOST, modelEndpoints: klSnapshot() });
	assert.equal("PI_DISPATCH_KEYLESS" in hosted, false);
	const bare = buildContainerEnv({ provider: "anthropic", model: "m", maxTurns: 5, jobId: "j", hostEnv: HOST });
	assert.equal("PI_DISPATCH_KEYLESS" in bare, false);
	// Nothing the operator or a trigger names can put it there either: PI_FORWARD_ENV refuses it at load (config.test)
	// and run.secrets cannot bind a reserved name; this map is the only writer.
	assert.ok(CONTAINER_ENV_NAMES.has("PI_DISPATCH_KEYLESS"));
});

// ── PR #520 review round 1 ────────────────────────────────────────────────────────────────────────────────────────

test("keyless: any other credential refuses: headers anywhere, oauth, or a user or password in a baseUrl", { skip }, () => {
	const cases = {
		"provider headers": klModels({ headers: { "X-Trace": "1" } }),
		"model headers": klModels({ models: [{ id: "qwen2.5:0.5b", headers: { Authorization: "Bearer x" } }] }),
		"modelOverrides headers": klModels({ modelOverrides: { "qwen2.5:0.5b": { headers: { "X-Key": "!cat /x" } } } }),
		oauth: klModels({ oauth: "radius" }),
		"provider userinfo": klModels({ baseUrl: "http://u:p@host.docker.internal:11434/v1" }),
		"model userinfo": klModels({ models: [{ id: "qwen2.5:0.5b", baseUrl: "http://tok@host.docker.internal:11434/v1" }] }),
	};
	for (const [name, models] of Object.entries(cases)) {
		assert.throws(() => buildContainerEnv({ ...klBase, modelEndpoints: klSnapshot(models) }), isKeylessRefusal, name);
	}
	// The control: a modelOverrides entry without headers is not a credential.
	assert.equal(buildContainerEnv({ ...klBase, modelEndpoints: klSnapshot(klModels({ modelOverrides: { "qwen2.5:0.5b": { contextWindow: 8192 } } })) }).PI_DISPATCH_KEYLESS, "keyless");
});

test("keyless: a model entry pi's schema would refuse refuses the provider, rather than being skipped", { skip }, () => {
	for (const models of [[{ id: "qwen2.5:0.5b" }, { name: "no id" }], [{ id: "" }], [{ id: "qwen2.5:0.5b" }, null], [{ id: 7 }], "qwen"]) {
		assert.throws(() => buildContainerEnv({ ...klBase, modelEndpoints: klSnapshot(klModels({ models })) }), isKeylessRefusal, JSON.stringify(models));
	}
});

test("keyless: a TRANSIENT overlay read at pickup is no verdict (untagged, retryable); absence stays a refusal", { skip }, () => {
	const snapshot = { endpoints: [KL_MAC], models: null, set: [], modelsUnreadable: { code: "EIO" } };
	assert.throws(
		() => buildContainerEnv({ ...klBase, modelEndpoints: snapshot }),
		(e) => e.piDispatchConfig !== true && e.piDispatchTransient === true && e.code === "EIO" && !/keyless": true/.test(e.message),
	);
	// A provider pi knows is decided as before, the read does not matter to it.
	assert.equal(buildContainerEnv({ ...klBase, provider: "anthropic", hostEnv: HOST, modelEndpoints: snapshot }).ANTHROPIC_API_KEY, "sk-ant-real");
	// No marker (absent file, invalid JSON, a determinate errno): the determinate refusal.
	assert.throws(() => buildContainerEnv({ ...klBase, modelEndpoints: { endpoints: [KL_MAC], models: null, set: [] } }), isKeylessRefusal);
});

test("keyless: PI_DISPATCH_KEYLESS is settled after the forward and secrets loops, so neither can replace or add it", { skip }, () => {
	// Both lists refuse the name upstream (config.mjs, the reserved set); this pins the backstop at the seam.
	const keyless = buildContainerEnv({ ...klBase, hostEnv: { HOME: "/root", PI_DISPATCH_KEYLESS: "forwarded" }, forwardEnv: ["PI_DISPATCH_KEYLESS"], secrets: { PI_DISPATCH_KEYLESS: "secret" }, modelEndpoints: klSnapshot() });
	assert.equal(keyless.PI_DISPATCH_KEYLESS, "keyless");
	const keyed = buildContainerEnv({ provider: "anthropic", model: "m", maxTurns: 5, jobId: "j", hostEnv: { ...HOST, PI_DISPATCH_KEYLESS: "forwarded" }, forwardEnv: ["PI_DISPATCH_KEYLESS"], secrets: { PI_DISPATCH_KEYLESS: "secret" } });
	assert.equal("PI_DISPATCH_KEYLESS" in keyed, false);
});

test("the runner's child-ledger names never reach a container from outside: a secret or a forwarded value is deleted (issue #500)", { skip }, () => {
	// Issue #587's review added the price table's hash: a value arriving first would name a table the agent wrote.
	const names = ["PI_DISPATCH_CHILD_LEDGER", "PI_DISPATCH_PRICE_TABLE", "PI_DISPATCH_RUNNER_PID"];
	const base = mod.buildContainerEnv({ ...secretsBase });
	for (const name of names) assert.equal(name in base, false, `${name}: the worker never writes it`);
	const smuggled = mod.buildContainerEnv({ ...secretsBase, hostEnv: { ...HOST, PI_DISPATCH_CHILD_LEDGER: "/workspace/l", PI_DISPATCH_PRICE_TABLE: "0".repeat(64), PI_DISPATCH_RUNNER_PID: "1" }, forwardEnv: names, secrets: { PI_DISPATCH_CHILD_LEDGER: "/tmp/x", PI_DISPATCH_PRICE_TABLE: "1".repeat(64), PI_DISPATCH_RUNNER_PID: "2" } });
	for (const name of names) assert.equal(name in smuggled, false, `${name}: the backstop deletes it after both loops`);
});

test("PI_EXIT_AUTH names the stdin channel only when run-container hands a key over, and nothing else can set it (issue #545)", { skip }, () => {
	assert.equal(mod.buildContainerEnv({ ...secretsBase, exitAuth: true }).PI_EXIT_AUTH, "stdin");
	assert.equal("PI_EXIT_AUTH" in mod.buildContainerEnv({ ...secretsBase }), false, "absent by default, so a runner never blocks on a stdin no one writes");
	assert.equal("PI_EXIT_AUTH" in mod.buildContainerEnv({ ...secretsBase, exitAuth: "yes" }), false, "only the boolean true asks for it");
	// A secret or a forwarded variable of that name (each refused upstream) is still overruled by the backstop.
	assert.equal("PI_EXIT_AUTH" in mod.buildContainerEnv({ ...secretsBase, secrets: { PI_EXIT_AUTH: "stdin" } }), false);
	assert.equal(mod.buildContainerEnv({ ...secretsBase, secrets: { PI_EXIT_AUTH: "off" }, exitAuth: true }).PI_EXIT_AUTH, "stdin");
	assert.ok(CONTAINER_ENV_NAMES.has("PI_EXIT_AUTH"), "reserved, so run.secrets cannot bind it");
});

test("PI_EXIT_AUTH=stdin-frames (#686): only beside the key, PI_STEER and the stdin-steer flag; every other attempt keeps stdin", { skip }, async () => {
	const framed = mod.buildContainerEnv({ ...secretsBase, exitAuth: true, steer: true, steerStdin: true });
	assert.equal(framed.PI_EXIT_AUTH, "stdin-frames");
	assert.equal(framed.PI_STEER, "1");
	assert.equal(mod.buildContainerEnv({ ...secretsBase, exitAuth: true, steerStdin: true }).PI_EXIT_AUTH, "stdin", "never without PI_STEER");
	assert.equal(mod.buildContainerEnv({ ...secretsBase, exitAuth: true, steer: true }).PI_EXIT_AUTH, "stdin", "a bind venue's steered attempt: the key and EOF");
	assert.equal(mod.buildContainerEnv({ ...secretsBase, exitAuth: true, steer: true, steerStdin: "yes" }).PI_EXIT_AUTH, "stdin", "only the boolean true asks for it");
	assert.equal("PI_EXIT_AUTH" in mod.buildContainerEnv({ ...secretsBase, steer: true, steerStdin: true }), false, "no key, no channel");
	// Byte-identical: the flag changes nothing but that one value.
	const a = mod.buildContainerEnv({ ...secretsBase, exitAuth: true, steer: true, steerStdin: true });
	const b = mod.buildContainerEnv({ ...secretsBase, exitAuth: true, steer: true });
	assert.deepEqual({ ...a, PI_EXIT_AUTH: "stdin" }, b);
	assert.deepEqual(mod.buildContainerEnv({ ...secretsBase, exitAuth: true, steerStdin: true }), mod.buildContainerEnv({ ...secretsBase, exitAuth: true }));
});

test("PI_TRANSCRIPT (#686): stderr only beside a key and the armed flag, reserved, structural, and nothing else can set it", { skip }, async () => {
	assert.equal(mod.buildContainerEnv({ ...secretsBase, exitAuth: true, transcriptStderr: true }).PI_TRANSCRIPT, "stderr");
	assert.equal("PI_TRANSCRIPT" in mod.buildContainerEnv({ ...secretsBase, exitAuth: true }), false, "absent by default: every binding venue's env is what it was");
	assert.equal("PI_TRANSCRIPT" in mod.buildContainerEnv({ ...secretsBase, transcriptStderr: true }), false, "never without the key its records are signed with");
	assert.equal("PI_TRANSCRIPT" in mod.buildContainerEnv({ ...secretsBase, exitAuth: true, transcriptStderr: "yes" }), false, "only the boolean true asks for it");
	assert.equal("PI_TRANSCRIPT" in mod.buildContainerEnv({ ...secretsBase, secrets: { PI_TRANSCRIPT: "stderr" } }), false, "the backstop overrules a secret of that name");
	assert.ok(CONTAINER_ENV_NAMES.has("PI_TRANSCRIPT"), "reserved, so run.secrets cannot bind it");
	const { NON_SECRET_ENV_KEYS } = await import("../src/redact-secrets.mjs");
	assert.ok(NON_SECRET_ENV_KEYS.has("PI_TRANSCRIPT"), "structural, so on openshell it rides the exec's --env and is never a provider placeholder");
});

test("PI_JOB_LAYOUT (#683): written only for a copying venue's sandbox layout, absent on a binding one, refused otherwise", { skip }, () => {
	assert.equal(mod.buildContainerEnv(secretsBase).PI_JOB_LAYOUT, undefined, "the default is mounts, and mounts writes nothing (an undefined value emits no -e)");
	assert.equal(mod.buildContainerEnv({ ...secretsBase, layout: "mounts" }).PI_JOB_LAYOUT, undefined);
	assert.equal(mod.buildContainerEnv({ ...secretsBase, layout: "sandbox" }).PI_JOB_LAYOUT, "sandbox");
	for (const layout of ["Sandbox", "", null, "/sandbox"]) assert.throws(() => mod.buildContainerEnv({ ...secretsBase, layout }), /unknown job layout/, String(layout));
	assert.ok(CONTAINER_ENV_NAMES.has("PI_JOB_LAYOUT"), "reserved, so run.secrets cannot bind it");
});


test("codemode workers follow the resolved job size and cannot be replaced through host forwarding or secrets (#693)", { skip }, () => {
	assert.ok(CONTAINER_ENV_NAMES.has("PI_CODEMODE_MAX_WORKERS"));
	assert.equal(buildContainerEnv(secretsBase).PI_CODEMODE_MAX_WORKERS, "8");
	for (const memMiB of [512, 1023, 1024, 1536]) {
		const env = buildContainerEnv({
			...secretsBase,
			size: { memMiB, cpuCenti: 200, source: "project" },
			hostEnv: { ...secretsBase.hostEnv, PI_CODEMODE_MAX_WORKERS: "9999" },
			forwardEnv: ["PI_CODEMODE_MAX_WORKERS"],
			secrets: { PI_CODEMODE_MAX_WORKERS: "7777" },
		});
		assert.equal(env.PI_CODEMODE_MAX_WORKERS, String(Math.floor(memMiB / 512)));
	}
});

test("issue #865: the job carries its size, CPUs rounded up and memory in MiB, from the resolved size alone", { skip }, () => {
	// The built-in size when none is passed: the 4g and 2 CPUs every job gets by default.
	const plain = buildContainerEnv(secretsBase);
	assert.deepEqual([plain.PI_JOB_SIZE_CPUS, plain.PI_JOB_SIZE_MEMORY_MIB], ["2", "4096"]);
	// Rounded UP to a whole count, so a -j flag never reads 0 and a size between two counts gets the larger.
	for (const [cpuCenti, cpus] of [[25, "1"], [100, "1"], [101, "2"], [150, "2"], [200, "2"], [250, "3"], [25600, "256"]]) {
		const env = buildContainerEnv({ ...secretsBase, size: { memMiB: 1536, cpuCenti, source: "project" } });
		assert.equal(env.PI_JOB_SIZE_CPUS, cpus, `${cpuCenti} hundredths`);
		assert.equal(env.PI_JOB_SIZE_MEMORY_MIB, "1536");
	}
});

test("issue #865: neither size variable can be set by a forwarded host value or a trigger secret", { skip }, () => {
	for (const name of ["PI_JOB_SIZE_CPUS", "PI_JOB_SIZE_MEMORY_MIB"]) assert.ok(CONTAINER_ENV_NAMES.has(name), `${name} is reserved, so run.secrets and PI_FORWARD_ENV refuse it upstream`);
	// The backstop if a refusal upstream is ever bypassed: settled after both loops, as PI_CODEMODE_MAX_WORKERS is.
	const env = buildContainerEnv({
		...secretsBase,
		size: { memMiB: 2048, cpuCenti: 150, source: "project" },
		hostEnv: { ...secretsBase.hostEnv, PI_JOB_SIZE_CPUS: "64", PI_JOB_SIZE_MEMORY_MIB: "999999" },
		forwardEnv: ["PI_JOB_SIZE_CPUS", "PI_JOB_SIZE_MEMORY_MIB"],
		secrets: { PI_JOB_SIZE_CPUS: "32", PI_JOB_SIZE_MEMORY_MIB: "65536" },
	});
	assert.deepEqual([env.PI_JOB_SIZE_CPUS, env.PI_JOB_SIZE_MEMORY_MIB], ["2", "2048"]);
	// A size that is not one is refused, never written as NaN: the same assertion the container's flags make.
	assert.throws(() => buildContainerEnv({ ...secretsBase, size: { memMiB: 4096, cpuCenti: 0, source: "project" } }), /refusing a job size/);
});

test("secondary reviewed watch provider resolves only its own credential and refuses an absent key", { skip }, () => {
	const options = { provider: "anthropic", secondaryProvider: "openrouter", model: "m", maxTurns: 1, hostEnv: { ANTHROPIC_API_KEY: "primary", OPENROUTER_API_KEY: "classifier", GEMINI_API_KEY: "unrelated" } };
	const env = buildContainerEnv(options);
	assert.equal(env.ANTHROPIC_API_KEY, "primary"); assert.equal(env.OPENROUTER_API_KEY, "classifier"); assert.equal(env.GEMINI_API_KEY, undefined);
	assert.throws(() => buildContainerEnv({ ...options, hostEnv: { ANTHROPIC_API_KEY: "primary" } }), (error) => error.piDispatchConfig === true);
	assert.equal(buildContainerEnv({ ...options, secondaryProvider: null }).OPENROUTER_API_KEY, undefined, "ordinary jobs retain their existing credential surface");
});

test("secondary classifier credential cannot be overwritten through the final secrets assignment", { skip }, () => {
	assert.throws(() => buildContainerEnv({ provider: "anthropic", secondaryProvider: "openrouter", model: "m", maxTurns: 1, hostEnv: { ANTHROPIC_API_KEY: "primary", OPENROUTER_API_KEY: "classifier" }, secrets: { OPENROUTER_API_KEY: "override" } }), (error) => error.piDispatchConfig === true && !error.message.includes("override"));
});

test("selected subscription snapshot owns its provider despite API keys, forward vars and secret values", { skip }, () => {
	const snapshot = { provider: "anthropic", connectionId: "claude", adapter: "pi-anthropic-oauth@0.3.6", generation: 1, expiresAt: 1_900_010_000_000, deadlineAt: 1_900_000_000_000, root: "/opt/pi-global/packages/claude", digest: "a".repeat(64), env: { ANTHROPIC_OAUTH_TOKEN: "access-only" } };
	const env = buildContainerEnv({ provider: "anthropic", model: "m", maxTurns: 2, hostEnv: { ...HOST, ANTHROPIC_AUTH_TOKEN: "host-bearer", ANTHROPIC_OAUTH_TOKEN: "host-oauth" }, forwardEnv: ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"], secrets: { ANTHROPIC_API_KEY: "secret-key" }, subscriptionAuth: [snapshot] });
	assert.equal(env.ANTHROPIC_OAUTH_TOKEN, "access-only");
	assert.equal(env.ANTHROPIC_API_KEY, undefined);
	assert.equal(env.ANTHROPIC_AUTH_TOKEN, undefined);
	assert.equal(JSON.stringify(JSON.parse(env.PI_SUBSCRIPTION_AUTH)).includes("access-only"), false);
	assert.equal(env.OPENAI_API_KEY, undefined);
	assert.equal(env.AWS_SECRET_ACCESS_KEY, undefined);
});

test("explicit auxiliary providers receive only their resolved key alongside sealed subscription snapshots", { skip }, () => {
	const env = buildContainerEnv({ provider: "anthropic", model: "m", maxTurns: 5, maxTokens: 1000, jobId: "panel", githubToken: "forge", forgeKind: "github", hostEnv: HOST, secrets: { OPENROUTER_API_KEY: "panel-key" }, auxiliaryModels: ["openrouter/frontier", "openai/gpt"], subscriptionAuth: [{ provider: "anthropic", env: { ANTHROPIC_OAUTH_TOKEN: "claude-subscription" } }, { provider: "openai", env: { OPENAI_API_KEY: "gpt-subscription" } }] });
	assert.equal(env.OPENROUTER_API_KEY, "panel-key");
	assert.equal(env.OPENAI_API_KEY, "gpt-subscription");
	assert.equal(env.ANTHROPIC_OAUTH_TOKEN, "claude-subscription");
	assert.equal(env.ANTHROPIC_API_KEY, undefined);
	assert.equal(env.AWS_SECRET_ACCESS_KEY, undefined);
});


test("an admitted keyless auxiliary keeps its fixed credential slot beneath the final env backstop", { skip }, () => {
	const env = buildContainerEnv({ provider: "anthropic", model: "m", maxTurns: 5, jobId: "panel", hostEnv: HOST, auxiliaryModels: ["local-ollama/qwen2.5:0.5b"], modelEndpoints: klSnapshot(), secrets: { PI_DISPATCH_KEYLESS: "forged" } });
	assert.equal(env.PI_DISPATCH_KEYLESS, "keyless");
	assert.equal(env.ANTHROPIC_API_KEY, HOST.ANTHROPIC_API_KEY);
});

// --- issue #967: a declared run secret is the main provider's credential ---

test("declaredProviderKey: the provider's own API-key variable in run.secrets, and nothing else, is a declared credential", { skip }, () => {
	const { declaredProviderKey } = mod;
	const job = (over) => ({ kind: "github", provider: "openrouter", secrets: { OPENROUTER_API_KEY: "op://ci/or/key" }, ...over });
	assert.equal(declaredProviderKey(job({})), "OPENROUTER_API_KEY");
	assert.equal(declaredProviderKey(job({ provider: "anthropic", secrets: { ANTHROPIC_API_KEY: "ref" } })), "ANTHROPIC_API_KEY");
	// pi reads the bearer and the OAuth variable before the API key and sends them as other credentials: never declared.
	for (const name of ["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_OAUTH_TOKEN"]) assert.equal(declaredProviderKey(job({ provider: "anthropic", secrets: { [name]: "ref" } })), null, name);
	assert.equal(declaredProviderKey(job({ provider: "anthropic" })), null, "another provider's variable is no credential of this one");
	assert.equal(declaredProviderKey(job({ secretFiles: { OPENROUTER_API_KEY: "ref" } })), null, "a file secret of the same name keeps it reserved");
	assert.equal(declaredProviderKey(job({ secrets: undefined, secretFiles: { OPENROUTER_API_KEY: "ref" } })), null, "a file alone is a path, never the key");
	assert.equal(declaredProviderKey(job({}), { forwardEnv: ["OPENROUTER_API_KEY"] }), null, "a PI_FORWARD_ENV name is the operator's host value");
	// Issue #997: a watch job carries its rule's run.secrets like any trigger's job, so it declares a key the same way.
	assert.equal(declaredProviderKey(job({ watch: { findingId: "f" } })), "OPENROUTER_API_KEY");
	// Issue #1013: and an answer draft and a question grouping carry their answer rule's or the zeroTouch block's secrets.
	for (const field of ["answerDraft", "questionGrouping"]) assert.equal(declaredProviderKey(job({ [field]: { runId: "r" } })), "OPENROUTER_API_KEY", field);
	assert.equal(declaredProviderKey(job({ provider: "github-copilot", secrets: { COPILOT_GITHUB_TOKEN: "ref" } })), null, "a provider that needs host authentication is never declared");
	assert.equal(declaredProviderKey(job({ provider: "local-ollama", secrets: { OPENROUTER_API_KEY: "ref" } })), null, "a provider pi reads no key variable for has none to declare");
	assert.equal(declaredProviderKey(job({ secrets: Object.create({ OPENROUTER_API_KEY: "inherited" }) })), null, "own keys only");
	assert.equal(declaredProviderKey(job({ provider: undefined })), null);
});

test("a declared main credential is the job's credential: its value is written, the host's is not, and auth.json is never read", { skip }, () => {
	const options = { provider: "anthropic", model: "m", maxTurns: 5, jobId: "job-1", forgeKind: "github", authFromPi: true, readFile: () => assert.fail("auth.json must not be read for a declared credential"), secrets: { ANTHROPIC_API_KEY: "declared-key" }, mainCredential: "ANTHROPIC_API_KEY" };
	const bare = buildContainerEnv({ ...options, hostEnv: {} });
	assert.equal(bare.ANTHROPIC_API_KEY, "declared-key", "no host key needed at all");
	// A host bearer or OAuth variable reaches the env only through PI_FORWARD_ENV, and pi would take either first.
	const host = { ANTHROPIC_API_KEY: "host-key", ANTHROPIC_AUTH_TOKEN: "host-bearer", ANTHROPIC_OAUTH_TOKEN: "host-oauth" };
	const env = buildContainerEnv({ ...options, hostEnv: host, forwardEnv: ["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_OAUTH_TOKEN"] });
	assert.equal(env.ANTHROPIC_API_KEY, "declared-key");
	assert.equal("ANTHROPIC_AUTH_TOKEN" in env, false, "a forwarded bearer token cannot outrank the declared key");
	assert.equal("ANTHROPIC_OAUTH_TOKEN" in env, false, "nor a forwarded OAuth token");
	assert.equal(JSON.stringify(env).includes("host-key"), false, "the host's key is not read for this provider");
	// Without the argument the same inputs are the host's credential, as before.
	assert.equal(buildContainerEnv({ ...options, mainCredential: null, readFile: undefined, authFromPi: false, hostEnv: host, forwardEnv: ["ANTHROPIC_AUTH_TOKEN"] }).ANTHROPIC_AUTH_TOKEN, "host-bearer");
});

test("a declared main credential refuses a wrong name, an empty value and a subscription snapshot, and never names the value", { skip }, () => {
	const options = { provider: "openrouter", model: "m", maxTurns: 5, jobId: "job-1", hostEnv: { OPENROUTER_API_KEY: "host-key" }, secrets: { OPENROUTER_API_KEY: "declared-private" }, mainCredential: "OPENROUTER_API_KEY" };
	assert.equal(buildContainerEnv(options).OPENROUTER_API_KEY, "declared-private");
	const refused = (over) => assert.throws(() => buildContainerEnv({ ...options, ...over }), (error) => error.piDispatchConfig === true && !error.message.includes("declared-private") && !error.message.includes("host-key"), JSON.stringify(over));
	refused({ mainCredential: "ANTHROPIC_API_KEY" });
	refused({ provider: "anthropic", mainCredential: "ANTHROPIC_AUTH_TOKEN", secrets: { ANTHROPIC_AUTH_TOKEN: "declared-private" } });
	// No fallback: an empty or missing value is refused, never replaced by the host's key.
	refused({ secrets: { OPENROUTER_API_KEY: "" } });
	refused({ secrets: {} });
	refused({ subscriptionAuth: [{ provider: "openrouter", env: { OPENROUTER_API_KEY: "subscription" } }] });
	// A subscription token in Anthropic's API-key variable: pi would send it as a subscription login (`isOAuthTokenValue`).
	refused({ provider: "anthropic", mainCredential: "ANTHROPIC_API_KEY", secrets: { ANTHROPIC_API_KEY: "sk-ant-oat01-declared-private" } });
	assert.equal(buildContainerEnv({ ...options, provider: "anthropic", mainCredential: "ANTHROPIC_API_KEY", secrets: { ANTHROPIC_API_KEY: "sk-ant-api03-declared" } }).ANTHROPIC_API_KEY, "sk-ant-api03-declared");
});

// --- issue #999: an auxiliary provider's credential variables other than its API key are reserved ---

test("reservedAuxiliaryNames: an auxiliary model's provider is judged by the main rule, so only an admitted API key stays bindable", { skip }, () => {
	const { reservedAuxiliaryNames, auxiliaryCredentialNames } = mod;
	const panel = (over = {}) => ({ provider: "openrouter", auxiliaryModels: ["anthropic/claude-sonnet-4-5"], secrets: { ANTHROPIC_API_KEY: "ref" }, ...over });
	assert.deepEqual(reservedAuxiliaryNames(panel()).sort(), ["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_OAUTH_TOKEN"]);
	assert.deepEqual(reservedAuxiliaryNames({ provider: "anthropic", auxiliaryModels: ["openrouter/x"], secrets: { OPENROUTER_API_KEY: "ref" } }), []);
	assert.deepEqual(reservedAuxiliaryNames({ provider: "openrouter", secrets: {} }), [], "no auxiliary models, nothing");
	// Where the main rule admits no key, the API-key variable stays reserved too: a file secret, a PI_FORWARD_ENV name.
	assert.ok(reservedAuxiliaryNames(panel({ secrets: {}, secretFiles: { ANTHROPIC_API_KEY: "ref" } })).includes("ANTHROPIC_API_KEY"));
	assert.ok(reservedAuxiliaryNames(panel(), { forwardEnv: ["ANTHROPIC_API_KEY"] }).includes("ANTHROPIC_API_KEY"));
	// Issue #1013: a decision job is judged as any job, so it no longer keeps the admitted key reserved.
	assert.deepEqual(reservedAuxiliaryNames(panel({ answerDraft: { runId: "r" } })).sort(), ["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_OAUTH_TOKEN"]);
	// A provider that needs host authentication keeps every variable reserved, bound or not, as a job on it does.
	assert.ok(HOST_AUTH_PROVIDERS.some((provider) => providerKeyCandidates(provider).length > 0), "the loop below judges a variable");
	for (const provider of HOST_AUTH_PROVIDERS) {
		const names = providerKeyCandidates(provider);
		assert.deepEqual(reservedAuxiliaryNames({ provider: "openrouter", auxiliaryModels: [`${provider}/m`], secrets: Object.fromEntries(names.map((name) => [name, "ref"])) }), names, provider);
	}
	// A project bundle never declares a key: every variable of every auxiliary provider, the API keys included.
	assert.deepEqual(auxiliaryCredentialNames({ auxiliaryModels: ["anthropic/x", "openrouter/y"] }).sort(), ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_OAUTH_TOKEN", "OPENROUTER_API_KEY"]);
});

test("an auxiliary provider's OAuth or bearer variable in the secrets, or a subscription token in its API-key variable, refuses the container env and never names the value", { skip }, () => {
	const options = { provider: "openrouter", model: "deepseek/deepseek-chat", maxTurns: 5, jobId: "panel", hostEnv: { OPENROUTER_API_KEY: "host-key" }, auxiliaryModels: ["anthropic/claude-sonnet-4-5"] };
	const refused = (secrets) => assert.throws(() => buildContainerEnv({ ...options, secrets }), (error) => error.piDispatchConfig === true && error.message.includes(Object.keys(secrets)[0]) && !error.message.includes("private"), JSON.stringify(Object.keys(secrets)));
	refused({ ANTHROPIC_OAUTH_TOKEN: "oauth-private" });
	refused({ ANTHROPIC_AUTH_TOKEN: "bearer-private" });
	refused({ ANTHROPIC_API_KEY: "sk-ant-oat01-private" });
	// A host-authenticated provider's token, as for a job on that provider, and the API key as a file secret.
	assert.throws(() => buildContainerEnv({ ...options, auxiliaryModels: ["github-copilot/gpt-4o"], secrets: { COPILOT_GITHUB_TOKEN: "copilot-private" } }), (error) => error.piDispatchConfig === true && error.message.includes("COPILOT_GITHUB_TOKEN") && !error.message.includes("private"));
	assert.throws(() => buildContainerEnv({ ...options, secretFilePaths: { ANTHROPIC_API_KEY: "/run/pi/secret-files/ANTHROPIC_API_KEY" } }), (error) => error.piDispatchConfig === true && error.message.includes("ANTHROPIC_API_KEY"));
	// The API key itself is the auxiliary model's declared credential, as before.
	assert.equal(buildContainerEnv({ ...options, secrets: { ANTHROPIC_API_KEY: "sk-ant-api03-declared" } }).ANTHROPIC_API_KEY, "sk-ant-api03-declared");
});

test("issue #999: a declared auxiliary key is that model's only credential, so a host bearer or OAuth token neither rides along nor outranks it", { skip }, () => {
	const options = { provider: "openrouter", model: "deepseek/deepseek-chat", maxTurns: 5, jobId: "panel", auxiliaryModels: ["anthropic/claude-sonnet-4-5"], secrets: { ANTHROPIC_API_KEY: "sk-ant-api03-declared" } };
	for (const token of ["ANTHROPIC_OAUTH_TOKEN", "ANTHROPIC_AUTH_TOKEN"]) {
		const hostEnv = { OPENROUTER_API_KEY: "host-or", ANTHROPIC_API_KEY: "host-key", [token]: "host-token" };
		// Read from the host as a held candidate, or forwarded by PI_FORWARD_ENV: pi would take either before the API key.
		for (const forwardEnv of [[], [token]]) {
			const env = buildContainerEnv({ ...options, hostEnv, forwardEnv });
			assert.equal(env.ANTHROPIC_API_KEY, "sk-ant-api03-declared", `${token} ${forwardEnv}`);
			assert.equal(token in env, false, `${token} ${forwardEnv}`);
		}
		// Without a declared key the host's credential is resolved as before, its token included.
		assert.equal(buildContainerEnv({ ...options, secrets: {}, hostEnv })[token], "host-token");
	}
	// No fallback for an empty value, and a provider bound to a subscription takes no declared key.
	const refused = (over) => assert.throws(() => buildContainerEnv({ ...options, hostEnv: { OPENROUTER_API_KEY: "host-or", ANTHROPIC_API_KEY: "host-key" }, ...over }), (error) => error.piDispatchConfig === true && error.message.includes("ANTHROPIC_API_KEY") && !error.message.includes("declared"), JSON.stringify(over));
	refused({ secrets: { ANTHROPIC_API_KEY: "" } });
	refused({ subscriptionAuth: [{ provider: "anthropic", env: { ANTHROPIC_OAUTH_TOKEN: "subscription" } }] });
});

// --- issue #997: a watch rule's decide model takes a declared key on the main provider's rule ---

test("issue #997: a declared role credential is the classifier's only credential, and every wrong shape of it refuses without naming the value", { skip }, () => {
	const options = { provider: "openrouter", secondaryProvider: "anthropic", model: "deepseek/deepseek-chat", maxTurns: 5, jobId: "watch-1", forgeKind: "local", authFromPi: true, readFile: () => assert.fail("auth.json must not be read for a declared role credential"), hostEnv: { OPENROUTER_API_KEY: "host-or", ANTHROPIC_API_KEY: "host-key", ANTHROPIC_AUTH_TOKEN: "host-bearer", ANTHROPIC_OAUTH_TOKEN: "host-oauth" }, secrets: { ANTHROPIC_API_KEY: "sk-ant-api03-role-private" }, secondaryCredential: "ANTHROPIC_API_KEY" };
	// A host bearer or OAuth token neither rides along nor, forwarded by PI_FORWARD_ENV, outranks it.
	for (const forwardEnv of [[], ["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_OAUTH_TOKEN"]]) {
		const env = buildContainerEnv({ ...options, forwardEnv });
		assert.equal(env.ANTHROPIC_API_KEY, "sk-ant-api03-role-private", String(forwardEnv));
		assert.equal("ANTHROPIC_AUTH_TOKEN" in env || "ANTHROPIC_OAUTH_TOKEN" in env, false, String(forwardEnv));
		assert.equal(env.OPENROUTER_API_KEY, "host-or", "the investigation's provider keeps the host's key");
	}
	// Without the argument the secret is the reserved classifier variable it always was.
	assert.throws(() => buildContainerEnv({ ...options, secondaryCredential: null }), /watch classifier credential variable ANTHROPIC_API_KEY is reserved/);
	const refused = (over) => assert.throws(() => buildContainerEnv({ ...options, ...over }), (error) => error.piDispatchConfig === true && !error.message.includes("private"), JSON.stringify(Object.keys(over)));
	refused({ secondaryCredential: "ANTHROPIC_OAUTH_TOKEN", secrets: { ANTHROPIC_OAUTH_TOKEN: "oauth-private" } });
	refused({ secrets: { ANTHROPIC_API_KEY: "" } });
	refused({ secrets: { ANTHROPIC_API_KEY: "sk-ant-oat01-private" } });
	refused({ subscriptionAuth: [{ provider: "anthropic", env: { ANTHROPIC_OAUTH_TOKEN: "subscription" } }] });
	refused({ secondaryProvider: "openrouter", secondaryCredential: "OPENROUTER_API_KEY", secrets: { OPENROUTER_API_KEY: "or-private" } });
	// On the main provider the classifier shares the declared main key, which the classifier's reservation lets through.
	const shared = buildContainerEnv({ ...options, secondaryProvider: "openrouter", secondaryCredential: null, mainCredential: "OPENROUTER_API_KEY", secrets: { OPENROUTER_API_KEY: "sk-or-shared" } });
	assert.equal(shared.OPENROUTER_API_KEY, "sk-or-shared");
});

// --- issue #1013: an answer draft's and a grouping job's models take the keys their rule or the zeroTouch block declares ---

test("issue #1013: an answer draft's and a grouping job's declared keys win for the main and the role model, the host's key never reaches the container, and an empty value refuses", { skip }, () => {
	const { declaredProviderKey } = mod;
	const hostEnv = { OPENAI_API_KEY: "host-openai", ANTHROPIC_API_KEY: "host-anthropic", ANTHROPIC_AUTH_TOKEN: "host-bearer", ANTHROPIC_OAUTH_TOKEN: "host-oauth" };
	const kinds = {
		answerDraft: { kind: "github", provider: "openai", model: "gpt-5-mini", answerDraft: { runId: "r", ruleId: "help" }, answerDecisionModel: { provider: "anthropic", id: "claude-haiku-4-5" } },
		questionGrouping: { kind: "local", provider: "openai", model: "gpt-5-mini", questionGrouping: { runId: "r" }, questionGroupModel: { provider: "anthropic", id: "claude-haiku-4-5" } },
	};
	for (const [field, base] of Object.entries(kinds)) {
		const job = { ...base, secrets: { OPENAI_API_KEY: "op://ci/openai", ANTHROPIC_API_KEY: "op://ci/anthropic" } };
		const role = base.answerDecisionModel ?? base.questionGroupModel;
		// The processor's own two verdicts: the main job, and the role model's provider asked as the job on it.
		const mainCredential = declaredProviderKey(job);
		const secondaryCredential = declaredProviderKey({ ...job, provider: role.provider, model: role.id });
		assert.deepEqual([mainCredential, secondaryCredential], ["OPENAI_API_KEY", "ANTHROPIC_API_KEY"], field);
		const build = (secrets) => buildContainerEnv({ provider: job.provider, secondaryProvider: role.provider, model: job.model, maxTurns: 1, jobId: `${field}-1`, forgeKind: job.kind === "github" ? "github" : "local", githubToken: job.kind === "github" ? "tok" : undefined, hostEnv, authFromPi: true, readFile: () => assert.fail("auth.json must not be read for a declared credential"), secrets, mainCredential, secondaryCredential });
		const env = build({ OPENAI_API_KEY: "sk-declared-openai-private", ANTHROPIC_API_KEY: "sk-ant-api03-declared-private" });
		assert.equal(env.OPENAI_API_KEY, "sk-declared-openai-private", field);
		assert.equal(env.ANTHROPIC_API_KEY, "sk-ant-api03-declared-private", field);
		assert.equal(Object.values(env).some((value) => String(value).startsWith("host-")), false, `${field}: no host credential reaches the container`);
		for (const secrets of [{ OPENAI_API_KEY: "", ANTHROPIC_API_KEY: "sk-ant-api03-declared-private" }, { OPENAI_API_KEY: "sk-declared-openai-private", ANTHROPIC_API_KEY: "" }]) {
			assert.throws(() => build(secrets), (error) => error.piDispatchConfig === true && /has no value, and the host's credential does not stand in for it/.test(error.message) && !error.message.includes("private"), field);
		}
	}
});

// --- issue #1002: a random pool's draw holds no other candidate's API key from the run secrets ---

test("withheldPoolKeys: a pool candidate's API key that neither the drawn nor an auxiliary model's provider reads", { skip }, () => {
	const { withheldPoolKeys } = mod;
	const pool = { modelSelection: { strategy: "random", candidates: ["anthropic/claude-sonnet-4-5", "openrouter/deepseek/deepseek-chat"] } };
	const secrets = { OPENROUTER_API_KEY: "or", OPENAI_API_KEY: "openai", STRIPE_KEY: "stripe" };
	assert.deepEqual(withheldPoolKeys({ ...pool, provider: "anthropic", model: "claude-sonnet-4-5" }, secrets), ["OPENROUTER_API_KEY"], "the subscription draw; a key no candidate uses stays");
	assert.deepEqual(withheldPoolKeys({ ...pool, provider: "openrouter", model: "deepseek/deepseek-chat" }, secrets), [], "the draw that uses it keeps it");
	assert.deepEqual(withheldPoolKeys({ ...pool, provider: "anthropic", auxiliaryModels: ["openrouter/deepseek/deepseek-chat"] }, secrets), [], "and so does a draw whose auxiliary model uses it");
	assert.deepEqual(withheldPoolKeys({ provider: "anthropic", models: pool.modelSelection.candidates }, secrets), [], "no random pool, nothing withheld");
	// pi shares OPENCODE_API_KEY between `opencode` and `opencode-go`: the draw on either reads it.
	const shared = { modelSelection: { strategy: "random", candidates: ["opencode/a", "opencode-go/b"] }, provider: "opencode-go" };
	assert.deepEqual(withheldPoolKeys(shared, { OPENCODE_API_KEY: "oc" }), []);
	// An auxiliary provider that is no candidate but shares the variable reads it too (MOONSHOT_API_KEY serves both).
	const kimi = { modelSelection: { strategy: "random", candidates: ["anthropic/claude-sonnet-4-5", "moonshotai/kimi-k2"] }, provider: "anthropic", auxiliaryModels: ["moonshotai-cn/kimi-k2"] };
	assert.deepEqual(withheldPoolKeys(kimi, { MOONSHOT_API_KEY: "kimi" }), []);
	assert.deepEqual(withheldPoolKeys({ ...kimi, auxiliaryModels: undefined }, { MOONSHOT_API_KEY: "kimi" }), ["MOONSHOT_API_KEY"]);
});

// --- issue #1030: a fallback's declared key reaches only the failover attempts that read it ---

test("withheldPoolKeys: a fallback's API key that neither the attempt's nor an auxiliary model's provider reads", { skip }, () => {
	const { withheldPoolKeys } = mod;
	const walk = { fallbackModels: ["openrouter/deepseek/deepseek-chat", "deepseek/deepseek-chat"] };
	const secrets = { OPENROUTER_API_KEY: "or", DEEPSEEK_API_KEY: "ds", ANTHROPIC_API_KEY: "ant", STRIPE_KEY: "stripe" };
	// The primary's attempt, a subscription one or an API-key one alike: no fallback's key; its own and a key no fallback
	// uses stay (the primary is never in `fallbackModels`, so its own key is no fallback's).
	assert.deepEqual(withheldPoolKeys({ ...walk, provider: "anthropic", model: "claude-sonnet-4-5" }, secrets), ["OPENROUTER_API_KEY", "DEEPSEEK_API_KEY"]);
	// Each attempt on a fallback keeps its own key and loses the other fallback's.
	assert.deepEqual(withheldPoolKeys({ ...walk, provider: "openrouter", model: "deepseek/deepseek-chat" }, secrets), ["DEEPSEEK_API_KEY"]);
	assert.deepEqual(withheldPoolKeys({ ...walk, provider: "deepseek", model: "deepseek-chat" }, secrets), ["OPENROUTER_API_KEY"]);
	// An auxiliary model on a fallback's provider reads that key on every attempt.
	assert.deepEqual(withheldPoolKeys({ ...walk, provider: "anthropic", auxiliaryModels: ["openrouter/deepseek/deepseek-chat"] }, secrets), ["DEEPSEEK_API_KEY"]);
	assert.deepEqual(withheldPoolKeys({ provider: "anthropic" }, secrets), [], "no fallback list, nothing withheld");
	// The walk's primary, handed in by the pickup: a fallback's attempt loses the primary's key, the primary's keeps it.
	const primaryKeyed = { OPENAI_API_KEY: "openai", OPENROUTER_API_KEY: "or", STRIPE_KEY: "stripe" };
	const one = { fallbackModels: ["openrouter/deepseek/deepseek-chat"] };
	assert.deepEqual(withheldPoolKeys({ ...one, provider: "openrouter" }, primaryKeyed, { failoverPrimary: "openai/gpt-5" }), ["OPENAI_API_KEY"]);
	assert.deepEqual(withheldPoolKeys({ ...one, provider: "openai" }, primaryKeyed, { failoverPrimary: "openai/gpt-5" }), ["OPENROUTER_API_KEY"]);
	assert.deepEqual(withheldPoolKeys({ ...one, provider: "openrouter", auxiliaryModels: ["openai/gpt-5"] }, primaryKeyed, { failoverPrimary: "openai/gpt-5" }), [], "an auxiliary model on the primary's provider reads it");
	// Without the primary, or with one that is no `provider/model`, only the fallbacks count; a pool ignores it.
	// "openai:" and "openaiX" have no `/`, so no provider part: sliced as a reference, either would name `openai`.
	for (const failoverPrimary of [null, "openai", "/gpt-5", "openai:", "openaiX", 7]) assert.deepEqual(withheldPoolKeys({ ...one, provider: "openrouter" }, primaryKeyed, { failoverPrimary }), [], String(failoverPrimary));
	assert.deepEqual(withheldPoolKeys({ modelSelection: { strategy: "random", candidates: ["openrouter/a", "anthropic/b"] }, provider: "openrouter" }, primaryKeyed, { failoverPrimary: "openai/gpt-5" }), []);
});

test("issue #1055: the time limit and what is left of it ride as two whole millisecond counts, both or neither, never a 0 or an empty string", { skip }, () => {
	const base = { provider: "anthropic", model: "claude-x", maxTurns: 20, jobId: "abc", hostEnv: HOST };
	const env = buildContainerEnv({ ...base, timeLimitMs: 3_600_000, timeLeftMs: 3_540_000 });
	assert.deepEqual([env.PI_JOB_MAX_MS, env.PI_JOB_LEFT_MS], ["3600000", "3540000"]);
	assert.equal(buildContainerEnv({ ...base, timeLimitMs: 60_000, timeLeftMs: 90_000 }).PI_JOB_LEFT_MS, "60000", "never more left than the limit");
	for (const [timeLimitMs, timeLeftMs, why] of [[null, null, "no ceiling"], [3_600_000, null, "nothing read"], [3_600_000, 0, "the deadline has come"], [3_600_000, -5, "and gone"], [0, 10, "a 0 limit"], [1.5, 1, "not whole"], [3_600_000, 0.5, "not whole"]]) {
		const quiet = buildContainerEnv({ ...base, timeLimitMs, timeLeftMs });
		assert.deepEqual([Object.hasOwn(quiet, "PI_JOB_MAX_MS"), Object.hasOwn(quiet, "PI_JOB_LEFT_MS")], [false, false], why);
	}
	for (const name of ["PI_JOB_MAX_MS", "PI_JOB_LEFT_MS"]) assert.ok(CONTAINER_ENV_NAMES.has(name), `${name} is reserved, so run.secrets and PI_FORWARD_ENV cannot set it`);
});

// ── Issue #998: where the main model's credential came from, for the run record ───────────────────────────────────

test("issue #998: each credential branch says which it was, from the resolver to the container builder, in the record's closed words, and never with a value", { skip }, async () => {
	const { MAIN_CREDENTIAL_SOURCES } = await import("../src/run-history.mjs");
	const sourced = (args) => mod.resolveProviderCredentialAndSource(args);
	// The resolver's three branches, each with the same map its callers already get.
	const host = { ...authBase, hostEnv: { HOME: "/root", ANTHROPIC_API_KEY: "sk-host" }, authFromPi: true, readFile: () => assert.fail("auth.json is not read while the host holds a key") };
	assert.deepEqual(sourced(host), { env: { ANTHROPIC_API_KEY: "sk-host" }, source: "host-env" });
	const login = { ...authBase, hostEnv: { HOME: "/root" }, authFromPi: true, readFile: authReader({ anthropic: { type: "api_key", key: "sk-from-pi" } }) };
	assert.deepEqual(sourced(login), { env: { ANTHROPIC_API_KEY: "sk-from-pi" }, source: "pi-login" });
	const keyless = { ...klBase, modelEndpoints: klSnapshot() };
	assert.deepEqual(sourced(keyless), { env: { PI_DISPATCH_KEYLESS: "keyless" }, source: "keyless" });
	for (const args of [host, login, keyless]) assert.deepEqual(mod.resolveProviderCredential(args), sourced(args).env, "every other caller gets the map it always did");
	// The container builder: those three, a declared run secret with its variable's name, and a subscription snapshot.
	const built = (args) => mod.buildContainerEnvAndSource(args);
	assert.deepEqual(built(host).mainCredentialSource, { source: "host-env" });
	assert.deepEqual(built(login).mainCredentialSource, { source: "pi-login" });
	assert.deepEqual(built(keyless).mainCredentialSource, { source: "keyless" });
	const declared = built({ ...host, mainCredential: "ANTHROPIC_API_KEY", secrets: { ANTHROPIC_API_KEY: "sk-ant-api03-declared-private" } });
	assert.deepEqual(declared.mainCredentialSource, { source: "run-secret", variable: "ANTHROPIC_API_KEY" });
	assert.equal(declared.env.ANTHROPIC_API_KEY, "sk-ant-api03-declared-private");
	const subscribed = built({ ...host, subscriptionAuth: [{ provider: "anthropic", env: { ANTHROPIC_OAUTH_TOKEN: "subscription-private" } }] });
	assert.deepEqual(subscribed.mainCredentialSource, { source: "subscription" });
	// Issue #1606: the key of a plan's credit is handed over as a declared one is, alone, and said by its own word.
	const credit = built({ ...host, hostEnv: { ...host.hostEnv, ANTHROPIC_AUTH_TOKEN: "host-token" }, forwardEnv: ["ANTHROPIC_AUTH_TOKEN"], mainCredential: "ANTHROPIC_API_KEY", planCredit: true, secrets: { ANTHROPIC_API_KEY: "sk-ant-api03-credit-private" } });
	assert.deepEqual([credit.mainCredentialSource, credit.env.ANTHROPIC_API_KEY, credit.env.ANTHROPIC_AUTH_TOKEN], [{ source: "plan-credit" }, "sk-ant-api03-credit-private", undefined]);
	for (const args of [host, login, keyless]) assert.deepEqual(buildContainerEnv(args), built(args).env, "buildContainerEnv's callers get the env it always built");
	const words = [host, login, keyless].map((args) => built(args).mainCredentialSource.source).concat([declared, subscribed, credit].map((b) => b.mainCredentialSource.source));
	assert.deepEqual([...words].sort(), [...MAIN_CREDENTIAL_SOURCES].sort(), "the six words the record keeps, each reached once");
	assert.equal(JSON.stringify([declared.mainCredentialSource, subscribed.mainCredentialSource]).includes("private"), false, "a name and a word, never a value");
});
