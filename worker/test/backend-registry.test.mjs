import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKEND_NOT_REGISTERED, OPTIONAL_PREFLIGHT_DEFAULTS, makeBackendRegistry, reapAll, resolveBackendName } from "../src/backend-registry.mjs";
import { containerSpec, copyDowngrades, transfersFromSpec } from "../src/container-spec.mjs";

const bundle = (name, calls = []) => ({
	name,
	runContainer: async (args) => (calls.push([name, "runContainer", args?.job?.id]), { code: 0 }),
	imagePreflight: async (job) => (calls.push([name, "imagePreflight", job?.id]), {}),
	egressPreflight: async (job) => (calls.push([name, "egressPreflight", job?.id]), {}),
	stopContainer: async (n, job) => calls.push([name, "stopContainer", n, job?.id]),
	reap: async () => ({ reaped: true }),
	// Required by the registry's shape check: a bundle it will DISPATCH to has to be complete at boot, or
	// the failure lands after the budget reserve as a plain TypeError that refunds nothing.
	neverStartedExits: [125, 126, 127],
	// The registry CALLS this to build the name the abort then stops, so a bundle without it is refused at
	// boot rather than at the first pickup.
	containerName: (id) => `${name}-${id}`,
	// The host budget's two venue questions (issue #681), required like the rest.
	listJobContainers: async () => (calls.push([name, "listJobContainers"]), []),
	containerGone: async (n, ...options) => (calls.push([name, "containerGone", n, ...options]), true),
});

test("every per-job function resolves the SAME way, so none can be forgotten", () => {
	// The point of a registry rather than a `switch`: `stopContainer` was hard-wired in index.mjs while
	// `runContainer` was injectable, so the abort path could not reach a backend at all. One resolution
	// means a function added later cannot be dispatched on one path and hardcoded on another.
	const calls = [];
	const reg = makeBackendRegistry({ bundles: [bundle("local", calls), bundle("far", calls)], defaultName: "local" });
	const job = { id: "j1", backend: "far" };
	reg.runContainer({ job });
	reg.imagePreflight(job);
	reg.egressPreflight(job);
	reg.stopContainer("pi-job-j1", job);
	assert.deepEqual(
		calls.map((c) => c[0]),
		["far", "far", "far", "far"],
		"every one went to the named venue",
	);
});

test("a per-job function whose venue takes the same arguments hands it every argument it was given; each other function says why not (#1179)", async () => {
	// The registry's `imagePreflight` once took the job alone, so the processor's `{ subscriptionAuthRequired }` never
	// reached a venue: the preflight always read `false` and the `subscriptionRoles` capability row never refused. #1104
	// was the same defect in `containerGone`. So the rule is pinned for each such function at once, an argument nobody
	// passes today included, and every other function of the registry is named with the shape it keeps: one added later
	// fails here until it is put in one list or the other.
	const forwarding = ["imagePreflight", "egressPreflight", "observationPreflight", "jobUserPreflight", "bundleGate", "stopContainer"];
	const ownShape = {
		backendFor: "the resolution itself, answering the venue's bundle",
		runContainer: "one call bag, handed on whole with the venue's freezer verbs (and `binds` for a steer job) added",
		containerName: "the job's id, the one thing a container name is built from",
		pause: "a venue's freezer verb takes the container name alone",
		unpause: "a venue's freezer verb takes the container name alone",
		pausable: "a fact of the job's venue; no venue function is called",
		containerGone: "`(name, venue, options)` on every side, the signature issue #1104 fixed",
		listers: "per venue, not per job",
		neverStartedExits: "a fact of the job's venue; no venue function is called",
	};
	const all = makeBackendRegistry({ bundles: [bundle("local")], defaultName: "local" });
	assert.deepEqual(Object.keys(all).filter((k) => typeof all[k] === "function").sort(), [...forwarding, ...Object.keys(ownShape)].sort());
	const seen = [];
	const recorder = (fn) => async (...args) => (seen.push([fn, args]), {});
	const venue = { ...bundle("far"), imagePreflight: recorder("imagePreflight"), egressPreflight: recorder("egressPreflight"), stopContainer: recorder("stopContainer"), observationPreflight: recorder("observationPreflight"), jobUserPreflight: recorder("jobUserPreflight"), bundleGate: recorder("bundleGate") };
	const reg = makeBackendRegistry({ bundles: [bundle("local"), venue], defaultName: "local" });
	const job = { id: "j", backend: "far" };
	const extra = [{ subscriptionAuthRequired: true }, "second"];
	const jobFirst = forwarding.filter((fn) => fn !== "stopContainer");
	for (const fn of jobFirst) await reg[fn](job, ...extra);
	await reg.stopContainer("pi-job-j", job, ...extra);
	assert.deepEqual(seen, [...jobFirst.map((fn) => [fn, [job, ...extra]]), ["stopContainer", ["pi-job-j", job, ...extra]]]);
});

