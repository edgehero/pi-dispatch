/**
 * The real parts of the runtime of an agent that is not pi (issue #1843, `DES-AGENT-JOB`), put together once for the worker (`start.mjs`). No rule lives here: whether a job may start is `agent-runtime.mjs`'s to say.
 *
 * THE LIMITS ARE ASKED IN A CONTAINER OF THEIR OWN, as the agent's own user, with nothing of a job in it: no workspace, no token, no skill. The sign-in goes in on its stdin and comes back on its stdout, because asking may renew
 * it. It is of the very image the trial proved. NO LOG KEEPS WHAT IT SAYS (`--log-driver none`): a container's log would hold the whole sign-in, and for good where that log goes to the system's own. It has a way to the network, which it needs, past
 * the egress proxy: only its maker's own program runs in it. Where that program reports about itself to is closed there too.
 */
import { randomBytes } from "node:crypto";
import { spawn as nodeSpawn } from "node:child_process";
import { agentAuthDir, makeAgentAuth } from "./agent-auth.mjs";
import { AGENT_UID } from "./agent-holder.mjs";
import { makeAgentRuntime } from "./agent-runtime.mjs";
import { AGENT_NAMES, AGENT_VENUE_BINS, DEFAULT_AGENT } from "./agents.mjs";
import { TRIAL_AGENTS, agentHosts, agentReportsTo, readTrials } from "./agent-trial-record.mjs";
import { TRIAL_IMAGE_LABEL, TRIAL_MS, TRIAL_REPOSITORY, trialReasonOf } from "./agent-trial.mjs";
import { normalizeAntigravityUse } from "./agent-use.mjs";
import { HELPER_LABEL_KEY } from "./cpu-reserve.mjs";
import { makeDockerExec } from "./disk-docker.mjs";
import { PODMAN_PINNED_FLAGS } from "./docker-run.mjs";
import { makeDoctorSpawner } from "./doctor-spawner.mjs";
import { egressListed } from "./egress-names.mjs";
import { heldPrivateStore, privateStoreExposed } from "./private-store-boundary.mjs";

/** The program answers in seconds. What is left of this is a start on a busy machine. */
const ASK_MS = 150_000, ANSWER_MAX = 1024 * 1024;
/** How long a trial is not begun again by a job that waits for it, however it ended: one whose record is not the one the job looks for would be begun at every look. */
const AGAIN_MS = 10 * 60_000;
/** How many that ended well, one soon after the other on one image, and still left a job waiting for a trial, until no more is begun for an hour and such a job is refused. */
const IN_VAIN = 3, VAIN_MS = 60 * 60_000;

/** What the agent is asked with, `verb` "use" or "sign-in", as its own user and with no right a job has not. The answer is on stdout alone. */
export const agentAskArgs = ({ agent, bin, image, name, verb }) => [
	"run", "--rm", "-i", "--init", "--pull=never", "--log-driver", "none", ...agentReportsTo(agent).flatMap((host) => ["--add-host", `${host}:127.0.0.1`]), "--name", name, "--label", `${HELPER_LABEL_KEY}=agent-ask`, "--user", `${AGENT_UID}:${AGENT_UID}`, "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
	"--memory", "2g", "--pids-limit", "512", ...(bin === "podman" ? PODMAN_PINNED_FLAGS : []), "--entrypoint", "/opt/pi-dispatch/runner-node", image, "--disable-sigusr1", "/app/image/runner/agent-ask.mjs", agent, verb,
];
export const AGENT_ASK_PREFIX = "pi-dispatch-agent-ask";
export const agentAskName = (now = Date.now) => `${AGENT_ASK_PREFIX}-${Number(now()).toString(36)}-${randomBytes(4).toString("hex")}`;

