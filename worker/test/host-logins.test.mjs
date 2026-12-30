import assert from "node:assert/strict";
import { test } from "node:test";
import * as fs from "node:fs";
import { join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { makeLoginOperations } from "../src/host-logins.mjs";
import { makeHostOperations } from "../src/host-operations.mjs";
import { NEXT_LOGINS_MAX, parseAuthConnections } from "../src/auth-policy.mjs";
import { HOST_LOGIN_OPERATIONS, LOGIN_LIST_MAX, LOGIN_REASONS, LOGIN_UNREAD, LOGIN_USE_KINDS, loginPlanOk } from "../src/login-contract.mjs";
import { LOGIN_USAGE, loginAskOf, runLoginEdit } from "../src/login-cli.mjs";
import { editLogins, readLoginFile, writeLoginFile } from "../src/login-file.mjs";
import { loginPinKey, writeLoginPin } from "../src/login-pins.mjs";
import { makeOverExtra } from "../src/login-over.mjs";
import { makeLoginUses, otherMachines } from "../src/login-uses.mjs";
import { loginPlanLines, loginReasonWords } from "../src/login-words.mjs";
import { stagedLoginPackages, wireLoginOperations } from "../src/login-wiring.mjs";
import { loginToken } from "../src/capabilities.mjs";
import { PACKAGES_SUBDIR, STAGE_MANIFEST, readStageManifest } from "../src/packages.mjs";
import { SETUP_LOCK_FILE, acquireSetupLock } from "../src/setup-lock.mjs";
import { creditView } from "../src/plan-credit-counter.mjs";
import { hostInputOf, validHostResult } from "../src/setup-contract.mjs";

// Issue #1605, section 5: a person's changes to a host's logins, over a real file, the real lock and the worker's own parser.

const gpt = (id, more = {}) => ({ id, provider: "openai", adapter: "openai-chatgpt", ownerHost: "h", ...more });
const PACKAGE = { adapter: "pi-anthropic-oauth@0.3.11", root: "/overlay/packages/staged-1/node_modules/pi-anthropic-oauth", digest: "a".repeat(64) };
const claude = (id, more = {}) => ({ id, provider: "anthropic", ownerHost: "h", ...PACKAGE, ...more });
const google = (id, more = {}) => ({ id, provider: "google-ai-ultra", adapter: "google-ai-ultra", ownerHost: "h", client: "pi", acceptsGoogleUnpaidServicesTerms: true, ...more });
const NONE = { uses: [], unread: [] };

/** A deployment folder with a connections file, and the operations over it. `ask` plans and applies as a request over the queue is held. */
function world(doc, over = {}) {
	const dir = fs.realpathSync(tempDir("host-logins-"));
	const path = join(dir, "auth-connections.json");
	fs.writeFileSync(path, typeof doc === "string" ? doc : `${JSON.stringify(doc, null, 2)}\n`, { mode: 0o640 });
	fs.chmodSync(path, 0o640);
	const out = { dir, path, published: 0, states: {}, uses: NONE };
	const operations = makeLoginOperations({
		host: "h", path, stagedAdapters: () => over.staged ?? [], stateOf: async (id) => out.states[id] ?? "disconnected", usesOf: async () => out.uses, alsoOn: async () => [],
		lock: () => acquireSetupLock(dir), changed: async () => { out.published += 1; }, ...over.deps,
	});
	const held = (phase, op, got) => { assert.equal(validHostResult({ version: 1, id: "a".repeat(32), op, phase, ...got }), true, JSON.stringify(got)); return got; };
	out.plan = async (op, input) => { const asked = hostInputOf(op, input); assert.deepEqual(asked, input, "the wire takes this input"); return held("plan", op, await operations.plan(op, asked)); };
	out.apply = async (op, input, digest) => held("apply", op, await operations.apply(op, hostInputOf(op, input), digest));
	out.ask = async (op, input) => { const got = await out.plan(op, input); return got.state === "planned" ? out.apply(op, input, got.digest) : got; };
	out.file = () => JSON.parse(fs.readFileSync(path, "utf8"));
	out.files = () => fs.readdirSync(dir).sort();
	return out;
}

test("each change writes what its plan said and nothing else, at the lowest version, with the file's mode", async () => {
	const first = { bindings: { openai: "gpt-a" }, version: 1, connections: [{ ownerHost: "h", ...gpt("gpt-a"), extraUsageCreditMicros: 5 }] };
	const w = world(first);
	const added = await w.plan("auth-add", { connection: "gpt-b", provider: "openai" });
	assert.deepEqual(added.plan, { connection: "gpt-b", provider: "openai", adapter: "openai-chatgpt", from: "built-in", after: { name: null, plan: null }, defaultNow: "gpt-a", alsoOn: [], rewrites: false });
	assert.deepEqual(w.file(), first, "a plan writes nothing");
	assert.equal((await w.apply("auth-add", { connection: "gpt-b", provider: "openai" }, added.digest)).effects[0], "write-logins");
	assert.deepEqual(w.file(), { ...first, connections: [...first.connections, gpt("gpt-b")] }, "version 1 still, and the default did not move");
	assert.equal(fs.statSync(w.path).mode & 0o777, 0o640);
	assert.deepEqual(w.files(), ["auth-connections.json"], "no lock and no copy left");
	// The first name makes it version 2, and says so; taking the last one away makes it 1 again.
	const named = await w.ask("auth-edit", { connection: "gpt-b", name: "Home", plan: "ChatGPT Plus" });
	assert.equal(named.plan.rewrites, true);
	assert.deepEqual([w.file().version, w.file().connections[1].name, w.file().connections[1].plan], [2, "Home", "ChatGPT Plus"]);
	assert.equal((await w.ask("auth-edit", { connection: "gpt-b", plan: null })).plan.rewrites, false);
	assert.deepEqual([w.file().version, w.file().connections[1].plan], [2, undefined]);
	await w.ask("auth-edit", { connection: "gpt-b", name: null });
	assert.equal(w.file().version, 1);
	assert.equal((await w.ask("auth-edit", { connection: "gpt-b", name: null })).state, "unchanged");
	// The default and the list.
	assert.equal((await w.ask("auth-default", { connection: "gpt-b" })).plan.defaultNow, "gpt-a");
	assert.deepEqual([w.file().bindings, w.file().version], [{ openai: "gpt-b" }, 1]);
	const list = await w.ask("auth-next", { provider: "openai", logins: ["gpt-b", "gpt-a"], terms: true });
	assert.deepEqual([list.plan.rewrites, w.file().next], [true, { openai: { logins: ["gpt-b", "gpt-a"], acceptsNextLoginTerms: true } }]);
	await w.ask("auth-next", { provider: "openai", logins: [] });
	assert.deepEqual([w.file().next, w.file().version], [undefined, 1]);
	assert.equal((await w.ask("auth-remove", { connection: "gpt-a" })).state, "applied");
	assert.deepEqual(w.file(), { bindings: { openai: "gpt-b" }, version: 1, connections: [gpt("gpt-b")] });
	assert.equal(w.published, 8, "each write is published, and no plan is");
	parseAuthConnections(w.file());
});

test("a change that is not one is refused by its own word, and the file stays as it was", async () => {
	const rows = [gpt("gpt-a", { name: "Work" }), gpt("gpt-b"), gpt("far", { ownerHost: "h2" })];
	const w = world({ version: 2, connections: rows, bindings: { openai: "gpt-a" } });
	const before = fs.readFileSync(w.path, "utf8");
	for (const [op, input, reason] of [
		["auth-add", { connection: "gpt-b", provider: "openai" }, "login-exists"],
		["auth-add", { connection: "gpt-c", provider: "openai", name: "WORK" }, "login-name-taken"],
		["auth-add", { connection: "gpt-c", provider: "openai", name: "x".repeat(61) }, "invalid-value"],
		["auth-edit", { connection: "gpt-b", name: "work" }, "login-name-taken"],
		["auth-edit", { connection: "gpt-b", plan: " Plus" }, "invalid-value"],
		["auth-edit", { connection: "nope", name: "x" }, "auth-connection-unknown"],
		["auth-edit", { connection: "far", name: "x" }, "auth-other-host"],
		["auth-default", { connection: "far" }, "auth-other-host"],
		["auth-remove", { connection: "far" }, "auth-other-host"],
		["auth-next", { provider: "openai", logins: ["gpt-a", "gpt-b"] }, "login-terms-missing"],
		["auth-next", { provider: "openai", logins: ["gpt-a"], terms: true }, "invalid-value"],
		["auth-next", { provider: "openai", logins: ["gpt-a", "nope"], terms: true }, "auth-connection-unknown"],
		["auth-next", { provider: "anthropic", logins: ["gpt-a", "gpt-b"], terms: true }, "auth-connection-unknown"],
	]) assert.deepEqual([(await w.ask(op, input)).reason, fs.readFileSync(w.path, "utf8") === before], [reason, true], `${op} ${JSON.stringify(input)}`);
	// Another machine's login may stand on this machine's list, and the plan says whose it is.
	assert.deepEqual((await w.plan("auth-next", { provider: "openai", logins: ["gpt-a", "far"], terms: true })).plan.away, ["far"]);
	const full = world({ version: 1, connections: Array.from({ length: 32 }, (_, i) => gpt(`gpt-${i}`)), bindings: {} });
	assert.equal((await full.ask("auth-add", { connection: "one-more", provider: "openai" })).reason, "login-file-full");
	for (const [op, input] of [["auth-next", { provider: "openai", logins: ["a", "a"], terms: true }], ["auth-next", { provider: "openai", logins: ["a", "b"], terms: "yes" }], ["auth-add", { connection: "x", provider: "openai", terms: true }], ["auth-add", { connection: "x", provider: "openai", root: "/x" }], ["auth-edit", { connection: "x" }], ["auth-default", { connection: "../x" }], ["auth-remove", { connection: "x", force: true }]]) assert.equal(hostInputOf(op, input), null, JSON.stringify(input));
	assert.equal((await world({ version: 1, connections: [], bindings: {} }, { deps: { path: null } }).plan("auth-add", { connection: "x", provider: "openai" })).reason, "auth-unconfigured");
	assert.equal(LOGIN_LIST_MAX, NEXT_LOGINS_MAX);
});

test("a Claude login takes the package this machine has, and a Google one a client it has: what is missing is said", async () => {
	const other = { ...PACKAGE, adapter: "pi-anthropic-oauth@0.3.6", root: "/overlay/other" };
	const ask = (rows, staged) => { const w = world({ version: 1, connections: rows, bindings: {} }, { staged }); return w.ask("auth-add", { connection: "claude-b", provider: "anthropic" }).then((got) => [got.reason, got.plan?.from, w.file().connections.at(-1)]); };
	assert.equal((await ask([], []))[0], "login-package-missing");
	assert.equal((await ask([], [PACKAGE, other]))[0], "login-package-unclear");
	assert.deepEqual(await ask([], [PACKAGE]), ["ready", "staged", { id: "claude-b", provider: "anthropic", adapter: PACKAGE.adapter, ownerHost: "h", root: PACKAGE.root, digest: PACKAGE.digest }]);
	assert.deepEqual((await ask([claude("claude-a")], [other])).slice(0, 2), ["ready", "login"], "the one in use wins over what is staged beside it");
	assert.equal((await ask([claude("claude-a"), claude("claude-c", other)], [PACKAGE]))[0], "login-package-unclear");
	assert.equal((await ask([claude("claude-a", { ownerHost: "h2" })], []))[0], "login-package-missing", "another machine's package is not on this one");

	const own = { id: "123-abc.apps.googleusercontent.com", secret: "GOCSPX-0123456789abcdefghijklmnopqr" };
	const w = world({ version: 1, connections: [google("g-a", { client: own })], bindings: {} });
	const add = (more) => w.ask("auth-add", { connection: "g-b", provider: "google-ai-ultra", ...more });
	assert.equal((await add({ client: "pi" })).reason, "login-terms-missing");
	assert.equal((await add({ terms: true })).reason, "login-client-missing");
	assert.equal((await add({ terms: true, client: "g-x" })).reason, "login-client-missing");
	const done = await add({ terms: true, client: "g-a" });
	assert.equal(done.state, "applied", JSON.stringify(done));
	assert.deepEqual(w.file().connections.at(-1), google("g-b", { client: own }));
	assert.doesNotMatch(JSON.stringify([done, await w.plan("auth-add", { connection: "g-c", provider: "google-ai-ultra", client: "g-a", terms: true })]), /GOCSPX|googleusercontent/, "a client is in no answer");
});

test("a staged package that is not as it was reviewed is not offered, whatever the manifest says of it", () => {
	const overlay = tempDir("host-logins-overlay-");
	const dir = "staged-0";
	fs.mkdirSync(join(overlay, PACKAGES_SUBDIR, dir), { recursive: true });
	fs.writeFileSync(join(overlay, PACKAGES_SUBDIR, dir, "package.json"), JSON.stringify({ name: "pi-anthropic-oauth", version: "0.3.11" }));
	fs.writeFileSync(join(overlay, PACKAGES_SUBDIR, STAGE_MANIFEST), JSON.stringify({ packages: [{ name: "pi-anthropic-oauth", version: "0.3.11", dir }] }));
	assert.equal(readStageManifest({ globalPiDir: overlay }).packages.length, 1, "the manifest names it");
	assert.deepEqual([stagedLoginPackages(overlay), stagedLoginPackages(null)], [[], []]);
});

test("a login that something names, or that something unread could name, is not taken away, and neither is one that is signed in", async () => {
	const w = world({ version: 2, connections: [gpt("gpt-a"), gpt("gpt-b"), gpt("gpt-c")], bindings: { openai: "gpt-a" }, next: { openai: { logins: ["gpt-a", "gpt-b"], acceptsNextLoginTerms: true } } });
	const before = fs.readFileSync(w.path, "utf8");
	// Even where the reader of uses says nothing, the file's own default and list hold.
	for (const id of ["gpt-a", "gpt-b"]) assert.equal((await w.ask("auth-remove", { connection: id })).reason, "login-in-use");
	w.uses = { uses: Array.from({ length: 14 }, (_, i) => ({ kind: "job", name: `job-${i}` })), unread: ["projects"] };
	const used = await w.ask("auth-remove", { connection: "gpt-c" });
	assert.deepEqual([used.reason, used.plan.uses.length, used.plan.usesMore, used.plan.unread], ["login-in-use", 12, 2, ["projects"]]);
	assert.equal(used.plan.only, false);
	assert.equal(loginPlanOk("auth-remove", used.plan, []), true, "and the console takes that answer");
	w.uses = { uses: [], unread: ["jobs"] };
	assert.equal((await w.ask("auth-remove", { connection: "gpt-c" })).reason, "login-use-unread");
	w.uses = NONE;
	for (const state of ["connected", "reauth-required", "adapter-unavailable", undefined]) {
		w.states["gpt-c"] = state ?? "something new";
		assert.equal((await w.ask("auth-remove", { connection: "gpt-c" })).reason, "login-signed-in", String(state));
	}
	assert.equal(fs.readFileSync(w.path, "utf8"), before);
	// Named between the look and the yes: the apply looks again.
	w.states = {};
	const plan = await w.plan("auth-remove", { connection: "gpt-c" });
	w.uses = { uses: [{ kind: "project", name: "shop" }], unread: [] };
	assert.equal((await w.apply("auth-remove", { connection: "gpt-c" }, plan.digest)).reason, "login-in-use");
	assert.equal(fs.readFileSync(w.path, "utf8"), before);
});

test("nothing is written over a file that changed, that is another writer's now, or that the worker would not take", async () => {
	const doc = { version: 1, connections: [gpt("gpt-a")], bindings: {} };
	const ask = ["auth-default", { connection: "gpt-a" }];
	const w = world(doc);
	const plan = await w.plan(...ask);
	fs.appendFileSync(w.path, "\n");
	assert.equal((await w.apply(...ask, plan.digest)).reason, "plan-stale", "one byte is another file");
	const lock = acquireSetupLock(w.dir);
	assert.equal((await w.apply(...ask, (await w.plan(...ask)).digest)).reason, "setup-busy");
	lock.release();
	// Between the last read and the rename.
	const read = readLoginFile(w.path);
	const edited = editLogins(read.doc, { op: "default", id: "gpt-a" });
	const theirs = `${JSON.stringify({ ...doc, connections: [gpt("gpt-a"), gpt("by-hand")] })}\n`;
	const racing = { ...fs, fsyncSync: (fd) => { fs.fsyncSync(fd); fs.writeFileSync(w.path, theirs); } };
	assert.deepEqual(writeLoginFile(w.path, read, edited.doc, { fs: racing }), { state: "refused", reason: "plan-stale" });
	assert.equal(fs.readFileSync(w.path, "utf8"), theirs);
	assert.deepEqual(w.files(), ["auth-connections.json"], "its own copy is gone");
	// A write that fails half way leaves the file whole.
	const failing = { ...fs, renameSync: () => { throw Object.assign(new Error("no"), { code: "EACCES" }); } };
	assert.equal(writeLoginFile(w.path, readLoginFile(w.path), edited.doc, { fs: failing }).reason, "login-file-unsafe");
	assert.deepEqual([fs.readFileSync(w.path, "utf8"), w.files()], [theirs, ["auth-connections.json"]]);

	for (const [text, reason] of [["{", "login-file-invalid"], [{ version: 3, connections: [], bindings: {} }, "login-file-invalid"], [{ ...doc, version: 2, connections: [gpt("gpt-a"), gpt("gpt-b")], next: { openai: { logins: ["gpt-a", "gpt-b"] } } }, "login-file-invalid"]]) assert.equal((await world(text).plan(...ask)).reason, reason);
	const open = world(doc);
	fs.chmodSync(open.path, 0o666);
	assert.equal((await open.plan(...ask)).reason, "login-file-unsafe");
	const linked = world(doc);
	fs.renameSync(linked.path, join(linked.dir, "real.json"));
	fs.symlinkSync(join(linked.dir, "real.json"), linked.path);
	assert.equal((await linked.plan(...ask)).reason, "login-file-unsafe");
	assert.equal(readLoginFile(w.path, { uid: process.geteuid() + 1 }).refusal, "login-file-unsafe", "somebody else's file");
	const gone = world(doc);
	assert.equal(readLoginFile(join(gone.dir, "none.json")).refusal, "unavailable");
});

const AT = 1_800_000_000_000;
const LOGIN = { provider: "openai", id: "gpt-b" };
/** The readers of what names a login, over real files and one queue. */
async function usesWorld({ projects = null, triggers = null, waiting = [], active = [], machines = [], pins = {}, asked = [], approvals = [], tasks = [], over = {} } = {}) {
	const dir = tempDir("login-uses-");
	const write = (name, value) => { if (value === null) return null; const path = join(dir, name); fs.writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value)); return path; };
	const kept = new Map();
	const redis = { get: async (key) => kept.get(key) ?? null, set: async (key, value) => { kept.set(key, value); } };
	for (const [runId, logins] of Object.entries(pins)) await writeLoginPin(redis, { runId, queuedAt: AT, logins });
	const job = (one) => ({ timestamp: AT, data: {}, ...one });
	const queue = { getJobs: async (states) => (states.includes("active") ? active : states.includes("delayed") ? [] : waiting).map(job) };
	const read = makeLoginUses({ redis, queues: async () => [queue], projectsFile: write("projects.json", projects), triggersFile: write("triggers.json", triggers), machines: async () => machines, now: () => AT, callMs: 200,
		questions: () => ({ openIds: async () => ({ ok: true, ids: asked.map((_, i) => String(i)), total: asked.length }), readMany: async () => ({ ok: true, records: new Map(asked.map((askedRunId, i) => [String(i), { askedRunId }])) }) }),
		folderTasks: () => ({ rows: async () => tasks }),
		approvals: () => ({ open: async () => ({ ok: true, requestIds: approvals, more: 0 }), read: async (id) => ({ ok: true, request: { runId: id } }) }), ...over });
	return Object.assign(async (login = LOGIN, file = { bindings: {} }) => { const { uses, unread } = await read(login, file); return [...uses.map(({ kind, name }) => `${kind} ${name}`), ...unread.map((word) => `? ${word}`)]; }, { kept });
}
const automation = (logins, more = {}) => ({ name: "Nightly", on: { type: "label", any: ["fix"] }, run: { kind: "github", flow: "fix", logins }, ...more });

