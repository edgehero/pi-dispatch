import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { BACKENDS, OPENSHELL_BACKEND } from "../src/backends.mjs";
import { READ_BACK_BY_A_LIVE_PROBE, runBackendConformance } from "../src/backend-conformance.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { makeContainerActivity } from "../src/container-activity.mjs";
import { transcriptRecord } from "../../image/runner/src/transcript-mirror.mjs";

/**
 * Issue #683: the `openshell` bundle, driven against a fake `openshell` CLI. Two seams, because the adapter has two
 * kinds of call: the bounded steps (`exec`: create, policy read-back, upload, download, delete, list, status) and the
 * one long-lived child (`spawnFn`: the `sandbox exec` the run waits on, through the real `makeRunContainer`). Every
 * answer below is the shape the issue #683 lab measured on OpenShell 0.1.4.
 */

let mod;
let importError;
try {
	mod = await import("../src/backend-openshell.mjs");
} catch (error) {
	importError = error;
}
if (!mod && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error(`backend-openshell could not import.\n${importError}`);
const skip = mod ? false : `backend-openshell could not import (${importError?.message ?? "unknown"}); CI runs this`;

/** A fake CLI: `calls` records every step and spawn; `answers` override a step by its first two args. */
function fakeOpenshell({ phase = "Ready", policyBack = null, sandboxes = [], failDownload = false, failCreate = false, globalPolicy = false, status = { status: "connected", server: "https://127.0.0.1:17670", version: "0.1.4" } } = {}) {
	const state = { calls: [], exit: 0, abort: null, stdin: [], written: {} };
	const reject = (message, stderr = "") => Promise.reject(Object.assign(new Error(message), { code: 1, stdout: "", stderr }));
	const exec = async (bin, args, opts = {}) => {
		if (bin === "docker" || bin === "podman") {
			state.engine = [bin, ...args];
			return { stdout: `sha256:${"a".repeat(64)}|/opt/pi-dispatch/runner-node,/usr/local/bin/node\n`, stderr: "" };
		}
		state.calls.push([bin, ...args]);
		const rest = args[0] === "--gateway" ? args.slice(2) : args;
		const [a, b] = rest;
		if (a === "status") return { stdout: JSON.stringify(status), stderr: "" };
		if (a === "policy" && rest.includes("--global")) return globalPolicy ? { stdout: JSON.stringify({ policy: {} }), stderr: "" } : reject("no global", "Error:   × code: 'Some requested entity was not found', message: \"no global policy\n  │ revision found\"");
		if (a === "provider" && b === "profile") {
			if (rest[2] === "import") {
				(state.profileFilesSeen ??= []).push(rest[rest.indexOf("-f") + 1]);
				if (state.failImport) return reject("import failed");
				state.written.profile = JSON.parse(readFileSync(rest[rest.indexOf("-f") + 1], "utf8"));
				(state.written.profiles ??= []).push(state.written.profile);
			}
			// Issue #704 part 3, review round 1 (L4): every page of the catalog as one array, the reaper's profile sweep.
			if (rest[2] === "list") return { stdout: JSON.stringify(state.profiles ?? []), stderr: "" };
			return { stdout: "", stderr: "" };
		}
		if (a === "provider" && b === "create") {
			state.provider = { args: rest, env: opts.env ?? null };
			(state.made ??= []).push(state.provider);
			return { stdout: "", stderr: "" };
		}
		if (a === "provider" && b === "list") return { stdout: JSON.stringify({ providers: state.providers ?? [], next_page_token: "" }), stderr: "" };
		if (a === "provider" && b === "delete") return { stdout: "", stderr: "" };
		if (a === "sandbox" && b === "create") {
			// Final review round: whether every profile file this run wrote was already gone when the sandbox was created.
			state.profileGoneAtCreate = (state.profileFilesSeen ?? []).every((f) => !existsSync(f));
			if (failCreate) return reject("create failed", "ImagePullFailed");
			const file = rest[rest.indexOf("--policy") + 1];
			state.written.policy = JSON.parse(readFileSync(file, "utf8"));
			state.attached = rest.includes("--provider") ? rest[rest.indexOf("--provider") + 1] : null;
			state.attachedAll = rest.flatMap((a, i) => (a === "--provider" ? [rest[i + 1]] : []));
			return { stdout: JSON.stringify({ name: rest[rest.indexOf("--name") + 1], phase }), stderr: "" };
		}
		if (a === "policy" && b === "get") {
			// What OpenShell reads back: the body, plus an attached provider's own layer (measured).
			const body = policyBack ?? JSON.parse(JSON.stringify(state.written.policy));
			// Issue #704 part 3: one layer per attached provider.
			if (!policyBack) for (const p of state.attachedAll ?? []) { const key = `_provider_${p.replace(/-/g, "_")}`; body.network_policies = { ...body.network_policies, [key]: { name: key } }; }
			return { stdout: JSON.stringify({ policy_source: "sandbox", policy: body }), stderr: "" };
		}
		if (a === "sandbox" && b === "upload") return { stdout: "", stderr: "" };
		if (a === "sandbox" && b === "download") {
			if (failDownload) return reject("download failed");
			// What the sandbox holds after the run: the agent rewrote one file and deleted another.
			const dest = rest[4];
			writeFileSync(join(dest, rest[3].endsWith("workspace") ? "changed.txt" : "current.jsonl"), "after\n");
			return { stdout: "", stderr: "" };
		}
		if (a === "sandbox" && b === "delete") return { stdout: "", stderr: "" };
		if (a === "sandbox" && b === "list") {
			const page = rest.includes("--page-token") ? 2 : 1;
			const all = sandboxes;
			const doc = page === 1 && all.length > 1 ? { sandboxes: all.slice(0, 1), next_page_token: "p2" } : { sandboxes: page === 1 ? all : all.slice(1), next_page_token: "" };
			return { stdout: JSON.stringify(doc), stderr: "" };
		}
		return reject(`unexpected ${args.join(" ")}`);
	};
	const spawnFn = (cmd, args) => {
		state.calls.push([cmd, ...args]);
		const child = new EventEmitter();
		child.stdout = new EventEmitter();
		child.stderr = new EventEmitter();
		// Issue #686: a stdin-steered exec is written to (frame 1, then the relay's frames) and ended by the relay's stop.
		child.stdin = { on() {}, once() {}, off() {}, write: (chunk) => ((state.stdinWrites ??= []).push(Buffer.from(chunk)), true), end: (chunk) => state.stdin.push(String(chunk ?? "")) };
		child.kill = () => {};
		queueMicrotask(() => {
			if (state.abort) state.abort();
			// Issue #686: what the exec's stderr carries, given the key the exec was handed on its stdin.
			for (const chunk of state.stderr?.(state.stdin.at(-1)?.trim() ?? null) ?? []) child.stderr.emit("data", Buffer.from(chunk));
			child.emit("close", state.exit);
		});
		return child;
	};
	return { state, exec, spawnFn };
}

function jobDirs() {
	const root = tempDir("pd-openshell-");
	const jobDir = join(root, "job-1");
	mkdirSync(join(jobDir, "workspace"), { recursive: true });
	mkdirSync(join(jobDir, "session"), { recursive: true });
	writeFileSync(join(jobDir, "prompt.md"), "do it\n");
	writeFileSync(join(jobDir, "workspace", "deleted.txt"), "before\n");
	writeFileSync(join(jobDir, "session", "current.jsonl"), "");
	return { jobDir, workspace: join(jobDir, "workspace"), live: { hostDir: join(jobDir, "session") } };
}

function bundle(fake, over = {}) {
	return mod.makeOpenshellBackend({ image: "pi-job:x", hostEnv: { ANTHROPIC_API_KEY: "sk-real" }, onOutput: () => {}, exec: fake.exec, spawnFn: fake.spawnFn, platform: "linux", readLsm: () => "lockdown,capability,landlock,yama", readPtraceScope: () => "1\n", ...over });
}

const JOB = { id: "j1", kind: "github", provider: "anthropic", model: "m", maxTurns: 5 };

test("the REAL openshell bundle passes the harness's shape, declaration, transfer, exit, abort and reaper checks (#683)", { skip }, async () => {
	const fake = fakeOpenshell();
	const backend = bundle(fake);
	const probe = async (b, { exitCode, aborted = false }) => {
		const ac = new AbortController();
		fake.state.exit = exitCode;
		fake.state.abort = aborted ? () => ac.abort() : null;
		const dirs = jobDirs();
		return b.runContainer({ job: JOB, prepared: { jobDir: dirs.jobDir, workspace: dirs.workspace, live: dirs.live }, name: "pi-job-j1", signal: ac.signal });
	};
	const withBrokenEnumeration = async () => bundle({ ...fakeOpenshell(), exec: async () => Promise.reject(new Error("gateway down")) }).reap();
	const r = await runBackendConformance(backend, { probe, withBrokenEnumeration });
	assert.equal(r.ok, true, JSON.stringify(r.findings.filter((f) => !f.ok)));
	for (const check of ["shape", "declaration", "readOnlyJobInputs", "exitCodes", "abortable", "reap"]) {
		assert.ok(r.findings.some((f) => f.property === check || f.check === check), check);
	}
	assert.equal(backend.binds, false);
	assert.deepEqual(backend.declares, BACKENDS[OPENSHELL_BACKEND].declares);
	for (const call of fake.state.calls) assert.equal(call[0], "openshell", call.join(" "));
	for (const property of READ_BACK_BY_A_LIVE_PROBE) assert.ok(r.findings.find((f) => f.property === property || f.check === property)?.unverifiable, property);
	// Held, not abstained: an abstention is `ok` too, so each driven check must have been VERIFIED.
	for (const check of ["exitCodes", "abortable", "reap", "shape", "declaration", "readOnlyJobInputs"]) {
		const found = r.findings.filter((f) => f.property === check || f.check === check);
		assert.ok(found.length > 0 && found.every((f) => f.ok && !f.unverifiable), `${check}: ${JSON.stringify(found)}`);
	}
});

test("one run: create sized and labelled under the generated policy, read it back, upload, exec through pi-landlock, download, delete (#683)", { skip }, async () => {
	const fake = fakeOpenshell();
	const dirs = jobDirs();
	const result = await bundle(fake, { gateway: "lab" }).runContainer({ job: JOB, prepared: { jobDir: dirs.jobDir, workspace: dirs.workspace, live: dirs.live }, name: "pi-job-j1", signal: new AbortController().signal, size: { memMiB: 2048, cpuCenti: 150 }, exitAuth: true });
	assert.equal(result.code, 0);
	const steps = fake.state.calls.map((c) => (c[1] === "--gateway" ? c.slice(3, 5) : c.slice(1, 3)).join(" "));
	assert.deepEqual(steps, ["sandbox create", "policy get", "sandbox upload", "sandbox upload", "sandbox upload", "sandbox exec", "sandbox download", "sandbox download", "sandbox delete"]);
	for (const call of fake.state.calls) assert.deepEqual(call.slice(0, 3), ["openshell", "--gateway", "lab"], "every step names the deployment's gateway");
	const create = fake.state.calls[0];
	const sb = mod.sandboxNameOf("pi-job-j1");
	assert.match(sb, /^pi-job-s[0-9a-f]{11}$/);
	assert.equal(sb.length, 19, "OpenShell refuses a sandbox name past 19 characters (measured)");
	for (const pair of [["--name", sb], ["--from", `sha256:${"a".repeat(64)}`], ["--cpu", "1.5"], ["--memory", "2048Mi"]]) assert.equal(create[create.indexOf(pair[0]) + 1], pair[1], pair[0]);
	assert.deepEqual(fake.state.engine, ["docker", "image", "inspect", "--format", '{{.Id}}|{{index .Config.Labels "dev.pi-dispatch.net-binaries"}}', "pi-job:x"], "the ID and the network binaries are read from the gateway's own engine, by the job's image name");
	assert.ok(create.includes("pi.dispatch.owner=pi-dispatch") && create.includes("pi.dispatch.mem=2048") && create.includes("pi.dispatch.cpu=150"));
	assert.ok(create.includes("--no-auto-providers"));
	assert.deepEqual(fake.state.written.policy, mod.sandboxPolicy(), "the policy written is the generated one");
	assert.equal(fake.state.written.policy.network_policies, undefined, "deny-all until #684");
	// The uploads: the job dir staged WITHOUT the workspace and session nested in it, each to /sandbox.
	const uploads = fake.state.calls.filter((c) => c[4] === "upload");
	assert.deepEqual(uploads.map((c) => [c[6].split("/").at(-1), c[7]]), [["job", "/sandbox"], ["workspace", "/sandbox"], ["session", "/sandbox"]]);
	for (const u of uploads) assert.ok(u.includes("--no-git-ignore"), "a copy keeps what .gitignore names, as a bind shows it");
	// The exec: the entrypoint through pi-landlock, writes confined to the workspace, session, scratch, home, null, /proc.
	const execCall = fake.state.calls.find((c) => c[4] === "exec");
	const tail = execCall.slice(execCall.indexOf("--") + 1);
	assert.deepEqual(tail, [mod.PI_LANDLOCK, "--rw", "/sandbox/workspace", "--rw", "/sandbox/session", "--rw", "/tmp", "--rw", "/home/pi", "--rw", "/dev/null", "--rw", "/proc", "--", "/entrypoint.sh"]);
	assert.ok(!tail.includes("/sandbox/job"), "never the job inputs");
	const env = Object.fromEntries(execCall.flatMap((a, i) => (a === "--env" ? [execCall[i + 1].split(/=(.*)/s).slice(0, 2)] : [])));
	assert.equal(env.PI_JOB_LAYOUT, "sandbox");
	assert.equal(env.PI_CODEMODE_MAX_WORKERS, "4", "the 2g job carries its derived codemode concurrency as structural exec env (#693)");
	// Issue #865: the job's size as numbers on the exec's env, never a provider placeholder: 1.5 CPUs read as 2.
	assert.deepEqual([env.PI_JOB_SIZE_CPUS, env.PI_JOB_SIZE_MEMORY_MIB], ["2", "2048"]);
	assert.equal(env.PI_SESSION_FILE, "/sandbox/session/current.jsonl");
	assert.equal(env.HOME, "/home/pi");
	assert.equal(env.PI_EXIT_AUTH, "stdin");
	assert.equal(env.PI_RUNNER_OBSERVABLE, "1", "issue #730: the key holders start from the readable node, which the sandbox's broker can observe");
	for (const name of ["HTTPS_PROXY", "HTTP_PROXY", "NODE_USE_ENV_PROXY"]) assert.equal(env[name], undefined, `${name}: the layer is the egress control`);
	assert.equal(execCall[execCall.indexOf("--workdir") + 1], "/sandbox/workspace");
	assert.equal(execCall[execCall.indexOf("--timeout") + 1], "0", "the worker owns the job's timeout");
	assert.match(fake.state.stdin[0], /^[0-9a-f]{64}\n$/, "the exit key on the exec's stdin, never its argv");
	assert.ok(!execCall.some((a) => a.includes(fake.state.stdin[0].trim())), "nor its env");
	// The download REPLACED the host trees: the agent's deletion stands, its new file is there.
	assert.equal(existsSync(join(dirs.workspace, "deleted.txt")), false);
	assert.equal(readFileSync(join(dirs.workspace, "changed.txt"), "utf8"), "after\n");
	assert.equal(readFileSync(join(dirs.jobDir, "session", "current.jsonl"), "utf8"), "after\n");
	// Nothing left beside the job dir.
	for (const suffix of [".openshell-policy.json", ".openshell-up", ".openshell-down"]) assert.equal(existsSync(`${dirs.jobDir}${suffix}`), false, suffix);
});

test("a policy read back different from the one written never starts the job, and the sandbox is deleted (#683)", { skip }, async () => {
	const fake = fakeOpenshell({ policyBack: { version: 1 } });
	const logs = [];
	const dirs = jobDirs();
	await assert.rejects(
		bundle(fake, { log: (e, f) => logs.push([e, f]) }).runContainer({ job: JOB, prepared: { jobDir: dirs.jobDir, workspace: dirs.workspace, live: dirs.live }, name: "pi-job-j1", signal: new AbortController().signal }),
		(err) => err.name === "InfraRetry" && err.reason === "container-never-started",
	);
	assert.ok(!fake.state.calls.some((c) => c[2] === "exec" || c[2] === "upload"), "no upload and no exec");
	assert.ok(fake.state.calls.some((c) => c[2] === "delete"), "the sandbox it made is deleted");
	assert.ok(logs.some(([e]) => e === "openshell_policy_mismatch"));
});

test("issue #1114: the openshell bundle passes no client env, so its exec spawns with exactly the options it had and no env at all", { skip }, async () => {
	let built = null;
	const seam = (options) => ((built = options), async () => ({ code: 0 }));
	for (const mode of ["copy", "bind"]) {
		bundle(fakeOpenshell(), { mode, makeRunContainer: seam });
		assert.equal(built.clientEnv, null, `${mode}: no bare name on the exec, so nothing for a client env to hold`);
	}
	// A run through the bundle's real run function: the exec's spawn options are the stdio alone.
	const fake = fakeOpenshell();
	const opened = [];
	const spawnFn = (cmd, args, opts) => (args.includes("exec") && opened.push(opts), fake.spawnFn(cmd, args, opts));
	const dirs = jobDirs();
	const result = await bundle({ ...fake, spawnFn }).runContainer({ job: JOB, prepared: { jobDir: dirs.jobDir, workspace: dirs.workspace, live: dirs.live }, name: "pi-job-j1", signal: new AbortController().signal });
	assert.equal(result.code, 0);
	assert.equal(opened.length, 1);
	assert.deepEqual(Object.keys(opened[0]), ["stdio"]);
});

test("an openshell run is counted where local's are, from before the sandbox is created to the end of its delete (issue #1023)", { skip }, async () => {
	// The sandbox retention sweep waits for a starting job container and takes small passes beside a running one. Here
	// the start is the sandbox's create, policy read-back and upload, all before the exec.
	const count = makeContainerActivity({ now: () => 0 });
	let built = null;
	const seam = (options) => ((built = options), async () => ({ code: 0 }));
	for (const mode of ["copy", "bind"]) {
		bundle(fakeOpenshell(), { mode, containerActivity: count, makeRunContainer: seam });
		assert.equal(built.containerActivity, count, `${mode}: the same object, not a copy`);
		bundle(fakeOpenshell(), { mode, makeRunContainer: seam });
		assert.equal(Object.hasOwn(built, "containerActivity"), false, `${mode}: none handed in, none handed on`);
	}
	// A run through the bundle's real run function.
	const fake = fakeOpenshell();
	const seen = [];
	const exec = async (cmd, args, opts) => (seen.push([args.filter((a) => !a.startsWith("-")).slice(0, 2).join(" "), count.starting(), count.running()]), fake.exec(cmd, args, opts));
	const dirs = jobDirs();
	const result = await bundle({ ...fake, exec }, { containerActivity: count }).runContainer({ job: JOB, prepared: { jobDir: dirs.jobDir, workspace: dirs.workspace, live: dirs.live }, name: "pi-job-j1", signal: new AbortController().signal });
	assert.equal(result.code, 0);
	const at = (step) => seen.find(([what]) => what === step);
	assert.deepEqual(at("sandbox create"), ["sandbox create", 1, 0], "the create is part of the start");
	assert.deepEqual(at("sandbox upload"), ["sandbox upload", 1, 0], "and so is the upload");
	assert.deepEqual(at("sandbox download"), ["sandbox download", 0, 1], "the download is beside a run");
	assert.deepEqual(at("sandbox delete"), ["sandbox delete", 0, 1], "and the delete");
	assert.deepEqual([count.starting(), count.running()], [0, 0]);
	// A create that fails: counted while it was tried, never as running, and no more once the attempt has ended.
	const failing = fakeOpenshell({ failCreate: true });
	const tried = [];
	const failExec = async (cmd, args, opts) => (tried.push([count.starting(), count.running()]), failing.exec(cmd, args, opts));
	const dirs2 = jobDirs();
	await assert.rejects(bundle({ ...failing, exec: failExec }, { containerActivity: count }).runContainer({ job: JOB, prepared: { jobDir: dirs2.jobDir, workspace: dirs2.workspace, live: dirs2.live }, name: "pi-job-j1", signal: new AbortController().signal }), (err) => err.reason === "container-never-started");
	assert.ok(tried.length > 0 && tried.every(([starting, running]) => starting === 1 && running === 0));
	assert.deepEqual([count.starting(), count.running()], [0, 0]);
});

test("a create that fails or is not Ready is never-started, refunded and retried, and the name is deleted anyway (#683)", { skip }, async () => {
	for (const fake of [fakeOpenshell({ failCreate: true }), fakeOpenshell({ phase: "Error" })]) {
		const dirs = jobDirs();
		await assert.rejects(bundle(fake).runContainer({ job: JOB, prepared: { jobDir: dirs.jobDir, workspace: dirs.workspace, live: dirs.live }, name: "pi-job-j1", signal: new AbortController().signal }), (err) => err.reason === "container-never-started");
		assert.ok(fake.state.calls.some((c) => c[2] === "delete"));
		assert.ok(!fake.state.calls.some((c) => c[2] === "exec"));
	}
});

test("a download that fails after the job ran keeps the run's result (its spend counted) and is never its clean exit; exit 2 stays exit 2; an aborted run downloads nothing (#683)", { skip }, async () => {
	for (const [ran, reported] of [[0, 1], [3, 1], [2, 2]]) {
		const failing = fakeOpenshell({ failDownload: true });
		failing.state.exit = ran;
		const logs = [];
		const dirs = jobDirs();
		const result = await bundle(failing, { log: (e, f) => logs.push([e, f]) }).runContainer({ job: JOB, prepared: { jobDir: dirs.jobDir, workspace: dirs.workspace, live: dirs.live }, name: "pi-job-j1", signal: new AbortController().signal });
		assert.equal(result.code, reported, `exit ${ran} is reported as ${reported}`);
		assert.equal(result.aborted, false);
		assert.ok("tokens" in result && "turns" in result, "the run's own fields ride the result, so the processor records the spend");
		assert.ok(failing.state.calls.some((c) => c[2] === "delete"));
		assert.ok(logs.some(([e, f]) => e === "openshell_download_failed" && f.code === ran));
	}
	const stopped = fakeOpenshell();
	const ac = new AbortController();
	stopped.state.exit = 143;
	stopped.state.abort = () => ac.abort();
	const dirs2 = jobDirs();
	const result = await bundle(stopped).runContainer({ job: JOB, prepared: { jobDir: dirs2.jobDir, workspace: dirs2.workspace, live: dirs2.live }, name: "pi-job-j2", signal: ac.signal });
	assert.equal(result.aborted, true);
	assert.ok(!stopped.state.calls.some((c) => c[2] === "download"));
	assert.ok(stopped.state.calls.some((c) => c[2] === "delete"));
});

test("two jobs at once: each attempt's teardown deletes its own sandbox only (#683)", { skip }, async () => {
	const fake = fakeOpenshell();
	const b = bundle(fake);
	const a = jobDirs();
	const c = jobDirs();
	await Promise.all([
		b.runContainer({ job: JOB, prepared: { jobDir: a.jobDir, workspace: a.workspace, live: a.live }, name: "pi-job-a", signal: new AbortController().signal }),
		b.runContainer({ job: { ...JOB, id: "c" }, prepared: { jobDir: c.jobDir, workspace: c.workspace, live: c.live }, name: "pi-job-c", signal: new AbortController().signal }),
	]);
	const deletes = fake.state.calls.filter((call) => call[2] === "delete").map((call) => call[3]);
	assert.deepEqual(deletes.sort(), [mod.sandboxNameOf("pi-job-a"), mod.sandboxNameOf("pi-job-c")].sort(), "one delete each, of its own sandbox");
});

test("the per-job venue checks: a gateway not connected retries, one not on this host or with a global policy refuses, and so does a host without Landlock (#683)", { skip }, async () => {
	const ok = await bundle(fakeOpenshell()).observationPreflight({});
	assert.deepEqual(ok, { observations: { openshellGatewayLocal: true } });
	assert.equal((await bundle(fakeOpenshell({ status: { status: "error" } })).observationPreflight({})).unavailable, true);
	const remote = await bundle(fakeOpenshell({ status: { status: "connected", server: "https://gw.example.com:17670" } })).observationPreflight({});
	assert.equal(remote.venueRefused.reason, "openshell-gateway-not-local");
	assert.equal(remote.venueRefused.comment, mod.OPENSHELL_REFUSALS["openshell-gateway-not-local"]);
	assert.equal((await bundle(fakeOpenshell({ globalPolicy: true })).observationPreflight({})).venueRefused.reason, "openshell-global-policy");
	// A global-policy read that fails any other way is not knowing: infrastructure, never a pass.
	const fake = fakeOpenshell();
	const flaky = { ...fake, exec: async (bin, args) => (args.includes("--global") ? Promise.reject(Object.assign(new Error("x"), { stderr: "connection refused" })) : fake.exec(bin, args)) };
	assert.equal((await bundle(flaky).observationPreflight({})).unavailable, true);
	assert.equal((await bundle(fakeOpenshell(), { readLsm: () => "lockdown,capability,yama" }).observationPreflight({})).venueRefused.reason, "openshell-landlock-missing");
	const logs = [];
	assert.deepEqual(await bundle(fakeOpenshell(), { platform: "darwin", log: (e, f) => logs.push([e, f]) }).observationPreflight({}), { observations: { openshellGatewayLocal: true } });
	assert.deepEqual(logs, [["openshell_landlock_unknown", { reason: "not-linux" }]], "said, never silent");
	// The CLI not answering at all is infrastructure too.
	assert.equal((await bundle({ ...fake, exec: async () => Promise.reject(new Error("ENOENT")) }).observationPreflight({})).unavailable, true);
});

test("judgeGatewayStatus: loopback and unix sockets are local, anything else is not (#683)", { skip }, () => {
	for (const server of ["https://127.0.0.1:17670", "https://localhost:17670", "https://[::1]:17670", "unix:/run/openshell.sock", "https://127.0.0.2:1"]) assert.equal(mod.judgeGatewayStatus({ status: "connected", server }).local, true, server);
	for (const server of ["https://10.0.0.5:17670", "https://gw.example.com", "not a url", null]) assert.equal(mod.judgeGatewayStatus({ status: "connected", server }).local, false, String(server));
	assert.equal(mod.judgeGatewayStatus({ status: "error", server: "https://127.0.0.1:17670" }).connected, false);
	assert.equal(mod.judgeGatewayStatus({ status: "connected_http", server: "http://127.0.0.1:8080" }).connected, true);
});

test("the host budget's reads: every page, the size labels, gone and unstarted phases; the reaper's tri-state (#683)", { skip }, async () => {
	const [run, done, fresh] = ["pi-job-run", "pi-job-done", "pi-job-new"].map((n) => mod.sandboxNameOf(n));
	const sandboxes = [
		{ name: run, phase: "Ready", labels: { "pi.dispatch.mem": "4096", "pi.dispatch.cpu": "200" } },
		{ name: done, phase: "Completed", labels: {} },
		{ name: fresh, phase: "Provisioning", labels: { "pi.dispatch.mem": "x" } },
		{ name: "someone-else", phase: "Ready", labels: {} },
	];
	const fake = fakeOpenshell({ sandboxes });
	const b = bundle(fake);
	// Listed by their sandbox names, which the gone-check maps to themselves, so a seeded leftover is swept.
	assert.deepEqual(await b.listJobContainers(), [
		{ name: run, memMiB: 4096, cpuCenti: 200 },
		{ name: fresh, memMiB: null, cpuCenti: null },
	]);
	assert.equal(await b.containerGone(run), false, "a sandbox name maps to itself");
	assert.ok(fake.state.calls.some((c) => c.includes("--page-token") && c.includes("p2")), "the second page is read");
	assert.ok(fake.state.calls.every((c) => c[2] !== "list" || c.includes("pi.dispatch.owner=pi-dispatch")), "selected by the owner label");
	assert.equal(await b.containerGone("pi-job-done"), true);
	assert.equal(await b.containerGone("pi-job-absent"), true);
	assert.equal(await b.containerGone("pi-job-run"), false);
	assert.equal(await b.containerGone("pi-job-new"), true, "unstarted: deleted, then gone");
	assert.ok(fake.state.calls.some((c) => c[2] === "delete" && c[3] === fresh));
	assert.equal(await b.containerGone("someone-else"), null, "outside the namespace: not this worker's to answer");
	// Issue #1104: a killed client's sandbox (`force`, the third argument, as the registry hands it on) is deleted in a
	// phase that still runs, and is then gone; asked through the registry, as the host budget's sweep asks it.
	const { makeBackendRegistry } = await import("../src/backend-registry.mjs");
	const viaRegistry = makeBackendRegistry({ bundles: [b], defaultName: b.name });
	assert.equal(await viaRegistry.containerGone("pi-job-run", { backend: b.name }), false, "without force a running sandbox keeps its hold");
	assert.ok(!fake.state.calls.some((c) => c[2] === "delete" && c[3] === run));
	assert.equal(await viaRegistry.containerGone("pi-job-run", { backend: b.name }, { force: true }), true);
	assert.ok(fake.state.calls.some((c) => c[2] === "delete" && c[3] === run), "the running sandbox is deleted by its exact name");
	assert.equal(await bundle({ ...fake, exec: async () => Promise.reject(new Error("down")) }).containerGone("pi-job-run", null, { force: true }), null, "and nothing is given back without an answer");
	assert.equal(await bundle({ ...fake, exec: async () => Promise.reject(new Error("down")) }).containerGone("pi-job-run"), null);
	await assert.rejects(bundle({ ...fake, exec: async () => Promise.reject(new Error("down")) }).listJobContainers(), "an unanswered listing throws");
	const reaping = fakeOpenshell({ sandboxes });
	assert.deepEqual(await bundle(reaping).reap(), { reaped: true });
	assert.deepEqual(reaping.state.calls.filter((c) => c[2] === "delete").map((c) => c[3]).sort(), [run, done, fresh].sort());
	assert.deepEqual(await bundle({ ...reaping, exec: async () => Promise.reject(new Error("down")) }).reap(), { reaped: false });
});

test("the image preflight reads the gateway's own engine and needs sandboxLayout on every job (#683)", { skip }, async () => {
	const calls = [];
	const spawnFn = (cmd, args) => {
		calls.push([cmd, ...args]);
		const child = new EventEmitter();
		child.stdout = new EventEmitter();
		child.stderr = new EventEmitter();
		queueMicrotask(() => {
			child.stdout.emit("data", "sha256:abc|1.2.0|github|exitAuth,anyUid\n");
			child.emit("close", 0);
		});
		return child;
	};
	const b = mod.makeOpenshellBackend({ image: "pi-job:x", engine: "podman", spawnFn, exec: fakeOpenshell().exec });
	const answer = await b.imagePreflight({ kind: "github" });
	assert.equal(answer.sandboxLayoutUnsupported, "pi-job:x");
	assert.equal(calls[0][0], "podman");
	// Issue #730: both modes are brokered, so an image with every earlier capability but not observableRunner is refused.
	const older = "replicas,commands,excludeTools,anyUid,costCap,modelPolicy,exitAuth,mcp,forgeMcp,awaitInput,reportProgress,recover,steer,sandboxLayout,transcriptStderr,steerStdin,bundleEnvFile";
	const spawnOlder = () => {
		const child = new EventEmitter();
		child.stdout = new EventEmitter();
		child.stderr = new EventEmitter();
		queueMicrotask(() => {
			child.stdout.emit("data", `sha256:abc|1.2.0|github|${older}\n`);
			child.emit("close", 0);
		});
		return child;
	};
	for (const mode of ["copy", "bind"]) {
		const refused = await mod.makeOpenshellBackend({ mode, image: "pi-job:x", spawnFn: spawnOlder, exec: fakeOpenshell().exec }).imagePreflight({ kind: "github" });
		assert.equal(refused.observableRunnerUnsupported, "pi-job:x", mode);
	}
});

test("issue #730: the venue refuses before spend unless this host's Yama ptrace_scope is EXACTLY 1 (review round 1)", { skip }, async () => {
	// Exactly 1: 0 (or unreadable/garbled) leaves the readable key holders open to a tool; 2 or 3 also stops the broker,
	// so the job would reserve and fail. Scopes 0, 1, 2, 3, missing and garbled, each judged.
	for (const [text, verdict] of [
		["1\n", { ok: true, scope: 1 }],
		["0\n", { ok: false, reason: "unprotected", scope: 0 }],
		["2", { ok: false, reason: "too-strict", scope: 2 }],
		["3\n", { ok: false, reason: "too-strict", scope: 3 }],
		["", { ok: false, reason: "unprotected", scope: null }],
		["one", { ok: false, reason: "unprotected", scope: null }],
		["-1", { ok: false, reason: "unprotected", scope: null }],
	]) {
		assert.deepEqual(mod.judgePtraceScope(() => text), verdict, JSON.stringify(text));
	}
	assert.deepEqual(mod.judgePtraceScope(() => { throw Object.assign(new Error("no"), { code: "ENOENT" }); }), { ok: false, reason: "unprotected", scope: null }, "no Yama, or not Linux: nothing is known, so refused");
	assert.equal(mod.PTRACE_SCOPE_PATH, "/proc/sys/kernel/yama/ptrace_scope");
	for (const mode of ["copy", "bind"]) {
		for (const [read, refusal, reason, scope] of [
			[() => "0\n", "openshell-ptrace-scope-unprotected", "unprotected", 0],
			[() => "2\n", "openshell-ptrace-scope-too-strict", "too-strict", 2],
			[() => { throw new Error("x"); }, "openshell-ptrace-scope-unprotected", "unprotected", null],
		]) {
			const logs = [];
			const fake = fakeOpenshell();
			const answer = await bundle(fake, { mode, readPtraceScope: read, log: (e, f) => logs.push([e, f]) }).observationPreflight({ kind: "github" });
			assert.deepEqual(answer, { venueRefused: { reason: refusal, comment: mod.OPENSHELL_REFUSALS[refusal] } }, `${mode} ${reason}`);
			assert.deepEqual(logs, [["openshell_ptrace_scope_refused", { reason, ...(scope === null ? {} : { scope }) }]], "the setting goes to the operator's log");
			assert.equal(fake.state.calls.length, 0, "a free local read, before any gateway call");
		}
		// Exactly 1 passes the Yama gate (it goes on to read the gateway).
		assert.equal((await bundle(fakeOpenshell(), { mode, readPtraceScope: () => "1\n" }).observationPreflight({ kind: "github" })).venueRefused?.reason, undefined, `${mode}: scope 1 passes the Yama gate`);
	}
	assert.match(mod.OPENSHELL_REFUSALS["openshell-ptrace-scope-unprotected"], /^Refused: .*kernel\.yama\.ptrace_scope.* Not run\.$/);
	assert.match(mod.OPENSHELL_REFUSALS["openshell-ptrace-scope-too-strict"], /^Refused: .*(2 or 3).* Not run\.$/);
});

test("the bundle refuses what it was not built for: another engine, a malformed gateway name, an unknown option (#683)", { skip }, () => {
	assert.throws(() => mod.makeOpenshellBackend({ image: "i", engine: "vm" }), /docker" or "podman/);
	assert.throws(() => mod.makeOpenshellBackend({ image: "i", gateway: "--evil" }), /registered gateway/);
	assert.throws(() => mod.makeOpenshellBackend({ image: "i", egress: true }), /unknown option "egress"/);
});

test("the sandbox policy lists the image's trees read-only, its writable ones read-write, no network rule, and the image's uid (#683)", { skip }, () => {
	const policy = mod.sandboxPolicy();
	assert.equal(policy.filesystem_policy.include_workdir, true);
	for (const path of ["/opt", "/app", "/sys/fs/cgroup", "/entrypoint.sh", "/ms-playwright"]) assert.ok(policy.filesystem_policy.read_only.includes(path), path);
	assert.deepEqual(policy.filesystem_policy.read_write, ["/tmp", "/dev/null", "/home/pi", "/proc"]);
	assert.equal(policy.landlock.compatibility, "hard_requirement");
	assert.deepEqual(policy.process, { run_as_user: "1001", run_as_group: "1001" });
	assert.ok(!("network_policies" in policy));
	// pi-landlock's --rw set is the policy's writable set plus the job's two writable outputs, and never the job inputs.
	assert.deepEqual([...mod.OPENSHELL_WRITABLE].sort(), ["/sandbox/workspace", "/sandbox/session", ...policy.filesystem_policy.read_write].sort());
});

test("sandboxNameOf: 19 characters in the job namespace, stable, distinct per container, and a sandbox name maps to itself (#683)", { skip }, () => {
	const long = `pi-job-${"repeat_sched-ul.e_1792391515419".repeat(3)}`;
	const name = mod.sandboxNameOf(long);
	assert.equal(name.length, 19);
	assert.ok(name.startsWith("pi-job-"));
	assert.equal(mod.sandboxNameOf(long), name, "stable: the stop and the gone-check reach the sandbox the run made");
	assert.notEqual(mod.sandboxNameOf("pi-job-1"), mod.sandboxNameOf("pi-job-2"));
	assert.equal(mod.sandboxNameOf(name), name);
	assert.match(mod.sandboxNameOf("pi-job-1"), /^[a-z0-9-]+$/, "lower-case letters, digits and hyphens only");
});

test("a stop that lands while the sandbox is still being made ends the run as stopped, before any exec, and the sandbox is deleted (#683)", { skip }, async () => {
	const fake = fakeOpenshell();
	const ac = new AbortController();
	const slowExec = async (bin, args) => {
		const answer = await fake.exec(bin, args);
		// The job's timeout fires while the create is answering: abort, then the venue's own stop, as index.mjs sends them.
		if (args.includes("create")) {
			ac.abort();
			// The stop goes through the SAME bundle that runs the job, as in production.
			await slow.stopContainer("pi-job-j1");
		}
		return answer;
	};
	const slow = bundle({ ...fake, exec: slowExec });
	const dirs = jobDirs();
	const result = await slow.runContainer({ job: JOB, prepared: { jobDir: dirs.jobDir, workspace: dirs.workspace, live: dirs.live }, name: "pi-job-j1", signal: ac.signal });
	assert.deepEqual([result.code, result.aborted], [137, true]);
	assert.ok(!fake.state.calls.some((c) => c[2] === "exec" || c[2] === "upload"), "no upload and no exec after the stop");
	assert.ok(fake.state.calls.filter((c) => c[2] === "delete" && c[3] === mod.sandboxNameOf("pi-job-j1")).length >= 1, "the sandbox the create made is deleted");
});

test("the gone-check never calls a live attempt's sandbox an orphan, by either of its names (#683)", { skip }, async () => {
	const name = mod.sandboxNameOf("pi-job-live");
	const fake = fakeOpenshell({ sandboxes: [{ name, phase: "Provisioning", labels: {} }] });
	let answer;
	const b = bundle({
		...fake,
		exec: async (bin, args) => {
			// While this attempt is creating, the host budget's sweep asks about the same sandbox.
			if (args.includes("create")) answer = [await b.containerGone(name), await b.containerGone("pi-job-live")];
			return fake.exec(bin, args);
		},
	});
	const dirs = jobDirs();
	await b.runContainer({ job: JOB, prepared: { jobDir: dirs.jobDir, workspace: dirs.workspace, live: dirs.live }, name: "pi-job-live", signal: new AbortController().signal });
	assert.deepEqual(answer, [false, false], "live: not gone, not deleted");
	assert.equal(fake.state.calls.filter((c) => c[2] === "delete").length, 1, "only the attempt's own teardown deleted it");
	assert.equal(await b.containerGone(name), true, "once the attempt is over, the same unstarted leftover is deleted and gone");
});

test("a job's network policy (#684): generated from the deployment's allowlist and endpoints, written, and read back with OpenShell's one baseline addition", { skip }, async () => {
	const fake = fakeOpenshell();
	// What OpenShell 0.1.4 reads back for a policy with a network rule (measured): /var/log added read-only.
	const exec = async (bin, args) => {
		const answer = await fake.exec(bin, args);
		if (args.includes("--full")) {
			const doc = JSON.parse(answer.stdout);
			doc.policy.filesystem_policy.read_only.push("/var/log");
			return { ...answer, stdout: JSON.stringify(doc) };
		}
		return answer;
	};
	const dirs = jobDirs();
	const b = bundle({ ...fake, exec }, { readAllowlist: () => ["api.anthropic.com", ".github.com"], readEndpoints: () => [{ id: "o", host: "host.docker.internal", port: 11434, slots: 1 }] });
	const result = await b.runContainer({ job: { ...JOB, repo: "acme/widget" }, prepared: { jobDir: dirs.jobDir, workspace: dirs.workspace, live: dirs.live }, name: "pi-job-j1", signal: new AbortController().signal });
	assert.equal(result.code, 0);
	const rules = Object.values(fake.state.written.policy.network_policies);
	assert.deepEqual(rules.map((r) => `${r.endpoints[0].host}:${r.endpoints[0].port}`).sort(), ["*.github.com:443", "api.anthropic.com:443", "github.com:443", "host.docker.internal:11434"]);
	assert.deepEqual(rules[0].binaries, [{ path: "/opt/pi-dispatch/runner-node" }, { path: "/opt/pi-dispatch/runner-observable" }, { path: "/usr/local/bin/node" }], "the runner's nodes, then the image's own declared binaries");
	// The same written body without the baseline addition would be a mismatch, and is: never started.
	const strict = fakeOpenshell();
	const dirs2 = jobDirs();
	const exact = bundle({ ...strict, exec: async (bin, args) => { const a = await strict.exec(bin, args); if (args.includes("--full")) { const d = JSON.parse(a.stdout); d.policy.filesystem_policy.read_only.push("/var/log", "/srv"); return { ...a, stdout: JSON.stringify(d) }; } return a; } }, { readAllowlist: () => ["api.anthropic.com"] });
	await assert.rejects(exact.runContainer({ job: JOB, prepared: { jobDir: dirs2.jobDir, workspace: dirs2.workspace, live: dirs2.live }, name: "pi-job-j2", signal: new AbortController().signal }), (err) => err.reason === "container-never-started", "anything beyond the measured addition refuses");
});

test("an egress source the venue cannot translate refuses the job before spend, with the entry in the log only (#684)", { skip }, async () => {
	const logs = [];
	const refused = await bundle(fakeOpenshell(), { readAllowlist: () => [".com"], log: (e, f) => logs.push([e, f]) }).observationPreflight({ kind: "github", repo: "a/b" });
	assert.equal(refused.venueRefused.reason, "openshell-egress-untranslatable");
	assert.equal(refused.venueRefused.comment, mod.OPENSHELL_REFUSALS["openshell-egress-untranslatable"]);
	assert.doesNotMatch(refused.venueRefused.comment, /\.com/, "the entry never reaches a forge comment");
	assert.ok(logs.some(([e, f]) => e === "openshell_policy_untranslatable" && f.entry === ".com"));
	const unread = await bundle(fakeOpenshell(), { readAllowlist: () => { throw new Error("EACCES"); } }).observationPreflight({ kind: "github" });
	assert.equal(unread.unavailable, true, "a source that cannot be read is infrastructure");
});

test("the staged job's mcp.json moves overlay commands to the sandbox layout; the host's file is untouched (#684)", { skip }, async () => {
	const fake = fakeOpenshell();
	const dirs = jobDirs();
	const doc = { version: 1, servers: { local: { command: "/opt/pi-global/mcp/bin/server", args: ["--root", "/opt/pi-global/mcp/data", "-v"] }, forge: { command: "/usr/local/bin/forge-mcp-github" } } };
	writeFileSync(join(dirs.jobDir, "mcp.json"), JSON.stringify(doc), { mode: 0o444 });
	let staged = null;
	const exec = async (bin, args) => {
		if (args.includes("upload") && args.some((a) => a.endsWith("/job"))) staged = JSON.parse(readFileSync(join(args.find((a) => a.endsWith("/job")), "mcp.json"), "utf8"));
		return fake.exec(bin, args);
	};
	await bundle({ ...fake, exec }).runContainer({ job: JOB, prepared: { jobDir: dirs.jobDir, workspace: dirs.workspace, live: dirs.live }, name: "pi-job-j1", signal: new AbortController().signal });
	assert.deepEqual(staged.servers.local, { command: "/sandbox/pi-global/mcp/bin/server", args: ["--root", "/sandbox/pi-global/mcp/data", "-v"] });
	assert.deepEqual(staged.servers.forge, { command: "/usr/local/bin/forge-mcp-github" }, "a baked command is not the overlay's");
	assert.deepEqual(JSON.parse(readFileSync(join(dirs.jobDir, "mcp.json"), "utf8")), doc, "the host's own copy is as the preparer wrote it");
});

test("an image without /var/log reads back as written, which is also accepted; any other difference is not (#684)", { skip }, async () => {
	const fake = fakeOpenshell();
	const dirs = jobDirs();
	const result = await bundle(fake, { readAllowlist: () => ["api.anthropic.com"] }).runContainer({ job: JOB, prepared: { jobDir: dirs.jobDir, workspace: dirs.workspace, live: dirs.live }, name: "pi-job-j1", signal: new AbortController().signal });
	assert.equal(result.code, 0, "the fake reads back exactly the body written");
	assert.deepEqual(mod.expectedPolicies({ version: 1 }), [{ version: 1 }], "no rule, nothing added");
});

test("credentials (#684): every secret goes into a per-job provider by the CLI's ENV, none onto any argv, and every endpoint is bound to it", { skip }, async () => {
	const fake = fakeOpenshell();
	const dirs = jobDirs();
	const b = bundle(fake, { readAllowlist: () => ["api.anthropic.com", ".github.com"], hostEnv: { ANTHROPIC_API_KEY: "sk-ant-real-provider-key-0001" } });
	const result = await b.runContainer({ job: { ...JOB, repo: "acme/widget" }, token: "ghs_real_forge_token_0002", prepared: { jobDir: dirs.jobDir, workspace: dirs.workspace, live: dirs.live }, name: "pi-job-j1", signal: new AbortController().signal, exitAuth: true });
	assert.equal(result.code, 0);
	const sb = mod.sandboxNameOf("pi-job-j1");
	// The profile names the secrets; the provider is made of it with the values in the child's ENV only.
	const names = fake.state.written.profile.credentials.map((c) => c.env_vars[0]).sort();
	assert.deepEqual(names, ["ANTHROPIC_API_KEY", "GH_TOKEN", "GITHUB_TOKEN"]);
	assert.equal(fake.state.written.profile.id, sb);
	assert.deepEqual(fake.state.written.profile.credentials.map((c) => Object.keys(c).sort()), names.map(() => ["env_vars", "name", "required"]), "endpointless: no endpoint, no binary");
	assert.equal(fake.state.provider.env.ANTHROPIC_API_KEY, "sk-ant-real-provider-key-0001");
	assert.equal(fake.state.provider.env.GH_TOKEN, "ghs_real_forge_token_0002");
	// Issue #1117: the rest of the child's environment is the worker's own, as on every other openshell step, which is
	// what the specs say; a narrower one has to change them too.
	for (const [key, value] of Object.entries(process.env)) if (!names.includes(key)) assert.equal(fake.state.provider.env[key], value, key);
	for (const call of fake.state.calls) {
		const flat = call.join(" ");
		assert.ok(!flat.includes("sk-ant-real-provider-key-0001") && !flat.includes("ghs_real_forge_token_0002"), `no value on any argv: ${call.slice(0, 4).join(" ")}`);
	}
	assert.ok(fake.state.calls.find((c) => c[2] === "create" && c[1] === "sandbox").includes("--provider"));
	for (const rule of Object.values(fake.state.written.policy.network_policies)) for (const e of rule.endpoints) assert.deepEqual(e.credential_binding, { provider: sb });
	// The exec carries no secret name, and the git helper names the token's placeholder.
	const execCall = fake.state.calls.find((c) => c[2] === "exec");
	const env = Object.fromEntries(execCall.flatMap((a, i) => (a === "--env" ? [execCall[i + 1].split(/=(.*)/s).slice(0, 2)] : [])));
	for (const name of names) assert.equal(env[name], undefined, name);
	assert.equal(env.GIT_CONFIG_KEY_0, "credential.helper");
	assert.match(env.GIT_CONFIG_VALUE_0, /username=x-access-token; echo "password=\$GITHUB_TOKEN"/);
	// A leftover of an earlier attempt removed first (review M2); teardown: the sandbox, then its provider and profile.
	const order = fake.state.calls.map((c) => c.slice(1, 4).join(" ")).filter((s) => /delete/.test(s));
	assert.deepEqual(order, [`provider delete ${sb}`, `provider profile delete`, `sandbox delete ${sb}`, `provider delete ${sb}`, `provider profile delete`]);
	assert.ok(fake.state.calls.findIndex((c) => c[1] === "provider" && c[2] === "profile" && c[3] === "import") > fake.state.calls.findIndex((c) => c[1] === "provider" && c[2] === "profile" && c[3] === "delete"), "the stale removal comes before the import");
	for (const suffix of [`.openshell-profile-${sb}.json`, ".openshell-policy.json"]) assert.equal(existsSync(`${dirs.jobDir}${suffix}`), false, suffix);
	// Final review round: the profile file is gone once its import answered, before the sandbox even exists (the fake read
	// it at the import), so a crash after that leaves nothing beside the job dir that BESIDE_JOB_DIR does not sweep.
	assert.ok(fake.state.profileGoneAtCreate, "deleted right after the import, not only at teardown");
});

test("no rule, no provider: a deny-all job's secrets go nowhere, said in the log (#684)", { skip }, async () => {
	const fake = fakeOpenshell();
	const logs = [];
	const dirs = jobDirs();
	await bundle(fake, { log: (e, f) => logs.push([e, f]) }).runContainer({ job: JOB, prepared: { jobDir: dirs.jobDir, workspace: dirs.workspace, live: dirs.live }, name: "pi-job-j1", signal: new AbortController().signal });
	assert.equal(fake.state.provider, undefined);
	assert.ok(logs.some(([e]) => e === "openshell_secrets_unbound"));
	assert.ok(!fake.state.calls.find((c) => c[2] === "create" && c[1] === "sandbox").includes("--provider"));
});

test("a provider still attached is deleted again until its sandbox's cleanup lets it; the reaper deletes a crashed job's (#684)", { skip }, async () => {
	const fake = fakeOpenshell();
	let refusals = 2;
	const exec = async (bin, args, opts) => {
		if (args[0] === "provider" && args[1] === "delete" && refusals-- > 0) return Promise.reject(Object.assign(new Error("attached"), { stderr: "is attached to sandbox(es)" }));
		return fake.exec(bin, args, opts);
	};
	const dirs = jobDirs();
	await bundle({ ...fake, exec }, { readAllowlist: () => ["api.anthropic.com"], delay: async () => {} }).runContainer({ job: JOB, prepared: { jobDir: dirs.jobDir, workspace: dirs.workspace, live: dirs.live }, name: "pi-job-j1", signal: new AbortController().signal });
	assert.equal(fake.state.calls.filter((c) => c[1] === "provider" && c[2] === "delete").length, 1, "the third try, the first the fake recorded, took");
	const reaping = fakeOpenshell();
	reaping.state.providers = [{ name: mod.sandboxNameOf("pi-job-old") }, { name: "someone-elses" }];
	assert.deepEqual(await bundle(reaping, { delay: async () => {} }).reap(), { reaped: true });
	assert.deepEqual(reaping.state.calls.filter((c) => c[1] === "provider" && c[2] === "delete").map((c) => c[3]), [mod.sandboxNameOf("pi-job-old")], "only this worker's namespace");
});

test("gitCredentialEnv: the forge whose token the env carries, its placeholder by name, never a value (#684)", { skip }, () => {
	assert.equal(mod.gitCredentialEnv({ ANTHROPIC_API_KEY: "x" }), null);
	assert.match(mod.gitCredentialEnv({ GITLAB_TOKEN: "glpat-x" }).GIT_CONFIG_VALUE_0, /username=oauth2; echo "password=\$GITLAB_TOKEN"/);
	assert.match(mod.gitCredentialEnv({ FORGEJO_TOKEN: "f" }).GIT_CONFIG_VALUE_0, /password=\$FORGEJO_TOKEN/);
	assert.ok(!JSON.stringify(mod.gitCredentialEnv({ GH_TOKEN: "ghs_secret" })).includes("ghs_secret"));
	assert.deepEqual(mod.secretNamesOf({ PI_PROVIDER: "anthropic", PI_JOB_LAYOUT: "sandbox", HOME: "/home/pi", ANTHROPIC_API_KEY: "k", EMPTY: "", "bad-name": "v" }), ["ANTHROPIC_API_KEY"]);
});

test("the boot's reaper on its own sweeps what the bundle's would, through the gateway it names (#684)", { skip }, async () => {
	const reaping = fakeOpenshell({ sandboxes: [{ name: mod.sandboxNameOf("pi-job-old"), phase: "Ready", labels: {} }] });
	reaping.state.providers = [{ name: mod.sandboxNameOf("pi-job-old") }];
	const seen = [];
	const exec = (bin, args, opts) => (seen.push(args), reaping.exec(bin, args.slice(2), opts));
	assert.deepEqual(await mod.makeOpenshellReaper({ gateway: "lab", exec, delay: async () => {} })(), { reaped: true });
	assert.ok(seen.every((a) => a[0] === "--gateway" && a[1] === "lab"));
	assert.ok(reaping.state.calls.some((c) => c[1] === "sandbox" && c[2] === "delete"));
	assert.ok(reaping.state.calls.some((c) => c[1] === "provider" && c[2] === "delete"));
	assert.deepEqual(await mod.makeOpenshellReaper({ exec: async () => Promise.reject(new Error("down")) })(), { reaped: false });
});

test("the boot's release judgement: the tested CLI and gateway pass, another release refuses, a silent CLI is transient, a gateway down refuses nothing (#684)", { skip }, async () => {
	const answers = (version, status) => async (_bin, args) => {
		if (args.includes("--version")) return version === null ? Promise.reject(new Error("ENOENT")) : { stdout: `openshell ${version}\n` };
		if (args.includes("status")) return { stdout: JSON.stringify(status) };
		throw new Error(`unexpected ${args.join(" ")}`);
	};
	const up = { status: "connected", server: "https://127.0.0.1:17670", version: mod.OPENSHELL_TESTED_VERSION };
	assert.deepEqual(await mod.openshellBootVersions({ exec: answers(mod.OPENSHELL_TESTED_VERSION, up) }), { gatewayLocal: true });
	// Issue #712: a gateway elsewhere boots (each job refuses it by name) and says so, for the registry row's word.
	assert.deepEqual(await mod.openshellBootVersions({ exec: answers(mod.OPENSHELL_TESTED_VERSION, { ...up, server: "https://gw.example:17670" }) }), { gatewayLocal: false });
	const cli = await mod.openshellBootVersions({ exec: answers("0.1.5", up) });
	assert.equal(cli.transient, false);
	assert.match(cli.refusal, /CLI is 0\.1\.5, not 0\.1\.4/);
	const gw = await mod.openshellBootVersions({ exec: answers(mod.OPENSHELL_TESTED_VERSION, { ...up, version: "0.2.0" }) });
	assert.equal(gw.transient, false);
	assert.match(gw.refusal, /gateway runs 0\.2\.0/);
	assert.equal((await mod.openshellBootVersions({ exec: answers(null, up) })).transient, true);
	assert.deepEqual(await mod.openshellBootVersions({ exec: answers(mod.OPENSHELL_TESTED_VERSION, { status: "error" }) }), { gatewayDown: true });
	const calls = [];
	await mod.openshellBootVersions({ gateway: "lab", exec: async (bin, args) => (calls.push(args), answers(mod.OPENSHELL_TESTED_VERSION, up)(bin, args)) });
	assert.ok(calls.every((a) => a[0] === "--gateway" && a[1] === "lab"));
});

test("issue #967: a declared API key is the job's only credential, so the worker's own token does not refuse it on this venue", { skip }, async () => {
	// The job runs on the trigger's value, which buildContainerEnv writes in place of the host's and the processor judged
	// (a subscription token is refused there): the host's OAuth token, or a token in its key, is not this job's credential.
	const declared = { ...JOB, secrets: { ANTHROPIC_API_KEY: "op://ci/a/key" } };
	for (const hostEnv of [{ ANTHROPIC_OAUTH_TOKEN: "t" }, { ANTHROPIC_API_KEY: "sk-ant-oat01-x" }]) {
		assert.notEqual((await bundle(fakeOpenshell(), { hostEnv }).observationPreflight(declared)).venueRefused?.reason, "openshell-credential-reads-value", JSON.stringify(Object.keys(hostEnv)));
		// Without a declaration (here: the name is on PI_FORWARD_ENV, so the host's value claims it) the host is the credential.
		assert.equal((await bundle(fakeOpenshell(), { hostEnv, forwardEnv: ["ANTHROPIC_API_KEY"] }).observationPreflight(declared)).venueRefused?.reason, "openshell-credential-reads-value");
		assert.equal((await bundle(fakeOpenshell(), { hostEnv }).observationPreflight(JOB)).venueRefused?.reason, "openshell-credential-reads-value");
	}
});

test("a provider that reads its key's value is refused before spend; recover is refused unless the job is local; an untested gateway is refused per job (#684 review)", { skip }, async () => {
	for (const provider of mod.VALUE_READING_PROVIDERS) {
		const r = await bundle(fakeOpenshell()).observationPreflight({ ...JOB, provider });
		assert.equal(r.venueRefused?.reason, "openshell-credential-reads-value", provider);
	}
	assert.equal((await bundle(fakeOpenshell(), { hostEnv: { ANTHROPIC_API_KEY: "sk-ant-oat01-x" } }).observationPreflight(JOB)).venueRefused?.reason, "openshell-credential-reads-value");
	assert.equal((await bundle(fakeOpenshell(), { hostEnv: { ANTHROPIC_OAUTH_TOKEN: "t" } }).observationPreflight(JOB)).venueRefused?.reason, "openshell-credential-reads-value");
	assert.equal((await bundle(fakeOpenshell(), { hostEnv: { ANTHROPIC_API_KEY: "sk-ant-api03-x" } }).observationPreflight(JOB)).venueRefused, undefined, "an API key is sent as it is");
	assert.equal((await bundle(fakeOpenshell()).observationPreflight({ ...JOB, recover: true })).venueRefused?.reason, "openshell-recover-unsupported");
	assert.equal((await bundle(fakeOpenshell()).observationPreflight({ ...JOB, kind: "local", recover: true })).venueRefused, undefined, "a local job runs unarmed, as everywhere");
	const untested = await bundle(fakeOpenshell({ status: { status: "connected", server: "https://127.0.0.1:17670", version: "0.1.5" } })).observationPreflight(JOB);
	assert.equal(untested.venueRefused?.reason, "openshell-gateway-untested");
	for (const reason of ["openshell-credential-reads-value", "openshell-gateway-untested", "openshell-recover-unsupported"]) assert.equal(typeof mod.OPENSHELL_REFUSALS[reason], "string", reason);
});

test("a secret no provider can carry reaches neither the provider nor the exec argv, and is named in the log (#684 review H1)", { skip }, async () => {
	const long = "A".repeat(130);
	const args = mod.openshellExecArgs({ name: "pi-job-sx", env: { PI_PROVIDER: "anthropic", "bad-name": "secretvalue", [long]: "longsecret", ANTHROPIC_API_KEY: "k" } });
	assert.ok(!args.join(" ").includes("secretvalue") && !args.join(" ").includes("longsecret") && !args.join(" ").includes("=k"));
	assert.ok(args.includes("PI_PROVIDER=anthropic"));
	assert.deepEqual(mod.unbindableSecretNamesOf({ "bad-name": "v", [long]: "v", OK_NAME: "v", PI_PROVIDER: "x" }), ["bad-name", long]);
});

test("a gone sandbox's provider is deleted by the gone-check (#684 review M3)", { skip }, async () => {
	const fake = fakeOpenshell({ sandboxes: [] });
	assert.equal(await bundle(fake).containerGone("pi-job-gone"), true);
	await new Promise((r) => setImmediate(r));
	assert.ok(fake.state.calls.some((c) => c[1] === "provider" && c[2] === "delete" && c[3] === mod.sandboxNameOf("pi-job-gone")));
});

test("the live transcript over the exec's stderr (#686): PI_TRANSCRIPT on --env, the opener on the stdio source, the records verified and kept out of the output", { skip }, async () => {
	const fake = fakeOpenshell();
	fake.state.stderr = (key) => {
		const records = transcriptRecord(key, "pi-job-j1", 1, "b", 0) + transcriptRecord(key, "pi-job-j1", 2, "l", 19, Buffer.from('{"type":"session"}'));
		return ["openshell: a line of its own\n", records.slice(0, 9), records.slice(9)];
	};
	const opened = [];
	const pushed = [];
	const output = [];
	const openLiveTranscript = (args) => (opened.push(args), { start() {}, finish: async () => {}, push: (l) => pushed.push(l.toString()), skip() {}, reset() {}, progressSummary: () => null });
	const dirs = jobDirs();
	const b = bundle(fake, { openLiveTranscript, onOutput: (c) => output.push(String(c)) });
	await b.runContainer({ job: JOB, prepared: { jobDir: dirs.jobDir, workspace: dirs.workspace, live: dirs.live }, name: "pi-job-j1", signal: new AbortController().signal, exitAuth: true, transcriptStderr: true, jobId: "j1" });
	const execOf = (state) => state.calls.find((c) => c[1] === "sandbox" && c[2] === "exec");
	const execCall = execOf(fake.state);
	assert.ok(execCall.includes("PI_TRANSCRIPT=stderr"), "a structural name, so it rides the exec's --env and is never a provider placeholder");
	assert.equal(opened.length, 1);
	assert.equal(opened[0].source, "stdio");
	assert.deepEqual(pushed, ['{"type":"session"}']);
	assert.equal(output.join(""), "openshell: a line of its own\n");
	// Without the image's capability: no variable, no publisher, and the skip said by name.
	const logs = [];
	const fake2 = fakeOpenshell();
	await bundle(fake2, { openLiveTranscript, log: (e, f) => logs.push([e, f]) }).runContainer({ job: JOB, prepared: { jobDir: dirs.jobDir, workspace: dirs.workspace, live: dirs.live }, name: "pi-job-j2", signal: new AbortController().signal, exitAuth: true, jobId: "j2" });
	assert.ok(!execOf(fake2.state).includes("PI_TRANSCRIPT=stderr"));
	assert.deepEqual(logs.filter(([e]) => e === "live_transcript_skipped"), [["live_transcript_skipped", { container: "pi-job-j2", reason: "no-capability" }]]);
	assert.equal(opened.length, 1);
});

test("steering over the exec's stdin (#686 part 2): the relay opener handed through, PI_EXIT_AUTH=stdin-frames on --env, frame 1 written and the pipe kept open; without steerStdin the old skip", { skip }, async () => {
	const fake = fakeOpenshell();
	const opened = [];
	const openInboxRelay = (args) => (opened.push(args), { start: async () => {}, afterBaseline() {}, delivered: async () => {}, stop: async () => ({}), attach() {} });
	const openLiveTranscript = () => ({ start() {}, finish: async () => {}, setBaseline() {}, push() {}, skip() {}, reset() {}, progressSummary: () => null });
	const dirs = jobDirs();
	const logs = [];
	const b = bundle(fake, { openLiveTranscript, openInboxRelay, log: (e, f) => logs.push([e, f]) });
	const steerJob = { ...JOB, steer: true };
	const result = await b.runContainer({ job: steerJob, prepared: { jobDir: dirs.jobDir, workspace: dirs.workspace, live: dirs.live }, name: "pi-job-j1", signal: new AbortController().signal, exitAuth: true, transcriptStderr: true, steerStdin: true, jobId: "j1" });
	const execOf = (state) => state.calls.find((c) => c[1] === "sandbox" && c[2] === "exec");
	assert.ok(execOf(fake.state).includes("PI_EXIT_AUTH=stdin-frames"), "a structural name on the exec's --env");
	assert.ok(execOf(fake.state).includes("PI_STEER=1"));
	assert.equal(opened.length, 1);
	assert.equal(opened[0].frames.macRunId, "pi-job-j1");
	assert.equal(fake.state.stdinWrites.length, 1, "frame 1");
	assert.equal(JSON.parse(fake.state.stdinWrites[0].subarray(4).toString()).t, "key");
	assert.deepEqual(fake.state.stdin, [], "not ended at the spawn: the relay owns the pipe");
	assert.equal(result.steerSkipped, undefined);
	// The image without steerStdin: unsteered, exactly as before this part.
	const fake2 = fakeOpenshell();
	const r2 = await bundle(fake2, { openLiveTranscript, openInboxRelay, log: (e, f) => logs.push([e, f]) }).runContainer({ job: steerJob, prepared: { jobDir: dirs.jobDir, workspace: dirs.workspace, live: dirs.live }, name: "pi-job-j2", signal: new AbortController().signal, exitAuth: true, transcriptStderr: true, jobId: "j2" });
	assert.equal(r2.steerSkipped, "venue-copies");
	assert.ok(execOf(fake2.state).includes("PI_EXIT_AUTH=stdin"));
	assert.ok(!execOf(fake2.state).some((a) => a === "PI_STEER=1"));
	assert.equal(opened.length, 1);
});

// Issue #704 part 3: a project secret bundle on this venue. The processor hands the venue its `bundleKeys`
// (`{ endpoints, plain }`), and its values ride `secrets` as every secret's do.
const BUNDLE_KEYS = { endpoints: { STRIPE_KEY: { host: "api.stripe.com", auth: "bearer" } }, plain: ["DB_URL"] };
const BUNDLE_SECRETS = { STRIPE_KEY: "sk_bundle_value_0003", DB_URL: "postgres://plain_value_0004" };
const runBundled = (fake, over = {}, call = {}) => {
	const dirs = jobDirs();
	// What the job directory held when it was uploaded: the bundle env file, read at that moment (review round 1, H1).
	const inner = fake.exec;
	const exec = async (bin, args, opts) => {
		const rest = args[0] === "--gateway" ? args.slice(2) : args;
		if (rest[0] === "sandbox" && rest[1] === "upload" && rest[4] === "/sandbox") {
			const file = join(rest[3], "bundle-env.json");
			if (existsSync(file)) fake.state.bundleEnv = { text: readFileSync(file, "utf8"), mode: statSync(file).mode & 0o777 };
		}
		return inner(bin, args, opts);
	};
	fake = { ...fake, exec };
	const b = bundle(fake, { readAllowlist: () => ["api.anthropic.com", "api.stripe.com", ".github.com"], hostEnv: { ANTHROPIC_API_KEY: "sk-ant-real-provider-key-0001" }, delay: async () => {}, ...over });
	return { dirs, run: b.runContainer({ job: { ...JOB, repo: "acme/widget" }, token: "ghs_real_forge_token_0002", prepared: { jobDir: dirs.jobDir, workspace: dirs.workspace, live: dirs.live }, name: "pi-job-j1", signal: new AbortController().signal, exitAuth: true, secrets: BUNDLE_SECRETS, bundleKeys: BUNDLE_KEYS, ...call }) };
};

test("bundle (#704 part 3): an endpoint variable is its host's own provider key, bound to that host's endpoints only; a plain one goes by file, never the exec; the job's provider keeps the rest", { skip }, async () => {
	const fake = fakeOpenshell();
	const { dirs, run } = runBundled(fake);
	assert.equal((await run).code, 0);
	const sb = mod.sandboxNameOf("pi-job-j1");
	const hostProvider = `${sb}-b0`;
	// Two profiles: the job's own, unchanged in shape, without either bundle variable; the host's, with its auth said.
	assert.deepEqual(fake.state.written.profiles.map((p) => [p.id, p.credentials.map((c) => c.env_vars[0]).sort()]), [
		[sb, ["ANTHROPIC_API_KEY", "GH_TOKEN", "GITHUB_TOKEN"]],
		[hostProvider, ["STRIPE_KEY"]],
	]);
	assert.deepEqual(fake.state.written.profiles[1].credentials[0], { name: "c0", env_vars: ["STRIPE_KEY"], required: true, auth_style: "bearer", header_name: "authorization" });
	assert.deepEqual(fake.state.made.map((p) => p.args[p.args.indexOf("--name") + 1]), [sb, hostProvider]);
	assert.equal(fake.state.made[1].env.STRIPE_KEY, "sk_bundle_value_0003", "the placeholder's value travels in the CLI's env");
	assert.equal(fake.state.made[0].env.STRIPE_KEY, undefined, "and only to its host's provider");
	assert.ok(fake.state.made[1].args.includes("pi.dispatch.owner=pi-dispatch"), "labelled, so the reaper finds it");
	// The bindings: api.stripe.com to the host's provider, every other endpoint to the job's.
	for (const rule of Object.values(fake.state.written.policy.network_policies)) {
		for (const e of rule.endpoints) assert.deepEqual(e.credential_binding, { provider: e.host === "api.stripe.com" ? hostProvider : sb }, e.host);
	}
	const create = fake.state.calls.find((c) => c[1] === "sandbox" && c[2] === "create");
	assert.deepEqual(create.flatMap((a, i) => (a === "--provider" ? [create[i + 1]] : [])), [sb, hostProvider]);
	// Review round 1, H1: the plain variable is in the job directory's bundle-env.json (0600) when it is uploaded, and the
	// exec carries only the flag: no bundle value, and no other value, on any argv (the gateway logs an exec's env).
	assert.deepEqual(fake.state.bundleEnv, { text: `${JSON.stringify({ DB_URL: "postgres://plain_value_0004" })}\n`, mode: 0o600 });
	const execCall = fake.state.calls.find((c) => c[2] === "exec");
	const env = Object.fromEntries(execCall.flatMap((a, i) => (a === "--env" ? [execCall[i + 1].split(/=(.*)/s).slice(0, 2)] : [])));
	assert.equal(env.PI_BUNDLE_ENV, "1");
	assert.equal(env.DB_URL, undefined);
	assert.equal(env.STRIPE_KEY, undefined);
	for (const call of fake.state.calls) {
		const flat = call.join(" ");
		for (const v of ["postgres://plain_value_0004", "sk_bundle_value_0003", "sk-ant-real-provider-key-0001", "ghs_real_forge_token_0002"]) assert.ok(!flat.includes(v), `${v} on no argv: ${call.slice(0, 4).join(" ")}`);
	}
	assert.equal(existsSync(join(dirs.jobDir, "bundle-env.json")), false, "removed at teardown");
	// Teardown: the sandbox, then both providers and their profiles; no profile file left.
	const deletes = fake.state.calls.map((c) => c.slice(1, 4).join(" ")).filter((s) => / delete/.test(s));
	assert.deepEqual(deletes.slice(-5), [`sandbox delete ${sb}`, `provider delete ${sb}`, "provider profile delete", `provider delete ${hostProvider}`, "provider profile delete"]);
	assert.ok(deletes.slice(0, 4).join(" ").includes(hostProvider), "an earlier attempt's leftover of the host's provider is removed first too");
	for (const p of [sb, hostProvider]) assert.equal(existsSync(`${dirs.jobDir}.openshell-profile-${p}.json`), false, p);
});

test("the run's openshell facts (#712): the policy's hosts, the providers made and the keys they bind, on every path out of collectRun; none for a stage that never got there", { skip }, async () => {
	const fake = fakeOpenshell();
	const { run } = runBundled(fake);
	const result = await run;
	assert.equal(result.code, 0);
	// The job's own provider (ANTHROPIC_API_KEY, GH_TOKEN, GITHUB_TOKEN) and the bundle host's (STRIPE_KEY): two
	// providers, four placeholders. The plain DB_URL is a value by file, not a placeholder, so it is not counted.
	assert.deepEqual(result.openshell, { mode: "copy", ruleHosts: result.openshell.ruleHosts, providers: 2, placeholders: 4 });
	assert.deepEqual([...result.openshell.ruleHosts].sort(), ["*.github.com", "api.anthropic.com", "api.stripe.com", "github.com"]);
	const hosts = Object.values(fake.state.written.policy.network_policies).flatMap((r) => r.endpoints.map((e) => e.host));
	assert.deepEqual([...result.openshell.ruleHosts].sort(), [...new Set(hosts)].sort(), "exactly the written policy's endpoint hosts");
	assert.ok(!JSON.stringify(result.openshell).includes("acme/widget"), "the repository the push rule names is not taken");
	for (const v of Object.values(BUNDLE_SECRETS)) assert.ok(!JSON.stringify(result.openshell).includes(v));
	// Deny-all: no rule, no provider, nothing bound, and still said.
	const none = fakeOpenshell();
	const dirs = jobDirs();
	const bare = await bundle(none).runContainer({ job: JOB, prepared: { jobDir: dirs.jobDir, workspace: dirs.workspace, live: dirs.live }, name: "pi-job-j1", signal: new AbortController().signal });
	assert.deepEqual(bare.openshell, { mode: "copy", ruleHosts: [], providers: 0, placeholders: 0 });
	// A download that fails after the run keeps the facts on its (reclassified) result.
	const broken = fakeOpenshell({ failDownload: true });
	const dirs2 = jobDirs();
	const failed = await bundle(broken, { readAllowlist: () => ["api.anthropic.com"] }).runContainer({ job: JOB, prepared: { jobDir: dirs2.jobDir, workspace: dirs2.workspace, live: dirs2.live }, name: "pi-job-j2", signal: new AbortController().signal });
	assert.equal(failed.code, 1);
	assert.deepEqual(failed.openshell, { mode: "copy", ruleHosts: ["api.anthropic.com"], providers: 1, placeholders: 1 });
	// A create that fails never started: there is no result to carry anything.
	const refused = fakeOpenshell({ failCreate: true });
	const dirs3 = jobDirs();
	await assert.rejects(bundle(refused).runContainer({ job: JOB, prepared: { jobDir: dirs3.jobDir, workspace: dirs3.workspace, live: dirs3.live }, name: "pi-job-j3", signal: new AbortController().signal }), (err) => err.reason === "container-never-started");
});

test("bundle read-back (#704 part 3): exactly the layers this job attached, a missing or an extra one never starts the job", { skip }, async () => {
	const policy = { version: 1, network_policies: { a: { name: "a", endpoints: [{ host: "x" }] } }, filesystem_policy: { read_only: ["/var/log"], read_write: [] } };
	const [only] = mod.expectedPolicies(policy, { providers: ["pi-job-s0123456789a", "pi-job-s0123456789a-b0"] });
	assert.deepEqual(Object.keys(only.network_policies).sort(), ["_provider_pi_job_s0123456789a", "_provider_pi_job_s0123456789a_b0", "a"]);
	for (const tamper of [(body) => delete body.network_policies[Object.keys(body.network_policies).find((k) => k.endsWith("_b0"))], (body) => (body.network_policies._provider_someone = { name: "_provider_someone" })]) {
		const fake = fakeOpenshell();
		const exec = async (bin, args, opts) => {
			const out = await fake.exec(bin, args, opts);
			if (args[0] === "policy" && args[1] === "get" && !args.includes("--global")) {
				const doc = JSON.parse(out.stdout);
				tamper(doc.policy);
				return { stdout: JSON.stringify(doc), stderr: "" };
			}
			return out;
		};
		const { run } = runBundled({ ...fake, exec });
		await assert.rejects(run, (e) => e.reason === "container-never-started");
		assert.equal(fake.state.calls.some((c) => c[2] === "exec"), false, "never exec'd");
	}
});

test("judgeBundle (#704 part 3): the host must be exactly a policy endpoint, not under a wildcard, not the forge's", { skip }, () => {
	const network_policies = { a: { endpoints: [{ host: "api.stripe.com" }, { host: "github.com" }, { host: "api.github.com" }] }, w: { endpoints: [{ host: "example.org" }, { host: "*.example.org" }] }, m: { endpoints: [{ host: "llm.internal", port: 8080 }] } };
	const judge = (host, extra = {}) => mod.judgeBundle({ endpoints: { K: { host, auth: "bearer" } }, network: { network_policies }, credentialHosts: mod.credentialHostsOf({}), ...extra });
	assert.deepEqual(judge("api.stripe.com"), { ok: true });
	assert.deepEqual(judge("api.unlisted.com"), { refused: "openshell-bundle-endpoint-not-allowed", name: "K", host: "api.unlisted.com" });
	assert.deepEqual(judge("api.example.org"), { refused: "openshell-bundle-endpoint-not-allowed", name: "K", host: "api.example.org" }, "admitted only by a wildcard");
	assert.equal(judge("example.org").refused, undefined, "the apex is its own endpoint, which a single-label wildcard does not cover");
	for (const host of ["github.com", "api.github.com"]) assert.equal(judge(host).refused, "openshell-bundle-endpoint-shared", host);
	assert.deepEqual(judge("llm.internal"), { ok: true }, "a model endpoint's host is not the forge's: claimable (credentialHostsOf says why)");
	assert.ok(mod.credentialHostsOf({ forgeHosts: { gitlab: "https://git.acme.test/api/v4", forgejo: null } }).has("git.acme.test"), "a configured instance's host");
	assert.deepEqual(mod.judgeBundle({ endpoints: {}, network: { network_policies: {} } }), { ok: true }, "no endpoints, nothing to bind");
});

test("judgeBundle (#704 part 3): with the variables, an undelivered endpoint name, a name the sandbox sets, and what the gateway cannot carry each refuse by name", { skip }, () => {
	const network = { network_policies: { a: { endpoints: [{ host: "api.stripe.com" }, { host: "api.other.com" }] } } };
	const endpoints = { STRIPE_KEY: { host: "api.stripe.com", auth: "bearer" } };
	const judge = (vars, extra = {}) => mod.judgeBundle({ endpoints, vars, network, ...extra });
	const capable = { capabilities: ["bundleEnvFile"] };
	assert.deepEqual(judge({ STRIPE_KEY: "s", DB_URL: "d", FLAG: "on" }, capable), { ok: true, placeholders: 1, plain: 2, placeholderNames: ["STRIPE_KEY"] });
	assert.deepEqual(judge({ DB_URL: "d" }), { refused: "openshell-bundle-endpoint-unknown", name: "STRIPE_KEY" });
	// Review round 1, M2: a shadowed endpoint name is still its host's placeholder, with the trigger's value.
	assert.deepEqual(judge({ DB_URL: "d" }, { shadowed: ["STRIPE_KEY"], ...capable }), { ok: true, placeholders: 1, plain: 1, placeholderNames: [] }, "shadowed by run.secrets is not unknown");
	// Review round 1, H1: plain variables go by file, which only an image declaring bundleEnvFile reads.
	assert.deepEqual(judge({ STRIPE_KEY: "s", DB_URL: "d" }), { refused: "openshell-bundle-image-too-old", name: null });
	assert.deepEqual(judge({ STRIPE_KEY: "s", DB_URL: "d" }, { capabilities: ["steerStdin"] }), { refused: "openshell-bundle-image-too-old", name: null });
	assert.deepEqual(judge({ STRIPE_KEY: "s" }), { ok: true, placeholders: 1, plain: 0, placeholderNames: ["STRIPE_KEY"] }, "no plain variable, no file, any image");
	for (const taken of ["OPENSHELL_THING", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "GIT_CONFIG_COUNT", "grpc_proxy"]) {
		assert.deepEqual(judge({ STRIPE_KEY: "s", [taken]: "v" }), { refused: "openshell-bundle-name-taken", name: taken }, taken);
	}
	// Review round 1, M1 and L1: a plain value meets no exec limit any more, a PEM and a large value included.
	assert.equal(judge({ STRIPE_KEY: "s", PEM: "-----BEGIN\nx\n-----END" }, capable).ok, true);
	assert.equal(judge({ STRIPE_KEY: "s", BIG: "x".repeat(64 * 1024) }, capable).ok, true);
	assert.deepEqual(judge({ STRIPE_KEY: "x".repeat(8193) }), { refused: "openshell-bundle-unpassable", name: "STRIPE_KEY" }, "a placeholder over a provider value's 8 KiB");
	// A multi-line value is fine as a placeholder: it never reaches an argv.
	assert.equal(judge({ STRIPE_KEY: "line1\nline2" }).ok, true);
	const many = Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`K${i}`, { host: "api.stripe.com", auth: "basic" }]));
	assert.equal(mod.judgeBundle({ endpoints: many, vars: Object.fromEntries(Object.keys(many).map((k) => [k, "v"])), network }).refused, "openshell-bundle-unpassable", "33 placeholders for one host");
	const hosts = Object.fromEntries(Array.from({ length: 32 }, (_, i) => [`H${i}`, { host: `h${i}.test`, auth: "bearer" }]));
	const wide = { network_policies: { a: { endpoints: Object.values(hosts).map((e) => ({ host: e.host })) } } };
	assert.equal(mod.judgeBundle({ endpoints: hosts, network: wide }).refused, "openshell-bundle-unpassable", "32 hosts and the job's own provider is 33");
	assert.equal(mod.judgeBundle({ endpoints: Object.fromEntries(Object.entries(hosts).slice(0, 31)), network: wide }).ok, true, "31 hosts fit");
});

