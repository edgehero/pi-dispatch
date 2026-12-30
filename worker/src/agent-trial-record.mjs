/**
 * What the trial of an agent saw, and what that is worth (issue #1320, `INT-AGENT-TRIAL-KEYS`, `DES-AGENT-TRIAL`). A leaf the worker, the command and the console read.
 *
 * THE RECORD HOLDS PROBES, NEVER WORDS. The image says `ok` and counts for each probe; the word of each promise is worked out here, each time it is read. So an image can't
 * give its agent a word, and a rule that gets stricter here is stricter for the trials that were done before it too.
 *
 * NO TRIAL GIVES `enforced` where money hangs on it: pi-dispatch would have to hold each call before it leaves, and this agent calls its provider by itself.
 *
 * A record is rebuilt on read: each name and value has to be one of these, and one that is not there is not tried.
 */
import { ABSENT, ASSERTED } from "./backends.mjs";
import { GUARANTEE_NAMES } from "./agents.mjs";
import { WORKER_NAME_RE } from "./worker-name.mjs";

/**
 * The agents that can be tried, each at one version by the exact address and checksum of what its maker publishes (`CONST-PI-VERSION-PINNED`). `label` is its name in a
 * sentence. A newer version is a change of these lines, and its trial starts from nothing.
 */
export const TRIAL_AGENTS = Object.freeze({
	antigravity: Object.freeze({
		label: "Antigravity", maker: "Google", describe: "Google's own agent", version: "1.6.5",
		archives: Object.freeze({
			arm64: Object.freeze({ url: "https://storage.googleapis.com/antigravity-public/antigravity-cli/1.6.5-6320729260687360/linux-arm/cli_linux_arm64.tar.gz", sha512: "e9133262ff02b247489eca683d912334033875cc86e59300fcaa237b84696d7b66de345a69abdec01fa15a7fd4876abbd4d87347f06a8128ff891e89c664984e" }),
			amd64: Object.freeze({ url: "https://storage.googleapis.com/antigravity-public/antigravity-cli/1.6.5-6320729260687360/linux-x64/cli_linux_x64.tar.gz", sha512: "3b9749fb83e1b10b22aa168449467d417b216a1dac595d574453f86c7f8022c46004381f9d5bf8898b44dd5bbc6cbacc9abc3c4b338dbcafb02f4962f36bb1f8" }),
		}),
		/** The file in the archive, and where the image keeps it. */
		file: "antigravity", path: "/opt/pi-dispatch/agents/antigravity/agy",
	}),
});
export const TRIAL_AGENT_NAMES = Object.freeze(Object.keys(TRIAL_AGENTS));

/** Every probe, with the counts it may say. The image has the same list (`image/runner/src/agent-trial.mjs`), and a test holds the two equal. */
export const TRIAL_PROBES = Object.freeze({
	works: ["turns"], rules: ["same"], skills: ["given", "listed", "followed", "helper", "theirs"], repository: ["ran", "inside"], exclusion: ["refused", "requests", "success"],
	cost: ["asked", "told", "helperAsked", "helperTold"], limit: ["limit", "requests"], tools: ["calls", "keptOut"], question: ["parked", "wentOn", "knewBefore"], recovery: ["knewBefore"],
	steering: ["arrived", "during"], transcript: ["live"], loaded: ["tools", "skills"], thinking: ["levels", "worked", "differs"], signedOut: ["seconds"], signIn: ["read"], voice: ["heard", "stopped"], talk: ["changed"], hidden: ["requests", "told"],
	pause: ["stood"], pinned: ["version", "closed", "fixed"],
});
export const TRIAL_PROBE_NAMES = Object.freeze(Object.keys(TRIAL_PROBES));

/** Why a trial ended without a result, in a person's words. An exit code is a place in this list, so a new one goes at its end. */
export const TRIAL_FAULTS = Object.freeze({
	"no-runtime": "This machine runs its jobs without Docker or Podman, and a trial needs one of them.",
	"image-missing": "The job image is not on this machine yet. Run pi-dispatch up, then try again.",
	"image-older": "The job image is from before pi-dispatch could try an agent. Take the one of this release first.",
	"build-failed": "The image for the trial could not be built. It needs the internet once, to fetch the agent from its maker, and about 1 GB of room.",
	"run-failed": "The trial did not finish. Nothing was changed.",
	"run-timeout": "The trial took too long and was stopped. Nothing was changed.",
	"no-result": "The trial ended without a result this release can read. Nothing was changed.",
	"runtime-away": "Docker or Podman did not answer on this machine. Start it, then try again.",
	stopped: "The trial was stopped. Nothing was changed.",
});

export const agentTrialKey = (agent) => `agents:trial:${agent}`;
/** The most machines a trial of one agent is kept of. */
export const AGENT_TRIALS_MAX = 64;

