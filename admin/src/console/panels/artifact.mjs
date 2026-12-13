/**
 * A kept file inside the console (issue #1192, the ArtifactPage card): `/runs/kept?id=<run>&name=<file>[&host=]` or
 * `?resident=<name>&name=<file>[&host=]`. The console's header and title around it; the file itself in a frame the
 * console never draws into, from `/api/artifact/frame`, which serves text alone and is sealed twice (artifact-api.mjs).
 *
 * The page reads the file's manifest entry, never its bytes (`artifactEntry`, pages.mjs): its type decides how it is
 * drawn (text in the frame, an image drawn whole, anything else a download), and its size and time go under the title.
 * Whether an HTML page in the frame is drawn as one, and whether its scripts run, is the frame's answer to decide from
 * the bytes; the strip above it says which of the three this console's host allows, in the settings' own words.
 *
 * A viewer opens it as an operator does, as a viewer opens the bare file today. An agent token is refused the page
 * (`renderPage`), as it is the file (#1177). A file a request of the run named (issue #1405) is an operator's alone: for
 * anyone else the page says so and holds neither the file nor an address of it, and for an operator it offers no Pin,
 * which would put the file before every viewer.
 */
import { artifactSizeText } from "@edgehero/pi-dispatch/artifacts-record";
import { artifactFileHref, artifactFrameHref } from "../../artifact-links.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { timeHtml } from "./common.mjs";
import { pinControl } from "./pins.mjs";

/** The states the page draws (docs/console.md's table, console-doc-tables.test.mjs). */
export const ARTIFACT_PAGE_STATES = Object.freeze(["kept", "missing", "expired", "elsewhere", "operators", "no-run", "unread"]);

const subjectOf = (q) => (typeof q?.resident === "string" ? { resident: q.resident } : { id: q?.id });

/** A sentence with its tone's glyph, as the card's `line` draws it. */
const line = (tone, glyph, text) => html`<span class="ap-st tone-${tone}">${ui.icon(glyph, { size: "sm" })}<span>${text}</span></span>`;

/**
 * What the frame allows, by this console's two settings (`PI_ARTIFACTS_RENDER_HTML`, `PI_ARTIFACTS_SCRIPTS`). Said for
 * an HTML page: a text file that is not one reads as its text whatever they say.
 */
export function artifactStrip(settings) {
  if (settings?.renderHtml === true && settings?.scripts === true) {
    // Issue #1192: the count of messages the page sent that had no shape the console takes, filled by the browser
    // script, which counts them for as long as the page is open (they are acted on never, and recorded nowhere else).
    return html`<div class="ap-strip">${line("ok", "shield", "Runs sealed: no cookie, no console, nothing loaded or sent by address.")}<span class="muted">An HTML page's own scripts run here, in a frame with no origin of its own, so it can call nothing of the console's in your name. Its buttons can open a run, a resident, a trigger, a host or a console page, or ask for an action, which opens that action's own preview here.</span><span class="ap-st tone-attention" data-artifact-dropped hidden></span></div>`;
  }
  if (settings?.renderHtml === true) {
    return html`<div class="ap-strip">${line("idle", "info", "Drawn as a page with no scripts, forms or loads.")}<span class="muted">Turning on a kept page's scripts, on Settings, would run an HTML page's own scripts here, sealed.</span></div>`;
  }
  return html`<div class="ap-strip">${line("idle", "info", "Shown as its text.")}<span class="muted">Turning on kept HTML pages as pages, on Settings, draws an HTML page as a page here.</span></div>`;
}

/** What anyone but an operator reads of a file a request named (issue #1405). */
export const ARTIFACT_REQUEST_TEXT = "This file is part of a request, so only an operator opens it.";
/** The same where the run's request could not be read, so every file it kept is an operator's. */
export const ARTIFACT_UNREAD_TEXT = "This run's request could not be read, so only an operator opens the files it kept.";

/** What a viewer reads when a page's button asks for an action: never sent. */
export const ARTIFACT_ASK_VIEWER = "Only an operator can confirm this. Nothing was sent.";
/** What an operator reads there on a read-only console (PI_CONSOLE_READ_ONLY=1): never sent either. */
export const ARTIFACT_ASK_READ_ONLY = "This console is read-only, so nothing can be confirmed here. Nothing was sent.";

/**
 * The box a page's ask fills where this console draws no preview (issue #1192, the ArtifactStates card's "A viewer
 * presses the same button"): hidden until the browser script fills what the page asked for, as text.
 */
function askedBox(view) {
  const says = view.role === "operator" && view.readOnly ? ARTIFACT_ASK_READ_ONLY : ARTIFACT_ASK_VIEWER;
  return html`<div class="confirm ap-ro" data-artifact-ask hidden><p class="confirm__h">${ui.icon("eye")}What the page asks for</p><p class="confirm__note" data-artifact-ask-what></p><p class="confirm__undo">${ui.icon("info", { size: "sm" })}<span>${says}</span></p><div class="confirm__act"><button class="btn btn--ghost" type="button" data-artifact-ask-close>Close</button></div></div>`;
}

