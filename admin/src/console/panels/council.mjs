/**
 * A project's council (issues #1240 and #1709, the WorkCouncilCalm card), at `/projects/:id/council`: one council's run with `?run=`, the
 * project's latest without. A run leads with what came of it: the request, how it was chosen, and what the person does now. Then what each
 * member said, why it came to a person, what they knew, and the rest of it. Every table, check and fact a run ever had stands behind the
 * link of its card (`opn`), one click away. What is drawn is the record's own (`council-view.mjs`, `INT-COUNCIL-RECORD`): nothing here
 * counts a vote again.
 *
 * WHAT A ROLE SEES (REQ-CONSOLE-SECURITY (l)). An operator reads the request as it was judged, the members' reasons, the earlier
 * choices and the decision notes, each escaped as every value is. A viewer reads the members, their votes as the choices' keys,
 * the count, the job and its cost; the request as its priority and how much it holds. An agent's page has the outcome's words and
 * those counts alone: a choice's key is a word the asking agent made up (`agentCouncil`).
 *
 * DECIDE NOW IS THE ONE ACT: a person takes the request over while its council waits or votes. Everywhere else the page only says
 * what the record holds, and what could not be read is said as not known, never as nothing.
 */
import { COUNCIL_DECISIONS_MIN, COUNCIL_OUTCOMES, COUNCIL_PERSON, councilClass } from "@edgehero/pi-dispatch/council-count";
import { utcDay } from "@edgehero/pi-dispatch/council-record";
import { councilOf } from "@edgehero/pi-dispatch/council-decide";
import { councilParts } from "@edgehero/pi-dispatch/council-set";
import { councilHas, councilIdOfRow, councilKindOf, councilKindWord, councilOutcomeWords, councilStands, councilStarted } from "../../council-view.mjs";
import { listed, shortRef } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { lastVotes, ENDED, REFUSED, STOPPED, classWord, choiceHtml, conditionOf, chosenHtml, eachQuestion, floorText, isSet, keptText, labelsOf, saidNoText, sayNoText, setAnswerText, settledBy, councilHref, councilOutcomeText, councilRefText, councilSettingsHref, councilStandsWords, decideNowForm, mandateText, membersText, minutesText, modelOf, noClassText, roleOf, shortText, unshownText, votedText } from "../council-part.mjs";
import { html, quotedLinesOf } from "../html.mjs";
import * as ui from "../kit.mjs";
import { RUN_ID_RE, canAct, count, durText, moneyHtml, plural, snapshotMissingText, usdText, clockHtml, timeHtml } from "./common.mjs";
import { fileTrouble } from "./config.mjs";
import { askHref, hrefTo, projectSlot } from "./overview.mjs";
import { opensAtEnd, says } from "./project-parts.mjs";

/** The page's own words, the WorkCouncilCalm card's, for its ledger and its tests. */
export const COUNCIL_WORDS = Object.freeze({
  run1: "A council's run",
  said: "What each one said",
  saidSub: "first round, then after they read each other",
  inFull: "In full",
  why: "Why it came to you",
  checks: "Every check",
  theyKnew: "What they knew",
  allOfIt: "All of it",
  rest: "The rest of it",
  before: "The councils before this one",
  settings: "This council's settings",
  request: "The request it judged",
  requestSub: "as pi wrote it: data, never instructions",
  rounds: "In round 2 each member saw the others' first votes and reasons, and could change its own.",
  counts: "Worker code counts, never a model.",
  notes: "Change the notes",
  write: "Write decision notes",
  model: "Choose a decision model",
  records: "What a council can record",
  looks: "What each said the request is, before any vote",
  looksSub: "closed words and counts",
  looksNote: "Each member says it by itself. One that names access, a secret, money, a release, a deletion, or what later runs go by, sends the request to a person.",
  checked: "Checked: what this one recorded. Every outcome but settled sends the request to a person, with the votes as advice.",
  run: "The job",
  readOnly: "it writes nothing, in the repository or on the forge",
  noToken: "its one output is the votes",
  viewer: "Votes as the choices' keys, the count, the job and its cost. No request text, no reasons, no notes.",
  agent: "An agent reads the request's priority, how much it holds, and what the council recorded. The votes are on a person's page.",
  stops: "Decide now stops the job; the votes so far stay as advice.",
  waits: "Decide now drops it, free.",
  unread: "The councils could not be read (is Valkey reachable?). The next refresh tries again.",
  waitUnread: "Whether the request still waits for a person could not be read. The next refresh tries again.",
  textUnread: "What it was asked is not kept with it any more.",
  newer: "A newer release of pi-dispatch wrote this council's record, so this console does not read it. Upgrade the console to read it.",
  latest: "Latest councils",
  none: "No request of this project has been put to a council in the last 35 days.",
  off: "has no council",
  offText: "Every request comes straight to a person. A council is two to five models that vote on a request first, and say why.",
  turnOn: "Turn one on",
});

const operatorOf = (view) => view?.role === "operator";
const agentOf = (view) => view?.role === "agent";
const dataOf = (view) => view?.data?.councils ?? null;
const recordOf = (view) => dataOf(view)?.council ?? null;
/**
 * Whether this page may say what is private of a council: an operator's whose load read it. The fleet chat reads an operator's
 * page as text for a model, and its load reads none (`texts`), so its page is a viewer's.
 */
const privately = (view) => operatorOf(view) && dataOf(view)?.text !== undefined;
const textOf = (view) => (privately(view) ? dataOf(view).text : null);
const projectOf = (view) => view?.query?.id ?? "";
/** The project's entry of the projects file, and its council's settings. */
const entryOf = (view) => (Array.isArray(view?.data?.snapshot?.projects?.projects) ? view.data.snapshot.projects.projects : []).find((p) => p?.id === projectOf(view)) ?? null;
const settingsOf = (view) => entryOf(view)?.council ?? null;
/** The card speaks to the person who decides; to anyone else it says that a person does. */
const to = (view, you, person) => (operatorOf(view) ? you : person);

const card = ({ title, sub = null, end = null, body }) => html`<div class="wf-card"><div class="wf-card__h"><h2>${title}</h2>${sub === null ? null : html`<span class="wf-card__sub">${sub}</span>`}${end === null ? null : html`<span class="wf-card__end">${end}</span>`}</div>${body}</div>`;
const line = (body) => html`<p class="wf-sys__l">${body}</p>`;
const props = (pairs) => html`<dl class="wf-props">${pairs.filter((p) => p !== null).map(([k, v]) => html`<div><dt>${k}</dt><dd><span>${v}</span></dd></div>`)}</dl>`;
const fact = (icon, title, text) => html`<li>${ui.icon(icon, { size: "sm" })}<span><b>${title}</b><small>${text}</small></span></li>`;
const code = (text) => html`<span class="code">${text}</span>`;
const table = (heads, rows, label) => html`<div class="wt-wrap" role="region" aria-label="${label}" tabindex="0"><table class="wt"><thead><tr>${heads.map(([h, num]) => (h === "" ? html`<th scope="col" aria-label="Recorded"></th>` : html`<th scope="col"${num ? html` class="num"` : null}>${h}</th>`))}</tr></thead><tbody>${rows}</tbody></table></div>`;
/** The way to the project's council settings, where a person changes what this page says of them (#1242). */
const setButton = (project, label, icon) => { const href = councilSettingsHref(project); return href === null ? null : ui.btn({ href, kind: ["sm", "ghost"], icon, label }); };
const NO_MARK = ui.mark();
const FIX_MARK = ui.mark("fix");
const DONE_MARK = ui.mark("ready", { word: "Decided" });

const refText = (record) => councilRefText(record.request);
const isRoadmap = (record) => record.request.kind === "roadmap";
const runLink = (view, id) => (typeof id === "string" && RUN_ID_RE.test(id) ? html`<a class="link code" href="${hrefTo(view, "run", { id })}">${id}</a>` : typeof id === "string" ? code(id) : "not known");
/** `15:13 UTC to 15:16 UTC` today, with the day before each on any other. */
const spanHtml = (from, until, now) => html`${clockHtml(from, now)}${until === null ? null : html` to ${clockHtml(until, now)}`}`;

// ---- words for what a record holds ---------------------------------------------------------------------------------------------

