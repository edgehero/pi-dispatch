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
 * NOTHING RUNS BEFORE ALL OF IT IS BACK. An answer is checked, then the locks, the slots and the room, then the money, then the
 * question's record moves to this run in one step that only one taker can win: the queued run every answer
 * has is the other one. Anything missing leaves the sandbox frozen, waiting its turn; anything refused closes it, and the queued run
 * takes the answer as it always did. So the worst a fault here costs is the sandbox, never the answer and never a double run.
 *
 * AND NOTHING IS GIVEN AWAY WHILE IT MAY STILL RUN. From the moment it is told to go on, its clocks run and a cancel ends it. Where that went
 * wrong, or nobody can say whether it took, the container is ended first, and only once it is gone do the answer, the money and the locks go
 * back. That the answer went on is written as sure only once the run says that it read it (the runner's `answered` line); until then it is
 * written as under way, and a job that ends without that line gives the answer back. DES-QUESTION-PAUSE has the table: for each state, who holds
 * what and which write moves it.
 *
 * NO END WAITS FOR VALKEY. Every step of the wait is raced against what ends it (`orHalt`): a stop, a cancel, a limit. The container goes at once,
 * and what is still to be written about it is written after.
 *
 * EVERY END IS THE RUN'S OWN END. A sandbox that is closed answers as the run its waiting line describes: completed, on its
 * question (run-container.mjs `closing`). A worker that stops, restarts or crashes closes them all, and looks for none after.
 * REJECTED: finding a frozen container again after a restart. The key its lines are signed with lives in the worker's
 * memory alone, on purpose, so nothing it said afterwards could be believed.
 */
import { queueKey } from "./bullmq-internals.mjs";
import { addRunCounts } from "./question-pause-files.mjs";
import { PAUSE_ASKS_MAX, PAUSE_KEEP_MS, PAUSE_TOTAL_MAX_MS, SHARED_LOCK_WAIT_MS } from "./question-pause-store.mjs";

const MINUTE = 60_000;
/** How often a waiting job looks, and how long after it found something taken it asks again. */
export const PAUSE_POLL_MS = 1_000;
export const PAUSE_BUSY_RECHECK_MS = 5_000;
/** The longest one look waits for Valkey before the next: a read that is late is taken by a later look. */
const PAUSE_LOOK_BOUND_MS = 2_000;
/** How often the word that it waits is written again while nothing about it changed, well inside PAUSE_LIVE_TTL_MS. */
const PAUSE_REFRESH_MS = 15_000;

/**
 * The sandboxes of one worker that wait and hold memory. `wanted({ memMiB, project })` is the host budget's word that a job was refused
 * for that much, which they hold (`project`: which those of that project hold, whose share is full): the ones that waited longest are put to sleep until it is there. One that keeps something shared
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
		wanted({ memMiB, project }) {
			let need = memMiB;
			for (const [jobId, entry] of [...waiting].filter(([, entry]) => project === undefined || entry.project === project).sort(([, a], [, b]) => a.since - b.since)) {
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
 *     `read()` the record now, or null where it could not be read; `may(record)` `{ ok }`, `{ wait, hold? }` or `{ why }`; `reserve()` the same,
 *     and `unreserve()`; `claim(record)` `{ goes(job), undo() }` of a claim that was won, or null; `tell(record, { waitedMs })` `{ text, settled, moved }`;
 *     `asksBack(record)` whether the answer asks pi something.
 *   - `holds`, this host's (index.mjs): `giveBack()`, `take()` `{ ok }`, `{ busy }` or `{ why }`, `asleep()`, `sharing()` whether it keeps something
 *     shared and `sharedKept()` what, `{ name, waiting }` or null, `gone()` whether every container of the job that ended is known to be gone,
 *     `leave()` when the job ends here, and `frozen()` and `running()` around a wait, for the clocks and for who ends the container.
 */
export async function runWithPauses({ start, ask, holds, store, board, hours, memMiB, project = null, jobId, queue, runId, host = null, startedAt = null, touch = () => {}, signal, now = () => Date.now(), sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), log = () => {} }) {
	const aborted = new Promise((resolve) => (signal?.aborted ? resolve() : signal?.addEventListener?.("abort", () => resolve(), { once: true })));
	const rest = (ms) => (signal?.aborted ? Promise.resolve() : Promise.race([sleep(ms), aborted]));
	const second = () => new Promise((resolve) => setTimeout(resolve, PAUSE_POLL_MS));
	/** A write that has to land, asked again until it does. For what is written about a container that is gone, or by a run that goes on: nothing waits for it but the job's own end. */
	const landed = async (write) => {
		while ((await write()) !== true) await second();
	};
	const jobKey = queueKey(queue, jobId);
	let waitedMs = 0;
	// The first moment it waited: its last day is counted from here, over every wait and what it worked between them.
	let firstAt = null;
	let kept = 0;
	let asks = 0;
	// How long this run has kept something shared while it waited, over all its waits.
	let lockedMs = 0;
	let used = null;
	let slept = null;
	// The answer that a container was told to go on with and that it has not said it read: `{ wait, confirm, after }`.
	let unread = null;
	let confirming = Promise.resolve();
	const heard = new Set();
	const answered = (wait) => {
		heard.add(wait);
		if (unread?.wait !== wait) return;
		confirming = unread.confirm();
		unread = null;
	};

	/** One wait, from its line to its end: `{ woken }`, `{ slept, waking }` or `{ closed }`. */
	const waitFor = async (line, box, ended) => {
		const since = now();
		const sharing = holds.sharing();
		const lockUntil = since + SHARED_LOCK_WAIT_MS - lockedMs;
		let record = null;
		let asleep = null;
		let wish = null;
		// The container ended by itself while it waited (removed by hand, or the runtime's own fault).
		let over = false;
		// It was told to go on: the wait is over, and what ends the run from here is what ends any run (index.mjs `onAbort` and its limits).
		let going = false;
		// What waits for the wait to end, woken as something ends it rather than at its next look.
		const pokes = new Set();
		const poke = () => {
			for (const go of pokes) go();
		};
		const want = (what) => {
			wish = what;
			poke();
		};
		const ends = () => {
			over = true;
			poke();
		};
		ended.then(ends, ends);
		void aborted.then(poke);
		const most = (firstAt ??= since) + PAUSE_TOTAL_MAX_MS;
		const until = () => Math.min(since + hours * 60 * MINUTE + kept - waitedMs, most);
		/** Why the wait is over now, whatever else is under way, or null. */
		const halted = () => {
			if (going) return null;
			if (signal?.aborted) return "stopped";
			if (wish !== null && wish !== "sleep") return wish;
			if (over && asleep === null) return "failed";
			if (now() >= until()) return "time";
			return sharing && now() >= lockUntil ? "lock" : null;
		};
		/** `{ value }` of `work`, or `{ why }` as soon as something ends the wait, or `{ late }` past `boundMs`. */
		const orHalt = async (work, { boundMs = Infinity } = {}) => {
			const done = Promise.resolve(work).then((value) => ({ value }));
			done.catch(() => {});
			const from = performance.now();
			for (;;) {
				let timer;
				let go;
				const next = new Promise((resolve) => {
					pokes.add((go = resolve));
					const limit = Math.min(until(), sharing ? lockUntil : Infinity) - now();
					timer = setTimeout(resolve, halted() !== null ? 0 : Math.max(1, Math.min(PAUSE_POLL_MS, limit, boundMs)));
				});
				const first = await Promise.race([done, next]).finally(() => (clearTimeout(timer), pokes.delete(go)));
				if (first !== undefined) return first;
				const why = halted();
				if (why !== null) return { why };
				if (performance.now() - from >= boundMs) return { late: true };
			}
		};
		/** A read a silent store holds up is not asked twice: its late answer is a later look's. */
		const looks = (read) => {
			let flight = null;
			return async () => {
				flight ??= read();
				const got = await orHalt(flight, { boundMs: PAUSE_LOOK_BOUND_MS });
				if ("value" in got) flight = null;
				return got;
			};
		};
		const command = looks(() => store.takeCommand(record.id, record.generation));
		const recordNow = looks(async () => ({ is: await ask.read(record.id) }));
		// One word at a time and in order, so that what is written last is what is true last.
		let writing = Promise.resolve();
		let behind = 0;
		const write = (view) => {
			behind += 1;
			return (writing = writing.then(() => store.put(record.id, view)).finally(() => (behind -= 1)));
		};
		let written = null;
		const say = async (state, more = {}) => {
			if (record === null || (state !== "waking" && behind > 0)) return;
			const shared = asleep === null ? holds.sharedKept() : null;
			const view = { generation: record.generation, state: state === "paused" && shared !== null ? "lock" : state, runId, ...(host !== null ? { host } : {}), since, until: shared !== null ? Math.min(until(), lockUntil) : until(), keep: shared === null && until() < most, most, ...(shared !== null ? { lock: shared } : {}), ...more };
			const text = JSON.stringify(view);
			if (state !== "waking" && written !== null && written.text === text && now() - written.at < PAUSE_REFRESH_MS) return;
			written = { text, at: now() };
			touch();
			await orHalt(write(view), { boundMs: PAUSE_LOOK_BOUND_MS });
		};
		/** The container goes first and at once. Then `pending`, a step that was under way, gives back what it had taken. */
		const close = async (why, pending = null) => {
			board.remove(jobId);
			// Said to a step still under way, whatever ended the wait.
			wish = why;
			log("question_pause_closed", { jobId, reason: why, asleep: asleep !== null });
			if (asleep === null) await box.kill();
			const result = asleep ?? (await ended.catch((error) => ({ error })));
			const left = await Promise.resolve(pending).catch(() => null);
			await left?.after?.(holds.gone());
			await holds.leave();
			if (record !== null) {
				await write({ generation: record.generation, state: "closed", runId, since, why });
				await store.unmark(queue, jobId, startedAt);
			}
			if (result.error !== undefined) throw result.error;
			return { closed: result };
		};
		const throughout = async () => {
			if (signal?.aborted) return close("stopped");
			holds.frozen();
			if (!(await box.freeze())) return close("failed");
			// The word that its last answer was read stands before anything is written of this question, and a question is written down even where its
			// wait is over as it begins, so that its page says why.
			const beginning = confirming.then(() => ask.begin(line.facts, { used, waited: waitedMs > 0 || used !== null }));
			const began = await orHalt(beginning);
			if (began.why !== undefined) return close(began.why, beginning.then((begun) => void (record = begun.record ?? null)));
			const begun = began.value;
			if (begun.ok !== true) return close(begun.why ?? "failed");
			record = begun.record;
			const generation = record.generation;
			// What a crash leaves is read off this mark, so one that may not stand is no wait.
			const marked = await orHalt(store.mark(queue, jobId, { ...begun.closing, startedAt }), { boundMs: PAUSE_LOOK_BOUND_MS });
			if (marked.value !== true) return close(marked.why ?? "failed");
			const freed = await orHalt(holds.giveBack());
			if (freed.why !== undefined) return close(freed.why);
			board.add(jobId, { since, memMiB, project, yield: () => want("sleep"), close: want });
			log("question_paused", { jobId, hours });
			let turnAt = 0;
			let turn = null;
			for (;;) {
				const why = halted();
				if (why !== null) return close(why);
				const at = now();
				const told = await command();
				if (told.why !== undefined) return close(told.why);
				if (told.value === "free") return close("freed");
				if (told.value === "keep" && !sharing && until() < most) kept += PAUSE_KEEP_MS;
				if (wish === "sleep" && asleep === null) {
					if (sharing) return close("memory");
					board.remove(jobId);
					await box.kill({ asleep: true });
					const result = await ended;
					// One that may still stand holds its memory, and nothing goes on beside it.
					if (!holds.gone()) return close("failed");
					asleep = result;
					holds.asleep();
					log("question_asleep", { jobId });
				}
				const read = await recordNow();
				if (read.why !== undefined) return close(read.why);
				const seen = read.value?.is ?? null;
				if (read.value !== undefined && seen !== null) {
					if (seen.generation !== generation || !["open", "answered"].includes(seen.state)) return close("ended");
					record = seen;
				} else if (read.value !== undefined && read.value.is === undefined) return close("ended");
				if (seen !== null && record.state === "answered" && at >= turnAt) {
					const waking = wake(record, { since, asleep, box, line, say, halted, went: () => (going = true), wantsAsk: ask.asksBack(record) });
					const woke = await orHalt(waking);
					if (woke.why !== undefined) return close(woke.why, waking);
					const outcome = woke.value;
					if (outcome.why !== undefined) return close(outcome.why, outcome);
					if (outcome.done) return outcome.done;
					turn = { hold: outcome.hold };
					turnAt = now() + PAUSE_BUSY_RECHECK_MS;
				}
				await say(turn !== null ? "turn" : asleep !== null ? "asleep" : "paused", turn?.hold !== undefined ? { hold: turn.hold } : {});
				if (halted() === null) await rest(PAUSE_POLL_MS);
			}
		};
		try {
			return await throughout();
		} catch (error) {
			// A frozen container nobody holds would stand there until the next start, so whatever went wrong ends it on its question.
			log("question_pause_failed", { jobId, code: typeof error?.code === "string" ? error.code : error?.name ?? "error" });
			return close("failed");
		} finally {
			if (sharing) lockedMs += now() - since;
		}
	};

	/**
	 * An answer is there: everything back, in order, and then on: `{ done }`. `{ wait }` where its turn has not come, or `{ why, after }` where it
	 * never will. `after(gone)` gives back what this took, and the caller ends the container first: `gone` is whether it is known to have ended.
	 */
	const wake = async (record, { since, asleep, box, line, say, halted, went, wantsAsk }) => {
		const { id, generation } = record;
		let taken = false;
		let money = false;
		let claim = null;
		// From the moment the container is told to go on, it may run.
		let mayRun = false;
		const after = async (gone) => {
			// One that may still run keeps its locks, its slots and its answer: the job's own end holds them for it (index.mjs), and the answer stays
			// written as under way, which puts the question to a person again. So does one that turns out to have read it as it was being ended.
			const safe = gone || !mayRun;
			if (claim !== null && safe && !heard.has(line.wait)) await landed(claim.undo);
			if (money) await ask.unreserve({ ran: !safe || heard.has(line.wait) });
			if (taken && safe) await holds.giveBack();
		};
		const no = (why) => ({ why, after });
		const cut = () => halted() !== null;
		if (wantsAsk && asks >= PAUSE_ASKS_MAX) return no("asks");
		const may = await ask.may(record);
		if (may.ok !== true) return may.wait ? { wait: true, hold: may.hold } : no(may.why);
		if (cut()) return no(halted());
		const held = await holds.take();
		if (held.ok !== true) return held.busy ? { wait: true, hold: held.hold } : no(held.why);
		taken = true;
		if (cut()) return no(halted());
		const reserved = await ask.reserve();
		if (reserved.ok !== true) {
			if (!reserved.wait) return no(reserved.why);
			await holds.giveBack();
			return { wait: true };
		}
		money = true;
		if (cut()) return no(halted());
		void say("waking");
		claim = await ask.claim(record);
		if (claim === null) return no("ended");
		const thisWait = Math.max(0, now() - since);
		let told;
		try {
			told = await ask.tell(record, { waitedMs: thisWait });
		} catch {
			return no("failed");
		}
		if (cut()) return no(halted());
		board.remove(jobId);
		// The last step before anything runs: the word that the answer is under way. From here its clocks run, and no later write is waited for.
		const goesOn = async () => {
			if ((await claim.goes(jobKey)) !== true || cut()) return false;
			mayRun = true;
			went();
			holds.running();
			return true;
		};
		if (asleep !== null) {
			if (!(await goesOn())) return no(halted() ?? "failed");
		} else {
			const failed = await box.thaw({ waitedMs: thisWait, text: told.text, settled: told.settled, last: goesOn });
			if (failed !== null) return no(halted() ?? (failed === "thaw-failed" ? "failed" : failed));
		}
		waitedMs += thisWait;
		if (wantsAsk) asks += 1;
		log("question_woken", { jobId, waitedMs: thisWait, asleep: asleep !== null });
		unread = {
			wait: line.wait,
			async confirm() {
				let stood;
				await landed(async () => (stood = await store.woke(id, generation, queue, jobId)) !== false);
				// Its job was found over meanwhile, and its question went back to a person: what is written of that stays.
				if (stood !== true) return log("question_answer_read_late", { jobId });
				await store.put(id, { generation, state: "woken", runId, since, moved: told.moved });
			},
			async after(gone, why) {
				await after(gone);
				await holds.leave();
				await store.put(id, { generation, state: "closed", runId, since, why });
				await store.unmark(queue, jobId, startedAt);
			},
		};
		if (heard.has(line.wait)) answered(line.wait);
		if (asleep === null) return { done: { woken: true } };
		return { done: { slept: asleep, waking: { wait: line.wait, waitedMs: thisWait, text: told.text, settled: told.settled } } };
	};

	for (;;) {
		const lines = [];
		let next = null;
		let hear = () => {};
		const running = start({ pausing: { onWaiting: (line, box) => { lines.push([line, box]); hear(); }, onAnswered: answered }, waking: slept?.waking ?? null, used }).then(
			(result) => ({ result }),
			(error) => ({ error }),
		);
		while (next === null) {
			const line = new Promise((resolve) => (lines.length > 0 ? resolve(true) : (hear = () => resolve(true))));
			const first = await Promise.race([running, line]);
			if (first !== true) {
				// It ended without a word that it read its answer, so it did nothing with it: the answer goes to the run queued for it, and this one ends
				// on its question. A run that slept did run, so it is no start to refund and try again either.
				if (unread !== null) {
					const { after } = unread;
					unread = null;
					log("question_wake_failed", { jobId, asleep: slept !== null });
					await after(holds.gone(), signal?.aborted ? "stopped" : "failed");
					if (slept !== null) return { ...slept.slept, ...used, pauseClosed: true };
					if (first.error !== undefined) throw first.error;
					return { ...first.result, ...(used !== null ? addRunCounts(used, first.result) : {}), pauseClosed: true };
				}
				await confirming;
				if (first.error !== undefined) throw first.error;
				return { ...first.result, ...(used !== null ? addRunCounts(used, first.result) : {}) };
			}
			const [said, box] = lines.shift();
			// A run that asks again read its last answer, whatever became of the line that says so.
			if (unread !== null) answered(unread.wait);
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
