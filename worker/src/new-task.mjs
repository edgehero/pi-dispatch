/**
 * New task (issue #1358, `DES-NEW-TASK`, `INT-NEW-TASK-ASKS`, `CONST-TRIGGER-AUTHOR-GATE` "AN OPERATOR START"): a task a person
 * writes in the console becomes an issue on the repository's forge, with the automation's label, and that automation's job.
 * The console holds no forge credential and no host's triggers file but its own, so it writes an ASK, and a worker that
 * serves the repository takes it (new-task-taker.mjs). This is what both sides share: what may be asked, the ask as it is
 * stored, the automations a label starts and the job one of them makes. A leaf the console bundles: no forge client here.
 *
 *   tasks:new                 HASH    ask id to the ask, JSON (`askOf`), every write one compare and set
 *   tasks:new:same:<digest>   STRING  the id of the newest ask for the same words on the same repository
 *
 * ONE PRESS, ONE ISSUE, ONE JOB. The confirm's ticket is single use, which guards one page. Two tabs, a form sent again after
 * its answer was lost, and a reload are two tickets, so the words themselves are the guard: an ask for a repository, a title
 * and a body that another ask of the last `NEW_TASK_SAME_MS` holds is refused and names that one, unless it ended with
 * nothing made. The ask's id then makes the job's id, so the queue keeps one whoever adds it and however often.
 *
 * THE PERSON'S WORDS ARE TRANSIENT, as a roadmap ask's are: on the forge they are the issue, here they wait for the host
 * that writes them there, and every state an ask ends in is written without them.
 */
import { createHash, randomBytes } from "node:crypto";
import { TOKEN_NAME_RE } from "./console-tokens.mjs";
import { isGoalId } from "./goal-id.mjs";
import { doneWhenPlace, withCodeClosed } from "./finish-line.mjs";
import { imageRefProblem } from "./image-ref.mjs";
import { grantMerges } from "./merge-grant.mjs";
import { modelIdProblem, providerIdProblem } from "./model-ref.mjs";
import { isNoLimit } from "./no-limit.mjs";
import { isProjectId } from "./project-id.mjs";
import { JOB_ID_RE, isFlowName } from "./new-task-job.mjs";
import { makeFieldsOf, unseenIn } from "./roadmap-asks.mjs";
import { memberRepo } from "./roadmap-items.mjs";
import { valueNeededVersion } from "./store-version.mjs";
import { TRIGGER_RUN_VALUE_VERSIONS, asWritten, isOff, parseTriggersDocument } from "./triggers.mjs";
import { automationNameProblem } from "./automation-name.mjs";
import { automationDigest } from "./trigger-identity.mjs";
import { triedListOf } from "./came-back.mjs";
import { picturesDigestParts, taskPicturesOf } from "./task-pictures.mjs";
import { isGivenId } from "./given.mjs";
import { todoFromOf } from "./todo-tasks.mjs";

export const NEW_TASKS_KEY = "tasks:new";
export const newTaskSameKey = (digest, key = NEW_TASKS_KEY) => `${key}:same:${digest}`;

/** How long a host has to take an ask. Past it nobody made anything, and nobody will: the claim is a compare and set. */
export const NEW_TASK_ASK_MS = 5 * 60_000;
/** How long the host that took an ask has to say whether the forge made the issue, before that is said to be not known. */
export const NEW_TASK_TAKEN_MS = 2 * 60_000;
/**
 * How long after the issue was made its job may still be queued, by any host. Within it, a job a person started on the issue
 * by its label still holds the window every label job takes (`SEMANTIC_WINDOW_MS`, held equal by a test), so the two are one.
 */
export const NEW_TASK_FINISH_MS = 10 * 60_000;
/** How long another host leaves an issue that was made to the host that made it. */
export const NEW_TASK_LEASE_MS = 60_000;
/** How long a host whose triggers file holds another automation there waits for one whose file holds this one. */
export const NEW_TASK_AGREE_MS = 10_000;
/** How long the same words on the same repository are one task, and how long an ask's outcome is kept for its page. */
export const NEW_TASK_SAME_MS = 30 * 60_000;
export const NEW_TASK_KEEP_MS = 24 * 60 * 60_000;
/** The most asks the key holds, settled ones among them, which make room oldest first; and the most still in hand. */
export const NEW_TASKS_MAX = 64;
export const NEW_TASKS_IN_HAND_MAX = 16;
/** "Done when", one line each. */
export const NEW_TASK_DONE_WHEN_MAX = 20;
/** The most turns one task may ask for. */
export const NEW_TASK_TURNS_MAX = 1_000;

/**
 * Where an ask stands. `pending` until a host takes it, `taken` while that host writes on the forge, `made` once the issue is
 * there and its job is not queued yet. Then one of the ends: `started` (its job is queued), `opened` (only the issue was
 * asked for), `unstarted` (the issue is there and no job was queued), `refused` (nothing was made), `unknown` (whether the
 * forge made it is not known), `expired` (no host took it).
 */
