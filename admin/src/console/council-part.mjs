/**
 * What a council says of a request, wherever the request is (issue #1240, REQ-PROJECT-COUNCIL): why it came to a person, the
 * Council fold with each member's vote and reason, and the words its own page shares with them. A LEAF: it draws from a record
 * (`INT-COUNCIL-RECORD`) and from the labels its caller may show, and reads no page's data.
 *
 * WHAT A ROLE SEES (REQ-CONSOLE-SECURITY (l)). `labelOf` turns a choice's key into the request's own label, which an operator's
 * page alone holds; without it a key stands as it is. A viewer, and an agent's page, get `councilViewerText`, which names no
 * choice, no member and no reason.
 *
 * A SET OF QUESTIONS (issue #1566) is said question by question: `councilParts` hands each one out as a record of its own, so the words of a single
 * request say it, and a sentence about the whole names a question by its place, as the form that answers it numbers them. `labelOf` then takes the
 * question's key beside the choice's (`labelsOf`).
 */
import { COUNCIL_QUESTION_MAX } from "@edgehero/pi-dispatch/council-bounds";
import { COUNCIL_DECISIONS_MIN, COUNCIL_PERSON, COUNCIL_SETTLES, councilClass } from "@edgehero/pi-dispatch/council-count";
import { commentTriggerOf, councilNoWords, councilRepliers } from "@edgehero/pi-dispatch/council-decide";
import { COUNCIL_KEPT_MS } from "@edgehero/pi-dispatch/council-record";
import { councilParts, labelsOf } from "@edgehero/pi-dispatch/council-set";
import { councilClock, councilOutcomeWords, councilStands, councilStarted } from "../council-view.mjs";
import { capitalised, listed, shortRef } from "../words.mjs";
import { hrefOf } from "./addresses.mjs";
import { html } from "./html.mjs";
import * as ui from "./kit.mjs";
import { count, durText, moneyHtml, plural } from "./panels/common.mjs";

export { labelsOf };
/** The address of one council, and of its project's latest. */
export const councilHref = (project, id = null) => hrefOf("council", { id: project, run: id });
/** Where a project's council is set: its Settings, on that panel (#1242); null for what is no project's id. */
export const councilSettingsHref = (project) => { const href = hrefOf("project", { id: project }); return href === null ? null : `${href}#p-wps-council`; };
/** A request by name, `{ kind, item }`: its issue or pull request, a roadmap's new goals, which are about no item, or the run that asked. */
export const councilRefText = ({ kind, item }) => (item !== null ? shortRef(item) : kind === "roadmap" ? "the roadmap's goals" : "a run's request");

export const codeOf = (text) => html`<span class="code">${text}</span>`;
export const roleOf = (record, member) => record.members[member]?.role ?? `member ${member + 1}`;
export const modelOf = (model) => model.slice(model.indexOf("/") + 1);

/** What a decision model can call a request, as a sentence says it. */
export const CLASS_WORDS = Object.freeze({ convention: "a convention", "how-to": "a how-to", decided: "something already decided", product: "a product decision", security: "security", money: "money", scope: "a question of scope", approval: "an approval", uncovered: "unclear" });
export const classWord = (name) => CLASS_WORDS[name] ?? name;
/** Why a request has no class, by the record's own word (`read.classed`), after "no class: ". */
export const NO_CLASS_WORDS = Object.freeze({
  elsewhere: "it points at something that is not in it: an address, another issue, a commit or a file that says what to do",
  leans: "it asks for whatever its issue asks, or names nothing it would do",
  rules: "it is about what this project's runs and councils go by: their files, notes or settings",
  "item-elsewhere": "its issue points at something that is not in it",
  "item-language": "its issue is not all in English",
  language: "it is not all in English, the one language its members are known to read well",
  long: `its question, or its choices together, are over ${COUNCIL_QUESTION_MAX} characters`,
  images: "it shows a picture, which the members are not given",
  unread: "its issue did not open",
  "as-of-now": "its issue was read as it stood then, since its run was given no text of it",
  changed: "its issue was changed since its run was given it",
  commented: "somebody commented on its issue after pi asked",
  cut: "it, or its issue, was too long to be read whole",
});
export function noClassText(record) {
  if (record.read === null) return councilStarted(record) ? "why is not known" : "its council never started";
  if (record.read.classed !== "whole") return NO_CLASS_WORDS[record.read.classed] ?? "it could not be classed";
  // Whether a decision model was asked is written with the votes: a record without it does not say, and neither does this.
  if (typeof record.asked !== "boolean") return "why is not known: its record does not say whether a decision model was asked";
  return record.asked ? "the decision model left a reading without an answer" : "the project names no decision model its council can ask";
}

