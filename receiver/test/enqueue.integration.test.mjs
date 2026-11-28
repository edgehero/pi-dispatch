import assert from "node:assert/strict";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { makeReceiver } from "../src/receiver.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Integration against a real Valkey: the receiver's verify->filter->enqueue path must land a real job
// in Valkey under its exact-per-delivery GUID jobId (REQ-DEDUP-BY-DELIVERY-GUID). The fake-queue tests
// in receiver.test.mjs prove the routing; this proves the wire -- a real BullMQ add against a real
// Redis-protocol server, so a regression in the shared enqueue contract cannot pass unnoticed.
//
// Runs when VALKEY_TEST_URL is set (CI provides a service). PI_DISPATCH_REQUIRE_RECEIVER_TESTS=1 turns
// a skip into a hard failure: a skipped assertion is an UNVERIFIED assertion, so where the flag is set
// a missing Valkey is a red build, never a silent green.
const url = process.env.VALKEY_TEST_URL;
const required = process.env.PI_DISPATCH_REQUIRE_RECEIVER_TESTS === "1";
if (!url && required) {
	throw new Error("receiver enqueue integration test is REQUIRED here (PI_DISPATCH_REQUIRE_RECEIVER_TESTS=1) but VALKEY_TEST_URL is not set");
}
const skip = url ? false : "VALKEY_TEST_URL not set; receiver enqueue integration test skipped (CI sets it)";

const SECRET = "test-webhook-secret";
const SELF_ID = 999;

/**
 * Rules are grouped PER FORGE at load (receiver/src/config.mjs), so the github gate reads
 * `cfg.triggers.github`; `knownFlows` stays above the groups as the whole file's flow vocabulary.
 * The fixture stays flat and is wrapped here, so regrouping never edits an assertion.
 */
function forgeTriggers({ knownFlows, ...group }) {
	return { github: group, knownFlows };
}

// `servesGithub: true` is what mounts `/` (issue #99); this is a github-serving deployment, so it says so.
const cfg = {
	webhookSecret: SECRET,
	servesGithub: true,
	triggers: forgeTriggers({
		label: [{ index: 0, predicate: { any: ["pi:frontend"] }, flow: "frontend-fix" }],
		comment: { index: 1, phrase: "@pi", defaultFlow: null },
		pullRequest: [],
		knownFlows: new Set(["frontend-fix"]),
	}),
};

/** GitHub's `X-Hub-Signature-256` shape, computed the same way GitHub computes it. */
function sign(secret, raw) {
	return "sha256=" + crypto.createHmac("sha256", secret).update(raw).digest("hex");
}

/** EventEmitter-backed request mock: real streams are EventEmitters, so `on`/`emit` come for free. */
function mockReq({ method = "POST", headers = {} } = {}) {
	const req = new EventEmitter();
	req.method = method;
	req.headers = headers;
	req.destroyed = false;
	req.destroy = () => {
		req.destroyed = true;
	};
	return req;
}

/** Plain object response mock recording writeHead/statusCode/end -- no real socket. */
function mockRes() {
	return {
		statusCode: 0,
		headersSent: false,
		body: undefined,
		writeHead(status, headers) {
			this.statusCode = status;
			this.headers = headers;
			this.headersSent = true;
			return this;
		},
		end(body) {
			this.body = body;
			this.ended = true;
			return this;
		},
	};
}

/** Drive a handler: attach synchronously, then feed the raw bytes and await completion. */
async function drive(handler, req, res, raw) {
	const done = handler(req, res);
	if (raw !== undefined) {
		req.emit("data", Buffer.from(raw, "utf8"));
		req.emit("end");
	}
	await done;
}

test("verify->filter->enqueue lands a github job in a real Valkey under the GUID jobId", { skip }, async () => {
	const { Queue } = await import("bullmq");
	const { parseConnection } = await import("@edgehero/pi-dispatch/connection");

	// A uniquely-named queue per run so parallel/repeated Valkey tests cannot see each other's jobs.
	// `parseConnection` returns connection OPTIONS (not a shared ioredis instance), so this Queue owns
	// the client it builds from them and `queue.close()` closes it -- no separate connection to quit.
	const connection = parseConnection(url);
	const queue = new Queue(`recv-it-${crypto.randomUUID()}`, { connection });
	try {
		await queue.obliterate({ force: true }).catch(() => {});

		const delivery = crypto.randomUUID();
		const payload = {
			action: "labeled",
			sender: { id: 1 },
			repository: { full_name: "octo/repo" },
			issue: { number: 42, title: "T", body: "B", labels: [{ name: "pi:frontend" }] },
		};
		const raw = JSON.stringify(payload);

		const handler = makeReceiver({ queue, selfId: SELF_ID, cfg, log: () => {} });
		const req = mockReq({
			headers: {
				"content-type": "application/json",
				"x-hub-signature-256": sign(SECRET, raw),
				"x-github-event": "issues",
				"x-github-delivery": delivery,
			},
		});
		const res = mockRes();
		await drive(handler, req, res, raw);

		assert.equal(res.statusCode, 202);

		// The job is really in Valkey, under the exact-per-delivery GUID jobId, with the github shape.
		const job = await queue.getJob("gh-" + delivery);
		assert.ok(job, "the enqueued job must be readable back from Valkey under gh-<delivery>");
		assert.equal(job.id, "gh-" + delivery);
		assert.equal(job.data.kind, "github");
		assert.equal(job.data.flow, "frontend-fix");
	} finally {
		await queue.obliterate({ force: true }).catch(() => {});
		await queue.close();
	}
});

