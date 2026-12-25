/**
 * Issue #1612: the queues and workers a test file opens, closed when the file is over, also where a test failed before it closed
 * its own. An open one keeps its connection, and with it the file's process, for ever: the suite then says nothing more until its
 * time limit, and not which test it was. `keep(x)` hands `x` back; `closeAll()` belongs first in the file's `after`.
 *
 * Workers first and by force, since one whose job still runs would wait for it. Closing again what a test closed does nothing.
 */
export function closeAfter() {
	const open = new Set();
	return {
		keep: (x) => { open.add(x); return x; },
		async closeAll() {
			const all = [...open];
			open.clear();
			const isWorker = (x) => typeof x.run === "function";
			await Promise.allSettled(all.filter(isWorker).map((w) => w.close(true)));
			await Promise.allSettled(all.filter((x) => !isWorker(x)).map((q) => q.close()));
		},
	};
}
