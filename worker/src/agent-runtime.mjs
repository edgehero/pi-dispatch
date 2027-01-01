/**
 * Whether a job may start with an agent that is not pi, and what of its plan it used (issue #1843, `REQ-AGENT-JOB`, `DES-AGENT-JOB`). It answers what the plans' own runtime answers for pi's logins (`subscription-runtime.mjs`): may this job start, and if not, is
 * that a wait or an end. The pickup asks the one that is the job's agent's (`index.mjs`).
 *
 * WHAT HAS TO HOLD, in this order, and nothing is spent before the last:
 *   1. it runs in Docker or Podman on this machine's own job image, the one its trial used, and no blocklist closes an address its program needs;
 *   2. the trial of the pinned version, on this very image and machine, saw nothing it must not do (`trialProven`). Where there was none, one is started, and the job waits for it;
 *   3. a person signed in for this machine's jobs (`agent-auth.mjs`);
 *   4. no other job is at work on that sign-in. Nobody has seen what two at once do to it when it is renewed;
 *   5. the five hours and the week have room, by the program's own answer right before the start.
 *
 * NO MONEY BY SURPRISE: the agent is told in its own settings, before each question and each job, to take no paid credits. A full limit is waited for here, and one that fills up under a job ends that job.
 *
 * A SHARE THAT IS LEFT OUT is no room: such an answer may leave its zeros out. An answer in a shape nobody here knows stops nothing, for it would stop everything for good.
 */
import { AGENTS, AGENT_VENUE_BINS, agentBinding } from "./agents.mjs";
import { TRIAL_AGENTS, trialProven } from "./agent-trial-record.mjs";
import { TRIAL_REPOSITORY } from "./agent-trial.mjs";

/** How long until each is looked at again. */
const BUSY_MS = 30_000, TRIAL_MS = 60_000, TRIAL_AGAIN_MS = 10 * 60_000, LIMIT_AGAIN_MS = 10 * 60_000;
/** How long an answer about the limits is good for a look. A start asks anew. */
const FRESH_MS = 5 * 60_000;
/** And for a limit that is full until a day it names. Asked again now and then all the same: a person may have a larger plan since. */
const FULL_MS = 60 * 60_000;

export const agentImage = (agent, short) => `${TRIAL_REPOSITORY}:${agent}-${TRIAL_AGENTS[agent].version}-${short}`;

/** The limits that hold for `model`: those of the group that names its maker, and every one where no group does. */
export function limitsOfModel(windows, model) {
	const maker = /^[a-z]+/i.exec(model)?.[0].toLowerCase() ?? "", mine = windows.filter((row) => typeof row.name === "string" && maker !== "" && row.name.toLowerCase().includes(maker));
	return mine.length > 0 ? mine : windows;
}

/** What went from each limit between two answers, `[{ window, used, after }]` in percent, or null where one of the two can't say. A limit that began again in between counts from nothing. */
export function usedBetween(before, after) {
	if (!Array.isArray(before) || !Array.isArray(after) || after.length === 0) return null;
	const rows = after.map((row) => {
		const was = before.find((one) => one.window === row.window && one.name === row.name);
		if (was === undefined || was.usedPercent === null || row.usedPercent === null) return null;
		const again = was.resetAt !== null && row.resetAt !== null && row.resetAt > was.resetAt && row.usedPercent < was.usedPercent;
		return { window: row.window, used: Math.max(0, Number((row.usedPercent - (again ? 0 : was.usedPercent)).toFixed(2))), after: row.usedPercent };
	});
	return rows.includes(null) ? null : rows;
}

/**
 * `imageIdOf(bin)` is the id of this machine's job image or null, `agentImageThere(bin, ref)` whether the agent's own is there, `readTrial(agent)` this machine's newest record, `startTrial(agent, image)` starts one and says `{ running, reason }`, and
 * `ask({ agent, bin, image, signIn })` puts the question to the program: `{ signedIn, windows, signIn }`.
 */
