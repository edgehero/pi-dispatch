/**
 * Whether a project's council decides (issue #1241, `REQ-PROJECT-COUNCIL`, `CONST-TRIGGER-AUTHOR-GATE`'s council clause): the one
 * state in which a paid run goes on with no person, so it takes two things that no single writer holds.
 *
 *   - `mode: "decide"` in the project's council block, which is a file a person edits;
 *   - the SWITCH, a record in Valkey that a person's Confirm on the project's page writes (`open`), and nothing else does: no tool, no
 *     chat, no token of an agent and no file. Without it `decide` in the file is `shadow`, and the page says so.
 *
 * WHAT THE SWITCH STANDS ON. It opens only where this council's record meets its bar (`councilBar`), and keeps the newest ten requests of that
 * list (`councilRows`). Records are kept 35 days, so they stand here too: time alone neither ends nor renews a proof. What moves them is a person:
 * every choice they make beside what this council would have settled, and every settle they overrule, which counts as missed (`count`). Below the bar the
 * switch goes off in that same write, and only a person turns it on again. The page, the switch and every settle judge the one list by the one function.
 *
 * WHOSE IT IS. It names the council it was opened for (`councilIdentity`): the judges, the project's repositories and the mandate. Other members,
 * models, notes or rules, one repository more or less, or one word more in the mandate, and it is another council's, which starts in shadow. Less of a mandate is the same council.
 * A switch found beside another council is ended for good (`settleSwitch`), so that changing the settings back does not bring it back.
 *
 * IT HAS A NUMBER, one higher at every write and kept beside it as well (`council:numbers`). One whose number is not the last is a copy of an earlier
 * switch that somebody put back, and is ended (`restored`); data that went back as a whole is found by council-restored.mjs.
 *
 * EVERYTHING FAILS TOWARDS A PERSON: no record, one that is damaged, one a later release wrote, and a Valkey that was lost are all
 * shadow, and one that cannot be read settles nothing.
 */
import { randomBytes } from "node:crypto";
import { councilBar, councilRows, proofRows, COUNCIL_BAR, REQUEST_BUDGET_GATE } from "./council-count.mjs";
import { COUNCIL_PREFIX } from "./council-record.mjs";
import { COUNCIL_MANDATE_CLASSES, COUNCIL_MANDATE_GATES, councilIdentity, mandateWithin } from "./council-settings.mjs";
import { JOB_DATA_FIELD_VERSIONS } from "./job-data-version.mjs";
import { effectiveCostCapMicros } from "./money.mjs";
import { isNoLimit } from "./no-limit.mjs";
import { isProjectId } from "./project-id.mjs";
import { asWritten, isOff } from "./triggers.mjs";

export const COUNCIL_DECIDE_VERSION = 1;
/** How long a switch is kept after it was last written or settled on (`keep`): one nobody's request met for a year is a person's to open again. */
export const COUNCIL_DECIDE_KEPT_MS = 365 * 86_400_000;
/** Why a switch went off: its record fell below the bar, the council is another one now, a person went back to shadow, or Valkey's data was put back. */
export const COUNCIL_DECIDE_ENDS = Object.freeze(["bar", "changed", "person", "restored"]);
export const councilDecideKey = (project, prefix = COUNCIL_PREFIX) => `${prefix}decide:${project}`;

const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const whole = (v) => Number.isSafeInteger(v) && v >= 0;
const ID_RE = /^[a-f0-9]{64}$/;
/** A console token's name, as the questions' store takes one. */
const BY_RE = /^[a-z0-9._-]{1,32}$/;
const listOf = (value, known) => Array.isArray(value) && value.every((word) => known.includes(word)) && new Set(value).size === value.length;

