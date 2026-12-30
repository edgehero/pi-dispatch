/**
 * `pi-dispatch setup listen` (issue #1762, `REQ-BROWSER-FIRST-RUN-SETUP`): once the setup talk connected a forge, this machine hears of what
 * happens there. The receiver becomes a service, with the GitHub poller in it where GitHub cannot reach this machine, and both services start
 * again, since they read the forge's key when they start.
 *
 * It is `setup ready`'s second half and stands on the same yes: on a deployment without one it refuses, since restarting a worker that has
 * jobs is a person's own press. How it ended is `setup-listen.json`, a file of its own, because `setup ready` may still be writing its own.
 * Each step is the setup host's ordinary one, and a second run does what is left.
 */
import { randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { readEnvAssignments, updateEnvFile } from "./env-file.mjs";
import { setupDeploymentIdentity } from "./setup-lock.mjs";
import { REPOS_RE, SETUP_LISTEN_FILE, readSetupListen, readSetupReady } from "./setup-files.mjs";

export * from "./setup-files.mjs";

/** 0 it hears; 1 a step failed, and the file says which; 2 there is no yes to stand on. */
export async function runSetupListen({ input = null, env = process.env, cwd = process.cwd(), fs = nodeFs, platform = process.platform, uid = process.geteuid?.(), pid = process.pid, now = Date.now, random = randomBytes, out = (text) => process.stdout.write(text), setupHost = null } = {}) {
	const dir = setupDeploymentIdentity(cwd, { fs, uid })?.path ?? null;
	const ready = dir === null ? null : readSetupReady(dir, { fs, uid });
	if (ready === null) { out("setup listen: this deployment has no yes from `pi-dispatch up --console` to go on with; install the receiver from Services.\n"); return 2; }
	// `{ repos }` on stdin: the repositories of GitHub this machine is to hear of, null for all it may open. Without it the list stays as it is.
	let wants;
	try { let text = ""; for await (const chunk of input ?? []) { text += chunk; if (text.length > 4096) break; } const asked = text === "" ? null : JSON.parse(text).repos; if (asked === null && text !== "") wants = null; else if (Array.isArray(asked) && REPOS_RE.test(asked.join(","))) wants = asked.join(","); } catch { /* the same as nothing */ }
	// What this wrote before is this's to change. A list of a person's own is not.
	let ours = readSetupListen(dir, { fs, uid })?.repos ?? null;
	const save = (state, reason) => {
		const path = join(dir, SETUP_LISTEN_FILE), tmp = `${path}.${random(4).toString("hex")}.tmp`;
		fs.writeFileSync(tmp, `${JSON.stringify({ v: 1, at: now(), pid: state === "working" ? pid : null, state, ...(ours === null ? {} : { repos: ours }), ...(reason ? { reason } : {}) })}\n`, { mode: 0o600, flag: "wx" });
		fs.renameSync(tmp, path);
	};
	const stop = (reason, why) => { out(`setup listen: ${why}\n`); save("failed", reason); return 1; };
	if (ready.parts.worker.state !== "ready") return stop("busy", "the worker is not there yet");
	save("working");
	const envPath = join(dir, ".env");
	try {
		const at = readEnvAssignments(String(fs.readFileSync(envPath, "utf8")), ["GITHUB_INGEST", "POLL_WITH_RECEIVER", "POLL_REPOS"]);
		// Only where the App delivers nothing, and never over what a person said: 0 or empty is their no.
		if (at.GITHUB_INGEST?.value === "poll" && at.POLL_WITH_RECEIVER === undefined) updateEnvFile(envPath, "POLL_WITH_RECEIVER", "1", { fs });
		const list = at.POLL_REPOS?.value ?? "";
		if (wants !== undefined && (list === "" || list === ours)) {
			if (wants !== null && list !== wants) updateEnvFile(envPath, "POLL_REPOS", wants, { fs, overwrite: true });
			else if (wants === null && list !== "") updateEnvFile(envPath, "POLL_REPOS", null, { fs, unset: true });
			ours = wants;
			save("working");
		}
	} catch (error) { return stop("settings", `the .env could not be written (${error?.code ?? "error"})`); }
	const host = setupHost ?? (await import("./setup-host.mjs")).runSetupHost;
	const step = async (operation) => {
		const request = (phase, more = {}) => host({ version: 1, id: random(16).toString("hex"), operation, phase, ...more }, { env, cwd: dir, fs, platform, uid });
		const plan = await request("plan");
		return plan.state === "planned" ? request("apply", { expected: plan.plan.digest }) : plan;
	};
	const ok = (got) => ["applied", "unchanged"].includes(got.state);
	let receiver = await step("setup-receiver-install");
	// One that is there was installed before: it reads its keys when it starts, so it starts again.
	if (receiver.reason === "service-exists") receiver = await step("setup-receiver-restart");
	if (!ok(receiver)) return stop(receiver.reason === "setup-busy" ? "busy" : "receiver", `the receiver's service: ${receiver.reason}`);
	const worker = await step("setup-worker-restart");
	if (!ok(worker)) return stop(worker.reason === "setup-busy" ? "busy" : "worker", `the worker's service: ${worker.reason}`);
	save("ready");
	return 0;
}