test("bundleGate (#704 part 3): the venue's own refusal with its fixed sentence and the names in the log, before any sandbox; an unreadable source retries", { skip }, async () => {
	const fake = fakeOpenshell();
	const logs = [];
	const b = bundle(fake, { readAllowlist: () => ["api.anthropic.com"], log: (e, f) => logs.push([e, f]) });
	const job = { ...JOB, repo: "acme/widget" };
	const r = await b.bundleGate(job, { endpoints: { STRIPE_KEY: { host: "api.stripe.com", auth: "bearer" } }, vars: null });
	assert.equal(r.venueRefused.reason, "openshell-bundle-endpoint-not-allowed");
	assert.equal(r.venueRefused.comment, mod.OPENSHELL_REFUSALS["openshell-bundle-endpoint-not-allowed"]);
	assert.ok(!r.venueRefused.comment.includes("STRIPE_KEY") && !r.venueRefused.comment.includes("api.stripe.com"), "the comment names neither");
	assert.deepEqual(logs.find(([e]) => e === "refused_openshell_bundle")[1], { reason: "openshell-bundle-endpoint-not-allowed", name: "STRIPE_KEY", host: "api.stripe.com" });
	assert.equal(fake.state.calls.length, 0, "a pure read of the deployment's sources: no gateway call, no sandbox");
	// A configured forge instance's host is the forge token's.
	const forge = bundle(fake, { readAllowlist: () => ["git.acme.test"], forgeHosts: { gitlab: "https://git.acme.test" } });
	assert.equal((await forge.bundleGate(job, { endpoints: { K: { host: "git.acme.test", auth: "bearer" } } })).venueRefused.reason, "openshell-bundle-endpoint-shared");
	assert.deepEqual(await bundle(fake, { readAllowlist: () => ["api.stripe.com"] }).bundleGate(job, { endpoints: BUNDLE_KEYS.endpoints, vars: BUNDLE_SECRETS, capabilities: ["bundleEnvFile"] }), { ok: true, placeholders: 1, plain: 1, placeholderNames: ["STRIPE_KEY"] });
	// Review round 1, H2: the processor's credential hosts (a model's composed baseUrl, a model endpoint, an MCP server).
	const modelHost = bundle(fake, { readAllowlist: () => ["api.anthropic.com"] });
	assert.equal((await modelHost.bundleGate(job, { endpoints: { K: { host: "api.anthropic.com", auth: "bearer" } }, credentialHosts: ["api.anthropic.com"] })).venueRefused.reason, "openshell-bundle-endpoint-shared");
	const down = bundle(fake, { readAllowlist: () => { throw new Error("EACCES"); } });
	assert.deepEqual(await down.bundleGate(job, { endpoints: BUNDLE_KEYS.endpoints }), { unavailable: true });
	assert.equal(mod.OPENSHELL_REFUSALS["openshell-bundle-unsupported"], undefined, "part 2's refusal is retired");
});

