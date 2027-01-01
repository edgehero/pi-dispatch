/**
 * A To do between asked and reported (issue #1470, REQ-QUESTION-LIFECYCLE "A To do"): the rules of a hold, a report and a
 * priority that the worker, the console and `pi-dispatch chat` must all read alike. The record and its moves are the question
 * store's (`question-record.mjs`); this is what its values mean. Imports only other leaves, so the console's bundle takes it.
 *
 * A DAY IS THAT DAY'S 00:00 UTC, as a dated request's is (`deferred-start.mjs`), wherever one is typed or read: a hold keeps
 * the instant, so a worker and a console in two zones agree on when it is over.
 *
 * NOTHING HERE HAS A CLOCK. A hold ends and a To do becomes urgent because time passed, with no job queued for either and
 * nothing written, so every reader asks with its own `now` (and every test with an injected one).
 *
 * THE REPORT IS THE PERSON'S WORD. pi-dispatch cannot check the act. A reference and a note go to pi and to an operator's read
 * of the record; the comment on the item says who reported and what came of it, and neither of those two.
 */
import { consoleAnswerBy, senderWords, scrubAnswerText } from "./console-answer.mjs";
import { QUESTION_TODO_OPTIONS } from "./question-contract.mjs";
import { egressNameProblem } from "./egress-names.mjs";
import { REQUEST_EGRESS_HOSTS_MAX, REQUEST_PRIORITIES, requestDayValid, requestStepDo } from "./request-contract.mjs";
import { outOfSight } from "./unseen.mjs";

const DAY_MS = 86_400_000;

/** Why a person holds a To do: the thing is ordered and on its way, or they want to be asked again on a day. */
export const TODO_HOLD_KINDS = Object.freeze(["ordered", "remind"]);
/** How far ahead a hold may reach. In resume mode the saved conversation's life ends it sooner (`sessionUntil`). */
export const TODO_HOLD_MAX_MS = 60 * DAY_MS;
/** What came of a To do, as the person says it. "Ordered, not in yet" is none of these: it is a hold. */
export const TODO_WAYS = Object.freeze(["lookup", "self", "another", "leave"]);
/**
 * `done` and `cannot` say what became of the work. The four of `TODO_WAYS` (issue #1745) say that it is no work for a person, and what pi does
 * in its place: look it up on a site, do it itself, do it another way, or leave it out. No page and no comment calls one of them a refusal.
 */
export const TODO_OUTCOMES = Object.freeze(["done", "cannot", ...TODO_WAYS]);
/** Whether an outcome is one of the four that send pi another way. */
export const todoWay = (outcome) => TODO_WAYS.includes(outcome);
/** What every role reads of an outcome: which of the four it was is an operator's, and nobody else reads more than that there was one. */
export const todoPublicOutcome = (outcome) => (todoWay(outcome) ? "way" : outcome);
/**
 * What a person did, after their name: "ada reported it done", "ada let pi look it up itself". `who` is whom it was told, pi or an always-on
 * automation. `outcome` is a report's, or `way` where the reader is told no more (`todoPublicOutcome`).
 */
export function todoSaidText(outcome, who = "pi") {
	return { cannot: "reported it as something that cannot be done", way: "chose another way for it", lookup: `let ${who} look it up itself`, self: `told ${who} to do it itself`, another: `told ${who} to do it another way`, leave: `told ${who} to leave it out` }[outcome] ?? "reported it done";
}
/** The bounds of what a person writes, in characters: an order number, the note or the reason, and a hold's note. */
export const TODO_REFERENCE_MAX = 120;
export const TODO_NOTE_MAX = 2000;
export const TODO_HOLD_NOTE_MAX = 280;
/** How long before the day it is needed by a To do counts as High. */
export const TODO_SOON_MS = DAY_MS;

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const wellFormed = (text) => typeof text.isWellFormed !== "function" || text.isWellFormed();

/** Whether a question (its record, its public shape or a console's view of it) is a To do. */
export const isTodo = (question) => question?.options === QUESTION_TODO_OPTIONS;

/** A calendar day as an instant, that day's 00:00 UTC, or null for anything else. */
export function todoDayMs(day) {
	return requestDayValid(day) ? Date.parse(`${day}T00:00:00Z`) : null;
}

/** An instant's calendar day, `YYYY-MM-DD` in UTC. */
export const todoDayOf = (at) => new Date(at).toISOString().slice(0, 10);

