/**
 * Runs > Kept pages (issue #1271, the WorkKeptPages card): `/runs/kept-pages`, every page and file a run or an always-on
 * automation kept, newest first, whichever host keeps it. Three panels: `p-wkl-pins`, what Home has pinned,
 * with Unpin, `p-wkl-list`, the files with Open, and `p-wkl-hosts`, each host that was to be read and what came of it.
 *
 * THE FILES STAY ON THE HOST THAT KEPT THEM, so the list is asked for on each load (`fleet.keptFiles`): this console's
 * own store, and each other host the registry names over its artifacts channel. So a list can be short of a host, and the
 * page says it where it is: a host that did not answer is named beside the list, the list's foot counts the hosts it was
 * read from, and "nothing is kept" is said only where every host was read whole.
 *
 * WHO SEES WHAT. An operator and a viewer read the list, as both open a kept page. The files a run's request named (issue
 * #1405) are an operator's: any other list leaves them out before it is made, a viewer's and one an operator's fleet chat
 * reads alike (`keptFiles.requestFiles`, what the read asked for, never the reader's role). Such a list says so in one fixed
 * sentence and never that nothing is kept, in the same words whether there are any or not. An agent token opens no kept
 * file and is refused the page (`renderPage`).
 *
 * A file's name, a run's id and a host's name are text here, each held to its own charset by the reader; Open leads to
 * `/runs/kept`, which looks the file up again and draws it sealed. Nothing of a file is read for the list.
 */
import { artifactSizeText } from "@edgehero/pi-dispatch/artifacts-record";
import { WORKER_NAME_RE } from "@edgehero/pi-dispatch/config";
import { artifactPageHref } from "../../artifact-links.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { ARTIFACT_PINS_MAX } from "@edgehero/pi-dispatch/artifact-pins";
import { PINS_UNREAD_TEXT, pinStays, pinnedBy, subjectOf } from "./pins.mjs";
import { canAct, count, exactTimeHtml, msOf, timeHtml } from "./common.mjs";
import { wfCard } from "./frame.mjs";

export const KEPT_WORDS = Object.freeze({
  pins: "Pinned on Home",
  title: "Kept pages and files",
  sub: "Every page and file a run or an always-on automation kept, newest first. Each stays on the host that kept it.",
  empty: "Nothing is kept: no run or always-on automation has a file on any host that was read.",
  emptyBehind: "Nothing older is kept.",
  // For a list made without the files a request named: said the same whether or not there are any, so it tells of none.
  emptyShown: "No file this list may show is kept on any host that was read.",
  emptyShownBehind: "No older file this list may show is kept.",
  emptyShownPart: "No file this list may show is in what was read. What the hosts beside this list keep is not known.",
  emptyPart: "No file is in what was read. What the hosts beside this list keep is not known.",
  unreadable: "The list could not be read on this load. Reload to ask again.",
  requests: "Files a run's request named, or may have named, are not in this list: only an operator opening this page sees those.",
  // A time later than this console's clock: its host's was ahead, so it is no date, and it stands behind every other.
  ahead: "not to be trusted",
  notRunning: "A host whose worker is not running now is not asked.",
  retention: "How long a run's files are kept is a setting of the host that keeps them.",
  registryUnread: "Which hosts are running could not be read, so a host may be missing here without its name.",
  registryPartial: "Part of the list of running hosts could not be read, so a host may be missing here without its name.",
});

/** What came of a host that gave no list, by the reader's `why`. */
const HOST_WHY = Object.freeze({
  "no-answer": "did not answer in time. Reload to ask again.",
  busy: "was busy answering another list. Reload to ask again.",
  earlier: "runs an earlier release, which cannot list what it keeps. A run's own page still shows its files.",
  unreadable: "could not read its store, or sent a list this console cannot take.",
  "not-asked": "was not asked: one page asks a bounded number of hosts.",
});

const viewOf = (view) => view.data?.keptFiles ?? null;
const readWhole = (k) => k.registry === "read" && k.stopped.length === 0 && k.hosts.every((h) => h.state === "read" && !h.cut && h.unread === 0);

