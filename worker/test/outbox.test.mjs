import assert from "node:assert/strict";
import { basename, join } from "node:path";
import { test } from "node:test";
import { chainedJobId } from "../src/job-id.mjs";
import { effectiveJobOf } from "../src/effective-job.mjs";
import { makeCollectChain } from "../src/outbox.mjs";

/**
 * A fake fs exposing only what the collector touches -- readdirSync, statSync{size}, lstatSync{isFile},
 * readFileSync -- with call tracking for the "never read" / "gate not reached" assertions. `files` maps
 * a `request-<n>.json` name to `{ content, size, lstatIsFile, statThrows, lstatThrows, readThrows }`;
 * `size` defaults to the content byte length and `lstatIsFile` to true. `readdirThrows` simulates a
 * missing outbox dir; `readdirReturns` forces a non-array so the collector's outer never-throw boundary
 * can be exercised; `throwAll` makes every op throw.
 */
function makeFakeFs({ files = {}, readdirThrows = false, readdirReturns, throwAll = false } = {}) {
	const calls = { readdir: 0 };
	const reads = [];
	const stats = [];
	const lstats = [];
	const lookup = (p) => files[basename(p)] ?? {};
	return {
		calls,
		reads,
		stats,
		lstats,
		readdirSync() {
			calls.readdir++;
			if (throwAll || readdirThrows) throw new Error("readdir failed");
			if (readdirReturns !== undefined) return readdirReturns;
			return Object.keys(files);
		},
		statSync(p) {
			stats.push(p);
			if (throwAll) throw new Error("stat failed");
			const f = lookup(p);
			if (f.statThrows) throw new Error("stat failed");
			return { size: f.size ?? Buffer.byteLength(f.content ?? "") };
		},
		lstatSync(p) {
			lstats.push(p);
			if (throwAll) throw new Error("lstat failed");
			const f = lookup(p);
			if (f.lstatThrows) throw new Error("lstat failed");
			const isFile = f.lstatIsFile ?? true;
			return { isFile: () => isFile };
		},
		readFileSync(p) {
			reads.push(p);
			if (throwAll) throw new Error("read failed");
			const f = lookup(p);
			if (f.readThrows) throw new Error("read failed");
			return f.content ?? "";
		},
	};
}

/** A stub enqueue that records the args the collector hands it, mirroring the queue.test fake. */
function makeCapture() {
	const enqueued = [];
	return {
		enqueued,
		queue: { sentinel: true },
		enqueue: async (queue, args) => {
			enqueued.push({ queue, args });
			return args.jobId;
		},
	};
}

/** A stub readFlowGate that records every call so the "gate not reached" ordering can be asserted. */
function makeGate(fn = ({ flow }) => ({ gate: flow === "ok" ? "allow" : "deny" })) {
	const calls = [];
	return {
		calls,
		gate: async (args) => {
			calls.push(args);
			return fn(args);
		},
	};
}

const PREPARED = { jobDir: "/job", workspace: "/proj", sha: "abcsha" };
const localJob = (data = {}) => ({ id: "parent-1", data: { kind: "local", ...data } });
const req = (obj) => JSON.stringify(obj);

test("happy path: one valid request enqueues one child on the parent's folder", async () => {
	const fs = makeFakeFs({ files: { "request-1.json": { content: req({ flow: "ok", task: "do it" }) } } });
	const cap = makeCapture();
	const gate = makeGate();
	const collect = makeCollectChain({
		queue: cap.queue,
		enqueue: cap.enqueue,
		readFlowGate: gate.gate,
		config: { chainMaxPerJob: 2, chainDepthMax: 1 },
		fs,
	});

	const res = await collect({ job: localJob(), prepared: PREPARED });

	assert.deepEqual(res, { enqueued: 1, refused: 0 });
	assert.equal(cap.enqueued.length, 1);
	const { args } = cap.enqueued[0];
	assert.equal(args.folder, "/proj"); // forced to the parent's own folder, not read from the outbox
	assert.equal(args.flow, "ok");
	assert.equal(args.task, "do it");
	assert.equal(args.chainDepth, 1); // host-computed parent(0) + 1
	assert.equal(args.parentJobId, "parent-1");
	assert.equal(args.jobId, chainedJobId({ parentJobId: "parent-1", flow: "ok", task: "do it" }));
});

test("a chained child is enqueued on the folder AS THE PARENT NAMED IT, never the folder prepare resolved (#504)", async () => {
	// Prepare now returns the RESOLVED folder as `workspace`. The child must match the parent's scoped-limits row, project
	// member and folder mutex, which are keyed by the named spelling; its own prepare resolves and judges it again.
	const fs = makeFakeFs({ files: { "request-1.json": { content: req({ flow: "ok", task: "do it" }) } } });
	const cap = makeCapture();
	const gate = makeGate();
	const collect = makeCollectChain({ queue: cap.queue, enqueue: cap.enqueue, readFlowGate: gate.gate, config: { chainMaxPerJob: 2, chainDepthMax: 1 }, fs });
	await collect({ job: localJob({ folder: "/srv/link/shop" }), prepared: { jobDir: "/job", workspace: "/srv/real/shop", sha: "abcsha" } });
	assert.equal(cap.enqueued[0].args.folder, "/srv/link/shop");
	assert.equal(gate.calls[0].folder, "/srv/real/shop", "the flow gate reads the folder that was judged and mounted");
});

