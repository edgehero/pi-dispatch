/**
 * Dated requests (issue #1126, REQ-DEFERRED-START): a forge request, a CLI fire or a console fire held until a date.
 *
 * A person puts `pi:after:2026-12-01` next to a job label (or writes `<phrase> [<flow>] after <instant>`, or fires a
 * trigger with `--after`), and the request's job waits in the delayed set until that instant, then reads the item again
 * and starts against it as it is then. `run.waitFor`'s `after` is the reviewed file's instant; this is the requester's,
 * per item, bounded by its own horizon (`PI_DEFERRED_START_MAX_MS`, 60 days by default).
 *
 * ONE MODULE, READ BY ALL THREE SERVICES, for `parked.mjs`' reason: the receiver parses the label and the comment, the
 * worker re-parses the label at the date and holds the job, and the console builds the same job from its "Run after"
 * field. Two spellings of "what is a date label" would be two places for one to drift while every test stayed green, and
 * the forge whose copy drifted would be the one that runs a job before its date. A leaf apart from `wait-for.mjs`, whose
 * instant grammar it reuses so a zoned instant means the same thing in the reviewed file and on a label. Pure, fs-free
 * and env-free (the console inlines it).
 *
 * DETECT BROADLY, PARSE STRICTLY. Every label that looks like a date label (`pi`, a separator, `after`, in any case)
 * counts as one, and only the exact `pi:after:<instant>` parses. A near miss (`PI:After:...`, `pi-after-...`, a date with
 * a typo) is therefore an INVALID date label, which the worker refuses with a comment, and never an ignored one:
 * ignoring it would run the job now, the one outcome the person who wrote the label asked not to have.
 */

import { afterHolds, afterMs, parseAfterInstant, waitProfileNames } from "./wait-for.mjs";

/** The default horizon: how far out a dated request may ask to start. Sixty days, the issue's own example bound. */
export const DEFERRED_START_MAX_DEFAULT_MS = 60 * 24 * 3600 * 1000;

/** Where a dated request came from: a label, a comment, the console's "Run after", or `pi-dispatch run --after`. */
export const DEFERRED_START_SOURCES = Object.freeze(["label", "comment", "console", "cli"]);

/** The one prefix that parses. Case-sensitive on purpose: anything else that looks like it is a near miss. */
const DATE_LABEL_PREFIX = "pi:after:";

/** The longest date label that parses: a zoned instant with fractional seconds fits with room to spare. */
export const DATE_LABEL_MAX_LENGTH = 64;

// Anything that reads as a date label to a person: `pi`, a colon, underscore or dash (spaces allowed around it), then
// `after`, in any case. Matched on the trimmed name, so a label Azure trimmed and one a person padded detect alike.
const DATE_LABEL_DETECT = /^pi\s*[:_-]\s*after/i;

// A label quoted back to a person (the console's In line, a log line): only this charset, so a label carries no markup,
// mention, link or control byte into a panel. A date label outside it still holds; it is just not quoted.
const QUOTABLE_LABEL = /^pi:after:[0-9A-Za-z:+.-]{1,40}$/;

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** Whether a label name is a date label, valid or not. */
export function isDateLabel(name) {
	return typeof name === "string" && DATE_LABEL_DETECT.test(name.trim());
}

/**
 * The epoch ms of a dated request's instant, or null: a bare `YYYY-MM-DD` is that day's 00:00 UTC, anything else must be
 * an instant `run.waitFor`'s `after` accepts (a zone required, an impossible date refused rather than rolled forward).
 */
export function deferredInstantMs(text) {
	if (typeof text !== "string") return null;
	const parsed = parseAfterInstant(DATE_ONLY.test(text) ? `${text}T00:00:00Z` : text);
	return parsed.error ? null : parsed.ms;
}

/**
 * A date a person typed for a fired trigger or a re-run (the console's "Run after", `pi-dispatch run --after`), judged
 * as the worker will judge it: `{ at }`, or `{ refusal }` naming why it is not one (`shape`, `past` or `beyond`). `now`
 * and `maxMs` are the caller's clock and the deployment's horizon.
 */