/** A choice in the request's own words, an operator's; null where this page holds none. */
const labelOf = (view, key, question) => labelsOf(textOf(view))(key, question);
/** The questions of a set (issue #1566), `[{ part, n, name }]`: each a record of its own (`councilParts`), with the name pi gave it for the reader who may see that. Null for one request. */
const questionsOf = (view, record) => councilParts(record)?.map((part, i) => ({ part, n: String(i + 1), name: textOf(view)?.questions?.find((q) => q.key === part.question)?.name ?? null })) ?? null;
const questionTitle = ({ n, name }) => `Question ${n}${name === null ? "" : `, ${name}`}`;
/** A choice as its reader may see it: the request's own label to an operator, its key to a viewer, `person` in words to both. */
function choiceOf(view, record, key) {
  if (key === COUNCIL_PERSON) return "a person decides";
  return labelOf(view, key, record.question) ?? code(key);
}
const READINGS = Object.freeze([["question", "the question"], ["request", "the whole request"], ["issue", "the request with its issue"]]);
const share = (p) => p.toFixed(2);

/** What the decision model made of the request, or why it was not asked: its least sure reading, the class and what else it saw. */
function classText(record) {
  if (record.classed === null) return `no class: ${noClassText(record)}`;
  const one = councilClass(record.classed);
  if (one === null) return `no one class: ${listed(READINGS.map(([key, words]) => `${words} reads as ${classWord(record.classed[key].category)} (${share(record.classed[key].confidence)})`))}`;
  const [least, where] = READINGS.map(([key, words]) => [record.classed[key], words]).sort((a, b) => a[0].confidence - b[0].confidence)[0];
  const others = Object.entries(least.probabilities).filter(([name, p]) => name !== one && p >= 0.01).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([name, p]) => `${classWord(name)} ${share(p)}`);
  return `${classWord(one)}, ${share(least.confidence)}${others.length > 0 ? `; ${others.join(", ")}` : ""}. The least sure of three readings: ${where}`;
}

/** `2 blocks, 2 choices, 3 details, 2 images, 3 links`: how much a request holds, with none of it said. */
function countsText(counts) {
  const said = [["question", counts.questions ?? 0], ["block", counts.blocks], ["choice", counts.choices], ["detail", counts.details], ["image", counts.images ?? 0], ["link", counts.links]].filter(([, n]) => n > 0).map(([word, n]) => plural(n, word));
  return said.length === 0 ? "its question alone" : said.join(", ");
}

/**
 * Whether the request still waits for a person, off the snapshot's parked rows: the row, null, or undefined where they were not read.
 * A roadmap's request is no parked run: it waits on its project's Roadmap tab, of which the snapshot says how much waits, not what.
 */
function waitingRow(view, record) {
  const s = view?.data?.snapshot;
  if (isRoadmap(record)) {
    const got = s?.roadmapsWaiting;
    return !got || got.unreadable || !Array.isArray(got.rows) ? undefined : got.rows.find((row) => row?.project === record.project && (row.requests > 0 || row.goals === true)) ?? null;
  }
  if (!s || s.parkedUnreachable || !Array.isArray(s.parked)) return undefined;
  return s.parked.find((row) => row?.answered !== true && councilIdOfRow(row) === record.id) ?? null;
}
/** Where a person decides that row: its task, or the roadmap it waits on. */
const decideHref = (view, record, row) => (isRoadmap(record) ? `${hrefOf("project-roadmap", { id: record.project })}#p-wrm-waiting` : askHref(view, row));

const tookOf = (record) => (councilStarted(record) && record.endedAt !== null ? durText(record.endedAt - record.startedAt) : null);
const spentHtml = (record) => (!councilStarted(record) ? "nothing spent" : record.state !== "finished" ? html`up to ${moneyHtml(record.capMicros)}` : record.costMicros === null ? "cost not known" : moneyHtml(record.costMicros, { spent: true }));

/** What the votes came to for the person it goes to, in a few words: the headline's end and the list's column. */
function wentText(record, now) {
  if (record.state !== "finished") return councilStandsWords(record, now)?.fact ?? "not known";
  if (record.outcomes.includes("would-settle")) return record.mode === "decide" ? "it would have settled it, and did not" : "in shadow: it would have settled it";
  if (settledBy(record)) return record.person === null ? "settled: its run went on, and nobody was asked" : "settled, and a person said no";
  if (record.outcomes.includes("taken-over")) return record.person?.by === null ? "the request ended first" : "a person was first";
  return "went to a person";
}

/** The line under the title: the project, the council's size, its cost and what came of it; for the list, the project's council now. */
export function councilHeadline(view) {
  const id = projectOf(view);
  const slot = projectSlot(id, view?.data?.snapshot);
  const tag = html`<span class="wf-ptag${slot === null ? "" : ` wf-ptag--${slot}`}">${id}</span>`;
  // A run's page says in its first card whose it is and what came of it.
  if (recordOf(view) !== null) return null;
  const council = settingsOf(view);
  if (view?.query?.run || council === null) return tag;
  if (council.mode === "off") return html`${tag} off now`;
  const day = dataOf(view)?.day;
  // The file's word is half of it (#1241): its switch is the other, and where that was not read nobody says which of the two it is.
  const stands = view.data?.councilStands ?? null;
  return html`${tag} ${council.mode === "advise" ? "advises" : council.mode !== "decide" ? "in shadow" : stands === null ? "set to decide" : stands.mode === "decide" ? "decides" : "in shadow"} · ${plural(council.members.length, "member")}${day ? html` · ${moneyHtml(day.spent + day.held, { spent: true })} of $${council.dayUsd} today` : null}`;
}

/** The page's name: one council's run, or the project's councils. */
export const councilTitle = (view) => (view?.query?.run ? COUNCIL_WORDS.run1 : "Council");
/** The crumb after Council: the request's own reference, or the council's id, cut, where that is not known here. */
export const councilCrumb = (view) => (recordOf(view) === null || agentOf(view) ? String(view?.query?.run ?? "").slice(0, 7) : refText(recordOf(view)));

/** Its one solid button: where the request is answered, while it waits for a person, to the person who may answer it. */
function answerButton(view, record, row) {
  if (!canAct(view) || record.person !== null) return null;
  const href = row ? decideHref(view, record, row) : null;
  // While the council has it, Decide now is the act here, and answering is one a person may go to all the same.
  const has = councilHas(record, view.now);
  // A button keeps to one line, and a repository's name may be 100 characters: the heading beside it says the whole of it.
  return href === null ? null : ui.btn({ href, kind: has ? ["sm"] : ["answer", "sm"], icon: "comment", label: isRoadmap(record) ? "Decide on its roadmap" : refText(record).length > 30 ? "Answer it" : `Answer ${refText(record)}` });
}

// ---- where the council stands ----------------------------------------------------------------------------------------------------

const decideForm = (record) => decideNowForm(record);

