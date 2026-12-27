/**
 * Offline proof of the `modelRelay` capability (issue #1311), over the runner itself: `run-job.mjs`, as the worker starts it, with a
 * job's token under the provider's key variable and the relay's address beside it. A runner that does not know the address would send
 * the token to the provider, which refuses it, so the claim is that every model call of a whole job arrives at the relay, with the
 * token, on the provider's own path, and marked as pi's.
 *
 * No network, no provider and no key: the stand-in relay is on this machine's own loopback, and the mounts live under `root`
 * (remap-roots.mjs). Run directly, as the image's conformance script does, this runs the job in the image's own runner.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const TOKEN = `pdr_${"s".repeat(43)}`;
const MODEL = "claude-opus-4-5-20251101";
const ANSWER = [
	{ type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: MODEL, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } },
	{ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
	{ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "done" } },
	{ type: "content_block_stop", index: 0 },
	{ type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 5 } },
	{ type: "message_stop" },
].map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join("");

export async function verifyModelRelay(root, { ownProcesses = false, timeoutMs = 60_000 } = {}) {
	for (const dir of ["job/pi/skills", "workspace", "session", "outbox", "opt/pi-dispatch", "home", "tmp"]) mkdirSync(join(root, dir), { recursive: true });
	writeFileSync(join(root, "job", "prompt.md"), "Say done.");
	writeFileSync(join(root, "opt", "pi-dispatch", "HARD_RULES.md"), "GUARDRAILS\n");
	for (const name of ["OUTBOX_PROTOCOL.md", "PORTFOLIO_PROTOCOL.md", "ARTIFACTS_PROTOCOL.md"]) writeFileSync(join(root, "opt", "pi-dispatch", name), `## ${name}\n`);
	writeFileSync(join(root, "session", "current.jsonl"), "");
	const seen = [];
	const relay = createServer((req, res) => {
		req.resume();
		req.on("end", () => {
			seen.push({ method: req.method, path: req.url.split("?")[0], key: req.headers["x-api-key"], mark: req.headers["x-pi-dispatch-model-call"] });
			res.writeHead(200, { "content-type": "text/event-stream" });
			res.end(ANSWER);
		});
	});
	await new Promise((resolve) => relay.listen(0, "127.0.0.1", resolve));
	const here = (name) => fileURLToPath(new URL(name, import.meta.url));
	try {
		const child = spawn(process.execPath, [`--import=${here("./remap-roots.mjs")}`, here("../../run-job.mjs")], {
			env: {
				PATH: process.env.PATH,
				HOME: join(root, "home"),
				TMPDIR: join(root, "tmp"),
				PI_DISPATCH_TEST_ROOT: root,
				PI_JOB_ID: "pi-job-model-relay",
				PI_PROVIDER: "anthropic",
				PI_MODEL: MODEL,
				PI_MAX_TURNS: "4",
				PI_OFFLINE: "1",
				PI_SESSION_FILE: "/session/current.jsonl",
				ANTHROPIC_API_KEY: TOKEN,
				PI_JOB_MODEL_RELAY: JSON.stringify({ url: `http://127.0.0.1:${relay.address().port}`, providers: ["anthropic"] }),
				...(ownProcesses ? { PI_DISPATCH_TEST_OWN_PROC: "1" } : {}),
			},
			cwd: join(root, "workspace"),
			stdio: ["ignore", "pipe", "pipe"],
		});
		let said = "";
		child.stdout.on("data", (chunk) => (said += chunk));
		child.stderr.on("data", (chunk) => (said += chunk));
		const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
		const code = await new Promise((resolve) => child.on("close", resolve));
		clearTimeout(timer);
		assert.equal(code, 0, `the job ran to its end: ${said.slice(-2000)}`);
		assert.deepEqual(seen, [{ method: "POST", path: "/anthropic/v1/messages", key: TOKEN, mark: "1" }], "its one call went to the relay, with the job's token");
		assert.ok(!said.includes(TOKEN), "and the job printed no token");
	} finally {
		relay.closeAllConnections();
		await new Promise((resolve) => relay.close(resolve));
	}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const root = mkdtempSync(join(tmpdir(), "pi-model-relay-"));
	try {
		await verifyModelRelay(root);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
	console.log("model relay capability holds");
}