export function requestedAfter(text, { now, maxMs = DEFERRED_START_MAX_DEFAULT_MS } = {}) {
	const at = deferredInstantMs(typeof text === "string" ? text.trim() : text);
	if (at === null) return { refusal: "shape" };
	if (at <= now) return { refusal: "past" };
	if (at - now > maxMs) return { refusal: "beyond" };
	return { at };
}

/** The horizon a deployment's environment sets (`PI_DEFERRED_START_MAX_MS`, a whole number of ms), else the default. */
export function deferredStartMaxOf(env) {
	const raw = env?.PI_DEFERRED_START_MAX_MS;
	const n = typeof raw === "string" && /^[1-9][0-9]{0,15}$/.test(raw.trim()) ? Number(raw.trim()) : null;
	return n !== null && Number.isSafeInteger(n) ? n : DEFERRED_START_MAX_DEFAULT_MS;
}

/** The instant a date label asks for, or null when the label does not parse. */
export function dateLabelMs(name) {
	if (typeof name !== "string" || name.length > DATE_LABEL_MAX_LENGTH || !name.startsWith(DATE_LABEL_PREFIX)) return null;
	return deferredInstantMs(name.slice(DATE_LABEL_PREFIX.length));
}

/** A label's name from a subset's `{ name }` entry or a bare string. */
const nameOf = (label) => typeof label === "string" ? label : label?.name;

/**
 * What an item's labels say about a dated start: null when no label is a date label, `{ at, label? }` for the valid
 * ones, or `{ invalid: true }` when any date label fails to parse. `labels` is a subset's `[{ name }]` list, Azure's tag
 * list of the same shape, or a list or set of names.
 *
 * SEVERAL VALID LABELS: THE LATEST WINS. Never earlier than any label asks, and a date change whose `labeled` event lands
 * before its `unlabeled` event (two labels for a moment) then holds until the new date with nothing to refuse.
 * ANY INVALID LABEL makes the whole answer invalid, even beside a valid one: a person who wrote two dates and mistyped
 * one did not ask for the other.
 * `label` is the winning label as written, only when it is quotable.
 */
export function datedStartOf(labels) {
	const names = Array.isArray(labels) ? labels.map(nameOf) : labels instanceof Set ? [...labels] : [];
	let best = null;
	let seen = false;
	for (const name of names) {
		if (!isDateLabel(name)) continue;
		seen = true;
		const at = dateLabelMs(name);
		if (at === null) return { invalid: true };
		if (best === null || at > best.at) best = { at, name };
	}
	if (!seen) return null;
	return { at: best.at, ...(QUOTABLE_LABEL.test(best.name) ? { label: best.name } : {}) };
}

/** Whether any of `names` (a list of names or `{ name }` entries) is a date label: a removal of one wakes a hold. */
export function hasDateLabel(labels) {
	return Array.isArray(labels) && labels.some((label) => isDateLabel(nameOf(label)));
}

/**
 * The bounds on a label rule's selectors (`on.any`, `on.all`, `on.none`), ONE set for both places that read them: the
 * triggers loader refuses a rule beyond them (`validatePredicate`, worker/src/triggers.mjs), and the worker reads a
 * job's `requires` against the same ones, so a rule the loader admits never makes a dated job invalid. A name is at most
 * 400 characters, the longest label any supported forge allows (Azure DevOps tags; GitHub's and Forgejo's labels are far
 * shorter, GitLab's at most 255), and a list at most 256 names. A name is a non-empty string with no control byte.
 */
export const SELECTOR_NAME_MAX = 400;
export const SELECTOR_NAMES_MAX = 256;
const REQUIRES_KEYS = Object.freeze(["any", "all", "none"]);
// A label name a forge accepts: anything printable. Control bytes are never one, so a list carrying one is malformed.
const CONTROL = /[\u0000-\u001f\u007f]/;

/** Whether `name` is a selector name within the bounds: a non-empty string of at most 400 characters, no control byte. */
export function selectorNameReadable(name) {
	return typeof name === "string" && name !== "" && name.length <= SELECTOR_NAME_MAX && !CONTROL.test(name);
}

