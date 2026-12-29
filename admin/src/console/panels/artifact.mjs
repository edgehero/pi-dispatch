/**
 * A kept file inside the console (issue #1192; calm since issue #1713: the WorkKeptPageCalm card):
 * `/runs/kept?id=<run>&name=<file>[&host=]` or `?resident=<name>&name=<file>[&host=]`. The console's header and title
 * around it; the file itself in a frame the console never draws into, from `/api/artifact/frame`, which serves text alone
 * and is sealed twice (artifact-api.mjs). In sight (issue #1713, the WorkKeptPageCalm card):
 *
 *   - `p-wkpc-page`, the box a page's ask fills and the frame, or the image, or why there is nothing to show, and one line under it that says
 *     what the frame allows here. A page's button opens that action's own preview in this panel, above the frame (`askAction`, script.mjs), so
 *     the box and the frame are one panel's;
 *   - `p-wkpc-about`, whose it is, where and until when it is kept, its pin and Download; `p-wkpc-also`, what is kept with it;
 *   - `p-wkpc-rest`, the ways on, with how many messages of the page were dropped once one was.
 *
 * And what its lines open: `p-wkpc-xask`, what a page's button may send, for a page whose scripts run here; `p-wkpc-xside`, how a page is drawn
 * and who sees what; `p-wkpc-xstates`, every state a kept page can be in.
 *
 * The page reads the file's manifest entry, never its bytes (`artifactEntry`, pages.mjs): its type decides how it is
 * drawn (text in the frame, an image drawn whole, anything else a download). Whether an HTML page in the frame is drawn
 * as one, and whether its scripts run, is the frame's answer to decide from the bytes; the strip above it says which of
 * the three this console's host allows, in the settings' own words.
 *
 * A viewer opens it as an operator does. An agent token is refused the page (`renderPage`), as it is the file (#1177). A
 * file a request of the run named (issue #1405) is an operator's alone: for anyone else the page says so and holds neither
 * the file nor an address of it, nor its name among what is kept beside another, and for an operator it offers no Pin,
 * which would put the file before every viewer.
 */
import { artifactPinId } from "@edgehero/pi-dispatch/artifact-pins";
import { artifactSizeText } from "@edgehero/pi-dispatch/artifacts-record";
import { keptAhead } from "@edgehero/pi-dispatch/artifacts-channel";
import { artifactFileHref, artifactFrameHref, artifactPageHref } from "../../artifact-links.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { canAct, count, exactTimeHtml, timeHtml } from "./common.mjs";
import { askedBox } from "../page-asked-box.mjs";
export { ARTIFACT_ASK_READ_ONLY, ARTIFACT_ASK_VIEWER } from "../page-asked-box.mjs";
import { wfCard } from "./frame.mjs";
import { pinControl, pinnedBy } from "./pins.mjs";

/** The states the page draws (docs/console.md's table, console-doc-tables.test.mjs). */
export const ARTIFACT_PAGE_STATES = Object.freeze(["kept", "missing", "expired", "elsewhere", "operators", "no-run", "unread"]);

const subjectOf = (q) => (typeof q?.resident === "string" ? { resident: q.resident } : { id: q?.id });

const say = (text) => html`<p class="wf-sys__l">${text}</p>`;
const strip = (glyph, text) => html`<p class="kp-n">${ui.icon(glyph, { size: "sm" })}<span>${text}</span></p>`;

/**
 * What the frame allows, in one line under it, by this console's two settings (`PI_ARTIFACTS_RENDER_HTML`, `PI_ARTIFACTS_SCRIPTS`). `page`
 * is whether its name says it is an HTML page: any text file that holds one is drawn as one. How a page is drawn (`p-wkpc-xside`) has the rest.
 */
export function artifactStrip(settings, { acts = true, page = true } = {}) {
  const mode = artifactMode(settings);
  // What a file holds decides how it is drawn, and its name says only what to expect.
  if (!page) return strip("info", `It is shown as its text.${mode === "text" ? "" : ` If it holds a page, it is sealed${mode === "scripts" ? " and its buttons only ask" : ", and drawn without its scripts"}.`}`);
  if (mode === "scripts") return strip("shield", acts ? "It is sealed. Its buttons only ask, and you confirm each one here." : "It is sealed. Its buttons only ask, and nothing is sent from here.");
  if (mode === "drawn") return strip("shield", "It is sealed, and drawn without its scripts.");
  return strip("info", "It is shown as its text. Settings can have pages drawn as pages.");
}

