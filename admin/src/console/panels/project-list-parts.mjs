/**
 * What the Projects list and a project's Overview both draw (issue #1363, the WorkProjects and WorkProject cards): a project's tag and its
 * members in short, what it paid against its share, and a health target in words. One module, so a number reads the same on both.
 *
 * NOT KNOWN IS SAID. A number nobody could read is "not known", and one that may be short "at least"; neither is ever 0.
 */
import { count, plural } from "./common.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { hrefOf } from "../addresses.mjs";
import { usd2 } from "../../panel.mjs";
import { projectSlot } from "./overview.mjs";
import { statusWordOf } from "../roadmap-status.mjs";
import { HEALTH_REASON_WORDS } from "./project-health.mjs";

export const operatorOf = (view) => view?.role === "operator";
/** Who a wait is for, in its reader's words. */
export const youOf = (view) => (operatorOf(view) ? "you" : "a person");
export const line = (words) => html`<p class="wf-sys__l">${words}</p>`;
export const card = ({ title, sub = null, end = null, mark = null, body }) => html`<div class="wf-card"><div class="wf-card__h">${mark}<h2>${title}</h2>${sub === null ? null : html`<span class="wf-card__sub">${sub}</span>`}${end === null ? null : html`<span class="wf-card__end">${end}</span>`}</div>${body}</div>`;
/** How long something has gone on, in its largest whole unit: "6 hours". */
const HOUR_MS = 3_600_000;
export const longAge = (ms) => (ms < HOUR_MS ? "under an hour" : ms < 2 * 24 * HOUR_MS ? plural(Math.floor(ms / HOUR_MS), "hour") : plural(Math.floor(ms / (24 * HOUR_MS)), "day"));
export const NEXT_TRY = "The next refresh tries again.";

/**
 * Whether a roadmap item's state (`itemStatuses`) waits for a person now, by Needs you's own rule, which that state is read by: a request a
 * council looks at first is in `council`, a To do a person holds until a day in `held` and one being answered in `running`, so none is in `parked`.
 */
export const forPersons = (status) => (status?.parked ?? []).length > 0;
/** Whether an item is with its council and nothing else of it waits for a person (`statusWordOf`). */
export const withItsCouncil = (status) => statusWordOf(status) === "council";

/** What is said of one, with the way to its votes: the list of Needs you that every request a council has stands in. */
export const NOT_YET = "No person has to decide it yet.";
export const itsCouncilLink = () => html`<a class="link" href="${`${hrefOf("parked")}#p-wtc-all`}">Its council</a>`;

/** A project's own tag, in its colour (`projectSlot`); a link where `href` is given. */
export function projectTag(id, s, href = null, wrap = null) {
  const slot = projectSlot(id, s);
  const cls = `wf-ptag${slot === null ? "" : ` wf-ptag--${slot}`}`;
  if (wrap !== null) return html`<a class="${wrap}" href="${href}"><span class="${cls}">${id}</span></a>`;
  return href === null ? html`<span class="${cls}">${id}</span>` : html`<a class="${cls}" href="${href}">${id}</a>`;
}

const FORGE_MEMBER = /^(?:github|gitlab|forgejo|azure):(.+)$/;
/** A project's members in short: its repositories by path, and how many folders, whose paths are places on a machine. */
export function membersShort(members, max = 3) {
  const list = (Array.isArray(members) ? members : []).map((m) => (typeof m === "string" ? m : m?.label)).filter((m) => typeof m === "string");
  const repos = list.flatMap((m) => FORGE_MEMBER.exec(m)?.[1] ?? []);
  const folders = list.length - repos.length;
  const shown = repos.slice(0, max);
  const parts = [...shown, ...(repos.length > shown.length ? [`${repos.length - shown.length} more`] : []), ...(folders === 0 ? [] : [folders === 1 ? "a folder" : `${folders} folders`])];
  return parts.length === 0 ? "no repository or folder" : parts.join(", ");
}

const WINDOW_WORDS = Object.freeze({ day: "Today", week: "This week", month: "This month" });
export const windowWords = (window) => WINDOW_WORDS[window] ?? WINDOW_WORDS.week;

const micros = (v) => (Number.isSafeInteger(v) ? v : null);
/**
 * A project's spend (`projectSpendOf`) as every page says it: `paid`, what its runs settled, in words; `held`, a sentence for what is held beside it,
 * or null for nothing; `heldKnown`; `plans`, a sentence for what plans carried, at list price and never in the amount, or null. Where what is held could not be read, a budget's count still has it in, and the sentence says that.
 * Nothing counted in a history that was not read whole is not known, never $0.00.
 */