test("dispatch resolves a venue exactly as the stores that record it do (#277)", () => {
	// The run record writes down `resolveBackendName`'s answer. If the registry resolved any other way, the
	// record would name a venue dispatch never chose.
	const calls = [];
	const reg = makeBackendRegistry({ bundles: [bundle("local", calls), bundle("b", calls)], defaultName: "local" });
	for (const data of [{}, { backend: "b" }, null, undefined]) {
		assert.equal(reg.backendFor(data).name, resolveBackendName(data, "local"), `for ${JSON.stringify(data)}`);
	}
	// A default that is NOT `local`. With `local` as the only default under test, a registry that stopped
	// calling the shared derivation and hardcoded the word `local` would agree with it by coincidence.
	const farFirst = makeBackendRegistry({ bundles: [bundle("local", calls), bundle("b", calls)], defaultName: "b" });
	for (const data of [{}, null, undefined, { backend: "local" }]) {
		assert.equal(farFirst.backendFor(data).name, resolveBackendName(data, "b"), `default b, for ${JSON.stringify(data)}`);
	}
	// An empty name and an explicit null are still NAMES, so each resolves to itself and the registry refuses
	// it, rather than falling back to the default and recording a venue nobody chose. Absent means the key is
	// absent, which is what the processor's blessed gate tests too (`!== undefined`).
	assert.equal(resolveBackendName({ backend: "" }, "local"), "");
	assert.throws(() => reg.backendFor({ backend: "" }), /no backend named ""/);
	assert.equal(resolveBackendName({ backend: null }, "local"), null);
	assert.throws(() => reg.backendFor({ backend: null }), /no backend named null/);
	// The refusal carries a CODE, which is what the processor's pickup catches -- and nothing else.
	assert.throws(() => reg.containerName({ id: "j", backend: "nope" }), (err) => err.code === BACKEND_NOT_REGISTERED);
	assert.equal(resolveBackendName({}, undefined), null, "no default is a seam, and resolves to nothing rather than a guess");
	assert.equal(resolveBackendName({ id: "j", data: { backend: "b" } }, "local"), "local", "a BullMQ wrapper is not job data");
});

test("a job that names no venue runs in the default", () => {
	const calls = [];
	const reg = makeBackendRegistry({ bundles: [bundle("local", calls), bundle("far", calls)], defaultName: "local" });
	reg.imagePreflight({ id: "j2" });
	reg.imagePreflight(undefined);
	assert.deepEqual(
		calls.map((c) => c[0]),
		["local", "local"],
	);
});

test("stopContainer takes the JOB as well as the name, or the abort path cannot find the venue", () => {
	// The reason `index.mjs`'s abort had to change: a container NAME alone cannot say which runtime holds
	// it once there is more than one, and that call is the only thing standing between a runaway job and
	// REQ-JOB-TIMEOUT-30M.
	const calls = [];
	const reg = makeBackendRegistry({ bundles: [bundle("local", calls), bundle("far", calls)], defaultName: "local" });
	reg.stopContainer("pi-job-x", { id: "x", backend: "far" });
	assert.deepEqual(calls[0], ["far", "stopContainer", "pi-job-x", "x"]);
});