/** What a council may take, `5 minutes`; a record that does not say is no reason to write that it has none. */
export const minutesText = (record) => (record.minutes === null ? "minutes not known" : plural(record.minutes, "minute"));

/**
 * `2 of 3 voted, 40s of 5m`, the round named where there are two; the time alone where the count of votes is not known. Its minutes
 * over, it says so, and where it is not known how long it has been at it (`councilStands`), or it votes no more, no time is said.
 */
export function votedText(record, now) {
  const took = councilStands(record, now) === "voting" && councilStarted(record) ? Math.max(0, councilClock(record, now) - record.startedAt) : null;
  const time = took === null ? "" : record.minutes === null ? `, ${durText(took)}` : took > record.minutes * 60_000 ? `, past its ${minutesText(record)}` : `, ${durText(took)} of ${record.minutes}m`;
  const n = record.members.length;
  if (record.voted === null) return `No vote in yet${time}`;
  const round = Math.min(record.rounds, Math.floor(record.voted / n) + 1);
  const said = `${count(record.voted - (round - 1) * n)} of ${count(n)} voted`;
  return `${record.rounds === 2 ? `Round ${round}: ` : ""}${said}${time}`;
}

/**
 * Where a council that is not over stands, by `councilStands`' own word: `[as a tile's title, in a fact, a sentence to anyone]`.
 * Every page that says it says it with these, so that one whose worker is gone, or whose request a person took, votes nowhere.
 */
const STANDS = Object.freeze({
  voting: ["It votes now", "votes now", "The council votes on it now. A person may decide it at any time."],
  waiting: ["It waits for its turn", "has not started", "The council has not started on it yet. A person may decide it at any time."],
  overdue: ["It did not finish in its time", "did not finish in its time, so it went to a person", "The council did not finish in its time, so a person decides this."],
  taken: ["A person took it over", "a person took it over", "A person took this over from the council."],
  decided: ["It was decided while it looked", "it was decided first", "It was decided while the council looked at it."],
});
/** `STANDS` of a record, or null for one that is over or that is no council's: one late for its turn still waits, and one whose times nobody here can read is in the state it says. */
export function councilStandsWords(record, now) {
  const state = councilStands(record, now);
  const [title, fact, viewer] = STANDS[state === "late" ? "waiting" : state === "unclear" ? (record.state === "voting" ? "voting" : "waiting") : state] ?? [];
  return title === undefined ? null : { title, fact, viewer };
}
/** The same in one line: its votes so far while it votes, else the tile's words. */
export function standsText(record, now) {
  const words = councilStandsWords(record, now);
  return words === null ? "Where it stands is not known" : words.fact === "votes now" && Array.isArray(record.members) ? votedText(record, now) : words.title;
}
/** What Decide now does, wherever it stands (the WorkNeedsYou and WorkTaskCalm cards' sentence). */
export const DECIDE_NOW_TEXT = "Decide now stops its job; the votes so far stay as advice.";

/** Why a council that started got no further, after its stop. */
export const STOPPED = Object.freeze({
  time: (record) => (record.minutes === null ? "A model gave no answer in its time." : `A model gave no answer within ${minutesText(record)}.`),
  unanswered: () => "A member gave no vote that could be read.",
  cost: (record) => html`Its votes met its cap of ${moneyHtml(record.capMicros)} halfway.`,
  lost: () => "Its job ended without a word of its votes.",
});
/** Why a council's job was refused before a member was asked, where there is something to do about it. */
export const REFUSED = Object.freeze({
  "council-late": "It waited more than 6 hours for a machine with room, so it was not held.",
  "council-refused": "A member's model is not one its job can ask.",
  "job-image-council-unsupported": "The job image cannot hold a council. Build the image of this release.",
});
/** What was missing for a council to know enough, one clause each (the count's `short`). */
export const SHORT = Object.freeze({
  notes: (record) => `${record.project} has no decision notes`,
  decisions: (record, n) => `${plural(n, "earlier decision")} of the ${COUNCIL_DECISIONS_MIN} it needs`,
  request: () => "the request is too long to be read whole",
  files: (record) => `nothing of ${record.project}'s AGENTS.md or README.md could be read`,
  member: (record) => `${listed(record.members.map((m, i) => (record.votes.some((v) => v.member === i && !v.enough) ? m.role : null)).filter(Boolean))} said it was not enough`,
  reference: () => "a member did not find all that the request leans on",
  language: () => "a member read it in another language than English",
});
export const conditionOf = (record, name) => record.conditions.find((c) => c.name === name) ?? null;
export const shortText = (record) => { const c = conditionOf(record, "context"); return listed((c?.short ?? []).map((word) => SHORT[word](record, c.decisions))); };