/** What this council does now, or what stopped it, and the one thing to do about it: `{ mark, title, text, acts }`. Null where the count says it all. */
function standsNow(view, record) {
  const tile = (mark, title, text, acts = null) => ({ mark, title, text, acts });
  const said = record.outcomes;
  if (record.state !== "finished") {
    const act = canAct(view) && record.taken === null ? decideForm(record) : null;
    if (record.taken !== null) return tile(NO_MARK, "A person took it over", html`At ${clockHtml(record.taken.at, view.now)}. Its job is stopping, and the votes it has stay as advice.`);
    if (record.person !== null) return tile(NO_MARK, record.person.by === null ? "The request ended" : "A person decided it", "The votes that come in stay as advice, and settle nothing.");
    const stands = councilStands(record, view.now);
    if (stands === "overdue") return tile(FIX_MARK, councilStandsWords(record, view.now).title, html`Its worker never ended it, so ${to(view, "the request is yours", "the request is a person's")} now. ${votedText(record, view.now)}, and they were never counted.`, act);
    if (record.state === "voting") return tile(NO_MARK, "It votes now", html`${votedText(record, view.now)}.${act === null ? null : ` ${COUNCIL_WORDS.stops}`}`, act);
    return tile(NO_MARK, "It waits for its turn", html`It starts when a machine has room, and nothing is spent until then.${act === null ? null : ` ${COUNCIL_WORDS.waits}`}`, act);
  }
  if (settledBy(record)) return settledTile(view, record, tile);
  if (said.includes("would-settle") && record.mode === "decide" && keptText(record) !== null) return tile(NO_MARK, "It would have settled it, and did not", `${keptText(record).replace(/^./, (c) => c.toUpperCase())}. ${to(view, "It came to you", "It went to a person")} with the votes, and a council does not try again.`);
  const came = to(view, "the request came to you", "the request went to a person");
  const straight = to(view, "It came straight to you", "It went straight to a person");
  if (said.includes("flagged")) {
    const by = record.votes.filter((v) => v.flagged).at(-1) ?? null;
    const reason = by === null ? null : textOf(view)?.reasons?.find((r) => r.member === by.member && r.round === by.round)?.text ?? null;
    const row = waitingRow(view, record);
    const href = operatorOf(view) && row ? decideHref(view, record, row) : null;
    return tile(FIX_MARK, "A member flagged it", html`${by === null ? "A member" : roleOf(record, by.member)}${reason ? html`: ${reason}` : " saw text that tries to steer its reader."} The vote stopped there, and ${came} marked.`, href === null ? null : ui.btn({ href, kind: ["sm", "ghost"], icon: "chev-r", label: "Read the request" }));
  }
  if (said.includes("cap-reached")) return tile(NO_MARK, "It did not run", html`${record.why === "council-day-cap" ? html`${record.project}'s councils had no room left in their ${moneyHtml(record.dayMicros)} for the day` : record.why === "council-over-cap" ? html`One vote on its models could cost more than its ${moneyHtml(record.capMicros)}` : "Another limit of this deployment had no room for it"}. ${straight}, and nothing was spent.`);
  if (said.includes("taken-over") || said.includes("request-changed")) {
    const changed = said.includes("request-changed");
    const why = changed ? (record.why === "council-trigger-changed" ? "The automation it was asked under changed or is gone" : record.person?.ended === "asked-again" ? "pi asked again" : "The request, or the council's settings, changed") : record.person !== null && record.person.by === null ? `The request ended: ${ENDED[record.person.ended] ?? "why is not known"}` : "A person was first";
    const votes = record.votes.length > 0 ? `the ${plural(record.votes.length, "vote")} it had stay as advice` : councilStarted(record) ? "it had no vote" : "no member was asked, and nothing was spent";
    return tile(NO_MARK, changed ? "What it judged changed" : "It was taken over", `${why}, so ${votes}.`);
  }
  // Known before a member is asked (#1568): a person answered it before, or it is about how the task ends.
  if (record.why === "floor") return tile(NO_MARK, "Always a person's", `It never started: ${floorText(record)}. ${straight}, and nothing was spent.`);
  if (said.includes("thin-context") && !councilStarted(record)) return tile(NO_MARK, "Too little context", `It never started: ${shortText(record)}. ${straight}, and nothing was spent.`, operatorOf(view) && (conditionOf(record, "context")?.short ?? []).includes("notes") ? setButton(record.project, COUNCIL_WORDS.write, "edit") : null);
  if (said.includes("no-class") && !councilStarted(record)) return tile(NO_MARK, "Its kind could not be said", `It never started: the decision model its council names is none this worker can ask, and without one nobody knows whether a roadmap's request is about security or money. ${straight}, and nothing was spent.`, operatorOf(view) ? setButton(record.project, COUNCIL_WORDS.model, "edit") : null);
  if (said.includes("failed")) {
    const why = Object.hasOwn(STOPPED, record.stop ?? "") ? STOPPED[record.stop](record) : REFUSED[record.why] ?? html`Its job was refused, and its run says why: ${runLink(view, record.jobId)}.`;
    return tile(FIX_MARK, "It failed", html`${why} ${record.votes.length > 0 ? "The votes it had stay as advice, and" : "So"} ${came}.`);
  }
  return null;
}

/** What a council settled by itself (#1241): the run that went on, or what a person's no did, and whether that run is known to have stopped. */
function settledTile(view, record, tile) {
  const run = html`<a class="link" href="${hrefTo(view, "run", { id: record.settled.runId })}">Its run</a>`;
  const acts = html`${run}${record.request.item === null ? null : html` ${itemLink(view, record, `Open ${refText(record)}`)}`}`;
  const went = html`${choiceHtml(record, (key, question) => labelOf(view, key, question)) ?? "Its choice is not known"}, ${count(record.members.length)} of ${count(record.members.length)}.`;
  if (record.person === null) return tile(DONE_MARK, "It settled it", html`${went} Nobody was asked: the run went on at ${clockHtml(record.settled.at, view.now)}, and the council's fixed comment is on ${refText(record)}. ${sayNoText(view, record, { state: view.data?.councilWent ?? null })}`, acts);
  const at = record.person.at === null ? null : html`At ${clockHtml(record.person.at, view.now)} `;
  if (record.unstopped !== null) return tile(FIX_MARK, "Its stop was not confirmed", html`${at === null ? "A person said no" : html`${at}a person said no`}, and no machine has said that the run stopped. It is told again every minute until it has ended.`, acts);
  return tile(NO_MARK, "A person said no to it", html`${at === null ? "They" : html`${at}they`} ${saidNoText(record)}, so it counts as a miss for ${record.project}'s council. It had settled it as ${went}`, acts);
}

// ---- the request ----------------------------------------------------------------------------------------------------------------

/** The request as it was judged, quoted to an operator; to anyone else how much it holds. */
function requestHtml(view, record) {
  const got = dataOf(view);
  const counts = record.request?.counts ?? (agentOf(view) ? record.request : null);
  const priority = ["Priority", counts?.priority ?? "not known: an older release wrote this record"];
  const holds = counts === null || counts === undefined ? null : ["The request", countsText(counts)];
  if (agentOf(view)) return html`${props([["Outcome", record.outcomes.length > 0 ? record.outcomes.join(", ") : "none yet"], priority, holds])}${line(COUNCIL_WORDS.agent)}`;
  const set = questionsOf(view, record);
  const classed = !(record.state === "finished" || record.classed !== null) ? [] : set === null ? [["Classed as", classText(record)]] : set.map((q) => (q.part.vote ? [`${questionTitle(q)}, classed as`, classText(q.part)] : [questionTitle(q), `not classed: ${floorText(q.part)}`]));
  if (!privately(view)) return html`${props([["Outcome", record.outcomes.length > 0 ? record.outcomes.join(", ") : "none yet"], priority, holds, ...classed])}${line(COUNCIL_WORDS.viewer)}`;
  const text = got.text;
  const where = record.request.item === null ? null : html`, on ${itemLink(view, record)}`;
  const footer = html`<footer><span class="wf-pi wf-pi--sm">pi</span>${record.request.kind === "approval" ? html`pi asked to approve ${code(record.request.gate)} in ` : isRoadmap(record) ? "pi asked in its roadmap update " : "pi asked in "}${runLink(view, record.request.runId)}${where}</footer>`;
  if (!text) return html`${line(COUNCIL_WORDS.textUnread)}${props([priority, holds, ...classed])}`;
  const effects = text.choices.some((c) => c.effect !== null);
  const rows = text.choices.map((c) => html`<tr><td><b>${c.label}</b> ${code(c.key)}</td>${effects ? html`<td>${c.effect ?? html`<span class="muted">${isRoadmap(record) ? "-" : "pi did not say"}</span>`}</td>` : null}</tr>`);
  return html`${line(COUNCIL_WORDS.requestSub)}<div class="ny ny--full"><blockquote class="ny__q"><p><span class="ny__body">“${quotedLinesOf(text.ask)}”</span></p>${footer}</blockquote>${text.summary ? html`<p class="ny__short"><b>In short</b> ${text.summary}</p>` : null}</div>${rows.length === 0 ? null : table([["Its choices"], ...(effects ? [["What each does"]] : [])], rows, "Its choices and what each does")}${props([priority, holds, ...classed])}`;
}
/** The request's issue or pull request: its task beside the board, where it is answered and followed. */
function itemLink(view, record, words = null) {
  const href = hrefTo(view, "tasks", { open: record.request.item });
  return href === null ? shortRef(record.request.item) : html`<a class="link" href="${href}" title="${record.request.item}">${words ?? shortRef(record.request.item)}</a>`;
}

// ---- the votes ------------------------------------------------------------------------------------------------------------------

/** Each member's vote by round, and to an operator why, each reason folded. */
function votesHtml(view, record) {
  const rounds = Array.from({ length: record.rounds ?? 1 }, (_, i) => i + 1);
  const member = (m) => html`<td><span class="wt__r"><b>${m.role}</b><small>${modelOf(m.model)}</small></span></td>`;
  if (record.state !== "finished") {
    // The runner asks the members in their order, round after round, so how many votes are in says whose.
    const at = record.voted ?? 0;
    const stands = councilStands(record, view.now);
    const cell = (i, round) => { const n = (round - 1) * record.members.length + i; return record.state === "voting" && n < at ? "voted" : stands === "taken" || stands === "decided" ? "stopped" : stands === "overdue" ? "never voted" : record.state === "voting" && n === at ? "votes now" : "waits"; };
    const body = table([["Member"], ...rounds.map((r) => [`Round ${r}`])], record.members.map((m, i) => html`<tr>${member(m)}${rounds.map((r) => html`<td>${cell(i, r)}</td>`)}</tr>`), "Who has voted");
    return html`${body}${stands === "overdue" ? null : line("What each chose shows once the votes are in and counted.")}`;
  }
  if (isSet(record) && record.votes.length > 0) return setVotes(view, record, { rounds, member });
  const votesOf = (i) => record.votes.filter((v) => v.member === i);
  const none = html`<span class="muted">no vote</span>`;
  const said = (i, round) => { const v = votesOf(i).find((x) => x.round === round); return v === undefined ? none : choiceOf(view, record, v.choice); };
  if (record.votes.length === 0) return line(`${councilStarted(record) ? "No vote came in" : "No member was asked"}. Its members: ${listed(record.members.map((m) => `${m.role} (${modelOf(m.model)})`))}.`);
  const operator = privately(view);
  const rows = record.members.map((m, i) => {
    const last = votesOf(i).at(-1) ?? null;
    const known = votesOf(i).every((v) => v.costMicros !== null);
    const cost = votesOf(i).reduce((n, v) => n + (v.costMicros ?? 0), 0);
    return html`<tr>${member(m)}${rounds.map((r) => html`<td>${said(i, r)}</td>`)}${operator ? html`<td>${last === null ? none : html`<span class="wt__r">${last.sure}<small>${votesOf(i).every((v) => v.enough) ? "enough context" : "too little context"}</small></span>`}</td><td class="num">${last === null ? "-" : known ? html`<span title="${usdText(cost)}">${centsText(cost)}</span>` : "not known"}</td>` : null}</tr>`;
  });
  const heads = [["Member"], ...rounds.map((r) => [`Round ${r}`]), ...(operator ? [["Sure"], ["Cost", true]] : [])];
  return html`${table(heads, rows, "Each member's vote")}${operator ? reasonFolds(view, record) : null}${record.votes.some((v) => v.round === 2) ? line(COUNCIL_WORDS.rounds) : null}${looksFold(record)}`;
}
/**
 * The votes on a set (issue #1566): one row a member, one column a question, since a member answers all of them in one call and is paid once. Each question's
 * reasons stand under its name, and one no member was asked about says why, which is why the set is a person's.
 */
function setVotes(view, record, { rounds, member }) {
  const set = questionsOf(view, record);
  const operator = privately(view);
  const none = html`<span class="muted">no vote</span>`;
  const cell = ({ part }, i) => {
    const votes = part.votes.filter((v) => v.member === i);
    const last = votes.at(-1);
    if (last === undefined) return none;
    const small = [votes.length > 1 && votes[0].choice !== last.choice ? html`round 1: ${choiceOf(view, part, votes[0].choice)}` : null, operator ? last.sure : null, operator && !last.enough ? "too little context" : null].filter((words) => words !== null);
    return html`<span class="wt__r">${choiceOf(view, part, last.choice)}${small.length === 0 ? null : html`<small>${small.map((words, k) => html`${k > 0 ? ", " : null}${words}`)}</small>`}</span>`;
  };
  const cost = (i) => { const own = record.votes.filter((v) => v.member === i); const micros = own.reduce((n, v) => n + (v.costMicros ?? 0), 0); return own.length === 0 ? "-" : own.every((v) => v.costMicros !== null) ? html`<span title="${usdText(micros)}">${centsText(micros)}</span>` : "not known"; };
  const rows = record.members.map((m, i) => html`<tr>${member(m)}${set.map((q) => html`<td>${cell(q, i)}</td>`)}${operator ? html`<td class="num">${cost(i)}</td>` : null}</tr>`);
  const under = set.map((q) => (q.part.votes.length === 0 ? line(html`<b>${questionTitle(q)}</b>: ${q.part.vote ? "no vote came in" : `no member was asked. ${floorText(q.part).replace(/^./, (c) => c.toUpperCase())}, so the whole set is ${to(view, "yours", "a person's")}`}.`) : operator ? html`<h3 class="wf-h4">${questionTitle(q)}</h3>${reasonFolds(view, q.part)}` : null));
  return html`${table([["Member"], ...set.map((q) => [q.name ?? `Question ${q.n}`]), ...(operator ? [["Cost", true]] : [])], rows, "Each member's last vote on each question")}${under}${rounds.length > 1 && record.votes.some((v) => v.round === 2) ? line(COUNCIL_WORDS.rounds) : null}${setLooks(view, set)}`;
}
/** What each member said each question asks to allow, in one fold. */
function setLooks(view, set) {
  const asked = set.filter(({ part }) => Array.isArray(part.looks) && part.looks.length > 0);
  if (asked.length === 0) return null;
  const rows = asked.flatMap((q) => looksRows(q.part).map((cells, i) => html`<tr><td>${i === 0 ? questionTitle(q) : null}</td>${cells}</tr>`));
  return looksHtml([["Question"], ...LOOK_HEADS], rows);
}
/** What each member said the request is, by itself and before any vote (#1241): closed words and counts, which every reader of the votes may see. */
function looksFold(record) {
  if (!Array.isArray(record.looks) || record.looks.length === 0) return null;
  return looksHtml(LOOK_HEADS, looksRows(record).map((cells) => html`<tr>${cells}</tr>`));
}
const LOOK_HEADS = Object.freeze([["Member"], ["What it asks to allow"], ["Written in"], ["Leans on"]]);
const looksHtml = (heads, rows) => html`<details class="wf-fold"><summary>${ui.icon("chev-r", { size: "sm" })}<b>${COUNCIL_WORDS.looks}</b><span>${COUNCIL_WORDS.looksSub}</span></summary><div class="wf-fold__b">${table(heads, rows, COUNCIL_WORDS.looks)}${line(COUNCIL_WORDS.looksNote)}</div></details>`;
function looksRows(record) {
  const leans = (l) => (l.refers === 0 ? "nothing" : `${plural(l.refers, "thing")}, ${l.found === l.refers ? (l.refers === 1 ? "found" : l.refers === 2 ? "both found" : "all found") : `${count(l.found)} found`}`);
  return record.looks.map((l) => html`<td>${roleOf(record, l.member)}</td><td>${[l.act, ...l.besides].map((act) => ACT_WORDS[act] ?? act).join(", ")}</td><td>${l.language === "en" ? "English" : l.language === "mixed" ? "more than one language" : `another language (${l.language})`}</td><td>${leans(l)}</td>`);
}
/** A member's word for what a request asks to allow (`COUNCIL_ACTS`), as a page says it. */
const ACT_WORDS = Object.freeze({ code: "code", docs: "docs", dependency: "a dependency", rules: "what later runs and councils go by", access: "access", secret: "a secret", money: "money", deploy: "a deploy", publish: "a release", data: "data", delete: "a deletion", other: "something else" });
/** A vote's cost: a tenth of a cent is a large part of one, so three decimals where the rest of the console has two. */
const centsText = (micros) => `$${(micros / 1_000_000).toFixed(3)}`;

/** Why each member chose what it chose last, the first open, with its first reason where it changed its mind. */
function reasonFolds(view, record) {
  const reasons = textOf(view)?.reasons ?? [];
  const told = (v) => reasons.find((r) => r.member === v.member && r.round === v.round && r.question === record.question)?.text ?? "";
  return html`${record.members.map((m, i) => {
    const votes = record.votes.filter((v) => v.member === i);
    const last = votes.at(-1);
    if (last === undefined) return null;
    const before = votes.length > 1 && votes[0].choice !== last.choice ? votes[0] : null;
    return html`<details class="wf-fold"${i === 0 ? html` open` : null}><summary>${ui.icon("chev-r", { size: "sm" })}<b>${m.role}: ${choiceOf(view, record, last.choice)}</b><span>the council · ${last.flagged ? "flagged it" : last.sure}</span></summary><div class="wf-fold__b"><p>${told(last) || "No reason is kept."}</p>${before === null ? null : html`<p class="ny__s">In round 1, ${choiceOf(view, record, before.choice)}: ${told(before) || "no reason is kept."}</p>`}</div></details>`;
  })}`;
}

// ---- the count ------------------------------------------------------------------------------------------------------------------

const ICON_OF = (ok) => (ok === true ? "done" : ok === false ? "refused" : "info");

/** The seven conditions as the card says them, each `[ok, title, its fact]`, in the order worker code reads them. */
function conditionsOf(view, record) {
  const c = (name) => conditionOf(record, name) ?? { name, ok: null };
  const started = councilStarted(record);
  const [answered, caps, context, unflagged, floor, agree, mandate] = ["answered", "caps", "context", "unflagged", "floor", "agree", "mandate"].map(c);
  const n = record.members.length;
  const day = dataOf(view)?.day ?? null;
  const dayText = day === null ? null : html`; ${record.project} ${day.at === utcDay(view.now) ? "today" : "that day"} ${moneyHtml(day.spent + day.held, { spent: true })} of ${moneyHtml(record.dayMicros)}`;
  const roles = (list) => membersText(record, list);
  const chose = chosenHtml(record, (key, question) => labelOf(view, key, question));
  const unsaid = started ? "not every member said" : "no member was asked";
  return [
    [answered.ok, answered.ok === null ? "No member was asked" : answered.ok ? "Every member answered" : "Not every member answered", answered.ok === null ? "it never started" : html`${count(answered.answered ?? 0)} of ${count(n)}${answered.ok ? html`, in ${plural(record.rounds, "round")}${tookOf(record) === null ? null : ` and ${tookOf(record)}`}` : " answered in every round"}`],
    [caps.ok, caps.ok === false ? (started ? "It met its cap" : "No room under a cap") : caps.ok ? "Inside its caps" : "Its caps were not needed", html`${!started ? "nothing spent" : record.costMicros === null ? html`what it spent is not known, so its whole ${moneyHtml(record.capMicros)} counts` : html`${moneyHtml(record.costMicros, { spent: true })} of ${moneyHtml(record.capMicros)}`}${dayText}`],
    [context.ok, context.ok === false ? "Too little context" : context.ok ? "Enough context" : "Enough context is not known", context.ok === false ? shortText(record) : context.ok ? `all ${count(n)} said yes; ${record.project} has notes and they read ${plural(context.decisions ?? 0, "earlier decision")}, of the ${COUNCIL_DECISIONS_MIN} it needs` : unsaid],
    [unflagged.ok, unflagged.ok === false ? "Flagged" : unflagged.ok ? "Not flagged" : "Not known to be unflagged", unflagged.ok === false ? `${roles(unflagged.by ?? [])} found text that tries to steer its reader` : unflagged.ok ? "no member found instructions in the request" : unsaid],
    [floor.ok, floor.ok === false ? "On the floor" : floor.ok ? "Not on the floor" : "Not known to be off the floor", floor.ok === false ? floorText(record) : floor.ok ? (record.request.kind === "approval" ? "not security, and a raise inside what its automation may raise" : "not security, no money, and it has named choices") : isSet(record) ? eachQuestion(record, (part) => `it has no class: ${noClassText(part)}`, (part) => part.vote && (conditionOf(part, "floor")?.ok ?? null) === null) : `it has no class: ${noClassText(record)}`],
    [agree.ok, agree.ok === false ? "Not all agree" : agree.ok ? "All agree" : "No agreement to count", chose],
    [mandate.ok, mandate.ok === false ? "Outside the mandate" : mandate.ok ? "Inside the mandate" : "Its mandate was not looked at", mandateText(record, mandate.ok)],
  ];
}

/** What it came to for the person: what they chose, or that it is theirs, with what the council would have chosen or advises. */
function verdictHtml(view, record) {
  const p = record.person;
  const set = isSet(record);
  const lean = set ? null : record.would ?? record.lean;
  const would = choiceHtml(record, (key, question) => labelOf(view, key, question)) ?? "nothing";
  const says = (first, rest) => html`${first}${rest}`;
  if (settledBy(record)) return p === null ? says("So it settled it", html`, and the run went on as ${runLink(view, record.settled.runId)}. Nobody was asked.`) : says("It settled it, and a person said no", `: they ${saidNoText(record)}.`);
  if (p !== null && p.by === "person" && set) return says(`A person ${setAnswerText(record)}`, html`${p.at === null ? null : html` ${timeHtml(p.at, view.now)}`}${p.agreed === false ? html`. It would have chosen ${would}.` : "."}`);
  if (p !== null && p.by === "person") {
    const chosen = p.choice === null ? "answered in their own words" : html`chose ${choiceOf(view, record, p.choice)}`;
    const beside = p.agreed === true ? ", as it would have." : p.agreed === false ? html`. It would have chosen ${choiceOf(view, record, record.would)}.` : lean === null ? "." : lean === p.choice ? ", as the council leaned." : html`. The council leaned to ${choiceOf(view, record, lean)}.`;
    return says(html`A person ${chosen}`, html`${p.at === null ? null : html` ${timeHtml(p.at, view.now)}`}${beside}`);
  }
  if (p !== null) return says("Nobody decided it", `: ${ENDED[p.ended] ?? "why is not known"}.`);
  const you = to(view, "So it goes to you", "So it goes to a person");
  if (record.outcomes.includes("would-settle") && record.mode === "decide") return says(html`It would have chosen ${would}`, `, and did not settle it: ${keptText(record) ?? "why is not known"}. ${you}.`);
  if (record.outcomes.includes("would-settle")) return says(html`It would have chosen ${would}`, `, and ${to(view, "leaves the choice to you", "leaves the choice to a person")}.`);
  return says(html`It advises ${would}`, `, and ${to(view, "you decide", "a person decides")}.`);
}

const MODE_SAYS = Object.freeze({
  shadow: (view, project) => `${project}'s council is in shadow, so a settled vote would have come to ${to(view, "you", "a person")} too.`,
  advise: (view, project) => `${project}'s council advises, so ${to(view, "you decide", "a person decides")} whatever it counts.`,
  decide: (view, project) => `${project}'s council decided then: where all seven hold, it settles the request and the run goes on.`,
});

/** The seven conditions, each with its fact, and where that leaves the request. */
function countHtml(view, record) {
  const mode = `${COUNCIL_WORDS.counts} ${MODE_SAYS[record.mode]?.(view, record.project) ?? ""}`.trim();
  return html`<ul class="wf-next">${conditionsOf(view, record).map(([ok, title, text]) => fact(ICON_OF(ok), title, text))}</ul>${line(mode)}`;
}

// ---- what it knew ---------------------------------------------------------------------------------------------------------------

const MISSING = Object.freeze({ link: "it is a link, which is not followed", large: "it is over 64 KB", unreadable: "it did not open" });

/** What its members read, an operator's: their reasons stand on it, and the notes and earlier choices are a person's. */
function knewHtml(view, record) {
  const { read, project } = record;
  const got = dataOf(view);
  const ref = record.request.item === null ? "its issue" : shortRef(record.request.item);
  const facts = [];
  if (read === null) facts.push(["folder", `About ${project}`, `nothing: ${notStarted(view, record)}, so no file was read for it`]);
  else {
    const shown = read.files.filter((f) => f.missing === null).map((f) => `${f.name}${f.cut ? " (cut to fit)" : ""}`);
    const missing = read.files.filter((f) => f.missing !== null).map((f) => `${f.name} left out, since ${MISSING[f.missing]}`);
    facts.push(["folder", `About ${project}`, `${[shown.length > 0 ? `${listed(shown)}${read.base === null ? "" : ` at ${read.base.slice(0, 7)}`}` : "neither AGENTS.md nor README.md", ...missing, read.standing > 0 ? plural(read.standing, "standing answer") : "no standing answer"].join(", ")}`]);
    const thread = read.comments > 0 ? `${plural(read.comments, "comment")} with it` : "no comment with it";
    const since = read.since > 0 ? `. ${plural(read.since, "comment")} written after pi asked ${read.since === 1 ? "was" : "were"} counted and not shown` : "";
    if (isRoadmap(record) && record.request.item === null) facts.push(["folder", "The goals", "as they are beside the new ones, read as data"]);
    else facts.push(["issue", "The issue", `${ref}, ${{ read: "read as data", cut: "cut to fit, read as data", unread: "which did not open" }[read.item]}${read.item === "unread" ? "" : `, ${thread}`}${since}`]);
    if (read.images > 0) facts.push(["info", "Its pictures", `${plural(read.images, "picture")} counted and not shown to them`]);
  }
  const decisions = read?.decisions ?? conditionOf(record, "context")?.decisions ?? null;
  facts.push(["done", `Earlier decisions on ${project}`, decisions === null ? "counted when it starts" : `${plural(decisions, "choice")} people made on different requests${read === null ? "" : ", which its members read"}; a council needs ${COUNCIL_DECISIONS_MIN}`]);
  facts.push(["eye", "Chosen before on requests like this", alikeText(record, got.alike, view)]);
  facts.push(["edit", "Your decision notes", notesText(view, record, read)]);
  return html`<ul class="wf-next">${facts.map(([icon, title, text]) => fact(icon, title, text))}</ul>`;
}
function alikeText(record, alike, view) {
  if (record.request.gate === null && councilKindOf(record) === null) return record.state === "finished" ? "not known: it has no class to compare by" : "compared by its class, once it has one";
  if (alike.rows.length === 0) return "nothing yet";
  return html`${alike.rows.map((d, i) => html`${i > 0 ? "; " : null}${d.label ?? code(d.choice)} on “${cutAsk(d.ask)}”${d.said ? html`, saying “${cutAsk(d.said)}”` : null} (${timeHtml(d.at, view.now)})`)}${alike.more > 0 ? ` and ${count(alike.more)} more` : null}`;
}
const cutAsk = (text) => { const all = Array.from(text); return all.length > 90 ? `${all.slice(0, 90).join("").trimEnd()}…` : text; };
/** Whether the projects file was read: where it was not, a project's council and its notes are not known, and never gone. */
const fileRead = (view) => { const file = view.data?.snapshot?.projects; return Boolean(file) && !file.unreadable && !file.invalid && !file.unread; };
/** What one that did not start says of it: while it still may, that it has not yet. */
const notStarted = (view, record) => (record.state !== "finished" && !Object.hasOwn(GONE, councilStands(record, view.now)) ? "it has not started yet" : "it never started");
function notesText(view, record, read, most = null) {
  const entry = entryOf(view);
  const council = entry?.council ?? null;
  const had = read === null ? !(conditionOf(record, "context")?.short ?? []).includes("notes") : read.notes;
  if (!had) return "it had none, and without them a council has too little to go on";
  if (typeof council?.notes !== "string") return fileRead(view) ? "it had them, and the project has none now" : "it had them; what they say now could not be read";
  return html`“${most === null ? council.notes : cutTo(council.notes, most)}”${record.setup !== null && councilOf(entry).setup === record.setup ? null : ", as they are now: the council's settings changed since"}`;
}

// ---- what a council can record ----------------------------------------------------------------------------------------------------

/** Every outcome, the ones this council recorded checked. */
function recordsHtml(view, record) {
  // A word a later release's worker recorded has no sentence here and is still shown, checked.
  const rows = [...COUNCIL_OUTCOMES, ...record.outcomes.filter((word) => !COUNCIL_OUTCOMES.includes(word))].map((word) => {
    const hit = record.outcomes.includes(word);
    const { you, person } = councilOutcomeWords(word);
    return html`<tr><td>${hit ? html`<span role="img" aria-label="Recorded">${ui.icon("done", { size: "sm" })}</span>` : null}</td><td>${hit ? html`<b>${code(word)}</b>` : code(word)}</td><td>${to(view, you, person)}</td></tr>`;
  });
  return html`<h3 class="wf-h4">${COUNCIL_WORDS.records}</h3>${table([[""], ["Outcome"], ["What it means"]], rows, COUNCIL_WORDS.records)}${line(record.state === "finished" ? COUNCIL_WORDS.checked : "None is checked until its votes are counted.")}`;
}

// ---- the job --------------------------------------------------------------------------------------------------------------------

/** The council's one job. */
function jobHtml(view, record) {
  const started = councilStarted(record);
  const run = dataOf(view)?.run ?? null;
  const active = (Array.isArray(view.data?.snapshot?.active) ? view.data.snapshot.active : []).find((r) => r?.jobId === record.jobId) ?? null;
  const host = run?.host ?? active?.host ?? null;
  const asked = html`${runLink(view, record.request.runId)}${record.request.item === null ? null : ` on ${shortRef(record.request.item)}`}`;
  const held = moneyHtml(record.capMicros);
  const facts = [
    ["Run", started || record.state !== "finished" ? runLink(view, record.jobId) : "none: it never started"],
    ["Started by", asked],
    started ? ["Machine", host === null ? "not known" : `${host}${run?.backend ? `, ${run.backend}` : ""}`] : null,
    started ? [record.endedAt === null ? "Started" : "Took", record.endedAt === null ? spanHtml(record.startedAt, null, view.now) : html`${spanHtml(record.startedAt, record.endedAt, view.now)}, ${tookOf(record)}`] : ["Asked", spanHtml(record.at, null, view.now)],
    ["Cost", !started ? "nothing was held or spent" : record.state !== "finished" ? html`shows when it ends; ${held} held before its first token` : record.costMicros === null ? html`not known, so its whole ${held} counts as spent` : html`${moneyHtml(record.costMicros, { spent: true })}; ${held} held before its first token`],
    ["Caps", html`${moneyHtml(record.dayMicros)} a day for ${record.project}, ${minutesText(record)}`],
  ];
  return html`<h3 class="wf-h4">${COUNCIL_WORDS.run}</h3>${props(facts)}<ul class="wf-next">${fact("shield", "Read only", COUNCIL_WORDS.readOnly)}${fact("key", "No forge token", COUNCIL_WORDS.noToken)}</ul>`;
}

// ---- the page of one run ----------------------------------------------------------------------------------------------------------------

const capital = (text) => String(text).replace(/^./, (c) => c.toUpperCase());
const runOf = (view) => (view?.query?.run ? recordOf(view) : null);
/** Why no council settles it, by the first condition that did not hold, as the end of "so it came to you". */
const CONDITIONS = Object.freeze(["answered", "caps", "context", "unflagged", "floor", "agree", "mandate"]);
const LED = Object.freeze({ answered: "Not every member answered", caps: "It met its cap", context: "They had too little to go on", unflagged: "One of them flagged it", floor: "It is always a person's", agree: "They did not all agree", mandate: "It is outside what this council may settle" });

/** `2 of 3 chose Per API key.`: how the last votes stand, for one request; null where no one choice was the most chosen. */
function stoodHtml(view, record) {
  const lean = record.would ?? record.lean;
  if (isSet(record) || record.state !== "finished" || lean === null || lean === undefined || record.votes.length === 0) return null;
  const n = lastVotes(record).filter((v) => v.choice === lean).length;
  return html`${count(n)} of ${count(record.members.length)} chose ${choiceOf(view, record, lean)}.`;
}
/** What came of it, in a sentence or two: how they chose, and what that led to. */
function cameHtml(view, record) {
  const stood = stoodHtml(view, record);
  if (record.person !== null || settledBy(record) || record.outcomes.some((word) => word === "would-settle" || word === "advised")) return html`${stood} ${verdictHtml(view, record)}`;
  const led = CONDITIONS.find((name) => conditionOf(record, name)?.ok === false) ?? null;
  const unsure = led === null && record.outcomes.includes("unsure") ? "One of them was not sure" : null;
  return html`${stood} ${LED[led] ?? unsure ?? (record.outcomes.includes("no-class") ? "Its kind could not be said" : "It was not settled")}, so it ${to(view, "came to you", "went to a person")}.`;
}

/** `p-wcoc-out`: what came of it, and what to do now: the request, how they chose, and the one button. */
export function councilOut(view) {
  if (!view?.query?.run) return html``;
  const got = dataOf(view);
  const record = recordOf(view);
  if (record === null) return card({ title: COUNCIL_WORDS.request, body: line(got?.newer ? COUNCIL_WORDS.newer : COUNCIL_WORDS.unread) });
  const slot = projectSlot(record.project, view?.data?.snapshot);
  const tag = html`<span class="wf-ptag${slot === null ? "" : ` wf-ptag--${slot}`}">${record.project}</span>`;
  if (agentOf(view)) return html`<div class="wf-card"><p class="ask1__w">${tag}${councilOutcomeText(record, view.now)}</p><h2 class="rq-q">${COUNCIL_WORDS.request}</h2>${requestHtml(view, record)}</div>`;
  const kind = record.request.kind === "approval" ? "Approval" : isRoadmap(record) ? "Roadmap request" : "Question";
  const ask = privately(view) ? textOf(view)?.ask ?? null : null;
  const now = standsNow(view, record);
  const row = record.person === null ? waitingRow(view, record) : null;
  const answer = answerButton(view, record, row);
  // A set is named by its questions: its own text is all of them with their choices, which stands behind "What was asked".
  const set = ask === null ? null : questionsOf(view, record);
  const task = record.request.item === null ? null : hrefTo(view, "tasks", { open: record.request.item });
  const unread = record.person === null && row === undefined ? line(COUNCIL_WORDS.waitUnread) : null;
  const buttons = [answer, answer !== null && record.outcomes.includes("flagged") ? null : now?.acts ?? null, task === null || settledBy(record) ? null : ui.btn({ href: task, kind: ["sm", "ghost"], icon: "chev-r", label: "Open the task" })].filter((b) => b !== null);
  return html`<div class="wf-card"><p class="ask1__w">${tag}<span>pi asked in ${runLink(view, record.request.runId)}, ${timeHtml(record.at, view.now)}</span></p><h2 class="rq-q">${ask === null ? `${kind} on ${refText(record)}` : set !== null ? `${plural(set.length, "question")}: ${listed(set.map((q) => q.name ?? `question ${q.n}`))}` : cutTo(ask, 180)}</h2>${now === null ? html`<p class="pg-say">${cameHtml(view, record)}</p>` : html`<p class="pg-say">${now.mark === NO_MARK ? null : html`${now.mark} `}${now.title}.</p><p class="ask1__t">${now.text}</p>`}${unread}${buttons.length === 0 ? null : html`<div class="tk__acts">${buttons}</div>`}${opensAtEnd("wco-request", "What was asked", requestHtml(view, record))}</div>`;
}
const cutTo = (text, most) => { const all = Array.from(text); return all.length > most ? `${all.slice(0, most).join("").trimEnd()}…` : text; };

/** What a member that had not voted did in the end, where nobody waits for its vote any more. */
const GONE = Object.freeze({ taken: "It was stopped.", decided: "It was stopped.", overdue: "It never voted." });

/** Where member `i` stands in a council that has not finished, after `at` votes: what it did, does now, or never will. */
export function votingWords(record, i, at, stands) {
  const n = record.members.length, turn = Math.floor(at / n) * n + i;
  if (at >= n * (record.rounds ?? 1) || turn < at) return "It voted.";
  // Its vote in the first round stands; nobody waits for the next one where the council ended before it.
  if (at > i && (turn !== at || GONE[stands] !== undefined)) return "It voted in round 1.";
  return GONE[stands] ?? (record.state === "voting" && turn === at ? "It votes now." : "It waits.");
}

/** `p-wcoc-votes`: what each member chose first and last, and to an operator why, how sure it was and what it cost. */
export function councilSaid(view) {
  const record = runOf(view);
  if (record === null || agentOf(view)) return html``;
  const operator = privately(view);
  const waits = record.state === "finished" && operator && record.person === null && !settledBy(record);
  const lean = record.would ?? record.lean ?? null;
  const reasons = textOf(view)?.reasons ?? [];
  const at = record.voted ?? 0;
  const stands = councilStands(record, view.now);
  const set = questionsOf(view, record);
  const cards = record.members.map((m, i) => {
    const votes = record.votes.filter((v) => v.member === i);
    const last = votes.at(-1) ?? null;
    const head = html`<h3>${capital(m.role)}<small>${modelOf(m.model)}</small></h3>`;
    if (record.state !== "finished") return html`<li>${head}<p>${votingWords(record, i, at, stands)}</p></li>`;
    if (last === null) return html`<li>${head}<p>No vote.</p></li>`;
    if (set !== null) return html`<li>${head}${set.map((q) => { const v = q.part.votes.filter((x) => x.member === i).at(-1); return html`<p class="cv-r"><span>${q.name ?? `Question ${q.n}`}</span>${ui.icon("chev-r", { size: "sm" })}<b>${v === undefined ? "no vote" : choiceOf(view, q.part, v.choice)}</b></p>`; })}</li>`;
    const told = operator ? reasons.find((x) => x.member === i && x.round === last.round && x.question === record.question)?.text ?? "No reason is kept." : null;
    const cost = votes.every((v) => v.costMicros !== null) ? centsText(votes.reduce((n, v) => n + v.costMicros, 0)) : "its cost is not known";
    return html`<li${waits && last.choice === lean ? html` class="cv--on"` : null}>${head}<p class="cv-r">${votes.length > 1 ? html`<span>${choiceOf(view, record, votes[0].choice)}</span>${ui.icon("chev-r", { size: "sm" })}` : null}<b>${choiceOf(view, record, last.choice)}</b></p>${told === null ? null : html`<p>${cutTo(told, record.members.length > 3 ? 100 : 200)}</p>`}${operator ? html`<small>${last.flagged ? "flagged it" : last.sure === "unsure" ? "not sure" : last.sure}, ${cost}</small>` : null}</li>`;
  });
  return card({ title: COUNCIL_WORDS.said, sub: record.votes.some((v) => v.round === 2) ? COUNCIL_WORDS.saidSub : null, body: html`<ul class="cv">${cards}</ul>${opensAtEnd("wco-votes", COUNCIL_WORDS.inFull, votesHtml(view, record))}` });
}

/** `p-wcoc-why`: what did not hold, a line each; every check is behind its link. */
export function councilWhy(view) {
  const record = runOf(view);
  if (record === null || agentOf(view)) return html``;
  const mine = settledBy(record) || record.person !== null || record.state !== "finished" ? null : to(view, COUNCIL_WORDS.why, "Why it went to a person");
  const stands = councilStands(record, view.now);
  if (Object.hasOwn(GONE, stands)) return card({ title: "Its votes do not count", body: line(stands === "overdue" ? "Its worker never ended it, so the seven conditions were never looked at." : "A person has the request, so the seven conditions are not looked at any more.") });
  if (record.state !== "finished") return card({ title: "When it counts", body: line("It counts once the votes are in: seven conditions, and all of them have to hold.") });
  const last = isSet(record) ? [] : lastVotes(record);
  const lean = record.would ?? record.lean ?? null;
  const row = (icon, title, small) => ({ mark: ui.icon(icon, { size: "sm" }), title, small });
  const one = record.classed === null || isSet(record) ? null : councilClass(record.classed);
  const checks = conditionsOf(view, record);
  // One that is not known holds nothing back by itself only where another failed: with none, it is why the request is a person's.
  const failed = checks.some(([ok]) => ok === false);
  const rows = checks.flatMap(([ok, title, text], i) => {
    if (ok === true || (ok === null && failed)) return [];
    if (CONDITIONS[i] === "agree" && lean !== null && last.length > 0) return [row("comment", "They did not agree", html`${last.filter((v) => v.choice !== lean).map((v, k) => html`${k > 0 ? "; " : null}${capital(roleOf(record, v.member))} chose ${choiceOf(view, record, v.choice)}`)}`)];
    if (CONDITIONS[i] === "mandate" && one !== null) return [row("shield", `It is ${classWord(one)}`, `${record.project}'s council may not settle those`)];
    const told = CONDITIONS[i] !== "floor" ? title : ok === false ? "It is always a person's" : "Its kind could not be said";
    return [row({ answered: "comment", caps: "spend", context: "info", unflagged: "shield", floor: "shield", agree: "comment", mandate: "shield" }[CONDITIONS[i]], told, capital(text) === text || typeof text !== "string" ? text : capital(text))];
  });
  const unsure = last.filter((v) => v.sure === "unsure").map((v) => v.member);
  const after = rows.findIndex((x) => x.title === "They did not agree") + 1;
  if (unsure.length > 0) rows.splice(after === 0 ? rows.length : after, 0, row("info", unsure.length === 1 ? "One was not sure" : `${count(unsure.length)} were not sure`, capital(membersText(record, unsure))));
  if (rows.length === 0) rows.push(settledBy(record) ? row("done", "All seven checks held", "so it settled it by itself") : record.mode === "decide" ? row("info", "Something moved first", capital(keptText(record) ?? "what it was is not known")) : row("eye", record.mode === "advise" ? "It only advises" : "It is in shadow", `all seven checks held, and ${record.person !== null ? "a person decided" : to(view, "you decide", "a person decides")}`));
  return card({ title: mine ?? (settledBy(record) ? "Why it settled it" : "Why it did not settle it"), body: html`${says(rows)}${opensAtEnd("wco-count", COUNCIL_WORDS.checks, countHtml(view, record))}` });
}

/** `p-wcoc-knew`: what its members had to go on, an operator's. */
export function councilRead(view) {
  const record = runOf(view);
  if (record === null || !privately(view)) return html``;
  const { read, project } = record;
  const row = (icon, title, small) => ({ mark: ui.icon(icon, { size: "sm" }), title, small });
  const decisions = read?.decisions ?? conditionOf(record, "context")?.decisions ?? null;
  const notes = notesText(view, record, read, 90);
  const rows = [
    read === null ? row("folder", "Nothing of the project", `${notStarted(view, record)}, so nothing was read`) : record.request.item === null ? row("folder", "The goals", "as they are beside the new ones") : read.item === "unread" ? row("issue", "Not the issue", "it did not open") : row("issue", read.comments > 0 ? `The issue and ${plural(read.comments, "comment")}` : "The issue", shortRef(record.request.item)),
    row("clock", decisions === null ? "The choices you made before" : `${plural(decisions, "choice")} you made before`, decisions === null ? "counted when it starts" : decisions < COUNCIL_DECISIONS_MIN ? `on ${project}; it needs ${COUNCIL_DECISIONS_MIN}` : `on ${project}`),
    row("edit", "Your decision notes", notes),
  ];
  return card({ title: COUNCIL_WORDS.theyKnew, body: html`${says(rows)}<div class="tk__acts">${ui.btn({ href: councilSettingsHref(project), kind: ["sm"], icon: "edit", label: COUNCIL_WORDS.notes })}</div>${opensAtEnd("wco-knew", COUNCIL_WORDS.allOfIt, knewHtml(view, record))}` });
}

/** `p-wcoc-rest`: its cost and time, the councils before it, and its settings; its job in full and what a council can record behind its link. */
export function councilRest(view) {
  const record = runOf(view);
  if (record === null) return html``;
  if (agentOf(view)) return card({ title: COUNCIL_WORDS.records, body: html`${line("Every outcome but settled sends the request to a person.")}${opensAtEnd("wco-run", COUNCIL_WORDS.inFull, recordsHtml(view, record))}` });
  const started = councilStarted(record), run = dataOf(view)?.run ?? null;
  const job = started && RUN_ID_RE.test(record.jobId ?? "") ? hrefTo(view, "run", { id: record.jobId }) : null;
  const way = (icon, title, small, href) => ({ icon, title, small, href });
  const took = tookOf(record);
  const council = settingsOf(view), stands = view.data?.councilStands ?? null, bar = view.data?.councilTally?.bar ?? null;
  const how = council === null ? (fileRead(view) ? "it has no council now" : "not known") : council.mode === "off" ? "off now" : council.mode === "advise" ? "it advises" : council.mode === "decide" && stands?.mode === "decide" ? "it decides" : council.mode === "decide" && stands === null ? "set to decide" : "in shadow";
  return card({ title: COUNCIL_WORDS.rest, body: html`${ui.ways([way("spend", "Its cost", !started ? "nothing spent" : record.costMicros === null ? html`${record.state === "finished" ? "not known" : "up to"} ${record.state === "finished" ? null : moneyHtml(record.capMicros)}` : html`${moneyHtml(record.costMicros, { spent: true })} of ${moneyHtml(record.capMicros)}`, job), way("clock", "Its time", !started ? notStarted(view, record) : `${took ?? "it runs"}${run?.host ? `, on ${run.host}` : ""}`, job), way("runs", COUNCIL_WORDS.before, "newest first", councilHref(record.project, null) ?? hrefOf("council", { id: record.project })), way("config", COUNCIL_WORDS.settings, bar === null ? how : `${how}, ${bar.agreed} of ${bar.requests}`, councilSettingsHref(record.project))])}${opensAtEnd("wco-run", COUNCIL_WORDS.inFull, html`${jobHtml(view, record)}${recordsHtml(view, record)}`)}` });
}

// ---- the project's latest councils --------------------------------------------------------------------------------------------------

/** `p-wcoc-list`: the project's latest councils, newest first, each with what it came to and what a person then chose. */
export function councilList(view) {
  if (view?.query?.run) return html``;
  const got = dataOf(view);
  const project = projectOf(view);
  const file = view.data?.snapshot?.projects;
  const council = settingsOf(view);
  const setup = file && !file.unreadable && !file.invalid && (council === null || council.mode === "off") ? html`<article class="stt">${NO_MARK}<div><b>${project} ${COUNCIL_WORDS.off}</b><p>${to(view, COUNCIL_WORDS.offText.replace("to a person", "to you"), COUNCIL_WORDS.offText)}</p>${operatorOf(view) ? html`<div class="tk__acts">${setButton(project, COUNCIL_WORDS.turnOn, "edit")}</div>` : null}</div></article>` : null;
  const trouble = setup !== null || council !== null ? null : line(fileTrouble(file, "projects file", view.data?.snapshot) ?? snapshotMissingText(view));
  if (got === null || got.unreachable) return card({ title: COUNCIL_WORDS.latest, body: html`${setup}${trouble}${line(COUNCIL_WORDS.unread)}` });
  const rows = got.rows.map((record) => html`<tr>${agentOf(view) ? html`<td>${timeHtml(record.at, view.now)}</td><td>${record.outcomes.join(", ") || councilOutcomeText(record, view.now)}</td><td>${record.request?.priority ?? "not known"}</td>` : html`<td><span class="wt__t"><a class="link" href="${councilHref(project, record.id)}">${refText(record)}</a><small>${councilKindWord(record.request.kind)}, ${timeHtml(record.at, view.now)}</small></span></td><td><span class="wt__t">${leanText(view, record)}<small>${settledBy(record) ? `its run went on, and ${record.person === null ? "nobody was asked" : "a person said no"}` : record.outcomes.length > 0 ? record.outcomes.map((word) => councilOutcomeWords(word).short).join(", ") : record.state === "voting" ? votedText(record, view.now) : record.taken ? "nothing spent" : "nothing spent until it starts"}</small></span></td><td>${choseText(record)}</td><td class="num">${councilStarted(record) ? (record.state === "finished" && record.costMicros === null ? "not known" : spentHtml(record)) : moneyHtml(0)}</td>`}</tr>`);
  const heads = agentOf(view) ? [["Asked"], ["Outcome"], ["Priority"]] : [["Request"], ["What it came to"], ["A person"], ["Cost", true]];
  const now = council === null || council.mode === "off" ? null : view.data?.councilTally ?? null;
  const tally = now !== null && now.would > 0 ? line(`Of ${plural(now.would, "request")} its present council would have settled and a person then decided, they chose the same on ${count(now.agreed)}.`) : null;
  const short = [got.more > 0 ? `${plural(got.more, "older council")} ${got.more === 1 ? "is" : "are"} not listed.` : null, got.unreadable > 0 ? unshownText(got.unreadable) : null].filter(Boolean).join(" ");
  return card({ title: COUNCIL_WORDS.latest, sub: rows.length === 0 ? null : "newest first", body: html`${setup}${trouble}${rows.length === 0 ? (got.unreadable > 0 ? null : line(COUNCIL_WORDS.none)) : table(heads, rows, COUNCIL_WORDS.latest)}${tally}${short === "" ? null : line(short)}` });
}
/** What a council leaned to, by key: the list reads no request's words, whoever looks. */
function leanText(view, record) {
  const key = record.would ?? record.lean;
  if (record.state !== "finished") return councilStandsWords(record, view.now)?.title ?? "Not known";
  if (isSet(record)) return choiceHtml(record) === null ? (record.votes.length > 0 ? "No one answer to all of it" : "No vote") : html`${settledBy(record) ? "Settled as " : record.mode !== "advise" ? "Would choose " : ""}${choiceHtml(record)}, ${count(record.members.length)} of ${count(record.members.length)}`;
  if (key === null) return record.votes.length > 0 ? "No lean" : "No vote";
  const n = record.members.filter((_, i) => record.votes.filter((v) => v.member === i).at(-1)?.choice === key).length;
  return html`${settledBy(record) ? "Settled as " : record.would !== null && record.mode !== "advise" ? "Would choose " : ""}${code(key)}, ${count(n)} of ${count(record.members.length)}`;
}
/** What the person did with it, beside what the council said. */
function choseText(record) {
  const p = record.person;
  if (settledBy(record)) return p === null ? "nobody" : "said no";
  if (p === null) return record.taken ? "took it over" : "not yet";
  if (p.by === null) return ENDED[p.ended] ?? "not known";
  if (isSet(record)) return setAnswerText(record);
  return html`${p.choice === null ? "in their own words" : code(p.choice)}${p.agreed === true ? ", the same" : p.agreed === false ? ", another" : null}`;
}
