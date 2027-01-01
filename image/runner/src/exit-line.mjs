import { createHmac } from "node:crypto";
import { readSync, writeSync } from "node:fs";
import { fitLoaded } from "./loaded.mjs";
import { readKeyFrame } from "./steer-frames.mjs";

/**
 * The runner's exit line, and the key that authenticates it (issue #545, INT-RUNNER-EXIT-CODE-PROTOCOL).
 *
 * The worker reads the job's outcome telemetry (tokens, usage, turns, session, context, and through them the dollar
 * settlement) off the LAST `{"event":"exit",...}` line on the container's stdout. That stream is not the runner's
 * alone: a job's own tool can write to it (a child opens `/proc/<pid>/fd/1` of the runner or of the init process,
 * measured on Docker Desktop, rootful Docker 29 and rootless Podman 4.9 and 5.8). No reader policy can tell the
 * runner's bytes from an imitation of them, so the line now carries a MAC the job's tools cannot compute.
 *
 * The key is per job, random, minted by the worker and handed over on the container's STDIN, which the runner reads
 * to EOF before anything else runs. Why stdin and not the other channels, each measured from a tool child in the
 * job's own container (the runner's uid, `--cap-drop=ALL`, `no-new-privileges`, `--init`):
 *   - an environment variable is readable from `/proc/1/environ` (the init process, which exec'd the runner with the
 *     same environment) on every venue, and from the runner's own `/proc/<pid>/environ`, which is fixed at exec, so
 *     deleting it from `process.env` hides nothing;
 *   - a file on a mount is readable by the same uid until it is gone, and `/job` is read-only, so the runner could
 *     not delete it;
 *   - stdin, once drained, reads as EOF from `/proc/1/fd/0` and from the runner's fd 0 alike: the bytes are consumed.
 * What remains is the runner's MEMORY (`/proc/<pid>/mem`), which held the key on Docker Desktop (no Yama) and on
 * Fedora (Yama `ptrace_scope` 0). The image closes that by running the runner under an EXEC-ONLY copy of node
 * (`/opt/pi-dispatch/runner-node`, mode 0711, root-owned): the kernel marks a process that exec'd a binary its user
 * cannot read as not dumpable, and a non-dumpable process's `/proc/<pid>/mem`, `environ` and `fd` are refused to the
 * same uid without CAP_SYS_PTRACE, which `--cap-drop=ALL` removes. Measured EACCES on all four venues.
 * And the runner's own INSPECTOR, which the exec-only node does not touch (it is the process serving its own memory):
 * a SIGUSR1 from the same uid, or `process._debugProcess(pid)`, opens it on 127.0.0.1:9229, and the loopback exists
 * under `--network none`, so a tool could take a heap snapshot holding the key. Open from #545 until issue #596's
 * review found it; both key holders (the supervisor and the runner) now start with `--disable-sigusr1`
 * (image/entrypoint.sh, image/runner/src/supervise.mjs `RUNNER_NODE_FLAGS`), and verify-image.sh probes both.
 *
 * A MAC of the line rather than the bare key printed on it: the job's tools can open the container's stdout pipe for
 * READING (`/proc/1/fd/1`, measured on every venue), so a line carrying the key itself could be read off the pipe and
 * the key reused on a forged line. A stolen MAC'd line is only the genuine line again, and a line taken off the pipe
 * and never put back reads as missing, which settles at the floor.
 */

/** The variable that tells the runner a key is waiting on stdin. Its value is the channel's name, never a secret. */
export const EXIT_AUTH_ENV = "PI_EXIT_AUTH";
/** The key alone on stdin, then EOF: every attempt but a stdin-steered one. */
export const EXIT_AUTH_STDIN = "stdin";
/**
 * Issue #686: the key as frame 1 of the steer frame channel (steer-frames.mjs), the pipe then left OPEN for message
 * frames. Written by the worker only beside PI_STEER=1, on a copying venue, to an image declaring `steerStdin`. Any
 * value but these two is a worker the runner does not understand, said on the log (`unknown-channel`).
 */