/** Why a request ended with no person's choice (`person.ended`). */
export const ENDED = Object.freeze({ expired: "it expired", withdrawn: "it was withdrawn", closed: "its issue or pull request closed", "asked-again": "pi asked it again", answered: "a reply answered it", gone: "its record is gone", council: "a later release's council settled it" });

/** Why a council that decides left one it would have settled to its person (`kept-<word>`, `COUNCIL_KEPT`, issue #1241), one clause each. */
export const KEPT = Object.freeze({
  fleet: () => "not every worker runs a release that takes a council's decision, or which do is not known",
  item: () => "its issue changed, closed, was commented on or did not open",
  request: () => "the request, or the automation it was asked under, changed",
  waits: () => "another job waits or works on its issue",
  ending: () => "how its task ends is a person's to say, or they said it",
  before: () => "a council settled the same there once already",
  "item-full": () => `councils settled ${COUNCIL_SETTLES.item} requests on this issue in 35 days, which is all they may`,
  "day-full": (record) => `${record.project}'s councils settled ${COUNCIL_SETTLES.project} requests in 24 hours, which is all they may`,
  uncapped: () => "the run it would let go on has no dollar cap",
  unstarted: () => "the run it let go on ended before it started",
  restored: () => "Valkey's data was put back, or whether it was could not be told",
  settings: () => "the council's settings in projects.json changed",
  switch: () => "the council no longer decided",
  count: () => "its votes no longer held by the settings as they were then",
  unrecorded: () => "the audit file could not be written",
  moved: () => "something changed in the moment it was written",
  unread: () => "Valkey did not answer",
});
/** That clause for `record`, or null where no council that decides kept it. */
export const keptText = (record) => { const word = /^kept-([a-z-]+)$/.exec(record?.why ?? "")?.[1]; return word === undefined ? null : KEPT[word]?.(record) ?? "a later release kept it, for a reason this one has no words for"; };
/** How a person said no to what a council settled (`person.ended`), after "they". */
export const SAID_NO = Object.freeze({ steered: "steered its run", cancelled: "stopped its run", withdrawn: "took the decision back before its run started", declined: "answered otherwise on the issue", closed: "closed the issue" });
export const saidNoText = (record) => SAID_NO[record.person?.ended] ?? "said no to it";
/**
 * A council's mode in the words every page has for it: the file's, but for one that says `decide`, which decides only while its switch stands (`stands`, council-view.mjs `standingOf`),
 * and where that was not read nobody says which of the two it is.
 */
export const councilModeText = (council, stands) => (council.mode !== "decide" ? `${council.mode} mode` : stands === null || stands === undefined ? "set to decide" : `${stands.mode} mode`);
/** Whether a reply on the item of `council` arrives, off the page's copy of the triggers file, or a run page's one answer from it: its forge has a comment trigger, on or off. Null where that was not read. */
export function replyArrives(view, council) {
  const run = view?.data?.runCouncilReplies;
  if (run === "all" || run === "none") return run === "all";
  const rows = view?.data?.snapshot?.triggers?.triggers;
  const forge = /^([a-z]+):/.exec(council?.request?.item ?? "")?.[1] ?? null;
  // The worker's own rule over the same rows: a local command's listener hears comments of the forge too, and no answer (`runKind`).
  return !Array.isArray(rows) || forge === null ? null : commentTriggerOf(rows.map((row) => ({ on: { type: row?.type }, run: { kind: row?.runKind ?? row?.forge } })), forge) !== null;
}
/**
 * How a person says no to what `council` settled, after the sentence that says it settled it (issue #1241). `state` is its run's: `waits`, `works`, `ended`, or null where nobody
 * read it; `it` is how that page names the run. A reply counts only with the comment phrase and one of the bare answers, so it says both, and only where one arrives.
 */
export function sayNoText(view, council, { it = "its run", state = null } = {}) {
  const reply = replyArrives(view, council);
  const no = councilNoWords(council?.request?.choices, council?.would);
  const by = `reply on the issue by ${councilRepliers(/^([a-z]+):/.exec(council?.request?.item ?? "")?.[1])}, with the comment phrase and ${no === "/choose" ? "another /choose" : no}`;
  const plain = reply ? ' A plain "no" there counts for nothing.' : reply === false ? " No comment trigger hears a reply on the issue." : "";
  if (state === "ended") {
    const late = view?.now - (council?.settled?.at ?? 0) > COUNCIL_KEPT_MS;
    return `Its run has ended, so what it did stands.${reply && !late ? ` A ${by}, still counts against the council, up to 35 days after it settled.${plain}` : ""}`;
  }
  const first = state === "waits" ? `Cancel ${it}` : state === null ? "If its run has not ended, steer or stop it" : `Steer or stop ${it}`;
  return `${first} or close the issue, and it counts against the council.${reply ? ` So does a ${by}.` : ""}${plain}`;
}
/** Whether a council settled it by itself, whatever a person did after. */
export const settledBy = (record) => record?.settled !== null && record?.settled !== undefined;

