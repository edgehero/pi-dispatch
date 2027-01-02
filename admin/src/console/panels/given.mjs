/**
 * What a task was given, on its page (issue #1895, `DES-GIVEN-THINGS`, the WorkGiveCalm card's `p-wadc-box` and `p-wadc-kept`): one box that takes words,
 * pictures and any file, and one list of what is there, with who added it, when, and how many runs read it.
 *
 * THE BOX SENDS A FILE ON ITS OWN, in pieces, before anything is pressed (`data-give`, script.mjs), so its form holds ids alone. What starts, what it may
 * cost and who reads it stand in the preview, which each of its two buttons opens.
 *
 * WHO SEES ONE. An operator alone. Everybody else's page has how many there are. The live load holds them for every role, so what is drawn is
 * judged here once more.
 */
import { GIVEN_FROM_MAX } from "@edgehero/pi-dispatch/given-text";
import { localShort } from "@edgehero/pi-dispatch/local-item";
import { isOver } from "@edgehero/pi-dispatch/needs-done";
import { NEW_TASK_SETTLED } from "@edgehero/pi-dispatch/new-task";
import { givenFileHref, givenHolds, givenHostsOf, givenPlaceOf, givenReads, givenSize, givenTitle, isGivenPicture } from "../../given-view.mjs";
import { textHtml } from "../diff-view.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { canAct, clockHtml, plural } from "./common.mjs";
import { wfCard } from "./frame.mjs";

/** The card's words, exported for the ledger and the tests. */
export const GIVEN_WORDS = Object.freeze({
  list: "What this task was given",
  sub: "each later run has it too",
  none: "nothing yet",
  more: "Add something",
  moreSmall: "words, pictures and any file",
  what: "What you have",
  hint: "Paste it here, or drop files on this page",
  from: "From",
  fromHint: "who wrote it, or empty for you",
  files: "Add files",
  filesSmall: "pictures, PDF, anything",
  happens: "What happens",
  start: "Add it, pi goes on",
  keep: "Only keep it",
  issue: "Also put the text on the issue",
  whole: "Leave nothing out of the text",
  away: "Take it away",
});
const DOCS = "docs/work.md#give-a-task-something";
const HELP = Object.freeze({ what: "What a task was given", body: "Each later run of the task gets it: a text with who wrote it, a file as a file. Only operators and pi read it. It goes when pi-dispatch keeps nothing of the task any more, or when you take it away.", docs: DOCS });

/** Why the run for a thing did not start, by the worker's word. */
const NOT_STARTED = Object.freeze({
  asked: "The task waits for a person's answer, and this is none.",
  busy: "Something works on the task already.",
  "not-open": "The issue is closed, or is a pull request.",
  "taken-away": "It was taken away before a machine took it.",
  moved: "The issue is in another repository now.",
  "just-ended": "A run of it ended a moment ago.",
  "automation-changed": "Its automation changed after you confirmed it.",
  "automation-off": "Its automation was switched off after you confirmed it.",
  "member-gone": "Its repository is no longer in the project.",
  "no-credential": "The machine that took it could not sign in to the forge.",
  "forge-refused": "The forge did not take the comment.",
  "no-host": "No machine of this project took it within 5 minutes.",
  unread: "The forge did not say how the issue stands.",
});

const filePart = (ids) => html`<div><ul class="nt-pics"><li class="nt-add"><button type="button" data-give-add>${ui.icon("plus", { size: "sm" })}<b>${GIVEN_WORDS.files}</b><small>${GIVEN_WORDS.filesSmall}</small></button></li></ul><input type="file" multiple hidden data-give-file aria-label="${GIVEN_WORDS.files}"><input type="text" name="files" data-type="list" data-give-ids value="${ids}" hidden aria-hidden="true" tabindex="-1" autocomplete="off"><template data-give-one><li><span class="gv-f">${ui.icon("box")}</span><small></small><button type="button" class="nt-x" data-give-off aria-label="Take this file away">${ui.icon("failed", { size: "sm" })}</button></li></template></div>`;

/**
 * The box. `starts` whether pi can go on from it here at all: a task of a folder and a pull request have their own way, so they only keep it. `place`
 * is `givenPlaceOf`'s, so a console without a machine that keeps files takes words, and says why.
 */