test("bundleProviderPlan (#704 part 3): one provider per bundle host, sorted, the job's keeps the rest, and a key in two places is a collision by name", { skip }, async () => {
	const env = { PI_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "k", A: "1", B: "2", C: "3", D: "4" };
	const plan = mod.bundleProviderPlan({ name: "pi-job-s0123456789a", env, bundleKeys: { endpoints: { B: { host: "z.test", auth: "basic" }, A: { host: "a.test", auth: "header:X-Api-Key" }, C: { host: "a.test", auth: "bearer" } }, plain: ["D"] } });
	assert.deepEqual(plan, {
		job: { name: "pi-job-s0123456789a", keys: ["ANTHROPIC_API_KEY"] },
		bundles: [
			{ name: "pi-job-s0123456789a-b0", host: "a.test", keys: ["A", "C"], auth: { A: "header:X-Api-Key", C: "bearer" } },
			{ name: "pi-job-s0123456789a-b1", host: "z.test", keys: ["B"], auth: { B: "basic" } },
		],
		plain: ["D"],
	});
	assert.deepEqual(mod.providerProfileFor("p", ["A"], { auth: { A: "header:X-Api-Key" } }).credentials[0], { name: "c0", env_vars: ["A"], required: true, auth_style: "header", header_name: "x-api-key" });
	assert.deepEqual(mod.bundleAuthFields("basic"), { auth_style: "basic" });
	assert.deepEqual(mod.bundleProviderPlan({ name: "pi-job-s0123456789a", env, bundleKeys: { endpoints: { A: { host: "a.test", auth: "bearer" } }, plain: ["A"] } }), { collision: "A" });
	// The stage refuses such a plan as infrastructure, before any sandbox or provider exists.
	const fake = fakeOpenshell();
	const { run } = runBundled(fake, {}, { bundleKeys: { endpoints: BUNDLE_KEYS.endpoints, plain: ["STRIPE_KEY"] } });
	await assert.rejects(run, (e) => e.reason === "container-never-started");
	assert.equal(fake.state.calls.some((c) => (c[1] === "sandbox" && c[2] === "create") || (c[1] === "provider" && c[2] === "create")), false);
	// A job with no bundle plans #684's one provider, exactly.
	assert.deepEqual(mod.bundleProviderPlan({ name: "n", env }), { job: { name: "n", keys: ["ANTHROPIC_API_KEY", "A", "B", "C", "D"] }, bundles: [], plain: [] });
	// Review round 1, M2: a declared name whose env value is a run.secrets one (it shadowed the bundle's) still goes into
	// its host's provider, so the winning value resolves at the host the reviewed file binds the name to.
	const shadowedPlan = mod.bundleProviderPlan({ name: "n", env: { STRIPE_KEY: "sk_trigger_value" }, bundleKeys: { endpoints: { STRIPE_KEY: { host: "api.stripe.com", auth: "bearer" } }, plain: [] } });
	assert.deepEqual([shadowedPlan.job.keys, shadowedPlan.bundles.map((b) => [b.host, b.keys])], [[], [["api.stripe.com", ["STRIPE_KEY"]]]]);
});

