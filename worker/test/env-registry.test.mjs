import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ENV_CLASSES, ENV_COMPONENTS, ENV_NEVER_KEYS, ENV_REGISTRY, envChangeWidens, envKeyOf, envValueProblem } from "../src/env-registry.mjs";
import { loadConfig } from "../src/config.mjs";

// Issue #1293 (PR 4, INT-ENV-REGISTRY): every `.env.example` key classed once, by the rules its own services read it by.

const EXAMPLE = readFileSync(fileURLToPath(new URL("../../.env.example", import.meta.url)), "utf8");
const exampleKeys = () => [...EXAMPLE.matchAll(/^#? ?([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1]);

test("the registry's keys are .env.example's, both ways, each once", () => {
	const keys = exampleKeys();
	assert.equal(new Set(keys).size, keys.length, "a key twice in .env.example");
	const missing = keys.filter((k) => !Object.hasOwn(ENV_REGISTRY, k));
	const extra = Object.keys(ENV_REGISTRY).filter((k) => !keys.includes(k));
	assert.deepEqual(missing, [], "a key .env.example documents and the registry does not class");
	assert.deepEqual(extra, [], "a key the registry classes and .env.example does not document");
});

test("the never list, pinned by name: no setting of the console writes these", () => {
	assert.deepEqual(ENV_NEVER_KEYS, ["PI_CONSOLE_ALLOWED_HOSTS", "PI_CONSOLE_BIND_PUBLIC", "PI_CONSOLE_LAN", "PI_CONSOLE_LAN_PORT", "PI_CONSOLE_LISTEN", "PI_CONSOLE_READ_ONLY", "PI_CONSOLE_TOKENS_FILE", "PI_HOST_REQUESTS", "PI_MODEL_RELAY_PORT", "PI_VALKEY_LISTEN", "PI_VALKEY_PORT", "PI_VALKEY_SHARED", "PI_WORKER_NAME", "VALKEY_PASSWORD", "VALKEY_URL"]);
	// The design's minimum, by name, whatever else joins it.
	for (const k of ["PI_CONSOLE_READ_ONLY", "VALKEY_URL", "VALKEY_PASSWORD", "PI_WORKER_NAME", "PI_HOST_REQUESTS"]) assert.equal(envKeyOf(k).class, "never", k);
	for (const k of ["PI_SECRET_RESOLVER_ROOTS", "PI_SCRIPT_ROOTS", "PI_JOB_IMAGE", "PI_GLOBAL_PI_DIR", "PI_SECRET_PROFILES", "PI_ON_FAILURE", "PI_ARTIFACTS_RENDER_HTML", "PI_ARTIFACTS_SCRIPTS"]) assert.equal(envKeyOf(k).class, "local", k);
});

test("each entry holds to its shape: a class, its reason, a sentence, the restart, and a widening's reason", () => {
	for (const [name, e] of Object.entries(ENV_REGISTRY)) {
		assert.ok(ENV_CLASSES.includes(e.class), `${name}: class`);
		assert.ok(e.component.length > 0 && e.component.every((c) => ENV_COMPONENTS.includes(c)), `${name}: component`);
		assert.equal(typeof e.parse, "function", `${name}: parse`);
		assert.match(e.sentence, /^[A-Z][^\n]{8,200}\.$/, `${name}: one sentence`);
		assert.ok(!/ - | -- |\u2014|\u2013/.test(e.sentence), `${name}: no dash as punctuation`);
		if (e.class === "remote") assert.equal(e.reason, null, `${name}: a remote key needs no reason`);
		else assert.ok(typeof e.reason === "string" && e.reason.length > 10 && !/ - |\u2014|:/.test(e.reason), `${name}: a ${e.class} key says why, in a clause that follows a colon of its own`);
		if (e.widens !== null) assert.ok(typeof e.widens.reason === "string" && e.widens.reason.length > 5 && typeof e.widens.when === "function", `${name}: a widening says why`);
		// A key a host request may change restarts only what a host's worker can: itself and its receiver.
		if (e.class === "remote") assert.ok(e.restart === "live" || e.restart.every((s) => s === "worker" || s === "receiver"), `${name}: a remote key restarts the worker or the receiver alone`);
		if (e.secret || e.class === "never") assert.equal(e.input, null, `${name}: no control`);
		else assert.ok(["switch", "number", "text"].includes(e.input) || Array.isArray(e.input?.choices), `${name}: a control`);
	}
	// The widening keys the design names, each with its own line.
	for (const k of ["PI_EGRESS", "PI_GLOBAL_ALLOW_EXTENSIONS", "PI_ARTIFACTS_SCRIPTS", "PI_DAILY_CAP", "PI_CONCURRENCY", "PI_MAX_COST_USD", "PI_FORWARD_ENV", "MERGE_APP_ID", "PI_MERGE_GATE"]) assert.ok(envKeyOf(k).widens, `${k} widens`);
});

test("the model relay set to hold a job to less asks first, and to more does not (#1311)", () => {
	const { widens } = envKeyOf("PI_MODEL_RELAY");
	const asks = (before, after) => widens.when(before, after, "PI_MODEL_RELAY");
	for (const [before, after] of [[null, "off"], ["auto", "off"], ["count", "off"], ["enforce", "off"], ["enforce", "count"], ["enforce", null], [null, "count"]]) assert.equal(asks(before, after), true, `${before} to ${after}`);
	for (const [before, after] of [["off", null], ["off", "count"], [null, "auto"], ["auto", null], ["count", "enforce"], [null, "enforce"], ["enforce", "enforce"]]) assert.equal(asks(before, after), false, `${before} to ${after}`);
});

test("a change widens in its own direction: egress off, extensions and scripts on, a raised or lifted cap, a list that grows", () => {
	assert.equal(envChangeWidens("PI_EGRESS", null, "0"), true);
	assert.equal(envChangeWidens("PI_EGRESS", "0", "1"), false);
	assert.equal(envChangeWidens("PI_EGRESS", "0", null), false);
	assert.equal(envChangeWidens("PI_GLOBAL_ALLOW_EXTENSIONS", "0", null), true, "unset loads them");
	assert.equal(envChangeWidens("PI_GLOBAL_ALLOW_EXTENSIONS", null, "0"), false);
	assert.equal(envChangeWidens("PI_ARTIFACTS_SCRIPTS", null, "1"), true);
	assert.equal(envChangeWidens("PI_ARTIFACTS_SCRIPTS", "1", "0"), false);
	assert.deepEqual([["0", null], ["0", "1"], [null, "0"], [null, "1"]].map(([a, b]) => envChangeWidens("PI_CUSTOM_VIEWS", a, b)), [true, true, false, false], "on unless a machine says 0");
	assert.equal(envChangeWidens("PI_CONCURRENCY", "3", "5"), true);
	assert.equal(envChangeWidens("PI_CONCURRENCY", null, "2"), false, "below the default of 3");
	assert.equal(envChangeWidens("PI_CONCURRENCY", null, "4"), true, "above the default of 3");
	assert.equal(envChangeWidens("PI_WEEKLY_CAP", "100", null), true, "unset is no weekly window");
	assert.equal(envChangeWidens("PI_WEEKLY_CAP", null, "100"), false);
	assert.equal(envChangeWidens("PI_MAX_COST_USD", "2.50", "3"), true);
	assert.equal(envChangeWidens("PI_MAX_COST_USD", "2.50", "1.25"), false);
	assert.equal(envChangeWidens("PI_ALLOWED_MODELS", "anthropic/claude-sonnet-5-5", null), true, "unset allows any");
	assert.equal(envChangeWidens("PI_ALLOWED_MODELS", "anthropic/claude-sonnet-5-5,anthropic/claude-haiku-5-5", "anthropic/claude-sonnet-5-5"), false);
	assert.equal(envChangeWidens("PI_FORWARD_ENV", "A_KEY", "A_KEY,B_KEY"), true);
	assert.equal(envChangeWidens("PI_MERGE_GATE", "off", null), true);
	assert.equal(envChangeWidens("PI_MERGE_GATE", null, "off"), false);
	assert.equal(envChangeWidens("GITHUB_AUTH_SOURCE", "app", null), true, "unset is the gh login");
	assert.equal(envChangeWidens("PI_LIVE_TRANSCRIPTS", null, "0"), false, "no widening line where none is declared");
});

test("a value is judged by the reader's own parse, its refusal a closed word that never echoes the value", () => {
	assert.equal(envValueProblem("PI_CONCURRENCY", "4"), null);
	for (const bad of ["abc", "0", "-1", "4.5", ""]) assert.equal(envValueProblem("PI_CONCURRENCY", bad), "invalid-value", bad);
	assert.equal(envValueProblem("PI_EGRESS", "false"), "invalid-value", "the strict switch refuses what its reader refuses");
	assert.equal(envValueProblem("PI_UPDATES_LOOK", "yes"), "invalid-value", "narrowed to 0 or 1");
	for (const bad of ["a\nb", "a\u0000b", "x".repeat(1025), " 4", "4 "]) assert.equal(envValueProblem("PI_UPDATES_PROXY", bad), "invalid-value", JSON.stringify(bad).slice(0, 20));
	assert.equal(envValueProblem("NOT_A_KEY", "1"), "key-unknown");
	assert.equal(envValueProblem("PI_ON_FAILURE", "relative/hook"), "invalid-value", "a path is absolute");
	assert.equal(envValueProblem("PI_ARTIFACTS_SCRIPTS", "1"), null);
	assert.equal(envValueProblem("PI_CONSOLE_IDLE_MINUTES", "4"), "invalid-value", "the console's own bound, 5 to 1440");
});

// THE PARITY: a value the worker refuses at boot, naming its key, the registry refuses too (the console must never write a
// value that stops the worker); and where the registry says `exact`, it refuses nothing the worker takes. Each worker key
// read by `loadConfig`, over values a person might type.
const SAMPLES = ["0", "1", "2", "3", "7", "30", "99", "100", "101", "200", "201", "1000", "20000", "20001", "-1", "1.5", "2.50", "abc", "on", "off", "auto", "4g", "512m", "1g", "local", "podman", "docker", "webhook", "poll", "anthropic", "claude-sonnet-5-5", "anthropic/claude-sonnet-5-5", "/srv/x", "relative", "https://console.example.org", "egress=enforced", "x y"];
// A rule across keys or files is not one value's: a dollar window needs a per-job cap, the overlay folder must exist, and
// the merge identity needs its installation, its key and the app source. The base gives each what it needs, so what is
// judged is the value; the host's own plan asks `loadConfig` of its whole environment for the rest (host-env-ops.test.mjs).
const BASE = Object.freeze({ PI_DAILY_COST_USD: { PI_MAX_COST_USD: "0.01" }, PI_WEEKLY_COST_USD: { PI_MAX_COST_USD: "0.01" }, PI_MONTHLY_COST_USD: { PI_MAX_COST_USD: "0.01" } });
const ACROSS_KEYS = Object.freeze(["MERGE_APP_ID", "MERGE_APP_INSTALLATION_ID"]);
const bootRefuses = (key, value) => {
	try {
		loadConfig({ ...(BASE[key] ?? {}), [key]: value }, { fileExists: () => true });
		return false;
	} catch (error) {
		return error?.piDispatchConfig === true && String(error.message).includes(key);
	}
};

test("parity with the worker's own loadConfig: every value it refuses naming the key, the registry refuses; exact keys refuse nothing more", () => {
	const disagreements = [];
	for (const [key, entry] of Object.entries(ENV_REGISTRY)) {
		if (!entry.component.includes("worker") || entry.secret || entry.class === "never" || ACROSS_KEYS.includes(key)) continue;
		for (const value of SAMPLES) {
			const worker = bootRefuses(key, value);
			const registry = envValueProblem(key, value) !== null;
			if (worker && !registry) disagreements.push(`${key}=${value}: the worker refuses it, the registry takes it`);
			if (entry.exact && registry && !worker) disagreements.push(`${key}=${value}: the registry refuses it, the worker takes it`);
		}
	}
	assert.deepEqual(disagreements, []);
});

test("the parity test sees a parser that drifts: a registry that took a value the worker refuses is named", () => {
	// A mutation the parity must catch: PI_CONCURRENCY read as any text.
	const key = "PI_CONCURRENCY";
	const loose = { ...ENV_REGISTRY[key], parse: (v) => v };
	const caught = SAMPLES.filter((v) => bootRefuses(key, v) && (() => { try { loose.parse(v, key); return false; } catch { return true; } })() === false);
	assert.ok(caught.includes("abc") && caught.includes("0"), "the loose parser takes what the worker refuses");
});