export function makeAgentRuntime({ host, trialVenue, defaultBackend = "local", imageIdOf, agentImageThere, readTrial, startTrial, auth, ask, blockedOf = () => [], now = Date.now, log = () => {}, agents = AGENTS }) {
	/** Who has the sign-in: one attempt of one job, with what it was handed and what the limits were. One for each agent. */
	const held = new Map(), seen = new Map();
	/** The question a page's look puts to the program, for each agent: a job that starts meanwhile waits for its end, and does not ask beside it. */
	const looks = new Map();
	/** The last one that gave it back: what it renewed may come a moment later. */
	const left = new Map();
	const no = (agent, more) => ({ ok: false, managed: true, agent, ...more }), wait = (agent, what, until, resetAt = null) => no(agent, { wait: what, until, resetAt });
	const at = () => Number(now());

	/** What this machine's own trial of its job image says: `{ image, state }`, `state` `ready`, `trial-needed` or `trial-failed`, and null for both where it has no job image. */
	async function trialled(agent, bin) {
		const id = /^(?:sha256:)?([a-f0-9]{64})$/.exec((await imageIdOf(bin)) ?? "")?.[1];
		if (id === undefined) return { image: null, state: null };
		const short = id.slice(0, 12), image = agentImage(agent, short);
		const record = await readTrial(agent), mine = record !== null && record.host === host && record.version === TRIAL_AGENTS[agent].version && record.image === short ? record : null;
		if (mine !== null && !trialProven(mine, agents)) return { image, state: "trial-failed" };
		return { image, state: mine !== null && (await agentImageThere(bin, image)) ? "ready" : "trial-needed" };
	}
	/** The sign-in of this machine's jobs, or the answer that there is none to use. */
	function signedIn(agent) {
		try { return auth.read(agent) ?? no(agent, { reason: "agent-signed-out" }); } catch (error) { return no(agent, { reason: "agent-signed-out", ...(error?.code === "agent-auth-invalid" ? {} : { unavailable: true }) }); }
	}
	/** Whether the image is proven, `{ image }` with its name, or the answer that keeps the job. */
	async function ready(agent, bin) {
		const { image, state } = await trialled(agent, bin);
		// The start refuses a machine without its job image by name, before it comes to `prepare`.
		if (state === null || state === "ready") return { image };
		if (state === "trial-failed") return no(agent, { reason: "agent-trial-failed" });
		// No job waits for a trial that it could not go on after (issue #1870).
		const have = signedIn(agent);
		if (have.ok === false) return have;
		const trial = await startTrial(agent, image);
		// No wait ends these: the image is one that can't be tried, this machine has nothing to try it with, or its trials end well and leave nothing a job can go by.
		if (["image-older", "no-runtime", "in-vain"].includes(trial?.reason)) return no(agent, { reason: "agent-trial-failed" });
		return wait(agent, "agent-trial", at() + (trial?.running === true ? TRIAL_MS : TRIAL_AGAIN_MS));
	}
	/** Until when a limit of this model is full by the last answer, `{ until, resetAt }`, or null. */
	function fullUntil(windows, model) {
		const full = limitsOfModel(windows, model).filter((row) => (row.state === "exhausted" || row.usedPercent === null) && (row.resetAt === null || row.resetAt > at()));
		if (full.length === 0) return null;
		// Every one of them has to begin again before there is room.
		const resetAt = full.every((row) => row.resetAt !== null) ? Math.max(...full.map((row) => row.resetAt)) : null;
		// Looked at again well before that, at no cost: the answer is kept, and a person may have chosen another model meanwhile.
		// A share that is left out is no such day: the next answer may hold it.
		return { until: Math.min(resetAt ?? Infinity, at() + LIMIT_AGAIN_MS), resetAt, holds: resetAt !== null && full.every((row) => row.state === "exhausted") };
	}

	async function look(job, attemptId) {
		const agent = job.agent, bin = AGENT_VENUE_BINS[job.backend ?? defaultBackend];
		if (bin === undefined || trialVenue === null || bin !== AGENT_VENUE_BINS[trialVenue] || (job.image !== undefined && job.image !== null)) return no(agent, { reason: "agent-venue-unsupported" });
		// Before a trial is started for it: without every address its program would start, get nowhere and look like a fault of the machine.
		if (blockedOf(job).length > 0) return no(agent, { reason: "agent-address-blocked" });
		const proven = await ready(agent, bin);
		if (proven.ok === false) return proven;
		await looks.get(agent);
		const have = signedIn(agent);
		if (have.ok === false) return have;
		const other = held.get(agent);
		if (other !== undefined && other.attemptId !== attemptId) return wait(agent, "agent-busy", at() + BUSY_MS);
		// What was said of one sign-in says nothing of another that a person made since.
		const last = seen.get(agent)?.signIn === have.signIn ? seen.get(agent) : undefined, full = last === undefined ? null : fullUntil(last.windows, job.model);
		// A full limit stays full until it begins again; any other number is old after a while and says nothing.
		if (full !== null && at() - last.at < (full.holds ? FULL_MS : FRESH_MS)) return wait(agent, "agent-limit", full.until, full.resetAt);
		// Its provider refused a run for a limit that the numbers do not show yet.
		if (last !== undefined && last.refusedAt !== null && at() - last.refusedAt < LIMIT_AGAIN_MS) return wait(agent, "agent-limit", last.refusedAt + LIMIT_AGAIN_MS);
		return { ok: true, image: proven.image, bin, signIn: have.signIn };
	}
	const byAttempt = (attemptId) => [...held.values()].find((one) => one.attemptId === attemptId) ?? null;
	const release = (attemptId) => { const mine = byAttempt(attemptId); if (mine !== null) { held.delete(mine.agent); left.set(mine.agent, mine); } };
	/** Asks the program, and keeps a sign-in it renewed. */
	async function question(mine) {
		const got = await ask({ agent: mine.agent, bin: mine.bin, image: mine.image, signIn: mine.signIn });
		if (typeof got?.signIn === "string" && got.signIn !== "") renewed(mine.attemptId, got.signIn);
		// A refusal counts before the numbers show it, so a number that a page asked for does not take it away.
		const last = seen.get(mine.agent), refusedAt = mine.shown === true && last?.signIn === mine.signIn ? last.refusedAt : null;
		if (Array.isArray(got?.windows)) seen.set(mine.agent, { at: at(), windows: got.windows, signIn: mine.signIn, refusedAt });
		return got;
	}
	/** A sign-in the agent renewed takes the place of the one it was handed, and never of one a person made since. */
	function renewed(attemptId, signIn) {
		const mine = byAttempt(attemptId) ?? [...left.values()].find((one) => one.attemptId === attemptId);
		if (mine === undefined) return log("agent_sign_in_not_kept", {});
		if (signIn === mine.signIn) return;
		let kept = false;
		try { kept = auth.renew(mine.agent, mine.signIn, signIn); } catch { /* Said below. */ }
		if (kept) { const last = seen.get(mine.agent); if (last?.signIn === mine.signIn) last.signIn = signIn; mine.signIn = signIn; } else log("agent_sign_in_not_kept", { agent: mine.agent });
	}

	return {
		/** How this machine stands with `agent`, for its row (`AGENT_STANDINGS`). It starts no trial and asks the program nothing. */
		async standing(agent) {
			if (trialVenue === null) return { state: "no-venue", venue: null };
			let since = null;
			try { since = auth.read(agent)?.at ?? null; } catch { /* One that can't be used counts as none. */ }
			const said = (word) => ({ state: word, venue: trialVenue, ...(since === null ? {} : { since }) });
			if (blockedOf({ agent }).length > 0) return said("address-blocked");
			const { state } = await trialled(agent, AGENT_VENUE_BINS[trialVenue]);
			if (state === "trial-failed") return said(state);
			// Before a trial that is still to come: that one comes by itself, and a person has to do this.
			return said(since === null ? "signed-out" : state ?? "trial-needed");
		},
		/** Who is signed in for its jobs, `{ since, heard }`, and the last numbers a question of anybody brought of that sign-in, `{ at, windows }` or null. Null where nobody is. It asks nothing. */
		known(agent) {
			let have = null;
			try { have = auth.read(agent); } catch { /* One that can't be used counts as none. */ }
			if (have === null) return null;
			const last = seen.get(agent);
			return { since: have.at, heard: last?.signIn === have.signIn && last.windows.length > 0 ? { at: last.at, windows: last.windows } : null };
		},
		/**
		 * How full its limits are, for a page alone (issue #1896), by the sign-in of the jobs: `{ state, windows }`, `state` `signed-in`, `signed-out` and `failed` by what the program said, `not-tried` where its image is not there yet,
		 * `closed` where no job can run with it, `busy` where a job has the sign-in, and `gone` where nobody is signed in any more. `before()` is called once it is sure to be asked. It starts no trial.
		 */
		async limits(agent, { before = async () => {} } = {}) {
			const said = (state, windows = null) => ({ state, windows });
			if (trialVenue === null || blockedOf({ agent }).length > 0) return said("closed");
			const bin = AGENT_VENUE_BINS[trialVenue], { image, state } = await trialled(agent, bin);
			if (state === "trial-failed") return said("closed");
			if (image === null || !(await agentImageThere(bin, image))) return said("not-tried");
			if (held.has(agent)) return said("busy");
			await before();
			const have = signedIn(agent);
			if (have.ok === false) return said("gone");
			// From here on without a pause up to the line that takes it, as `prepare` does.
			if (held.has(agent)) return said("busy");
			const mine = { agent, attemptId: Symbol("a page"), bin, image, signIn: have.signIn, model: null, before: null, shown: true };
			let ended, got = null;
			held.set(agent, mine);
			looks.set(agent, new Promise((resolve) => { ended = resolve; }));
			try { got = await question(mine); } catch { /* No answer, which is said below. */ } finally { held.delete(agent); looks.delete(agent); ended(); }
			return got?.signedIn === true ? said("signed-in", got.windows) : said(got?.signedIn === false ? "signed-out" : "failed");
		},
		async check(job, { attemptId = null } = {}) {
			const got = await look(job, attemptId);
			// `rootManaged`: a plan pays for its model, and pi has no login to hand over for it.
			return got.ok ? { ok: true, managed: [], rootManaged: true, agent: job.agent, binding: agentBinding(job.agent) } : got;
		},
		/** The same once more, and then the sign-in is this attempt's until `release`. */
		async prepare(job, { attemptId }) {
			const got = await look(job, attemptId);
			if (!got.ok) return got;
			if (got.image === null) return no(job.agent, { reason: "agent-not-started", unavailable: true });
			// From here on without a pause up to the line that takes it, so two that asked at once can't both have it.
			if (held.has(job.agent) && held.get(job.agent).attemptId !== attemptId) return wait(job.agent, "agent-busy", at() + BUSY_MS);
			const mine = { agent: job.agent, attemptId, bin: got.bin, image: got.image, signIn: got.signIn, model: job.model, before: null };
			held.set(job.agent, mine);
			let said = null;
			try { said = await question(mine); } catch { /* No answer, which is said below. */ }
			const end = (answer) => { release(attemptId); return answer; };
			if (said === null || ![true, false].includes(said.signedIn)) return end(no(job.agent, { reason: "agent-not-started", unavailable: true }));
			if (said.signedIn === false) return end(no(job.agent, { reason: "agent-signed-out" }));
			if (said.windows === null) log("agent_limits_unread", { agent: job.agent });
			const full = said.windows === null ? null : fullUntil(said.windows, job.model);
			if (full !== null) return end(wait(job.agent, "agent-limit", full.until, full.resetAt));
			mine.before = said.windows === null ? null : limitsOfModel(said.windows, job.model);
			return { ok: true, managed: [], snapshots: [] };
		},
		release,
		/** What `run-container.mjs` starts the job with, or null where this attempt has no sign-in. */
		startOf(attemptId) { const mine = byAttempt(attemptId); return mine === null ? null : { agent: mine.agent, image: mine.image, signIn: mine.signIn }; },
		/** Its provider refused this attempt for a limit, whatever the numbers say: they run behind. */
		refused(attemptId) { const mine = byAttempt(attemptId); if (mine !== null) seen.set(mine.agent, { at: at(), windows: [], ...(seen.get(mine.agent)?.signIn === mine.signIn ? seen.get(mine.agent) : {}), signIn: mine.signIn, refusedAt: at() }); },
		signInFor: (attemptId) => byAttempt(attemptId)?.signIn ?? null,
		renewed,
		/** What the run took from each limit, by a second answer right after it. Google counts some of it later, so it is the least it took. Null where one of the two could not say. */
		async used(attemptId) {
			const mine = byAttempt(attemptId);
			if (mine === null || mine.before === null) return null;
			let said = null;
			try { said = await question(mine); } catch { return null; }
			return Array.isArray(said?.windows) ? usedBetween(mine.before, limitsOfModel(said.windows, mine.model)) : null;
		},
	};
}
