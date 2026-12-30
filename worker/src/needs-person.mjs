/**
 * The operator's script for what waits for a person (issue #1326, `PI_ON_NEEDS_PERSON`, `INT-ON-NEEDS-PERSON-HOOK-CONTRACT`).
 *
 * `makeOnNeedsPerson` runs it, as the failure script is run (`runHookScript`, on-failure.mjs): one absolute path, an argv array, no
 * shell, no stdio, a deadline, and never a throw. Its arguments are `<id> <event> <cue> <host> <priority> <steps> <where>
 * <project> <goals> <address> <tasks>`, each an id, a reviewed name, a closed word (needs-person-events.mjs), a number or a path of ids. Never a
 * question's text, a title or a choice. Since issue #1724 all eleven are always there, empty where nothing is known, so each keeps its place.
 *
 * `makeNeedsPerson` decides when. ONCE PER REQUEST: a request's token is its event, its id and its generation, claimed with one
 * `SET NX` in Valkey, so a park seen twice, a worker that starts again and two workers that see one fault run the script once. Where the
 * claim gets no answer the script runs anyway: a second push costs a glance, and one that never came costs the wait.
 *
 *   needs:told:<digest>   the claim, 35 days
 *   needs:held            the requests a council may still answer, a field each: the script runs when it left one to its person
 *
 * A COUNCIL MAY ANSWER FIRST (issue #1241). Then nothing is pushed at the park. Each minute a worker with the script looks at what
 * became of it: answered, withdrawn or gone, and nobody is told; ended without an answer, and the request is a person's, so it is said
 * now. Taking the field out of the hash is the claim, so one worker says it.
 *
 * Nothing here decides anything: every method is called without being waited for, a fault is one line in the log, and with the script
 * unset none of this is built.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { needsPersonOf } from "./needs-person-events.mjs";
import { runHookScript } from "./on-failure.mjs";
import { isProjectId } from "./project-id.mjs";
import { needAddressOf } from "./request-address.mjs";
import { SIGN_IN_TOLD_KEPT_MS, WORK_KEPT_MS } from "./retention.mjs";

export const NEEDS_TOLD_PREFIX = "needs:told:";
export const NEEDS_HELD_KEY = "needs:held";
export const NEEDS_LOOK_MS = 60_000;
/** After its votes a council writes its answer. A request it ended on is a person's only once that had its time. */
export const NEEDS_COUNCIL_SETTLE_MS = 120_000;
/** A request nobody can say anything of any more is its person's. */
export const NEEDS_HELD_MAX_MS = 24 * 3_600_000;
const HELD_READ_MAX = 500;
const COMMAND_MS = 5_000;

const COUNT_MAX = 9999;
const counted = (n) => (Number.isSafeInteger(n) && n >= 0 && n <= COUNT_MAX ? String(n) : "");
/** The last four arguments, each as text: the project's id, how many goals it holds up, its path in the console and how many tasks wait. Empty where one is not known. */
const aboutArgs = ({ project = null, goals = null, address = null, tasks = null }) => [
	isProjectId(project) ? project : "",
	counted(goals),
	typeof address === "string" && /^\/[\x21-\x7e]{0,2047}$/.test(address) && !address.startsWith("//") ? address : "",
	counted(tasks),
];

/** `fire({ jobId, event, cue, priority, steps?, where?, project, goals, address, tasks })` -> void. `publish` is the history's (`makeHookRunsPublisher`, `kind: "needs"`). */
export function makeOnNeedsPerson({ command, timeoutMs = 10_000, spawnFn = spawn, realExecutablePath, hostEnv = process.env, host = "", log = () => {}, publish = () => {} }) {
	return function fire(fields) {
		const said = needsPersonOf(fields);
		if (said === null) return;
		const jobId = typeof fields.jobId === "string" ? fields.jobId : null;
		runHookScript({
			command, argv: [jobId, said.event, said.cue, host, said.priority ?? "", said.steps === undefined ? "" : String(said.steps), said.where ?? "", ...aboutArgs(fields)], needed: 3, timeoutMs, spawnFn, hostEnv,
			...(realExecutablePath ? { realExecutablePath } : {}),
			done: (code, detail) => {
				try { log("on_needs_person", { jobId, event: said.event, code, detail }); } catch { /* a sink that throws changes nothing */ }
				try { void Promise.resolve(publish({ jobId, ...said, detail, code })).catch(() => {}); } catch { /* nor does a display that does */ }
			},
		});
	};
}

const bounded = (promise) => new Promise((resolve, reject) => {
	const timer = setTimeout(() => reject(new Error("timeout")), COMMAND_MS);
	timer.unref?.();
	Promise.resolve(promise).then(resolve, reject).finally(() => clearTimeout(timer));
});
const text = (v, max) => typeof v === "string" && v !== "" && v.length <= max;

/** What a held request looks like when it is read back, or null: another worker, or anyone with Valkey's address, wrote it. */
function heldOf(raw) {
	let v;
	try { v = JSON.parse(raw); } catch { return null; }
	const said = needsPersonOf(v);
	if (said === null || !text(v.jobId, 256) || !text(v.id, 256) || !Number.isSafeInteger(v.generation) || !Number.isSafeInteger(v.at) || !/^[a-f0-9]{64}$/.test(v.council ?? "") || !["question", "approval"].includes(v.kind)) return null;
	return { ...said, jobId: v.jobId, id: v.id, generation: v.generation, at: v.at, council: v.council, kind: v.kind };
}

