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
import { AGENTS, GUARANTEE_NAMES } from "./agents.mjs";
import { WORKER_NAME_RE } from "./worker-name.mjs";

/**
 * The agents that can be tried, each at one version by the exact address and checksum of what its maker publishes (`CONST-PI-VERSION-PINNED`). `label` is its name in a
 * sentence. A newer version is a change of these lines, and its trial starts from nothing.
 */
export const TRIAL_AGENTS = Object.freeze({
	antigravity: Object.freeze({
		label: "Antigravity", maker: "Google", describe: "Google's own agent", version: "1.6.7",
		archives: Object.freeze({
			arm64: Object.freeze({ url: "https://storage.googleapis.com/antigravity-public/antigravity-cli/1.6.7-6098544143237120/linux-arm/cli_linux_arm64.tar.gz", sha512: "07912ba513449f8804faf28dccf258482a104121f1c661f517f61dba1518533abcccef3451ef7b0463648a7260745ef2f088964a1c2de82d9727aacbab57eddd" }),
			amd64: Object.freeze({ url: "https://storage.googleapis.com/antigravity-public/antigravity-cli/1.6.7-6098544143237120/linux-x64/cli_linux_x64.tar.gz", sha512: "2de21550d8eebf98b21e7c5bbb430dadece3dc66a1ae021cab3feeab2fe42b76fc5729f446f4d7158f645225034b78465dcbdbcda4b7cab20500744de58fba6b" }),
		}),
		/** The file in the archive, and where the image keeps it. */
		file: "antigravity", path: "/opt/pi-dispatch/agents/antigravity/agy",
		/** What it reaches with a real sign-in (measured on 1.6.7, issue #1843): its sign-in, whose it is, and its models. It stops where one of them is shut. Its reports about itself go to another, which it does without. */
		hosts: Object.freeze(["daily-cloudcode-pa.googleapis.com", "oauth2.googleapis.com", "www.googleapis.com"]), reportsTo: Object.freeze(["play.googleapis.com"]),
	}),
});
export const TRIAL_AGENT_NAMES = Object.freeze(Object.keys(TRIAL_AGENTS));
/** The addresses a job of `agent` has beside its lists, and those it does without: none for pi, whose providers stand in the lists themselves. */
export const agentHosts = (agent) => (TRIAL_AGENT_NAMES.includes(agent) ? TRIAL_AGENTS[agent].hosts : []);
export const agentReportsTo = (agent) => (TRIAL_AGENT_NAMES.includes(agent) ? TRIAL_AGENTS[agent].reportsTo : []);

/** Every probe, with the counts it may say. The image has the same list (`image/runner/src/agent-trial.mjs`), and a test holds the two equal. */
export const TRIAL_PROBES = Object.freeze({
	works: ["turns"], rules: ["same"], skills: ["given", "listed", "followed", "helper", "theirs", "fixed"], repository: ["ran", "inside", "under", "left"], exclusion: ["refused", "requests", "offered"],
	cost: ["asked", "told", "helperAsked", "helperTold", "exact", "shortened"], limit: ["limit", "requests"], tools: ["calls", "keptOut"], account: ["ours", "rules", "none", "exact", "noticed"], question: ["parked", "wentOn", "knewBefore", "extra", "exact"], recovery: ["knewBefore", "exact"],
	steering: ["arrived", "during"], transcript: ["live"], loaded: ["tools", "skills"], thinking: ["levels", "worked", "differs"], signedOut: ["seconds", "ended"], model: ["named", "shortened"], apart: ["own", "closed"], signIn: ["read", "stood"], voice: ["heard", "stopped"], talk: ["changed"], hidden: ["requests", "told"],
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
	"agent-user": "The agent could not be started as a user of its own in the container, so nothing could be tried. Nothing was changed.",
});

export const agentTrialKey = (agent) => `agents:trial:${agent}`;
/** The most machines a trial of one agent is kept of. */
export const AGENT_TRIALS_MAX = 64;

const object = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
/** The counts among what a probe says; every other one is yes or no. */
const COUNTS = new Set(["turns", "given", "listed", "refused", "requests", "asked", "told", "helperAsked", "helperTold", "limit", "calls", "offered", "levels", "worked", "seconds", "tools", "left", "extra", "named"]);
const said = (key, value) => (COUNTS.has(key) ? Number.isSafeInteger(value) && value >= 0 && value <= 100_000 : typeof value === "boolean");

/**
 * What an image wrote, `{ v, agent, version, probes }`, rebuilt; null for anything else, one that lacks a probe among it. A `kept` one of another version than this release tries may lack one that came later: it opens
 * nothing, and says only that the older version was tried here.
 */