/** Which of the three this console's settings allow: `scripts`, `drawn` (no scripts) or `text`. */
function artifactMode(settings) {
  if (settings?.renderHtml !== true) return "text";
  return settings?.scripts === true ? "scripts" : "drawn";
}

/** What anyone but an operator reads of a file a request named (issue #1405). */
export const ARTIFACT_REQUEST_TEXT = "This file is part of a request, so only an operator opens it.";
/** The same where the run's request could not be read, so every file it kept is an operator's. */
export const ARTIFACT_UNREAD_TEXT = "This run's request could not be read, so only an operator opens the files it kept.";

/** The same where the run's record leaves open which files its request named, by the reader's `requestDoubt` (issue #1271). */
export const ARTIFACT_DOUBT_TEXT = Object.freeze({
  images: "This run's request shows images, and nothing says which of these files they are, so only an operator opens them.",
  record: "This run's record could not be read, so whether its request named this file is not known, and only an operator opens it. Reload to ask again.",
});


/** Why another host's file cannot be shown now, by the reader's `why`. */
function elsewhereText(host, why) {
  const where = host ?? "the host that keeps it";
  if (why === "not-running") return `${where} is not running now; this file shows here once it runs again, until its retention removes it.`;
  if (why === "busy") return `${where} is busy sending other files; reload to ask again.`;
  if (why === "earlier") return `${where} runs an earlier version, which cannot send a resident's pages.`;
  return `${where} did not answer in time, or runs an earlier version that cannot send files; reload to ask again.`;
}

/** The same where no record says that the run kept a file: only the link does, so nothing is promised. */
function recordlessText(e) {
  const where = e.host ?? "the host the link names";
  const why = { "not-running": "is not running now", busy: "is busy sending other files" }[e.why] ?? "did not answer in time, or runs an earlier version that cannot send files";
  return `Not known: ${e.record === "gone" ? "no record of this run is kept" : "this run's record could not be read"}, and ${where} ${why}. Reload to ask again.`;
}

/** Why there is no file to show, in a sentence, or null for one that is kept. */
function whyNotText(e, subject) {
  if (e === null || !ARTIFACT_PAGE_STATES.includes(e.state) || e.state === "unread") return "Not known: this file could not be read on this load; reload to ask again.";
  if (e.state === "no-run") return "No run with this id is kept on this host or in the fleet's run mirror.";
  if (e.state === "missing") return `No longer kept: ${e.host ?? "this host"} keeps no file of this name for ${subject.resident ?? subject.id}.`;
  if (e.state === "expired") return `No longer kept: ${e.host ?? "this host"} removed this run's files after its retention (PI_ARTIFACTS_RETENTION_DAYS).`;
  if (e.state === "operators") return ARTIFACT_DOUBT_TEXT[e.requestDoubt] ?? (e.requestUnread === true ? ARTIFACT_UNREAD_TEXT : ARTIFACT_REQUEST_TEXT);
  if (e.state === "elsewhere") return e.record === undefined ? elsewhereText(e.host, e.why) : recordlessText(e);
  return null;
}

const entryOf = (view) => view.data?.artifactEntry ?? null;
/** The host this page's own links name (issue #1271): the one its address named, or another host the file is on. */
const linkHost = (view, e) => (e?.remote === true || typeof view.query?.host === "string" ? e?.host ?? null : null);
/** What a time says that no clock can have written yet: the host's was ahead, so nothing it wrote is a date. */
export const ARTIFACT_CLOCK_TEXT = "not to be trusted: the host's clock was ahead";

/** `p-wkpc-page`: the frame and its line, the image, the download, or why there is none. */
export function artifactPanel(view) {
  const e = entryOf(view);
  const subject = subjectOf(view.query);
  const card = (body) => html`<div class="wf-card kp" aria-label="${view.query?.name ?? "The file"}">${body}</div>`;
  const why = whyNotText(e, subject);
  if (why !== null) return card(html`<p class="wf-say">${why}</p>`);
  const host = linkHost(view, e);
  if (e.type === "text/plain") {
    // `data-asked-by`: the page as `/api/artifact`'s query names it, which a preview its button opens carries (page-ask.mjs).
    // `data-src`, not `src`: the console's script loads the frame once its message listener is attached (`loadFrames`).
    const src = artifactFrameHref(subject, e.name, host);
    return card(html`${askedBox(view)}<div class="kp__frame"><iframe class="kp__if" data-src="${src}" sandbox="allow-scripts" referrerpolicy="no-referrer" title="${e.name}" data-artifact-frame data-asked-by="${src.split("?")[1]}"></iframe></div>${artifactStrip(view.data?.artifactSettings, { acts: canAct(view), page: /\.html?$/i.test(e.name) })}`);
  }
  if (e.type.startsWith("image/")) return card(html`<img class="kp__img" src="${artifactFileHref(subject, e.name, host)}" alt="${e.name}">`);
  return card(html`<p class="wf-say">Neither text nor an image, so it is not drawn here: Download gives the file.</p>`);
}