/** Why another host's file cannot be shown now, by the reader's `why`. */
function elsewhereText(host, why) {
  const where = host ?? "the host that keeps it";
  if (why === "not-running") return `${where} is not running now; this file shows here once it runs again, until its retention removes it.`;
  if (why === "busy") return `${where} is busy sending other files; reload to ask again.`;
  if (why === "earlier") return `${where} runs an earlier version, which cannot send a resident's pages.`;
  return `${where} did not answer in time, or runs an earlier version that cannot send files; reload to ask again.`;
}

/** The page's one panel (`p-artifact`): the strip and the frame, the image, the download, or why there is none. */
export function artifactPanel(view) {
  const q = view.query ?? {};
  const e = view.data?.artifactEntry ?? null;
  const subject = subjectOf(q);
  const gone = (text) => ui.card({ body: html`<p class="ap-gone">${line("idle", "info", text)}</p>` });
  if (e === null || !ARTIFACT_PAGE_STATES.includes(e.state) || e.state === "unread") return gone("Not known: this file could not be read on this load; reload to ask again.");
  if (e.state === "no-run") return gone("No run with this id is kept on this host or in the fleet's run mirror.");
  if (e.state === "missing") return gone(`No longer kept: ${e.host ?? "this host"} keeps no file of this name for ${subject.resident ?? subject.id}.`);
  if (e.state === "expired") return gone(`No longer kept: ${e.host ?? "this host"} removed this run's files after its retention (PI_ARTIFACTS_RETENTION_DAYS).`);
  if (e.state === "operators") return gone(e.requestUnread === true ? ARTIFACT_UNREAD_TEXT : ARTIFACT_REQUEST_TEXT);
  if (e.state === "elsewhere") return gone(elsewhereText(e.host, e.why));
  const host = e.remote ? e.host : null;
  if (e.type === "text/plain") {
    // `data-asked-by`: the page as `/api/artifact`'s query names it, which a preview its button opens carries (page-ask.mjs).
    // `data-src`, not `src`: the console's script loads the frame once its message listener is attached (`loadFrames`).
    const frame = html`<div class="ap-frame"><p class="ap-frame__l">${ui.icon("shield", { size: "sm" })}<span><b class="code">${e.name}</b> · its own look, in a sealed frame</span></p><div class="ap-frame__in"><iframe class="ap-frame__if" data-src="${artifactFrameHref(subject, e.name, host)}" sandbox="allow-scripts" referrerpolicy="no-referrer" title="${e.name}" data-artifact-frame data-asked-by="${artifactFrameHref(subject, e.name, host).split("?")[1]}"></iframe></div></div>`;
    return html`${artifactStrip(view.data?.artifactSettings)}${askedBox(view)}${frame}`;
  }
  if (e.type.startsWith("image/")) return ui.card({ body: html`<img class="ap-img ap-img--page" src="${artifactFileHref(subject, e.name, host)}" alt="${e.name}">` });
  return ui.card({ body: html`<p class="ap-gone">${line("idle", "info", "Neither text nor an image, so it is not drawn here: Download gives the file.")}</p>` });
}

/** The line under the title: whose it is, where it is kept, its size and when it last changed. */
export function artifactDescription(view) {
  const q = view.query ?? {};
  const e = view.data?.artifactEntry ?? null;
  const whose = typeof q.resident === "string" ? `${q.resident}'s page` : `${q.id}'s file`;
  const where = e?.host ? ` on ${e.host}` : typeof q.host === "string" ? ` on ${q.host}` : "";
  if (e?.state !== "kept") return html`${whose}${where}`;
  const at = typeof e.changedAt === "string" && Number.isFinite(Date.parse(e.changedAt)) ? html` · updated ${timeHtml(Date.parse(e.changedAt))}` : null;
  return html`${whose}${where}${at} · ${artifactSizeText(e.size)}`;
}

/** The title bar's end: Download, the bare file (`download` makes it one even where the route would draw it inline). */
export function artifactTitleEnd(view) {
  const e = view.data?.artifactEntry ?? null;
  if (e?.state !== "kept") return null;
  const q = view.query ?? {};
  // Issue #1192: Pin, or Pinned, beside Download, for the host that keeps the file.
  const pin = typeof e.host === "string" && e.request !== true ? pinControl(view, { kind: typeof q.resident === "string" ? "resident" : "run", host: e.host, subject: q.resident ?? q.id, name: e.name }) : null;
  return html`${pin}<a class="btn btn--ghost ap-dl" href="${artifactFileHref(subjectOf(view.query), e.name, e.remote ? e.host : null)}" download="${e.name}">Download</a>`;
}