test("a chained child inherits the PARENT'S image, and never the request file's", async () => {
	// A chained child runs the parent's OWN folder, so it needs the parent's toolchain by definition -- unlike
	// provider/model, where a fallback still runs the flow. A child in the wrong image cannot find its tools,
	// writes a plausible report and exits 0: success as far as the queue can tell.
	//
	// And the agent must not get to choose it. `req` is agent-authored; INT-OUTBOX-CONTRACT reads explicit
	// properties off it and never spreads it, exactly as it does for folder and depth.
	const fs = makeFakeFs({ files: { "request-1.json": { content: req({ flow: "ok", task: "do it", image: "evil:latest" }) } } });
	const cap = makeCapture();
	const gate = makeGate();
	const collect = makeCollectChain({ queue: cap.queue, enqueue: cap.enqueue, readFlowGate: gate.gate, config: { chainMaxPerJob: 2, chainDepthMax: 1 }, fs });

	const parent = localJob();
	parent.data = { ...parent.data, image: "my-python:1.2.0" };
	await collect({ job: parent, prepared: PREPARED });

	const { args } = cap.enqueued[0];
	assert.equal(args.image, "my-python:1.2.0", "the child inherits the parent's toolchain");
	assert.notEqual(args.image, "evil:latest", "the agent cannot choose its child's image");
	// Identity stays (parent, flow, task): folding the image in would let a triggers.json edit fan out a
	// duplicate PAID child from a retried parent.
	assert.equal(args.jobId, chainedJobId({ parentJobId: "parent-1", flow: "ok", task: "do it" }));
});

test("a parent with no image chains a child whose data carries none either", async () => {
	const fs = makeFakeFs({ files: { "request-1.json": { content: req({ flow: "ok", task: "do it" }) } } });
	const cap = makeCapture();
	const gate = makeGate();
	const collect = makeCollectChain({ queue: cap.queue, enqueue: cap.enqueue, readFlowGate: gate.gate, config: { chainMaxPerJob: 2, chainDepthMax: 1 }, fs });

	await collect({ job: localJob(), prepared: PREPARED });
	assert.equal(cap.enqueued[0].args.image, undefined, "byte-identical to a pre-issue chain");
});

test("count cap: files beyond chainMaxPerJob are dropped and never read", async () => {
	const fs = makeFakeFs({
		files: {
			"request-1.json": { content: req({ flow: "ok", task: "a" }) },
			"request-2.json": { content: req({ flow: "ok", task: "b" }) },
			"request-3.json": { content: req({ flow: "ok", task: "c" }) },
		},
	});
	const cap = makeCapture();
	const logs = [];
	const collect = makeCollectChain({
		queue: cap.queue,
		enqueue: cap.enqueue,
		readFlowGate: makeGate().gate,
		config: { chainMaxPerJob: 2, chainDepthMax: 1 },
		fs,
		log: (event, fields) => logs.push({ event, fields }),
	});

	const res = await collect({ job: localJob(), prepared: PREPARED });

	assert.deepEqual(res, { enqueued: 2, refused: 1 });
	assert.ok(logs.some((l) => l.event === "chain-count-cap"), "the dropped file is logged");
	// The over-cap file is never opened (bounds parse cost): neither statted nor read.
	assert.ok(!fs.stats.some((p) => basename(p) === "request-3.json"), "over-cap file is not statted");
	assert.ok(!fs.reads.some((p) => basename(p) === "request-3.json"), "over-cap file is not read");
});

test("size cap: an oversize file is refused before any read", async () => {
	const fs = makeFakeFs({ files: { "request-1.json": { content: req({ flow: "ok", task: "x" }), size: 5 * 1024 } } });
	const cap = makeCapture();
	const logs = [];
	const collect = makeCollectChain({
		queue: cap.queue,
		enqueue: cap.enqueue,
		readFlowGate: makeGate().gate,
		config: { chainMaxPerJob: 2, chainDepthMax: 1 },
		fs,
		log: (event, fields) => logs.push({ event, fields }),
	});

	const res = await collect({ job: localJob(), prepared: PREPARED });

	assert.deepEqual(res, { enqueued: 0, refused: 1 });
	assert.ok(logs.some((l) => l.event === "chain-oversize"));
	assert.equal(fs.reads.length, 0, "an oversize file is never read/parsed");
});

test("non-regular file: an lstat that is not a regular file is refused before any read", async () => {
	const fs = makeFakeFs({ files: { "request-1.json": { content: req({ flow: "ok", task: "x" }), lstatIsFile: false } } });
	const cap = makeCapture();
	const logs = [];
	const collect = makeCollectChain({
		queue: cap.queue,
		enqueue: cap.enqueue,
		readFlowGate: makeGate().gate,
		config: { chainMaxPerJob: 2, chainDepthMax: 1 },
		fs,
		log: (event, fields) => logs.push({ event, fields }),
	});

	const res = await collect({ job: localJob(), prepared: PREPARED });

	assert.deepEqual(res, { enqueued: 0, refused: 1 });
	assert.ok(logs.some((l) => l.event === "chain-not-regular-file"));
	assert.equal(fs.reads.length, 0, "a symlink/dir/device is never read");
});