test("what names a login is found wherever it can stand, and what cannot be read is said", async () => {
	const project = (logins) => ({ version: 5, projects: [{ id: "shop", members: ["github:acme/shop"], ...(logins ? { logins } : {}) }] });
	assert.deepEqual(await (await usesWorld())(), []);
	assert.deepEqual(await (await usesWorld({ projects: project({ openai: "gpt-b" }) }))(), ["project shop"]);
	assert.deepEqual(await (await usesWorld({ projects: project({ openai: "gpt-a" }) }))(), []);
	assert.deepEqual(await (await usesWorld({ triggers: { version: 24, triggers: [automation({ openai: "gpt-a" }, { on: { type: "label", any: ["other"] } }), automation({ openai: "gpt-b" }, { off: true })] } }))(), ['automation "Nightly" (trigger #2)'], "one that is off too");
	// Issue #1778: a group that lists it, and no group of another provider with a login of that id.
	const grouped = (provider, logins) => ({ version: 28, triggers: [automation({ openai: "gpt-a" })], loginGroups: { batch: { provider, logins } } });
	assert.deepEqual(await (await usesWorld({ triggers: grouped("openai", ["gpt-a", "gpt-b"]) }))(), ["group batch"]);
	assert.deepEqual(await (await usesWorld({ triggers: grouped("anthropic", ["gpt-b"]) }))(), []);
	const at = await usesWorld();
	assert.deepEqual(await at(LOGIN, { bindings: { openai: "gpt-b" }, next: { openai: { logins: ["gpt-a", "gpt-b"] } } }), ["default openai", "next openai"]);
	// A job: by what it was pinned to, by what its automation said, and by the run it goes on with.
	assert.deepEqual(await (await usesWorld({ waiting: [{ id: "w" }, { id: "other" }, { id: "asked", data: { loginsAsked: { openai: "gpt-b" } } }], active: [{ id: "a" }], pins: { w: { openai: "gpt-b" }, other: { openai: "gpt-a" }, a: { openai: "gpt-b" } } }))(), ["job a", "job asked", "job w"]);
	const going = { waiting: [{ id: "goes-on" }], pins: { first: { openai: "gpt-b" } } };
	assert.deepEqual(await (await usesWorld({ ...going, over: { sourceOf: async () => ({ runId: "first" }) } }))(), ["job goes-on"]);
	assert.deepEqual(await (await usesWorld({ ...going, over: { sourceOf: async () => ({ newer: true }) } }))(), ["? jobs"]);
	const damaged = await usesWorld({ waiting: [{ id: "w" }] });
	damaged.kept.set(loginPinKey("w"), "{");
	assert.deepEqual(await damaged(), ["? jobs"]);
	// Another machine's default or list, only for a login that is this machine's.
	const status = { hosts: { h: { bound: { openai: { id: "gpt-b", ownerHost: "h" } }, logins: {} }, h2: { bound: {}, logins: { "gpt-b": { ownerHost: "h" }, x: { ownerHost: "h2" } }, next: { openai: ["x", "gpt-b"] } }, h3: { bound: { openai: { id: "gpt-b", ownerHost: "h3" } }, logins: {} } } };
	assert.deepEqual(await (await usesWorld({ machines: otherMachines(status, "h") }))(), ["machine h2"]);
	// Only a row there is use too: taken away here, it would name a login that nobody has.
	const row = (ownerHost, provider = "openai") => otherMachines({ hosts: { h2: { bound: {}, logins: { "gpt-b": { provider, ownerHost } } } } }, "h");
	assert.deepEqual(await (await usesWorld({ machines: row("h") }))(), ["machine h2"]);
	assert.deepEqual(await (await usesWorld({ machines: row("h2") }))(), [], "its own login of that id");
	assert.deepEqual(await (await usesWorld({ machines: row("h", "anthropic") }))(), []);
	assert.deepEqual(await (await usesWorld({ machines: otherMachines({ hosts: { h2: null } }, "h") }))(), ["? machines"]);
	// Not read is not "not used": a file that is broken, newer or gone, a queue that throws and one that never answers.
	assert.deepEqual(await (await usesWorld({ projects: "{", triggers: "{" }))(), ["? automations", "? projects"]);
	assert.deepEqual(await (await usesWorld({ projects: { version: 99, projects: [] } }))(), ["? projects"]);
	assert.deepEqual(await (await usesWorld({ over: { triggersFile: "/nowhere/triggers.json", projectsFile: "/nowhere/projects.json" } }))(), ["? automations", "? projects"]);
	assert.deepEqual(await (await usesWorld({ over: { queues: async () => { throw new Error("no"); } } }))(), ["? jobs"]);
	assert.deepEqual(await (await usesWorld({ over: { queues: () => new Promise(() => {}), machines: () => new Promise(() => {}) } }))(), ["? jobs", "? machines"]);
});