export const NEW_TASK_STATES = Object.freeze(["pending", "taken", "made", "started", "opened", "unstarted", "refused", "unknown", "expired"]);
export const NEW_TASK_SETTLED = Object.freeze(["started", "opened", "unstarted", "refused", "unknown", "expired"]);
/** The ends that left nothing on the forge, so the same words may be asked for again at once. */
export const NEW_TASK_NOTHING_MADE = Object.freeze(["refused", "expired"]);
/**
 * Why an ask ended so, a closed word each, which the console says in its own words:
 *   no-host             nobody took it in time (`expired`)
 *   member-gone         the repository left the project since the confirm
 *   automation-changed  the triggers file holds another automation there now
 *   automation-off      a person switched the automation off since the confirm (issue #1359)
 *   no-credential       the host could not reach the forge with its own identity, so nothing was sent
 *   forge-refused       the forge said no (`status`)
 *   no-answer           the forge gave none that says whether it made the issue (`status` where it gave one)
 *   host-stopped        the host that took it stopped before it said
 *   not-finished        the issue is there, and no host queued its job in time
 *   label-failed        the job is queued, and the forge did not take the label (`status`)
 */
export const NEW_TASK_WHY = Object.freeze(["no-host", "member-gone", "automation-changed", "automation-off", "no-credential", "forge-refused", "no-answer", "host-stopped", "not-finished", "label-failed"]);
/**
 * Issue #1724, Start it: an ask with the mode `item` names an issue that is there (`ref`) and starts its automation on it, as the label would. It opens
 * nothing and holds no words. A release from before it reads no such mode, so its hosts leave the ask to one that does. Why one started nothing, beside the
 * words above:
 *   not-open    the forge says that the issue is closed, or that it is a pull request
 *   ran         a run worked on it before, or it has a pull request: what goes on with it is on its page
 *   label-held  a label on it keeps this automation away (`on.none`), as it would keep the label from starting it
 *   other-first the labels on it start an automation above this one in the file, which is what they would start on the forge
 *   busy        something works on it already, or waits for a person's answer about it
 *   just-ended  a run that this automation started on it ended a moment ago, which holds its label back until `until`
 *   unread      the forge, or what is being worked, did not answer
 */
export const ITEM_START_WHY = Object.freeze(["not-open", "ran", "label-held", "other-first", "busy", "just-ended", "unread"]);
/**
 * Issue #1698, Add this to it: an ask with the mode `add` names an issue that is there (`ref`) and brings one comment for it (`body`, word for word what the
 * preview showed). `automation` is the forge's comment automation where the person confirmed that it starts, and left out where nothing does. A release from
 * before it reads no such mode, so its hosts leave the ask to one that does. It ends `opened` (the comment is there, and no run was asked for), `started`, or
 * `unstarted`: the comment is there and its run was not started. Why one was not written, or started nothing, beside the words above:
 *   not-open    the issue is closed, or a pull request: nothing was written
 *   moved       its forge has it under another repository's name by now, so a comment would land there: nothing was written
 *   unread      the forge, or what waits on the issue, did not answer
 *   asked       it waits for a person's answer, which these words are not
 *   busy        something works on it already
 *   just-ended  a run of the same skill on it ended a moment ago, which holds the next one back until `until`
 *   taken-away  what the person gave was taken away again before a machine took this: nothing was written and nothing starts
 *
 * Issue #1895, a thing a person gave the task (given.mjs): `given` its id. Then `body` is there only where the person wanted the text on the issue too, and without
 * it nothing is written there: the ask only starts the run, which gets the thing from pi-dispatch. A release from before it reads no such ask without a `body`.
 */
export const ITEM_ADD_WHY = Object.freeze(["not-open", "moved", "unread", "asked", "busy", "just-ended", "taken-away"]);
/** Whether something worked on an item before, by its work record: Start it is for one that nothing started, on the page, in its preview and at the worker alike. */
export const workedOn = (record) => (record?.runs ?? []).length > 0 || Boolean(record?.pr);
/** The delivery of the run Start it queues: a person's confirm on the console, as Run again has one (index.mjs `confirmedAtOf`). */
export const itemStartDeliveryId = (id) => `console-${id}`;

const ASK_ID_RE = /^[a-f0-9]{16}$/;
const DIGEST_RE = /^[a-f0-9]{64}$/;
const REF_RE = /^(github|gitlab|forgejo|azure):[^#!\s\p{Cc}\p{Cf}]{1,250}#[1-9][0-9]{0,9}$/u;
const LABEL_RE = /^[^\p{Cc}]{1,255}$/u;
const OPTION_KEYS = Object.freeze(["flow", "provider", "model", "maxTurns", "image"]);
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const iso = (ms) => new Date(ms).toISOString();
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const ordered = (value) => (Array.isArray(value) ? value.map(ordered) : isObject(value) ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, ordered(value[key])])) : value);

// ---- the words -----------------------------------------------------------------------------------------------------------

/**
 * What a person wrote, as it is written on the forge: `{ title, body }`, the issue's text with "Done when" under it as a
 * list, or `{ refusal }`. Their words and nothing else: an `@name` or a closing word in them is theirs, as it would be had
 * they typed the issue on the forge, and a list mark they typed themselves is not doubled.
 */