test("bad JSON: an unparseable request is refused and never throws", async () => {
	const fs = makeFakeFs({ files: { "request-1.json": { content: "not json {" } } });
	const cap = makeCapture();
	const logs = [];
	const collect = makeCollectChain({
		queue: cap.queue,
		enqueue: cap.enqueue,
		readFlowGate: makeGate().gate,
		config: { chainMaxPerJob: 2, chainDepthMax: 1 },
		fs,
		log: (event, fields) => logs.push({ event, fields }),
	});

	const res = await collect({ job: localJob(), prepared: PREPARED });

	assert.deepEqual(res, { enqueued: 0, refused: 1 });
	assert.ok(logs.some((l) => l.event === "chain-parse-error"));
});

test("bad flow charset: a traversal flow name is refused before the gate is consulted", async () => {
	const fs = makeFakeFs({ files: { "request-1.json": { content: req({ flow: "../evil", task: "x" }) } } });
	const cap = makeCapture();
	const gate = makeGate();
	const logs = [];
	const collect = makeCollectChain({
		queue: cap.queue,
		enqueue: cap.enqueue,
		readFlowGate: gate.gate,
		config: { chainMaxPerJob: 2, chainDepthMax: 1 },
		fs,
		log: (event, fields) => logs.push({ event, fields }),
	});

	const res = await collect({ job: localJob(), prepared: PREPARED });

	assert.deepEqual(res, { enqueued: 0, refused: 1 });
	assert.ok(logs.some((l) => l.event === "chain-bad-flow-name"));
	assert.equal(gate.calls.length, 0, "the gate is never consulted for a bad flow name");
});

test("depth cap: childDepth over chainDepthMax is refused before the gate", async () => {
	const fs = makeFakeFs({ files: { "request-1.json": { content: req({ flow: "ok", task: "x" }) } } });
	const cap = makeCapture();
	const gate = makeGate();
	const logs = [];
	const collect = makeCollectChain({
		queue: cap.queue,
		enqueue: cap.enqueue,
		readFlowGate: gate.gate,
		config: { chainMaxPerJob: 2, chainDepthMax: 1 },
		fs,
		log: (event, fields) => logs.push({ event, fields }),
	});

	const res = await collect({ job: localJob({ chainDepth: 1 }), prepared: PREPARED });

	assert.deepEqual(res, { enqueued: 0, refused: 1 }); // 1 + 1 > 1
	assert.ok(logs.some((l) => l.event === "chain-depth-cap"));
	assert.equal(gate.calls.length, 0, "depth is checked before the gate");
});

test("depth kill-switch: chainDepthMax 0 refuses every request", async () => {
	const fs = makeFakeFs({ files: { "request-1.json": { content: req({ flow: "ok", task: "x" }) } } });
	const cap = makeCapture();
	const collect = makeCollectChain({
		queue: cap.queue,
		enqueue: cap.enqueue,
		readFlowGate: makeGate().gate,
		config: { chainMaxPerJob: 2, chainDepthMax: 0 },
		fs,
	});

	const res = await collect({ job: localJob(), prepared: PREPARED }); // childDepth 1 > 0

	assert.deepEqual(res, { enqueued: 0, refused: 1 });
});

test("gate deny and no-skill both refuse with no enqueue", async () => {
	for (const gateValue of ["deny", "no-skill"]) {
		const fs = makeFakeFs({ files: { "request-1.json": { content: req({ flow: "guarded", task: "x" }) } } });
		const cap = makeCapture();
		const logs = [];
		const collect = makeCollectChain({
			queue: cap.queue,
			enqueue: cap.enqueue,
			readFlowGate: makeGate(() => ({ gate: gateValue })).gate,
			config: { chainMaxPerJob: 2, chainDepthMax: 1 },
			fs,
			log: (event, fields) => logs.push({ event, fields }),
		});

		const res = await collect({ job: localJob(), prepared: PREPARED });

		assert.deepEqual(res, { enqueued: 0, refused: 1 }, `gate=${gateValue}`);
		assert.equal(cap.enqueued.length, 0, `gate=${gateValue} enqueues nothing`);
		assert.ok(logs.some((l) => l.event === "chain-gate-deny"), `gate=${gateValue} logs a deny`);
	}
});

test("a request naming a command refuses as chain-command-refused -- commands are never AI-reachable", async () => {
	// Issue #189, and unlike the flow gate there is no opt-in to widen: the gate reads a committed
	// SKILL.md at a pinned sha, and a command is an operator-staged extension with no committed artifact
	// to read. Fires even when the request ALSO carries a perfectly valid flow, and BEFORE the charset
	// check -- which field the request used is decided before any opinion about its spelling.
	const fs = makeFakeFs({
		files: {
			"request-1.json": { content: req({ command: "wf run", flow: "ok", task: "x" }) },
			"request-2.json": { content: req({ command: "wf run", flow: "../evil", task: "x" }) },
		},
	});
	const cap = makeCapture();
	const gate = makeGate();
	const logs = [];
	const collect = makeCollectChain({
		queue: cap.queue,
		enqueue: cap.enqueue,
		readFlowGate: gate.gate,
		config: { chainMaxPerJob: 4, chainDepthMax: 1 },
		fs,
		log: (event, fields) => logs.push({ event, fields }),
	});

	const res = await collect({ job: localJob(), prepared: PREPARED });

	assert.deepEqual(res, { enqueued: 0, refused: 2 });
	assert.ok(logs.some((l) => l.event === "chain-command-refused"), "the refusal is its own log-stream event");
	assert.ok(!logs.some((l) => l.event === "chain-bad-flow-name"), "the command refusal outranks the charset check -- request-2's bad flow never gets an opinion");
	assert.equal(gate.calls.length, 0, "the gate is never consulted -- there is no opt-in for a command");
	assert.equal(cap.enqueued.length, 0, "a valid flow riding beside the command buys nothing");
	assert.ok(!JSON.stringify(logs).includes("wf run"), "the refusal log carries jobId/reason/index only, never the command text");
});