test("an unresolvable name THROWS rather than silently falling back to the default", () => {
	// Two gates already refuse this: the loader refuses a name the build does not know, and the processor
	// refuses one the deployment does not bless. A job arriving here with an unknown name means one was
	// bypassed, and running it somewhere the operator did not choose would hide that rather than surface it.
	const reg = makeBackendRegistry({ bundles: [bundle("local")], defaultName: "local" });
	assert.throws(() => reg.imagePreflight({ id: "j", backend: "nope" }), /no backend named "nope" is registered/);
});

test("the registry refuses a broken construction at BOOT rather than at the first pickup", () => {
	assert.throws(() => makeBackendRegistry({ bundles: [], defaultName: "local" }), /at least one backend/);
	assert.throws(() => makeBackendRegistry({ bundles: [bundle("local")], defaultName: "far" }), /default "far" is not among/);
	assert.throws(() => makeBackendRegistry({ bundles: [bundle("a"), bundle("a")], defaultName: "a" }), /registered twice/);
	assert.throws(() => makeBackendRegistry({ bundles: [{ runContainer() {} }], defaultName: "x" }), /must carry its own name/);
	// SHAPE too, and at boot. `makeLocalBackend` enforces this for its own bundle and the registry never
	// calls it, so a hollow bundle used to build fine and fail at the first PICKUP -- after the budget
	// reserve, as a plain TypeError, which is not an InfraRetry and so refunded nothing.
	assert.throws(() => makeBackendRegistry({ bundles: [{ name: "hollow" }], defaultName: "hollow" }), /has no runContainer\(\)/);
	const noName = { ...bundle("x") };
	delete noName.containerName;
	assert.throws(() => makeBackendRegistry({ bundles: [noName], defaultName: "x" }), /has no containerName\(\)/);
	// And a non-integer exit set: the processor compares against a numeric code, so ["125"] would pass a
	// bare Array.isArray and then never match, silently keeping the slot on the case it exists to refund.
	assert.throws(() => makeBackendRegistry({ bundles: [{ ...bundle("x"), neverStartedExits: ["125"] }], defaultName: "x" }), /array of integers/);
	const noExits = { ...bundle("x") };
	delete noExits.neverStartedExits;
	assert.throws(() => makeBackendRegistry({ bundles: [noExits], defaultName: "x" }), /must declare neverStartedExits as an array/);
});

test("reapAll is CONSERVATIVE: one venue that could not enumerate makes the whole answer unproven", async () => {
	// `makeScopeClaimSweeper` reads `reaped` as "this host has established that it holds no job containers",
	// and that claim is only as strong as its weakest venue. Sweeping on a partial answer would free scope
	// slots for containers that may still be running and let another host start more alongside them -- a
	// spend overrun rather than a tidy-up, which is why the tri-state exists.
	assert.deepEqual(await reapAll([async () => ({ reaped: true }), async () => ({ reaped: true })]), { reaped: true });
	assert.deepEqual(await reapAll([async () => ({ reaped: true }), async () => ({ reaped: false })]), { reaped: false });
	assert.deepEqual(await reapAll([async () => ({ reaped: false }), async () => ({ reaped: true })]), { reaped: false }, "order must not matter");
	assert.deepEqual(await reapAll([]), { reaped: true }, "nothing to reap is not an unproven state");
	// A reaper that returns nothing at all is unproven too -- absence is not a proof.
	assert.deepEqual(await reapAll([async () => undefined]), { reaped: false });
});

