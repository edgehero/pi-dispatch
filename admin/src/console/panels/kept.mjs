/**
 * Runs > Kept pages (issue #1271; calm since issue #1713, the WorkKeptPagesCalm card): `/runs/kept-pages`, every page and file a run or an
 * always-on automation kept, newest first, whichever host keeps it. In sight: `p-wklc-grid`, a small picture of each file with who made it and
 * until when it is kept; `p-wklc-away`, the hosts whose files may be missing; `p-wklc-rest`, the ways on. Behind its lines: `p-wklc-xpins`, what Home has pinned, with Unpin, `p-wklc-xtable`, the
 * files as a table with sizes and hosts, and `p-wklc-xhosts`, each host that was to be read and what came of it.
 *
 * A PICTURE IS THE FILE ITSELF, small: an image from `/api/artifact`, a page or a text from the sealed frame (`/api/artifact/frame`) in an
 * `iframe` whose own sandbox allows nothing, so no script of a page runs here whatever this host's settings are. Each loads when it comes in
 * sight (`loading="lazy"`), and one too large for that, or whose kind has no picture, is drawn as its kind. REJECTED: a picture made when a file
 * is kept, which every host of an earlier release would have none of, and which is one more thing of an agent's to store.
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
 * `/runs/kept`, which looks the file up again and draws it sealed. Nothing of a file is read for the list itself.
 */
import { artifactSizeText } from "@edgehero/pi-dispatch/artifacts-record";
import { WORKER_NAME_RE } from "@edgehero/pi-dispatch/config";
import { artifactPageHref } from "../../artifact-links.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { PROJECT_ID_RE } from "@edgehero/pi-dispatch/projects";
import { ARTIFACT_PINS_MAX } from "@edgehero/pi-dispatch/artifact-pins";
import { artifactFileHref, artifactFrameHref } from "../../artifact-links.mjs";
import { PINS_UNREAD_TEXT, pinStays, pinnedBy, subjectOf } from "./pins.mjs";
import { canAct, count, dayText, exactTimeHtml, msOf, timeHtml } from "./common.mjs";
import { jobTitle, operatorOf } from "./fleet-parts.mjs";
import { wfCard } from "./frame.mjs";