test("retry-idempotent: two collects on the same parent+requests produce identical child ids", async () => {
	const files = { "request-1.json": { content: req({ flow: "ok", task: "same" }) } };
	const run = async () => {
		const cap = makeCapture();
		const collect = makeCollectChain({
			queue: cap.queue,
			enqueue: cap.enqueue,
			readFlowGate: makeGate().gate,
			config: { chainMaxPerJob: 2, chainDepthMax: 1 },
			fs: makeFakeFs({ files }),
		});
		await collect({ job: localJob(), prepared: PREPARED });
		return cap.enqueued.map((e) => e.args.jobId);
	};

	const first = await run();
	const second = await run();
	assert.deepEqual(first, second, "a retried parent re-enqueues identical child ids (BullMQ dedups)");
});

test("never throws: a hostile fs returns counts instead of propagating", async () => {
	const config = { chainMaxPerJob: 2, chainDepthMax: 1 };
	const make = (fs, prepared = PREPARED, job = localJob()) => {
		const collect = makeCollectChain({ queue: {}, enqueue: makeCapture().enqueue, readFlowGate: makeGate().gate, config, fs });
		return collect({ job, prepared });
	};

	// readdir throws (missing dir), every op throws, a non-array listing (trips the outer boundary),
	// and a malformed `prepared` (join throws) all resolve to a counts object, never a rejection.
	await assert.doesNotReject(async () => {
		assert.deepEqual(await make(makeFakeFs({ readdirThrows: true })), { enqueued: 0, refused: 0 });
		assert.deepEqual(await make(makeFakeFs({ throwAll: true })), { enqueued: 0, refused: 0 });
		assert.deepEqual(await make(makeFakeFs({ readdirReturns: null })), { enqueued: 0, refused: 0 });
		assert.deepEqual(await make(makeFakeFs({}), { workspace: "/proj", sha: "s" }), { enqueued: 0, refused: 0 });
	});
});

test("PII: the agent task text reaches the child but never a log line", async () => {
	const marker = "SUPERSECRET_TASK_MARKER";
	const fs = makeFakeFs({ files: { "request-1.json": { content: req({ flow: "ok", task: marker }) } } });
	const cap = makeCapture();
	const logs = [];
	const collect = makeCollectChain({
		queue: cap.queue,
		enqueue: cap.enqueue,
		readFlowGate: makeGate().gate,
		config: { chainMaxPerJob: 2, chainDepthMax: 1 },
		fs,
		log: (event, fields) => logs.push({ event, fields }),
	});

	await collect({ job: localJob(), prepared: PREPARED });

	assert.equal(cap.enqueued[0].args.task, marker, "the task is DATA -- it must reach the child's prompt");
	const loggedJson = JSON.stringify(logs);
	assert.ok(!loggedJson.includes(marker), "the task text must never enter a log line");
});

test("kind guard: a github parent is a no-op with no fs access", async () => {
	const fs = makeFakeFs({ files: { "request-1.json": { content: req({ flow: "ok", task: "x" }) } } });
	const cap = makeCapture();
	const collect = makeCollectChain({
		queue: cap.queue,
		enqueue: cap.enqueue,
		readFlowGate: makeGate().gate,
		config: { chainMaxPerJob: 2, chainDepthMax: 1 },
		fs,
	});

	const res = await collect({ job: { id: "gh-1", data: { kind: "github" } }, prepared: PREPARED });

	assert.deepEqual(res, { enqueued: 0, refused: 0 });
	assert.equal(fs.calls.readdir, 0, "a github parent's outbox is never even listed");
	assert.equal(cap.enqueued.length, 0);
});

test("a chained child inherits NO secrets, from the parent or from the request file (#225)", async () => {
	// `image` and `skillsDir` two lines up ARE inherited, with reasoning that reads as though it should
	// apply here. It must not: a toolchain is not a capability. The parent's `task` is agent-authored, so
	// inheriting the binding would let a completed agent re-run itself against the operator's vault with a
	// prompt it wrote for itself. The operator granted the trigger they reviewed, not its descendants.
	const fs = makeFakeFs({ files: { "request-1.json": { content: req({ flow: "ok", task: "do it", secrets: { STOLEN: "op://ci/root/password" }, secretFiles: { STOLEN_FILE: "device/key" }, secretsProfile: "prod" }) } } });
	const cap = makeCapture();
	const collect = makeCollectChain({ queue: cap.queue, enqueue: cap.enqueue, readFlowGate: makeGate().gate, config: { chainMaxPerJob: 2, chainDepthMax: 1 }, fs });

	const parent = localJob();
	parent.data = { ...parent.data, secrets: { STRIPE_KEY: "op://ci/stripe/api-key" }, secretFiles: { DEVICE_KEY: "device/key" }, secretsProfile: "prod" };
	await collect({ job: parent, prepared: PREPARED });

	const { args } = cap.enqueued[0];
	assert.equal("secrets" in args, false, "the parent's binding must not follow the child");
	assert.equal("secretsProfile" in args, false, "nor the profile that would resolve it");
	assert.equal("secretFiles" in args, false, "file grants must not follow the child either");
	// And nothing the agent wrote in the request file reaches it either -- explicit property reads only.
	assert.equal(JSON.stringify(args).includes("STOLEN"), false);
	assert.equal(JSON.stringify(args).includes("op://"), false);
});