/** Why a request is on the floor (the count's `why`). */
export const FLOOR = Object.freeze({
  security: "it is about security, which is always a person's",
  money: "it is about money, which is always a person's",
  gate: "its gate is one only a person decides",
  "protected-change": "it is a change to a protected file, which is always a person's",
  "goal-decision": "a goal waits for it, and what a goal waits for is always a person's",
  "task-end": "it is how a task ends, which is always a person's",
  "settled-answer": "a person answered this before, and what a person settled only a person changes",
  "named-choice": "it offers a choice of its own beside approve and decline",
  "over-cap": "it asks for more than its automation may raise",
  "no-choices": "it has no named choices",
  act: "a member reads it as a thing no council may allow, such as access, a secret, a release or a deletion",
});

// ---- a set, question by question ------------------------------------------------------------------------------------------------

/** `question 2` and what `say` says of it, for each question of a set that `pick` takes, the first three: `question 2: ...; question 3: ...`. */
export function eachQuestion(record, say, pick = () => true) {
  const rows = councilParts(record).map((part, i) => [part, i + 1]).filter(([part]) => pick(part));
  return html`${rows.slice(0, 3).map(([part, n], i) => html`${i > 0 ? "; " : null}question ${String(n)}: ${say(part)}`)}${rows.length > 3 ? `; and ${count(rows.length - 3)} more` : null}`;
}
export const isSet = (record) => Array.isArray(record?.questions);
/** What a council chose, or would have: its one choice, or one a question, `1: Per API key; 2: At once`. Null where it chose nothing. */
export function choiceHtml(record, labelOf = null) {
  if (!isSet(record)) return typeof record?.would === "string" ? keyWords(record.would, labelOf) : null;
  const parts = councilParts(record);
  return parts.some((part) => part.would === null) ? null : html`${parts.map((part, i) => html`${i > 0 ? "; " : null}${String(i + 1)}: ${keyWords(part.would, labelOf, part.question)}`)}`;
}
/**
 * What a council said of each question of a set, by the question's key, to stand beside it as a suggestion: how its last votes stand, or why no member voted
 * on it. It picks nothing in the form and is no vote of the person's. Null where there is no such council, it is not over, or a member flagged the set: its
 * text tries to steer whoever reads it, so nothing of what it led to stands beside its questions.
 */
export function councilBeside(record, labelOf = null) {
  if (!isSet(record) || !Array.isArray(record.members) || record.state !== "finished" || record.outcomes.includes("flagged")) return null;
  return Object.fromEntries(councilParts(record).flatMap((part) => (part.votes.length > 0 ? [[part.question, chosenHtml(part, labelOf)]] : part.vote ? [] : [[part.question, `no vote: ${FLOOR[conditionOf(part, "floor")?.why] ?? "no setting lets a council decide it"}`]])));
}
/** What a person did with a set its council looked at, after "a person": which questions they answered otherwise, by their place. */
export function setAnswerText(record) {
  const others = record.questions.flatMap((q, i) => (q.chose?.agreed === false ? [String(i + 1)] : []));
  if (record.person.asks) return "asked pi something back first";
  if (record.person.agreed === true) return "answered every question as it would have";
  if (others.length > 0) return `answered otherwise on question${others.length === 1 ? "" : "s"} ${listed(others)}`;
  return record.person.agreed === false ? "answered in their own words" : "answered it";
}

/** Why a council may not decide it, of a set each question it is true of, by its place. */
export function floorText(record) {
  const word = (part) => FLOOR[conditionOf(part, "floor")?.why] ?? "no setting lets a council decide it";
  const on = (councilParts(record) ?? []).flatMap((part, i) => (conditionOf(part, "floor")?.ok === false ? [`question ${i + 1}: ${word(part)}`] : []));
  return on.length === 0 ? word(record) : on.join("; ");
}