export function giveBox({ item, place, starts = true, issue = starts, id = "give" }) {
  if (place?.blocked !== undefined) return html`<p class="wf-sys__l">${place.blocked}</p>`;
  const files = place?.host ? filePart("") : html`<p class="wf-sys__l">${place?.why ?? "Only words can be added here now."}</p>`;
  return html`<form class="act gv" data-action="task-give" data-give${place?.host ? null : html`="words"`} autocomplete="off"><input type="hidden" name="item" value="${item}"><div class="gv-l">${ui.field({ label: GIVEN_WORDS.from, id: `${id}-from`, hint: GIVEN_WORDS.fromHint, control: ui.input({ id: `${id}-from`, name: "from", maxlength: GIVEN_FROM_MAX }) })}${ui.textarea({ id: `${id}-text`, name: "text", label: GIVEN_WORDS.what, rows: 8, placeholder: GIVEN_WORDS.hint })}${files}<p class="wf-sys__l" role="status" data-give-said></p></div><div class="gv-r"><h3 class="wf-h3">${GIVEN_WORDS.happens}</h3>${ui.lineList([
    { mark: "eye", title: "You see what starts first", small: "and what it may cost" },
    { mark: "shield", title: "Only operators and pi read it", small: "a mail address or phone number in the text is left out" },
  ], { say: true })}${issue ? html`<label class="field__check"><input type="checkbox" name="issue">${GIVEN_WORDS.issue}</label>` : null}<label class="field__check"><input type="checkbox" name="whole">${GIVEN_WORDS.whole}</label><div class="tk__acts">${starts ? ui.btn({ kind: ["primary"], icon: "done", type: "submit", name: "start", value: "yes", label: GIVEN_WORDS.start }) : null}${ui.btn({ kind: starts ? null : ["primary"], type: "submit", name: "start", value: "no", label: GIVEN_WORDS.keep })}</div></div></form>`;
}

/** Whether pi may go on from the box of this task, and whether the task still takes something. */
function takesOf(view) {
  const item = view.data?.task?.item ?? null;
  if (item === null || !canAct(view) || view.data?.given === undefined || view.data.given === null || view.data.given.unread) return null;
  const record = view.data.task?.work?.record ?? null;
  // The same rule as the action's: pi worked on it, or does now.
  if (record === null && view.data?.snapshot?.work?.byItem?.[item] === undefined) return null;
  if ((record !== null && isOver(record)) || view.data?.folderTask?.task?.closed) return null;
  const own = localShort(item) !== null || record?.type === "pull_request";
  return { item, starts: !own, place: givenPlaceOf(givenHostsOf(view.data?.snapshot)) };
}
const boxOf = (takes) => giveBox({ ...takes, id: "give" });

/** What became of the run, or of the comment, that was asked for with `thing`: `{ line, again }`, or null where there is nothing to say. */
function askedOf(thing, view) {
  const asked = view.data?.givenAsk ?? null;
  if (asked === null) return null;
  // A run has it: whatever became of the one that was asked for, pi knows it. A comment is for the issue's readers, whom no run tells.
  const read = thing.reads > 0;
  if (asked.unreadable !== undefined) return read ? null : { small: "what became of its run could not be read", line: null, again: false };
  const ask = asked.asks?.find((a) => a.given === thing.id) ?? null;
  if (ask === null) return null;
  if (ask.automation === undefined) {
    if (ask.state === "opened") return null;
    if (!NEW_TASK_SETTLED.includes(ask.state)) return { small: "its comment goes on the issue now", line: null, again: false };
    if (ask.state === "unknown") return { small: "not known whether its comment is on the issue", line: "The machine that took it stopped, or its forge did not say. Look at the issue.", again: false };
    return { small: "its comment is not on the issue", line: html`${NOT_STARTED[ask.why] ?? "No machine took it in time."} ${read ? "pi has it all the same." : "It is kept here, and the next run reads it."}`, again: false };
  }
  if (read) return null;
  if (!NEW_TASK_SETTLED.includes(ask.state)) return { small: "a machine takes it up now", line: null, again: false };
  if (ask.state === "started") return null;
  if (ask.state === "unknown") return { small: "not known whether its run started", line: "The machine that took it stopped before it said. Look whether a run is there before you try again.", again: true };
  const until = ask.why === "just-ended" && Number.isSafeInteger(ask.until) && ask.until > view.now ? html` It can start again from ${clockHtml(ask.until, view.now)}.` : null;
  return { small: "its run did not start", line: html`${NOT_STARTED[ask.why] ?? "No machine put its run in line in time."}${until} It is kept.`, again: true };
}