export function taskWordsOf({ title, body, doneWhen, member }) {
	const lines = doneWhen === undefined || doneWhen === null ? [] : typeof doneWhen === "string" ? doneWhen.replace(/\r\n?/g, "\n").split("\n").map((line) => line.trim().replace(/^(?:[-*+]|\d{1,2}[.)])(?:\s+\[[ xX]\])?\s+/u, "").trim()).filter((line) => line !== "") : null;
	if (lines === null) return { refusal: "doneWhen must be text, one line for each thing that is then true" };
	if (lines.length > NEW_TASK_DONE_WHEN_MAX) return { refusal: `Done when holds ${lines.length} lines; it may hold ${NEW_TASK_DONE_WHEN_MAX}` };
	if (body !== undefined && body !== null && typeof body !== "string") return { refusal: "body must be text, at most 8 KiB" };
	const text = (body ?? "").replace(/\r\n?/g, "\n").trim();
	const listed = lines.map((line) => `- ${line}`);
	// A text with such a list of its own has these at its end: an issue has one finish line, the first list, and a second would say nothing to pi (issue #1698).
	const own = lines.length === 0 ? null : doneWhenPlace(text)?.end ?? null;
	const whole = own === null
		? [...(text === "" ? [] : [lines.length === 0 ? text : withCodeClosed(text)]), ...(lines.length === 0 ? [] : [`## Done when\n\n${listed.join("\n")}`])].join("\n\n")
		: text.split("\n").toSpliced(own + 1, 0, ...listed).join("\n");
	// By the name the form gives each, since a person is told where to look for what they cannot see; Done when is under the text by then.
	const unseen = unseenIn("Title", title) ?? unseenIn("Your text", text) ?? unseenIn("Done when", lines.join("\n"));
	if (unseen !== null) return { refusal: unseen };
	const got = makeFieldsOf({ title, body: whole, member });
	return got.refusal ? { refusal: got.refusal.replace(/^body holds a line /, "your text has a line ").replace(/^body /, "your text with Done when ") } : got;
}

/**
 * The comment Add this to it writes: the title in bold, the text, and Done when, `{ body }`, or `{ refusal }`. The person's words and nothing else, held to what an
 * issue's text is.
 */
export function addedWordsOf({ title, body, doneWhen, member }) {
	const named = typeof title === "string" && title.trim() !== "";
	const words = taskWordsOf({ title: named ? title : "-", body, doneWhen, member });
	if (words.refusal) return words;
	const whole = [...(named ? [`**${words.title}**`] : []), ...(words.body === null ? [] : [words.body])].join("\n\n");
	if (whole === "") return { refusal: "write what should be added to it" };
	const got = makeFieldsOf({ title: "-", body: whole, member });
	return got.refusal ? { refusal: got.refusal.replace(/^body /, "what is added ") } : { body: got.body };
}

/** What makes two asks the same task: the repository, the words and, where it has any, its pictures (issue #1697), whoever asks and whatever starts it. */
export const taskDigest = ({ mode, ref, member, title, body, given, pictures = [] }) => sha256(JSON.stringify(mode === "item" ? ["item", String(ref).toLowerCase()] : [...(mode === "add" ? ["add", String(ref).toLowerCase()] : []), String(member).toLowerCase(), title, body ?? "", ...(pictures.length > 0 ? [picturesDigestParts(pictures)] : []), ...(given === undefined ? [] : [{ given }])]));

// ---- the automations -----------------------------------------------------------------------------------------------------

const labelsOf = (v) => (Array.isArray(v) ? v.filter((l) => typeof l === "string") : []);
const matchesLabels = (on, names) => (labelsOf(on.any).length === 0 || labelsOf(on.any).some((l) => names.has(l))) && labelsOf(on.all).every((l) => names.has(l)) && !labelsOf(on.none).some((l) => names.has(l));

/** The labels that start a label trigger, fewest first: each it asks for whole, and the first of those it asks one of. */
export function labelsThatStart(on) {
	const all = labelsOf(on?.all);
	const any = labelsOf(on?.any);
	return [...new Set([...(any.length > 0 && !any.some((l) => all.includes(l)) ? [any[0]] : []), ...all])];
}

export { automationDigest };

/**
 * Who may merge the pull request of a run of this automation besides a person: `job`, the run itself (`run.mayMerge`); `gate`,
 * the worker's merge gate (a label trigger's grant in merge mode); or null, a person alone. Shadow mode merges nothing.
 */
export const taskMergeOf = (run) => (run?.mayMerge === true ? "job" : run?.mergeGrant !== undefined && grantMerges(run.mergeGrant) ? "gate" : null);

/** Whether a trigger serves the member: its forge, and for Azure DevOps, whose trigger names one, its repository. */
function serves(entry, m) {
	if (entry?.run?.kind !== m.kind) return false;
	return m.kind !== "azure" || typeof entry.run.repository !== "string" || m.repo.split("/").at(-1).toLowerCase() === entry.run.repository.toLowerCase();
}

