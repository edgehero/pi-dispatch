/**
 * Issue #1864: told before this process starts another program, whoever starts it: an extension that runs while pi loads may start a
 * pi, or a script that starts one, and what that asks a model is in no meter of this process yet. Told BEFORE, since a synchronous
 * start blocks the event loop for as long as its program lives: nothing on a timer sees it, and a hang of it is a hang of the runner.
 *
 * `spawn`, `exec`, `execFile` and `fork` all go through ChildProcess's own `spawn`; the three synchronous ones each have their own way.
 * A worker thread has its own copy of the module: a pi it starts is seen while it lives or by its ledger (child-watch.mjs), both on this
 * thread's timer, so not while this thread is blocked as well.
 */
import childProcess, { ChildProcess } from "node:child_process";
import { syncBuiltinESMExports } from "node:module";

const SYNC = Object.freeze(["spawnSync", "execSync", "execFileSync"]);

/** Calls `onStart` before each start, until the returned function is called. A throw in it never keeps a program from starting. */
export function watchProgramStarts(onStart) {
	const tell = () => {
		try {
			onStart();
		} catch {
			// What it would have said is then not said; the program starts as it would have.
		}
	};
	const undo = [];
	const wrap = (holder, name) => {
		const own = holder[name];
		const told = function (...args) {
			tell();
			return Reflect.apply(own, this, args);
		};
		holder[name] = told;
		// Somebody else's wrapper over this one stays: it still ends in the real function.
		undo.push(() => {
			if (holder[name] === told) holder[name] = own;
		});
	};
	wrap(ChildProcess.prototype, "spawn");
	for (const name of SYNC) wrap(childProcess, name);
	syncBuiltinESMExports();
	return () => {
		for (const back of undo.splice(0)) back();
		syncBuiltinESMExports();
	};
}