test("a post-queue identity refusal EXITS, code intact: the queue's live connection is released (issue #318)", { skip }, async () => {
	// Measured before the fix, against a live Valkey: a gitlab 401 assigned process.exitCode = 2 and
	// the process stayed alive indefinitely -- the queue's client held the loop, so under Type=simple
	// the unit read "active (running)" and RestartPreventExitStatus=2 was never consulted. And the
	// first fix attempt crashed instead of exiting: close() on a still-connecting client makes BullMQ
	// re-emit the aborted init as an unlistened 'error' event, an uncaught exception whose exit 1
	// stomped the 2. Only a REAL BullMQ against a real Valkey can regress either half -- the fake
	// queues in start.test.mjs cannot -- which is why this pin lives in the integration file.
	const { createServer } = await import("node:http");
	const { writeFileSync } = await import("node:fs");
	const { join } = await import("node:path");
	const { spawn } = await import("node:child_process");
	const { fileURLToPath } = await import("node:url");

	const gl = createServer((req, res) => {
		res.writeHead(401, { "content-type": "application/json" });
		res.end("{}");
	});
	await new Promise((resolve) => gl.listen(0, "127.0.0.1", resolve));
	try {
		const dir = tempDir("postqueue-exit-");
		const triggers = join(dir, "triggers.json");
		writeFileSync(triggers, JSON.stringify({ triggers: [{ on: { type: "label", any: ["pi:x"] }, run: { kind: "gitlab", flow: "f" } }] }));
		// Async spawn, NOT spawnSync: spawnSync blocks this process's event loop, and the 401 server
		// above lives in this process -- a blocked loop can never answer, so the child's identity call
		// fuses out as transient and retries until the harness reaps it, proving only that the harness
		// wedged itself (measured; the first draft of this test did exactly that).
		const child = spawn(process.execPath, [fileURLToPath(new URL("../src/start.mjs", import.meta.url))], {
			env: {
				PATH: process.env.PATH,
				PI_TRIGGERS_FILE: triggers,
				GITLAB_WEBHOOK_MODE: "token",
				GITLAB_WEBHOOK_SECRET: "s",
				GITLAB_TOKEN: "glpat-x",
				GITLAB_URL: `http://127.0.0.1:${gl.address().port}`,
				VALKEY_URL: url,
			},
			stdio: ["ignore", "pipe", "pipe"],
		});
		let stderr = "";
		child.stderr.on("data", (d) => (stderr += d));
		// The 15s reaper was re-measured under issue #373's survey and stays: this exit took 0.2-0.3s idle and
		// 2.2s at worst with two suites and test-count-check running beside it, and 6x that still fits. It
		// happens to EQUAL `IDENTITY_ATTEMPT_TIMEOUT_MS + IDENTITY_RETRY_DELAY_MS` (10s + 5s), and that is a
		// coincidence rather than a derivation, said here because the next reader will otherwise take the
		// equality for one: this path takes no retry at all, since the 401 is determinate and rethrown in the
		// same tick. Deriving it from that sum would therefore land on the same 15s by accident rather than by
		// argument, which is the only reason the distinction is worth a line.
		let reaper = null;
		const r = await Promise.race([
			new Promise((resolve) => child.on("exit", (status, signal) => resolve({ status, signal }))),
			new Promise((resolve) => {
				reaper = setTimeout(() => {
					child.kill("SIGKILL");
					resolve({ status: null, signal: "harness-timeout" });
				}, 15_000);
			}),
		]);
		clearTimeout(reaper);
		assert.equal(r.signal, null, `the boot must EXIT on its own, never be reaped (stderr tail: ${stderr.slice(-300)})`);
		assert.equal(r.status, 2, "the determinate refusal's exit code must actually REACH the supervisor");
		const failLine = stderr.split("\n").filter((l) => l.includes("receiver_start_failed")).at(-1);
		const line = JSON.parse(failLine);
		assert.equal(line.event, "receiver_start_failed");
		assert.match(line.reason, /401/);
	} finally {
		gl.close();
	}
});

