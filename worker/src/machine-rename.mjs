/**
 * A machine takes another name (issue #1361, INT-HOST-REQUESTS `rename`, DES-MACHINE-LEAVES-NOTHING-UNREAD).
 *
 * ONE LINE DECIDES. `PI_WORKER_NAME` in this deployment's `.env` is the name, and its write is the one step that changes it:
 *
 *   1. the journal is written (machine-journal.mjs)
 *   2. `.env` names the new name
 *   3. the worker restarts, and so takes the new name's queue and writes the new name's keys
 *   4. what is left under the old name in Valkey is moved or removed (machine-names.mjs), and the journal goes
 *
 * A crash before 2 leaves the old name whole: the next start finds the journal under the old name and does 2 and 3 itself. One
 * after 2 leaves the new name, and the next start does 4. So the machine never has two names, and a job that came onto the old
 * queue in between is moved with it. Step 4 is tried again every 15 seconds until Valkey has taken all of it.
 *
 * REFUSED while anything is bound to the machine (`machine-bound`, the plan names it), on the machine that holds Valkey
 * (`holds-valkey`), for a name something already goes by (`name-taken`), and for a worker with no name of its own
 * (`not-named`): its queue is the shared one, and only its own console names it, on its own file.
 *
 * NOT CHANGED: a run keeps the name its machine had, and an automation that names the old name waits for it until a person
 * changes the automation (the plan counts those of this machine's file).
 */
import { createHash } from "node:crypto";
import { envDigestInputs, planEnvChange, writeEnvChange } from "./host-env-ops.mjs";
import { readJournal, removeJournal, writeJournal } from "./machine-journal.mjs";
import { moveClaims } from "./machine-claims.mjs";
import { clearNameKeys, moveJobs, nameTaken, removeQueues } from "./machine-names.mjs";
import { hostQueueName } from "./queue.mjs";

const hash = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const refused = (reason, extra = {}) => ({ state: "refused", reason, ...extra });
export const RENAME_KEY = "PI_WORKER_NAME";
const FINISH_EVERY_MS = 15_000;

/** The change of `.env` a rename is, by the one door `PI_WORKER_NAME` has. */
export const planNameChange = (env, to) => planEnvChange({ ...env, op: "env-set", key: RENAME_KEY, value: to, origin: "rename" });

/**
 * `valkeyHere()` answers true, false or null (not known), `bound()` the bound rows, `taken(name)` whether something goes by it,
 * `automations()` how many rows of this machine's triggers file name it, `receiver()` `"restart"`, `"none"` or `"not-ours"`.
 */
export function makeRename({ host, named, managed, manager, dir, env, fs, valkeyHere, bound, taken, automations, receiver, consoleHere, restart, lock = () => ({ release() {} }), now = Date.now, log = () => {} }) {
	async function look({ to }) {
		if (!named) return refused("not-named");
		if (!managed) return refused("not-managed");
		const under = readJournal(dir, { fs });
		if (under.unread || under.journal !== null) return refused("machine-changing");
		if (to === host) return refused("name-taken");
		const planned = planNameChange(env, to);
		if (planned.refusal) return refused(planned.refusal);
		// The service must read its name from this file, or the write changes nothing and the restart would come back unnamed.
		if (planned.before !== host) return refused("name-shadowed");
		const here = await valkeyHere();
		if (here !== false) return refused(here === true ? "holds-valkey" : "valkey-unknown");
		let rows;
		let isTaken;
		let naming;
		try { [rows, isTaken] = await Promise.all([bound(), taken(to)]); naming = automations(); } catch { return refused("bound-unread"); }
		const plan = { to, bound: rows, automations: naming, receiver: await receiver(), console: await consoleHere(), manager };
		if (rows.length > 0) return refused("machine-bound", { plan });
		if (isTaken) return refused("name-taken", { plan });
		return { plan, planned, digest: hash({ op: "rename", host, to, env: envDigestInputs(planned), receiver: plan.receiver }) };
	}
	return {
		async plan(input) {
			const got = await look(input);
			return got.state ? got : { state: "planned", reason: "ready", digest: got.digest, plan: got.plan };
		},
		async apply(input, expected, meta = {}) {
			const locked = lock();
			if (locked?.refusal) return refused(locked.refusal);
			try {
				const got = await look(input);
				if (got.state) return got;
				if (got.digest !== expected) return refused("plan-stale");
				if (restart.underWay()) return refused("restarting");
				try {
					writeJournal(dir, { v: 1, op: "rename", from: host, to: input.to, at: Number(now()), by: meta.by, tried: false, lock: locked?.text }, { fs });
				} catch { return refused("unavailable"); }
				const wrote = writeEnvChange(got.planned, env);
				if (wrote.state !== "applied") {
					// Nothing was named anew. Where the write's end is not known, the next start reads which name the file has.
					if (wrote.state === "refused") removeJournal(dir, { fs });
					return { state: wrote.state === "refused" ? "refused" : "unknown", reason: wrote.reason };
				}
				log("machine_rename", { from: host, to: input.to, by: meta.by });
				restart.schedule({ mode: "drained", deadlineMs: 30 * 60_000 });
				return { state: "applied", reason: "ready", effects: ["start-rename", "write-env", "restart-scheduled"], plan: got.plan };
			} finally {
				locked?.release?.();
			}
		},
	};
}