test("a run that sleeps on an answer or an approval is use, on no queue as it is, and what cannot be read of them refuses", async () => {
	const pins = { "gh-asked": { openai: "gpt-b" }, "gh-other": { openai: "gpt-a" }, "gh-gate": { openai: "gpt-b" } };
	assert.deepEqual(await (await usesWorld({ pins, asked: ["gh-asked", "gh-other", "gh-asked", undefined], approvals: ["gh-gate", "gh-other", "gh-old"] }))(), ["run gh-asked", "run gh-gate"]);
	const none = { openIds: async () => ({ ok: true, ids: [], total: 0 }), readMany: async () => ({ ok: true, records: new Map() }) };
	for (const [what, over] of [
		["Valkey did not answer", { questions: () => ({ openIds: async () => ({ unavailable: true }) }) }],
		["more questions than one read takes", { questions: () => ({ ...none, openIds: async () => ({ ok: true, ids: [], total: 1 }) }) }],
		["a question of a later release", { questions: () => ({ openIds: async () => ({ ok: true, ids: ["q"], total: 1 }), readMany: async () => ({ ok: true, records: new Map([["q", { newer: true }]]) }) }) }],
		["the approvals were not listed", { approvals: () => ({ open: async () => ({ unavailable: true }) }) }],
		["more approvals than one read takes", { approvals: () => ({ open: async () => ({ ok: true, requestIds: [], more: 1 }) }) }],
		["one approval was not read", { approvals: () => ({ open: async () => ({ ok: true, requestIds: ["r"], more: 0 }), read: async () => ({ refused: "state-invalid" }) }) }],
	]) assert.deepEqual(await (await usesWorld({ over }))(), ["? runs"], what);
	assert.deepEqual(await (await usesWorld({ tasks: [{ item: "local:ops#1", task: null }] }))(), ["? runs"], "a folder's task of a later release may wait on an answer");
	const damaged = await usesWorld({ asked: ["gh-asked"] });
	damaged.kept.set(loginPinKey("gh-asked"), "{");
	assert.deepEqual(await damaged(), ["? runs"]);
});

test("a resident that names a login is found", async () => {
	const resident = { purpose: "Watches.", venue: "local", command: "/watch", image: `r@sha256:${"a".repeat(64)}`, folder: "/work/watcher", worker: "h", models: ["openai/gpt-6.1-sol"], dayHoldUsd: "4", logins: { openai: "gpt-b" } };
	const said = await (await usesWorld({ triggers: { version: 24, triggers: [], residents: { watcher: resident } } }))();
	assert.deepEqual(said, ["resident watcher"]);
});