test("a re-label inside the semantic window answers 202 deduplicated on a REAL Valkey, with the swallow in the log (issue #289)", { skip }, async () => {
	const { Queue } = await import("bullmq");
	const { parseConnection } = await import("@edgehero/pi-dispatch/connection");
	const connection = parseConnection(url);
	const queue = new Queue(`recv-it-${crypto.randomUUID()}`, { connection });
	try {
		await queue.obliterate({ force: true }).catch(() => {});
		const payload = {
			action: "labeled",
			sender: { id: 1 },
			repository: { full_name: "octo/repo" },
			issue: { number: 42, title: "T", body: "B", labels: [{ name: "pi:frontend" }] },
		};
		const raw = JSON.stringify(payload);
		const logs = [];
		const handler = makeReceiver({ queue, selfId: SELF_ID, cfg, log: (l) => logs.push(l) });
		const post = async (delivery) => {
			const req = mockReq({
				headers: {
					"content-type": "application/json",
					"x-hub-signature-256": sign(SECRET, raw),
					"x-github-event": "issues",
					"x-github-delivery": delivery,
				},
			});
			const res = mockRes();
			await drive(handler, req, res, raw);
			return res;
		};

		const d1 = crypto.randomUUID();
		const d2 = crypto.randomUUID(); // a DISTINCT GUID on the same repo#issue:flow, inside the 10m window
		const first = await post(d1);
		const second = await post(d2);

		assert.equal(first.statusCode, 202);
		assert.deepEqual(JSON.parse(first.body), { status: "queued" });
		assert.equal(second.statusCode, 202, "still 2xx -- a non-2xx would record a handled delivery as failed, and Azure would resend it");
		assert.deepEqual(JSON.parse(second.body), { status: "deduplicated" }, "the re-label created nothing, and the wire now says so");
		const dedup = logs.filter((l) => l.event === "deduplicated");
		assert.equal(dedup.length, 1);
		assert.equal(dedup[0].jobId, "gh-" + d2, "the swallowed delivery's computed id");
		assert.equal(dedup[0].survivingJobId, "gh-" + d1, "the surviving job's id -- the acceptance clause, against real bullmq");
		const counts = await queue.getJobCounts("waiting");
		assert.equal(counts.waiting, 1, "one job for one intent");
	} finally {
		await queue.obliterate({ force: true }).catch(() => {});
		await queue.close();
	}
});