function thingRow(thing, view, live, acts) {
  // A picture on a machine that is off cannot be shown, and is not gone: it stands by its name, as any file there.
  const shows = (f) => isGivenPicture(f) && (live === null || live.get(f.host) === "keeps");
  const pictures = thing.files.filter(shows), files = thing.files.filter((f) => !shows(f));
  const away = live === null ? [] : [...new Set(thing.files.map((f) => f.host))].filter((host) => live.get(host) !== "keeps");
  const asked = askedOf(thing, view);
  const body = html`${asked?.line ? html`<p class="wf-now tone-attention">${ui.icon("attention", { size: "sm" })}<span>${asked.line}</span></p>` : null}${away.map((host) => html`<p class="wf-now tone-attention">${ui.icon("attention", { size: "sm" })}<span><b>${host} has a file of this, and ${live.has(host) ? "its disk for such files is not there now" : "does not answer now"}.</b> A run that needs it waits for ${host}. Take this away to go on without it.</span></p>`)}${thing.text === null ? null : textHtml(thing.text)}${pictures.length === 0 ? null : html`<div class="ny__figs">${pictures.map((f) => html`<figure class="ny__fig"><a class="ny__img" href="${givenFileHref(f)}" target="_blank" rel="noreferrer noopener" aria-label="Open ${f.shown} in a new tab"><img src="${givenFileHref(f)}" alt="${f.shown}" loading="lazy" decoding="async" data-task-picture></a><figcaption>${f.shown}, ${givenSize(f.size)}</figcaption></figure>`)}</div>`}${files.length === 0 ? null : html`<ul class="gv-d">${files.map((f) => html`<li>${ui.icon("box", { size: "sm" })}<span><b>${f.shown}</b><small>${givenSize(f.size)}, on ${f.host}</small></span>${away.includes(f.host) ? null : ui.btn({ kind: ["sm", "ghost"], href: givenFileHref(f), label: "Download" })}</li>`)}</ul>`}${!acts ? null : html`<div class="tk__acts">${asked?.again ? ui.actForm({ action: "task-give", hidden: [["item", view.data.task.item], ["thing", thing.id], ["start", "yes"]], label: "Try again", kind: ["sm"], icon: "rerun" }) : null}${ui.actForm({ action: "task-given-away", hidden: [["item", view.data.task.item], ["thing", thing.id]], label: GIVEN_WORDS.away, kind: ["sm", "ghost"], icon: "cancel" })}</div>`}`;
  const small = html`${clockHtml(thing.at, view.now)}, by ${thing.by}. ${givenHolds(thing)}. ${away.length > 0 ? `${away.join(" and ")} cannot give it now` : asked !== null ? `${asked.small[0].toUpperCase()}${asked.small.slice(1)}` : givenReads(thing)}`;
  return { icon: thing.text !== null ? "comment" : pictures.length > 0 ? "eye" : "box", title: givenTitle(thing), small, id: `given-${thing.id.slice(0, 12)}`, body };
}

/** `p-wkc-given`: the list, for a task that was given something. Nothing else has it: the box of one that was not stands in The rest of it (`givenRest`). */
export function taskGiven(view) {
  const got = view.data?.given ?? null;
  if (got === null) return html``;
  if (got.unread) return wfCard({ title: GIVEN_WORDS.list, help: HELP, body: html`<p class="wf-sys__l">What it was given could not be read. The next refresh tries again.</p>` });
  const n = got.things?.length ?? got.count ?? 0;
  if (n + (got.newer ?? 0) === 0) return html``;
  if (view.role !== "operator" || got.things === undefined) return wfCard({ title: GIVEN_WORDS.list, help: HELP, body: html`<p class="wf-sys__l">${plural(n + (got.newer ?? 0), "thing")}. Operators see ${n === 1 ? "it" : "them"}.</p>` });
  const hosts = givenHostsOf(view.data?.snapshot);
  const live = hosts !== null ? new Map(hosts.map((h) => [h.name, h.given])) : null;
  const takes = takesOf(view);
  const newer = got.newer > 0 ? html`<p class="wf-sys__l">${plural(got.newer, "thing")} more ${got.newer === 1 ? "was" : "were"} given from a newer release. Update this console to see ${got.newer === 1 ? "it" : "them"}.</p>` : null;
  return wfCard({ title: GIVEN_WORDS.list, help: HELP, sub: GIVEN_WORDS.sub, body: html`${ui.ways([...got.things.map((thing) => thingRow(thing, view, live, canAct(view))), takes === null ? null : { icon: "plus", title: GIVEN_WORDS.more, small: GIVEN_WORDS.moreSmall, id: "task-give", body: boxOf(takes) }])}${newer}` });
}

/** The line of The rest of it that opens the box, for a task that was given nothing yet; null for who can give nothing. */
export function givenRest(view) {
  const takes = takesOf(view);
  if (takes === null || (view.data.given.things?.length ?? 0) + (view.data.given.newer ?? 0) > 0) return null;
  return { icon: "box", title: "What it was given", small: GIVEN_WORDS.none, id: "task-give", body: boxOf(takes) };
}