/** This list's page behind `next`, by its own cursor. */
function olderHref(next) {
  return hrefOf("kept-pages", { before: Date.parse(next.at), ...(next.run !== undefined ? { id: next.run } : { resident: next.resident }), name: next.name });
}

/** A file's kind by the type its manifest gives it, as `/runs/kept` draws it, and its icon. */
function kindOf(type) {
  if (type === "text/plain") return ["a page or text", "layers"];
  if (typeof type === "string" && type.startsWith("image/")) return ["an image", "eye"];
  return ["a download", "box"];
}

function rowHtml(e, self, now) {
  const run = typeof e.run === "string";
  const subject = run ? { id: e.run } : { resident: e.resident };
  // Every link names the host the row is of, this console's too: another can keep a file of this name for the same run.
  const href = artifactPageHref(subject, e.name, e.host === self && !WORKER_NAME_RE.test(self) ? null : e.host);
  const [kind, glyph] = kindOf(e.type);
  const whose = run
    ? html`<a class="link code" href="${`/run?id=${encodeURIComponent(e.run)}`}">${e.run}</a><small>${e.request === true ? "a run, operators only" : "a run"}</small>`
    : html`<a class="link" href="${hrefOf("resident", { name: e.resident })}">${e.resident}</a><small>${e.left === true ? "always on, no longer in its /pages" : "always on"}</small>`;
  const until = e.ahead === true ? "not known" : e.until !== null ? exactTimeHtml(msOf(e.until)) : run ? "no end set" : "while it is there";
  return html`<tr><td>${ui.icon(glyph, { size: "sm" })}</td><td class="kl-file"><span class="wt__t"><b><a class="sk-name" href="${href}">${e.name}</a></b><small>${kind}</small></span></td><td class="kl-whose"><span class="wt__r">${whose}</span></td><td class="kl-host"><span class="wt__r">${e.host}</span></td><td class="num kl-size">${artifactSizeText(e.size)}</td><td class="kl-at">${e.ahead === true ? KEPT_WORDS.ahead : timeHtml(msOf(e.at), now)}</td><td class="kl-until">${until}</td><td class="kl-open">${ui.btn({ kind: "sm", label: "Open", href, title: `Open ${e.name}` })}</td></tr>`;
}

/** What a list with no file on this page may say: that nothing is kept only where every host was read whole and every file asked for. */
function emptyWords(k, behind) {
  const all = k.requestFiles === true;
  if (!readWhole(k)) return all ? KEPT_WORDS.emptyPart : KEPT_WORDS.emptyShownPart;
  if (behind) return all ? KEPT_WORDS.emptyBehind : KEPT_WORDS.emptyShownBehind;
  return all ? KEPT_WORDS.empty : KEPT_WORDS.emptyShown;
}

/**
 * `p-wkl-pins`, what Home has pinned (issue #1192), the same on every console: each with who pinned it, how long it stays and Unpin, an operator's,
 * with its preview (issue #1706, Home draws the picture and the name alone). Not there where nothing is pinned.
 */
export function keptPins(view) {
  const read = view.data?.pins;
  if (read === undefined || read === null) return html``;
  if (read.unread) return wfCard({ title: KEPT_WORDS.pins, body: html`<p class="wf-sys__l">${PINS_UNREAD_TEXT}</p>` });
  const pins = Array.isArray(read.pins) ? read.pins : [];
  if (pins.length === 0) return html``;
  const rows = pins.map((pin) => {
    const [, glyph] = kindOf(pin.type);
    const gone = pin.gone === true;
    return { mark: glyph, title: html`${pin.name}<small>${pinnedBy(pin)}, ${pin.host}. ${pinStays(pin)}</small>`, href: gone ? null : artifactPageHref(subjectOf(pin), pin.name, pin.host), button: canAct(view) ? ui.actForm({ action: "artifact-unpin", hidden: [["pin", pin.id]], label: "Unpin", kind: ["sm"], icon: "minus" }) : null };
  });
  return wfCard({ title: KEPT_WORDS.pins, sub: `${count(pins.length)} of ${ARTIFACT_PINS_MAX}, on every console`, body: ui.lineList(rows, { say: true }) });
}