test("every reaper still RUNS after one fails, and a thrower is logged rather than swallowed", async () => {
	// The sweep is best-effort cleanup: a second venue's strays are worth clearing whether or not the first
	// answered. And a reaper that escapes its own catch used to reach startWorker, which logged it -- so
	// swallowing it here without a word would delete an operator-visible signal about an unswept venue.
	const ran = [];
	const logs = [];
	const out = await reapAll(
		[
			async () => {
				ran.push("a");
				throw new Error("daemon down");
			},
			async () => (ran.push("b"), { reaped: true }),
		],
		{ log: (event, fields) => logs.push([event, fields.reason]) },
	);
	assert.deepEqual(ran, ["a", "b"], "a failure must not stop the sweep");
	assert.deepEqual(out, { reaped: false });
	assert.deepEqual(logs, [["reaper_skipped", "daemon down"]]);
});

test("a transfer says WHO enforces read-only, so a copy declares a downgrade rather than translating", () => {
	// `DES-JOB-FILES-VIA-VOLUME-SUBPATH` recorded the loss in terms: `docker cp` "cannot give /job a
	// kernel-enforced read-only mount, which INT-CONTAINER-JOB-INPUTS depends on" -- and every vendor
	// upload API is `docker cp`-shaped. The word `kernel` is what a conformance suite reads, and what stops
	// "we upload the files" being mistaken for "the agent cannot rewrite its own instructions".
	const spec = containerSpec({ image: "i", name: "n", jobDir: "/j", workspace: "/w", globalPiDir: "/g" });
	const byPath = Object.fromEntries(transfersFromSpec(spec).map((t) => [t.container, t]));
	assert.equal(byPath["/job"].readOnlyEnforcedBy, "kernel");
	assert.equal(byPath["/opt/pi-global"].readOnlyEnforcedBy, "kernel");
	assert.equal(byPath["/workspace"].readOnlyEnforcedBy, null, "the only writable mount claims no enforcement");
	// And the downgrade list is what an adapter that copies must declare.
	assert.deepEqual(copyDowngrades(spec).map((d) => d.container).sort(), ["/job", "/opt/pi-global"]);
	assert.ok(copyDowngrades(spec).every((d) => d.was === "kernel" && d.becomes === "convention"));
});

test("every WRITABLE mount comes back, not just /workspace", () => {
	// An earlier draft hardcoded `/workspace` as the only mount the job changes, and that was wrong in a way
	// that would have been silent. `/outbox` and `/session` are writable too, and the HOST reads both after
	// the container exits: `collectChain` reads jobDir/outbox for the chain requests the agent wrote
	// (INT-OUTBOX-CONTRACT), and `promoteSession` reads jobDir/session for the transcript pi appended
	// (REQ-RESUMABLE-SESSION). An adapter that brought back only /workspace would never enqueue a chained
	// child and would cold-start every resume, both reporting success.
	const spec = containerSpec({ image: "i", name: "n", jobDir: "/j", workspace: "/w", outboxDir: "/o", sessionDir: "/s", globalPiDir: "/g" });
	const dirs = Object.fromEntries(transfersFromSpec(spec).map((t) => [t.container, t.direction]));
	for (const p of ["/workspace", "/outbox", "/session"]) assert.equal(dirs[p], "in-out", p);
	for (const p of ["/job", "/opt/pi-global"]) assert.equal(dirs[p], "in", p);
	// The rule is writability, not a list of paths: read-only in, writable in-out, with no exceptions.
	for (const t of transfersFromSpec(spec)) assert.equal(t.direction, t.readOnly ? "in" : "in-out", t.container);
});

test("a COPYING runtime is told it is downgrading, in a word the binding one never produces", () => {
	// `readOnlyEnforcedBy` was `kernel` or `null` in a draft, so the word the whole abstraction exists to
	// produce -- `convention` -- was unreachable on every input, while the spec claimed "kernel or
	// convention". A two-valued field that can only ever take one value states nothing.
	const spec = containerSpec({ image: "i", name: "n", jobDir: "/j", workspace: "/w" });
	const bound = Object.fromEntries(transfersFromSpec(spec, { binds: true }).map((t) => [t.container, t.readOnlyEnforcedBy]));
	const copied = Object.fromEntries(transfersFromSpec(spec, { binds: false }).map((t) => [t.container, t.readOnlyEnforcedBy]));
	assert.equal(bound["/job"], "kernel");
	assert.equal(copied["/job"], "convention");
	assert.equal(copied["/workspace"], null, "a writable mount claims no read-only enforcement either way");
});