test("the worker answers the operations through its own door, and refuses them where it has none", async () => {
	const w = world({ version: 1, connections: [gpt("gpt-a")], bindings: {} });
	const hostLogins = makeLoginOperations({ host: "h", path: w.path, usesOf: async () => NONE, lock: () => null });
	const operations = makeHostOperations({ host: "h", hostLogins });
	const got = await operations.plan("auth-default", { connection: "gpt-a" });
	assert.equal(got.state, "planned");
	assert.equal((await operations.apply("auth-default", { connection: "gpt-a" }, got.digest)).state, "applied");
	assert.deepEqual(w.file().bindings, { openai: "gpt-a" });
	for (const op of HOST_LOGIN_OPERATIONS) assert.equal((await makeHostOperations({ host: "h" }).plan(op, {})).reason, "unsupported", op);
	const start = fs.readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	assert.match(start, /hostLogins: wireLoginOperations\(\{\n\s+config, redis, auth: subscriptions\?\.auth \?\? null, counter: subscriptions\?\.counter \?\? null, queues: everyJobQueue,/);
});

test("the wiring reads this machine's real files, and a machine list that is not whole is unread", async () => {
	const w = world({ version: 1, connections: [gpt("gpt-a"), gpt("gpt-b")], bindings: { openai: "gpt-a" } });
	const row = (name, caps = "") => ({ name, caps, staleMs: 0 });
	const make = (fleet) => wireLoginOperations({
		config: { workerName: "h", authConnectionsFile: w.path, globalPiDir: null, projectsFile: null, triggersFile: null }, redis: { get: async () => null, eval: async () => null, hgetall: async () => ({}), time: async () => ["0", "0"], zrevrange: async () => [], zcard: async () => 0 }, queues: async () => [], sourceOf: async () => null, lock: () => null, changed: async () => {},
		auth: { status: async ({ only }) => [{ id: only, state: "disconnected" }] }, fleet: async () => fleet,
	});
	assert.equal((await make({ hosts: [row("h")] }).plan("auth-remove", { connection: "gpt-b" })).state, "planned");
	assert.deepEqual((await make({ hosts: [row("h")], incomplete: true }).plan("auth-remove", { connection: "gpt-b" })).plan.unread, ["machines"]);
	assert.deepEqual((await make({ hosts: [row("h"), row("h2", loginToken("openai", "gpt-c"))] }).plan("auth-add", { connection: "gpt-c", provider: "openai" })).plan.alsoOn, ["h2"]);
	assert.equal((await make({ unreachable: "no" }).plan("auth-add", { connection: "gpt-c", provider: "openai" })).plan.alsoOn, null);
});

test("every refusal has words for a person, and every plan says who pays", () => {
	const uses = LOGIN_USE_KINDS.map((kind) => ({ kind, name: "x" }));
	for (const reason of LOGIN_REASONS) {
		const said = loginReasonWords(reason, { host: "h", connection: "gpt-b", plan: { uses, usesMore: 2, unread: [...LOGIN_UNREAD] } });
		assert.equal(typeof said, "string", reason);
		assert.doesNotMatch(said, /undefined|null/, reason);
	}
	assert.equal(loginReasonWords("plan-stale", { host: "h" }), null);
	// No command takes a default away or reaches into another machine's file: the words say the edit by hand, and who pays then.
	const inUse = (list, more = {}) => loginReasonWords("login-in-use", { host: "h", connection: "gpt-b", plan: { provider: "openai", uses: list.map(([kind, name]) => ({ kind, name })), usesMore: 0, unread: [], ...more } });
	assert.match(inUse([["default", "openai"]], { only: true }), /only login of that provider[\s\S]*remove "openai" from "bindings"[\s\S]*uses the provider's API key/);
	assert.match(inUse([["default", "openai"]], { only: false }), /Make another login of that provider the default first\.$/);
	assert.match(inUse([["machine", "h2"]]), /On h2, take gpt-b off the list of next logins, then out of its file: on Connections there is a button for it, or pi-dispatch auth unlink gpt-b on that machine\. A worker of an earlier release has neither[\s\S]*API key on that machine\.$/);
	assert.match(inUse([["project", "shop"], ["run", "gh-1"]]), /run gh-1, which waits for a person\. Give the work that names it another login/);
	const said = (plan) => loginPlanLines("auth-default", { connection: "gpt-b", provider: "openai", state: "connected", rewrites: false, ...plan }, { host: "h" }).join("\n");
	assert.match(said({ defaultNow: null }), /An API key pays for that work today/);
	assert.match(said({ defaultNow: "gpt-a" }), /not on gpt-a/);
	assert.match(said({ defaultNow: null, state: "disconnected" }), /not signed in/);
	assert.match(loginPlanLines("auth-next", { provider: "openai", before: null, after: ["a", "b"], away: ["b"], rewrites: true }, { host: "h" }).join("\n"), /read the terms[\s\S]*another machine's[\s\S]*refuses it whole/);
});

test("the command line: its words, no change without a yes, and the same file after one", async () => {
	for (const [line, op, input] of [
		["add gpt-b openai --name Home --yes", "auth-add", { connection: "gpt-b", provider: "openai", name: "Home" }],
		["add g google-ai-ultra --client pi --accept-terms", "auth-add", { connection: "g", provider: "google-ai-ultra", client: "pi", terms: true }],
		["edit gpt-b --no-name", "auth-edit", { connection: "gpt-b", name: null }],
		["next openai a b --accept-terms", "auth-next", { provider: "openai", logins: ["a", "b"], terms: true }],
		["next openai --off", "auth-next", { provider: "openai", logins: [] }],
		["remove gpt-b", "auth-remove", { connection: "gpt-b" }],
		["credit gpt-b --usd 20 --renews monthly --next-billing 2027-01-10 --no-paid-credits --used-by every --spent 1.5 --key-slot PI_PLAN_CREDIT_KEY_B", "auth-credit", { connection: "gpt-b", usd: "20", renews: "monthly", nextBilling: "2027-01-10", key: "PI_PLAN_CREDIT_KEY_B", usedBy: "every", spent: "1.5", confirmed: true }],
		["credit-stop gpt-b", "auth-credit-stop", { connection: "gpt-b" }],
		["credit-count gpt-b --spent 0", "auth-credit-count", { connection: "gpt-b", spent: "0" }],
		["extra gpt-b --usd 2.50 --on-my-bill", "auth-extra", { connection: "gpt-b", usd: "2.50", confirmed: true }],
		["extra-stop gpt-b", "auth-extra-stop", { connection: "gpt-b" }],
		["link gpt-far openai --on h2", "auth-link", { connection: "gpt-far", provider: "openai", owner: "h2" }],
		["link g google-ai-ultra --on h2 --accept-terms", "auth-link", { connection: "g", provider: "google-ai-ultra", owner: "h2", terms: true }],
		["unlink gpt-far", "auth-unlink", { connection: "gpt-far" }],
	]) { const got = loginAskOf(line.split(" ")); assert.deepEqual([got.op, got.input, got.yes], [op, input, line.endsWith("--yes")], line); }
	for (const line of ["add gpt-b", "edit gpt-b", "edit gpt-b --name x --no-name", "next openai", "next openai a --off", "default a b", "default a --force", "remove a --yes --yes", "login a", "credit a", "credit a --usd 20", "credit a --usd 0 --renews monthly --next-billing 2027-01-10", "credit-count a", "credit-count a --spent -1", "credit-stop a --spent 1", "edit a --usd 1", "extra a", "extra a --usd 0", "extra a --usd 2 --no-paid-credits", "extra-stop a --usd 1", "link a openai", "link a --on h2", "link a openai --on ../x", "link a openai --on h2 --accept-terms", "unlink a b"]) assert.equal(loginAskOf(line.split(" ")), null, line);

	const w = world({ version: 1, connections: [gpt("gpt-a")], bindings: {} });
	const run = async (line, answer = null) => {
		let out = "";
		const say = (text) => { out += text; };
		const code = await runLoginEdit(line.split(" "), {
			write: say, writeErr: say, configFn: () => ({ authConnectionsFile: w.path, authStoreDir: join(w.dir, "store"), settingsFile: join(w.dir, "s.json"), workerName: "h", projectsFile: null, triggersFile: null, valkeyUrl: "redis://127.0.0.1:1" }),
			redisFn: () => ({ smembers: async () => [], eval: async () => null, hgetall: async () => ({}), time: async () => ["0", "0"], zrevrange: async () => [], zcard: async () => 0, disconnect() {} }), input: { isTTY: answer !== null }, createPrompt: () => ({ question: async () => answer, close() {} }),
		});
		return [code, out];
	};
	const before = fs.readFileSync(w.path, "utf8");
	const [code, out] = await run("default gpt-a");
	assert.deepEqual([code, fs.readFileSync(w.path, "utf8") === before], [2, true]);
	assert.match(out, /An API key pays for that work today[\s\S]*Nothing was changed\. Ask again with --yes/);
	assert.deepEqual([(await run("default gpt-a", "no"))[0], fs.readFileSync(w.path, "utf8") === before], [2, true]);
	assert.equal((await run("default gpt-a", "yes"))[0], 0);
	assert.deepEqual(w.file().bindings, { openai: "gpt-a" });
	assert.match((await run("add gpt-b openai --yes"))[1], /pi-dispatch auth login gpt-b/);
	assert.match((await run("remove gpt-a --yes"))[1], /used by the default/);
	// Its lock is the one beside the file, whatever folder the command is run in, and a dead holder's is named by its path.
	const lock = join(w.dir, SETUP_LOCK_FILE);
	fs.writeFileSync(lock, `${process.pid}:${"a".repeat(32)}`, { mode: 0o600 });
	assert.match((await run("edit gpt-a --name Home --yes"))[1], /Something else changes this deployment now/);
	fs.writeFileSync(lock, `999999999:${"a".repeat(32)}`, { mode: 0o600 });
	assert.ok((await run("edit gpt-a --name Home --yes"))[1].includes(`Remove ${lock}`));
	fs.unlinkSync(lock);
	assert.equal((await run("edit gpt-a --name Home --yes"))[0], 0);
	assert.deepEqual([(await run("default"))[0], (await run("default"))[1]], [2, `${LOGIN_USAGE}\n`]);
	assert.deepEqual(w.files().filter((name) => name !== "store"), ["auth-connections.json"]);
});

// Issue #1606: the credit that comes with a login's plan. The count is a stand-in of one document; its own test has the real one.
function counted({ host = "h", now = Date.parse("2027-01-15T00:00:00Z") } = {}) {
	const held = { doc: null, calls: [], fail: false };
	const put = (doc) => { if (held.fail) throw new Error("away"); held.doc = doc; };
	const cycle = { start: Date.parse("2027-01-10T00:00:00Z"), end: Date.parse("2027-02-10T00:00:00Z") };
	const fresh = (spent) => ({ v: 1, id: "x", host, epoch: 0, seq: 1, at: now, cycles: [{ ...cycle, spent, holds: {} }], closed: null });
	return Object.assign(held, {
		now: () => now,
		counter: { kept: async () => { if (held.fail) throw new Error("away"); return held.doc; }, setUp: async (id, credit, { spent }) => { held.calls.push(["setUp", id, spent]); put(held.doc ?? fresh(spent)); }, set: async (id, credit, spent) => { held.calls.push(["set", id, spent]); put(fresh(spent)); } },
	});
}
const CREDIT = { usd: 20, renews: "monthly", nextBilling: "2027-01-10", confirmed: true };

test("a person sets a login's included credit, changes it, sets its count and stops using it", async () => {
	const c = counted();
	const keys = {};
	const w = world({ version: 1, connections: [gpt("gpt-a"), gpt("gpt-b")], bindings: { openai: "gpt-a" } }, { deps: { counter: c.counter, now: c.now, keyState: (slot) => keys[slot] ?? "missing" } });
	const first = await w.plan("auth-credit", { connection: "gpt-a", ...CREDIT, spent: "1.5" });
	assert.deepEqual(first.plan, { connection: "gpt-a", provider: "openai", before: null, after: { usd: 20, renews: "monthly", nextBilling: "2027-01-10", key: "PI_PLAN_CREDIT_KEY_GPT_A", usedBy: "every" }, counted: false, spent: 1_500_000, keyState: "missing", end: Date.parse("2027-02-10T00:00:00Z"), rewrites: true });
	assert.deepEqual(c.calls, [], "a plan counts nothing");
	assert.equal((await w.apply("auth-credit", { connection: "gpt-a", ...CREDIT, spent: "1.5" }, first.digest)).state, "applied");
	assert.deepEqual([w.file().version, w.file().connections[0].credit], [2, { usd: 20, renews: "monthly", nextBilling: "2027-01-10", key: "PI_PLAN_CREDIT_KEY_GPT_A", usedBy: "every", confirmsNoPaidCredits: true }]);
	assert.deepEqual(c.calls, [["setUp", "gpt-a", 1_500_000]]);
	assert.equal((await w.ask("auth-credit", { connection: "gpt-a", ...CREDIT })).state, "unchanged");
	// A change keeps the count, the slot and who uses it where it says nothing of them.
	const changed = await w.ask("auth-credit", { connection: "gpt-a", ...CREDIT, usd: 10, usedBy: "every" });
	assert.deepEqual([changed.plan.before.usd, changed.plan.after.usd, changed.plan.counted, changed.plan.spent, c.calls.length], [20, 10, true, 1_500_000, 1]);
	assert.equal((await w.ask("auth-credit", { connection: "gpt-a", ...CREDIT })).plan.after.usedBy, "every");
	// The count.
	const count = await w.ask("auth-credit-count", { connection: "gpt-a", spent: "7.25" });
	assert.deepEqual([count.plan.before, count.plan.after, count.plan.usd, c.calls.at(-1)], [1_500_000, 7_250_000, 20, ["set", "gpt-a", 7_250_000]]);
	// A restored backup closed the count: neither a change nor its preview says a number, and a person's count is asked with none known.
	const open = c.doc;
	c.doc = { ...open, closed: { why: "count-unknown", at: 1, end: 1, counted: 0, mark: null, trial: null, step: 0 } };
	const setUps = c.calls.filter(([call]) => call === "setUp").length;
	const over = await w.plan("auth-credit", { connection: "gpt-a", ...CREDIT, usd: 30 });
	assert.deepEqual([over.plan.counted, over.plan.spent, c.calls.filter(([call]) => call === "setUp").length], [true, null, setUps]);
	assert.equal((await w.plan("auth-credit-count", { connection: "gpt-a", spent: "1" })).plan.before, null);
	c.doc = open;
	// A setting whose count was never made is made whole by asking again.
	c.doc = null;
	assert.equal((await w.ask("auth-credit", { connection: "gpt-a", ...CREDIT })).state, "applied");
	assert.equal(creditView(c.doc, { usd: 20, renews: "monthly", nextBilling: "2027-01-10" }, c.now()).spent, 0);
	const stop = await w.ask("auth-credit-stop", { connection: "gpt-a" });
	assert.equal(stop.plan.before.usd, 20);
	assert.deepEqual([w.file().version, w.file().connections[0].credit], [1, undefined]);
	assert.notEqual(c.doc, null, "what was counted stays");
	assert.equal((await w.ask("auth-credit-stop", { connection: "gpt-a" })).reason, "credit-missing");
	assert.equal((await w.ask("auth-credit-count", { connection: "gpt-a", spent: 1 })).reason, "credit-missing");
});

test("a credit that could pay twice, or that nobody confirmed, is not written", async () => {
	const c = counted();
	const w = world({ version: 1, connections: [gpt("gpt-a"), gpt("gpt-b"), google("goo"), gpt("far", { ownerHost: "h2" })], bindings: {} }, { deps: { counter: c.counter, now: c.now } });
	const { confirmed: _no, ...unsaid } = CREDIT;
	assert.equal((await w.ask("auth-credit", { connection: "gpt-a", ...unsaid })).reason, "credit-unconfirmed");
	assert.equal((await w.ask("auth-credit", { connection: "goo", ...CREDIT })).reason, "credit-provider");
	assert.equal((await w.ask("auth-credit", { connection: "far", ...CREDIT })).reason, "auth-other-host");
	await w.ask("auth-credit", { connection: "gpt-a", ...CREDIT, key: "PI_PLAN_CREDIT_KEY_ONE" });
	assert.equal((await w.ask("auth-credit", { connection: "gpt-b", ...CREDIT, key: "PI_PLAN_CREDIT_KEY_ONE" })).reason, "credit-key-taken");
	const before = fs.readFileSync(w.path, "utf8");
	c.doc = null;
	c.counter.kept = async () => null;
	const planned = await w.plan("auth-credit", { connection: "gpt-b", ...CREDIT });
	c.fail = true;
	assert.equal((await w.apply("auth-credit", { connection: "gpt-b", ...CREDIT }, planned.digest)).reason, "credit-count-unwritten");
	assert.equal(fs.readFileSync(w.path, "utf8"), before, "no count, no credit in the file");
	assert.deepEqual(w.files().filter((name) => name !== "auth-connections.json"), [], "and its lock is gone");
	for (const [op, input] of [["auth-credit", { connection: "gpt-a", ...CREDIT, usd: 0 }], ["auth-credit", { connection: "gpt-a", ...CREDIT, value: "sk-x" }], ["auth-credit", { connection: "gpt-a", ...CREDIT, key: "OPENAI_API_KEY" }], ["auth-credit", { connection: "gpt-a", ...CREDIT, confirmed: "yes" }], ["auth-credit-count", { connection: "gpt-a" }], ["auth-credit-count", { connection: "gpt-a", spent: -1 }], ["auth-credit-stop", { connection: "gpt-a", spent: 1 }]]) assert.equal(hostInputOf(op, input), null, op);
	assert.equal((await world({ version: 1, connections: [gpt("gpt-a")], bindings: {} }).ask("auth-credit", { connection: "gpt-a", ...CREDIT })).reason, "unavailable", "a host that cannot count takes none");
});

test("a list of next logins says which credits it reaches, and when: after every plan, the job's own login's first", async () => {
	const c = counted();
	const credit = (slot) => ({ usd: 20, renews: "monthly", nextBilling: "2027-01-10", key: `PI_PLAN_CREDIT_KEY_${slot}`, confirmsNoPaidCredits: true });
	const w = world({ version: 2, connections: [gpt("gpt-a", { credit: credit("A") }), gpt("gpt-b"), gpt("gpt-c", { credit: credit("C") }), gpt("far", { ownerHost: "h2" })], bindings: {} }, { deps: { counter: c.counter, now: c.now } });
	const says = async (logins) => { const got = await w.plan("auth-next", { provider: "openai", logins, terms: true }); return { credits: got.plan.credits, lines: loginPlanLines("auth-next", got.plan, { host: "h" }).join("\n") }; };
	const both = await says(["gpt-c", "gpt-b", "gpt-a"]);
	assert.deepEqual(both.credits, ["gpt-c", "gpt-a"], "in the list's own order");
	assert.match(both.lines, /Each login's included credit goes before the plan of the next, for a job that may use it\. gpt-c and gpt-a have one/);
	const far = await says(["gpt-b", "far"]);
	assert.deepEqual(far.credits, []);
	assert.match(far.lines, /Each login's included credit goes before the plan of the next\nWhether far has an included credit is its own machine's to say/);
	assert.doesNotMatch(far.lines, /None of them/, "another machine's is not known to be none");
	const none = loginPlanLines("auth-next", { provider: "openai", before: null, after: ["a", "b"], away: [], credits: [] }, { host: "h" }).join("\n");
	assert.match(none, /None of them has an included credit now, so only their plans pay/);
	assert.match(loginPlanLines("auth-next", { provider: "openai", before: null, after: ["a", "b"], away: [] }, { host: "h" }).join("\n"), /Each login's included credit goes before the plan of the next, for a job that may use it/, "a machine that does not say");
	assert.match(loginPlanLines("auth-next", { provider: "openai", before: ["a", "b"], after: null, away: [], credits: [] }, { host: "h" }).join("\n"), /goes on with no other login\. It waits, or uses that login's own included credit where it may/);
	assert.match(loginReasonWords("credit-key-taken", { host: "h", connection: "gpt-b" }), /on h with pi-dispatch auth credit gpt-b, and give it a slot of its own after --key-slot/);
});

test("what a credit's plan says: that it is spent after the plan and never past the amount, and where its key goes", () => {
	const after = { usd: 20, renews: "monthly", nextBilling: "2027-01-10", key: "PI_PLAN_CREDIT_KEY_A", usedBy: "marked" };
	const lines = (plan) => loginPlanLines("auth-credit", { connection: "gpt-a", provider: "openai", before: null, after, counted: false, spent: 0, keyState: "missing", end: Date.parse("2027-01-10T00:00:00Z"), rewrites: false, ...plan }, { host: "h" }).join("\n");
	assert.match(lines(), /\$20\.00 a month[\s\S]*only while the plan is full, and never past that amount[\s\S]*Only the automations you allow go on with it, each by the switch on its own Edit tab[\s\S]*auto-reload is off[\s\S]*not used until its key is in PI_PLAN_CREDIT_KEY_A/);
	assert.match(lines({ before: { ...after, usd: 5 }, counted: true, spent: 1_500_000, keyState: "shared" }), /not \$5\.00[\s\S]*\$1\.50 of it is counted as spent this cycle, and that stays[\s\S]*same value/);
	assert.match(loginPlanLines("auth-credit-count", { connection: "gpt-a", provider: "openai", usd: 20, before: null, after: 0, end: Date.parse("2027-02-10T00:00:00Z") }, { host: "h" }).join("\n"), /not known now[\s\S]*2027-02-10[\s\S]*too low spends past the credit/);
	assert.match(lines(), /the day the provider's page shows, and a day earlier only where your own clock is ahead of UTC\n.*first two days/);
	// A day that has passed: the coming one is named, and what still counts of the one that was written.
	assert.match(lines(), /next on 2027-01-10: /);
	assert.doesNotMatch(lines(), /has passed|run\.planCredit/);
	assert.match(lines({ end: Date.parse("2027-03-10T00:00:00Z") }), /next on 2027-03-10: [\s\S]*2027-01-10 has passed, so only its day of the month counts/);
	assert.match(lines({ after: { ...after, renews: "yearly" }, end: Date.parse("2028-01-10T00:00:00Z") }), /next on 2028-01-10: [\s\S]*so only its day and month count/);
	const edge = { connection: "gpt-a", provider: "openai", usd: 20, before: 20_000_000, after: 2_000_000, previous: 18_000_000, sure: Date.parse("2027-01-12T00:00:00Z"), end: Date.parse("2027-02-10T00:00:00Z") };
	assert.match(loginPlanLines("auth-credit-count", edge, { host: "h" }).join("\n"), /Beside it, \$18\.00 of the cycle before counts until 2027-01-12[\s\S]*Say 0 as long as the credit has not renewed on that page/);
	assert.match(loginPlanLines("auth-credit-stop", { connection: "gpt-a", provider: "openai", before: after }, { host: "h" }).join("\n"), /Stop using/);
});

// Issue #1640: what a job may cost past the plan, the one amount of a login that a provider bills.
test("a person sets what a job may cost beside the plan, changes it and takes it away, and nothing else of the login", async () => {
	const asked = [];
	const w = world({ version: 1, connections: [claude("claude-a"), gpt("gpt-a", { extraUsageCreditMicros: 5_000_000, quotaWindows: ["five-hour"] }), google("goo"), gpt("far", { ownerHost: "h2" })], bindings: { openai: "gpt-a" } }, { deps: { overExtra: (...args) => (asked.push(args), { stops: [{ kind: "automation", name: "Nightly" }], unread: [] }) } });
	const before = w.file();
	const first = await w.plan("auth-extra", { connection: "claude-a", usd: "2.50", confirmed: true });
	assert.deepEqual(first.plan, { connection: "claude-a", provider: "anthropic", before: null, after: 2_500_000, credit: false, stops: [{ kind: "automation", name: "Nightly" }], stopsMore: 0, unread: [], rewrites: false });
	assert.deepEqual(asked, [[{ provider: "anthropic", id: "claude-a" }, null, 2_500_000]]);
	assert.deepEqual(w.file(), before);
	assert.equal((await w.apply("auth-extra", { connection: "claude-a", usd: "2.50", confirmed: true }, first.digest)).state, "applied");
	assert.deepEqual(w.file(), { ...before, connections: [{ ...before.connections[0], extraUsageCreditMicros: 2_500_000 }, ...before.connections.slice(1)] }, "the file stays at version 1, and no other login moves");
	assert.equal(parseAuthConnections(w.file()).connections[0].extraUsageCreditMicros, 2_500_000);
	assert.equal((await w.ask("auth-extra", { connection: "claude-a", usd: 2.5, confirmed: true })).state, "unchanged");
	const changed = await w.ask("auth-extra", { connection: "gpt-a", usd: 1, confirmed: true });
	assert.deepEqual([changed.plan.before, changed.plan.after, Object.keys(w.file().connections[1])], [5_000_000, 1_000_000, Object.keys(before.connections[1])]);
	assert.equal((await w.ask("auth-extra-stop", { connection: "claude-a" })).plan.before, 2_500_000);
	assert.deepEqual(w.file().connections[0], before.connections[0]);
	const now = fs.readFileSync(w.path, "utf8");
	for (const [op, input, reason] of [
		["auth-extra", { connection: "claude-a", usd: 1 }, "extra-unconfirmed"], ["auth-extra", { connection: "goo", usd: 1, confirmed: true }, "extra-provider"],
		["auth-extra", { connection: "far", usd: 1, confirmed: true }, "auth-other-host"], ["auth-extra-stop", { connection: "claude-a" }, "extra-missing"], ["auth-extra-stop", { connection: "goo" }, "extra-missing"],
	]) assert.equal((await w.ask(op, input)).reason, reason, `${op} ${input.connection}`);
	for (const input of [{ usd: 0 }, { usd: "0.00" }, { usd: -1 }, { usd: "a" }, {}, { usd: 1, confirmed: "yes" }, { usd: 1, spent: 1 }]) assert.equal(hostInputOf("auth-extra", { connection: "claude-a", ...input }), null, JSON.stringify(input));
	assert.equal(fs.readFileSync(w.path, "utf8"), now);
});

test("what paid extra usage says before it is set: who bills, which jobs stop, and what becomes of a run at work", () => {
	const lines = (op, plan) => loginPlanLines(op, { connection: "x", before: null, after: 2_500_000, credit: false, stops: [], stopsMore: 0, unread: [], rewrites: false, ...plan }, { host: "h" }).join("\n");
	const claudeSays = lines("auth-extra", { provider: "anthropic" }), gptSays = lines("auth-extra", { provider: "openai", before: 5_000_000, credit: true });
	assert.match(claudeSays, /cost up to \$2\.50 that you pay for beside the plan\nAnthropic bills it[\s\S]*counts for a job's dollar limit[\s\S]*no dollar limit, or one above \$2\.50, does not start[\s\S]*sign-in is not renewed after this/);
	assert.doesNotMatch(claudeSays, /OpenAI/);
	assert.match(claudeSays, /It goes last: a job starts on it only where the plan is full and neither an included credit nor a next login can carry it/);
	assert.match(gptSays, /not \$5\.00\n[\s\S]*lets no job past a full plan: new jobs still wait/);
	assert.doesNotMatch(gptSays, /Anthropic|included credit/, "a full ChatGPT plan goes on with its credit all the same");
	assert.match(lines("auth-extra-stop", { provider: "anthropic", before: 1_000_000 }), /Take away the \$1\.00[\s\S]*Turn extra usage off at Anthropic too[\s\S]*not renewed after this/);
	assert.match(lines("auth-extra-stop", { provider: "openai", before: 1_000_000 }), /nothing here counts it/);
	assert.match(claudeSays, /No automation that uses this login has such a limit now/);
	const many = { provider: "anthropic", stops: [{ kind: "automation", name: "Nightly" }, { kind: "resident", name: "desk" }], stopsMore: 2 };
	assert.match(lines("auth-extra", many), /That stops Nightly, resident desk and 2 more on it\. Give each a limit of \$2\.50 or less first/);
	const unread = lines("auth-extra", { provider: "anthropic", unread: ["automations", "settings"] });
	assert.match(unread, /is not known: the triggers file and the settings could not be read/);
	assert.doesNotMatch(unread, /No automation/);
});

test("which automations an amount stops: those whose new work runs on that login with no limit or a higher one", () => {
	const dir = tempDir("login-over-"), path = (name) => join(dir, name);
	const cron = (id, run, more = {}) => ({ name: id, on: { type: "cron", id, pattern: "0 3 * * *" }, run: { kind: "local", folder: "/work/app", flow: "tidy", task: "Tidy up.", provider: "anthropic", model: "claude-opus-5-6", ...run }, ...more });
	const claudeRef = "anthropic/claude-opus-5-6", gptRef = "openai/gpt-6.1-sol";
	const resident = { purpose: "Watches.", venue: "local", command: "/watch", image: `r@sha256:${"a".repeat(64)}`, folder: "/work/watcher", worker: "h", models: [claudeRef], dayHoldUsd: "4" };
	const triggers = [
		cron("free", {}), cron("high", { maxCostUsd: 5 }), cron("equal", { maxCostUsd: 2.5 }), cron("none", { maxCostUsd: "none" }),
		cron("off", {}, { off: true }), cron("other-login", { logins: { anthropic: "claude-b" } }), cron("other-model", { provider: "openai", model: "gpt-6.1-sol" }), cron("other-machine", { worker: "h2" }),
		cron("both", { provider: undefined, model: undefined, maxCostUsd: 5, modelSelection: { strategy: "random", candidates: [claudeRef, gptRef] } }), cron("pool", { provider: undefined, model: undefined, maxCostUsd: 5, modelSelection: { strategy: "random", candidates: [claudeRef, "anthropic/claude-sonnet-5-6"] } }),
	];
	const write = (name, value) => fs.writeFileSync(path(name), typeof value === "string" ? value : JSON.stringify(value));
	write("triggers.json", { version: 24, triggers, residents: { watcher: resident, cheap: { ...resident, dayHoldUsd: "2" }, elsewhere: { ...resident, worker: "h2" } } });
	const config = { triggersFile: path("triggers.json"), projectsFile: null, settingsFile: path("settings.json"), provider: "anthropic", model: "claude-opus-5-6", maxCostUsd: null, allowedModels: null };
	const over = (more = {}, bound = "claude-a", id = "claude-a", micros = 2_500_000) => { const got = makeOverExtra({ host: "h", config: { ...config, ...more } })({ provider: "anthropic", id }, bound, micros); return got.unread.length > 0 ? got.unread : got.stops.map(({ name }) => name.replace(/^"(.*)" \(trigger #\d+\)$/, "$1")); };
	assert.deepEqual(over(), ["free", "high", "none", "pool", "watcher"]);
	assert.deepEqual(over({}, "claude-b"), [], "nothing chose it, and it is not the default");
	assert.deepEqual(over({}, "claude-a", "claude-b"), ["other-login"]);
	assert.deepEqual(over({ maxCostUsd: 2 }), ["watcher"], "the deployment's own limit holds a job to it, and no always-on automation");
	write("settings.json", { maxCostUsd: 2 });
	const viaSettings = over();
	fs.unlinkSync(path("settings.json"));
	assert.deepEqual(viaSettings, ["watcher"]);
	write("projects.json", { version: 5, projects: [{ id: "shop", name: "Shop", members: ["/work/app"], logins: { anthropic: "claude-b" } }] });
	assert.deepEqual(over({ projectsFile: path("projects.json") }), ["watcher"], "its project chose another one");
	assert.deepEqual(over({ projectsFile: path("projects.json") }, "claude-a", "claude-b"), ["free", "high", "none", "other-login", "pool"]);
	write("projects.json", "{");
	assert.deepEqual(over({ projectsFile: path("projects.json") }), ["projects"]);
	// An always-on automation of a project takes that project's login.
	write("residents.json", { version: 24, triggers: [], residents: { watcher: { ...resident, project: "shop" } } });
	write("projects.json", { version: 5, projects: [{ id: "shop", name: "Shop", members: ["/work/app"], logins: { anthropic: "claude-b" } }] });
	assert.deepEqual(over({ projectsFile: path("projects.json"), triggersFile: path("residents.json") }), []);
	assert.deepEqual(over({ projectsFile: path("projects.json"), triggersFile: path("residents.json") }, "claude-a", "claude-b"), ["watcher"]);
	write("projects.json", "{");
	assert.deepEqual(over({ triggersFile: null }), ["automations"]);
	assert.deepEqual(over({ triggersFile: path("gone.json"), projectsFile: path("projects.json") }), ["automations", "projects"]);
});

test("a watch rule that investigates and a learning automation start paid jobs too, so an amount below their limits stops them", () => {
	const dir = tempDir("login-over-watch-"), path = (name) => join(dir, name);
	const issue = { kind: "github", repo: "acme/ops" };
	const watch = (id, run, more = {}) => ({ name: id, on: { type: "watch", id, source: "prod", fingerprint: ["service"], minCount: 5, window: "10m", cooldown: "6h", maxPerDay: 4 }, run: { kind: "local", ...run }, ...more });
	const look = { folder: "/work/app", flow: "triage", task: "Investigate", provider: "anthropic", model: "claude-opus-5-6", models: ["anthropic/claude-opus-5-6"], maxCostUsd: "5" };
	const questions = { act: { type: "choice", criteria: { investigate: "A new failure worth a look.", ignore: "Noise that needs nothing." } } };
	const decide = { model: "openrouter/typesafe/jev-1.13", maxCostUsd: "0.50", questions, act: { investigate: 0.7, ignore: 0.9 }, fields: ["service"] };
	const shadow = { purpose: "Decide each event.", mode: "shadow", inputs: [{ watchRule: "looks" }], decide, limits: { decisionsPerDay: 20, maxUsdPerDay: "5" } };
	const steps = (model) => ({ purpose: "Follow up.", mode: "workflow", inputs: [{ watchRule: "looks" }], workflow: { step: { task: "Look again.", model, maxCostUsd: "0.40" }, wake: {}, limits: { maxUsdPerWorkflow: "2" } } });
	fs.writeFileSync(path("triggers.json"), JSON.stringify({ version: 26, watchSources: { prod: { verify: "hmac-sha256", secretEnv: "WATCH_PROD_SECRET" } },
		triggers: [watch("looks", look), watch("cheap", { ...look, maxCostUsd: "0.10" }), watch("writes", { mode: "issue", issue })],
		dispatchers: { sorter: shadow, follower: steps("anthropic/claude-opus-5-6"), other: steps("openai/gpt-6.1-sol") } }));
	const config = { triggersFile: path("triggers.json"), projectsFile: null, settingsFile: path("settings.json"), provider: "anthropic", model: "claude-opus-5-6", maxCostUsd: null, allowedModels: null };
	const over = (micros, bound = "claude-a", more = {}) => { const got = makeOverExtra({ host: "h", config: { ...config, ...more } })({ provider: "anthropic", id: "claude-a" }, bound, micros); assert.deepEqual(got.unread, []); return got.stops.map(({ kind, name }) => `${kind} ${name}`); };
	assert.deepEqual(over(100_000), ['automation "looks" (trigger #1)', "dispatcher sorter", "dispatcher follower"], "one that writes an issue calls no model");
	assert.deepEqual(over(450_000), ['automation "looks" (trigger #1)', "dispatcher sorter"]);
	assert.deepEqual(over(5_000_000), []);
	assert.deepEqual(over(100_000, "claude-b"), [], "they are of no project, so on the default login alone");
	assert.deepEqual(over(100_000, "claude-a", { provider: "openai", model: "gpt-6.1-sol" }), ['automation "looks" (trigger #1)', "dispatcher follower"], "a decision runs on the deployment's own model");
	assert.deepEqual(over(100_000, "claude-a", { maxCostUsd: "0.05" }), [], "the deployment's own limit is the lower one");
	const doc = JSON.parse(fs.readFileSync(path("triggers.json"), "utf8"));
	doc.dispatchers = {};
	doc.triggers = [watch("asks", { ...look, maxCostUsd: "0.50", issue }, { decide: { ...decide, maxCostUsd: "2" } })];
	fs.writeFileSync(path("triggers.json"), JSON.stringify(doc));
	assert.deepEqual(over(1_000_000), ['automation "asks" (trigger #1)'], "its question has a limit of its own");
	assert.deepEqual(over(2_000_000), []);
	const words = loginPlanLines("auth-extra", { connection: "claude-a", provider: "anthropic", before: null, after: 100_000, credit: false, stops: [{ kind: "dispatcher", name: "sorter" }], stopsMore: 0, unread: [], rewrites: false }, { host: "h" }).join("\n");
	assert.match(words, /That stops learning automation sorter on it/);
});

test("the wiring gives the amount's preview this machine's own automations, and asks every machine who keeps a login", async () => {
	const w = world({ version: 1, connections: [gpt("gpt-a")], bindings: { openai: "gpt-a" } });
	const dir = tempDir("login-wired-"), triggersFile = join(dir, "triggers.json");
	fs.writeFileSync(triggersFile, JSON.stringify({ version: 24, triggers: [{ name: "Nightly", on: { type: "cron", id: "nightly", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/work/app", flow: "tidy", task: "Tidy up.", provider: "openai", model: "gpt-6.1-sol" } }] }));
	const hosts = [{ name: "h", caps: "" }, ...Array.from({ length: 17 }, (_, i) => ({ name: `m${String(i + 1).padStart(2, "0")}`, caps: loginToken("openai", "far") }))];
	const wired = wireLoginOperations({ config: { workerName: "h", authConnectionsFile: w.path, globalPiDir: null, projectsFile: null, triggersFile, settingsFile: join(dir, "none.json"), maxCostUsd: null, allowedModels: null, provider: "openai", model: "gpt-6.1-sol" }, redis: {}, queues: async () => [], sourceOf: async () => null, lock: () => () => {},
		auth: { status: async ({ only }) => [{ id: only, state: "connected" }] }, fleet: async () => ({ hosts }) });
	const { plan } = await wired.plan("auth-extra", { connection: "gpt-a", usd: 1, confirmed: true });
	assert.deepEqual([plan.stops, plan.unread], [[{ kind: "automation", name: '"Nightly" (trigger #1)' }], []]);
	assert.equal(loginPlanOk("auth-extra", plan), true);
	assert.equal(loginPlanOk("auth-extra", { ...plan, after: 0 }), false, "no amount is no plan");
	assert.equal((await wired.plan("auth-link", { connection: "far", provider: "openai", owner: "m17" })).state, "planned", "the seventeenth machine is asked too");
});

// Issue #1642: a row that only names a login which another machine keeps.
test("a login that another machine keeps is named here only where that machine runs and says so, and goes away again", async () => {
	const keepers = { "openai:far": ["h2", "h3"], "anthropic:claude-far": ["h2"], "google-ai-ultra:goo-far": ["h2"] };
	let read = true;
	const deps = { alsoOn: async ({ provider, id }) => (read ? keepers[`${provider}:${id}`] ?? [] : null) };
	const w = world({ version: 1, connections: [gpt("gpt-a"), claude("claude-a")], bindings: { openai: "gpt-a" } }, { deps });
	const before = w.file(), far = { connection: "far", provider: "openai", owner: "h2" };
	const planned = await w.plan("auth-link", far);
	assert.deepEqual(planned.plan, { connection: "far", provider: "openai", owner: "h2", rewrites: false });
	assert.match(loginPlanLines("auth-link", planned.plan, { host: "h" }).join("\n"), /^Name far \(ChatGPT\) on h2 in the connections file of h\n[\s\S]*no credential comes to h[\s\S]*No work changes login by it/);
	assert.equal((await w.apply("auth-link", far, planned.digest)).state, "applied");
	assert.deepEqual(w.file(), { ...before, connections: [...before.connections, gpt("far", { ownerHost: "h2" })] }, "the default and every other row stay");
	assert.deepEqual((await w.plan("auth-next", { provider: "openai", logins: ["gpt-a", "far"], terms: true })).plan.away, ["far"], "which is what it is for");
	assert.equal((await w.ask("auth-link", { connection: "claude-far", provider: "anthropic", owner: "h2" })).state, "applied");
	assert.deepEqual(w.file().connections.at(-1), claude("claude-far", { ownerHost: "h2" }), "with the package this machine has");
	assert.equal((await w.ask("auth-link", { connection: "goo-far", provider: "google-ai-ultra", owner: "h2" })).reason, "login-terms-missing");
	assert.equal((await w.ask("auth-link", { connection: "goo-far", provider: "google-ai-ultra", owner: "h2", terms: true })).state, "applied");
	parseAuthConnections(w.file());

	const stood = fs.readFileSync(w.path, "utf8");
	for (const [input, reason] of [
		[far, "login-exists"], [{ ...far, connection: "typo" }, "link-owner-missing"], [{ ...far, connection: "claude-far", provider: "openai" }, "login-exists"],
		[{ ...far, connection: "gpt-b", owner: "h" }, "link-own"],
	]) assert.equal((await w.ask("auth-link", input)).reason, reason, JSON.stringify(input));
	const fresh = world({ version: 1, connections: [gpt("gpt-a")], bindings: {} }, { deps });
	assert.equal((await fresh.ask("auth-link", { ...far, owner: "h4" })).reason, "link-owner-missing", "another machine than the ones that keep it");
	assert.equal((await fresh.ask("auth-link", { connection: "claude-far", provider: "anthropic", owner: "h2" })).reason, "login-package-missing");
	// It was there when the person looked and is gone when they confirm.
	const late = await fresh.plan("auth-link", far);
	keepers["openai:far"] = [];
	assert.equal((await fresh.apply("auth-link", far, late.digest)).reason, "link-owner-missing");
	read = false;
	assert.equal((await fresh.ask("auth-link", far)).reason, "link-owner-unread");
	assert.deepEqual(fresh.file().connections, [gpt("gpt-a")]);
	assert.equal(fs.readFileSync(w.path, "utf8"), stood);

	// Away again: not while a default or a list here names it, also with the other machine gone.
	await w.ask("auth-next", { provider: "openai", logins: ["gpt-a", "far"], terms: true });
	const used = await w.ask("auth-unlink", { connection: "far" });
	assert.deepEqual([used.reason, used.plan.uses], ["login-in-use", [{ kind: "next", name: "openai" }]]);
	assert.match(loginReasonWords("login-in-use", { host: "h", connection: "far", plan: used.plan }), /^far is used by the list of next logins on h\. Take it off that list first\.$/);
	await w.ask("auth-next", { provider: "openai", logins: [] });
	assert.equal((await w.ask("auth-unlink", { connection: "gpt-a" })).reason, "link-missing");
	assert.equal((await w.ask("auth-unlink", { connection: "nope" })).reason, "auth-connection-unknown");
	const gone = await w.ask("auth-unlink", { connection: "far" });
	assert.equal(gone.state, "applied");
	assert.match(loginPlanLines("auth-unlink", gone.plan, { host: "h" }).join("\n"), /On h2 nothing changes/);
	assert.deepEqual(w.file().connections.map(({ id }) => id), ["gpt-a", "claude-a", "claude-far", "goo-far"]);
	const bound = world({ version: 1, connections: [gpt("far", { ownerHost: "h2" })], bindings: { openai: "far" } }, { deps });
	assert.match(loginReasonWords("login-in-use", { host: "h", connection: "far", plan: (await bound.ask("auth-unlink", { connection: "far" })).plan }), /used by the default on h\. Make another login the default there first/);
});

test("a sealed key goes in a credit's slot with no restart, and one another variable has is refused", () => {
	const w = world({ version: 1, connections: [gpt("gpt-a")], bindings: {} });
	const put = (text) => { fs.writeFileSync(join(w.dir, ".env"), text, { mode: 0o600 }); fs.chmodSync(join(w.dir, ".env"), 0o600); };
	put("OPENAI_API_KEY=sk-same\n");
	const sealed = (value) => ({ keyId: "k", open: () => ({ value: Buffer.from(value) }) });
	const ask = async (value) => {
		const now = Date.now();
		const operations = makeHostOperations({ host: "h", now: () => now, seal: sealed(value), envFile: { dir: w.dir, fs, uid: process.geteuid(), platform: process.platform, processEnv: {} } });
		const input = { key: "PI_PLAN_CREDIT_KEY_GPT_A", mode: "add", restart: "drained" };
		const plan = await operations.plan("env-set", input);
		assert.deepEqual([plan.state, plan.plan?.restart.mode, plan.plan?.after ?? null], ["planned", "live", plan.plan?.after ?? null], JSON.stringify(plan));
		assert.doesNotMatch(JSON.stringify(plan), /sk-/);
		return operations.apply("env-set", { ...input, sealed: "x" }, plan.digest, { id: "a".repeat(32), host: "h", requestedAt: now });
	};
	return ask("sk-same").then(async (got) => {
		assert.deepEqual([got.state, got.reason], ["refused", "key-shared"], JSON.stringify(got));
		assert.equal(fs.readFileSync(join(w.dir, ".env"), "utf8"), "OPENAI_API_KEY=sk-same\n");
		assert.equal((await ask("sk-own")).state, "applied");
		assert.match(fs.readFileSync(join(w.dir, ".env"), "utf8"), /PI_PLAN_CREDIT_KEY_GPT_A='?sk-own/);
	});
});