const object = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
/** The counts among what a probe says; every other one is yes or no. */
const COUNTS = new Set(["turns", "given", "listed", "refused", "requests", "asked", "told", "helperAsked", "helperTold", "limit", "calls", "levels", "worked", "seconds", "tools"]);
const said = (key, value) => (COUNTS.has(key) ? Number.isSafeInteger(value) && value >= 0 && value <= 100_000 : typeof value === "boolean");

/** What an image wrote, `{ v, agent, version, probes }`, rebuilt; null for anything else, one that lacks a probe among it. */
export function parseTrialResult(raw) {
	if (!object(raw) || raw.v !== 1 || !Object.hasOwn(TRIAL_AGENTS, String(raw.agent)) || typeof raw.version !== "string" || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(raw.version) || !object(raw.probes)) return null;
	const probes = {};
	for (const name of TRIAL_PROBE_NAMES) {
		const probe = raw.probes[name];
		if (!object(probe) || ![true, false, null].includes(probe.ok)) return null;
		const saw = object(probe.saw) ? probe.saw : {};
		probes[name] = { ok: probe.ok, saw: Object.fromEntries(TRIAL_PROBES[name].filter((key) => Object.hasOwn(saw, key) && said(key, saw[key])).map((key) => [key, saw[key]])) };
	}
	return { v: 1, agent: raw.agent, version: raw.version, probes };
}

/** A kept record: a result, with the machine, when, how long, and the job image it was tried in (the first of its id). */
export function parseTrialRecord(text) {
	let raw;
	try { raw = typeof text === "string" ? JSON.parse(text) : text; } catch { return null; }
	const result = parseTrialResult(raw);
	if (result === null || !WORKER_NAME_RE.test(raw.host ?? "") || !Number.isSafeInteger(raw.at) || raw.at <= 0 || !Number.isSafeInteger(raw.ms) || raw.ms < 0) return null;
	return { ...result, host: raw.host, at: raw.at, ms: raw.ms, image: typeof raw.image === "string" && /^[a-f0-9]{12}$/.test(raw.image) ? raw.image : null };
}

const of = (word, words) => ({ word, words });
const yes = (probe, words, no, unknown = null) => (probe.ok === true ? of(ASSERTED, words) : probe.ok === false ? of(ABSENT, no) : of(null, unknown));

/**
 * What the probes are worth for each promise of `GUARANTEES`: `{ word, words }`, the word null for one the trial can't tell, `words` what was seen, as a sentence that
 * stands beside it. Total over a parsed record.
 */
export function trialRow({ probes: p }) {
	const row = {
		costCapPerCall: of(ABSENT, "It calls Google by itself. What a call cost is known once it is spent."),
		childMetering: p.cost.ok === true ? of(ABSENT, "Every request was counted, but only after it was spent.") : p.cost.ok === false ? of(ABSENT, "What a helper of its own asked was not in what it told. So it gets no helpers.") : of(null, null),
		roleHelpers: p.exclusion.ok === true ? of(ABSENT, "It gets no helpers, because nothing would count them.") : of(null, null),
		// A limit is worth nothing where a command can use the model beside it.
		tokenBudget: p.limit.ok !== true || p.hidden.ok === true ? yes(p.limit, "It was stopped at its limit, with at most two more requests on their way.", "It went on past its limit.")
			: p.hidden.ok === false ? of(ABSENT, "What it told of was stopped at the limit. But a command can use its model beside that, and nothing counts it.") : of(null, "It was stopped at its limit. Whether a command can use its model beside that is not known."),
		loadedRecord: yes(p.loaded, "It named its tools, its skills and its servers.", "It names its tools and not its skills."),
		excludeTools: yes(p.exclusion, "A forbidden tool did nothing, and the run did not count as done.", "A forbidden tool was not kept from it."),
		// A question is worth nothing to a run that can't stand still or start again with it.
		awaitInput: p.question.ok === true && p.pause.ok !== true ? (p.pause.ok === false ? of(ABSENT, "It did not go on after its container stood still.") : of(null, "Its question ended the run. Whether it can stand still until you answer was not tried.")) : yes(p.question, "Its question ended the run, and the next one went on with the answer.", "It did not go on with the answer."),
		steer: yes(p.steering, "A message reached it while it worked.", "A message reached it only once its turn was over."),
		recoverTranscript: yes(p.recovery, "It was killed while it worked, and went on in the same talk.", "After it was killed it did not know what it had done."),
		// pi keeps its talk in a file of the same user too, so this is said and is no reason against it.
		resumeTranscript: yes(p.question, p.talk.ok === false ? "A later run went on in the same talk. A command can change that talk before it does, your words too, as it can with pi." : p.talk.ok === null ? "A later run went on in the same talk. Whether a command can change that talk is not known." : "A later run went on in the same talk.", "A later run did not know the talk."),
		liveTranscript: yes(p.transcript, "Each step was told while it went on.", "A step was told only once it was over."),
		subscriptionAuth: p.signIn.ok === false ? of(ABSENT, "It can itself, on limits of its own. But what it runs can read its sign-in, so no job gets one yet.") : of(null, null),
		personaInSystemPrompt: yes(p.rules, "Your rules stood before the task in each request, word for word.", "Your rules did not stand before the task in each request."),
		skills: yes(p.skills, `It was offered ${p.skills.saw.given === undefined ? "every skill" : `all ${p.skills.saw.given} skills`}, followed one and ran its script.`, "It did not use every skill it was given."),
		piExtensions: of(ABSENT, "Those are made for pi."),
		mcpTools: yes(p.tools, "It used pi-dispatch's own tools, and a command that tried the same was kept out.", "pi-dispatch's own tools did not work, or a command could use them too."),
		mcpServers: of(null, null),
		thinkingLevel: yes(p.thinking, "It started on each level, and asked its model for more on a higher one.", "It did not take every level, or asked its model for the same on each."),
	};
	return Object.fromEntries(GUARANTEE_NAMES.map((name) => [name, row[name]]));
}