/**
 * `fire` is `makeOnNeedsPerson`'s. `council(id)` answers a council's record, or null for none; `open({ kind, id, generation })` whether the
 * request still waits, null where that could not be read. `about({ event, cue, id, jobId })` answers `{ project, goals, item }`, each null where it is
 * not known. `host` is this machine's name, which the page of a login's sign-in goes by. `about` is asked once a request is claimed, and one that fails or takes too long costs those words and never the message.
 */
export function makeNeedsPerson({ redis, fire, council = async () => null, open = async () => true, about = async () => null, host = null, now = Date.now, log = () => {}, setIntervalFn = setInterval, clearIntervalFn = clearInterval }) {
	const tokenOf = ({ event, id, generation }) => createHash("sha256").update(JSON.stringify([event, id, generation])).digest("hex");
	const note = (what, error) => { try { log("needs_person_unavailable", { what, code: typeof error?.code === "string" ? error.code : "error" }); } catch { /* nothing */ } };

	/**
	 * Say one request, once. `{ jobId, event, cue, priority?, id, generation? }`, `id` the request's own. `beside` are requests of one moment with it that
	 * one run of the script says too (#1756): each is claimed as its own, and the first one nobody heard of yet is the one it names.
	 */
	async function tell(asked, beside = []) {
		let first = null;
		for (const one of [asked, ...beside]) if ((await claim(one)) && first === null) first = one;
		if (first === null) return false;
		const said = needsPersonOf(first), of = { event: said.event, cue: said.cue, id: first.id, jobId: first.jobId };
		const known = await bounded(Promise.resolve().then(() => about(of))).catch((error) => (note("about", error), null));
		fire({ jobId: first.jobId, ...said, project: known?.project ?? null, goals: known?.goals ?? null, address: needAddressOf({ ...of, host, item: known?.item ?? null }), ...(Number.isSafeInteger(first.tasks) ? { tasks: first.tasks } : {}) });
		return true;
	}

	/** Whether this call is the one that says it. Without an answer it is: a push too many is heard, a lost one is not. */
	async function claim(asked) {
		const said = needsPersonOf(asked);
		if (said === null || !text(asked.jobId, 256) || !text(asked.id, 256)) return false;
		const generation = Number.isSafeInteger(asked.generation) ? asked.generation : 0;
		try {
			if ((await bounded(redis.set(NEEDS_TOLD_PREFIX + tokenOf({ event: said.event, id: asked.id, generation }), "1", "PX", said.event === "sign-in" ? SIGN_IN_TOLD_KEPT_MS : WORK_KEPT_MS, "NX"))) !== "OK") return false;
		} catch (error) { note("claim", error); }
		return true;
	}

	/** Keep one until its council is done. `kind` is the store it waits in, `council` the council's id. */
	async function hold(asked) {
		const held = { ...asked, generation: Number.isSafeInteger(asked?.generation) ? asked.generation : 0, at: now() };
		const read = heldOf(JSON.stringify(held));
		if (read === null) return tell(asked ?? {});
		try { await bounded(redis.hset(NEEDS_HELD_KEY, tokenOf(read), JSON.stringify(read))); } catch (error) {
			note("hold", error);
			// A push too early is heard. One that is lost is not.
			await tell(asked);
		}
		return false;
	}

	/** Whether the council is done with it and it is still its person's: true, false where it goes on or was answered, null for ask again. */
	async function mine(held) {
		const still = await open({ kind: held.kind, id: held.id, generation: held.generation });
		if (still === false) return false;
		const late = now() - held.at > NEEDS_HELD_MAX_MS;
		if (still === null) return late ? true : null;
		const record = await council(held.council);
		if (record === null || record === undefined || record.newer === true) return late || record === null ? true : null;
		if (record.state !== "finished") return late ? true : null;
		if (record.settled) return false;
		return now() - (record.endedAt ?? held.at) >= NEEDS_COUNCIL_SETTLE_MS ? true : null;
	}

	let looking = false;
	let cursor = "0";
	/** One look at what is held. */
	async function look() {
		if (looking) return;
		looking = true;
		try {
			const [next, flat] = await bounded(redis.hscan(NEEDS_HELD_KEY, cursor, "COUNT", HELD_READ_MAX));
			cursor = String(next);
			for (let i = 0; i + 1 < flat.length; i += 2) {
				const field = flat[i];
				const held = heldOf(flat[i + 1]);
				// Out of the shape, or under a name that is not its own: nothing wrote it that may say anything.
				const answer = held === null || tokenOf(held) !== field ? false : await mine(held).catch((error) => (note("look", error), null));
				if (answer === null) continue;
				// Told first, once by its own claim: a worker that stops in between leaves it held, and the next look finds it told.
				if (answer) await tell(held);
				await bounded(redis.hdel(NEEDS_HELD_KEY, field));
			}
		} catch (error) { note("look", error); }
		finally { looking = false; }
	}

	let timer = null;
	return {
		/** Without being waited for, whatever comes of it. */
		tell: (asked, beside) => void tell(asked, beside).catch((error) => note("tell", error)),
		hold: (asked) => void hold(asked).catch((error) => note("hold", error)),
		/** Settles once the request's claim did, for a caller that keeps it until then. */
		say: tell,
		look,
		start() { if (timer === null) { timer = setIntervalFn(() => void look(), NEEDS_LOOK_MS); timer?.unref?.(); } },
		close() { if (timer !== null) clearIntervalFn(timer); timer = null; },
	};
}