/** `ask({ agent, bin, image, signIn })`: `{ signedIn, windows, signIn }`, or null where it did not say. What the program answered is read here and nowhere else, and is in no log. */
export function makeAgentAsk({ spawnFn = nodeSpawn, env, now = Date.now, timeoutMs = ASK_MS } = {}) {
	return ({ agent, bin, image, signIn }) => new Promise((resolve) => {
		const name = agentAskName(now), parts = [];
		let size = 0, late = null, done = false;
		const end = (answer) => { if (done) return; done = true; clearTimeout(late); resolve(answer); };
		const child = spawnFn(bin, agentAskArgs({ agent, bin, image, name, verb: "use" }), { stdio: ["pipe", "pipe", "ignore"], ...(env === undefined ? {} : { env }) });
		late = setTimeout(() => {
			child.kill("SIGKILL");
			// The container is no child of that command.
			void makeDockerExec({ spawn: spawnFn, bin, env })(["rm", "-f", name]);
			end(null);
		}, timeoutMs);
		child.once("error", () => end(null));
		child.stdout.on("data", (part) => { size += part.length; if (size <= ANSWER_MAX) parts.push(part); });
		child.once("close", (code) => {
			if (code !== 0 || size > ANSWER_MAX) return end(null);
			let said;
			try { said = JSON.parse(Buffer.concat(parts).toString("utf8")); } catch { return end(null); }
			end(said === null || typeof said !== "object" ? null : {
				signedIn: typeof said.signedIn === "boolean" ? said.signedIn : null,
				windows: said.usage === null || said.usage === undefined ? null : normalizeAntigravityUse(said.usage, { observedAt: Number(now()) }),
				signIn: typeof said.signIn === "string" ? said.signIn : null,
			});
		});
		child.stdin.on("error", () => {});
		child.stdin.end(JSON.stringify({ signIn }));
	});
}

/** The one trial at a time that a worker runs, for whoever asks: a job that waits for it and a person on Models share it. */
export const makeAgentTries = ({ cliPath, cwd, env, log, spawnFn }) => makeDoctorSpawner({ intervalMs: 0, events: { overlapped: "agent_trial_overlapped", spawnFailed: "agent_trial_failed", finished: "agent_trial_finished" }, cliPath, cwd, env, log, spawnFn, graceAtBound: true });

/** `startTrial(agent, image)`: `{ running, reason }`. One that failed is told why for a while, and not begun again at every look of a waiting job. `in-vain` where trials end well here and none of them is ever the one the job looks for. */
export function makeTrialStart({ tries, cliPath, runtimes, now = Date.now, log = () => {} }) {
	const last = new Map();
	return async (agent, image = null) => {
		if (runtimes.length === 0) return { running: false, reason: "no-runtime" };
		if (tries.isRunning()) return { running: true, reason: null };
		const before = last.get(agent), since = before === undefined ? Infinity : Number(now()) - before.at, same = before?.reason === null && before.image === image && since < VAIN_MS;
		if (same && before.ended >= IN_VAIN) return { running: false, reason: "in-vain" };
		if (before !== undefined && (before.reason !== null || before.image === image) && since < AGAIN_MS) return { running: false, reason: before.reason };
		void Promise.resolve(tries.runOnce({ argv: [cliPath, "agent", "try", agent], timeoutMs: TRIAL_MS, onEnd: (end) => {
			const reason = end.code === 0 ? null : end.timedOut ? "run-timeout" : trialReasonOf(end.code) ?? "process-failed";
			last.set(agent, { at: Number(now()), reason, image, ended: same ? before.ended + 1 : 1 });
			log("agent_trial_ended", { agent, state: reason === null ? "applied" : "refused", reason });
		} })).catch(() => {});
		return { running: tries.isRunning(), reason: null };
	};
}

/** The folder with those sign-ins where a job's folder may not hold it: it is there, or a person chose such an agent, so a sign-in may be made while a job runs. Else null. An empty one that a killed command left is taken away first, and closes nothing. */
export function guardedAgentAuth(config, { chosen = () => false } = {}) {
	const dir = agentAuthDir(config);
	makeAgentAuth({ dir }).leave();
	return heldPrivateStore(dir, { asked: chosen });
}

