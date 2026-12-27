/**
 * What every page that draws outcomes shares (issue #1308): the Outcomes page, Runs' aside, an automation's Overview. Each draws the one
 * report's numbers, and a number nobody can vouch for is no number: where a run may be missing (`short`), a count is at least what it
 * says and a zero is "not known".
 */
import { outcomeCount } from "../../outcomes-view.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { NO_CHANGE_WORD } from "../outcome-words.mjs";
import { durText, plural } from "./common.mjs";
import { NOT_KNOWN, creditOf, facts, note, say, usd, wholeTime } from "./spend-parts.mjs";

/** What an agent's token reads in place of numbers by repository. */
export const NO_REPOSITORY = "An agent's token reads no repository";
/** Why there is no number at all, by the report's own state: a sentence each, none of them a zero. */
export const OUTCOME_STATES = Object.freeze({
  unavailable: ["fix", "Could not be read", "What the runs delivered could not be read now. No number is drawn, nor a zero. Reload to try again."],
  off: [null, "Not followed", "This console's own machine does not follow what its runs deliver, and nothing is kept from any other."],
  "not-started": [null, "Not followed yet", "A worker of this release starts it by itself, for the runs that end from then on. Nothing is read back for a run from before."],
  withheld: [null, NO_REPOSITORY, "So a page narrowed to one has no numbers."],
});

// ---- a number ------------------------------------------------------------------------------------------------------------------

/** A count as it may be said: "≥3" where a run may be missing, "not known" for a zero nobody can vouch for. */
export function countText(n, floor) {
  const c = outcomeCount(n, floor);
  return c.n === null ? NOT_KNOWN : `${c.atLeast ? "≥" : ""}${c.n}`;
}
const pct = (n, all) => `${Math.round((100 * n) / all)}%`;
const beside = (parts) => parts.filter((p) => p !== null).join("; ") || null;
/** The mean cost of a merged one, and what it leaves out: those with no known cost, and those a run nobody followed may add to. */
function costOf(n, micros) {
  if (n.merged === 0) return null;
  const parts = [n.costUnknown > 0 ? `${n.costUnknown} of ${n.merged} with no known cost` : null, n.costInDoubt > 0 ? "in part" : null];
  return { text: micros === null ? NOT_KNOWN : usd(micros), under: beside(parts) };
}
/** Whether a merge is counted that nobody can say this of: then a count of the rest is at least that many. */
const floors = (n, short) => ({ count: short, after: short || n.afterUnknown > 0, touch: short || n.touchUnknown > 0 });
/** What a missing count reads where nothing was merged: nothing to be a share of, or not known. */
const noneMerged = (short) => (short ? NOT_KNOWN : "none merged");

/** The numbers of a card, one rule for the page and for what other pages draw of it: `[{ key, title, value, under, tone }]`. */
export function outcomeNumbers(n, { short, onPulls = null }) {
  const f = floors(n, short);
  const decided = n.merged + n.closedUnmerged;
  const unsaid = n.pullRequests - decided - n.open;
  const passes = n.merged - n.firstPassUnknown;
  const timed = n.merged - n.timeToMergeUnknown;
  const paid = costOf(n, n.costPerMergedMicros);
  const plans = costOf(n, n.notionalPerMergedMicros);
  const ofMerged = `of ${n.merged} merged`;
  const seen = short ? " seen" : "";
  return [
    { key: "pulls", title: "Pull requests", n: n.pullRequests, value: countText(n.pullRequests, f.count), under: onPulls === null ? null : `worked on by ${onPulls} of ${plural(n.runs, "run")}` },
    { key: "merged", title: "Merged", n: n.merged, value: countText(n.merged, f.count), under: beside([[[n.closedUnmerged, "closed unmerged"], [n.open, "open"]].filter(([k]) => k > 0 || !short).map(([k, words]) => `${countText(k, f.count)} ${words}`).join(", ") || null, unsaid > 0 ? `${unsaid} not known` : null]), tone: n.merged > 0 ? "ok" : null },
    { key: null, title: "Merge share", value: decided === 0 ? (short ? NOT_KNOWN : "none decided") : pct(n.merged, decided), under: decided === 0 ? null : `${n.merged} of ${decided} decided${seen}` },
    { key: "first-pass", title: "First pass", n: n.firstPass, value: n.merged === 0 ? noneMerged(short) : passes === 0 ? NOT_KNOWN : pct(n.firstPass, passes), under: passes === 0 ? null : beside([`${n.firstPass} of ${passes} merged${seen}`, n.firstPassUnknown > 0 ? `${n.firstPassUnknown} not known` : null]) },
    { key: null, title: "Time to merge", value: timed === 0 ? (n.merged === 0 ? noneMerged(short) : NOT_KNOWN) : durText(n.timeToMergeMs), under: timed === 0 ? null : timed === 1 ? "of one" : `the middle one of ${timed}` },
    { key: null, title: "Paid, each merged", value: paid === null ? noneMerged(short) : paid.text, under: paid === null ? null : beside([n.creditPerMergedMicros > 0 ? `and ${creditOf(n.creditPerMergedMicros)}` : null, paid.under]) ?? "every run on it", noCost: n.costUnknown > 0 },
    { key: null, title: "On plans, each merged", value: plans === null ? noneMerged(short) : plans.text, under: plans === null ? null : "at list price, not paid" },
    { key: "no-touch", title: "Merged with no touch", n: n.mergedNoTouch, value: n.merged === 0 ? noneMerged(short) : countText(n.mergedNoTouch, f.touch), under: n.merged === 0 ? null : beside([`${ofMerged}: no person in any of its runs`, n.touchUnknown > 0 ? `${n.touchUnknown} not known` : null]) },
    { key: "no-change", title: NO_CHANGE_WORD, n: n.noChange, value: countText(n.noChange, f.count), under: `of ${plural(n.completed, "completed run")}${seen}` },
    { key: "reverted", title: "Reverted", n: n.reverted, value: n.merged === 0 ? noneMerged(short) : countText(n.reverted, f.after), under: n.merged === 0 ? null : beside([ofMerged, n.afterUnknown > 0 ? `${n.afterUnknown} not known` : null]), tone: n.reverted > 0 ? "attention" : null },
    { key: "checks-failed", title: "Checks failed after", n: n.checksFailed, value: n.merged === 0 ? noneMerged(short) : countText(n.checksFailed, f.after), under: n.merged === 0 ? null : "on the merge commit", tone: n.checksFailed > 0 ? "attention" : null },
    { key: "stable", title: "Stable", n: n.stable, value: n.merged === 0 ? noneMerged(short) : countText(n.stable, f.after), under: n.merged === 0 ? null : beside(["7 days on", n.watching > 0 ? `${n.watching} still watched` : null]) },
  ];
}

