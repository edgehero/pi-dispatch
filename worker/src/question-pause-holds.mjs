/**
 * What a job gives back while its sandbox waits paused, and takes again before it goes on (issue #1567): this host's half of
 * question-pause.mjs. The holds are the job's own lists, as its pickup made them (index.mjs), so whatever ends the job gives back
 * what it holds at that moment and nothing else; each entry says how it was bound, since that is what it asks for again.
 *
 * IN THE PICKUP'S ORDER, which is what rules out two jobs that wait for each other: the locks, the repository and the project, the
 * models' and the devices' slots, and the host's room last. All or nothing: what was taken goes back where the next one is busy. A lock
 * that something shared stands behind is not in it: it was never given back, and is held for at most fifteen minutes.
 *
 * WHAT IT ASKS FOR IS WHAT THE FILES SAY NOW, never what they said at its pickup: a limit lowered while it waited holds for it as it does
 * for any job that starts.
 */
import { hash16 } from "./fleet-lease.mjs";
import { lockKept } from "./question-pause.mjs";

/**
 *   - `lockHolds`, `scopeHolds`, `endpointHolds`: the pickup's lists. A scope or an endpoint entry with a `limit` can be taken again; one without
 *     (a schedule's own slot) is kept through the wait. `scopesNow()` are the scopes a pickup of this job would take now, `{ key, limit,
 *     leased }`, and `endpointLimit(id)` the slots its endpoint declares now, null where nothing says.
 *   - `room` is the host budget's part: `pause()`, `sleep()` and `wake()` with this job's ticket and size (`hostBudget`).
 *   - `slot()` gives the job's place in the queue's loop to the next one (`detachableJobs`); it is not taken back, since from then on
 *     the host budget's count is what bounds the running jobs, and this one is in it again at its wake.
 *   - `clocks` holds and releases the job's own timers; `gone()` is whether every container of the job that ended is known to be gone.
 */
export function makePausedHolds({ jobId, rules, lockHolds, scopeHolds, endpointHolds, scopesNow, endpointLimit = () => null, lockStore, lockScore, inFlight, scopeLease, endpointSlots, endpointLease, room, slot, clocks, gone = () => true, waiting = async () => 0, onPause = () => {}, onRun = () => {} }) {
	const turnTaking = lockHolds.filter((hold) => !lockKept(rules, hold.name)).map((hold) => hold.name);
	const endpoints = endpointHolds.map(({ id, limit, leased }) => ({ id, limit, leased }));
	const shared = () => lockHolds.find((hold) => lockKept(rules, hold.name)) ?? null;
	let slotLeft = false;
	let frozen = false;
	let slept = false;
	let inLine = 0;
	// What was given back last: nothing is asked for before that landed, since a late release would free what was just taken.
	let going = Promise.resolve();
	const drop = (list, of) => {
		const taken = [];
		for (let i = list.length - 1; i >= 0; i--) if (of(list[i])) taken.push(...list.splice(i, 1));
		return taken;
	};
	const giveBackAll = async () => {
		const ends = drop(endpointHolds, () => true);
		for (const hold of ends) endpointSlots.release(hold.id);
		const rows = drop(scopeHolds, (hold) => hold.limit !== undefined);
		for (const hold of rows) inFlight.release(hold.key);
		const locks = drop(lockHolds, (hold) => !lockKept(rules, hold.name));
		going = Promise.all([going, ...[...ends, ...rows, ...locks].map((hold) => hold.fleet?.release?.())]);
		await going;
	};
	return {
		frozen() {
			frozen = true;
			clocks.hold();
		},
		running() {
			slept = false;
			if (frozen) clocks.release();
			frozen = false;
		},
		gone,
		async giveBack() {
			room.pause();
			// One that sleeps has no container, so it holds no memory between two tries either.
			if (slept) room.sleep();
			onPause();
			if (!slotLeft) {
				slotLeft = true;
				slot();
			}
			await giveBackAll();
		},
		asleep() {
			slept = true;
			room.sleep();
		},
		sharing: () => shared() !== null,
		/** What it keeps that is shared: the lock's name, and how many jobs wait for it (as last read, since a page is no reason to hold a wait up). */
		sharedKept() {
			const name = shared()?.name;
			if (name === undefined) return null;
			void waiting(name).then((n) => (inLine = n), () => {});
			return { name, waiting: inLine };
		},
		async take() {
			const busy = async (what) => {
				await giveBackAll();
				return { busy: what };
			};
			await going;
			if (turnTaking.length > 0) {
				// No bound on how long its turn takes (`PI_LOCK_WAIT_MAX_MS`): the pause's own end is one. It stands where the job first stood.
				const got = await lockStore.take(turnTaking, { jobId, score: lockScore });
				if (got?.granted !== true) return busy("lock");
				for (const [i, fleet] of (got.holds ?? []).entries()) lockHolds.push({ name: turnTaking[i], fleet });
			}
			for (const { key, limit, leased } of scopesNow()) {
				if (!inFlight.tryAcquire(key, limit)) return busy("slot");
				const hold = { key, limit, leased, fleet: null };
				scopeHolds.push(hold);
				if (leased) {
					hold.fleet = await scopeLease.acquire(jobId, { slots: limit, keyArgs: [hash16(key)] });
					if (!hold.fleet) return busy("slot");
				}
			}
			for (const { id, limit: before, leased } of endpoints) {
				const limit = endpointLimit(id) ?? before;
				if (!endpointSlots.tryAcquire(id, limit)) return busy("endpoint");
				const hold = { id, limit, leased, fleet: null };
				endpointHolds.push(hold);
				if (leased) {
					hold.fleet = await endpointLease.acquire(jobId, { slots: limit, keyArgs: [hash16(id)] });
					if (!hold.fleet) return busy("endpoint");
				}
			}
			const verdict = room.wake();
			if (verdict.admitted !== true) return { ...(await busy("room")), ...(verdict.hold !== undefined ? { hold: verdict.hold } : {}) };
			onRun();
			return { ok: true };
		},
		/** The job ends at its question: out of every line it stood in. */
		leave: async () => {
			if (turnTaking.length > 0) await lockStore.leave(turnTaking, jobId);
		},
	};
}