test("NESTING is modelled, because uploading each mount independently duplicates the tree", () => {
	// For a forge job `jobDir` CONTAINS `workspace/` and `session/` on the host, so an adapter that uploads
	// each mount on its own produces a container where /job/workspace also exists with a stale copy --
	// path-equivalent to nothing the local backend produces, and silently divergent rather than broken.
	const spec = containerSpec({ image: "i", name: "n", jobDir: "/j", workspace: "/j/workspace", sessionDir: "/j/session" });
	const byPath = Object.fromEntries(transfersFromSpec(spec).map((t) => [t.container, t]));
	assert.deepEqual(byPath["/job"].contains.sort(), ["/session", "/workspace"]);
	assert.deepEqual(byPath["/workspace"].contains, [], "a leaf contains nothing");
	// A sibling layout has no overlap at all, which is the case that must not report one.
	const flat = containerSpec({ image: "i", name: "n", jobDir: "/j", workspace: "/w" });
	assert.ok(transfersFromSpec(flat).every((t) => t.contains.length === 0));
	// And a prefix that is not a path boundary is NOT containment: /jobs is not inside /job.
	const tricky = containerSpec({ image: "i", name: "n", jobDir: "/job", workspace: "/jobsomething" });
	assert.deepEqual(transfersFromSpec(tricky).find((t) => t.container === "/job").contains, []);
});

test("the never-started exit codes are the BACKEND's, not a constant in the processor", async () => {
	// Docker's 125/126/127 collide with the runner's own exit channel (INT-RUNNER-EXIT-CODE-PROTOCOL), and
	// the worker resolved that collision by ASSUMING the runtime is docker. That assumption is silently
	// wrong for any venue where 125 is a real runner exit, and it was invisible while there was one runtime.
	const { LOCAL_NEVER_STARTED_EXITS, makeLocalBackend } = await import("../src/backend-local.mjs");
	assert.deepEqual([...LOCAL_NEVER_STARTED_EXITS], [125, 126, 127]);
	assert.ok(Object.isFrozen(LOCAL_NEVER_STARTED_EXITS));
	const b = makeLocalBackend({
		runContainer: async () => ({}),
		imagePreflight: async () => ({}),
		egressPreflight: async () => ({}),
		stopContainer: async () => {},
		reap: async () => ({ reaped: true }),
	});
	assert.deepEqual([...b.neverStartedExits], [125, 126, 127], "the bundle carries it, so the registry can resolve it per job");
});

test("a never-started exit REFUNDS the slot; an unknown one does not", async () => {
	// The distinction is money: in the never-started case the runtime never handed control to the runner, so
	// nothing was spent and keeping the slot would burn a second one on the retry. Both throw (infra), and
	// only the first carries the reason the refund is gated on.
	const { runJob } = await import("../src/processor.mjs");
	const run = (code, neverStartedExits) =>
		runJob(
			{ id: "j", kind: "local", folder: "/p", flow: "f", task: "t" },
			{
				neverStartedExits,
				comment: async () => {},
				log: () => {},
				imagePreflight: async () => ({}),
				prepareWorkspace: async () => ({ jobDir: "/j", workspace: "/w" }),
				runContainer: async () => ({ code, aborted: false, turns: null, tokens: null, session: null, usage: null, context: null }),
				cleanup: async () => {},
			},
		).then(
			() => null,
			(e) => e,
		);
	assert.equal((await run(125, () => [125, 126, 127]))?.reason, "container-never-started");
	// The SAME code under a venue that does not use it is an unknown exit, not a refund.
	const unknown = await run(125, () => []);
	assert.notEqual(unknown?.reason, "container-never-started");
	assert.match(unknown?.message ?? "", /unknown container exit 125/);
});