/** What the project's council may decide, against what this request is. */
export function mandateText(record, ok) {
  if (isSet(record)) {
    if (ok === null) return "it never started";
    const here = (part) => part.vote && (conditionOf(part, "mandate")?.ok ?? null) === ok;
    const said = new Set(councilParts(record).filter(here).map((part) => mandateText(part, ok)));
    return ok && said.size === 1 ? `each question it voted on is ${[...said][0]}` : eachQuestion(record, (part) => mandateText(part, ok), here);
  }
  const may = (yes) => `${record.project}'s council ${yes ? "may" : "may not"} decide those`;
  if (ok === null) return "it never started";
  // A roadmap's request is of its own kind, whatever its words read like: the mandate names it or it does not.
  if (record.request.kind === "roadmap") return `a change of the roadmap; ${may(ok)}`;
  if (record.request.kind === "approval" && !record.mandate.gates.includes(record.request.gate)) return html`approvals of ${codeOf(record.request.gate)}; ${may(false)}`;
  if (record.classed === null) return `it has no class, so it is in no mandate: ${noClassText(record)}`;
  const one = councilClass(record.classed);
  if (ok) return record.request.kind === "approval" ? `a raise of a run's limit; ${may(true)}` : `${classWord(one)}; ${may(true)}`;
  if (one === null) return "its three readings are not of one class, so it is in no mandate";
  if (record.mandate.classes.includes(one)) return `${classWord(one)}, but the decision model was less than 0.80 sure of it`;
  return `${classWord(one)}; ${may(false)}`;
}

// ---- what the votes came to, in words --------------------------------------------------------------------------------------------

/** Each member's last vote, in the members' order. */
export const lastVotes = (record) => record.members.map((_, i) => record.votes.filter((v) => v.member === i).at(-1)).filter(Boolean);
/** A member as a sentence names it: "the maintainer", and "the cost member" where its role is the thing it looks at. */
const memberText = (record, i) => { const role = roleOf(record, i); return record.members[i]?.role === undefined || /(?:er|or|ist|ant|ian|lead)$/.test(role) ? `the ${role}` : `the ${role} member`; };
export const membersText = (record, members) => listed(members.map((i) => memberText(record, i)));
/** A choice's key in the reader's words: `labelOf`'s where the caller may show them, else the key itself. */
export const keyWords = (key, labelOf, question = undefined) => (key === COUNCIL_PERSON ? "a person decides" : labelOf?.(key, question) ?? codeOf(key));

/**
 * How the last votes stand, "2 of 3 chose Per API key; the maintainer chose Per account, unsure": the choice most named, counted,
 * then who chose another, who was unsure and who left it to a person. On a tie no side is the council's: each is counted, or, where
 * each choice was named once, each member is named with its own.
 */
export function chosenHtml(record, labelOf = null) {
  if (isSet(record)) return record.votes.length === 0 ? "no vote to compare" : eachQuestion(record, (part) => chosenHtml(part, labelOf), (part) => part.vote);
  const last = lastVotes(record);
  const picked = conditionOf(record, "agree")?.choices ?? [];
  if (last.length === 0) return "no vote to compare";
  if (picked.length === 0) return "every vote leaves it to a person";
  const people = (key) => last.filter((v) => v.choice === key).map((v) => v.member);
  const unsureText = (key) => {
    const [all, unsure] = [people(key), last.filter((v) => v.choice === key && v.sure === "unsure").map((v) => v.member)];
    return unsure.length === 0 ? "" : unsure.length < all.length ? `, ${membersText(record, unsure)} unsure` : all.length === 1 ? ", unsure" : ", all unsure";
  };
  const top = Math.max(...picked.map(([key]) => people(key).length));
  const counted = (key) => people(key).length === top && !(top === 1 && picked.length > 1);
  const said = [...picked.filter(([key]) => counted(key)), ...picked.filter(([key]) => !counted(key))];
  const left = people(COUNCIL_PERSON);
  return html`${said.map(([key], i) => html`${i === 0 ? null : "; "}${counted(key) ? `${count(people(key).length)} of ${count(record.members.length)}` : membersText(record, people(key))} chose ${keyWords(key, labelOf, record.question)}${unsureText(key)}`)}${left.length > 0 ? `; ${membersText(record, left)} left it to a person` : null}`;
}

/** `3 of 3`: how many members' last vote is for `key`. */
const ofAll = (record, key) => isSet(record) ? `${count(record.members.length)} of ${count(record.members.length)} on each` : `${count(lastVotes(record).filter((v) => v.choice === key).length)} of ${count(record.members.length)}`;

/** What a council that advises chose, to stand beside what pi suggests: `Per account, 3 of 3`, the choice in bold. */
export const councilAdvice = (record, labelOf) => html`<b>${choiceHtml(record, labelOf)}</b>, ${ofAll(record, record.would)}`;