test("bundle providers are reaped (#704 part 3): the boot sweep and the gone-check find <sandbox>-b<n> by the owner label, nobody else's", { skip }, async () => {
	const sb = mod.sandboxNameOf("pi-job-old");
	const reaping = fakeOpenshell();
	reaping.state.providers = [{ name: sb }, { name: `${sb}-b0` }, { name: `${sb}-b12` }, { name: "someone-elses-b0" }, { name: `${sb}-bx` }];
	assert.deepEqual(await bundle(reaping, { delay: async () => {} }).reap(), { reaped: true });
	assert.deepEqual(reaping.state.calls.filter((c) => c[1] === "provider" && c[2] === "delete").map((c) => c[3]), [sb, `${sb}-b0`, `${sb}-b12`]);
	assert.ok(mod.isJobProviderName(`${sb}-b3`) && !mod.isJobProviderName("pi-job-old-b3") && !mod.isJobProviderName(null));
	// Review round 1, L4: a profile left without a provider (an import, then a crash) is swept by its name too, never
	// a profile outside the job namespace.
	const profiled = fakeOpenshell();
	profiled.state.profiles = [{ id: `${sb}-b1` }, { id: sb }, { id: "anthropic" }, { id: "someone-elses-b0" }];
	assert.deepEqual(await bundle(profiled, { delay: async () => {} }).reap(), { reaped: true });
	assert.deepEqual(profiled.state.calls.filter((c) => c[1] === "provider" && c[2] === "profile" && c[3] === "delete").map((c) => c[4]), [`${sb}-b1`, sb]);
	const gone = fakeOpenshell({ sandboxes: [] });
	const other = mod.sandboxNameOf("pi-job-other");
	gone.state.providers = [{ name: `${mod.sandboxNameOf("pi-job-gone")}-b0` }, { name: `${other}-b0` }];
	assert.equal(await bundle(gone).containerGone("pi-job-gone"), true);
	for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
	const deleted = gone.state.calls.filter((c) => c[1] === "provider" && c[2] === "delete").map((c) => c[3]);
	assert.deepEqual(deleted, [mod.sandboxNameOf("pi-job-gone"), `${mod.sandboxNameOf("pi-job-gone")}-b0`], "its own bundle provider, not another sandbox's");
});