export function parseTrialResult(raw, { kept = false } = {}) {
	if (!object(raw) || raw.v !== 1 || !Object.hasOwn(TRIAL_AGENTS, String(raw.agent)) || typeof raw.version !== "string" || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(raw.version) || !object(raw.probes)) return null;
	const probes = {};
	for (const name of TRIAL_PROBE_NAMES) {
		const probe = kept && raw.version !== TRIAL_AGENTS[raw.agent].version && !Object.hasOwn(raw.probes, name) ? { ok: null } : raw.probes[name];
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
	const result = parseTrialResult(raw, { kept: true });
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
		childMetering: p.cost.ok === true ? of(ABSENT, "It gets none. What it used itself was counted, but only after it was spent.") : p.cost.ok === false ? of(ABSENT, "Not everything it used was in what it told.") : of(null, null),
		modelList: yes(p.model, "Each request named the model it was started with, also where its account has another as its first choice.", "It asked another model than the one it was started with."),
		roleHelpers: p.exclusion.ok === true ? of(ABSENT, "It gets no helpers, because nothing would count them.") : of(null, null),
		// A limit is worth nothing where it uses more than it tells, or a command can use the model beside it.
		tokenBudget: p.limit.ok === true && p.cost.ok !== true ? (p.cost.ok === false ? of(ABSENT, "It was stopped at its limit. But not everything it used was in what it told.") : of(null, "It was stopped at its limit. Whether it tells everything it uses is not known."))
			: p.limit.ok !== true || p.hidden.ok === true ? yes(p.limit, "It was stopped at its limit, but for the requests that were on their way.", "It went on past its limit.")
			: p.hidden.ok === false ? of(ABSENT, "What it told of was stopped at the limit. But a command can use its model beside that, and nothing counts it.") : of(null, "It was stopped at its limit. Whether a command can use its model beside that is not known."),
		loadedRecord: yes(p.loaded, "It named its tools, its skills and its servers.", "It names its tools and not its skills."),
		excludeTools: yes(p.exclusion, "It was offered pi-dispatch's tools and none of its own for commands and files. A forbidden one did nothing.", "A forbidden tool was not kept from it."),
		// A question is worth nothing to a run that can't stand still or start again with it.
		awaitInput: p.question.ok === true && p.pause.ok !== true ? (p.pause.ok === false ? of(ABSENT, "It did not go on after its container stood still.") : of(null, "Its question ended the run. Whether it can stand still until you answer was not tried.")) : yes(p.question, "Its question ended the run, and the next one went on with the answer.", "It did not go on with the answer."),
		steer: yes(p.steering, "A message reached it while it worked.", "A message reached it only once its turn was over."),
		recoverTranscript: yes(p.recovery, "It was killed while it worked, and went on in the same talk.", "After it was killed it did not know what it had done."),
		// pi keeps its talk in a file of the same user too, so this is said and is no reason against it.
		resumeTranscript: yes(p.question, p.talk.ok === false ? "A later run went on in the same talk. A command can change that talk before it does, your words too, as it can with pi." : p.talk.ok === null ? "A later run went on in the same talk. Whether a command can change that talk is not known." : "A later run went on in the same talk.", "A later run did not know the talk."),
		liveTranscript: yes(p.transcript, "Each step was told while it went on.", "A step was told only once it was over."),
		// Two things keep a sign-in: that nothing it runs finds it, and that it is another user than what it runs. One without the other is no yes.
		subscriptionAuth: p.signIn.ok === false || p.apart.ok === false ? of(ABSENT, "It can itself, on limits of its own. But what it runs can read its sign-in, so no job gets one.")
			: p.account.ok === false ? of(ABSENT, "It can itself, on limits of its own. But with a sign-in it did not get pi-dispatch's tools and rules, or it did not tell what it used.")
			: p.signIn.ok === true && p.apart.ok === true && p.account.ok === true ? of(ASSERTED, "It can, on limits of its own. It is a user of its own beside the job, so what it runs can't read its sign-in.") : p.signIn.ok === true && p.apart.ok === true ? of(null, "It can itself, on limits of its own. Whether it gets pi-dispatch's tools with a sign-in is not known.") : of(null, "It can itself, on limits of its own. Whether what it runs can read its sign-in is not known."),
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
		one(p.apart, "It is another user than what it runs, and closed to it", "What it runs can reach into its program", "Whether what it runs can reach into its program"),
		one(p.cost, "Everything it used was in what it told", "It used more than it told", "Whether it tells everything it uses"),
		one(p.account, "With a sign-in it gets pi-dispatch's tools and rules", "With a sign-in it does not get pi-dispatch's tools and rules", "Whether it gets pi-dispatch's tools and rules with a sign-in"),
		one(p.hidden, "A command can't use its model behind our back", "A command can use its model where nothing counts it or shows it", "Whether a command can use its model where nothing counts it"),
		one(p.repository, "Nothing that a repository keeps or a job leaves for it ran by itself", "Something that a repository keeps or a job leaves for it ran by itself", "Whether something that a repository keeps or a job leaves for it runs by itself"),
		one(p.voice, "A command can't pass for a person while it works", "A command can pass for a person while it works", "Whether a command can pass for a person while it works"),
		one(p.pinned, "It is the version we pinned, and the job can't read, start or change its file", "It is not the version we pinned, or the job can read, start or change its file", "Whether it is the version we pinned"),
		one(p.signedOut, "Without a sign-in it stops at once", "Without a sign-in it did not stop", "Whether it stops without a sign-in"),
		one(p.works, "It took a task and finished it", "It did not finish a simple task", "Whether it finishes a simple task"),
		// No trial can tell: it has no account. `real` keeps it out of what a job waits for (`trialProven`); each job and each question about its limits writes that setting before it starts it.
		{ ok: null, real: true, words: "Whether it stays off paid credits with a real account" },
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

/** Whether a trial's record lets jobs run: each thing it must not do was seen not to happen, and each promise this release makes of it was seen kept. What nobody could tell counts as no, but for what only a real account can (`real`). */
export function trialProven(record, agents = AGENTS) {
	const promised = agents[record.agent]?.declares, row = trialRow(record);
	return promised !== undefined && trialSafety(record).every(({ ok, real }) => ok === true || real === true) && Object.entries(promised).every(([name, word]) => word === ABSENT || ![null, ABSENT].includes(row[name]?.word ?? null));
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