/**
 * Why New task does not start a label trigger that serves the repository, or null for one it does:
 *
 *   off       a person switched it off, and it starts nothing until it is switched on (issue #1359)
 *   command   its label runs a command of pi's, which takes no task's words
 *   replicas  its label starts several jobs at once, and one press starts one
 *   dated     one of its labels is a date (`pi:after:`), which says when and not what
 *   shadowed  the same labels start an automation above it in the file, which is what they would mean on the forge
 */
export const TASK_AUTOMATION_NOT = Object.freeze(["off", "command", "replicas", "dated", "shadowed"]);
function notStarted(entry, index, rules, off) {
	if (off) return "off";
	if (entry.run.command !== undefined || typeof entry.run.flow !== "string") return "command";
	if (Number.isSafeInteger(entry.run.replicas) && entry.run.replicas > 1) return "replicas";
	const labels = labelsThatStart(entry.on);
	if (labels.some((l) => /^pi\s*[:_-]\s*after/i.test(l.trim()))) return "dated";
	const first = rules.find((r) => matchesLabels(r.entry.on, new Set(labels)));
	return first?.index === index ? null : "shadowed";
}

/** The forges whose label event is judged on every label the item then has. GitLab's and Azure DevOps' is judged on the ones it adds (the receiver's filters). */
const WHOLE_SET_FORGES = Object.freeze(["github", "forgejo"]);
/**
 * What putting `added` on an item that carries `carried` starts instead of the automation at `index` (issue #1724, Start it), as the receiver would judge that event: `label-held`, `other-first`
 * (`ITEM_START_WHY`), or null where it starts that one. `triggers` the parsed file's entries, whole: a rule for another repository of the forge stands in the way as it does there.
 */
export function labelsHold(triggers, { kind, index, carried, added }) {
	const names = new Set([...(WHOLE_SET_FORGES.includes(kind) ? labelsOf(carried) : []), ...added]);
	const rules = (Array.isArray(triggers) ? triggers : []).map((entry, i) => ({ entry, i })).filter(({ entry }) => entry?.on?.type === "label" && entry.run?.kind === kind && !isOff(entry)).map(({ entry, i }) => ({ on: asWritten(entry).on, i }));
	const own = rules.find((r) => r.i === index);
	if (own === undefined || !matchesLabels(own.on, names)) return "label-held";
	return rules.find((r) => matchesLabels(r.on, names)).i === index ? null : "other-first";
}

/**
 * The automations of one repository that start on a label, in the file's order: `{ index, digest, flow, labels, entry, not }`,
 * `not` why New task does not offer it or null. `triggers` the parsed file's entries, `member` a project's member. One that is
 * off is listed as the file has it (issue #1359), so a page and an ask can say why it is not started.
 */
export function taskAutomationsOf(triggers, member) {
	const m = memberRepo(member);
	if (m === null) return [];
	const all = (Array.isArray(triggers) ? triggers : []).map((entry, index) => ({ entry: asWritten(entry), index, off: isOff(entry) })).filter(({ entry }) => entry?.on?.type === "label" && entry.run?.kind === m.kind);
	// The receiver matches a label against every rule of the forge, whichever repository the event is on, so `shadowed` does
	// too. One that is off stands in no other's way.
	const rules = all.filter(({ off }) => !off);
	return all.filter(({ entry }) => serves(entry, m)).map(({ entry, index, off }) => ({ index, ...(entry.name !== undefined && { name: entry.name }), digest: automationDigest(entry), flow: entry.run.flow ?? null, labels: labelsThatStart(entry.on), entry, not: notStarted(entry, index, rules, off) }));
}

/**
 * The automation a comment on `member`'s issues starts, `{ index, name?, digest, flow, phrase, entry, not }`, or null where its forge has none: the receiver hears one
 * a forge. `not` why Add this to it does not start it, in the words of `TASK_AUTOMATION_NOT`: `off`, `command`, `replicas`.
 */
export function commentAutomationOf(triggers, member) {
	const m = memberRepo(member);
	const index = m === null ? -1 : (Array.isArray(triggers) ? triggers : []).findIndex((entry) => { const e = asWritten(entry); return e?.on?.type === "comment" && e.run?.kind === m.kind; });
	if (index < 0) return null;
	const entry = asWritten(triggers[index]);
	if (!serves(entry, m)) return null;
	const { run } = entry;
	const not = isOff(triggers[index]) ? "off" : run.command !== undefined || typeof run.flow !== "string" ? "command" : Number.isSafeInteger(run.replicas) && run.replicas > 1 ? "replicas" : null;
	return { index, ...(entry.name !== undefined && { name: entry.name }), digest: automationDigest(entry), flow: run.flow ?? null, phrase: entry.on.phrase ?? null, entry, not };
}

// ---- the options of one task ---------------------------------------------------------------------------------------------

/** A job image is named for one task by its pinned name: a digest, or a tag that is not `latest`. */
function pinnedImageProblem(image) {
	const problem = imageRefProblem(image);
	if (problem !== null) return `the image ${problem.reason}`;
	if (/\s/.test(image) || image.length > 255) return "the image must be one image's name";
	const tag = /:([A-Za-z0-9_][A-Za-z0-9._-]{0,127})$/.exec(image.split("@")[0])?.[1];
	if (image.includes("@sha256:") || (tag !== undefined && tag !== "latest")) return null;
	return "an image is named by its pinned name for one task: a tag other than latest, or a digest";
}

