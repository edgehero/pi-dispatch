/**
 * This process's own file mask as someone else read it (issue #1611), or a refusal to go on without one.
 *
 * Node reads the mask (`process.umask()`) by setting it to 0 and then putting it back, for the whole process. A file or a folder another
 * thread makes in between is open to every account on this machine, and a worker's file calls all run on other threads. So the worker reads
 * it once at its start, before it makes anything, and hands it on; whoever needs it and was given none fails here, never reads it itself.
 */
export function knownUmask(umask) {
	if (!Number.isInteger(umask) || umask < 0 || umask > 0o777) throw new TypeError("the process's file mask was not handed in: it is read once, as the worker starts (issue #1611)");
	return umask;
}
