/**
 * A kept file inside the console (issue #1192, the ArtifactPage card): `/artifact?id=<run>&name=<file>[&host=]` or
 * `?resident=<name>&name=<file>[&host=]`. The console's header and title around it; the file itself in a frame the
 * console never draws into, from `/api/artifact/frame`, which serves text alone and is sealed twice (artifact-api.mjs).
 *
 * The page reads the file's manifest entry, never its bytes (`artifactEntry`, pages.mjs): its type decides how it is
 * drawn (text in the frame, an image drawn whole, anything else a download), and its size and time go under the title.
 * Whether an HTML page in the frame is drawn as one, and whether its scripts run, is the frame's answer to decide from
 * the bytes; the strip above it says which of the three this console's host allows, in the settings' own words.
 *
 * A viewer opens it as an operator does, as a viewer opens the bare file today. An agent token is refused the page
 * (`renderPage`), as it is the file (#1177).
 */
import { artifactSizeText } from "@edgehero/pi-dispatch/artifacts-record";
import { artifactFileHref, artifactFrameHref } from "../../artifact-links.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { timeHtml } from "./common.mjs";

/** The states the page draws (docs/console.md's table, console-doc-tables.test.mjs). */
export const ARTIFACT_PAGE_STATES = Object.freeze(["kept", "missing", "expired", "elsewhere", "no-run", "unread"]);

const subjectOf = (q) => (typeof q?.resident === "string" ? { resident: q.resident } : { id: q?.id });

/** A sentence with its tone's glyph, as the card's `line` draws it. */
const line = (tone, glyph, text) => html`<span class="ap-st tone-${tone}">${ui.icon(glyph, { size: "sm" })}<span>${text}</span></span>`;

/**
 * What the frame allows, by this console's two settings (`PI_ARTIFACTS_RENDER_HTML`, `PI_ARTIFACTS_SCRIPTS`). Said for
 * an HTML page: a text file that is not one reads as its text whatever they say.
 */
export function artifactStrip(settings) {
  if (settings?.renderHtml === true && settings?.scripts === true) {
    return html`<div class="ap-strip">${line("ok", "shield", "Runs sealed: no cookie, no console, nothing loaded or sent by address.")}<span class="muted">An HTML page's own scripts run here, in a frame with no origin of its own, so it can call nothing of the console's in your name.</span></div>`;
  }
  if (settings?.renderHtml === true) {
    return html`<div class="ap-strip">${line("idle", "info", "Drawn as a page with no scripts, forms or loads.")}<span class="muted">PI_ARTIFACTS_SCRIPTS=1 on this console's host would run an HTML page's own scripts here, sealed.</span></div>`;
  }
  return html`<div class="ap-strip">${line("idle", "info", "Shown as its text.")}<span class="muted">PI_ARTIFACTS_RENDER_HTML=1 on this console's host draws an HTML page as a page here.</span></div>`;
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
  if (e.state === "elsewhere") return gone(elsewhereText(e.host, e.why));
  const host = e.remote ? e.host : null;
  if (e.type === "text/plain") {
    const frame = html`<div class="ap-frame"><p class="ap-frame__l">${ui.icon("shield", { size: "sm" })}<span><b class="code">${e.name}</b> · its own look, in a sealed frame</span></p><div class="ap-frame__in"><iframe class="ap-frame__if" src="${artifactFrameHref(subject, e.name, host)}" sandbox="allow-scripts" referrerpolicy="no-referrer" title="${e.name}" data-artifact-frame></iframe></div></div>`;
    return html`${artifactStrip(view.data?.artifactSettings)}${frame}`;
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
  return html`<a class="btn btn--ghost ap-dl" href="${artifactFileHref(subjectOf(view.query), e.name, e.remote ? e.host : null)}" download="${e.name}">Download</a>`;
}