export function spendWords(spend) {
  const settled = micros(spend?.settledMicros);
  const used = settled ?? micros(spend?.usedMicros);
  const held = micros(spend?.heldMicros);
  const known = used !== null && !(used === 0 && spend.floor === true);
  // What the machines that did say it hold, where not all of them did.
  const part = held === null ? micros(spend?.heldKnownMicros) ?? 0 : 0;
  return {
    used: known ? used : null, share: micros(spend?.shareMicros), paid: known ? `${spend.floor === true ? "at least " : ""}${usd2(used)}` : "not known", heldKnown: held !== null, taken: micros(spend?.usedMicros),
    held: used !== null && settled === null ? (part > 0 ? `At least ${usd2(part)} of it is only held for its runs that are going.` : "What of it is only held for its runs is not known.") : held === null ? (part > 0 ? `At least ${usd2(part)} more is held for its runs that are going.` : null) : held === 0 ? null : `${usd2(held)} more is held for its runs that are going.`,
    plans: micros(spend?.planListMicros) > 0 ? `Its runs on a plan are ${usd2(spend.planListMicros)} at list price, not paid.` : null,
    credit: micros(spend?.creditMicros) > 0 ? `The credit a plan includes paid ${usd2(spend.creditMicros)} more, which is on no bill.` : null,
    why: held !== null ? null : spend?.heldUnread !== true ? "Not every machine said what its runs hold." : spend.heldReadInPart === true ? "The machines were read in part." : "The machines could not be read.",
  };
}
/** What a project paid in the budget's window, against its share where it has one. The bar is what is gone of the share: a budget counts what is held for runs that go with what was paid. */
export function spendRow({ label, spend, brief = false }) {
  const { used, taken, share, paid } = spendWords(spend);
  const gone = used === null ? null : Math.max(used, taken ?? 0);
  const bar = gone !== null && share !== null && share > 0 ? ui.meter({ value: gone, max: share, label: gone > used ? `${label}: ${usd2(gone)} of ${usd2(share)} paid or held` : `${label}: ${paid} of ${usd2(share)}` }) : html`<span></span>`;
  return html`<div class="meterrow"><span class="meterrow__l">${label}${share === null || brief ? null : html`<small>of ${usd2(share)}</small>`}</span>${bar}<span class="meterrow__v">${paid}${share === null ? null : html` <span>/ ${usd2(share)}</span>`}</span></div>`;
}

// ---- health -----------------------------------------------------------------------------------------------------------------

const repoShort = (repo) => (typeof repo === "string" ? repo.slice(repo.indexOf(":") + 1) : "its repository");
const hours = (v) => (v < 1 ? "under an hour" : `${Math.floor(v)}h`);
export const healthAmount = (t, v) => (t.measure === "ci-red-hours" ? `${v}h` : t.measure === "oldest-open-days" ? plural(v, "day") : count(v));
const least = (t) => (t.atLeast ? "at least " : "");
const labelled = (t) => (t.label === null ? "open items" : `open items labelled ${t.label}`);

/** What a target says now, a sentence without its period: its last value where one is known, else what it measures. */
export function healthTitle(t) {
  const where = repoShort(t.repo);
  const v = t.value;
  if (t.measure === "ci-red-hours") return v === null ? `CI of ${where}` : v === 0 ? `CI of ${where} is green` : `CI of ${where} ${t.state === "unknown" ? "was" : "is"} red for ${least(t)}${hours(v)}`;
  if (t.measure === "open-items") return v === null ? `The ${labelled(t)} in ${where}` : v === 0 ? `No ${labelled(t)} in ${where}` : `${least(t)}${count(v)} ${v === 1 ? labelled(t).replace("items", "item") : labelled(t)} in ${where}`;
  if (t.measure === "oldest-open-days") return v === null ? `The oldest of the ${labelled(t)} in ${where}` : `Oldest of the ${labelled(t)} in ${where}: ${least(t)}${plural(Math.floor(v), "day")}`;
  return v === null ? `${t.probe ?? t.id ?? "its probe"}` : `${t.probe ?? t.id ?? "its probe"}: ${least(t)}${String(v)}`;
}
/** A target's bound: "at most 4h". */
export const healthBound = (t) => (t.max !== null ? (t.max === 0 ? "0" : `at most ${healthAmount(t, t.max)}`) : t.min !== null ? `at least ${healthAmount(t, t.min)}` : "not known");
/** Why a target's state is not known, in the words its Settings page has for it. */
export const healthUnknownWords = (t) => HEALTH_REASON_WORDS[t.unknown?.reason] ?? "why is not known";
/** The one line a project's card has for its health: `{ tone, words }`, an off target before an unknown one, and one that is not known never counted as met. */
export function healthShort(health, id) {
  if (health === null || health === undefined || health.state !== "read") return { tone: null, words: "Its health could not be read" };
  const targets = health.projects[id]?.targets ?? [];
  if (targets.length === 0) return { tone: null, words: "No health targets" };
  const off = targets.filter((t) => t.state === "off");
  const unknown = targets.filter((t) => t.state === "unknown");
  const more = off.length > 1 ? `, and ${off.length - 1} more off` : "";
  if (off.length > 0) return { tone: "attention", words: `${healthTitle(off[0])}, its target is ${healthBound(off[0])}${more}` };
  if (unknown.length > 0) return { tone: "idle", words: `${count(unknown.length)} of ${plural(targets.length, "health target")} not known` };
  return { tone: "ok", words: `${plural(targets.length, "health target")} met` };
}
/** A roadmap's mode as a project's card says it. */
export const ROADMAP_MODE_WORDS = Object.freeze({ advise: "its roadmap is advised", keep: "its roadmap is kept", drive: "its roadmap drives" });