test("bundle: the redactor still holds a placeholder variable's real value, and no bundle value rides the exec (#704 part 3, review round 1)", { skip }, async () => {
	const args = mod.openshellExecArgs({ name: "pi-job-sx", env: { PI_PROVIDER: "anthropic", PI_BUNDLE_ENV: "1", STRIPE_KEY: "s3cret", DB_URL: "plainval", OTHER_SECRET: "o" } });
	assert.ok(args.includes("PI_BUNDLE_ENV=1"), "the flag is a non-secret name");
	assert.ok(!args.join(" ").includes("plainval") && !args.join(" ").includes("s3cret") && !args.join(" ").includes("=o"));
	const { secretValuesOf } = await import("../src/redact-secrets.mjs");
	assert.ok(secretValuesOf({ STRIPE_KEY: "s3cret-value-long", DB_URL: "plainval-long" }, []).includes("s3cret-value-long"), "a placeholder variable's value is in the env the redactor is built from");
});

test("final review round: the PI_ prefix and the sandbox's session names are refused before spend, and the runner's backstop list covers every name this gate refuses", { skip }, async () => {
	const network = { network_policies: { a: { endpoints: [{ host: "api.stripe.com" }] } } };
	for (const name of ["PI_ANYTHING", "USER", "SHELL", "TERM", "LOGNAME"]) {
		assert.deepEqual(mod.judgeBundle({ endpoints: {}, vars: { [name]: "v" }, network, capabilities: ["bundleEnvFile"] }), { refused: "openshell-bundle-name-taken", name }, name);
	}
	const { BUNDLE_ENV_PROTECTED } = await import("../../image/runner/src/bundle-env.mjs");
	for (const name of mod.OPENSHELL_SET_ENV_NAMES) assert.ok(BUNDLE_ENV_PROTECTED.includes(name), `${name}: refused by the worker's gate, so the runner's backstop must protect it too`);
});