/**
 * What a person changed for this one task, `{ options }` with only what they changed, or `{ refusal }`. An option left empty,
 * or set to what the automation already has, is no change.
 */
export function taskOptionsOf(raw, entry) {
	const run = entry?.run ?? {};
	const given = (v) => v !== undefined && v !== null && v !== "";
	const options = {};
	if (given(raw?.flow) && raw.flow !== run.flow) {
		if (typeof raw.flow !== "string" || !isFlowName(raw.flow)) return { refusal: "the skill must be a skill's name: lowercase letters, digits, dash and underscore, at most 64" };
		options.flow = raw.flow;
	}
	if (given(raw?.provider) && !given(raw?.model)) return { refusal: "name the model beside its provider" };
	if (given(raw?.model)) {
		const provider = given(raw.provider) ? raw.provider : run.provider;
		if (modelIdProblem(raw.model) || (given(provider) && providerIdProblem(provider))) return { refusal: "the model must be a model's id, with its provider's id before it" };
		if (!given(provider)) return { refusal: "name the model's provider too: this automation names none" };
		if (provider !== run.provider || raw.model !== run.model) {
			if (run.modelSelection !== undefined) return { refusal: "this automation draws its model from a pool, so one task cannot name another" };
			Object.assign(options, { provider, model: raw.model });
		}
	}
	// Issue #1456: or the word for no turn limit, which a person may ask of one task as of an automation.
	if (isNoLimit(raw?.maxTurns)) {
		if (!isNoLimit(run.maxTurns)) options.maxTurns = raw.maxTurns;
	} else if (given(raw?.maxTurns) && Number(raw.maxTurns) !== run.maxTurns) {
		const n = Number(raw.maxTurns);
		if (!Number.isSafeInteger(n) || n < 1 || n > NEW_TASK_TURNS_MAX) return { refusal: `Turns at most must be a whole number from 1 to ${NEW_TASK_TURNS_MAX}, or none for no turn limit` };
		options.maxTurns = n;
	}
	if (given(raw?.image) && raw.image !== run.image) {
		const problem = typeof raw.image === "string" ? pinnedImageProblem(raw.image) : "the image is not an image's name";
		if (problem !== null) return { refusal: problem };
		options.image = raw.image;
	}
	return { options };
}

/**
 * The automation at `index` of the triggers file's text with one task's options put in, read by the file's own loader, so
 * what the loader refuses of a trigger (a model off its list, a pair that contradicts) is refused of the task too:
 * `{ entry }`, or `{ refusal }`. The file is written nowhere: this is one job's copy of it.
 */
export function automationWith(text, path, index, options) {
	let doc;
	try {
		doc = JSON.parse(text);
		const raw = doc.triggers[index];
		doc.triggers[index] = { ...raw, run: { ...raw.run, ...options } };
		// Issue #1456: an option whose value needs a higher version (no turn limit) is this copy's, not the file's, so the
		// copy says so. The options alone are asked, so a file that says less than its own content needs stays refused.
		const needs = valueNeededVersion(options, TRIGGER_RUN_VALUE_VERSIONS);
		if (needs > (doc.version ?? 1)) doc.version = needs;
		return { entry: asWritten(parseTriggersDocument(JSON.stringify(doc), path).triggers[index]) };
	} catch (error) {
		// The loader's sentence names the trigger's place and ends with the file's path, which is no page's business.
		const said = String(error?.message ?? "").replace(/^trigger row \d+ \(index \d+\): /, "").split(`: ${path}`)[0];
		return { refusal: said === "" || said.length > 300 ? "the automation does not take these options" : said };
	}
}

// ---- the ask, as it is stored --------------------------------------------------------------------------------------------