/** `p-wkpc-xask`: what a page's button may send, where a page's own scripts run here; nothing where none can send. */
export function artifactAsk(view) {
  const e = entryOf(view);
  if (e?.state !== "kept" || e.type !== "text/plain" || artifactMode(view.data?.artifactSettings) !== "scripts") return html``;
  const acts = canAct(view);
  const lead = acts
    ? "When a button on the page asks for an action, that action's own preview opens above the page and names the page. Nothing happens until you confirm it."
    : view.role === "operator" ? "When a button on the page asks for an action, what it asks for is shown above the page. This console is read-only, so nothing is sent." : "When a button on the page asks for an action, what it asks for is shown above the page. Only an operator can confirm one, so nothing is sent.";
  return wfCard({ title: "What its buttons may ask", body: html`<p class="wf-say">${lead}</p>${acts ? html`<p class="wf-sys__l">Confirm is ready a second after the preview opens, and only with the pointer off it.</p>` : null}<h3 class="wf-h3">What a button may send</h3><ul class="wf-lines"><li><b>Go somewhere</b>: a run, an always-on automation, an automation by its number, a host, or one of the console's own pages.</li><li><b>Ask for an action</b>: its own preview opens here, with what the page filled in. Never a setup action, whose preview starts a sign-in, nor one the console keeps for its own pages, such as a new task, a merge permission, a host's settings or a secret.</li><li>Anything else is dropped and counted. One ask is open at a time; another is dropped and counted too. Nothing is ever sent back to the page.</li></ul>` });
}

/** How many of the files kept beside this one the page lists; its run or always-on automation lists them all. */
export const ARTIFACT_BESIDE_MAX = 8;

/** The files kept with this one, as this reader may see them (`artifactEntry.beside`), or null for none. */
function besideHtml(e, subject, host, now) {
  const files = Array.isArray(e.beside) ? e.beside : [];
  if (files.length === 0) return null;
  const glyph = (f) => (f.type === "text/plain" ? "layers" : f.type?.startsWith("image/") ? "eye" : "box");
  // An always-on automation's page has times of its own; a run's files are kept, and end, together (Kept until, above).
  const at = (iso) => (typeof iso === "string" && Number.isFinite(Date.parse(iso)) ? Date.parse(iso) : null);
  const times = (f) => {
    if ([f.changedAt, f.leftAt].some((iso) => at(iso) !== null && keptAhead(iso, now))) return ", its time is not to be trusted";
    const until = at(f.keepUntil) === null ? null : html`, kept until ${exactTimeHtml(at(f.keepUntil))}`;
    if (at(f.leftAt) !== null) return html`, left its /pages ${timeHtml(at(f.leftAt), now)}${until}`;
    return at(f.changedAt) === null ? null : html`, ${timeHtml(at(f.changedAt), now)}`;
  };
  const said = (f) => html`${artifactSizeText(f.size)}${times(f)}${f.request !== true ? "" : e.requestUnread === true || e.requestDoubt !== undefined ? ", operators only" : ", named by its request: operators only"}`;
  const more = files.length - ARTIFACT_BESIDE_MAX;
  const all = subject.resident !== undefined ? hrefOf("resident", { name: subject.resident }) : e.record === "gone" ? hrefOf("kept-pages") : `/run?id=${encodeURIComponent(subject.id)}`;
  return html`<ul class="wf-next">${files.slice(0, ARTIFACT_BESIDE_MAX).map((f) => html`<li>${ui.icon(glyph(f), { size: "sm" })}<span><a class="link" href="${artifactPageHref(subject, f.name, host)}">${f.name}</a><small>${said(f)}</small></span></li>`)}</ul>${more > 0 ? html`<p class="wf-sys__l"><a class="link" href="${all}">${count(more)} more ${more === 1 ? "file" : "files"}</a></p>` : null}`;
}