export const EXIT_AUTH_STDIN_FRAMES = "stdin-frames";
/** The key's shape: 32 random bytes as lowercase hex, exactly what the worker writes. */
export const EXIT_KEY_PATTERN = /^[0-9a-f]{64}$/;
/** The exit code of a runner stopped by SIGTERM, the code a signal-killed node would have had (128 + 15). */
export const EXIT_TERMINATED = 143;
/** The suffix a signed exit line ends with, before the closing brace. */
const AUTH_KEY = '"auth":"';
/**
 * How many characters of a container's stdout the worker keeps to read this line from (TAIL_CAP_BYTES in
 * worker/src/run-history.mjs, which is not in the image, so it cannot be imported; exit-line.test.mjs drives the real
 * sink at this boundary, so the two cannot part unnoticed). A line whose head leaves the tail fails its MAC, and with no
 * verified line every field reads null and the dollars settle at the floor.
 */
export const EXIT_TAIL_BYTES = 8 * 1024;
/**
 * The most one exit line may take, its two newlines and its signature included (issue #800,
 * INT-RUNNER-EXIT-CODE-PROTOCOL): the tail, less the supervisor's longest line at a 44-character job id (524), which can
 * follow it when the runner is killed after writing, less 20 to spare. 7680 until issue #1739's `pidsRefused` made that line 31 longer. Held here at the writer, on every path, because
 * no one field's cap can hold it: the fields a run can carry together passed the tail before this existed.
 * REJECTED: raising the worker's tail. It does nothing for an older worker reading a newer image, and that pairing is
 * exactly what a host mid-upgrade runs.
 */
export const EXIT_LINE_MAX_BYTES = 7648;
/**
 * The most a line may take with a form of `loaded` on it (issue #800, INT-RUNNER-EXIT-CODE-PROTOCOL): 6 KiB, which leaves the
 * 2 KiB of the tail a line had before that field existed. `EXIT_LINE_MAX_BYTES` sets aside the supervisor's line and nothing
 * more, and the line is not the job's last write: the process lives on until its event loop drains (`process.exitCode`,
 * run-job.mjs), so an extension's timer, a child that outlived the session or a shutdown log can still write to stdout. A few
 * hundred bytes after a 7.6 KB line push its head out of the tail, the MAC fails, every field reads null and the dollars settle
 * at the floor, and a field nothing decides by must not be what made the line that long.
 * REJECTED: lowering `EXIT_LINE_MAX_BYTES` to this. A line with no `loaded` on it could already reach that size, and it would
 * then lose its message to a limit that is here for the sake of a field it does not carry.
 */
export const EXIT_LINE_LOADED_MAX_BYTES = 6 * 1024;
/**
 * The most `message` may take of the line as written (issue #800), held before any form of `loaded` is chosen. A provider's
 * error is the one field here whose size says nothing about the run: 1,700 CJK characters pass capExitMessage, which
 * counts as JSON.stringify spells them, and escape to six bytes each here, so one such error took the whole record of what
 * the job loaded down to its smallest form, for a sentence whose head says what it is.
 */
export const EXIT_MESSAGE_MAX_BYTES = 2048;
/**
 * The most a line may take for the sake of its `message` (issue #985): 6 KiB as written, the 2 KiB of the tail every line
 * had to spare before its fields grew, as a form of `loaded` is held to (`EXIT_LINE_LOADED_MAX_BYTES`). The message gets
 * what the fully built line, with an empty message and no form of `loaded` (its BASE), leaves under it, and never more than
 * `EXIT_MESSAGE_MAX_BYTES` (nor than capExitMessage's 1700 escaped characters, applied before). Counted as written, so a
 * non-ASCII character costs its six bytes. A line with few keys keeps the whole message; the worst-case line, the one
 * worker/test/run-history.test.mjs builds, stays under 6 KiB with the message filling what remains, and the label stays
 * 2 KiB inside the worker's tail. A line whose base already passes it keeps the head of its message, at most
 * `EXIT_MESSAGE_FLOOR_BYTES`, while the whole line stays at or under `EXIT_LINE_WITH_MESSAGE_FLOOR_MAX_BYTES`, and past that
 * the `... [truncated N chars]` marker alone, so a cut message never reads as no message (`messageRoom`).
 * REJECTED: another global cut of the 1700 (2000, 1900, 1800 and 1700 so far, each when a field grew the worst case),
 * which took the message from every line for the sake of the largest.
 */
