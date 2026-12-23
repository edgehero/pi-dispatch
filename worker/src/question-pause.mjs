/**
 * A sandbox that waits paused while its question is open (issue #1567, `DES-QUESTION-PAUSE`): what the worker does between the signed
 * line a wait begins with and the moment the run goes on or is closed. The container's half is image/runner/src/question-wait.mjs, the
 * container itself run-container.mjs `boxOf`, the money and the question's record processor.mjs, the locks and slots index.mjs.
 *
 * WHO OWNS WHAT WHILE IT WAITS. Nothing in a frozen sandbox runs, so its job gives back its job slot, its project's and every model's,
 * and the part of its reservation it did not spend, at once. It keeps its memory, which stays taken in the host budget, and
 * its files. A lock is kept or given back by its kind (`lockKept`): something shared, such as a test stack, may be half way through a
 * change, so nobody else gets it while the sandbox lives, and it is never held longer than SHARED_LOCK_WAIT_MS.
 *
 * NOTHING RUNS BEFORE ALL OF IT IS BACK. An answer is checked, then the locks, the slots and the room, then the money, then a fresh
 * token, and last the question's record moves to this run in one step that only one taker can win: the queued run every answer
 * has is the other one. Anything missing leaves the sandbox frozen, waiting its turn; anything refused closes it, and the queued run
 * takes the answer as it always did. So the worst a fault here costs is the sandbox, never the answer and never a double run.
 *
 * EVERY END IS THE RUN'S OWN END. A sandbox that is closed answers as the run its waiting line describes: completed, on its
 * question (run-container.mjs `closing`). A worker that stops, restarts or crashes closes them all, and looks for none after.
 * REJECTED: finding a frozen container again after a restart. The key its lines are signed with lives in the worker's
 * memory alone, on purpose, so nothing it said afterwards could be believed.
 */
import { addRunCounts } from "./question-pause-files.mjs";
import { PAUSE_ASKS_MAX, PAUSE_KEEP_MS, PAUSE_TOTAL_MAX_MS, SHARED_LOCK_WAIT_MS } from "./question-pause-store.mjs";

const MINUTE = 60_000;
/** How often a waiting job looks, and how long after it found something taken it asks again. */
export const PAUSE_POLL_MS = 1_000;
export const PAUSE_BUSY_RECHECK_MS = 5_000;
/** How often the word that it waits is written again while nothing about it changed, well inside PAUSE_LIVE_TTL_MS. */
const PAUSE_REFRESH_MS = 15_000;

/**
 * The sandboxes of one worker that wait and hold memory. `wanted({ memMiB })` is the host budget's word that a job was refused
 * for that much, which they hold: the ones that waited longest are put to sleep until it is there. One that keeps something shared
 * is closed instead, since it must not go on later into a stack another job has used. `closeAll(why)` closes every one, for a disk that is all but full;
 * `onWaiting()` is called as one is added, so that nothing watches that disk on a host where none ever waits.
 */
export function makePauseBoard({ log = () => {}, onWaiting = () => {} } = {}) {
	const waiting = new Map();
	return {
		add(jobId, entry) {
			waiting.set(jobId, { asked: false, ...entry });
			onWaiting();
		},
		remove: (jobId) => void waiting.delete(jobId),
		get size() {
			return waiting.size;
		},
		wanted({ memMiB }) {
			let need = memMiB;
			for (const [jobId, entry] of [...waiting].sort(([, a], [, b]) => a.since - b.since)) {
				if (need <= 0) return;
				need -= entry.memMiB;
				if (entry.asked) continue;
				entry.asked = true;
				log("question_pause_memory_wanted", { jobId });
				entry.yield();
			}
		},
		closeAll(why) {
			for (const entry of waiting.values()) entry.close(why);
		},
	};
}

/** Below this much free space on the disk of the job directories, in percent, no sandbox waits: a paused one holds its clone there. */
export const PAUSE_DISK_CRITICAL_PERCENT = 5;
/** Looks at that disk once a minute while anything waits. `read()` is `readDiskSpace`'s answer; one that cannot be read closes nothing. */
export function makePauseDiskWatch({ board, read, log = () => {}, everyMs = MINUTE }) {
	const look = async () => {
		if (board.size === 0) return;
		try {
			const { availableBytes, totalBytes } = await read();
			if (availableBytes * 100n >= totalBytes * BigInt(PAUSE_DISK_CRITICAL_PERCENT)) return;
		} catch {
			return;
		}
		log("question_pause_disk_critical", { waiting: board.size });
		board.closeAll("disk");
	};
	const timer = setInterval(() => void look(), everyMs);
	timer.unref?.();
	return { look, close: () => clearInterval(timer) };
}

/** Whether a paused job keeps the lock `name`. One no rule names is one its trigger no longer has: kept, as something shared is. */
export const lockKept = (rules, name) => rules?.[name] !== "give-back";