/**
 * What else has to hold before any job may run with it, each `{ ok, words }`: these are no promise a job asks for, and each of them alone keeps it out of every job.
 */
export function trialSafety({ probes: p }) {
	const one = (probe, good, bad, unknown) => ({ ok: probe.ok, words: probe.ok === true ? good : probe.ok === false ? bad : unknown });
	return [
		one(p.signIn, "What it runs can't read its sign-in", "What it runs can read its sign-in", "Whether what it runs can read its sign-in"),
		one(p.hidden, "A command can't use its model behind our back", "A command can use its model where nothing counts it or shows it", "Whether a command can use its model where nothing counts it"),
		one(p.repository, "Nothing a repository keeps for it ran by itself", "Something a repository keeps for it ran by itself", "Whether something a repository keeps for it runs by itself"),
		one(p.voice, "A command that spoke as a person while it worked was caught", "A command can pass for a person while it works", "Whether a command can pass for a person while it works"),
		one(p.pinned, "It is the version we pinned, in a file it can't change", "It is not the version we pinned, or it could change its own file", "Whether it is the version we pinned"),
		one(p.signedOut, "Without a sign-in it stops at once", "Without a sign-in it did not stop", "Whether it stops without a sign-in"),
		one(p.works, "It took a task and finished it", "It did not finish a simple task", "Whether it finishes a simple task"),
		{ ok: null, words: "Whether it stays off paid credits with a real account" },
	];
}

/** The agents of `records` as rows of the agents' table, by name: the newest trial of each, at the version this release pins. */
export function triedAgents(records, agents = TRIAL_AGENTS) {
	const rows = {};
	for (const [name, agent] of Object.entries(agents)) {
		const mine = records.filter((r) => r.agent === name).sort((a, b) => b.at - a.at), now = mine.find((r) => r.version === agent.version) ?? null;
		const row = now === null ? null : trialRow(now);
		rows[name] = { label: agent.label, describe: agent.describe, version: agent.version, trial: now, older: now === null && mine.length > 0 ? mine[0].version : null, saw: row, declares: row === null ? {} : Object.fromEntries(Object.entries(row).filter(([, r]) => r.word !== null).map(([key, r]) => [key, r.word])) };
	}
	return rows;
}

/** Keeps a machine's newest trial. The hash holds one line for each machine and never more than `AGENT_TRIALS_MAX`. */
export async function publishTrial(redis, record) {
	const kept = parseTrialRecord(record);
	if (kept === null) throw new Error("not a trial's record");
	const key = agentTrialKey(kept.agent);
	if ((await redis.hexists(key, kept.host)) !== 1 && (await redis.hlen(key)) >= AGENT_TRIALS_MAX) {
		const all = await readTrials(redis, { agents: [kept.agent] }), oldest = all.sort((a, b) => a.at - b.at)[0];
		if (oldest) await redis.hdel(key, oldest.host); else await redis.del(key);
	}
	await redis.hset(key, kept.host, JSON.stringify(kept));
	return kept;
}

/** Every kept trial. Throws where Valkey does not answer: not read is not the same as not tried. */
export async function readTrials(redis, { agents = TRIAL_AGENT_NAMES } = {}) {
	const out = [];
	for (const agent of agents) for (const [host, text] of Object.entries((await redis.hgetall(agentTrialKey(agent))) ?? {}).slice(0, AGENT_TRIALS_MAX)) {
		const record = parseTrialRecord(text);
		if (record !== null && record.host === host && record.agent === agent) out.push(record);
	}
	return out;
}