test("the registry refuses a BLESSED but unbuilt backend at boot", async () => {
	// A third set neither gate compares against: the loader refuses a name this build does not know, the
	// processor refuses one PI_BACKENDS does not bless -- and a name that is blessed with no BUNDLE passes
	// both, then throws at the first pickup as a non-InfraRetry that becomes a permanently failed job
	// blaming the operator for a deployment they configured correctly. The registry's own header claims
	// "reaching here means a gate was bypassed", which is only true once this check exists.
	assert.throws(
		() => makeBackendRegistry({ bundles: [bundle("local")], defaultName: "local", blessed: ["local", "far"] }),
		/PI_BACKENDS blesses "far" but no backend by that name is built/,
	);
	assert.doesNotThrow(() => makeBackendRegistry({ bundles: [bundle("local")], defaultName: "local", blessed: ["local"] }));
});

test("the registry refuses a venue with no boot reaper, because an unswept one still reports PROVEN", () => {
	// `reapAll` is conservative over the reapers it is HANDED, not over the venues that exist, and
	// `reapAll([])` is `{reaped: true}`. So a forgotten entry is indistinguishable from a fully-swept host,
	// and `makeScopeClaimSweeper` would then free scope slots for containers that may still be running --
	// the exact spend overrun the tri-state exists to prevent, through the one seam its conservatism misses.
	const reap = async () => ({ reaped: true });
	assert.throws(
		() => makeBackendRegistry({ bundles: [bundle("local"), bundle("far")], defaultName: "local", reaps: { local: reap } }),
		/no boot reaper for far/,
	);
	assert.throws(
		() => makeBackendRegistry({ bundles: [bundle("local")], defaultName: "local", reaps: { local: reap, ghost: reap } }),
		/boot reaper for unregistered backend\(s\) ghost/,
	);
	assert.doesNotThrow(() => makeBackendRegistry({ bundles: [bundle("local")], defaultName: "local", reaps: { local: reap } }));
});

test("neverStartedExits and containerName are ON the registry, not reached for around it", () => {
	// Both are per-job backend FACTS, and an earlier draft left them off the surface: the wiring rebuilt
	// `neverStartedExits` at the call site and index.mjs imported `jobContainerName` from the local adapter
	// directly. That is the "dispatched on one path, hardcoded on another" shape this module exists to make
	// impossible -- and the container NAME is the argument the abort's `stopContainer` receives, so building
	// it locally while resolving the venue per job was that defect in the very call the slice is about.
	const far = { ...bundle("far"), neverStartedExits: [7], containerName: (id) => `far-${id}` };
	const loc = { ...bundle("local"), neverStartedExits: [125], containerName: (id) => `pi-job-${id}` };
	const reg = makeBackendRegistry({ bundles: [loc, far], defaultName: "local" });
	assert.deepEqual(reg.neverStartedExits({ id: "j", backend: "far" }), [7]);
	assert.deepEqual(reg.neverStartedExits({ id: "j" }), [125], "the default venue answers for an unflagged job");
	assert.equal(reg.containerName({ id: "j", backend: "far" }), "far-j");
	assert.equal(reg.containerName({ id: "j" }), "pi-job-j");
});