/**
 * The firing rule's label selectors, as a dated label job carries them (`deferredStart.requires`), or undefined when the
 * rule has none (a pull request action rule with no label predicate). Copied from the reviewed triggers file, never
 * from a payload: at the date the worker reads the item again and ends the request when its labels no longer match the
 * rule that fired it, which needs the rule's whole predicate and not only the label that happened to open it.
 */
export function requiresOf(predicate) {
	const out = {};
	for (const key of REQUIRES_KEYS) {
		const list = predicate?.[key];
		if (Array.isArray(list) && list.length > 0) out[key] = [...list];
	}
	return Object.keys(out).length > 0 ? out : undefined;
}

/** A job's `requires` as the worker reads it: the normalized lists, or null when it is malformed. */
export function requiresReadable(value) {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
	const keys = Object.keys(value);
	if (keys.length === 0 || keys.some((key) => !REQUIRES_KEYS.includes(key))) return null;
	const out = {};
	for (const key of keys) {
		const list = value[key];
		if (!Array.isArray(list) || list.length === 0 || list.length > SELECTOR_NAMES_MAX) return null;
		if (!list.every(selectorNameReadable)) return null;
		out[key] = [...list];
	}
	return out;
}

/** Whether a label set (`names`, a Set) still matches `requires`: an `any` hit, every `all`, no `none`. */
export function labelsMatchRequires(requires, names) {
	if (requires.any !== undefined && !requires.any.some((name) => names.has(name))) return false;
	if (requires.all !== undefined && !requires.all.every((name) => names.has(name))) return false;
	if (requires.none !== undefined && requires.none.some((name) => names.has(name))) return false;
	return true;
}

/**
 * A label route's `deferredStart` from the item's labels and the firing rule's predicate, or undefined when no label is a
 * date label: the field the receiver carries on the job (`{ at, source: "label", label?, requires? }`, or
 * `{ invalid: true, source: "label" }`).
 */
export function labelDeferredStart(labels, predicate) {
	const dated = datedStartOf(labels);
	if (dated === null) return undefined;
	if (dated.invalid) return { invalid: true, source: "label" };
	const requires = requiresOf(predicate);
	// Beyond the bounds the loader holds every rule to (unreachable from a loaded file): refused here, never carried on.
	if (requires !== undefined && requiresReadable(requires) === null) return { invalid: true, source: "label" };
	return { at: dated.at, source: "label", ...(dated.label !== undefined ? { label: dated.label } : {}), ...(requires !== undefined ? { requires } : {}) };
}

/**
 * THE COMMENT GRAMMAR: `<phrase> after <instant>` or `<phrase> <flow> after <instant>`, the dated request a comment makes,
 * as its `deferredStart`, or undefined when the comment asks for no date.
 *
 * `after` is the first word after the FIRST occurrence of the phrase, or the second (after one word, a flow name),
 * separated by spaces or tabs only, on the same line, in ANY case, and it asks for a date only when the NEXT word starts
 * with a digit. Then the instant is strict: `after 2026-13-01` or `after 3pm` is `{ invalid: true, source: "comment" }`,
 * which the worker refuses with a comment that gives the grammar, since the person asked for a date and running that now
 * is the one wrong answer. Any other `after` is prose, exactly as before dated requests existed: `@pi after this, update
 * the changelog` steers, `@bot After you merge` runs, and "fix this after the release" further down holds nothing; so is
 * a phrase on its own line followed by a paragraph that opens with "After". The flow form takes the same rule:
 * `<phrase> <word> after <digit...>` is a dated request, refused as invalid when `<word>` is not a known flow (a misspelt
 * flow never runs now on the default flow).
 *
 * A comment's date is its own: it never inherits the item's date label. A comment is a request of its own, and its
 * `after` is the only date it asked for.
 */