/** A stored switch, rebuilt and whole, or null for anything that is not exactly one. `{ newer: true }` for a later release's. */
export function decideSwitchOf(value) {
	if (!plain(value)) return null;
	if (Number.isSafeInteger(value.v) && value.v > COUNCIL_DECIDE_VERSION) return { newer: true };
	const { v, project, n, on, at, by, setup, mandate, proof, ended } = value;
	if (v !== COUNCIL_DECIDE_VERSION || !Number.isSafeInteger(n) || n < 1 || !isProjectId(project) || typeof on !== "boolean" || !whole(at) || !BY_RE.test(by ?? "") || !ID_RE.test(setup ?? "")) return null;
	if (!plain(mandate) || !listOf(mandate.classes, COUNCIL_MANDATE_CLASSES) || !listOf(mandate.gates, COUNCIL_MANDATE_GATES)) return null;
	if (!Array.isArray(proof) || proof.length > COUNCIL_BAR.requests || new Set(proof.map((row) => row?.id)).size !== proof.length) return null;
	if (!proof.every((row) => plain(row) && ID_RE.test(row.id ?? "") && whole(row.at) && typeof row.agreed === "boolean" && ID_RE.test(row.ask ?? ""))) return null;
	if (on ? ended !== null : !plain(ended) || !COUNCIL_DECIDE_ENDS.includes(ended.why) || !whole(ended.at) || (ended.by !== null && !BY_RE.test(ended.by ?? ""))) return null;
	return {
		v, project, n, on, at, by, setup, mandate: { classes: [...mandate.classes], gates: [...mandate.gates] },
		proof: proof.map((row) => ({ id: row.id, at: row.at, agreed: row.agreed, ask: row.ask })), ended: ended === null ? null : { at: ended.at, why: ended.why, by: ended.by },
	};
}

/** The council of one entry of the projects file, as its record is counted. */
export const councilOf = (project) => councilIdentity(project.council, project.members);
/** Whether the switch `held` was opened for this project's council as it is, or for one whose mandate held all of this one's. */
export function switchCovers(held, project) {
	const now = councilOf(project);
	return held.setup === now.setup && mandateWithin(now.mandate, held.mandate);
}

/**
 * What the council of `project`, an entry of the projects file, is at this moment: `{ mode, why }`. `mode` is the file's, but `decide` only where the
 * switch is on, for this council and at its bar over `records`, the project's councils as they are; else `shadow`, with `why` in one word: `off` (no
 * switch, or one a person or the bar turned off), `bar` (on, and its record is below the bar by now), `changed` (it was opened for another council),
 * `unread` (`held` is undefined: nobody could read it), `older` (a copy of an earlier one: Valkey's data went back) or `newer`. `why` is null for every other mode.
 */
export function councilModeNow(project, held, records = []) {
	const settings = project?.council;
	if (settings?.mode !== "decide") return { mode: settings?.mode ?? "off", why: null };
	const shadow = (why) => ({ mode: "shadow", why });
	if (held === undefined) return shadow("unread");
	if (held === null) return shadow("off");
	if (held.newer) return shadow("newer");
	if (held.older) return shadow("older");
	if (!held.on) return shadow("off");
	if (!switchCovers(held, project)) return shadow("changed");
	return councilBar(records, councilOf(project), held).met ? { mode: "decide", why: null } : shadow("bar");
}

/**
 * Which of the fleet's live hosts cannot read a council's decision, or `null` where nobody knows: `hosts` are the live host rows, each
 * with the `jobDataVersion` its worker publishes. The release that lets one settle is the one that takes the run which goes on by it for no
 * person's (`byCouncil`), so that version answers for both, and one that only asks councils is behind. A host that says none is an older one.
 */
export function hostsWithoutCouncils(hosts) {
	if (!Array.isArray(hosts) || hosts.length === 0) return null;
	return hosts.filter((host) => !(Number.isSafeInteger(Number(host?.jobDataVersion)) && Number(host?.jobDataVersion) >= JOB_DATA_FIELD_VERSIONS.byCouncil)).map((host) => String(host?.name ?? "a host"));
}

const READ = `return {redis.call('GET', KEYS[1]) or '', redis.call('HGET', KEYS[2], ARGV[1]) or '0'}`;
const SWAP = `if (redis.call('GET', KEYS[1]) or '') ~= ARGV[1] or (redis.call('HGET', KEYS[2], ARGV[4]) or '0') ~= ARGV[5] then return 'moved' end
redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3]); redis.call('HSET', KEYS[2], ARGV[4], ARGV[6]); redis.call('LPUSH', KEYS[3], ARGV[7]); redis.call('LTRIM', KEYS[3], 0, ARGV[8])
return 'ok'`;
const TRIES = 8;
/** Every switch's number by its project. */
export const councilNumbersKey = (prefix = COUNCIL_PREFIX) => `${prefix}numbers`;
/** The ids of the newest writes of any council here, a switch's or a settle's, newest first (council-restored.mjs). A host that was away for more of them than are kept closes every switch. */
export const councilWritesKey = (prefix = COUNCIL_PREFIX) => `${prefix}writes`;
export const COUNCIL_WRITES_KEPT = 512;
export const COUNCIL_WRITE_RE = /^[a-f0-9]{24}$/;
const writeId = () => randomBytes(12).toString("hex");