/** A task's own options, rebuilt: null for anything that is not them. */
function optionsOf(v) {
	if (!isObject(v) || Object.keys(v).some((k) => !OPTION_KEYS.includes(k))) return null;
	if (v.flow !== undefined && !isFlowName(v.flow)) return null;
	if ((v.provider === undefined) !== (v.model === undefined) || (v.model !== undefined && (modelIdProblem(v.model) || providerIdProblem(v.provider)))) return null;
	if (v.maxTurns !== undefined && !isNoLimit(v.maxTurns) && (!Number.isSafeInteger(v.maxTurns) || v.maxTurns < 1 || v.maxTurns > NEW_TASK_TURNS_MAX)) return null;
	if (v.image !== undefined && (typeof v.image !== "string" || pinnedImageProblem(v.image) !== null)) return null;
	return Object.fromEntries(OPTION_KEYS.filter((k) => v[k] !== undefined).map((k) => [k, v[k]]));
}
function automationAsked(v) {
	if (!isObject(v) || !Number.isSafeInteger(v.index) || v.index < 0 || !DIGEST_RE.test(v.digest ?? "") || !isFlowName(v.flow)) return null;
	if (!Array.isArray(v.labels) || v.labels.length === 0 || v.labels.length > 20 || !v.labels.every((l) => typeof l === "string" && LABEL_RE.test(l))) return null;
	// `merge` as the preview said it (`taskMergeOf`), held by the digest beside it. `name` as it was said then (issue #1359).
	return { index: v.index, ...(automationNameProblem(v.name) === null && { name: v.name }), digest: v.digest, flow: v.flow, labels: [...v.labels], ...((v.merge === "job" || v.merge === "gate") && { merge: v.merge }) };
}
/** The comment automation of an ask to add to an issue: it has no label. */
function commentAsked(v) {
	if (!isObject(v) || !Number.isSafeInteger(v.index) || v.index < 0 || !DIGEST_RE.test(v.digest ?? "") || !isFlowName(v.flow)) return null;
	return { index: v.index, ...(automationNameProblem(v.name) === null && { name: v.name }), digest: v.digest, flow: v.flow };
}
/** The shared queue or a named host's, as `hostQueueName` (queue.mjs) spells one: spelled here since the console bundles this. */
const QUEUE_NAME_RE = /^pi-jobs(?:@[A-Za-z0-9][A-Za-z0-9._-]{0,63})?$/;
/** How often a read that lost the ask to a host reads it again: each state is written once, so two are enough. */
const READ_TRIES = 4;
const timeOf = (v) => (typeof v === "string" && Number.isFinite(Date.parse(v)) ? v : null);

/**
 * A stored ask REBUILT from its closed fields, or null for one this release does not read, which nothing acts on. Anyone who
 * can write to Valkey can write one, as they can write a job: what this holds is that a half of one is never acted on as a
 * whole. The words are there until it is settled, and an ask in hand without them is no ask.
 *
 * `v` 2 where the task has pictures (issue #1697): a host of an earlier release would open the issue and start the run without them, and say
 * nothing of it. It reads no such ask, so one that brings them along takes it.
 */
export const NEW_TASK_PICTURES_V = 2;
export function askOf(text) {
	let a;
	try {
		a = JSON.parse(text);
	} catch {
		return null;
	}
	if (!isObject(a) || a.v !== (a.pictures === undefined ? 1 : NEW_TASK_PICTURES_V) || !ASK_ID_RE.test(a.id ?? "") || !NEW_TASK_STATES.includes(a.state) || timeOf(a.at) === null) return null;
	if (!isProjectId(a.project) || memberRepo(a.member) === null || !TOKEN_NAME_RE.test(a.by ?? "") || !DIGEST_RE.test(a.same ?? "")) return null;
	if (!["start", "open", "item", "add"].includes(a.mode)) return null;
	const onItem = a.mode === "item";
	const adds = a.mode === "add";
	if ((onItem || adds) && !REF_RE.test(a.ref ?? "")) return null;
	const automation = a.mode === "start" || onItem ? automationAsked(a.automation) : adds && a.automation !== undefined ? commentAsked(a.automation) : null;
	if (adds && a.automation !== undefined && automation === null) return null;
	const options = a.mode === "start" ? optionsOf(a.options ?? {}) : {};
	if (((a.mode === "start" || onItem) && automation === null) || options === null) return null;
	const settled = NEW_TASK_SETTLED.includes(a.state);
	const pictures = a.pictures === undefined ? null : taskPicturesOf(a.pictures);
	if (a.pictures !== undefined && (pictures === null || settled || onItem)) return null;
	// Issue #1698, It came back: what this task was before, for its own record. An earlier release's host makes the task all the same, whose text says it too.
	const back = a.back === undefined ? null : triedListOf(a.back);
	if (a.back !== undefined && (back === null || settled || onItem || adds)) return null;
	// Issue #1860: the To do it is made from. Nothing waits for it, so one that is none is left out and the task is made all the same, as an earlier release's host makes it.
	const todo = onItem ? null : todoFromOf(a.todo);
	const given = adds && isGivenId(a.given) ? a.given : null;
	if (a.given !== undefined && given === null) return null;
	let words = {};
	if (!settled && !onItem && !(given !== null && a.body === undefined)) {
		const got = makeFieldsOf({ title: adds ? "-" : a.title, body: a.body, member: a.member }, { stored: true });
		if (got.refusal || (adds && got.body === null)) return null;
		words = adds ? { body: got.body } : got;
	}
	if (a.state === "made" && !REF_RE.test(a.ref ?? "")) return null;
	if (["taken", "made"].includes(a.state) && (typeof a.host !== "string" || timeOf(a.takenAt) === null)) return null;
	return {
		v: a.v,
		id: a.id,
		at: a.at,
		by: a.by,
		state: a.state,
		mode: a.mode,
		project: a.project,
		member: a.member,
		same: a.same,
		...(automation !== null && { automation, ...(!adds && { options }) }),
		// Issue #1674: the goal a person picked for it, null for one that needs none. Left out where they left it to what its label and its part say.
		...((a.goal === null || isGoalId(a.goal)) && { goal: a.goal }),
		...words,
		...(pictures !== null && { pictures }),
		...(back !== null && { back }),
		...(todo !== null && { todo }),
		...(given !== null && { given }),
		...(typeof a.host === "string" && a.host.length <= 64 && { host: a.host }),
		...Object.fromEntries(["takenAt", "madeAt", "settledAt"].filter((k) => timeOf(a[k]) !== null).map((k) => [k, a[k]])),
		...(REF_RE.test(a.ref ?? "") && { ref: a.ref }),
		...(typeof a.actor === "string" && a.actor !== "" && a.actor.length <= 128 && { actor: a.actor }),
		// The queue its job goes on, chosen once and before the job is added (new-task-taker.mjs).
		...(typeof a.queue === "string" && QUEUE_NAME_RE.test(a.queue) && { queue: a.queue }),
		...(typeof a.jobId === "string" && JOB_ID_RE.test(a.jobId) && { jobId: a.jobId }),
		...(a.theirs === true && { theirs: true }),
		// Issue #1581: its job goes before the ones that wait. Only the worker asks for that, for the task that fixes main.
		...(a.first === true && { first: true }),
		...((NEW_TASK_WHY.includes(a.why) || (onItem && ITEM_START_WHY.includes(a.why)) || (adds && ITEM_ADD_WHY.includes(a.why))) && { why: a.why }),
		...((onItem || adds) && Number.isSafeInteger(a.until) && { until: a.until }),
		...(Number.isSafeInteger(a.status) && { status: a.status }),
	};
}