export function commentDeferredStart(body, phrase, knownFlows) {
	if (typeof body !== "string" || typeof phrase !== "string" || phrase === "") return undefined;
	const at = body.indexOf(phrase);
	if (at < 0) return undefined;
	const words = /^((?:[ \t]+[^\s]+){1,3})/.exec(body.slice(at + phrase.length));
	if (words === null) return undefined;
	const [first, second, third] = words[1].trim().split(/[ \t]+/);
	// `after` in any case, followed by a word that starts with a digit: only then a date request.
	const datedAfter = (word, next) => typeof word === "string" && word.toLowerCase() === "after" && typeof next === "string" && DIGIT_FIRST.test(next);
	let instant;
	if (datedAfter(first, second)) instant = second;
	else if (datedAfter(second, third)) {
		if (!hasFlow(knownFlows, first)) return { invalid: true, source: "comment" };
		instant = third;
	} else return undefined;
	const ms = deferredInstantMs(instant);
	return ms === null ? { invalid: true, source: "comment" } : { at: ms, source: "comment" };
}

const hasFlow = (knownFlows, name) => typeof knownFlows?.has === "function" && knownFlows.has(name);
// What makes `after` a date request: the next word starts with a digit (`2026-12-01`, and `3pm`, which is refused).
const DIGIT_FIRST = /^\d/;

/**
 * The part a dated request adds to its semantic dedup id, before any replica part: `:after:<epoch ms>`, `:after:x` for an
 * invalid date, and nothing for an undated request (so its id is the string it has always been). A dated request then
 * never joins an undated job, a changed date passes the window with a new key, and two deliveries of one date join.
 */
export function deferredStartKeyPart(deferredStart) {
	if (deferredStart === undefined || deferredStart === null) return "";
	return Number.isSafeInteger(deferredStart.at) && deferredStart.invalid !== true ? `:after:${deferredStart.at}` : ":after:x";
}

/** A semantic dedup id without its dated part: the item and flow (and replica) one dated hold is kept per. */
export function withoutDeferredKeyPart(dedupId) {
	return typeof dedupId === "string" ? dedupId.replace(/:after:(?:\d{1,16}|x)(?=:r\d+$|$)/, "") : dedupId;
}

/**
 * A job's `deferredStart` as the worker reads it: `{ at, source, label?, requires? }`, `{ invalid: true, source }`, or
 * null when the job carries none. A value of any other shape reads as invalid (a source this build does not know, an
 * instant that is not a whole number of milliseconds, a `requires` that `requiresReadable` refuses): the job asked to
 * wait, so it is refused rather than run now.
 */
export function deferredStartOf(data) {
	const value = data?.deferredStart;
	if (value === undefined || value === null) return null;
	const source = typeof value === "object" && DEFERRED_START_SOURCES.includes(value.source) ? value.source : null;
	if (source === null || typeof value !== "object" || Array.isArray(value)) return { invalid: true, source: source ?? "label" };
	if (value.invalid === true || !Number.isSafeInteger(value.at) || value.at < 0) return { invalid: true, source };
	// The firing rule's selectors (a label request): present and malformed is invalid, never "no requirement".
	const requires = value.requires === undefined ? undefined : requiresReadable(value.requires);
	if (requires === null) return { invalid: true, source };
	return { at: value.at, source, ...(typeof value.label === "string" && QUOTABLE_LABEL.test(value.label) ? { label: value.label } : {}), ...(requires !== undefined ? { requires } : {}), ...(Number.isSafeInteger(value.read) ? { read: value.read } : {}) };
}

/** How a held dated job's source reads to an operator: `label pi:after:2026-12-01`, `comment`, `console` or `CLI`. */
export function deferredStartSourceText(deferredStart) {
	const source = deferredStart?.source;
	if (source === "label") return typeof deferredStart.label === "string" && QUOTABLE_LABEL.test(deferredStart.label) ? `label ${deferredStart.label}` : "label";
	if (source === "cli") return "CLI";
	return source === "comment" || source === "console" ? source : null;
}

/** Whether a stored source and label are ones a producer writes, for a reader of the hold record. */
export function deferredSourceReadable(source, label) {
	return DEFERRED_START_SOURCES.includes(source) && (label === undefined || label === null || label === "" || QUOTABLE_LABEL.test(label));
}