test("a chained child inherits the PARENT'S excludeTools, and the request file can neither set nor drop them (#291)", async () => {
	// The image inheritance argument with its destructive direction INVERTED: dropping THIS inheritance
	// does not starve the child of a toolchain, it WIDENS it -- a read-only triage parent would chain a
	// child that can edit and run bash, a widening no operator wrote. And `req` is agent-authored, so a
	// request naming its own excludeTools must be inert either way: honoring an addition would let the
	// agent narrow a sibling's identity-shared child, honoring an omission would be its widening lever.
	const fs = makeFakeFs({ files: { "request-1.json": { content: req({ flow: "ok", task: "do it", excludeTools: ["MARKER-read"] }) } } });
	const cap = makeCapture();
	const collect = makeCollectChain({ queue: cap.queue, enqueue: cap.enqueue, readFlowGate: makeGate().gate, config: { chainMaxPerJob: 2, chainDepthMax: 1 }, fs });

	const parent = localJob();
	parent.data = { ...parent.data, excludeTools: ["bash", "edit"] };
	await collect({ job: parent, prepared: PREPARED });

	const { args } = cap.enqueued[0];
	assert.deepEqual(args.excludeTools, ["bash", "edit"], "the parent's narrowing follows the child");
	assert.equal(JSON.stringify(args).includes("MARKER-read"), false, "the request file's key is never read");
});

test("a chained child inherits the parent's exclusions less its MCP tools' names, which its runner, with no MCP, would refuse (REQ-MCP-OPERATOR-SERVERS)", async () => {
	for (const [parentExcludes, childExcludes] of [
		[["codemode", "mcp__docs__*", "bash"], ["bash"]],
		[["codemode", "read_mcp_resource"], undefined],
		[["bash", "edit"], ["bash", "edit"]],
	]) {
		const fs = makeFakeFs({ files: { "request-1.json": { content: req({ flow: "ok", task: "do it" }) } } });
		const cap = makeCapture();
		const collect = makeCollectChain({ queue: cap.queue, enqueue: cap.enqueue, readFlowGate: makeGate().gate, config: { chainMaxPerJob: 2, chainDepthMax: 1 }, fs });
		const parent = localJob();
		parent.data = { ...parent.data, mcp: ["docs"], excludeTools: parentExcludes };
		await collect({ job: parent, prepared: PREPARED });
		assert.deepEqual(cap.enqueued[0].args.excludeTools, childExcludes, JSON.stringify(parentExcludes));
	}
});

test("a chained child does NOT inherit the parent's run.mcp, and the request file cannot set one (REQ-MCP-OPERATOR-SERVERS)", async () => {
	// The servers are reached with credentials the parent's trigger maps, a grant to that trigger like run.secrets,
	// and the child's task is agent-authored. A child without them connects nothing: the narrowing direction.
	const fs = makeFakeFs({ files: { "request-1.json": { content: req({ flow: "ok", task: "do it", mcp: ["MARKER-server"] }) } } });
	const cap = makeCapture();
	const collect = makeCollectChain({ queue: cap.queue, enqueue: cap.enqueue, readFlowGate: makeGate().gate, config: { chainMaxPerJob: 2, chainDepthMax: 1 }, fs });
	const parent = localJob();
	parent.data = { ...parent.data, mcp: ["docs"] };
	await collect({ job: parent, prepared: PREPARED });
	const { args } = cap.enqueued[0];
	assert.equal(args.mcp, undefined);
	assert.equal(JSON.stringify(args).includes("MARKER-server"), false);
});

test("a chained child inherits both load exclusions whole, off the parent's job data: a child connects no server, and does load extensions (#800)", async () => {
	const fs = makeFakeFs({ files: { "request-1.json": { content: req({ flow: "ok", task: "do it", excludeExtensions: ["MARKER-ext"], excludeExtensionTools: ["MARKER-tool"] }) } } });
	const cap = makeCapture();
	const collect = makeCollectChain({ queue: cap.queue, enqueue: cap.enqueue, readFlowGate: makeGate().gate, config: { chainMaxPerJob: 2, chainDepthMax: 1 }, fs });
	const parent = localJob();
	parent.data = { ...parent.data, excludeExtensions: ["pi-lint", "git-guard"], excludeExtensionTools: ["lint_run", "codemode_extra"] };
	await collect({ job: parent, prepared: PREPARED });
	const { args } = cap.enqueued[0];
	assert.deepEqual(args.excludeExtensions, ["pi-lint", "git-guard"], "dropped, a child loads what the trigger took away");
	assert.deepEqual(args.excludeExtensionTools, ["lint_run", "codemode_extra"], "and it is not filtered as MCP names are");
	assert.equal(JSON.stringify(args).includes("MARKER"), false, "the request file can neither set nor add to them");
	assert.equal(args.parentJobId, parent.id, "which is what keeps the child from being strict");
});