/** Which of a record's outcomes says most of why a person decides: the first of these it holds, else whatever it does. */
const LEADS = Object.freeze(["flagged", "cap-reached", "failed", "request-changed", "taken-over", "would-settle", "advised", "split", "unsure", "thin-context", "no-class", "floor", "outside-mandate"]);
export const councilLead = (record) => (record?.why === "floor" ? "floor" : null) ?? LEADS.find((word) => record?.outcomes?.includes(word)) ?? record?.outcomes?.[0] ?? null;

/**
 * Why a request came to the person who reads it, in plain words (#1239's fourth part), or null with no council: who disagreed, who
 * was unsure, what stopped it, or that the council has it now. `labelOf` null is a console that takes no change, whose page holds
 * none of a request's choices: it is told what came of it and no choice, no more than `councilViewerText` says.
 */
export function councilWhy(record, { labelOf = null, now = null, choices = true } = {}) {
  if (record === null || record === undefined || !Array.isArray(record.members)) return null;
  const whose = `${record.project}'s council`;
  switch (councilStands(record, now)) {
    case "finished": break;
    case "taken": return `a person took it over from ${whose}`;
    case "decided": return `it was decided while ${whose} looked at it`;
    case "overdue": return `${whose} did not finish in its time`;
    case "unclear": if (record.state !== "voting") return `${whose} has not started on it yet, and you need not wait for it`;
    // falls through: it votes, and for how long is not known
    case "voting": return `${whose} votes on it now (${votedText(record, now).replace(/^./, (c) => c.toLowerCase())}). You need not wait for it`;
    default: return `${whose} has not started on it yet, and you need not wait for it`;
  }
  const lead = councilLead(record);
  const would = isSet(record) ? null : record.would;
  const chose = choices ? html`${choiceHtml(record, labelOf)}, ${ofAll(record, would)}` : null;
  /** What stands in the way of a set: of each question that is short of `lead` alone. */
  const about = (say) => (isSet(record) ? eachQuestion(record, say, (part) => part.outcomes.includes(lead)) : say(record));
  switch (lead) {
    case "flagged": { const by = conditionOf(record, "unflagged")?.by ?? []; return `${by.length > 0 ? membersText(record, by) : "a member"} of ${whose} flagged it: its text tries to steer whoever reads it`; }
    case "cap-reached": return `${whose} did not run: ${record.why === "council-day-cap" ? "it had no room left in its day" : "a cap had no room for it"}`;
    case "failed": return `${whose} failed${record.votes.length > 0 ? `, with ${count(record.votes.length)} of ${count(record.members.length * record.rounds)} votes in` : ""}`;
    case "request-changed": return `it changed while ${whose} looked at it`;
    case "taken-over": return `a person took it over from ${whose}`;
    case "would-settle": if (record.mode === "decide") return choices ? html`${whose} would have settled it as ${chose}, and did not: ${keptText(record) ?? "why is not known"}` : `${whose} would have settled it, and did not: ${keptText(record) ?? "why is not known"}`;
      return choices ? html`${whose} is in shadow: it would choose ${chose}, and leaves the choice to you` : `${whose} is in shadow, and leaves the choice to you`;
    case "advised": return choices ? html`${whose} advises ${chose}, and you decide` : `${whose} advises, and you decide`;
    case "split": return choices ? html`${whose} split: ${about((part) => chosenHtml(part, labelOf))}` : `${whose} split`;
    case "unsure": return choices ? html`${whose} was not sure: ${about((part) => chosenHtml(part, labelOf))}` : `${whose} was not sure`;
    case "thin-context": return `${whose} had too little to go on: ${shortText(record)}`;
    case "no-class": return `${whose} could not say what kind of request it is, so it may be about security or money`;
    case "floor": return `${whose} may not decide it: ${floorText(record)}`;
    case "outside-mandate": return html`it is outside the council's mandate: ${mandateText(record, false)}`;
    default: return lead === null ? `${whose} looked at it` : `${whose} recorded ${councilOutcomeWords(lead).short}`;
  }
}