/** Whether those sign-ins would lie where every job can read: in the overlay, the jobs' folder or the kept sandboxes. */
export const agentAuthExposed = (config) => [config.globalPiDir, config.jobsDir, config.sandboxDir].some((root) => Boolean(root) && privateStoreExposed(root, agentAuthDir(config)));
/** A worker does not start where a sign-in lies there: a job's folder is one thing, but these are every job's. */
export function refuseExposedAgentAuth(config) {
	if (guardedAgentAuth(config) !== null && agentAuthExposed(config)) throw Object.assign(new Error(`${agentAuthDir(config)} holds a sign-in and lies in a folder that every job can read: the overlay, the jobs folder or the sandbox folder. Set PI_AUTH_STORE_DIR elsewhere and sign in again, or take that folder away.`), { code: "auth-store-location" });
}

/** How a machine stands with each other agent, for its row (`agentJobsField`): the last answer at once, and asked again at most once a minute, off the beat. Null before the first. */
export function makeAgentStandings({ runtime, now = Date.now, everyMs = 60_000, names = AGENT_NAMES }) {
	let last = null, at = null, running = false, asked = 0, shown = 0;
	// A look that began before a person signed in may end after the one that was asked for then, and would say again that nobody did.
	const look = async (from) => { const mine = ++asked, said = Object.fromEntries(await Promise.all(names.filter((name) => name !== DEFAULT_AGENT).map(async (name) => [name, await from.standing(name)]))); if (mine > shown) [shown, last] = [mine, said]; };
	const standings = () => {
		const from = runtime();
		if (from !== null && !running && (at === null || Number(now()) - at >= everyMs)) {
			[running, at] = [true, Number(now())];
			void look(from).catch(() => {}).finally(() => { running = false; });
		}
		return last;
	};
	/** Asked again at once: a person signed in or out (issue #1870), and the row that is published next says it. */
	standings.again = async () => { const from = runtime(); if (from !== null) { at = Number(now()); await look(from); } };
	return standings;
}

/** The runtime of this worker's jobs of another agent. `tries` is the machine's one spawner of trials, and `blocklist(job)` what the egress proxy keeps shut for a job. */
export function wireAgentRuntime({ config, redis, tries, cliPath, blocklist = () => [], spawnFn = nodeSpawn, env, now = Date.now, log = () => {} }) {
	const venues = config.backends, trialVenue = ["local", "podman"].find((venue) => venues.includes(venue)) ?? null, execs = new Map();
	const exec = (bin) => { if (!execs.has(bin)) execs.set(bin, makeDockerExec({ spawn: spawnFn, bin, env })); return execs.get(bin); };
	const inspected = async (bin, ref, format) => { const got = await exec(bin)(["image", "inspect", "--format", format, ref]); return got.code === 0 ? got.stdout.trim() : null; };
	return makeAgentRuntime({
		host: config.workerName, trialVenue, defaultBackend: venues[0], now, log,
		imageIdOf: (bin) => inspected(bin, config.jobImage, "{{.Id}}"),
		agentImageThere: async (bin, ref) => {
			const agent = ref.slice(TRIAL_REPOSITORY.length + 1).split("-")[0];
			return (await inspected(bin, ref, `{{index .Config.Labels "${TRIAL_IMAGE_LABEL}"}}`)) === `${agent}@${TRIAL_AGENTS[agent]?.version}`;
		},
		readTrial: async (agent) => (await readTrials(redis, { agents: [agent] })).find((record) => record.host === config.workerName) ?? null,
		startTrial: makeTrialStart({ tries, cliPath, runtimes: trialVenue === null ? [] : [AGENT_VENUE_BINS[trialVenue]], now, log }),
		auth: makeAgentAuth({ dir: agentAuthDir(config), now }),
		ask: makeAgentAsk({ spawnFn, env, now }),
		blockedOf: (job) => {
			if (!config.egress) return [];
			// A list that can't be read is refused by its own name where the container starts.
			let blocked;
			try { blocked = blocklist(job); } catch { return []; }
			return agentHosts(job.agent).filter((host) => egressListed(blocked, host) !== null);
		},
	});
}