export const KEPT_WORDS = Object.freeze({
  pins: "Pinned on Home",
  title: "Kept pages and files",
  sub: "What pi made and kept: pages, pictures and files.",
  empty: "Nothing is kept: no run or always-on automation has a file on any host that was read.",
  emptyBehind: "Nothing older is kept.",
  // For a list made without the files a request named: said the same whether or not there are any, so it tells of none.
  emptyShown: "No file this list may show is kept on any host that was read.",
  emptyShownBehind: "No older file this list may show is kept.",
  emptyShownPart: "No file this list may show is in what was read. What the hosts beside this list keep is not known.",
  emptyPart: "No file is in what was read. What the hosts beside this list keep is not known.",
  unreadable: "The list could not be read on this load. Reload to ask again.",
  seen: "An operator and a viewer open every page here. An agent token opens none.",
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
function olderHref(next, more = {}) {
  return hrefOf("kept-pages", { ...more, before: Date.parse(next.at), ...(next.run !== undefined ? { id: next.run } : { resident: next.resident }), name: next.name });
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
 * `p-wklc-xpins`, what Home has pinned (issue #1192), the same on every console: each with who pinned it, how long it stays and Unpin, an operator's,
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

/** What this page was narrowed to: `mine` the files of its project, `kept` those of its kind too, and `pick` that narrowing as a query, changed by `over`. */
function narrowed(view, k) {
  const { show = null, project = null } = view.query ?? {};
  const mine = k.entries.filter((e) => project === null || projectOf(view, e) === project);
  return { show, project, mine, kept: mine.filter((e) => show === null || showOf(e) === show), pick: (over = {}) => Object.fromEntries(Object.entries({ show, project, ...over }).filter(([, v]) => v !== null)) };
}
const NONE_HERE = "None of the files on this page is one of these.";

/** `p-wklc-xtable`: the same files as a table, newest first, how many hosts they were read from, and Newest and Older. */
export function keptList(view) {
  const k = viewOf(view);
  const card = (body) => wfCard({ title: "As a table", sub: "newest first", body });
  if (k === null || k.unreadable === true) return card(html`<p class="wf-sys__l">${KEPT_WORDS.unreadable}</p>`);
  const behind = view.query?.after != null;
  const read = k.hosts.filter((h) => h.state === "read").length;
  const from = `${read === k.hosts.length ? `${count(read)} ${read === 1 ? "host" : "hosts"}` : `${count(read)} of ${count(k.hosts.length)} hosts`}`;
  const self = k.hosts.find((h) => h.self)?.name ?? null;
  const { show, project, kept, pick } = narrowed(view, k);
  const of = show === null && project === null ? "" : ` of ${count(k.entries.length)}`;
  const foot = k.entries.length === 0 ? emptyWords(k, behind) : kept.length === 0 ? NONE_HERE : `${count(kept.length)}${of} ${k.entries.length === 1 ? "file" : "files"} on this page, read from ${from}.`;
  const table = kept.length === 0 ? null : html`<div class="wt-wrap"><table class="wt wt--kept" aria-label="${KEPT_WORDS.title}"><thead><tr><th scope="col"><span class="sr">Kind</span></th><th scope="col">File</th><th scope="col">Whose</th><th scope="col">Host</th><th scope="col" class="num">Size</th><th scope="col">Kept</th><th scope="col">Until</th><th scope="col"><span class="sr">Open</span></th></tr></thead><tbody>${kept.map((e) => rowHtml(e, self, view.now))}</tbody></table></div>`;
  const pager = behind || k.next !== null ? ui.pager({ newer: behind ? `${hrefOf("kept-pages", pick())}#p-wklc-xtable` : null, older: k.next === null ? null : `${olderHref(k.next, pick())}#p-wklc-xtable`, newerLabel: "Newest" }) : null;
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

/** `p-wklc-xhosts`: every host this list is of, what came of each, and who sees what. */
export function keptHosts(view) {
  const k = viewOf(view);
  const lines = k === null || k.unreadable === true ? null : html`<ul class="wf-lines">${k.hosts.map((h) => (h.state === "read" ? hostLine(h.cut || h.unread > 0 || h.ahead > 0 ? "attention" : "ok", h.name, readWords(h)) : hostLine("attention", h.name, HOST_WHY[h.why] ?? HOST_WHY.unreadable)))}${k.stopped.map((name) => hostLine("attention", name, "is not running now, and runs of late kept files there. They are listed once it runs again, until its retention removes them."))}</ul>`;
  const registry = k?.registry === "unread" ? html`<p class="wf-sys__l">${KEPT_WORDS.registryUnread}</p>` : k?.registry === "partial" ? html`<p class="wf-sys__l">${KEPT_WORDS.registryPartial}</p>` : null;
  return wfCard({ title: "Who sees what, and where they are", body: html`${lines}${registry}${lines === null || k.requestFiles === true ? null : html`<p class="wf-sys__l">${KEPT_WORDS.requests}</p>`}${[KEPT_WORDS.seen, KEPT_WORDS.notRunning, KEPT_WORDS.retention].map((words) => html`<p class="wf-sys__l">${words}</p>`)}` });
}

// ---- the page itself (issue #1713): a small picture of each file ------------------------------------------------------------------

/** The most files drawn with a picture; the page's others are in the table. */
export const KEPT_FIRST = 12;
/** The largest file a picture is made of: past it the file is drawn as its kind, since a picture 196 px wide is not worth its weight. */
export const KEPT_PICTURE_MAX_BYTES = 2 * 1024 * 1024;
/** What the row of kinds offers: a page is a text with an HTML page's name, a picture is an image, and a file is the rest. */
export const KEPT_SHOWS = Object.freeze({ pages: "Pages", pictures: "Pictures", files: "Files" });
const showOf = (e) => (typeof e.type === "string" && e.type.startsWith("image/") ? "pictures" : e.type === "text/plain" && /\.html?$/i.test(e.name) ? "pages" : "files");

const hrefHost = (e, self) => (e.host === self && !WORKER_NAME_RE.test(self) ? null : e.host);
/** The run's record that names a file's task and project, where this page's load read it (`data.runNames`). */
const runOf = (view, e) => (typeof e.run === "string" ? view.data?.runNames?.[e.run] ?? null : null);
const projectOf = (view, e) => { const p = runOf(view, e)?.project; return typeof p === "string" && PROJECT_ID_RE.test(p) ? p : null; };

/** A file's picture: itself where it has one, else its kind. */
function pictureOf(e, self) {
  const subject = typeof e.run === "string" ? { id: e.run } : { resident: e.resident };
  const small = Number.isFinite(e.size) && e.size > 0 && e.size <= KEPT_PICTURE_MAX_BYTES;
  if (small && showOf(e) === "pictures") return html`<span class="kpg-p"><img src="${artifactFileHref(subject, e.name, hrefHost(e, self))}" alt="" loading="lazy"></span>`;
  if (small && e.type === "text/plain") return html`<span class="kpg-p"><iframe src="${artifactFrameHref(subject, e.name, hrefHost(e, self))}" sandbox="" referrerpolicy="no-referrer" loading="lazy" tabindex="-1" aria-hidden="true" title="${e.name}"></iframe></span>`;
  return html`<span class="kpg-p">${ui.icon(kindOf(e.type)[1])}</span>`;
}
/** Until when a file is kept, in the words of who keeps it. */
function untilOf(e, now) {
  if (e.ahead === true) return "until when is not known";
  if (e.until !== null) return `until ${dayText(msOf(e.until), now)}`;
  return typeof e.run === "string" ? "with no end set" : `for as long as ${e.resident} keeps it`;
}
function tileOf(view, e, self) {
  const run = typeof e.run === "string";
  const by = !run ? e.resident : runOf(view, e) === null ? e.run : jobTitle(view, runOf(view, e));
  return html`<li><a href="${artifactPageHref(run ? { id: e.run } : { resident: e.resident }, e.name, hrefHost(e, self))}">${pictureOf(e, self)}<b>${e.name}</b><small>${by}, ${e.ahead === true ? "when is not known" : timeHtml(msOf(e.at), view.now)}</small><small>${untilOf(e, view.now)}${e.request === true ? ", operators only" : ""}</small></a></li>`;
}

/** `p-wklc-grid`: this page's files, each with a small picture of itself; a kind or a project narrows them. */
export function keptGrid(view) {
  const k = viewOf(view);
  const note = (text) => html`<p class="wf-sys__l">${text}</p>`;
  if (k === null || k.unreadable === true) return wfCard({ title: "Newest first", body: note(KEPT_WORDS.unreadable) });
  const { show, project, mine, kept, pick } = narrowed(view, k);
  const after = view.query?.after ?? null;
  const at = after === null ? {} : { before: Date.parse(after.at), ...(after.run !== undefined ? { id: after.run } : { resident: after.resident }), name: after.name };
  const self = k.hosts.find((h) => h.self)?.name ?? null;
  const behind = after !== null;
  const chip = (words, over, on) => html`<a class="chip${on ? " chip--on" : ""}" href="${hrefOf("kept-pages", { ...at, ...pick(over) })}"${on ? html` aria-current="page"` : null}>${words}</a>`;
  const kinds = Object.entries(KEPT_SHOWS).map(([key, words]) => [key, words, mine.filter((e) => showOf(e) === key).length]).filter(([key, , n]) => n > 0 || key === show);
  const projects = [...new Set([...k.entries.map((e) => projectOf(view, e)), project])].filter((p) => p !== null).sort();
  const seg = projects.length === 0 ? null : html`<div class="seg" role="group" aria-label="Project">${[null, ...projects].map((p) => html`<a href="${hrefOf("kept-pages", { ...at, ...pick({ project: p }) })}"${p === project ? html` aria-current="page"` : null}>${p ?? "Every project"}</a>`)}</div>`;
  // A page holds a bounded number of files, so with more before or after it a count is of this page alone.
  const n_ = (n) => `${count(n)}${behind || k.next !== null ? "+" : ""}`;
  const row = k.entries.length === 0 && show === null && project === null ? null : html`<div class="flt flt--in"><div class="gl-pick" role="group" aria-label="Which kind">${chip(`All ${n_(mine.length)}`, { show: null }, show === null)}${kinds.map(([key, words, n]) => chip(`${words} ${n_(n)}`, { show: key }, key === show))}</div>${seg}</div>`;
  const more = kept.length - KEPT_FIRST;
  const pager = behind || k.next !== null ? ui.pager({ newer: behind ? hrefOf("kept-pages", pick({})) : null, older: k.next === null ? null : olderHref(k.next, pick({})), newerLabel: "Newest" }) : null;
  const none = k.entries.length === 0 ? emptyWords(k, behind) : NONE_HERE;
  return wfCard({ title: behind ? "Older ones" : "Newest first", end: html`<a class="link" href="#p-wklc-xtable">As a table</a>`, body: html`${row}${kept.length === 0 ? note(none) : html`<ul class="kpg">${kept.slice(0, KEPT_FIRST).map((e) => tileOf(view, e, self))}</ul>`}${more > 0 ? html`<a class="cl-more" href="#p-wklc-xtable">${count(more)} more</a>` : null}${pager}` });
}

/** `p-wklc-away`: every host this list may be short of, in short; nothing where all of them were read whole. */
export function keptAway(view) {
  const k = viewOf(view);
  if (k === null || k.unreadable === true) return html``;
  const SHORT = { "no-answer": "it did not answer in time", busy: "it was busy with another list", earlier: "its release cannot list what it keeps", "not-asked": "one page asks a bounded number of machines" };
  const rows = [
    ...k.hosts.filter((h) => h.state !== "read").map((h) => ({ mark: "clock", title: `What ${h.name} keeps`, small: SHORT[h.why] ?? "its store could not be read", href: "#p-wklc-xhosts" })),
    ...k.hosts.filter((h) => h.state === "read" && (h.cut || h.unread > 0)).map((h) => ({ mark: "clock", title: `Some of what ${h.name} keeps`, small: h.cut === "older" ? "it keeps more than it reads in one go" : "not all of it could be read", href: "#p-wklc-xhosts" })),
    ...k.stopped.map((name) => ({ mark: "fleet", title: `What ${name} keeps`, small: "it is not running now", href: "#p-wklc-xhosts" })),
    ...(k.registry === "read" ? [] : [{ mark: "clock", title: "What other machines keep", small: "which of them run could not be read", href: "#p-wklc-xhosts" }]),
  ];
  if (rows.length === 0) return html``;
  const { show, project } = view.query ?? {};
  return wfCard({ title: "Not in this list", end: ui.btn({ kind: ["sm"], icon: "rerun", label: "Ask again", href: hrefOf("kept-pages", Object.fromEntries(Object.entries({ show, project }).filter(([, v]) => typeof v === "string"))) }), body: ui.lineList(rows, { say: true }) });
}

/** `p-wklc-rest`: the ways on. */
export function keptRest(view) {
  const pins = view.data?.pins;
  const read = pins && !pins.unread && Array.isArray(pins.pins);
  return wfCard({ title: ui.REST_TITLE, body: ui.ways([
    { icon: "clock", title: "How long files are kept", small: "a setting of each machine", href: "#p-wklc-xhosts" },
    { icon: "layers", title: "Pinned on Home", small: read ? `${count(pins.pins.length)} of ${count(ARTIFACT_PINS_MAX)}` : "not known", href: read && pins.pins.length === 0 ? null : "#p-wklc-xpins" },
    { icon: "eye", title: "Who sees what", small: operatorOf(view) ? "a request's files are yours alone" : null, href: "#p-wklc-xhosts" },
  ]) });
}

/** The runs whose files a page of the list shows, for the one read of their records (`pages.mjs`). */
export const keptRunIds = (k) => [...new Set((Array.isArray(k?.entries) ? k.entries : []).map((e) => e.run).filter((id) => typeof id === "string"))];