/** The same to anyone else, and for an agent's copy, off the outcome's words alone: no choice, no member, no reason. */
const VIEWER_SAYS = Object.freeze({
  flagged: "A member of the council flagged it, so a person decides this.", "cap-reached": "The council did not run, so a person decides this.", failed: "The council failed, so a person decides this.",
  settled: "The council settled this, and its run went on.", "request-changed": "It changed while the council looked at it, so a person decides this.", "taken-over": "A person took this over from the council.", "would-settle": "The council is in shadow, so a person decides this.", advised: "The council advises, and a person decides this.",
  split: "The council split, so a person decides this.", unsure: "The council was not sure, so a person decides this.", "thin-context": "The council had too little to go on, so a person decides this.", "no-class": "The council could not say what kind of request it is, so a person decides this.", floor: "The council may not decide this, so a person does.", "outside-mandate": "The council may not decide this, so a person does.",
});
/** What anyone but an operator reads of a flagged request, where no record is at hand: a roadmap's row, which counts them. */
export const FLAGGED_VIEWER_TEXT = VIEWER_SAYS.flagged;
export function councilViewerText(record, now) {
  const state = councilStands(record ?? null, now);
  // One a later release wrote, or no record at all: it says nothing this build can read.
  if (state === null) return null;
  if (state !== "finished") return councilStandsWords(record, now).viewer;
  if (record.mode === "decide" && councilLead(record) === "would-settle") return "The council would have settled it and something moved first, so a person decides this.";
  return VIEWER_SAYS[councilLead(record)] ?? "The council looked at it, and a person decides this.";
}

/** The same on a task's story, for the person who may answer: what the council came to, and that the request came to them with it. */
export const councilCameText = (record, now) => councilViewerText(record, now)?.replace(/(?:, so a person decides this|, and a person decides this|, so a person does)\.$/, "; it came to you").replace(/\.$/, "") ?? "The council ended";

/** What a council cost, beside what it was held to: "3 members, 2 rounds, 2m 40s, $0.05 of its $0.30 cap". */
export function councilFactHtml(record, now) {
  const who = `${plural(record.members.length, "member")}, ${plural(record.rounds, "round")}`;
  if (record.state !== "finished") return `${who}: ${standsText(record, now).toLowerCase()}`;
  if (record.startedAt === null) return `${councilOutcomeText(record, now).replace(/, so it went to a person$/, "")}: no member was asked, and nothing was spent`;
  return html`${who}, ${durText(Math.max(0, record.endedAt - record.startedAt))}, ${record.costMicros === null ? html`all of its ${moneyHtml(record.capMicros)} cap, since what it spent is not known` : html`${moneyHtml(record.costMicros, { spent: true })} of its ${moneyHtml(record.capMicros)} cap`}`;
}

/** Its outcomes in a few words, for a viewer's facts: "split, a member was unsure, so it went to a person". */
export const councilOutcomeText = (record, now) => (record.outcomes?.includes("settled") ? (record.person ? "settled, and a person said no" : "settled, and its run went on") : record.state !== "finished" ? councilStandsWords(record, now)?.fact ?? "not known" : `${record.outcomes.map((word) => councilOutcomeWords(word).short).join(", ") || "not known"}, so it went to a person`);

/** "2 per API key, 1 per account", "flagged": what stands beside the fold's title. */
function tallyHtml(record, labelOf, now) {
  const lead = councilLead(record);
  if (record.state !== "finished") return councilOutcomeText(record, now).replace(/, so it went to a person$/, "");
  if (choiceHtml(record) !== null) return html`${choiceHtml(record, labelOf)}, ${ofAll(record, record.would)}${record.mode === "shadow" ? ", in shadow" : null}`;
  if (isSet(record)) return councilOutcomeWords(lead ?? "").short;
  const picked = lead === "flagged" ? [] : conditionOf(record, "agree")?.choices ?? [];
  return picked.length === 0 ? councilOutcomeWords(lead ?? "").short : html`${picked.map(([key, n], i) => html`${i > 0 ? ", " : null}${count(n)} ${keyWords(key, labelOf)}`)}`;
}

/**
 * The votes beside a request in full (issue #1706): `{ title, rows, note }`, the title how they stand ("The council voted 2 to 1"), a
 * row each member's last vote with its reason, those with the choice most named marked, `told` whether the title says what came of it, and `note` what a reader has to know where no
 * reason stands. Of a set the votes on each question, by its number. Null where there is no vote to show.
 */