test("a chained child inherits the parent's packages flag off its job data, and the request file cannot set it (#800)", async () => {
	const child = async (parentData) => {
		const fs = makeFakeFs({ files: { "request-1.json": { content: req({ flow: "ok", task: "do it", packages: true }) } } });
		const cap = makeCapture();
		const collect = makeCollectChain({ queue: cap.queue, enqueue: cap.enqueue, readFlowGate: makeGate().gate, config: { chainMaxPerJob: 2, chainDepthMax: 1 }, fs });
		await collect({ job: localJob(parentData), prepared: PREPARED });
		return cap.enqueued[0].args;
	};
	assert.equal((await child({ packages: false })).packages, false, "a request of true does not widen it");
	assert.equal((await child({ packages: true })).packages, true);
	assert.equal((await child({})).packages, undefined, "the request file sets nothing");
});

test("a parent with no excludeTools chains a child whose data carries none either (#291)", async () => {
	const fs = makeFakeFs({ files: { "request-1.json": { content: req({ flow: "ok", task: "do it" }) } } });
	const cap = makeCapture();
	const collect = makeCollectChain({ queue: cap.queue, enqueue: cap.enqueue, readFlowGate: makeGate().gate, config: { chainMaxPerJob: 2, chainDepthMax: 1 }, fs });
	await collect({ job: localJob(), prepared: PREPARED });
	assert.equal(cap.enqueued[0].args.excludeTools, undefined, "byte-identical to a pre-issue chain");
	assert.equal(cap.enqueued[0].args.excludeExtensions, undefined);
	assert.equal(cap.enqueued[0].args.excludeExtensionTools, undefined);
});

test("a chained child takes its parent's own turns where they are a number, and never the word that lifted them (#1456)", async () => {
	const child = async (data) => {
		const cap = makeCapture();
		const fs = makeFakeFs({ files: { "request-1.json": { content: req({ flow: "ok", task: "do it", maxTurns: 999 }) } } });
		const parent = localJob();
		parent.data = { ...parent.data, ...data };
		await makeCollectChain({ queue: cap.queue, enqueue: cap.enqueue, readFlowGate: makeGate().gate, config: { chainMaxPerJob: 2, chainDepthMax: 1 }, fs })({ job: parent, prepared: PREPARED });
		return cap.enqueued[0].args;
	};
	const under = (args, maxTurns) => effectiveJobOf({ kind: "local", ...args }, { provider: "p", model: "m", maxTurns, maxCostUsd: null }).maxTurns;
	const five = await child({ maxTurns: 5 });
	assert.deepEqual([five.maxTurns, under(five, "none"), under(five, 40)], [5, 5, 5], "a trigger of 5 turns chained a child of the deployment's, and of none where that is lifted");
	const lifted = await child({ maxTurns: "none", maxCostUsd: "none" });
	assert.equal(lifted.maxTurns, undefined);
	assert.deepEqual([under(lifted, "none"), under(lifted, 40)], [30, 40], "an agent wrote the child's task, so it keeps a number");
	assert.equal(lifted.maxCostUsd, "none", "its dollar cap is its parent's, the lifted one too: the pool it draws from is the same");
	const plain = await child({});
	assert.deepEqual([plain.maxTurns, under(plain, "none")], [undefined, 30]);
});

test("a chained child inherits the PARENT'S provider, model, models and maxCostUsd, never the request file's (#502)", async () => {
	// Once a model is policy, a child on the deployment default escapes it: a listed parent would chain an
	// unlisted child. The request file is agent-authored, so each key in it must be inert, whether it would
	// switch the child's model, widen its list, or lift its cost cap.
	const fs = makeFakeFs({ files: { "request-1.json": { content: req({ flow: "ok", task: "do it", provider: "MARKER-p", model: "MARKER-m", models: ["MARKER/x"], fallbackModels: ["MARKER/fallback"], auxiliaryModels: ["MARKER/auxiliary"], maxCostUsd: 999 }) } } });
	const cap = makeCapture();
	const collect = makeCollectChain({ queue: cap.queue, enqueue: cap.enqueue, readFlowGate: makeGate().gate, config: { chainMaxPerJob: 2, chainDepthMax: 1 }, fs });

	const parent = localJob();
	parent.data = { ...parent.data, provider: "openai", model: "qwen2.5:0.5b", models: ["openai/qwen2.5:0.5b"], fallbackModels: ["openai/qwen2.5:0.5b"], auxiliaryModels: ["openai/qwen2.5:0.5b"], maxCostUsd: 0.5 };
	await collect({ job: parent, prepared: PREPARED });

	const { args } = cap.enqueued[0];
	assert.equal(args.provider, "openai");
	assert.equal(args.model, "qwen2.5:0.5b");
	assert.deepEqual(args.models, ["openai/qwen2.5:0.5b"], "the parent's list follows the child");
	assert.deepEqual(args.auxiliaryModels, ["openai/qwen2.5:0.5b"], "the parent auxiliary grant follows the child, never the request grant");
	assert.equal(args.maxCostUsd, 0.5);
	assert.deepEqual(args.fallbackModels, ["openai/qwen2.5:0.5b"]);
	assert.equal(JSON.stringify(args).includes("MARKER"), false, "the request file's model keys are never read");
	assert.equal(args.jobId, chainedJobId({ parentJobId: parent.id, flow: "ok", task: "do it" }), "the child's identity is unchanged by the inheritance");
});