export const EXIT_LINE_WITH_MESSAGE_MAX_BYTES = 6 * 1024;
/**
 * The head of a message a line keeps when its base passes `EXIT_LINE_WITH_MESSAGE_MAX_BYTES` (issue #985): 256 bytes as
 * written, enough for a provider's status and the start of its sentence, while the whole line stays at or under
 * `EXIT_LINE_WITH_MESSAGE_FLOOR_MAX_BYTES`, 7 KiB, which still leaves the tail 1 KiB past the supervisor's line.
 */
export const EXIT_MESSAGE_FLOOR_BYTES = 256;
export const EXIT_LINE_WITH_MESSAGE_FLOOR_MAX_BYTES = 7 * 1024;

/**
 * The room a message gets on a line whose base (the line as written with an empty message) is `base` bytes:
 * `min(EXIT_MESSAGE_MAX_BYTES, max(6 KiB - base, min(256, 7 KiB - base)))`, which can be 0 or less (then the writer
 * keeps the marker alone).
 */
export function messageRoom(base) {
	return Math.min(EXIT_MESSAGE_MAX_BYTES, Math.max(EXIT_LINE_WITH_MESSAGE_MAX_BYTES - base, Math.min(EXIT_MESSAGE_FLOOR_BYTES, EXIT_LINE_WITH_MESSAGE_FLOOR_MAX_BYTES - base)));
}
/**
 * The supervisor's longest line with its job id taken out: `oom-killed` beside `SIGKILL`, every `resources` key at the
 * largest safe integer, signed, with both newlines. Pinned against the real writer in exit-line.test.mjs.
 */
export const SUPERVISOR_LINE_BYTES = 480;

/**
 * The most this job's line may take. EXIT_LINE_MAX_BYTES holds up to a 64-character id, and a cron trigger's id alone
 * may be 176 (worker/src/triggers.mjs CRON_ID_MAX), which makes `pi-job-repeat_<id>_<millis>` 207: past 64, each
 * character the supervisor's line grows by comes off this one, so the pair still fits the tail.
 */
export function exitLineMaxBytes(jobId) {
	return Math.min(EXIT_LINE_MAX_BYTES, EXIT_TAIL_BYTES - SUPERVISOR_LINE_BYTES - Buffer.byteLength(typeof jobId === "string" ? jobId : "", "utf8"));
}

/**
 * A value as the line's JSON, in ASCII: every code unit past 0x7f spelled `\uXXXX`, which JSON.parse reads back as the
 * same string. The worker's sink decodes each stdout chunk alone (`chunk.toString("utf8")`), so a multi-byte character
 * that a pipe hands over in two chunks becomes U+FFFD twice, and the MAC, taken over the bytes the runner wrote, no
 * longer verifies: one curly quote in a provider's error could cost the whole line. Escaped BEFORE signing, so the
 * bytes signed, the bytes written and the text the worker verifies are one string, and a line is as many bytes as it
 * is characters, the measure the tail cuts by.
 */
