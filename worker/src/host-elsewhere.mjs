/**
 * Work on other machines (issue #1359 row 11, `INT-HOST-REQUESTS`): what this host's worker does when a person on another
 * machine's console asks it for something only this machine holds. Each is `{ plan(input), apply(input, expected) }`, a plan
 * a pure observation with a digest of what it saw and would do, an apply that plans again and refuses `plan-stale` when that
 * differs, as every host operation's (`host-operations.mjs` hands these on). Every dependency is injected, so the tests run
 * on a temporary folder and fakes; `start.mjs` wires the real ones.
 *
 *   cron-fire      Start now on a schedule this host serves: the schedule `pi-dispatch run --trigger <id>` would queue
 *                  here, with Fire now's refusals of a kind the console never fires and its check that the folder has no
 *                  uncommitted change. The run is the schedule's own job, so at pickup it meets every gate and cap a run
 *                  of its schedule meets; nothing here reserves or spends.
 *   triggers-copy  Write another machine's triggers file over this one's: the plan says this file's rows and blocks (never
 *                  a value) for the console to say the change; the apply writes the copy byte for byte under the file's
 *                  lock, only where this host's own loader takes it and the file is still the one the plan read. The
 *                  file watcher then reloads the schedules as after any edit, and the agreement between machines does the rest.
 *   resident-log   The end of an always-on automation's segment log on this host, through the one reader of a log's end
 *                  (`readResidentLogTail`), and the list of its segment logs here: an operator's read, said on its page.
 */
import { createHash } from "node:crypto";
import nodeFs from "node:fs";
import { ELSEWHERE_LIMITS } from "./setup-contract.mjs";
import { replaceTriggersText, triggersFileFacts } from "./triggers-file.mjs";
import { listResidentLogs, readResidentLogTail } from "./resident-records.mjs";

const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const refused = (reason, extra = {}) => ({ state: "refused", reason, ...extra });

/**
 * Start now on a schedule this host serves (`cron-fire`). `triggersPath()` this host's triggers file (null where it schedules
 * no cron); `loadSchedules(text)` the worker's loader over it with this host's config (throws what it throws); `repoProblem(folder)`
 * the worker's folder rule (a sentence, or null); `dirty(folder)` `gitDirty`'s answer; `already(id)` whether a hand fire of it
 * is queued or running here (true, false or null for not known); `latch(queue, jobId)` the minute's latch every Fire now takes
 * (true where this one took it); `enqueue(schedule, now)` the schedule's job on `queue`, answering `{ id, existing }`.
 */
export function makeCronFire({ host, triggersPath = () => null, fs = nodeFs, loadSchedules, repoProblem = () => null, dirty = async () => false, already = async () => false, latch = async () => true, enqueue, queueName, jobIdOf, now = Date.now }) {
	/** What this host's file says of the schedule `id`, or a refusal. */
	async function read(input) {
		const path = triggersPath();
		if (typeof path !== "string" || path === "") return refused("triggers-unset");
		let text;
		try {
			text = fs.readFileSync(path, "utf8");
		} catch {
			return refused("triggers-unreadable");
		}
		let schedule;
		let raw;
		try {
			raw = (JSON.parse(text)?.triggers ?? []).find((t) => t?.on?.type === "cron" && t.on.id === input.id) ?? null;
			schedule = loadSchedules(text).find((s) => s.schedulerId === input.id) ?? null;
		} catch {
			return refused("triggers-invalid");
		}
		if (raw === null) return refused("cron-unknown");
		// The entry the person's console drew is the one this host would run, or the preview's cost and words were of another.
		if (sha256(JSON.stringify(raw)) !== input.entry) return refused("cron-entry-differs");
		if (raw.off === true) return refused("cron-off");
		if (schedule === null || schedule.unserved) return refused("cron-elsewhere");
		// Fire now's own refusals (`trigger-fire.mjs`), so a schedule fires from another machine as it would from this one's console.
		const data = schedule.data ?? {};
		if (data.kind !== "local" || data.command !== undefined || data.portfolio === true || data.roadmap !== undefined) return refused("cron-kind");
		return { text, schedule };
	}

	async function plan(input) {
		const got = await read(input);
		if (got.state === "refused") return got;
		const folder = got.schedule.data.folder;
		if (repoProblem(folder) !== null) return refused("folder-not-repo");
		const changed = await dirty(folder);
		if (changed === true) return refused("folder-dirty");
		if (changed !== false) return refused(changed === null ? "folder-not-repo" : "folder-unknown");
		let before = null;
		try { before = await already(input.id); } catch { before = null; }
		const flow = typeof got.schedule.data.flow === "string" && /^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/.test(got.schedule.data.flow) ? got.schedule.data.flow : null;
		return { got, plan: { id: input.id, flow, queue: queueName, already: before === true }, digest: hash({ op: "cron-fire", host, id: input.id, entry: input.entry, file: sha256(got.text), queue: queueName }) };
	}

	return {
		async plan(input) {
			const got = await plan(input);
			if (got.state === "refused") return got;
			return { state: "planned", reason: "ready", digest: got.digest, plan: got.plan };
		},
		async apply(input, expected) {
			const got = await plan(input);
			if (got.state === "refused") return got;
			if (got.digest !== expected) return refused("plan-stale");
			const instant = new Date(Number(now()));
			const jobId = jobIdOf({ triggerId: input.id, now: instant });
			// The minute's latch every Fire now takes, the console's and this one's alike: two people in one minute start one run.
			if ((await latch(queueName, jobId)) !== true) return refused("cron-fired-already", { plan: got.plan });
			const done = await enqueue(got.got.schedule, instant);
			return { state: "applied", reason: "ready", effects: ["queue-run"], plan: { ...got.plan, jobId: done.id, existing: done.existing === true } };
		},
	};
}