/** `p-wkl-list`: the files, newest first, how many hosts they were read from, and Newest and Older. */
export function keptList(view) {
  const k = viewOf(view);
  const card = (body) => wfCard({ title: KEPT_WORDS.title, sub: "newest first", body });
  if (k === null || k.unreadable === true) return card(html`<p class="wf-sys__l">${KEPT_WORDS.unreadable}</p>`);
  const behind = view.query?.after != null;
  const read = k.hosts.filter((h) => h.state === "read").length;
  const from = `${read === k.hosts.length ? `${count(read)} ${read === 1 ? "host" : "hosts"}` : `${count(read)} of ${count(k.hosts.length)} hosts`}`;
  const self = k.hosts.find((h) => h.self)?.name ?? null;
  const foot = k.entries.length > 0 ? `${count(k.entries.length)} ${k.entries.length === 1 ? "file" : "files"} on this page, read from ${from}.` : emptyWords(k, behind);
  const table = k.entries.length === 0 ? null : html`<div class="wt-wrap"><table class="wt wt--kept" aria-label="${KEPT_WORDS.title}"><thead><tr><th scope="col"><span class="sr">Kind</span></th><th scope="col">File</th><th scope="col">Whose</th><th scope="col">Host</th><th scope="col" class="num">Size</th><th scope="col">Kept</th><th scope="col">Until</th><th scope="col"><span class="sr">Open</span></th></tr></thead><tbody>${k.entries.map((e) => rowHtml(e, self, view.now))}</tbody></table></div>`;
  const pager = behind || k.next !== null ? ui.pager({ newer: behind ? hrefOf("kept-pages") : null, older: k.next === null ? null : olderHref(k.next), newerLabel: "Newest" }) : null;
  return card(html`${table}<div class="wr-foot"><p class="wf-sys__l">${foot}</p>${pager}</div>`);
}

const hostLine = (tone, name, words) => html`<li class="wf-sys"><span class="dot tone-${tone}"></span><span class="wf-say"><b>${name}</b> ${words}</span></li>`;

/** What a host that answered said, whole or not. */
function readWords(h) {
  const parts = [h.self ? "this console's host, read." : "read."];
  if (h.cut === "older") parts.push("It keeps more than it reads in one go, so its oldest files may be missing here.");
  else if (h.cut) parts.push("It could not look at everything it keeps in one go, so any of its files may be missing here, the newest too.");
  if (h.ahead > 0) parts.push(`${count(h.ahead)} ${h.ahead === 1 ? "file there has" : "files there have"} a time still to come: its clock was ahead when ${h.ahead === 1 ? "it was" : "they were"} kept, so the time is not to be trusted, and ${h.ahead === 1 ? "it is" : "they are"} listed last.`);
  if (h.unread > 0) parts.push(`${count(h.unread)} of its folders could not be read.`);
  return parts.join(" ");
}

/** `p-wkl-hosts`: every host this list is of, what came of each, and who sees what. */
export function keptHosts(view) {
  const k = viewOf(view);
  const lines = k === null || k.unreadable === true ? null : html`<ul class="wf-lines">${k.hosts.map((h) => (h.state === "read" ? hostLine(h.cut || h.unread > 0 || h.ahead > 0 ? "attention" : "ok", h.name, readWords(h)) : hostLine("attention", h.name, HOST_WHY[h.why] ?? HOST_WHY.unreadable)))}${k.stopped.map((name) => hostLine("attention", name, "is not running now, and runs of late kept files there. They are listed once it runs again, until its retention removes them."))}</ul>`;
  const registry = k?.registry === "unread" ? html`<p class="wf-sys__l">${KEPT_WORDS.registryUnread}</p>` : k?.registry === "partial" ? html`<p class="wf-sys__l">${KEPT_WORDS.registryPartial}</p>` : null;
  return wfCard({ title: "Where they are", body: html`${lines}${registry}${lines === null || k.requestFiles === true ? null : html`<p class="wf-sys__l">${KEPT_WORDS.requests}</p>`}<p class="wf-sys__l">${KEPT_WORDS.notRunning} ${KEPT_WORDS.retention}</p>` });
}