/**
 * The comment an invalid dated request is refused with. Fixed words that give the grammar, and never the label or the
 * comment's text: what a person typed is not repeated on the item, so nothing they wrote can be made to look like ours.
 */
export const DEFERRED_START_INVALID_COMMENT = "pi-dispatch did not start a job for this request: it asks to start after a date that cannot be read. Write a date label as `pi:after:2026-12-01` (00:00 UTC that day) or `pi:after:2026-12-01T08:00Z` (a time with a zone, `Z` or `+hh:mm`), and only one prefix, `pi:after:`, in lowercase. In a comment, write the date after the word `after`: `<phrase> after 2026-12-01`, or `<phrase> <flow> after 2026-12-01`. Fix or remove the label and ask again.";

/** The comment a dated request past the horizon is refused with: fixed words, the horizon in whole days. */
export function deferredStartBeyondMaxComment(maxMs) {
	const days = Math.max(1, Math.floor((Number.isFinite(maxMs) ? maxMs : DEFERRED_START_MAX_DEFAULT_MS) / (24 * 3600 * 1000)));
	return `pi-dispatch did not start a job for this request: it asks to start more than ${days} days from now, further out than this deployment holds a request. Use a nearer date, or ask again closer to it.`;
}

/** The comment a held request is refused with when its item could not be read for a day at its date. */
export const DEFERRED_START_UNREADABLE_COMMENT = "pi-dispatch did not start the job this item asked to start after a date: once it began reading the item again (at its date, or earlier when a label change woke it), the item could not be read for a day, and a held request only starts against the item as it is then. Ask again once the forge answers.";

/** The notice job's id suffix: the delivery's replica-free job id and this, so a replay of the delivery adds nothing. */
export const DEFERRED_START_WAKE_SUFFIX = "-wake";

/**
 * The wake notice (issue #1126): a removal (or, on Forgejo, any label change) on an item that may hold a dated job. The
 * worker answers it by promoting that item's held dated jobs, which then read the item and end, re-hold or start. A
 * leaf's data, minimal on purpose like the duplicate notice's: where the item is and which delivery said so, never the
 * item's title, body or labels, a flow or any run field, so nothing in it could start a container even if misread.
 * `deferredStartWake` is a row of `JOB_DATA_FIELD_VERSIONS`, so a worker older than this release defers it.
 */
export function deferredStartWakeData({ kind, repo, projectId, azure, target, trigger }) {
	return {
		kind,
		repo,
		...(projectId !== undefined && { projectId }),
		...(azure !== undefined && { azure }),
		target: { type: target?.type, number: target?.number },
		deferredStartWake: { v: 1 },
		trigger: {
			...(trigger?.event !== undefined && { event: trigger.event }),
			...(trigger?.action !== undefined && { action: trigger.action }),
			deliveryId: trigger?.deliveryId,
			...(trigger?.sender?.id !== undefined && { sender: { id: trigger.sender.id } }),
		},
	};
}

/** Whether `data` is a wake notice: any job carrying `deferredStartWake` is one, and is never run. */
export const isDeferredStartWake = (data) => data !== null && typeof data === "object" && data.deferredStartWake !== undefined;

/** Whether a requested date still holds a job at `nowMs`: strictly, since a dated request never starts before its date. */
export function dateHolds(atMs, nowMs) {
	return atMs > nowMs;
}

/**
 * Whether the wait gate would still hold a job with this data if a worker picked it up at `nowMs`: a date nobody read yet that is
 * ahead, its trigger's own `after` ahead, or a check to ask. The gate's own tests of the three (`deferred-gate.mjs`, index.mjs), in
 * one place for whoever changes a held job's wait (issue #1361): a job this says no to starts at its next pickup.
 */
export function waitsForSomething(job, nowMs) {
	const dated = deferredStartOf(job);
	if (dated !== null && dated.invalid !== true && dated.read === undefined && dateHolds(dated.at, nowMs)) return true;
	return afterHolds(afterMs(job), nowMs) || waitProfileNames(job).length > 0;
}