/** This file's pin, as the page's pins hold it: `{ words, control }`; null for a file no pin can name. */
function pinOf(view, e) {
  const q = view.query ?? {};
  const where = { kind: typeof q.resident === "string" ? "resident" : "run", host: e.host, subject: q.resident ?? q.id, name: e.name };
  const id = typeof e.host === "string" && e.request !== true ? artifactPinId(where) : null;
  if (id === null) return null;
  const read = view.data?.pins;
  if (!read || read.unread || !Array.isArray(read.pins)) return { words: "not known: the pins could not be read", control: null };
  const pin = read.pins.find((p) => p.id === id) ?? null;
  // A pin is put by the run's record (pin-actions.mjs), so a file whose run has none any more offers no Pin.
  if (pin === null) return e.record === undefined ? { words: "no", control: pinControl(view, where) } : { words: "no: a pin needs its run's record", control: null };
  return { words: `${pinnedBy(pin)}, on every console's Home`, control: canAct(view) ? ui.actForm({ action: "artifact-unpin", hidden: [["pin", pin.id]], label: "Unpin from Home", kind: ["sm"], icon: "pie" }) : null };
}

/** Who opens a file the record leaves in doubt, in the facts beside it. */
const WHO_WORDS = Object.freeze({
  images: "operators only: its run's request shows images, and nothing says which of these files they are",
  record: "operators only: its run's record could not be read",
});
const MODE_WORDS = Object.freeze({ scripts: "scripts on", drawn: "scripts off", text: "HTML off, shown as its text" });

/** `p-wkpc-about`: whose it is and where, until when, its pin and Download. */
export function artifactAbout(view) {
  const q = view.query ?? {};
  const e = entryOf(view);
  const kept = e?.state === "kept";
  const subject = subjectOf(q);
  const run = subject.resident === undefined;
  const whose = run && e?.record === "gone" ? html`<span><span class="code">${q.id}</span>, a run whose record is no longer kept</span>` : run ? html`<span><a class="link code" href="${`/run?id=${encodeURIComponent(q.id ?? "")}`}">${q.id}</a>, a run</span>` : html`<span><a class="link" href="${hrefOf("resident", { name: subject.resident })}">${subject.resident}</a>, always on</span>`;
  const host = e?.host ?? q.host ?? null;
  const changed = kept && typeof e.changedAt === "string" ? Date.parse(e.changedAt) : NaN;
  const ahead = kept && (e.clockAhead === true || Number.isFinite(changed) && keptAhead(changed, view.now));
  const until = !kept ? null : ahead ? ARTIFACT_CLOCK_TEXT : typeof e.keepUntil === "string" && Number.isFinite(Date.parse(e.keepUntil)) ? html`until ${exactTimeHtml(Date.parse(e.keepUntil))}` : run ? "with no end set" : `for as long as ${subject.resident} keeps it`;
  const pin = kept ? pinOf(view, e) : null;
  const facts = [
    ["Made by", whose],
    ...(host === null ? [] : [[kept ? "On" : "Machine", kept ? `${host}, ${artifactSizeText(e.size)}` : host]]),
    ...(kept ? [...(Number.isFinite(changed) ? [["Updated", ahead ? ARTIFACT_CLOCK_TEXT : timeHtml(changed, view.now)]] : []), ["Kept", until], ...(pin === null ? [] : [["Pinned", pin.words]])] : []),
    ...(kept && e.request === true ? [["Who opens it", Object.hasOwn(WHO_WORDS, e.requestDoubt ?? "") ? WHO_WORDS[e.requestDoubt] : e.requestUnread === true ? "operators only: its run's request could not be read" : "operators only: its run's request named it"]] : []),
  ];
  const acts = kept ? html`<div class="tk__acts">${pin?.control ?? null}<a class="btn btn--sm btn--ghost" href="${artifactFileHref(subject, e.name, linkHost(view, e))}" download="${e.name}">Download</a></div>` : null;
  return wfCard({ title: "About it", body: html`<dl class="wf-props">${facts.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>${acts}` });
}

/** `p-wkpc-also`: what is kept with it; nothing where it is alone, or where it is not kept. */
export function artifactAlso(view) {
  const e = entryOf(view);
  const files = e?.state === "kept" ? besideHtml(e, subjectOf(view.query), linkHost(view, e), view.now) : null;
  return files === null ? html`` : wfCard({ title: "Kept with it", body: files });
}