/** The switches over one Valkey client. Every method throws on a client fault, which its callers read as "not known", so as shadow. */
export function makeCouncilSwitches({ redis, now = Date.now, prefix = COUNCIL_PREFIX }) {
	const key = (project) => councilDecideKey(project, prefix);
	const numbers = councilNumbersKey(prefix);
	const writes = councilWritesKey(prefix);
	const parse = (raw) => { try { return JSON.parse(raw); } catch { return null; } };
	/**
	 * The switch with the bytes it was read as, for the one step that settles on it. A key with something else in it is no switch, and one whose number is
	 * not the last one given to this project is `older`: somebody put an earlier copy back.
	 */
	const read = async (project) => {
		const [raw, count] = await redis.eval(READ, 2, key(project), numbers, project);
		const held = raw === "" ? null : decideSwitchOf(parse(raw));
		return { raw: raw === "" ? null : raw, count: String(count), held: held !== null && !held.newer && String(held.n) !== String(count) ? { ...held, older: true } : held };
	};
	/** `change(held)` answers the next switch or null for nothing to do, from its argument alone: it is asked again on every loss. */
	const move = async (project, change) => {
		for (let attempt = 0; attempt < TRIES; attempt++) {
			const { raw, held, count } = await read(project);
			if (held?.newer) return { refused: "newer" };
			const next = change(held);
			if (next === null) return { ok: true, held, changed: false };
			const exact = decideSwitchOf({ ...next, n: Number(count) + 1 });
			if (exact === null || exact.newer) throw new TypeError("council switch is malformed");
			if ((await redis.eval(SWAP, 3, key(project), numbers, writes, raw ?? "", JSON.stringify(exact), COUNCIL_DECIDE_KEPT_MS, project, count, String(exact.n), writeId(), COUNCIL_WRITES_KEPT - 1)) === "ok") return { ok: true, held: exact, changed: true };
		}
		throw new Error("council switch kept moving");
	};
	const off = (held, why, by = null) => ({ ...held, on: false, ended: { at: now(), why, by } });
	const live = (held) => held !== null && held.on && !held.older;
	/** Why a switch that is on may not stand beside `project` as the projects file has it, or null: a word of `COUNCIL_DECIDE_ENDS`. */
	const endOf = (held, project) => (held === null || !held.on ? null : held.older ? "restored" : project?.council?.mode === "decide" && switchCovers(held, project) ? null : "changed");
	/**
	 * The switch beside the project's council as the file has it now (`project`, its entry, or `{ id }` alone for one that is gone): one opened for another council,
	 * under a mode that decides nothing, or an earlier copy of itself, is ended, so that putting things back does not turn it on again. Answers as `read` does.
	 */
	const settleSwitch = async (project) => {
		const got = await read(project.id);
		if (got.held?.newer || endOf(got.held, project) === null) return got;
		await move(project.id, (held) => { const why = endOf(held, project); return why === null ? null : off(held, why); });
		return read(project.id);
	};
	/** Every project that ever had a switch here. */
	const known = async () => (await redis.hkeys(numbers)).filter(isProjectId);
	/** Note `ids`, the last of them as the newest, and answer it. */
	const note = async (...ids) => { await redis.lpush(writes, ...ids); await redis.ltrim(writes, 0, COUNCIL_WRITES_KEPT - 1); return ids.at(-1); };
	return {
		read,
		key,
		settleSwitch,
		/** Every switch there is beside its project as `projects`, the projects file, has it (`settleSwitch`): `[{ project, held }]`. One read where there is none. */
		async look(projects) {
			const out = [];
			for (const id of await known()) out.push({ project: id, held: (await settleSwitch(projects.find((project) => project?.id === id) ?? { id })).held });
			return out;
		},
		/** A settle was made on it, so it is in use, and kept as long again. */
		keep: (project) => redis.pexpire(key(project), COUNCIL_DECIDE_KEPT_MS),
		/** The ids of the newest writes here, newest first. `wrote` notes a settle's and answers it. */
		writes: () => redis.lrange(writes, 0, -1),
		wrote: () => note(writeId()),
		/**
		 * Valkey's data went back (council-restored.mjs): every switch that is on goes off. `lost` is the write that says so, noted as one that is known of, so that the other hosts
		 * which saw it last find it here and close nothing a person opened again since. Answers the id of this one.
		 */
		async endAll(lost) {
			for (const id of await known()) await move(id, (held) => (held === null || !held.on ? null : off(held, "restored")));
			return note(...(lost === null ? [] : [lost]), writeId());
		},
		/**
		 * A person's Confirm (`by`, their token's name): the switch on for the council of `project`, its entry in the projects file, on the proof in `records`,
		 * the project's councils as they are now. Judged here and nowhere before, so a preview's bar never opens it: `{ refused: "below-bar",
		 * bar }` under it. `{ refused: "mode" }` where the file does not say `decide`, and `{ refused: "uncapped", triggers }` where a run may go on at no cap at all
		 * (`uncappedTriggers`; null where nobody could say).
		 */
		async open({ project, records, by, uncapped = null }) {
			if (project?.council?.mode !== "decide") return { refused: "mode" };
			if (uncapped === null || uncapped.length > 0) return { refused: "uncapped", triggers: uncapped };
			const council = councilOf(project);
			const { held: before } = await read(project.id);
			const kept = before === null || before.newer || before.older ? null : before;
			const bar = councilBar(records, council, kept);
			if (!bar.met) return { refused: "below-bar", bar };
			return { ...(await move(project.id, () => ({ v: COUNCIL_DECIDE_VERSION, project: project.id, on: true, at: now(), by, ...council, proof: councilRows(records, council, kept).slice(0, COUNCIL_BAR.requests), ended: null }))), bar };
		},
		/** Back to shadow: `why` a word of `COUNCIL_DECIDE_ENDS`. Holds from this write on, for every settle that has not been written. */
		close: ({ project, why, by = null }) => move(project, (held) => (held === null || !held.on ? null : off(held, why, by))),
		/**
		 * A person chose beside what this council would have settled, or overruled what it did: the request `id`, which asks `ask`, at `at` (`proofAt`), judged by `setup` under
		 * `mandate`, and whether they `agreed`. It takes its place among the newest ten at once, and below the bar the switch goes off in this same write. One that
		 * other judges looked at says nothing of the council this switch is for, and an agreement under less of a mandate nothing of more. A miss stays one. Answers
		 * `{ ok, held, changed, fell, bar }`.
		 */
		async count({ project, id, at, agreed, ask, setup, mandate }) {
			let fell = false;
			const barNow = (held) => councilBar([], { setup: held.setup, mandate: held.mandate }, held);
			const done = await move(project, (held) => {
				fell = false;
				if (!live(held) || held.setup !== setup || (agreed && !mandateWithin(held.mandate, mandate))) return null;
				const proof = proofRows([...held.proof, { id, at, agreed, ask: ask ?? id }]).slice(0, COUNCIL_BAR.requests);
				if (JSON.stringify(proof) === JSON.stringify(proofRows(held.proof))) return null;
				fell = !barNow({ ...held, proof }).met;
				return fell ? off({ ...held, proof }, "bar") : { ...held, proof };
			});
			return { ...done, fell: done.changed === true && fell, bar: done.held && !done.held.newer ? barNow(done.held) : null };
		},
	};
}