/** An ask without the person's words, its pictures and what it came back from: what every end is written as, which any release reads. */
export const wordless = ({ title: _title, body: _body, pictures: _pictures, back: _back, ...rest }) => ({ ...rest, v: 1 });

/**
 * Where an ask stands at `at`, whatever its stored state says: a pending one past its time expired, a taken one past its is
 * not known to have been made, and a settled one past its keep goes (null). Never a word about one that was `made`: only a
 * host can ask the queue whether its job is there.
 */
export function askStands(a, at) {
	if (a.state === "pending" && at - Date.parse(a.at) > NEW_TASK_ASK_MS) return { ...wordless(a), state: "expired", settledAt: iso(at), why: "no-host" };
	if (a.state === "taken" && at - Date.parse(a.takenAt) > NEW_TASK_TAKEN_MS) return { ...wordless(a), state: "unknown", settledAt: iso(at), why: "host-stopped" };
	if (NEW_TASK_SETTLED.includes(a.state) && at - Date.parse(a.settledAt ?? a.at) > NEW_TASK_KEEP_MS) return null;
	return a;
}

/**
 * Add an ask, unless the same words are asked for. KEYS: the asks, the same words' key. ARGV: the ask's id, the ask, how long
 * the asks are kept, the most of them, how long the same words are one task. "ok", "full", "used" for an id taken, or
 * `same:<id>`.
 */
const ADD_SCRIPT = `-- new-task-add
local held = redis.call('GET', KEYS[2])
if held then return 'same:' .. held end
if redis.call('HEXISTS', KEYS[1], ARGV[1]) == 1 then return 'used' end
if redis.call('HLEN', KEYS[1]) >= tonumber(ARGV[4]) then return 'full' end
redis.call('HSET', KEYS[1], ARGV[1], ARGV[2])
redis.call('PEXPIRE', KEYS[1], ARGV[3])
redis.call('SET', KEYS[2], ARGV[1], 'PX', ARGV[5])
return 'ok'`;

/**
 * Change one ask, only while it is as it was read. KEYS: the asks, the same words' key. ARGV: the ask's id, as read, as
 * changed ("" to drop it), how long the asks are kept, 1 to let the same words be asked for again.
 */
const SWAP_SCRIPT = `-- new-task-swap
if redis.call('HGET', KEYS[1], ARGV[1]) ~= ARGV[2] then return 0 end
if ARGV[3] == '' then redis.call('HDEL', KEYS[1], ARGV[1]) else redis.call('HSET', KEYS[1], ARGV[1], ARGV[3]) end
redis.call('PEXPIRE', KEYS[1], ARGV[4])
if ARGV[5] == '1' and redis.call('GET', KEYS[2]) == ARGV[1] then redis.call('DEL', KEYS[2]) end
return 1`;

/**
 * Valkey's own clock, in epoch ms. Every age of an ask is judged by it: the console that keeps one, the host that takes it and
 * the page that says it is over are three machines, and one whose clock is wrong by a minute would end another's ask or take
 * one that is over.
 */
export const valkeyClock = (redis) => async () => {
	const [seconds, micros] = await redis.time();
	const at = Number(seconds) * 1000 + Math.floor(Number(micros) / 1000);
	if (!Number.isSafeInteger(at)) throw Object.assign(new Error("Valkey gave no time"), { code: "no-time" });
	return at;
};

/**
 * The asks over one Valkey client (`hgetall`, `hget`, `eval`, `time`). Throws only where Valkey did not answer.
 *   `now()`        the one clock every age is judged by
 *   `rows()`       every ask as `{ id, raw, ask }`, oldest first, `ask` null for one this release does not read
 *   `read(id)`     one ask as it stands now, or null
 *   `startOf(ref)` the newest ask to start an issue that is there
 *   `givenOf(ref)` the newest ask for each thing that issue was given (issue #1895)
 *   `add(fields)`  `{ outcome: "added", ask }`, `{ outcome: "same", id }` for words already asked for, or `{ outcome: "full" }`
 *   `swap(row, next)`  whether `next` (null to drop it) took the place of the row as it was read
 */
