/**
 * A machine takes another name (issue #1361, INT-HOST-REQUESTS `rename`, DES-MACHINE-LEAVES-NOTHING-UNREAD).
 *
 * ONE LINE DECIDES. `PI_WORKER_NAME` in this deployment's `.env` is the name, and its write is the one step that changes it:
 *
 *   0. the new name is taken in Valkey (`claimName`), in one step, for as long as this goes on: of two machines one gets it
 *   1. the journal is written (machine-journal.mjs)
 *   2. `.env` names the new name
 *   3. the worker restarts. Before it is seen under the new name it looks once more whether that is its own (`ownName`): where another
 *      has it, the old name is put back and it goes on under that. Where it is its own the journal says `on`, and only then does this
 *      worker take the new name's queue and write its keys
 *   4. what is left under the old name in Valkey is moved or removed (machine-names.mjs), and the journal goes
 *
 * A crash before 2 leaves the old name whole: the next start finds the journal under the old name and does 2 and 3 itself. One
 * after 2 leaves the new name, and the next start does 4. So the machine never has two names, and a job that came onto the old
 * queue in between is moved with it. Step 4 is tried again every 15 seconds until Valkey has taken all of it.
 *
 * FROM `on` IT ONLY GOES FORWARD. Jobs may be under the new name from there, so the old one is never put back: that would leave them
 * on a queue nobody reads. What looks like another worker under the new name may be this machine's own connection from before its
 * power went, and that ends by itself. So this worker takes no job, says what it waits for in its log and in the journal (doctor
 * says it with the command that ends it), and looks again for as long as it takes.
 *
 * REFUSED while anything is bound to the machine (`machine-bound`, the plan names it), on the machine that holds Valkey
 * (`holds-valkey`), for a name something already goes by (`name-taken`), and for a worker with no name of its own
 * (`not-named`): its queue is the shared one, and only its own console names it, on its own file.
 *
 * NOT CHANGED: a run keeps the name its machine had, and an automation that names the old name waits for it until a person
 * changes the automation (the plan counts those of this machine's file).
 */
import { createHash, randomBytes } from "node:crypto";
import { dropCutEnvEdit, envDigestInputs, planEnvChange, writeEnvChange } from "./host-env-ops.mjs";
import { nameInUseAgain, readJournal, removeJournal, writeJournal, writeRenamed } from "./machine-journal.mjs";
import { moveClaims } from "./machine-claims.mjs";
import { AGAIN_MS, claimName, clearNameKeys, emptyName, finishMoves, freeName, hostChangingKey, moveJobs, nameInUse } from "./machine-names.mjs";
import { carryFinished } from "./machine-queue.mjs";
import { hostQueueName } from "./queue.mjs";

const hash = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const refused = (reason, extra = {}) => ({ state: "refused", reason, ...extra });
export const RENAME_KEY = "PI_WORKER_NAME";
const FINISH_EVERY_MS = 15_000;

/** The change of `.env` a rename is, by the one door `PI_WORKER_NAME` has. */
export const planNameChange = (env, to) => planEnvChange({ ...env, op: "env-set", key: RENAME_KEY, value: to, origin: "rename" });

/**
 * `valkeyHere()` answers true, false or null (not known), `bound()` the bound rows, `taken(name)` whether something goes by it,
 * `upgrading()` whether a fleet upgrade is on, `mark()` says this machine changes (false while one is) and `unmark()` takes that back,
 * `hold()` lets this worker take no new job and `release()` ends that.
 * `claim(name, token)` takes the name and answers whether it did, `free(name, token)` gives it back.
 * `automations()` how many rows of this machine's triggers file name it, `receiver()` `"restart"`, `"none"` or `"not-ours"`.
 */