/** Whether a council may settle the fresh questions of this automation. */
const asksCouncil = (run) => run.awaitInput === true && run.resume !== true && run.council !== false;
/** Whether a request of this automation may be a council's to settle at all: such a question, or a raise. */
export const councilMayAnswer = (run) => asksCouncil(run) || (run.council !== false && Array.isArray(run.gates) && run.gates.includes(REQUEST_BUDGET_GATE));
/**
 * What a person's reply on the forge comes to while a council's run goes on: `steer` where the run reads it as a message, `reply` where it is a job that is judged as an
 * answer before every gate of a pickup and stops the run, once a worker has a slot to take it, null where no comment trigger would take it at all, so only the console and the command line say no. `comment` is the forge's one
 * comment trigger as `{ steer }`, or null (one that is switched off still hears of what was begun), and `steer` whether the run itself takes messages. Either way
 * the reply needs that trigger's phrase: a comment without it is dropped by the receiver (`no-trigger-phrase`).
 */
export const councilReplyWay = (comment, { steer = false } = {}) => (comment === null || comment === undefined ? null : steer === true && comment.steer === true ? "steer" : "reply");
/** The one comment trigger of the forge `kind` among the file's entries as they are written (`entriesAsWritten`: one that is off too), as `councilReplyWay` takes it. */
export const commentTriggerOf = (triggers, kind) => { const found = triggers.find((entry) => entry?.on?.type === "comment" && entry.run?.kind === kind); return found === undefined ? null : { steer: found.run.steer === true }; };
/** Who may say it, in the words of each forge's own author gate in the receiver (filter.mjs, gitlab-members.mjs, forgejo-members.mjs): anybody else's reply is dropped there. */
const REPLIERS = Object.freeze({ github: "an owner, member or collaborator", gitlab: "a member with the Developer role or higher", forgejo: "somebody with write access" });
export const councilRepliers = (kind) => REPLIERS[kind] ?? "somebody who may start its jobs";
/** What such a reply says after the phrase to choose otherwise than `would`: one of the two words an approval has, or another key. A set of questions has no choice of its own (`council-said.mjs`): `/decline`. */
export const councilNoWords = (choices, would) => (Array.isArray(choices) && choices.length === 0 ? "/decline" : Array.isArray(choices) && choices.every((key) => ["approve", "decline"].includes(key)) ? (would === "decline" ? "/approve" : "/decline") : "/choose");

