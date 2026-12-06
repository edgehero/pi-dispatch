/**
 * Pins on the console (issue #1192, the OverviewPins card, and the ArtifactStates card's "Where Pin sits"): Overview's
 * Pinned row, and the Pin or Pinned beside a kept file wherever it is listed.
 *
 * A PIN IS DRAWN FROM WHERE IT POINTS, never from a copy: a page or text in the same sealed frame as `/runs/kept`, 150
 * pixels high, its scripts running as the console's host allows; an image drawn small; anything else a download. The
 * browser fetches each from the host that keeps it, so a file the host no longer keeps says so inside its frame, and
 * nothing of a file is read to draw the row. The row's markup holds no relative time, so the live stream (which sends a
 * panel only when its digest changes) never redraws a frame that has not changed.
 *
 * Each frame carries its address in `data-src`, loaded by the console's script once its message listener is attached,
 * as on the `/runs/kept` page.
 *
 * Every role sees the row. Only an operator who may act sees Unpin and Pin. An agent's page reads each pin's name and
 * where it points, never the file, so its row draws no frame and no image.
 */
import { ARTIFACT_PINS_MAX, artifactPinId } from "@edgehero/pi-dispatch/artifact-pins";
import { artifactFileHref, artifactFrameHref, artifactPageHref } from "../../artifact-links.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { canAct, timeHtml } from "./common.mjs";

/** What the row says where the pins could not be read. */
export const PINS_UNREAD_TEXT = "Not known: the pins could not be read on this load (is Valkey reachable?).";

const subjectOf = (pin) => (pin.kind === "run" ? { id: pin.subject } : { resident: pin.subject });
const whoseOf = (pin) => (pin.kind === "run" ? `${pin.subject}'s file` : `${pin.subject}'s page`);
/** Who pinned it, by role: a person by name, an agent token by its name, a resident as itself. */
export function pinnedBy(pin) {
  if (pin.by.role === "resident") return `Pinned by ${pin.by.who} itself`;
  if (pin.by.role === "agent") return `Pinned by an agent, ${pin.by.who}`;
  return `Pinned by ${pin.by.who}`;
}

/** A pin's body: the sealed frame, the image or the download; none for an agent, whose page reads no file. */
export function pinBody(view, pin) {
  if (view.role === "agent") return null;
  const subject = subjectOf(pin);
  if (pin.type === "text/plain") {
    const frame = artifactFrameHref(subject, pin.name, pin.host);
    return html`<div class="ap-frame"><div class="ap-frame__in" data-h="pin"><iframe class="ap-frame__if ap-frame__if--pin" data-src="${frame}" sandbox="allow-scripts" referrerpolicy="no-referrer" title="${pin.name}" loading="lazy" data-artifact-frame data-asked-by="${frame.split("?")[1]}"></iframe></div></div>`;
  }
  if (pin.type.startsWith("image/")) return html`<img class="ap-img" src="${artifactFileHref(subject, pin.name, pin.host)}" alt="${pin.name}" loading="lazy">`;
  return html`<p class="ap-gone"><a class="link" href="${artifactFileHref(subject, pin.name, pin.host)}" download="${pin.name}">Download ${pin.name}</a></p>`;
}

/** Overview's Pinned row (`p-ov-pins`): nothing at all where nothing is pinned. */
export function overviewPins(view) {
  const read = view?.data?.pins;
  if (read === undefined || read === null) return html``;
  if (read.unread) return ui.card({ title: "Pinned", body: html`<p class="muted">${PINS_UNREAD_TEXT}</p>` });
  const pins = Array.isArray(read.pins) ? read.pins : [];
  if (pins.length === 0) return html``;
  const acts = canAct(view);
  const items = pins.map((pin) => {
    const subject = subjectOf(pin);
    const open = view.role === "agent" ? null : html`<a class="btn btn--sm btn--ghost" href="${pin.type === "text/plain" ? artifactPageHref(subject, pin.name, pin.host) : artifactFileHref(subject, pin.name, pin.host)}">${ui.icon("chev-r", { size: "sm" })}Open</a>`;
    const unpin = acts ? ui.actForm({ action: "artifact-unpin", hidden: [["pin", pin.id]], label: "Unpin", kind: ["sm", "ghost"], icon: "minus" }) : null;
    const follows = pin.kind === "resident" ? "Follows its latest copy." : "That one file, until its host's retention removes it.";
    return html`<li class="ap-pin"><div class="ap-pin__h">${ui.icon("folder", { size: "sm" })}<b class="code">${pin.name}</b><span class="ap-pin__w">${whoseOf(pin)}, ${pin.host}</span></div><div class="ap-pin__b">${pinBody(view, pin)}</div><div class="ap-pin__f"><span>${follows} ${pinnedBy(pin)}, ${timeHtml(pin.at)}.</span><span class="ap-pin__a">${open}${unpin}</span></div></li>`;
  });
  const more = read.unreadable > 0 ? html`<p class="card__sub">${read.unreadable} stored ${read.unreadable === 1 ? "pin" : "pins"} could not be read, and ${read.unreadable === 1 ? "is" : "are"} not drawn.</p>` : null;
  return ui.card({ title: "Pinned", sub: `${pins.length} of ${ARTIFACT_PINS_MAX}, the same on every console`, body: html`<ul class="ap-pins">${items}</ul>${more}` });
}

/**
 * Pin, or Pinned, beside a kept file (`{ kind, host, subject, name }`): Pinned where the page's pins hold it, Pin for an
 * operator who may act where they do not, nothing where the pins were not read or the place is not known.
 */
export function pinControl(view, where) {
  const read = view?.data?.pins;
  if (!read || read.unread || !Array.isArray(read.pins)) return null;
  const id = artifactPinId(where);
  if (id === null) return null;
  if (read.pins.some((p) => p.id === id)) return html`<span class="ap-pinned">${ui.icon("done", { size: "sm" })}Pinned</span>`;
  if (!canAct(view)) return null;
  const subjectField = where.kind === "run" ? ["id", where.subject] : ["resident", where.subject];
  return ui.actForm({ action: "artifact-pin", hidden: [subjectField, ["name", where.name], ["host", where.host]], label: "Pin", kind: ["sm", "ghost"], icon: "plus" });
}