export function councilVotes(record, { reasons = null, labelOf = null } = {}) {
  if (record === null || record === undefined || !Array.isArray(record.members) || record.state !== "finished") return null;
  const parts = councilParts(record);
  const rowsOf = (part, n = null) => {
    const last = lastVotes(part), many = new Map();
    for (const v of last) many.set(v.choice, (many.get(v.choice) ?? 0) + 1);
    const most = Math.max(0, ...many.values());
    return last.map((v) => {
      const why = reasons?.find((r) => r.member === v.member && r.round === v.round && r.question === part.question)?.text ?? "";
      return { on: many.get(v.choice) === most && most > 1 && !v.flagged, role: capitalised(roleOf(record, v.member)), choice: keyWords(v.choice, labelOf, part.question), n, unsure: v.sure === "unsure", flagged: v.flagged === true, why, model: modelOf(record.members[v.member].model) };
    });
  };
  const rows = parts === null ? rowsOf(record) : parts.flatMap((part, i) => rowsOf(part, i + 1));
  if (rows.length === 0) return null;
  const counts = parts !== null ? null : [...rows.reduce((m, r) => m.set(String(r.choice), (m.get(String(r.choice)) ?? 0) + 1), new Map()).values()].sort((a, b) => b - a);
  const whose = `${record.mode === "shadow" ? "The council, in shadow, " : "The council "}`;
  // One that failed, was unsure, had too little to go on or may not decide it came to no count, whatever its members chose: the title says no
  // tally then, and `told` false that why it came to a person stands beside the votes.
  const lead = councilLead(record), told = counts !== null && (["split", "advised"].includes(lead) || (lead === "would-settle" && record.mode !== "decide"));
  return {
    told,
    title: rows.some((r) => r.flagged) ? "A member of the council flagged it" : counts === null || !told ? "What the council chose" : `${whose}voted ${counts.length === 1 ? `${count(counts[0])} to 0` : counts.map((n) => count(n)).join(" to ")}`,
    rows, note: rows.every((r) => r.why === "") ? "Why each chose it is not on this page." : null,
  };
}

/**
 * The Council fold of a request in full (the WorkTaskCalm card, #1239's carry-over): each member's last vote with how sure it was and
 * why, and the way to the council's own page. `reasons` are the private half's, an operator's. Null with no council.
 */
export function councilFold(record, { reasons = null, labelOf = null, now = null } = {}) {
  if (record === null || record === undefined || !Array.isArray(record.members)) return null;
  const parts = councilParts(record);
  const votes = lastVotes(record);
  const why = (v, question) => reasons?.find((r) => r.member === v.member && r.round === v.round && r.question === question)?.text ?? "";
  const link = html`<a class="link" href="${councilHref(record.project, record.id)}">The council's own page</a>`;
  const listOf = (part) => html`<ul class="ny__list">${lastVotes(part).map((v) => html`<li><b>${roleOf(record, v.member)}</b>, ${modelOf(record.members[v.member].model)}: ${keyWords(v.choice, labelOf, part.question)}, ${v.flagged ? "flagged it" : v.sure}.${why(v, part.question) === "" ? null : ` ${why(v, part.question)}`}</li>`)}</ul>`;
  // Of a set each question's votes by themselves, numbered as the form that answers them, and what no member voted on with why.
  const list = votes.length === 0 ? null : parts === null ? listOf(record) : html`${parts.map((part, i) => html`<p class="ny__s"><b>Question ${String(i + 1)}</b>${part.votes.length > 0 ? null : html`: ${part.vote ? "no vote" : `no vote, since ${floorText(part)}`}`}</p>${part.votes.length > 0 ? listOf(part) : null}`)}`;
  const stands = councilStands(record, now);
  const said = stands !== "finished" ? (["voting", "unclear"].includes(stands) && record.state === "voting" ? `${votedText(record, now)}. What each chose shows once the votes are counted.`
    : record.state !== "voting" ? "No member was asked yet." : `${councilStandsWords(record, now)?.title ?? "Where it stands is not known"}. ${stands === "overdue" ? "No vote came of it that this page can show." : "The votes that come in stay as advice."}`)
    : votes.length === 0 ? "No member voted."
      : votes.every((v) => v.round === 2) ? "The votes after round 2, in which each member saw the others' first votes." : "Each member's last vote.";
  // Reasons this page does not hold (their read failed, or their days are over) are never drawn as none given.
  const bare = votes.length > 0 && !(parts ?? [record]).some((part) => lastVotes(part).some((v) => why(v, part.question) !== "")) ? " Why each chose it is not on this page." : "";
  return { sub: html`the council · ${tallyHtml(record, labelOf, now)}`, body: html`${list}<p class="ny__s">${said}${bare} ${link}</p>` };
}

/** Records no reader here can read for good: said as what they are, so a page is not marked as one whose read failed. */
export const unshownText = (n) => `${plural(n, "council")} ${n === 1 ? "is" : "are"} not shown: a newer release wrote ${n === 1 ? "it" : "them"}, or ${n === 1 ? "its record is" : "their records are"} damaged.`;

/** Decide now, wherever a council has a request (`council-take-over`): its preview says what stops and what stays. */
export const decideNowForm = (record) => ui.actForm({ action: "council-take-over", hidden: [["council", record.id]], label: "Decide now", kind: ["sm"], icon: "steer" });