test("a chained child inherits the PARENT'S subscription allowance, never the request file's, and a parent with none chains none (#1008)", async () => {
	// The request file is agent-authored: an allowance it names must be inert, or an agent could lift its child's limit.
	const fs = makeFakeFs({ files: { "request-1.json": { content: req({ flow: "ok", task: "do it", maxSubscriptionUsd: 999 }) } } });
	const cap = makeCapture();
	const collect = makeCollectChain({ queue: cap.queue, enqueue: cap.enqueue, readFlowGate: makeGate().gate, config: { chainMaxPerJob: 2, chainDepthMax: 1 }, fs });
	const parent = localJob();
	parent.data = { ...parent.data, maxSubscriptionUsd: "12.50" };
	await collect({ job: parent, prepared: PREPARED });
	assert.equal(cap.enqueued[0].args.maxSubscriptionUsd, "12.50", "the parent's allowance follows the child");
	const none = makeCapture();
	await makeCollectChain({ queue: none.queue, enqueue: none.enqueue, readFlowGate: makeGate().gate, config: { chainMaxPerJob: 2, chainDepthMax: 1 }, fs })({ job: localJob(), prepared: PREPARED });
	assert.equal(none.enqueued[0].args.maxSubscriptionUsd, undefined, "byte-identical to a pre-issue chain, whatever the request file says");
});

test("a chained child inherits the PARENT'S thinking level with its model, never the request file's, and none from a managed fork (#1409)", async () => {
	// The request file is agent-authored: a level it names must be inert, or an agent could raise its child's thinking.
	const fs = makeFakeFs({ files: { "request-1.json": { content: req({ flow: "ok", task: "do it", thinkingLevel: "max" }) } } });
	const collectWith = async (data) => {
		const cap = makeCapture();
		const parent = localJob();
		parent.data = { ...parent.data, ...data };
		await makeCollectChain({ queue: cap.queue, enqueue: cap.enqueue, readFlowGate: makeGate().gate, config: { chainMaxPerJob: 2, chainDepthMax: 1 }, fs })({ job: parent, prepared: PREPARED });
		return cap.enqueued[0].args;
	};
	assert.equal((await collectWith({ thinkingLevel: "xhigh" })).thinkingLevel, "xhigh", "the parent's level follows the child, as its model does");
	assert.equal(Object.hasOwn(await collectWith({}), "thinkingLevel"), false, "byte-identical to a pre-issue chain, whatever the request file says");
	// Issue #1321: and the labels its machine must hold, as its venue does.
	assert.deepEqual((await collectWith({ requires: ["gpu"] })).requires, ["gpu"], "the parent's labels follow the child");
	assert.equal(Object.hasOwn(await collectWith({}), "requires"), false);
	// Issue #1778: and what keeps the parent with pi, off its data or what its pickup read, never the request file's.
	assert.deepEqual([(await collectWith({ agent: "pi" })).agent, Object.hasOwn(await collectWith({}), "agent")], ["pi", false]);
	assert.equal((await collectWith({ agent: "antigravity" })).agent, "antigravity", "a task that follows keeps the model and the agent of the one that made it (#1843)");
	const kept = makeCapture();
	await makeCollectChain({ queue: kept.queue, enqueue: kept.enqueue, readFlowGate: makeGate().gate, config: { chainMaxPerJob: 2, chainDepthMax: 1 }, fs })({ job: localJob(), prepared: PREPARED, parentAgent: "pi" });
	assert.equal(kept.enqueued[0].args.agent, "pi");
	// A fork's level was a person's choice for one frozen model: a child is another job, and takes none.
	assert.equal(Object.hasOwn(await collectWith({ thinkingLevel: "high", fork: { id: "b".repeat(32) } }), "thinkingLevel"), false);
	// A parent queued before its trigger set a level ran at the level its pickup read; its stored data has none, so the
	// processor hands the collector the level it ran with, and the child runs at it too.
	const cap = makeCapture();
	await makeCollectChain({ queue: cap.queue, enqueue: cap.enqueue, readFlowGate: makeGate().gate, config: { chainMaxPerJob: 2, chainDepthMax: 1 }, fs })({ job: localJob(), prepared: PREPARED, parentThinkingLevel: "xhigh" });
	assert.equal(cap.enqueued[0].args.thinkingLevel, "xhigh");
});

test("a chained child says which logins a person chose for its parent, from the worker and never from the request file (#1605)", async () => {
	const fs = makeFakeFs({ files: { "request-1.json": { content: req({ flow: "ok", task: "do it", loginsAsked: { openai: "mine" }, logins: { openai: "mine" } }) } } });
	const collectWith = async (parentLogins) => {
		const cap = makeCapture();
		await makeCollectChain({ queue: cap.queue, enqueue: cap.enqueue, readFlowGate: makeGate().gate, config: { chainMaxPerJob: 2, chainDepthMax: 1 }, fs })({ job: localJob(), prepared: PREPARED, ...(parentLogins && { parentLogins }) });
		return cap.enqueued[0].args;
	};
	assert.deepEqual((await collectWith({ openai: "gpt-b" })).loginsAsked, { openai: "gpt-b" });
	const none = await collectWith();
	assert.deepEqual([Object.hasOwn(none, "loginsAsked"), Object.hasOwn(none, "logins")], [false, false]);
});