for (const reason of ["secret-bundle-trigger-changed", "operator-cancel"]) {
	test(`a new webhook label after ${reason} repairs the old window, while its GUID replay stays the old job (#899)`, { skip }, async () => {
		const { Queue, Worker } = await import("bullmq");
		const { parseConnection } = await import("@edgehero/pi-dispatch/connection");
		const connection = parseConnection(url);
		const queue = new Queue(`recv-policy-${crypto.randomUUID()}`, { connection });
		const worker = new Worker(queue.name, null, { connection, autorun: false });
		try {
			const raw = JSON.stringify({ action: "labeled", sender: { id: 1 }, repository: { full_name: "octo/repo" }, issue: { number: 42, title: "T", body: "B", labels: [{ name: "pi:frontend" }] } });
			const logs = [];
			const handler = makeReceiver({ queue, selfId: SELF_ID, cfg, now: Date.now, log: (line) => logs.push(line) });
			const post = async (delivery, target = handler) => {
				const req = mockReq({ headers: { "content-type": "application/json", "x-hub-signature-256": sign(SECRET, raw), "x-github-event": "issues", "x-github-delivery": delivery } });
				const res = mockRes();
				await drive(target, req, res, raw);
				return { code: res.statusCode, body: JSON.parse(res.body) };
			};
			const original = crypto.randomUUID();
			assert.deepEqual(await post(original), { code: 202, body: { status: "queued" } });
			const active = await worker.getNextJob("original-token", { block: false });
			assert.equal(active.id, `gh-${original}`);
			// An old worker (or a failed cleanup) writes the terminal policy result but leaves BullMQ's timed key.
			await active.moveToCompleted({ outcome: "policy", reason, budgetReserved: reason === "operator-cancel" }, "original-token", false);
			assert.equal(await queue.getDeduplicationJobId(active.deduplicationId), active.id);
			assert.deepEqual(await post(original), { code: 202, body: { status: "queued" } });
			assert.deepEqual(await queue.getJobCounts("completed", "waiting"), { completed: 1, waiting: 0, paused: 0 }, "the retained GUID is never revived");
			logs.length = 0;
			const corrected = crypto.randomUUID();
			const duplicate = crypto.randomUUID();
			if (reason === "secret-bundle-trigger-changed") {
				const faultedQueue = { name: queue.name, toKey: queue.toKey.bind(queue), add: queue.add.bind(queue), client: Promise.resolve({ eval: async () => { throw new Error("semantic-read-unavailable"); } }) };
				const unavailable = makeReceiver({ queue: faultedQueue, selfId: SELF_ID, cfg, now: Date.now, log: (line) => logs.push(line) });
				assert.deepEqual(await post(corrected, unavailable), { code: 503, body: { error: "enqueue-failed" } });
				assert.deepEqual(logs.filter((line) => ["enqueued", "deduplicated", "enqueue_failed"].includes(line.event)), [{ event: "enqueue_failed", delivery: corrected, reason: "semantic-read-unavailable" }], "an unreadable survivor is never reported as handled");
				assert.equal(await queue.getJob(`gh-${corrected}`), undefined);
			}
			assert.deepEqual(await post(corrected), { code: 202, body: { status: "queued" } });
			assert.deepEqual(await post(duplicate), { code: 202, body: { status: "deduplicated" } });
			assert.deepEqual(logs.filter((line) => line.event === "enqueued").map((line) => [line.delivery, line.replicas]), [[corrected, 1]], "a repaired delivery is reported as queued exactly once");
			assert.deepEqual(logs.filter((line) => line.event === "deduplicated").map((line) => [line.delivery, line.survivingJobId]), [[duplicate, `gh-${corrected}`]], "the next duplicate names the replacement, never the refused job");
			const replacement = await worker.getNextJob("replacement-token", { block: false });
			assert.equal(replacement.id, `gh-${corrected}`, "the corrected event is executable inside the original window");
			await replacement.moveToCompleted({ outcome: "completed" }, "replacement-token", false);
		} finally {
			await worker.close();
			await queue.obliterate({ force: true }).catch(() => {});
			await queue.close();
		}
	});
}

test("dated requests in a real Valkey (issue #1126): a dated and an undated one never join, one date joins, a new date does not", { skip }, async () => {
	const { Queue } = await import("bullmq");
	const { parseConnection } = await import("@edgehero/pi-dispatch/connection");
	const queue = new Queue(`recv-it-${crypto.randomUUID()}`, { connection: parseConnection(url) });
	const send = async (labels) => {
		const raw = JSON.stringify({ action: "labeled", sender: { id: 1 }, repository: { full_name: "octo/repo" }, issue: { number: 42, title: "T", body: "B", labels: labels.map((name) => ({ name })) } });
		const req = mockReq({ headers: { "content-type": "application/json", "x-hub-signature-256": sign(SECRET, raw), "x-github-event": "issues", "x-github-delivery": crypto.randomUUID() } });
		const res = mockRes();
		await drive(makeReceiver({ queue, selfId: SELF_ID, cfg, log: () => {} }), req, res, raw);
		return { status: res.statusCode, body: JSON.parse(res.body ?? "{}") };
	};
	try {
		await queue.obliterate({ force: true }).catch(() => {});
		assert.deepEqual(await send(["pi:frontend"]), { status: 202, body: { status: "queued" } }, "an undated request");
		assert.deepEqual(await send(["pi:frontend", "pi:after:2026-12-01"]), { status: 202, body: { status: "queued" } }, "a dated one never joins the undated window");
		assert.deepEqual(await send(["pi:frontend", "pi:after:2026-12-01"]), { status: 202, body: { status: "deduplicated" } }, "two deliveries of one date join");
		assert.deepEqual(await send(["pi:frontend", "pi:after:2026-12-02"]), { status: 202, body: { status: "queued" } }, "a changed date passes the window");
		assert.deepEqual(await send(["pi:frontend", "pi:after:nope"]), { status: 202, body: { status: "queued" } }, "an invalid date has a window of its own");
		const jobs = await queue.getJobs(["waiting", "delayed", "prioritized"]);
		assert.deepEqual(jobs.map((j) => j.data.deferredStart?.at ?? (j.data.deferredStart ? "invalid" : "none")).sort(), [Date.UTC(2026, 11, 1), Date.UTC(2026, 11, 2), "invalid", "none"].sort());
	} finally {
		await queue.obliterate({ force: true }).catch(() => {});
		await queue.close();
	}
});