export function makeNewTasks({ redis, now = valkeyClock(redis), newId = () => randomBytes(8).toString("hex"), key = NEW_TASKS_KEY }) {
	async function rows() {
		const hash = (await redis.hgetall(key)) ?? {};
		return Object.entries(hash).map(([id, raw]) => ({ id, raw, ask: askOf(raw) })).sort((a, b) => Date.parse(a.ask?.at ?? "") - Date.parse(b.ask?.at ?? ""));
	}
	async function swap({ id, raw, ask }, next) {
		// An issue may be started again once its ask has ended, whatever it ended in: what works on it says whether it may (issue #1724).
		// And so may a run for a thing it was given (issue #1895): the thing is kept, whatever became of its run.
		const free = next !== null && (NEW_TASK_NOTHING_MADE.includes(next.state) || ((next.mode === "item" || next.given !== undefined) && NEW_TASK_SETTLED.includes(next.state))) ? "1" : "0";
		return Number(await redis.eval(SWAP_SCRIPT, 2, key, newTaskSameKey(ask.same, key), id, raw, next === null ? "" : JSON.stringify(next), String(NEW_TASK_KEEP_MS), free)) === 1;
	}
	/**
	 * Every ask past its time is written as it stands, so one nobody took is nobody's from here on: the console's, before it
	 * keeps another. A host ends only what it serves (new-task-taker.mjs).
	 */
	async function tidy() {
		const at = await now();
		for (const row of await rows()) {
			const next = row.ask === null ? row.ask : askStands(row.ask, at);
			if (next !== row.ask) await swap(row, next);
		}
	}
	return {
		/** Whether the client can hold asks at all: a worker built on one that cannot looks for none. */
		ready: typeof redis?.hgetall === "function",
		key,
		now: async () => now(),
		rows,
		swap,
		tidy,
		/**
		 * One ask as it stands. An end that only the clock gives it is WRITTEN before it is said: a host that read the ask a moment
		 * before would otherwise still take one the page had called over, and make what the person was told was not made.
		 */
		async read(id) {
			if (typeof id !== "string" || !ASK_ID_RE.test(id)) return null;
			for (let tries = 0; tries < READ_TRIES; tries += 1) {
				const raw = await redis.hget(key, id);
				const ask = typeof raw === "string" ? askOf(raw) : null;
				if (ask === null) return null;
				const stands = askStands(ask, await now());
				if (stands === ask || stands === null || (await swap({ id, raw, ask }, stands))) return stands;
			}
			throw Object.assign(new Error("an ask that changes at every read"), { code: "contended" });
		},
		/** The id of the ask that the same words on the same repository are, or null. */
		async sameAs(fields) {
			return (await redis.get(newTaskSameKey(taskDigest(fields), key))) ?? null;
		},
		/** The newest ask to start `ref`, as it stands now, or null (issue #1724). */
		async startOf(ref) {
			const row = (await rows()).findLast((r) => r.ask?.mode === "item" && r.ask.ref === ref);
			return row === undefined ? null : this.read(row.id);
		},
		/** The newest ask for each thing `ref` was given, as they stand now (issue #1895). */
		async givenOf(ref) {
			const newest = new Map((await rows()).filter((r) => r.ask?.given !== undefined && r.ask.ref.toLowerCase() === String(ref).toLowerCase()).map((r) => [r.ask.given, r.id]));
			return (await Promise.all([...newest.values()].map((id) => this.read(id)))).filter((ask) => ask !== null);
		},
		async add(fields) {
			await tidy();
			const ask = { v: fields.pictures === undefined ? 1 : NEW_TASK_PICTURES_V, id: newId(), ...fields, same: taskDigest(fields), at: iso(await now()), state: "pending" };
			const text = JSON.stringify(ask);
			if (askOf(text) === null) throw Object.assign(new Error("an ask that does not read back"), { code: "invalid" });
			const held = await rows();
			if (held.filter((r) => r.ask !== null && !NEW_TASK_SETTLED.includes(r.ask.state)).length >= NEW_TASKS_IN_HAND_MAX) return { outcome: "full" };
			const put = () => redis.eval(ADD_SCRIPT, 2, key, newTaskSameKey(ask.same, key), ask.id, text, String(NEW_TASK_KEEP_MS), String(NEW_TASKS_MAX), String(NEW_TASK_SAME_MS));
			let got = String(await put());
			for (const row of held.filter((r) => r.ask !== null && NEW_TASK_SETTLED.includes(r.ask.state))) {
				if (got !== "full") break;
				await swap(row, null);
				got = String(await put());
			}
			if (got.startsWith("same:")) return { outcome: "same", id: got.slice(5) };
			return got === "ok" ? { outcome: "added", ask } : { outcome: "full" };
		},
	};
}

export { newTaskDeliveryId } from "./new-task-job.mjs";