test("a parent whose trigger named no model chains a child with none either, so it resolves the default at its own start (#502)", async () => {
	const fs = makeFakeFs({ files: { "request-1.json": { content: req({ flow: "ok", task: "do it", model: "MARKER-m", models: ["MARKER/x"] }) } } });
	const cap = makeCapture();
	const collect = makeCollectChain({ queue: cap.queue, enqueue: cap.enqueue, readFlowGate: makeGate().gate, config: { chainMaxPerJob: 2, chainDepthMax: 1 }, fs });
	await collect({ job: localJob(), prepared: PREPARED });
	const { args } = cap.enqueued[0];
	for (const k of ["provider", "model", "models", "fallbackModels", "auxiliaryModels", "maxCostUsd"]) assert.equal(args[k], undefined, `${k}: byte-identical to a pre-issue chain`);
});

test("a chained child of a portfolio job does not inherit run.portfolio, from the parent or from the request file (#505)", async () => {
	// Budget authority was granted to one reviewed cron trigger. A child is an agent's request, so a child carrying
	// the flag would be a second plan writer the agent chose. Asserted at the enqueue seam AND through the real
	// enqueue onto a fake queue, so neither the collector's reads nor the job builder can carry it.
	const fs = makeFakeFs({ files: { "request-1.json": { content: req({ flow: "ok", task: "do it", portfolio: true }) } } });
	const cap = makeCapture();
	const collect = makeCollectChain({ queue: cap.queue, enqueue: cap.enqueue, readFlowGate: makeGate().gate, config: { chainMaxPerJob: 2, chainDepthMax: 1 }, fs });
	const parent = localJob();
	parent.data = { ...parent.data, portfolio: true, trigger: { id: "pm-weekly", pattern: "0 6 * * 1" } };
	await collect({ job: parent, prepared: PREPARED });
	const { args } = cap.enqueued[0];
	assert.equal("portfolio" in args, false, "the parent's flag must not follow the child");
	assert.equal("trigger" in args, false, "nor the trigger that would let a live-file check confirm it");

	const added = [];
	const queue = { add: async (_name, data, opts) => (added.push(data), { id: opts.jobId }) };
	const real = makeCollectChain({ queue, readFlowGate: makeGate().gate, config: { chainMaxPerJob: 2, chainDepthMax: 1 }, fs: makeFakeFs({ files: { "request-1.json": { content: req({ flow: "ok", task: "do it", portfolio: true }) } } }) });
	await real({ job: parent, prepared: PREPARED });
	assert.equal(added.length, 1);
	assert.equal("portfolio" in added[0], false);
});


test("random outbox children inherit only the parent's reviewed pool, with their own logical generation", async () => {
	const policy = { strategy: "random", candidates: ["openai/gpt-5.4"] };
	const fs = makeFakeFs({ files: { "request-1.json": { content: req({ flow: "ok", task: "do it", modelSelection: { strategy: "random", candidates: ["MARKER/agent"] }, modelSelectionGeneration: "MARKER" }) } } });
	const cap = makeCapture();
	const collect = makeCollectChain({ queue: cap.queue, enqueue: cap.enqueue, readFlowGate: makeGate().gate, config: { chainMaxPerJob: 2, chainDepthMax: 1 }, fs });
	const parent = localJob();
	parent.data = { ...parent.data, modelSelection: policy, models: policy.candidates, modelSelectionGeneration: "parent-generation" };
	await collect({ job: parent, prepared: PREPARED });
	const { args } = cap.enqueued[0];
	assert.deepEqual(args.modelSelection, policy);
	assert.deepEqual(args.models, policy.candidates);
	assert.equal("modelSelectionGeneration" in args, false, "the queue builder mints the child generation");
	assert.equal(JSON.stringify(args).includes("MARKER"), false);
});

test("a flow asked for over a repository that holds something else than its commit says is refused by that, beside a gate that is closed", async () => {
	for (const [answer, reason] of [[{ gate: "deny" }, "chain-gate-deny"], [{ gate: "deny", altered: true }, "chain-repository-altered"]]) {
		const said = [];
		const queued = [];
		const fs = { readdirSync: () => ["request-1.json"], statSync: () => ({ size: 40 }), lstatSync: () => ({ isFile: () => true }), readFileSync: () => JSON.stringify({ flow: "deploy", task: "go" }) };
		const collect = makeCollectChain({ queue: {}, enqueue: async (...args) => queued.push(args), readFlowGate: async () => answer, config: { chainDepthMax: 3, chainMaxPerJob: 3 }, log: (event) => said.push(event), fs });
		await collect({ job: { id: "local-1", data: { kind: "local", folder: "/srv/repo" } }, prepared: { jobDir: "/j", workspace: "/srv/repo", sha: "a".repeat(40) } });
		assert.deepEqual([queued.length, said], [0, [reason]]);
	}
});