/** Until when one is held, as a terminal's own clock says it (issue #1743): a day, or the time of a day somebody asked for. */
export function todoUntilHere(at) {
	if (at % DAY_MS === 0) return todoDayOf(at);
	const d = new Date(at), two = (n) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/**
 * One text a person wrote for a To do, cleaned as every console answer is and bounded: the text, "" for none, or null where
 * it is no text, is too long, (`line`) does not stay on one line, or holds what its writer cannot have seen: pi reads all of
 * it, so a character nobody sees is refused and never taken out in silence, as in every text a person signs (`outOfSight`).
 */
function todoText(value, max, { line = false } = {}) {
	if (value === undefined || value === null) return "";
	if (typeof value !== "string" || !wellFormed(value)) return null;
	const text = scrubAnswerText(value).trim();
	return text.length > max || (line && text.includes("\n")) || unseenIn(value) !== null ? null : text;
}

/** Why a person cannot have read all of `value`, as `outOfSight` says it, or null. Judged before the scrub, which takes a direction mark out without a word; a line's end and a tab are their keyboard's. */
function unseenIn(value) {
	return typeof value === "string" ? outOfSight(value.replace(/\r\n?/g, "\n").replace(/\t/g, " ")) : null;
}

/** The first text of a report or a hold that holds something nobody sees, `{ field, why }`, or null: a planner's refusal names it. */
export function todoUnseen(texts) {
	for (const [field, value] of Object.entries(texts)) {
		const why = unseenIn(value);
		if (why !== null) return { field, why };
	}
	return null;
}

/**
 * Why a person may not hold a To do so, as the store refuses it, or null: `question-hold-invalid` (no such kind, no such
 * instant, a note past its bound), `question-hold-past`, `question-hold-beyond` (`TODO_HOLD_MAX_MS`), or
 * `question-hold-session`, past `sessionUntil`, when the saved conversation the run goes on from is deleted.
 */
export function todoHoldProblem({ kind, until, note = "", now, sessionUntil = null }) {
	if (!TODO_HOLD_KINDS.includes(kind) || !Number.isSafeInteger(until) || !Number.isSafeInteger(now) || todoText(note, TODO_HOLD_NOTE_MAX, { line: true }) === null) return "question-hold-invalid";
	if (until <= now) return "question-hold-past";
	if (until - now > TODO_HOLD_MAX_MS) return "question-hold-beyond";
	return Number.isSafeInteger(sessionUntil) && until > sessionUntil ? "question-hold-session" : null;
}

/** A hold's note as it is kept, "" for none. Judge it with `todoHoldProblem` first. */
export const todoHoldNote = (note) => todoText(note, TODO_HOLD_NOTE_MAX, { line: true }) ?? "";

/**
 * A report, held to its bounds and cleaned: `{ outcome, reference?, date?, photo?, hosts?, note? }`, or null. `cannot` and `another` need
 * their words, since pi plans again from them; only `done` takes a reference, a date or a photo, and it needs nothing but itself. `photo` is
 * the digest of the one kept beside the To do (issue #1475). `hosts` are the sites pi may look on, with `lookup` alone (issue #1745): said, and
 * not opened, here.
 */
export function normalizeTodoReport(report) {
	if (!isObject(report) || Object.keys(report).some((key) => !["outcome", "reference", "date", "photo", "hosts", "note"].includes(key)) || !TODO_OUTCOMES.includes(report.outcome)) return null;
	const reference = todoText(report.reference, TODO_REFERENCE_MAX, { line: true });
	const note = todoText(report.note, TODO_NOTE_MAX);
	if (reference === null || note === null || (report.date !== undefined && !requestDayValid(report.date)) || (report.photo !== undefined && !/^[a-f0-9]{64}$/.test(report.photo))) return null;
	if (["cannot", "another"].includes(report.outcome) && note === "") return null;
	if (report.outcome !== "done" && (reference !== "" || report.date !== undefined || report.photo !== undefined)) return null;
	if (report.hosts !== undefined && (report.outcome !== "lookup" || !hostsOk(report.hosts))) return null;
	return { outcome: report.outcome, ...(report.hosts !== undefined ? { hosts: [...report.hosts] } : {}), ...(reference !== "" ? { reference } : {}), ...(report.date !== undefined ? { date: report.date } : {}), ...(report.photo !== undefined ? { photo: report.photo } : {}), ...(note !== "" ? { note } : {}) };
}

const hostsOk = (hosts) => Array.isArray(hosts) && hosts.length >= 1 && hosts.length <= REQUEST_EGRESS_HOSTS_MAX && new Set(hosts).size === hosts.length && hosts.every((host) => egressNameProblem(host) === null && host === host.toLowerCase());

/** A step as its readers have it, `{ text, ...its other parts }`, from either form it is kept in (issue #1743). */
export function todoStepOf(step) {
	if (typeof step === "string") return { text: step };
	const { do: text, ...parts } = step;
	return { ...parts, text };
}

/** The words of a step's place (issue #1743), one rule for the console and the terminal: "On your computer, in Terminal", "On github.com", "From your own mail", "At the UPS"; and "On mini2, in Terminal" where it names the machine. */
export function todoWhereText(where) {
	const name = where.name.replace(/^(?:on|at|in|from)\s+(?=\S)/i, "");
	if (where.kind === "computer" && /^[^\s,]+, in \S/.test(name)) return `On ${name}`;
	return `${{ computer: "On your computer, in", page: "On", message: "From" }[where.kind] ?? "At"} ${name}`;
}

/** What each outcome opens with, as pi reads it. A way sends pi on, so it says what to do and not only what a person thought. */
const AGAIN = "Do not ask a person for the same thing again, unless you say in changed what is different now.";
const REPORT_OPENS = Object.freeze({
	done: ["Done."],
	cannot: ["This cannot be done."],
	lookup: ["This is no work for a person: look it up yourself.", AGAIN],
	self: ["This is no work for a person: do it yourself, with what you have.", "If you lack something, ask for that, as a question or an approval, and not for a person's work.", AGAIN],
	another: ["This is no work for a person: do it another way.", AGAIN],
	leave: ["This is not needed: leave it out and go on without it.", "Say where you report your work that it was left out.", AGAIN],
});

/** A report as one line, for a list of what is settled and for whoever reads it back: a closed sentence, with the person's own words after it. */
export function todoWayLine({ outcome, hosts, note }) {
	const says = { cannot: "Cannot be done", lookup: `Look it up yourself${hosts === undefined ? "" : `, on ${hosts.join(", ")}`}`, self: "Do it yourself, and ask only for what you lack", another: "Do it another way", leave: "Leave it out" }[outcome];
	return `${says}${note === undefined ? "" : `: ${note}`}`;
}

/**
 * The report as the run reads it, in place of the comment an answered question has: what came of it, what was sent back, and
 * each step with whether a person ticked it, by what it says to do (issue #1743). `steps` are the To do's and `ticks` the record's (`[{ step }]`, from 1). `photo` (issue
 * #1475) is where the run finds the report's photo, or null where it could not be put there.
 */
export function todoReportText(report, { steps = [], ticks = [], photo = null } = {}) {
	const marks = new Map((Array.isArray(ticks) ? ticks : []).map((tick) => [tick?.step, tick]));
	const done = new Set([...marks].filter(([, tick]) => tick?.skip === undefined).map(([step]) => step));
	// Issue #1872: one step has no box, so that it is done is what the report itself says.
	if (report.outcome === "done" && steps?.length === 1 && !marks.has(1)) done.add(1);
	// Issue #1743: a step a person said is over already, and the steps after it, which nobody had to do then.
	const said = (step, i) => {
		const over = marks.get(i + 1)?.skip;
		return `${i + 1}. [${done.has(i + 1) ? "x" : over === undefined ? " " : "-"}] ${requestStepDo(step)}${over === undefined ? "" : over === i + 1 ? ` (over already, a person said: ${typeof step?.over === "string" ? step.over : "it is over"})` : ` (not needed, since step ${over} was over already)`}`;
	};
	const lines = [...REPORT_OPENS[report.outcome]];
	if (report.hosts !== undefined) lines.push(`Open to you now: ${report.hosts.join(", ")}. It can take 30 seconds to reach this job. Look there first. Where it does not have what you need, say what you read there before you ask a person for it.`);
	if (report.reference !== undefined) lines.push(`Reference: ${report.reference}`);
	if (report.date !== undefined) lines.push(`Date: ${report.date}`);
	if (report.photo !== undefined) lines.push(photo === null ? "Photo: a person added one, and it is no longer kept. Ask for it again where you need it." : `Photo: ${photo}. Open it with the read tool. If you cannot see images, say so and ask in words for what it shows.`);
	if (report.note !== undefined) lines.push(`${{ done: "Note", cannot: "Why", another: "In their words" }[report.outcome] ?? "They add"}: ${report.note}`);
	const list = Array.isArray(steps) ? steps : [];
	if (list.length > 0) lines.push("", `Steps, ${list.filter((_, i) => done.has(i + 1)).length} of ${list.length} ticked:`, ...list.map(said));
	return lines.join("\n");
}

/**
 * What every role may know of a To do, from its record: counts, dates and closed words (REQ-CONSOLE-SECURITY (l)). Never a
 * step, a cost, a note, or whom it is for. `hold` only while the question is open, and only one that stands: a report that came
 * after it, and whose run did not start (`returned`), ends it for every reader. The record keeps that hold for pi, but the person
 * who reported the To do has to hear that it did not go on, so it asks now whatever day it was held until.
 */
export function todoFactsOf(record) {
	if (!isTodo(record)) return null;
	const steps = Array.isArray(record.todo?.steps) ? record.todo.steps.length : 0;
	const hold = record.state === "open" && todoHoldStands(record) ? record.hold : null;
	return {
		steps,
		ticked: Array.isArray(record.ticks) ? record.ticks.length : 0,
		...(typeof record.todo?.neededBy?.date === "string" ? { neededBy: record.todo.neededBy.date } : {}),
		...(hold !== null ? { hold: { kind: hold.kind, until: hold.until, at: hold.at } } : {}),
	};
}

/** Whether a record's hold is one at all: a report that came after the last day somebody gave (`moved`, else the hold itself) ended it. */
export const todoHoldStands = (record) => isObject(record.hold) && !(Number.isSafeInteger(record.returned?.at) && record.returned.at >= (record.hold.moved?.at ?? record.hold.at));

/** A question's hold, from its public shape or a view of it: `{ kind, until, at }`, or null. */
const holdOf = (question) => (isTodo(question) && question.state === "open" && Number.isSafeInteger(question.todo?.hold?.until) ? question.todo.hold : null);

/** The hold a person put on a To do, while its day has not come at `now`; else null. A held one asks nobody. */
export function todoHeld(question, now) {
	const hold = holdOf(question);
	return hold !== null && Number.isFinite(now) && now < hold.until ? hold : null;
}

/** `todoHeld` for a whole record, as the store hands one out: the worker's own readers hold no public shape. */
export const todoRecordHeld = (record, now) => todoHeld({ options: record?.options, state: record?.state, todo: todoFactsOf(record) }, now);

/** The hold whose day has come at `now`, so that its To do asks again ("Did it arrive?"); else null. */
export function todoCameBack(question, now) {
	const hold = holdOf(question);
	return hold !== null && Number.isFinite(now) && now >= hold.until ? hold : null;
}

/**
 * A request's priority at `now`: a To do is High from one day before the day it is needed by, and stays so after it, unless
 * pi called it more urgent itself. Worked out on every read, since a date that nears writes nothing. Any other question, and
 * a To do with no date, keeps the priority it was asked with.
 */
export function todoPriority(question, priority, now) {
	const at = isTodo(question) ? todoDayMs(question.todo?.neededBy) : null;
	if (at === null || !Number.isFinite(now) || now < at - TODO_SOON_MS) return priority;
	const rank = REQUEST_PRIORITIES.indexOf(priority);
	return rank >= 0 && rank < REQUEST_PRIORITIES.indexOf("high") ? priority : "high";
}

/**
 * The comment on the item once a To do was reported: who said what came of it, fixed words beside a console token's name.
 * Not what was reported: the item may be public, and an order number or a note is for pi alone. And no promise of a run: the
 * one that is to go on meets every limit and gate first, and one that is refused puts the To do back (`returned`). Null for a
 * name no console token has.
 */
export function todoTrailComment(by, outcome, forPerson = null) {
	const who = consoleAnswerBy({ by });
	if (who === null || !TODO_OUTCOMES.includes(outcome)) return null;
	const sender = senderWords(who, forPerson);
	// Issue #1745: which way, and which site, is for pi and for operators: the item may be public.
	if (todoWay(outcome)) return `${sender === who ? who : `The${sender.slice(3)}`} chose another way for this To do, from the operator console: pi goes on without a person's work. What they said with it goes to pi and is not shown here.`;
	return `${outcome === "done" ? `Reported done by ${sender}` : `Reported by ${sender} as something that cannot be done`}, from the operator console. What they reported with it goes to pi and is not shown here.`;
}

/** What `pi-dispatch chat` takes for a To do, one line each, as its screen says them. */
export const TODO_COMMANDS = Object.freeze([
	"/tick 1 3 ticks steps, /untick 1 takes a tick back",
	"/over 2 says that it is over already at step 2, so the steps after it are not needed",
	"/ordered 2026-12-20 [note] says that it arrives that day, /remind 2026-12-20 [note] asks again then, /now takes either off",
	"/done [note] tells pi that it is done; lines that start with reference: or date: are sent as those",
	"/cannot why says that it cannot be done",
	"/open parcels.example [for automation, or for everyone] [note] lets pi read a site that was closed to it, and tells it to look there itself",
	"/lookup [note] tells pi to look it up itself, /self [note] to do it itself, /another how to do it another way, /leave [note] to leave it out",
	"/again sends the last report once more, where its run did not start",
]);

/**
 * What a person typed for a To do in the terminal (issue #1470), as the console action it is: `{ action, body }`, or
 * `{ refusal }`. Nothing but a command settles one: plain words are refused, never taken for a note or an answer. `todo` names
 * the question, `{ id, generation }`, and `last` the report whose run did not start, if there is one. The bounds are the action's
 * planner's, judged again there.
 */
export function parseTodoInput(text, { id, generation, last = null }) {
	const at = { questionId: id, generation };
	const said = String(text ?? "").trim();
	const [, name = "", rest = ""] = /^\/([a-z]+)(?:\s+([\s\S]*))?$/.exec(said) ?? [];
	const words = rest.trim();
	if (name === "tick" || name === "untick") {
		const steps = words.split(/[\s,]+/).filter((s) => s !== "");
		if (steps.length === 0 || steps.some((s) => !/^[1-9]$/.test(s))) return { refusal: `/${name} takes the numbers of the steps, such as /${name} 1 3.` };
		return { action: "todo-tick", body: { ...at, steps: steps.map(Number), done: name === "tick" } };
	}
	if (name === "over") return /^[1-9]$/.test(words) ? { action: "todo-tick", body: { ...at, steps: [Number(words)], done: true, over: true } } : { refusal: "/over takes the number of one step, such as /over 2." };
	if (name === "ordered" || name === "remind") {
		const [day = "", ...note] = words.split(/\s+/);
		if (!requestDayValid(day)) return { refusal: `/${name} takes a day written YYYY-MM-DD, such as /${name} 2026-12-20, and a note if you want one.` };
		return { action: "todo-hold", body: { ...at, hold: name, day, ...(note.length > 0 ? { note: note.join(" ") } : {}) } };
	}
	if (name === "again") {
		if (words !== "") return { refusal: "/again takes nothing: it sends the last report as it was." };
		if (last === null || !TODO_OUTCOMES.includes(last.outcome)) return { refusal: "There is no report to send again: /done or /cannot reports it." };
		if (last.hosts !== undefined) return { refusal: "That answer opened a site too, so /open sends it again: the site is looked at once more first." };
		return { action: "todo-report", body: { ...at, ...Object.fromEntries(["outcome", "reference", "date", "note", "photo"].filter((key) => last[key] !== undefined).map((key) => [key, last[key]])) } };
	}
	if (name === "now") return words === "" ? { action: "todo-release", body: at } : { refusal: "/now takes nothing: it makes a held To do ask again." };
	if (name === "cannot") return words === "" ? { refusal: "/cannot takes why it cannot be done: pi plans again from your words." } : { action: "todo-report", body: { ...at, outcome: "cannot", note: words } };
	if (name === "open") {
		// Issue #1745: the page's own act, which looks at the site again and names what opens, for whom, before anything is sent.
		const [, site, whom, note] = /^(\S+)(?:\s+for\s+(automation|project|everyone)(?=\s|$))?\s*([\s\S]*)$/.exec(words) ?? [];
		if (site === undefined) return { refusal: "/open takes one site by its name, such as /open parcels.example. It opens for the project of this task, unless you say for automation or for everyone." };
		return { action: "todo-site", body: { ...at, site, ...(whom === undefined ? {} : { level: whom }), ...(note === "" ? {} : { note }) } };
	}
	if (name === "another" && words === "") return { refusal: "/another takes how pi is to do it, in your words." };
	if (todoWay(name)) return { action: "todo-report", body: { ...at, outcome: name, ...(words === "" ? {} : { note: words }) } };
	if (name === "done") {
		const report = {};
		const note = [];
		for (const line of words.split("\n")) {
			const [, field, value] = /^\s*(reference|date)\s*:\s*(.+?)\s*$/i.exec(line) ?? [];
			const key = field?.toLowerCase();
			if (key === undefined || report[key] !== undefined) note.push(line);
			else report[key] = value;
		}
		const left = note.join("\n").trim();
		return { action: "todo-report", body: { ...at, outcome: "done", ...report, ...(left !== "" ? { note: left } : {}) } };
	}
	return { refusal: "A To do is reported with a command: /tick, /over, /ordered, /remind, /done, /cannot, /open, /lookup, /self, /another, /leave or /again." };
}
