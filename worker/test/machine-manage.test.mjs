import assert from "node:assert/strict";
import { chmodSync, existsSync, linkSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { publishRedactor } from "../src/doctor-results.mjs";
import { readOverlayMcp } from "../src/mcp-config.mjs";
import { entryHoldsSecret, globalTextProblem, makeBundleTry, makeGlobalFiles, makeSettingsRead, makeUpdatesLook } from "../src/machine-manage.mjs";
import { MACHINE_LIMITS, textDigest, validHostResult } from "../src/setup-contract.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1362 (DES-MACHINE-MANAGED): what a person manages on one machine from any console.

const ok = (op, phase, got) => { assert.equal(validHostResult({ version: 1, id: "a".repeat(32), op, phase, ...got }), true, JSON.stringify(got)); return got; };
const both = async (op, o, input = {}) => ok(op, "apply", await o.apply(input, ok(op, "plan", await o.plan(input)).digest));
const TOKEN = `glpat-${"a1B2c3D4e5".repeat(2)}`;

test("settings-read: every value a page may show, and a secret only as set", async () => {
	const dir = realpathSync(tempDir("manage-"));
	writeFileSync(join(dir, ".env"), `PI_CONCURRENCY=3\nGITLAB_TOKEN=${TOKEN}\nVALKEY_URL=redis://:hunter2-long@10.0.0.5:6380\nPI_ON_FAILURE=/opt/x.sh\nNOT_OURS=1\n`, { mode: 0o600 });
	const op = makeSettingsRead({ host: "a", dir, running: { PI_CONCURRENCY: "2", PI_ON_FAILURE: "/opt/x.sh", GITLAB_TOKEN: TOKEN, VALKEY_URL: "redis://:hunter2-long@10.0.0.5:6380" }, overlay: () => ({ overlay: { dailyCap: 20, defaultModel: "a/b", unknown: 1 } }), redact: publishRedactor([TOKEN]) });
	const got = await both("settings-read", op);
	const { shown } = got.plan;
	assert.equal(shown.env.PI_CONCURRENCY, "3");
	assert.equal(shown.env.PI_ON_FAILURE, "/opt/x.sh", "an operator's own setting, on an answer that is kept apart");
	assert.ok(shown.set.includes("GITLAB_TOKEN") && shown.set.includes("VALKEY_URL"), "an address with a password in it is no address to show");
	assert.deepEqual(shown.pending, ["PI_CONCURRENCY"], "what the file says and this worker does not run with yet");
	assert.deepEqual(shown.unread, []);
	assert.equal(shown.overlay.dailyCap, "20");
	assert.doesNotMatch(JSON.stringify(got), /glpat|hunter2|NOT_OURS|unknown/);
	assert.equal((await makeSettingsRead({ host: "a", dir, overlay: () => ({ invalid: "x" }), redact: (t) => t }).apply({}, (await op.plan({})).digest)).plan.shown.overlay, null, "one that does not read is not an empty one");
	chmodSync(join(dir, ".env"), 0o666);
	assert.equal((await op.apply({}, (await op.plan({})).digest)).reason, "env-unsafe");
});

test("settings-read: what the file does not hold waits for no restart, and a line nobody can be sure of is not known", async () => {
	const read = async (text, running, platform = "darwin") => {
		const dir = realpathSync(tempDir("manage-"));
		if (text !== null) writeFileSync(join(dir, ".env"), text, { mode: 0o600 });
		return (await both("settings-read", makeSettingsRead({ host: "a", dir, platform, running, overlay: () => ({ overlay: {} }), redact: (t) => t }))).plan.shown;
	};
	const unit = await read(null, { PI_CONCURRENCY: "2", VALKEY_URL: "redis://x:6379" });
	assert.deepEqual([unit.env, unit.set, unit.pending, unit.unread], [{}, [], [], []], "settings from the service itself");
	const odd = await read("PI_DAILY_CAP=9\nPI_CONCURRENCY=4 # four\n", { PI_CONCURRENCY: "2" });
	assert.ok(odd.unread.includes("PI_CONCURRENCY"));
	assert.ok(!odd.pending.includes("PI_CONCURRENCY") && !Object.hasOwn(odd.env, "PI_CONCURRENCY"));
});

test("bundle-try: the names a resolver gives and never a value, and each way it can fail in its own word", async () => {
	const bundles = { web: { project: "web", profile: "op", ref: "op://vault/web" } };
	const asked = [];
	let answer = { ok: true, vars: { B: "value-of-b", A: "value-of-a", "not a name": "x" } };
	const op = makeBundleTry({ host: "a", bundles: () => bundles, resolve: async (b) => { asked.push(b); if (answer instanceof Error) throw answer; return answer; } });
	assert.equal((await op.plan({ bundle: "other" })).reason, "bundle-unknown");
	assert.equal((await op.plan({ bundle: "constructor" })).reason, "bundle-unknown", "an inherited name is none");
	const got = await both("bundle-try", op, { bundle: "web" });
	assert.deepEqual(got.plan.shown, { state: "ok", names: ["A", "B"], more: 1 });
	assert.doesNotMatch(JSON.stringify(got), /value-of|vault/);
	assert.deepEqual(asked, [{ id: "web", ...bundles.web }], "the plan asks no resolver");
	for (const [said, state] of [[{ reserved: "PATH" }, "reserved"], [{ profileUnknown: "op" }, "resolver-unknown"], [{ ambiguous: "op" }, "resolver-twice"], [{ unreachable: true }, "unreachable"], [{ unresolved: true, failure: "quoted", name: "A" }, "refused"], [new Error("secret words"), "unreachable"]]) {
		answer = said;
		assert.deepEqual((await both("bundle-try", op, { bundle: "web" })).plan.shown, { state, names: [], more: 0 });
	}
	const { digest } = await op.plan({ bundle: "web" });
	bundles.web = { ...bundles.web, ref: "op://vault/other" };
	assert.equal((await op.apply({ bundle: "web" }, digest)).reason, "plan-stale", "another binding than was shown");
	const unread = makeBundleTry({ host: "a", bundles: () => { throw new Error("x"); }, resolve: async () => answer });
	assert.equal((await unread.plan({ bundle: "web" })).reason, "bundles-unread");
});

test("updates-look: only where this machine looks, and one at a time", async () => {
	assert.equal((await makeUpdatesLook({ host: "a", runs: () => null }).plan({})).reason, "look-off");
	let running = false, started = 0;
	const op = makeUpdatesLook({ host: "a", runs: () => ({ isRunning: () => running, runOnce: async () => { running = true; started += 1; } }) });
	assert.deepEqual((await both("updates-look", op)).effects, ["start-look"]);
	assert.equal((await op.apply({}, (await op.plan({})).digest)).reason, "running");
	assert.equal(started, 1);
});

const SKILL = "---\nname: triage\ndescription: Sort new issues\n---\nDo it.\n";
function overlay() {
	const dir = join(realpathSync(tempDir("manage-global-")), "pi");
	mkdirSync(join(dir, "skills", "triage"), { recursive: true });
	writeFileSync(join(dir, "APPEND_SYSTEM.md"), "Be brief.\n");
	writeFileSync(join(dir, "skills", "triage", "SKILL.md"), SKILL);
	return { dir, ops: makeGlobalFiles({ host: "a", dir, redact: publishRedactor([]) }) };
}
const change = (file, was, text, name) => ({ file, ...(name ? { name } : {}), was: was === null ? null : textDigest(was), becomes: text === null ? null : textDigest(text) });
/** As a request does it: the plan has the digests alone, the apply the text. */
async function write(ops, input, text) {
	const plan = ok("global-write", "plan", await ops["global-write"].plan(input));
	return plan.state === "planned" ? ok("global-write", "apply", await ops["global-write"].apply({ ...input, ...(text === null ? {} : { text }) }, plan.digest)) : plan;
}

test("global-files: the persona, the providers and the skills as they are, and one with a secret in it is only named", async () => {
	const { dir, ops } = overlay();
	writeFileSync(join(dir, "models.json"), JSON.stringify({ providers: { own: { baseUrl: "http://10.0.0.9/v1", api: "openai-completions", apiKey: "sk-literal-key-in-the-file", models: [] } } }));
	mkdirSync(join(dir, "skills", "empty"));
	writeFileSync(join(dir, "skills", "big"), "no folder");
	const { shown } = (await both("global-files", ops["global-files"])).plan;
	assert.equal(shown.persona.text, "Be brief.\n");
	assert.deepEqual([shown.models.text, shown.models.why], [null, "secret"]);
	// One that does not parse can hide a key from the look for one, so its text is never read out; one a model sends is a key too.
	for (const [text, why] of [['{ "providers": { "own": { "apiKey": "plainwordkey" } }', "invalid"], [JSON.stringify({ providers: { own: { apiKey: "plainwordkey", models: "x" } } }), "invalid"], [JSON.stringify({ providers: { own: { baseUrl: "http://10.0.0.9/v1", api: "openai-completions", apiKey: "$OWN", models: [{ id: "q", headers: { "x-api-key": "plainwordkey" } }] } } }), "secret"]]) {
		writeFileSync(join(dir, "models.json"), text);
		const got = (await both("global-files", ops["global-files"])).plan.shown.models;
		assert.deepEqual([got.text, got.why], [null, why]);
	}
	assert.deepEqual(shown.skills.map((s) => [s.name, s.text]), [["triage", SKILL]]);
	assert.equal((await makeGlobalFiles({ host: "a", dir: null, redact: (t) => t })["global-files"].plan({})).reason, "no-overlay-dir");
});

test("global-write: written over the text that was seen, made where there was none, and taken away", async () => {
	const { dir, ops } = overlay();
	assert.equal((await write(ops, change("persona", "Be brief.\n", "Be kind.\n"), "Be kind.\n")).state, "applied");
	assert.equal(readFileSync(join(dir, "APPEND_SYSTEM.md"), "utf8"), "Be kind.\n");
	assert.equal((await write(ops, change("persona", "Be brief.\n", "Other.\n"), "Other.\n")).reason, "plan-stale", "someone changed it meanwhile");
	const fresh = SKILL.replace("triage", "review");
	assert.equal((await write(ops, change("skill", null, fresh, "review"), fresh)).state, "applied");
	assert.equal(readFileSync(join(dir, "skills", "review", "SKILL.md"), "utf8"), fresh);
	writeFileSync(join(dir, "skills", "triage", "helper.sh"), "echo\n");
	assert.equal((await write(ops, change("skill", SKILL, null, "triage"), null)).reason, "skill-holds-more", "its other files are not a page's to remove");
	assert.equal((await write(ops, change("skill", fresh, null, "review"), null)).state, "applied");
	assert.equal(existsSync(join(dir, "skills", "review")), false);
	assert.deepEqual(readdirSync(dir).filter((n) => n.endsWith(".tmp")), []);
});

test("global-write: a secret, what pi would not load and a link are refused, and nothing is written", async () => {
	const { dir, ops } = overlay();
	const redact = publishRedactor([]);
	const cases = [
		["persona", undefined, `Use ${TOKEN}\n`, "global-secret"], ["persona", undefined, " \n", "global-invalid"], ["persona", undefined, "a\u0000b", "global-invalid"],
		["models", undefined, "{", "global-invalid"], ["models", undefined, JSON.stringify({ providers: { own: { baseUrl: "http://x/v1", api: "openai-completions", apiKey: "literal", models: [] } } }), "global-secret"],
		["skill", "review", "Do it.\n", "global-invalid"], ["skill", "review", SKILL, "global-invalid"], ["persona", undefined, "x".repeat(MACHINE_LIMITS.globalTextBytes + 1), "global-invalid"],
	];
	for (const [file, name, text, reason] of cases) {
		assert.equal(globalTextProblem({ file, name }, text, { redact }), reason, `${file} ${text.slice(0, 20)}`);
		assert.equal((await write(ops, change(file, file === "persona" ? "Be brief.\n" : null, text, name), text)).reason, reason, "the machine judges it itself");
	}
	assert.equal(globalTextProblem({ file: "skill", name: "triage" }, SKILL, { redact }), null);
	assert.equal(globalTextProblem({ file: "models" }, JSON.stringify({ providers: { own: { baseUrl: "http://x/v1", api: "openai-completions", apiKey: "$OWN_KEY", models: [] } } }), { redact }), null);
	assert.equal(readFileSync(join(dir, "APPEND_SYSTEM.md"), "utf8"), "Be brief.\n");
	const elsewhere = join(dir, "..", "elsewhere");
	mkdirSync(elsewhere);
	symlinkSync(elsewhere, join(dir, "skills", "review"));
	const text = SKILL.replace("triage", "review");
	assert.equal((await write(ops, change("skill", null, text, "review"), text)).reason, "global-unsafe", "a folder that is a link leads elsewhere");
	assert.deepEqual(readdirSync(elsewhere), []);
	linkSync(join(dir, "APPEND_SYSTEM.md"), join(dir, "..", "second-name"));
	assert.equal((await write(ops, change("persona", "Be brief.\n", "New.\n"), "New.\n")).reason, "global-unsafe");
	assert.equal((await both("global-files", ops["global-files"])).plan.shown.persona.why, "unsafe");
});

const DOCS = { type: "http", url: "https://mcp.example.com/mcp", headers: { Authorization: "Bearer ${DOCS_TOKEN}" }, description: "Docs", exposure: "hidden", toolExposure: { search: "codemode" } };
test("mcp-servers: put in this machine's own list beside what is there, taken out again, and never over the other list (#1323)", async () => {
	const { dir, ops } = overlay();
	const path = join(dir, "mcp.integrations.json");
	const ask = async (input) => { const plan = ok("mcp-servers", "plan", await ops["mcp-servers"].plan(input)); return plan.state === "planned" ? ok("mcp-servers", "apply", await ops["mcp-servers"].apply(input, plan.digest)) : plan; };
	assert.deepEqual((await ask({ set: { docs: DOCS }, remove: [] })).plan, { added: ["docs"], changed: [], removed: [], before: {}, stays: [] });
	const late = await ops["mcp-servers"].plan({ set: { wiki: DOCS }, remove: [] });
	await ask({ set: { "docs-write": { ...DOCS, headers: { Authorization: "Bearer ${DOCS_WRITE}" } } }, remove: [] });
	assert.deepEqual(Object.keys(readOverlayMcp(dir).servers), ["docs", "docs-write"]);
	assert.equal((await ops["mcp-servers"].apply({ set: { wiki: DOCS }, remove: [] }, late.digest)).reason, "plan-stale", "someone added one meanwhile");
	assert.equal((await ask({ set: { docs: { ...DOCS } }, remove: [] })).state, "unchanged");
	const changed = (await ask({ set: { docs: { ...DOCS, description: "Other" } }, remove: ["docs-write", "never-there"] })).plan;
	assert.deepEqual([changed.changed, changed.removed, Object.keys(changed.before)], [["docs"], ["docs-write"], ["docs", "docs-write"]]);
	assert.equal(changed.before.docs.description, "Docs", "what Undo puts back");
	assert.deepEqual(changed.stays, [new URL(DOCS.url).hostname], "docs still uses the host docs-write did");
	assert.deepEqual((await ops["mcp-servers"].plan({ set: {}, remove: ["docs"] })).plan.stays, [], "nobody uses it any more");
	for (const [entry, bad] of [[{ command: "/opt/acme/mcp", args: ["--token", "hunter2hunter2"] }, true], [{ command: "/opt/acme/mcp", args: ["--api-key=abcdef"] }, true], [{ command: "/opt/acme/mcp", args: ["9f8e7d6c5b4a39281706f5e4d3c2b1a0"] }, true], [{ url: "https://h.example/s/9f8e7d6c5b4a39281706f5e4d3c2b1a0/mcp" }, true],
		[{ command: "/opt/acme/mcp", args: ["--token", "${ACME_TOKEN}", "--token-env", "ACME", "--key-file", "/run/secrets/k", "--stdio"] }, false], [{ url: "https://h.example/mcp/${ACME_KEY}/sse" }, false], [{ url: "https://h.example/mcp/${ZAPIER_MCP_READ_KEY_2026}/sse" }, false],
		[{ url: "https://h.example/projects/my_project_2026_eu_west/" }, false], [{ command: "mcp", args: ["--project=acme_web_platform_team_2"] }, false],
		[{ command: "mcp", args: ["--auth", "hunter2"] }, true], [{ command: "mcp", args: ["--user", "me:hunter2"] }, true], [{ command: "mcp", args: ["--header", "X-Api-Key: hunter2"] }, true], [{ command: "mcp", args: ["--header", "X-Api-Key: ${ACME_KEY}"] }, false],
		[{ url: "https://h.example/s/3f0c1d2e-4b5a-4c6d-8e7f-9a0b1c2d3e4f/mcp" }, true], [{ command: "/opt/acme/mcp", args: ["3f0c1d2e-4b5a-4c6d-8e7f-9a0b1c2d3e4f"] }, true], [{ command: "/opt/acme/mcp", args: ["--token", "-abc123"] }, true], [{ command: "/opt/acme/mcp", args: ["--token", "--verbose"] }, false], [{ command: "/opt/acme/mcp", args: ["--auth", "--port=3000", "--no-token", "--http2"] }, false],
		[{ url: "https://h.example/mcp", description: "key 0a1b2c3d4e5f60718293a4b5" }, true]]) assert.equal(entryHoldsSecret(entry, (t) => t), bad, JSON.stringify(entry));

	writeFileSync(join(dir, "mcp.json"), JSON.stringify({ mcpServers: { linear: DOCS } }));
	const was = readFileSync(path, "utf8");
	for (const [set, reason] of [[{ linear: DOCS }, "mcp-name-taken"], [{ x: { ...DOCS, headers: { Authorization: "Bearer abc" } } }, "global-invalid"], [{ x: { ...DOCS, description: `Use ${TOKEN}` } }, "global-secret"], [{ x: { ...DOCS, headers: { Authorization: "Bearer ${GH_TOKEN}" } } }, "global-invalid"]]) assert.equal((await ask({ set, remove: [] })).reason, reason);
	writeFileSync(path, "{");
	assert.equal((await ask({ set: { x: DOCS }, remove: [] })).reason, "mcp-list-unread");
	writeFileSync(path, was);
	rmSync(path);
	symlinkSync(join(dir, "mcp.json"), path);
	assert.equal((await ask({ set: { x: DOCS }, remove: [] })).reason, "global-unsafe");
	assert.equal((await makeGlobalFiles({ host: "a", dir: null, redact: (t) => t })["mcp-servers"].plan({ set: { docs: DOCS }, remove: [] })).reason, "no-overlay-dir");
});