test("the two OPTIONAL preflights: absent gives the non-local answers, present is dispatched per venue (#354)", async () => {
	// Optional so an adapter written against the five-function contract keeps working unchanged. Absent is not a guess:
	// it is exactly what every venue but `local` got while both were `start.mjs` closures.
	const asked = [];
	const mine = {
		...bundle("mine"),
		observationPreflight: async (job) => (asked.push(["obs", job.id]), { refused: true, message: "m", observations: [] }),
		jobUserPreflight: async (job, opts) => (asked.push(["user", job.id, opts?.capabilities]), { user: "7:7", home: "/h" }),
	};
	const reg = makeBackendRegistry({ bundles: [bundle("plain"), mine], defaultName: "plain" });
	assert.deepEqual(await reg.observationPreflight({ id: "a" }), { ok: true }, "a venue with none admits");
	assert.deepEqual(await reg.jobUserPreflight({ id: "a" }, { capabilities: [] }), { user: null, home: null }, "and runs the image's own USER");
	assert.deepEqual(await reg.observationPreflight({ id: "b", backend: "mine" }), { refused: true, message: "m", observations: [] });
	assert.deepEqual(await reg.jobUserPreflight({ id: "b", backend: "mine" }, { capabilities: ["anyUid"] }), { user: "7:7", home: "/h" });
	assert.deepEqual(asked, [["obs", "b"], ["user", "b", ["anyUid"]]], "the job and its options reach the venue's own member");
	// The defaults are the processor's own, so an omitted registry and an omitted member agree.
	assert.deepEqual(OPTIONAL_PREFLIGHT_DEFAULTS.observationPreflight(), { ok: true });
	assert.deepEqual(OPTIONAL_PREFLIGHT_DEFAULTS.jobUserPreflight(), { user: null, home: null });
	// Issue #704 part 3: a venue without a bundle gate admits every bundle (its container holds the env as values).
	assert.deepEqual(OPTIONAL_PREFLIGHT_DEFAULTS.bundleGate(), { ok: true });
	assert.deepEqual(await reg.bundleGate({ id: "a" }, { endpoints: {} }), { ok: true });
	// A fresh object each call: a caller that decorates the answer must not decorate every later venue's.
	assert.notEqual(OPTIONAL_PREFLIGHT_DEFAULTS.jobUserPreflight(), OPTIONAL_PREFLIGHT_DEFAULTS.jobUserPreflight());
	// An unregistered name is still the registry's refusal, never waved through by the absent answer.
	assert.throws(() => reg.observationPreflight({ backend: "nope" }), (err) => err.code === BACKEND_NOT_REGISTERED);
	assert.throws(() => reg.jobUserPreflight({ backend: "nope" }), (err) => err.code === BACKEND_NOT_REGISTERED);
});

test("an optional preflight that is present but not callable is refused at BOOT (#354)", () => {
	for (const fn of ["observationPreflight", "jobUserPreflight"]) {
		for (const bad of [true, "yes", {}, null]) {
			assert.throws(
				() => makeBackendRegistry({ bundles: [{ ...bundle("local"), [fn]: bad }], defaultName: "local" }),
				new RegExp(`"local" has a ${fn} that is not a function`),
				`${fn}: ${JSON.stringify(bad)}`,
			);
		}
	}
	// Absent is fine, which is the whole point of optional.
	assert.doesNotThrow(() => makeBackendRegistry({ bundles: [bundle("local")], defaultName: "local" }));
});

test("a registry of ONLY a non-local venue builds and dispatches (#354)", async () => {
	// `local` is no longer mandatory: nothing in the registry names it.
	const calls = [];
	const reg = makeBackendRegistry({ bundles: [bundle("podman", calls)], defaultName: "podman", blessed: ["podman"], reaps: { podman: async () => ({ reaped: true }) } });
	await reg.imagePreflight({ id: "j" });
	assert.deepEqual(calls.map((c) => c[0]), ["podman"]);
	assert.deepEqual(await reg.observationPreflight({ id: "j" }), { ok: true });
	assert.equal(reg.reaps.length, 1);
});