/**
 * Copy a triggers file over this host's (`triggers-copy`). `triggersPath()` this host's file (null where it schedules no cron);
 * `fingerprint(text)` its cron fingerprint as this host publishes it (`cronFingerprint` of its authored cron set, its clock in
 * it), null where it has no opinion; `tz` this host's clock; `validate(text)` this host's own loader over a text (throws what
 * the worker's reload would refuse); `supported` the triggers file version this build reads.
 */
export function makeTriggersCopy({ host, triggersPath = () => null, fs = nodeFs, fingerprint = () => null, tz = null, validate = null, supported = undefined, log = () => {}, now = Date.now }) {
	function plan(input) {
		const path = triggersPath();
		if (typeof path !== "string" || path === "") return refused("triggers-unset");
		if (Number.isSafeInteger(supported) && input.version > supported) return refused("triggers-newer");
		let text = null;
		try {
			text = fs.readFileSync(path, "utf8");
		} catch (error) {
			if (error?.code !== "ENOENT") return refused("triggers-unreadable");
		}
		const facts = text === null ? null : triggersFileFacts(text);
		const file = facts === null ? null : { ...facts, fp: (() => { try { return fingerprint(text); } catch { return null; } })() };
		const plan = { file, tz: typeof tz === "string" && tz !== "" ? tz : null };
		// The one comparison a copy stands on: this file's bytes now, and the copy's.
		const before = text === null ? null : sha256(text);
		if (before === input.digest) return { state: "unchanged", reason: "ready", plan };
		return { plan, before, digest: hash({ op: "triggers-copy", host, before, after: input.digest, bytes: input.bytes }) };
	}
	return {
		async plan(input) {
			const got = plan(input);
			if (got.state) return got;
			return { state: "planned", reason: "ready", digest: got.digest, plan: got.plan };
		},
		async apply(input, expected) {
			if (typeof input.text !== "string") return refused("invalid-request");
			const got = plan(input);
			if (got.state === "refused") return got;
			if (got.state === "unchanged") return { state: "unchanged", reason: "ready" };
			if (got.digest !== expected) return refused("plan-stale");
			const done = replaceTriggersText({ triggersPath: triggersPath(), text: input.text, expectDigest: got.before, fs, log, now, supported, validate });
			if (done.ok) return { state: "applied", reason: "ready", effects: ["write-triggers"], plan: { ...got.plan, written: input.digest } };
			return refused({ invalid: "triggers-invalid", newer: "triggers-newer", locked: "triggers-locked", changed: "triggers-changed" }[done.refused] ?? "unavailable");
		},
	};
}

/**
 * The end of an always-on automation's log on this host (`resident-log`). `logsDir()` the run history this host keeps its
 * residents' records in. The plan lists its segment logs here, newest first; the apply reads the end of the asked one, or of
 * the newest, its last `logLines` kept within `logAnswerBytes` (the lines past it counted as `dropped`).
 */
export function makeResidentLog({ host, logsDir = () => null, fs = nodeFs, list = listResidentLogs, tail = readResidentLogTail }) {
	function plan(input) {
		const dir = logsDir();
		if (typeof dir !== "string" || dir === "") return refused("logs-unreadable");
		let all;
		try {
			all = list(dir, input.name, { fs });
		} catch {
			return refused("logs-unreadable");
		}
		if (all.length === 0) return refused("resident-no-logs");
		const current = all[0].segment;
		const want = input.segment ?? current;
		if (!all.some((l) => l.segment === want)) return refused("segment-unknown");
		const shape = { name: input.name, segments: all.slice(0, ELSEWHERE_LIMITS.logSegmentsListed).map((l) => ({ segment: l.segment, size: l.size })), more: Math.max(0, all.length - ELSEWHERE_LIMITS.logSegmentsListed), current, shown: null };
		return { plan: shape, want, dir, digest: hash({ op: "resident-log", host, name: input.name, segment: want }) };
	}
	return {
		async plan(input) {
			const got = plan(input);
			if (got.state === "refused") return got;
			return { state: "planned", reason: "ready", digest: got.digest, plan: got.plan };
		},
		async apply(input, expected) {
			const got = plan(input);
			if (got.state === "refused") return got;
			if (got.digest !== expected) return refused("plan-stale");
			let read;
			try {
				read = tail(got.dir, input.name, got.want, { fs, lines: ELSEWHERE_LIMITS.logLines });
			} catch {
				// A link, a FIFO or anything else where a log belongs is never read (`ENOTFILE`), and neither is one that failed.
				return refused("logs-unreadable");
			}
			if (read === null) return refused("segment-unknown");
			// Its newest lines within the answer's bound, the rest counted: never a line cut in two.
			const lines = [...read.lines];
			let dropped = 0;
			while (lines.length > 0 && Buffer.byteLength(JSON.stringify(lines), "utf8") > ELSEWHERE_LIMITS.logAnswerBytes) {
				lines.shift();
				dropped += 1;
			}
			return { state: "applied", reason: "ready", effects: ["read-log"], plan: { ...got.plan, shown: { segment: got.want, lines, size: read.size, cut: read.cut === true, dropped } } };
		},
	};
}