/** `p-wkpc-rest`: the ways on. The count of messages the page sent that had no shape the console takes is the browser script's, which counts them for as long as the page is open: they are acted on never, and recorded nowhere else. */
export function artifactRest(view) {
  const e = entryOf(view);
  const text = e?.state === "kept" && e.type === "text/plain";
  const mode = artifactMode(view.data?.artifactSettings);
  return wfCard({ title: ui.REST_TITLE, body: html`${ui.ways([
    { icon: "shield", title: "Who sees what", small: "and what the page can reach", href: "#p-wkpc-xside" },
    text && mode === "scripts" ? { icon: "bolt", title: "What its buttons may ask", href: "#p-wkpc-xask" } : null,
    { icon: "info", title: "How a page is drawn", small: MODE_WORDS[mode], href: "#p-wkpc-xside" },
    { icon: "layers", title: "Every state it can be in", href: "#p-wkpc-xstates" },
  ])}<p class="kp-n" data-artifact-dropped hidden></p>` });
}

/** `p-wkpc-xside`: how a page is drawn here, the frame, and who sees what. */
export function artifactSide(view) {
  return wfCard({ title: "How a page is drawn, and who sees what", body: html`<ul class="wf-lines"><li><b>Scripts on</b>: an HTML page runs its own scripts, sealed.</li><li><b>Scripts off</b>: an HTML page is drawn with no scripts, forms or loads.</li><li><b>HTML off</b>: it is shown as its text.</li></ul>${say(`Two settings of the machine this console runs on, under Settings. Now: ${MODE_WORDS[artifactMode(view.data?.artifactSettings)]}.`)}<h3 class="wf-h3">The frame, and who sees what</h3><ul class="wf-lines"><li>The page has no origin of its own: no cookie, no storage, no console route in your name, no form, no popup, nothing by address.</li><li>No policy closes everything: WebRTC and DNS lookups stay open, so a page could tell a server that it was opened. It holds nothing of the console's to send.</li><li>An operator and a viewer open every page here. A file a request named opens for an operator only. An agent token opens none.</li><li>Pinned to Home, everyone sees it. An always-on automation pins its own pages only.</li></ul>` });
}

const STATES = Object.freeze([
  ["Pinned", "Home shows it on every console, to everyone, until someone unpins it. A preview says so first. 8 pins at most."],
  ["Unpinned", "It leaves Home on every console; the file itself is not touched. A page an always-on automation pinned stays unpinned for 7 days before it may pin it again."],
  ["As a viewer", "The same page. Its button shows what the page asks for, with no Confirm, and so does a read-only console."],
  ["Scripts off", "An HTML page with no scripts, forms or loads; or, with HTML off too, as its text."],
  ["Not a page", "An image is drawn whole. Anything that is neither text nor an image is a Download."],
  ["No longer kept", "The host's retention removed the file, or it keeps none of this name. A pin says so until someone unpins it."],
  ["Host not answering", "Not running, busy, an earlier release or no answer in time: the page says which, and nothing else on it waits."],
  ["A file a request named", "Only an operator opens it. Anyone else reads that, and it is never pinned."],
  ["Not known", "The file could not be read on this load, or no run with this id is kept. Never said as no longer kept."],
  ["A message dropped", "A message of no known shape is counted under The rest of it, never acted on."],
]);

/** `p-wkpc-xstates`: every state a kept page can be in. */
export function artifactStates() {
  return wfCard({ title: "Around a kept page", body: html`<div class="stts">${STATES.map(([title, text]) => html`<article class="stt">${ui.mark()}<div><b>${title}</b><p>${text}</p></div></article>`)}</div>` });
}

/** The title bar's end: the bare file in a tab of its own, where the browser draws one (a page's scripts never run there), and the list. */
export function artifactTitleEnd(view) {
  const e = entryOf(view);
  const all = html`<a class="btn btn--ghost" href="${hrefOf("kept-pages")}">All kept pages</a>`;
  if (e?.state !== "kept" || e.type !== "text/plain" && !e.type.startsWith("image/")) return all;
  return html`<a class="btn" href="${artifactFileHref(subjectOf(view.query), e.name, linkHost(view, e))}" target="_blank" rel="noopener noreferrer">${ui.icon("eye", { size: "sm" })}Open alone</a>${all}`;
}