export function exitLineJson(value) {
	return JSON.stringify(value).replace(/[\u0080-\uffff]/g, (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

/**
 * `message` cut to fit `room` bytes of the line, on whole code points, with capExitMessage's marker. The marker's longest
 * spelling is set aside before the walk, so the count it ends up printing cannot overrun; a room too small for even
 * that is the empty string. The walk stops at the room, so a message of any length costs no more than the room does.
 */
function cutExitMessage(message, room) {
	const marker = (cut) => `... [truncated ${cut} chars]`;
	const reserved = marker(message.length).length;
	if (reserved > room) return "";
	let kept = "";
	let spent = 0;
	for (const char of message) {
		const cost = exitLineJson(char).length - 2;
		if (spent + cost + reserved > room) return `${kept}${marker(message.length - kept.length)}`;
		kept += char;
		spent += cost;
	}
	return message;
}

/** HMAC-SHA256 of the line's unsigned bytes, keyed by the key's own 64 characters. */
export function exitLineMac(key, body) {
	return createHmac("sha256", key).update(body, "utf8").digest("hex");
}

/**
 * The signed form of one exit line: the unsigned JSON with `"auth":"<mac>"` as its LAST key. Last, so the worker
 * recovers the signed bytes by cutting a fixed-length suffix, with no second serialisation to agree on.
 */
export function signExitLine(body, key) {
	return `${body.slice(0, -1)},${AUTH_KEY}${exitLineMac(key, body)}"}`;
}

/**
 * Drain fd 0 to EOF and return what it held (at most `max` bytes kept; the rest is read and dropped, so nothing
 * stays in the pipe for a later reader). Synchronous, because it runs before anything else and a tool must not exist
 * while the key is still in the pipe. A non-blocking descriptor's EAGAIN is waited out in short sleeps.
 */
export function drainStdin({ fd = 0, max = 4096, read = readSync, sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) } = {}) {
	const kept = [];
	let size = 0;
	const buf = Buffer.alloc(1024);
	for (;;) {
		let n;
		try {
			n = read(fd, buf, 0, buf.length, null);
		} catch (error) {
			if (error?.code === "EAGAIN") {
				sleep(10);
				continue;
			}
			if (error?.code === "EOF") break;
			throw error;
		}
		if (n === 0) break;
		if (size < max) kept.push(Buffer.from(buf.subarray(0, Math.min(n, max - size))));
		size += n;
	}
	return Buffer.concat(kept).toString("utf8");
}

/**
 * The key this job's exit line is signed with: `{ key, problem }`. No `PI_EXIT_AUTH` means a worker that predates
 * the channel, or an image run by hand: no key, no problem, and the exit line is unsigned exactly as before. A worker
 * that asked for a key and did not deliver a usable one is a `problem` the runner logs, and the run goes on unsigned,
 * which the worker then settles at the floor: failing open on the telemetry, closed on the money, and said.
 */
export function readExitKey(env, { drain = drainStdin, readFrame = readKeyFrame } = {}) {
	// env-internal PI_EXIT_AUTH: written by the worker into the job's closed env map (buildContainerEnv), never an operator key.
	const channel = env.PI_EXIT_AUTH;
	if (channel === undefined) return { key: null, problem: null };
	// Issue #686: EXACTLY frame 1, never a byte past it, and the pipe left open: what follows is message frames, read by
	// the inbox (src/inbox.mjs) once pi has loaded. `consumed` is how many bytes of the attempt's budget the key took.
	if (channel === EXIT_AUTH_STDIN_FRAMES) {
		let read;
		try {
			read = readFrame();
		} catch {
			return { key: null, problem: "unreadable", frames: true, consumed: 0 };
		}
		return { key: read.key ?? null, problem: read.problem ?? (read.key ? null : "malformed"), frames: true, consumed: read.bytes?.length ?? 0 };
	}
	if (channel !== EXIT_AUTH_STDIN) return { key: null, problem: "unknown-channel" };
	let raw;
	try {
		raw = drain();
	} catch {
		return { key: null, problem: "unreadable" };
	}
	const key = raw.trim();
	return EXIT_KEY_PATTERN.test(key) ? { key, problem: null } : { key: null, problem: "malformed" };
}

/**
 * Write all of `text` to `fd` before returning (PR #555's review). The exit line is written right before the process
 * exits, and `process.stdout.write` followed at once by `process.exit` can lose the tail of a large write on a pipe:
 * stdout is asynchronous where libuv made the pipe non-blocking, and exit does not wait for it. A synchronous loop
 * owns every byte instead, waiting out a full pipe's EAGAIN in short sleeps.
 */
export function writeAllSync(fd, text, { write = writeSync, sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) } = {}) {
	const buf = Buffer.from(text, "utf8");
	let off = 0;
	while (off < buf.length) {
		try {
			off += write(fd, buf, off, buf.length - off);
		} catch (error) {
			if (error?.code !== "EAGAIN") throw error;
			sleep(1);
		}
	}
}

/** The forms of a noted `loaded`. A throw here would lose the whole line and its money over a record nothing decides by. */
function loadedForms(loaded) {
	try {
		return fitLoaded(loaded);
	} catch {
		return [null];
	}
}

/**
 * What a line keeps when nothing else fits: its verdict and what the settlement reads, each only when the line had it. `usage`
 * only on request, because the two tries differ by it: `dollarSettlement` (worker/src/dollar-budget.mjs) floors a run that made
 * calls with no ledger, so tokens alone cost the very money this line is kept for. Nothing bounds it, though, so the writer
 * tries with it first and then without, and a ledger too long to fit fails closed at the floor, as a line with none does.
 */
function lastResortFields(fields, { usage }) {
	const names = ["code", "reason", "why", "by", "tokens", ...(usage ? ["usage"] : [])];
	return Object.fromEntries(names.filter((name) => fields?.[name] !== undefined).map((name) => [name, fields[name]]));
}

/**
 * The line to write, measured in bytes on the whole write, signature and newlines included, because that is what has to
 * stay inside the tail. In the order the room runs out: the largest form of `loaded` that fits; then the smallest form
 * and `message` cut to the room left, because the head of a provider's error says what it is and nothing else says
 * what the job loaded; then no `loaded` and the message given what that frees; then the last resort, with `usage` and then
 * without it; then, because the last resort keeps `reason` and `tokens` as they came and nothing bounds those, the smallest line there is. `forms` is
 * `[null]` for a line with nothing noted. A form of `loaded` is held to `loadedMaxBytes` and everything else to `maxBytes`,
 * so the line with no form on it is the one that can still use the room the field may not.
 */
function fitExitLine({ compose, forms, message, atomic = false, maxBytes, loadedMaxBytes, lastResort, smallest }) {
	const size = (line) => Buffer.byteLength(line, "utf8");
	const limitOf = (form) => (form === null ? maxBytes : loadedMaxBytes);
	for (const form of forms) {
		const line = compose(form);
		if (size(line) <= limitOf(form)) return line;
	}
	for (const form of new Set([forms.at(-1), null])) {
		const whole = compose(form);
		if (size(whole) <= limitOf(form)) return whole;
		if (typeof message !== "string") continue;
		const room = limitOf(form) - size(compose(form, { message: "" }));
		// A message that is already the marker alone (`atomic`) is not cut again: a cut marker would count its own characters.
		if (room >= 0) return compose(form, { message: atomic ? "" : cutExitMessage(message, room) });
	}
	for (const usage of [true, false]) {
		const resort = lastResort({ usage });
		if (size(resort) <= maxBytes) return resort;
	}
	return smallest();
}

/**
 * The one writer of the exit line, and the SIGTERM path that uses it (issue #545).
 *
 * `writeExit(fields)` writes the line once and only once, signed when there is a key: a second call (a SIGTERM that
 * lands after the decided line, or the reverse) writes nothing, so the worker never sees two genuine lines with two
 * different codes. `terminate(fields)` is the SIGTERM handler's body: with no line written yet it writes one with
 * `code: 143`, `reason: "terminated"` and whatever the caller's fields say was spent, then exits 143, inside the
 * container's stop grace period; with a line already written it exits with THAT line's code, so the container's
 * exit code and the last line still agree. Before this the runner had no handler, so a `docker stop` killed it
 * mid-run and no genuine line followed whatever a tool had written.
 *
 * The line it writes fits `maxBytes` (exitLineMaxBytes): a noted `loaded` falls to a smaller form, none of which may take the
 * line past `EXIT_LINE_LOADED_MAX_BYTES`, a `message` too long
 * for the room left is cut, and, past that, only what the settlement reads is kept, marked `lineCut`, because such a line
 * still verifies and an oversized one reads as no line at all. If even that is over (a `reason` or `tokens` nothing bounded),
 * the line is `{ event, code, lineCut }`, under any limit a real job id leaves: it names no job id, and with no tokens it
 * settles at the floor, which fails closed. A noted `loaded` that did not make it is said with `loadedCut: true` on the line
 * that went without it, on every one of these, so it never reads like an older image's silence. Before any of that, the
 * message gets only what `messageRoom` leaves it (issue #985), and at least its marker. `maxBytes` is a seam
 * for the harness that proves a write past a pipe's buffer survives.
 *
 * `shape(fields)` (issue #1136) rewrites the fields of every line before anything is read from them, the code included:
 * a resident's runner names the stops that end its segment with the resident's own reason and code (resident.mjs
 * `residentExitFields`), on whichever path writes the line. The default leaves every job's line as it was. `exitCode()`
 * is the code the written line said (1 before any line), the code a resident's process exits with, so the container's
 * code and the line agree however the line was shaped.
 */
export function createExitWriter({ key = null, jobId, write, exit, shape = (fields) => fields, resources = () => null, maxBytes = exitLineMaxBytes(jobId) }) {
	let written = false;
	// Facts learned along the way, on the line however the run ends (issue #796: whether a canary's candidate loaded, on every exit path after the load).
	let noted = {};
	// The code the process exits with once the line is out: the line's own, or 1 (the runner's catch-path default,
	// `outcome.code ?? EXIT_INFRA`) for a line that named none.
	let writtenCode = 1;
	function writeExit(given) {
		if (written) return false;
		written = true;
		const fields = shape(given);
		if (Number.isSafeInteger(fields?.code)) writtenCode = fields.code;
		// Issue #596: what the container used, read HERE, by the one writer every path goes through (the decided line, the
		// catch path and SIGTERM), and at the last moment before the line exists, so the peak and the CPU time cover
		// everything the job did before it. Last of the fields (before the signature), and omitted when nothing could be
		// read, so a line with nothing to say stays byte-identical to what every older worker already parses.
		let used = null;
		try {
			used = resources();
		} catch {
			used = null;
		}
		const usedField = used !== null && typeof used === "object" ? { resources: used } : {};
		const lineOf = (value) => {
			const body = exitLineJson(value);
			return `\n${key ? signExitLine(body, key) : body}\n`;
		};
		// `loaded` (issue #800) is noted whole and fitted here, the one place that knows how much room this line leaves it.
		const { loaded, ...notes } = noted;
		const forms = loaded === undefined ? [null] : loadedForms(loaded);
		const cutOff = loaded === undefined ? {} : { loadedCut: true };
		const compose = (form, over = {}, given = fields) => lineOf({ event: "exit", jobId, ...notes, ...(form === null ? cutOff : { loaded: form }), ...given, ...over, ...usedField });
		// Before any form is chosen, so an error's length cannot be what costs the record: what messageRoom gives this line's
		// base (issue #985), and when that is too little even for the marker, the marker alone, which fitExitLine then keeps
		// whole or drops under the hard cap.
		let said = fields;
		let atomic = false;
		if (typeof fields?.message === "string") {
			const kept = cutExitMessage(fields.message, messageRoom(Buffer.byteLength(compose(null, { message: "" }), "utf8")));
			atomic = kept === "" && fields.message !== "";
			said = { ...fields, message: atomic ? `... [truncated ${fields.message.length} chars]` : kept };
		}
		const lastResort = (keep) => lineOf({ event: "exit", jobId, ...lastResortFields(said, keep), lineCut: true, ...cutOff });
		const smallest = () => lineOf({ event: "exit", ...(Number.isSafeInteger(said?.code) ? { code: said.code } : {}), lineCut: true, ...cutOff });
		write(fitExitLine({ compose: (form, over = {}) => compose(form, over, said), forms, message: said?.message, atomic, maxBytes, loadedMaxBytes: Math.min(maxBytes, EXIT_LINE_LOADED_MAX_BYTES), lastResort, smallest }));
		return true;
	}
	/**
	 * Issue #1567: the line a wait begins with, which says what the exit line would have said had the run ended here
	 * (question-wait.mjs). Same fields, same bounds and same signature, under its own `event`, which is inside the signed bytes.
	 * It is not the exit line: a run writes one per wait and its exit line after them. Nothing is written once the run has ended.
	 */
	function writeWaiting(event, wait, fields) {
		if (written) throw new Error("the run has ended");
		const lineOf = (value) => {
			const body = exitLineJson(value);
			return `\n${key ? signExitLine(body, key) : body}\n`;
		};
		let used = null;
		try {
			used = resources();
		} catch {
			used = null;
		}
		const usedField = used !== null && typeof used === "object" ? { resources: used } : {};
		const { loaded, ...notes } = noted;
		for (const form of loaded === undefined ? [null] : [...loadedForms(loaded), null]) {
			const cut = loaded !== undefined && form === null ? { loadedCut: true } : {};
			const line = lineOf({ event, jobId, wait, ...notes, ...(form === null ? cut : { loaded: form }), ...fields, ...usedField });
			if (Buffer.byteLength(line, "utf8") > (form === null ? maxBytes : Math.min(maxBytes, EXIT_LINE_LOADED_MAX_BYTES))) continue;
			write(line, { more: true });
			return;
		}
		// Too long to be read whole, so its signature would not verify and the worker would never hear of the wait.
		throw new Error("the waiting line does not fit");
	}
	/** Issue #1567: the line that says the answer to `wait` was read, signed as the others are and with nothing else on it. */
	function writeAnswered(event, wait) {
		if (written) throw new Error("the run has ended");
		const body = exitLineJson({ event, jobId, wait });
		write(`\n${key ? signExitLine(body, key) : body}\n`, { more: true });
	}
	/**
	 * Issue #1603: what the run has spent so far (spent.mjs), signed as the others are. True when it was written: without a key it is
	 * not, since a page would then show an amount any tool could have said, and nothing follows the exit line.
	 */
	function writeSpent(tokens) {
		if (written || !key) return false;
		write(`\n${signExitLine(exitLineJson({ event: "spent", jobId, tokens }), key)}\n`, { more: true });
		return true;
	}
	/**
	 * Issue #1843: asks the worker for the agent's own user, which only it can start (`INT-AGENT-APART`). Signed as the others are, so a job that writes such a line gets nobody. It holds a port and nothing secret: the key of
	 * the two ends is worked out from this run's, on both sides.
	 */
	function writeAgent({ agent, port }) {
		if (written || !key) throw new Error("only a signed run can ask for an agent");
		write(`\n${signExitLine(exitLineJson({ event: "agent", jobId, agent, port }), key)}\n`, { more: true });
	}
	function terminate(fields = {}) {
		if (!written) writeExit({ code: EXIT_TERMINATED, reason: "terminated", ...fields });
		exit(writtenCode);
	}
	return { writeExit, writeWaiting, writeAnswered, writeSpent, writeAgent, terminate, written: () => written, exitCode: () => writtenCode, note: (fields) => { noted = { ...noted, ...fields }; } };
}