/**
 * What the worker does at its start with a rename's journal, before it takes a job: `"none"`, `"go-on"` (this process has the new
 * name: `finishRename` does the rest), `"restart"` (the file names the new name now, so this process must start again) or
 * `"dropped"` (the file has the new name and this process still has not, so something else names it: the old name is put back).
 */
export function renameAtStart({ dir, workerName, env, fs, lock = () => ({ release() {} }), log = () => {} }) {
	const { journal } = readJournal(dir, { fs });
	if (!journal || journal.op !== "rename") return "none";
	if (workerName === journal.to) return "go-on";
	const locked = lock();
	if (locked?.refusal) { log("machine_rename_waits", { from: journal.from, to: journal.to, why: locked.refusal }); return "none"; }
	try {
		const back = journal.tried || workerName !== journal.from;
		const planned = planNameChange(env, back ? journal.from : journal.to);
		if (planned.refusal) { log("machine_rename_waits", { from: journal.from, to: journal.to, why: planned.refusal }); return "none"; }
		if (!back) {
			writeJournal(dir, { ...journal, tried: true, lock: locked?.text }, { fs });
			const wrote = planned.unchanged ? { state: "unchanged" } : writeEnvChange(planned, env);
			log("machine_rename_again", { from: journal.from, to: journal.to, state: wrote.state });
			return wrote.state === "applied" || wrote.state === "unchanged" ? "restart" : "none";
		}
		if (!planned.unchanged) writeEnvChange(planned, env);
		removeJournal(dir, { fs });
		log("machine_rename_dropped", { from: journal.from, to: journal.to, runsAs: workerName });
		return "dropped";
	} finally {
		locked?.release?.();
	}
}

/** Step 4, once: true when nothing is left under the old name. `open(name)` opens a queue. */
export async function finishRenameOnce({ dir, redis, open, fs, dropClaims = async () => true, afterwards = async () => {}, log = () => {} }) {
	const { journal } = readJournal(dir, { fs });
	if (!journal || journal.op !== "rename") return true;
	const from = open(hostQueueName(journal.from));
	const to = open(hostQueueName(journal.to));
	let moved;
	try {
		// The old queue's pause goes with it: a person paused this machine, not its name.
		if (await from.isPaused()) await to.pause();
		// A job that names this machine names it by its new name there.
		({ moved } = await moveJobs(from, () => to, { dataOf: ({ data }) => (data?.worker === journal.from && data.localEvent === undefined ? { ...data, worker: journal.to } : data) }));
		await moveClaims(redis, hostQueueName(journal.from), () => hostQueueName(journal.to));
	} finally {
		await Promise.all([from.close().catch(() => {}), to.close().catch(() => {})]);
	}
	const gone = await removeQueues(journal.from, { open });
	if (!gone.ok) return false;
	await clearNameKeys(redis, journal.from, { to: journal.to });
	if (!(await dropClaims(journal.from))) return false;
	await afterwards(journal);
	removeJournal(dir, { fs });
	log("machine_renamed", { from: journal.from, to: journal.to, jobs: moved.length });
	return true;
}

/** Step 4 until it is done: `{ done, close() }`. A failed try is one line, by its code, never its text. */
export function finishRename(deps, { everyMs = FINISH_EVERY_MS, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
	let timer = null;
	let closed = false;
	let running = Promise.resolve();
	let resolveDone;
	const done = new Promise((resolve) => { resolveDone = resolve; });
	const tick = async () => {
		if (closed) return;
		let ended = false;
		try { ended = await finishRenameOnce(deps); } catch (error) { deps.log?.("machine_rename_waits", { code: typeof error?.code === "string" ? error.code : "error" }); }
		if (ended) return resolveDone(true);
		if (!closed) timer = setTimer(() => { running = tick(); }, everyMs);
		timer?.unref?.();
	};
	running = tick();
	return { done, async close() { closed = true; if (timer) clearTimer(timer); await running; } };
}