test("final review round: a refused profile import leaves no profile file beside the job dir", { skip }, async () => {
	const fake = fakeOpenshell();
	fake.state.failImport = true;
	const dirs = jobDirs();
	await assert.rejects(bundle(fake, { readAllowlist: () => ["api.anthropic.com"] }).runContainer({ job: JOB, prepared: { jobDir: dirs.jobDir, workspace: dirs.workspace, live: dirs.live }, name: "pi-job-j1", signal: new AbortController().signal }), (e) => e.reason === "container-never-started");
	assert.equal(fake.state.profileFilesSeen.length, 1);
	assert.equal(existsSync(fake.state.profileFilesSeen[0]), false);
});

test("the policy's two lists are read for the job that starts, so one project's hosts are never another's (#1416)", { skip }, async () => {
	const asked = [];
	const read = (list, hosts) => (job) => { asked.push([list, job?.repo ?? null]); return hosts(job); };
	const refused = await bundle(fakeOpenshell(), { readAllowlist: read("allow", (job) => (job?.repo === "acme/web" ? [".example.com"] : ["api.anthropic.com"])), readBlocklist: read("block", () => ["ads.example.com"]) }).observationPreflight({ kind: "github", repo: "acme/web" });
	assert.equal(refused.venueRefused.reason, "openshell-egress-untranslatable");
	assert.deepEqual(asked, [["allow", "acme/web"], ["block", "acme/web"]]);
});