/**
 * The automations whose fresh questions a council may settle and whose run may then go on at no dollar cap at all (issue #1241): none of their own and none of
 * the deployment's (`capUsd`, `PI_MAX_COST_USD`, or null), and a limit the trigger lifted (`"none"`, issue #1456) is none. `triggers` is the parsed triggers file, where one that
 * is switched off asks nothing new. Answers their places, the same the pages number them by. While there is one the
 * switch does not open, and no settle is made for a run without a cap (council-settle.mjs). A raise always has its own.
 */
export const uncappedTriggers = (triggers, { capUsd }) => (capUsd !== null && capUsd !== undefined ? [] : triggers.flatMap((entry, index) => {
	const run = entry?.run ?? {};
	return asksCouncil(run) && (run.maxCostUsd === undefined || isNoLimit(run.maxCostUsd)) ? [index] : [];
}));
/**
 * The most one run may cost that a council lets go on under `mandate`, in micros: the highest limit among the automations whose questions it may settle and whose raise it may
 * approve (`run.gateBudgetRaiseUsd`), each the smaller of its own and `capUsd`, the deployment's. Null where none asks anything it may settle, or one has no limit at all. An
 * automation that is switched off counts with what it asked before, and without a limit it counts for nothing, since such a run is never settled.
 */
export function councilRunMicros(triggers, { capUsd, mandate }) {
	const caps = triggers.flatMap((loaded) => {
		const run = asWritten(loaded)?.run ?? {};
		if (run.council === false) return [];
		const own = asksCouncil(run) && mandate.classes.length > 0 ? [effectiveCostCapMicros(run.maxCostUsd, capUsd ?? null)] : [];
		const raise = mandate.gates.includes(REQUEST_BUDGET_GATE) && Array.isArray(run.gates) && run.gates.includes(REQUEST_BUDGET_GATE) ? [run.gateBudgetRaiseUsd === undefined ? null : effectiveCostCapMicros(run.gateBudgetRaiseUsd, capUsd ?? null)] : [];
		return [...own, ...raise].filter((cap) => cap !== null || !isOff(loaded));
	});
	return caps.length === 0 || caps.includes(null) ? null : Math.max(...caps);
}