// ---- a card on another page ----------------------------------------------------------------------------------------------------

const TITLES = Object.freeze({ merged: "Merged", pass: "First pass", touch: "Merged with no touch", reverted: "Reverted", none: NO_CHANGE_WORD, paid: "Paid, each merged", plans: "On plans, each merged" });
/** A number and what is beside it as one line: "24, 1 closed unmerged", "1 of 24 merged". */
const inLine = (x) => (x.under === null || x.under === undefined ? x.value : `${x.value}${x.under.startsWith("of ") && x.value !== NOT_KNOWN ? " " : ", "}${x.under}`);
/** What the numbers of `o` miss, a line each, or null: the full list stands on Outcomes. */
export function outcomeMisses(o) {
  const said = [
    o.short ? "Some of what ran may be missing, so a count is at least (≥) what it says, and a zero is not known." : null,
    o.followedHere ? null : "This console's own machine does not follow its runs, so what they deliver is in none of it.",
    o.coverage.cut ? html`These begin at ${wholeTime(o.coverage.fromMs)}: what ran before is in none of them.` : null,
    o.coverage.elsewhere.length > 0 ? "Runs on GitLab and Azure DevOps are not followed yet, so they are in none of it." : null,
  ].filter((x) => x !== null);
  return said.length === 0 ? null : html`${said.map((x) => note(x))}`;
}
/**
 * The body of a card that draws `which` of the numbers of `o` (`outcomesView`), for a page that is not Outcomes: `about` the one sentence
 * that says what they are of, `more` its own rows. With no number to draw it says why, in the report's own sentence.
 */
export function outcomeCardBody(o, which, { about, more = [], unread = OUTCOME_STATES.unavailable } = {}) {
  const rows = (own) => (own.length + more.length === 0 ? null : facts([...own, ...more]));
  if (o === null || o === undefined || o.state !== "ready") {
    const [kind, title, text] = o?.state === "unavailable" ? unread : OUTCOME_STATES[o?.state] ?? unread;
    return html`<article class="stt">${ui.mark(kind)}<div><b>${title}</b><p>${text}</p></div></article>${rows([])}`;
  }
  if (o.totals.runs === 0) return html`${say(o.short ? "No run that is followed ended in these days. Whether others did is not known." : "No run that is followed ended in these days.")}${rows([])}${outcomeMisses(o)}`;
  const all = new Map(outcomeNumbers(o.totals, o).map((x) => [x.title, x]));
  return html`${rows(which.map((key) => all.get(TITLES[key])).filter((x) => x.title !== TITLES.plans || x.value !== usd(0)).map((x) => [x.title, inLine(x)]))}${about === undefined ? null : note(about(countText(o.totals.pullRequests, o.short), o.totals.pullRequests))}${outcomeMisses(o)}`;
}