export function makeRename({ host, named, managed, manager, dir, env, fs, valkeyHere, bound, taken, automations, receiver, consoleHere, restart, claim, free = async () => {}, mark = async () => true, unmark = async () => {}, upgrading = async () => false, hold = () => {}, release = () => {}, lock = () => ({ release() {} }), now = Date.now, log = () => {} }) {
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
		if (await upgrading().catch(() => true)) return refused("fleet-upgrading");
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
			// No job begins between the look and the restart: what it would leave for a person goes by the old name.
			hold();
			let on = false;
			let marked = false;
			try {
				const got = await look(input);
				if (got.state) return got;
				if (got.digest !== expected) return refused("plan-stale");
				if (restart.underWay()) return refused("restarting");
				try { marked = await mark(); } catch { return refused("bound-unread"); }
				if (!marked) return refused("fleet-upgrading");
				const token = randomBytes(16).toString("hex");
				try { if (!(await claim(input.to, token))) return refused("name-taken", { plan: got.plan }); } catch { return refused("bound-unread"); }
				const giveBack = () => free(input.to, token).catch(() => {}); // it ends by itself within a day
				try {
					writeJournal(dir, { v: 1, op: "rename", from: host, to: input.to, at: Number(now()), by: meta.by, tried: false, token, lock: locked?.text }, { fs });
				} catch { await giveBack(); return refused("unavailable"); }
				const wrote = writeEnvChange(got.planned, env);
				if (wrote.state !== "applied") {
					// Nothing was named anew. Where the write's end is not known, the next start reads which name the file has.
					if (wrote.state === "refused") { removeJournal(dir, { fs }); await giveBack(); }
					return { state: wrote.state === "refused" ? "refused" : "unknown", reason: wrote.reason };
				}
				log("machine_rename", { from: host, to: input.to, by: meta.by });
				on = true;
				restart.schedule({ mode: "drained", deadlineMs: 30 * 60_000 });
				return { state: "applied", reason: "ready", effects: ["start-rename", "write-env", "restart-scheduled"], plan: got.plan };
			} finally {
				if (!on) release();
				if (!on && marked) await unmark().catch(() => {}); // it ends by itself within a day
				locked?.release?.();
			}
		},
	};
}

/**
 * What the worker does at its start with a rename's journal, before it takes a job: `"none"`, `"go-on"` (this process has the new
 * name: `finishRename` does the rest), `"restart"` (the file names the new name now, so this process must start again),
 * `"dropped"` (the file has the new name and this process still has not, so something else names it: the old name is put back) or
 * `"wait"` (the same of a rename that only goes forward, or its file cannot be written now: this process takes no job).
 */