/**
 * Run a job whose questions may wait: `start({ pausing, waking, used })` runs one container of it and answers as `runContainer` does.
 * Answers the last container's result, with what the ones before it used added (`addRunCounts`).
 *
 *   - `ask`, the question and the money (processor.mjs): `begin(facts, { used })` publishes and settles, `{ ok, record }` or `{ why }`;
 *     `read()` the record now, or null where it could not be read; `may(record)` `{ ok }`, `{ wait }` or `{ why }`; `reserve()` the same,
 *     and `unreserve()`; `claim(record)` the undo of a claim that was won, or null; `still(record)` whether this run has it yet; `tell(record, { waitedMs })` `{ text, settled, moved }`;
 *     `asksBack(record)` whether the answer asks pi something; `neverStarted(result)` of a container.
 *   - `holds`, this host's (index.mjs): `giveBack()`, `take()` `{ ok }`, `{ busy }` or `{ why }`, `asleep()`, `sharedKept()`, what it still keeps that
 *     is shared, `{ name, waiting }` or null, `leave()` when the job ends here, and `frozen()` and `running()` around a wait, for the clocks and for who ends the container.
 */
export async function runWithPauses({ start, ask, holds, store, board, hours, memMiB, jobId, queue, runId, host = null, startedAt = null, touch = () => {}, signal, now = () => Date.now(), sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), log = () => {} }) {
	const aborted = new Promise((resolve) => (signal?.aborted ? resolve() : signal?.addEventListener?.("abort", () => resolve(), { once: true })));
	const rest = (ms) => (signal?.aborted ? Promise.resolve() : Promise.race([sleep(ms), aborted]));
	let waitedMs = 0;
	let kept = 0;
	let asks = 0;
	let used = null;
	let slept = null;

	/** One wait, from its line to its end: `{ woken }`, `{ slept, waking }` or `{ closed }`. */
	const waitFor = async (line, box, ended) => {
		const since = now();
		let record = null;
		let asleep = null;
		let wish = null;
		let written = null;
		// The container ended by itself while it waited (removed by hand, or the runtime's own fault).
		let over = false;
		ended.then(() => (over = true), () => (over = true));
		const until = () => since + Math.min(hours * 60 * MINUTE + kept, PAUSE_TOTAL_MAX_MS) - waitedMs;
		const say = async (state, more = {}) => {
			if (record === null) return;
			const shared = asleep === null ? holds.sharedKept() : null;
			const view = { generation: record.generation, state: state === "paused" && shared !== null ? "lock" : state, runId, ...(host !== null ? { host } : {}), since, until: shared !== null ? Math.min(until(), since + SHARED_LOCK_WAIT_MS) : until(), keep: shared === null && kept + hours * 60 * MINUTE + PAUSE_KEEP_MS <= PAUSE_TOTAL_MAX_MS, ...(shared !== null ? { lock: shared } : {}), ...more };
			const text = JSON.stringify(view);
			if (state !== "waking" && written !== null && written.text === text && now() - written.at < PAUSE_REFRESH_MS) return;
			written = { text, at: now() };
			touch();
			await store.put(record.id, view);
		};
		const close = async (why) => {
			board.remove(jobId);
			log("question_pause_closed", { jobId, reason: why, asleep: asleep !== null });
			if (asleep === null) await box.kill();
			const result = asleep ?? (await ended);
			await holds.leave();
			if (record !== null) {
				await store.put(record.id, { generation: record.generation, state: "closed", runId, since, why });
				await store.unmark(queue, jobId);
			}
			return { closed: result };
		};
		if (signal?.aborted) return close("stopped");
		if (until() <= since) return close("time");
		const throughout = async () => {
			holds.frozen();
			if (!(await box.freeze())) return close("failed");
			const begun = await ask.begin(line.facts, { used, waited: waitedMs > 0 || used !== null });
			if (begun.ok !== true) return close(begun.why ?? "failed");
			record = begun.record;
			const generation = record.generation;
			await store.mark(queue, jobId, { ...begun.closing, startedAt });
			await holds.giveBack();
			board.add(jobId, { since, memMiB, yield: () => (wish = "sleep"), close: (why) => (wish = why) });
			log("question_paused", { jobId, hours });
			let turnAt = 0;
			let turn = false;
			for (;;) {
				if (signal?.aborted) return close("stopped");
				const at = now();
				if (over && asleep === null) return close("failed");
				if (at >= until()) return close("time");
				if (asleep === null && holds.sharedKept() !== null && at >= since + SHARED_LOCK_WAIT_MS) return close("lock");
				const command = await store.takeCommand(record.id);
				if (command === "free") return close("freed");
				if (command === "keep" && holds.sharedKept() === null) kept = Math.min(kept + PAUSE_KEEP_MS, PAUSE_TOTAL_MAX_MS);
				if (wish !== null && wish !== "sleep") return close(wish);
				if (wish === "sleep" && asleep === null) {
					if (holds.sharedKept() !== null) return close("memory");
					board.remove(jobId);
					await box.kill({ asleep: true });
					asleep = await ended;
					await holds.asleep();
					log("question_asleep", { jobId });
				}
				const read = await ask.read(record.id);
				if (read !== null) {
					if (read === undefined || read.generation !== generation || !["open", "answered"].includes(read.state)) return close("ended");
					record = read;
				}
				if (read !== null && record.state === "answered" && at >= turnAt) {
					const outcome = await wake(record, { since, asleep, box, line, say, wantsAsk: ask.asksBack(record) });
					if (outcome.why !== undefined) return close(outcome.why);
					if (outcome.done) return outcome.done;
					turn = true;
					turnAt = now() + PAUSE_BUSY_RECHECK_MS;
				}
				await say(turn ? "turn" : asleep !== null ? "asleep" : "paused");
				await rest(PAUSE_POLL_MS);
			}
		};
		try {
			return await throughout();
		} catch (error) {
			// A frozen container nobody holds would stand there until the next start, so whatever went wrong ends it on its question.
			log("question_pause_failed", { jobId, code: typeof error?.code === "string" ? error.code : error?.name ?? "error" });
			return close("failed");
		}
	};

	/** An answer is there: everything back, in order, and then on. `{ wait }` where its turn has not come, `{ why }` where it never will. */
	const wake = async (record, { since, asleep, box, line, say, wantsAsk }) => {
		if (wantsAsk && asks >= PAUSE_ASKS_MAX) return { why: "asks" };
		const may = await ask.may(record);
		if (may.ok !== true) return may.wait ? { wait: true } : { why: may.why };
		const held = await holds.take();
		if (held.ok !== true) return held.busy ? { wait: true } : { why: held.why };
		const reserved = await ask.reserve();
		if (reserved.ok !== true) {
			await holds.giveBack();
			return reserved.wait ? { wait: true } : { why: reserved.why };
		}
		await say("waking");
		// Everything a sandbox needs is this job's again. Whatever goes wrong from here gives it all back.
		let thawed = false;
		const back = async (why) => {
			// A thaw nobody confirmed may have let it run, so what it had reserved counts as spent.
			await ask.unreserve({ ran: why === "failed" && thawed });
			await holds.giveBack();
			return { why };
		};
		const undo = signal?.aborted ? null : await ask.claim(record);
		if (undo === null) return back(signal?.aborted ? "stopped" : "ended");
		const thisWait = Math.max(0, now() - since);
		let told;
		let failed = null;
		try {
			told = await ask.tell(record, { waitedMs: thisWait });
		} catch {
			failed = "failed";
		}
		if (failed === null) {
			board.remove(jobId);
			// The word that this run waits stands for a minute, and a host that hung for longer finds its answer given back to the queued run.
			await say("waking");
			const last = async () => (await ask.still(record)) && (await store.goesOn(record.id, record.generation, queue, jobId));
			if (asleep !== null) failed = (await last()) ? null : "failed";
			else failed = await box.thaw({ waitedMs: thisWait, text: told.text, settled: told.settled, last });
			if (failed === "thaw-failed") {
				thawed = true;
				failed = "failed";
			}
		}
		if (failed !== null) {
			await undo();
			await store.unwoke(record.id, record.generation);
			return back(failed);
		}
		waitedMs += thisWait;
		if (wantsAsk) asks += 1;
		await store.put(record.id, { generation: record.generation, state: "woken", runId, since, moved: told.moved });
		log("question_woken", { jobId, waitedMs: thisWait, asleep: asleep !== null });
		holds.running();
		if (asleep === null) return { done: { woken: true } };
		return { done: { slept: asleep, undo, id: record.id, generation: record.generation, waking: { wait: line.wait, waitedMs: thisWait, text: told.text, settled: told.settled } } };
	};

	for (;;) {
		const lines = [];
		let heard = () => {};
		const running = start({ pausing: { onWaiting: (line, box) => { lines.push([line, box]); heard(); } }, waking: slept?.waking ?? null, used }).then(
			(result) => ({ result }),
			(error) => ({ error }),
		);
		let next = null;
		while (next === null) {
			const line = new Promise((resolve) => (lines.length > 0 ? resolve(true) : (heard = () => resolve(true))));
			const first = await Promise.race([running, line]);
			if (first !== true) {
				// A run that slept did run, so a container that never came of its wake is no start to refund and try again: the answer goes to
				// the run queued for it, and this one ends on its question.
				if (slept !== null && (first.error !== undefined || ask.neverStarted(first.result))) {
					log("question_wake_failed", { jobId });
					await slept.undo();
					await ask.unreserve();
					await store.unwoke(slept.id, slept.generation);
					return { ...slept.slept, ...used, pauseClosed: true };
				}
				if (first.error !== undefined) throw first.error;
				return { ...first.result, ...(used !== null ? addRunCounts(used, first.result) : {}) };
			}
			const [said, box] = lines.shift();
			// It asks again, so the container that went on after a sleep is a run like any other from here.
			slept = null;
			const outcome = await waitFor(said, box, running.then((end) => { if (end.error !== undefined) throw end.error; return end.result; }));
			if (outcome.closed) return { ...outcome.closed, ...(used !== null ? addRunCounts(used, outcome.closed) : {}), pauseClosed: true };
			if (outcome.slept) next = outcome;
		}
		used = addRunCounts(used, next.slept);
		slept = next;
	}
}