test("the freezer verbs (#645): routed per venue onto runContainer's call bag and the surface; a venue without them gets none", async () => {
	const seen = [];
	const verbs = (name) => ({ pause: async (n) => (seen.push([name, "pause", n]), { ok: true }), unpause: async (n) => (seen.push([name, "unpause", n]), { ok: true }) });
	const bags = [];
	const recording = (name, extra = {}) => ({ ...bundle(name), runContainer: async (args) => (bags.push([name, args]), { code: 0 }), ...extra });
	const reg = makeBackendRegistry({ bundles: [recording("local", verbs("local")), recording("far", verbs("far")), recording("plain")], defaultName: "local" });
	await reg.runContainer({ job: { id: "a", backend: "far" }, name: "n1" });
	const [, farBag] = bags[0];
	await farBag.pause("pi-job-a");
	await farBag.unpause("pi-job-a");
	assert.deepEqual(seen, [["far", "pause", "pi-job-a"], ["far", "unpause", "pi-job-a"]], "the SAME venue that runs the container freezes it");
	const args = { job: { id: "b", backend: "plain" }, name: "n2" };
	await reg.runContainer(args);
	assert.equal(bags[1][1], args, "a venue without verbs: the call bag is exactly the caller's");
	assert.equal(reg.pausable({ backend: "far" }), true);
	assert.equal(reg.pausable({ backend: "plain" }), false);
	assert.deepEqual(await reg.pause("x", { backend: "plain" }), { ok: false, reason: "not-pausable" });
	assert.deepEqual(await reg.unpause("x", { backend: "plain" }), { ok: false, reason: "not-pausable" });
	assert.deepEqual(await reg.pause("x", {}), { ok: true }, "the default venue's own");
	assert.deepEqual(seen.at(-1), ["local", "pause", "x"]);
	await assert.rejects(reg.pause("x", { backend: "nowhere" }), (e) => e.code === BACKEND_NOT_REGISTERED);
});

test("the freezer verbs come as a pair and as functions, refused at boot otherwise (#645)", () => {
	assert.throws(() => makeBackendRegistry({ bundles: [{ ...bundle("local"), pause: async () => ({ ok: true }) }], defaultName: "local" }), /pause without its pair/);
	assert.throws(() => makeBackendRegistry({ bundles: [{ ...bundle("local"), unpause: async () => ({ ok: true }) }], defaultName: "local" }), /unpause without its pair/);
	assert.throws(() => makeBackendRegistry({ bundles: [{ ...bundle("local"), pause: "yes", unpause: async () => ({ ok: true }) }], defaultName: "local" }), /has a pause that is not a function/);
});

test("the host budget's two venue questions are REQUIRED members and dispatched per venue (#681)", async () => {
	// The wiring used to pick the CLI from the venue's name and send every venue but podman to docker. Each bundle now
	// answers for its own containers, and a bundle without either member is refused at boot, like any required one.
	for (const fn of ["listJobContainers", "containerGone"]) {
		const hollow = { ...bundle("far"), [fn]: undefined };
		assert.throws(() => makeBackendRegistry({ bundles: [bundle("local"), hollow], defaultName: "local" }), new RegExp(`"far" has no ${fn}\\(\\)`));
	}
	const calls = [];
	const reg = makeBackendRegistry({ bundles: [bundle("local", calls), bundle("far", calls)], defaultName: "local" });
	assert.equal(await reg.containerGone("pi-job-a", { backend: "far" }), true);
	assert.equal(await reg.containerGone("pi-job-b", {}), true, "a venue naming none is the default's");
	// Issue #1104: one signature on every side, `(name, venue, options)`, so the sweep's `{ force: true }` reaches the
	// bundle as its third argument, where every venue's `containerGone` reads it; every other question carries `{}`.
	assert.deepEqual(calls, [["far", "containerGone", "pi-job-a", { backend: "far" }, {}], ["local", "containerGone", "pi-job-b", {}, {}]]);
	calls.length = 0;
	assert.equal(await reg.containerGone("pi-job-k", { backend: "far" }, { force: true }), true);
	assert.equal(await reg.containerGone("pi-job-l", undefined, { force: true }), true);
	assert.deepEqual(calls, [["far", "containerGone", "pi-job-k", { backend: "far" }, { force: true }], ["local", "containerGone", "pi-job-l", null, { force: true }]]);
	// A venue no bundle answers for is unknown, never a throw: the caller is the budget's sweep, and null keeps the hold.
	assert.equal(await reg.containerGone("pi-job-c", { backend: "ghost" }), null);
	const listers = reg.listers();
	assert.deepEqual(Object.keys(listers), ["local", "far"]);
	calls.length = 0;
	await listers.far();
	assert.deepEqual(calls, [["far", "listJobContainers"]]);
});