export function renameAtStart({ dir, workerName, env, fs, lock = () => ({ release() {} }), log = () => {} }) {
	const { journal } = readJournal(dir, { fs });
	if (!journal || journal.op !== "rename") return "none";
	if (workerName === journal.to) return "go-on";
	const locked = lock();
	const waits = (why, word) => { log("machine_rename_waits", { from: journal.from, to: journal.to, why }); return journal.on ? noteWait(dir, word, { fs }) : "none"; };
	if (locked?.refusal) return waits(locked.refusal, "setup-lock");
	try {
		dropCutEnvEdit(env);
		const back = !journal.on && (journal.tried || workerName !== journal.from);
		const planned = planNameChange(env, back ? journal.from : journal.to);
		if (planned.refusal) return waits(planned.refusal, "env");
		if (journal.on) {
			// The file has it already, and this process still goes by another: the service gets that one from elsewhere.
			if (planned.unchanged) return waits("name-shadowed", "name-shadowed");
			const { state } = writeEnvChange(planned, env);
			log("machine_rename_again", { from: journal.from, to: journal.to, state });
			return state === "applied" ? "restart" : waits("env", "env");
		}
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

/** A rename that is not to be: nobody holds the new name, and the machine changes no more. Both end by themselves within a day. */
export async function letGo(redis, journal) {
	await Promise.all([redis.del(hostChangingKey(journal.from)), ...(journal.token === undefined ? [] : [freeName(redis, journal.to, journal.token)])]).catch(() => {});
}

/** What this worker waits for, in the journal, where doctor reads it. A write that fails is no reason to go on: the log has it. */
function noteWait(dir, why, { fs }) {
	const { journal } = readJournal(dir, { fs });
	if (journal?.on && journal.waits !== why) try { writeJournal(dir, { ...journal, waits: why }, { fs }); } catch {}
	return "wait";
}

/** The journal's word that this rename only goes forward, before anything goes by the new name. */
function forwardOnly(dir, { fs }) {
	const { journal } = readJournal(dir, { fs });
	if (journal?.op !== "rename" || (journal.on && journal.waits === undefined)) return;
	const { waits, ...rest } = journal;
	writeJournal(dir, { ...rest, on: true }, { fs });
}

/**
 * Step 3's look, before this worker is seen under its new name: `"go-on"`; `"restart"` where another has the name and the old one is in
 * the file again, which is whole while the journal does not say `on`; or `"wait"` where it does: no job is taken, and the caller looks
 * again. `take` holds the name even where another rename has it (`pi-dispatch machine finish`), and only for one that goes forward.
 */
export async function ownName({ dir, redis, open, env, fs, take = false, lock = () => ({ release() {} }), log = () => {}, ...look }) {
	const { journal } = readJournal(dir, { fs });
	if (journal?.op !== "rename") return "go-on";
	const held = journal.token === undefined || (await claimName(redis, journal.to, journal.token, { force: take && journal.on === true }));
	const other = held && journal.token !== undefined ? await nameInUse(redis, journal.to, { open, ...look }) : false;
	if (held && !other) {
		try { forwardOnly(dir, { fs }); return "go-on"; } catch (error) {
			log("machine_rename_waits", { from: journal.from, to: journal.to, why: "journal", code: typeof error?.code === "string" ? error.code : "error" });
			return "wait";
		}
	}
	if (journal.on) {
		const why = held ? "name-in-use" : "name-reserved";
		log("machine_rename_waits", { from: journal.from, to: journal.to, why, ...(other?.at?.length > 0 ? { at: other.at } : {}) });
		return noteWait(dir, why, { fs });
	}
	const locked = lock();
	if (locked?.refusal) { log("machine_rename_waits", { from: journal.from, to: journal.to, why: locked.refusal }); return "restart"; }
	try {
		dropCutEnvEdit(env);
		const planned = planNameChange(env, journal.from);
		if (planned.refusal || (!planned.unchanged && writeEnvChange(planned, env).state !== "applied")) { log("machine_rename_waits", { from: journal.from, to: journal.to, why: planned.refusal ?? "env" }); return "restart"; }
		removeJournal(dir, { fs });
		await letGo(redis, journal);
		log("machine_rename_dropped", { from: journal.from, to: journal.to, why: "name-taken" });
		return "restart";
	} finally { locked?.release?.(); }
}

/** Step 4, once: true when nothing is left under the old name. `open(name)` opens a queue. */
export async function finishRenameOnce({ dir, redis, open, fs, again, dropClaims = async () => true, afterwards = async () => {}, log = () => {} }) {
	const { journal } = readJournal(dir, { fs });
	if (!journal || journal.op !== "rename") return true;
	forwardOnly(dir, { fs });
	if (journal.token) await claimName(redis, journal.to, journal.token);
	let moved = 0;
	const settle = async () => {
		const from = open(hostQueueName(journal.from));
		const to = open(hostQueueName(journal.to));
		try {
			// The claims of a job that another machine has by now go there, not along with this name.
			await finishMoves(redis, journal.from, { open });
			// The old queue's pause goes with it, once: a person paused this machine, not its name. Only a person pauses a queue here.
			if (await from.isPaused()) { await to.pause(); await from.resume(); }
			// A job that names this machine names it by its new name there.
			const got = await moveJobs(redis, from, () => to, { dataOf: ({ data }) => (data?.worker === journal.from && data.localEvent === undefined ? { ...data, worker: journal.to } : data) });
			moved += got.moved.length;
			if (got.taken.length > 0) log("machine_rename_waits", { from: journal.from, to: journal.to, why: "job-id-taken", jobs: got.taken.slice(0, 5) });
			await moveClaims(redis, journal.from, () => hostQueueName(journal.to), { to: journal.to });
			await carryFinished(redis, from, to);
			return got.stayed.length === 0;
		} finally {
			await Promise.all([from.close().catch(() => {}), to.close().catch(() => {})]);
		}
	};
	if (!(await emptyName(redis, journal.from, { open, settle, ...(again ? { again } : {}) }))) return false;
	await clearNameKeys(redis, journal.from, { to: journal.to });
	if (!(await dropClaims(journal.from))) return false;
	await writeRenamed(redis, { from: journal.from, to: journal.to, at: Date.now() });
	await nameInUseAgain(redis, journal.to);
	await afterwards(journal);
	removeJournal(dir, { fs });
	if (journal.token) await freeName(redis, journal.to, journal.token);
	log("machine_renamed", { from: journal.from, to: journal.to, jobs: moved });
	return true;
}

/** Step 4 until it is done: `{ done, close() }`. A failed try is one line, by its code, never its text. */
export function finishRename(deps, { everyMs = FINISH_EVERY_MS, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
	let timer = null;
	let closed = false;
	let running = Promise.resolve();
	let resolveDone;
	const done = new Promise((resolve) => { resolveDone = resolve; });
	let stop;
	const closing = new Promise((_, reject) => { stop = () => reject(Object.assign(new Error("the worker ends"), { code: "CLOSED" })); });
	closing.catch(() => {});
	const again = () => { let t; return Promise.race([new Promise((resolve) => { t = setTimer(resolve, AGAIN_MS); }), closing]).finally(() => clearTimer(t)); };
	const tick = async () => {
		if (closed) return;
		let ended = false;
		try { ended = await finishRenameOnce({ again, ...deps }); } catch (error) { deps.log?.("machine_rename_waits", { code: typeof error?.code === "string" ? error.code : "error" }); }
		if (ended) return resolveDone(true);
		if (!closed) timer = setTimer(() => { running = tick(); }, everyMs);
		timer?.unref?.();
	};
	running = tick();
	return { done, async close() { closed = true; stop(); if (timer) clearTimer(timer); await running; } };
}
