/**
 * What a job gives back while its sandbox waits paused, and takes again before it goes on (issue #1567): this host's half of
 * question-pause.mjs. The holds are the job's own lists, as its pickup made them (index.mjs), so whatever ends the job gives back
 * what it holds at that moment and nothing else; each entry says how it was bound, since that is what it asks for again.
 *
 * IN THE PICKUP'S ORDER, which is what rules out two jobs that wait for each other: the locks, the repository and the project, the
 * models' and the devices' slots, and the host's room last. All or nothing: what was taken goes back where the next one is busy. A lock
 * that something shared stands behind is not in it: it was never given back, and is held for at most fifteen minutes.
 */
import { hash16 } from "./fleet-lease.mjs";
import { lockKept } from "./question-pause.mjs";

/**
 *   - `lockHolds`, `scopeHolds`, `endpointHolds`: the pickup's lists. A scope or an endpoint entry with a `limit` can be taken again; one without
 *     (a schedule's own slot) is kept through the wait.
 *   - `room` is the host budget's part: `pause()`, `sleep()` and `wake()` with this job's ticket and size (`hostBudget`).
 *   - `slot()` gives the job's place in the queue's loop to the next one (`detachableJobs`); it is not taken back, since from then on
 *     the host budget's count is what bounds the running jobs, and this one is in it again at its wake.
 *   - `clocks` holds and releases the job's own timers.
 */
export function makePausedHolds({ jobId, rules, lockHolds, scopeHolds, endpointHolds, lockStore, lockScore, inFlight, scopeLease, endpointSlots, endpointLease, room, slot, clocks, waiting = async () => 0, onPause = () => {}, onRun = () => {} }) {
	const turnTaking = lockHolds.filter((hold) => !lockKept(rules, hold.name)).map((hold) => hold.name);
	const scopes = scopeHolds.filter((hold) => hold.limit !== undefined).map(({ key, limit, leased }) => ({ key, limit, leased }));
	const endpoints = endpointHolds.map(({ id, limit, leased }) => ({ id, limit, leased }));
	let slotLeft = false;
	let inLine = 0;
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
		await Promise.all([...ends, ...rows, ...locks].map((hold) => hold.fleet?.release?.()));
	};
	return {
		frozen: () => clocks.hold(),
		running: () => clocks.release(),
		async giveBack() {
			room.pause();
			onPause();
			if (!slotLeft) {
				slotLeft = true;
				slot();
			}
			await giveBackAll();
		},
		asleep: async () => void room.sleep(),
		/** What it keeps that is shared: the lock's name, and how many jobs wait for it (as last read, since a page is no reason to hold a wait up). */
		sharedKept() {
			const kept = lockHolds[0];
			if (kept === undefined || !lockHolds.some((hold) => lockKept(rules, hold.name))) return null;
			const name = lockHolds.find((hold) => lockKept(rules, hold.name)).name;
			void waiting(name).then((n) => (inLine = n), () => {});
			return { name, waiting: inLine };
		},
		async take() {
			const busy = async (what) => {
				await giveBackAll();
				return { busy: what };
			};
			if (turnTaking.length > 0) {
				// No bound on how long its turn takes (`PI_LOCK_WAIT_MAX_MS`): the pause's own end is one. It stands where the job first stood.
				const got = await lockStore.take(turnTaking, { jobId, score: lockScore });
				if (got?.granted !== true) return busy("lock");
				for (const [i, fleet] of (got.holds ?? []).entries()) lockHolds.push({ name: turnTaking[i], fleet });
			}
			for (const { key, limit, leased } of scopes) {
				if (!inFlight.tryAcquire(key, limit)) return busy("slot");
				const hold = { key, limit, leased, fleet: null };
				scopeHolds.push(hold);
				if (leased) {
					hold.fleet = await scopeLease.acquire(jobId, { slots: limit, keyArgs: [hash16(key)] });
					if (!hold.fleet) return busy("slot");
				}
			}
			for (const { id, limit, leased } of endpoints) {
				if (!endpointSlots.tryAcquire(id, limit)) return busy("endpoint");
				const hold = { id, limit, leased, fleet: null };
				endpointHolds.push(hold);
				if (leased) {
					hold.fleet = await endpointLease.acquire(jobId, { slots: limit, keyArgs: [hash16(id)] });
					if (!hold.fleet) return busy("endpoint");
				}
			}
			const verdict = room.wake();
			if (verdict.admitted !== true) return busy("room");
			onRun();
			return { ok: true };
		},
		/** The job ends at its question: out of every line it stood in. */
		leave: async () => {
			if (turnTaking.length > 0) await lockStore.leave(turnTaking, jobId);
		},
	};
}
