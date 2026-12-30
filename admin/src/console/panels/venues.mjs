/**
 * Fleet's Venues (issue #1361, the WorkVenuesCalm card): where a job's container can run, side by side, one of them in full, and which
 * machine allows each. What a venue promises and can do is THIS BUILD'S table (`venuesView`), never a probe of a machine: each
 * worker publishes when it starts which venues it allows, what it asks of one and where its OpenShell gateway was, and the snapshot
 * holds that. So the page reads nothing live, and draws the promises whole while Valkey is down.
 *
 * `?name=` picks the venue drawn in full, the first of the table where the address names none. It took over the page of one venue
 * (`/fleet/venue`), whose address still leads here with its query.
 *
 * NEVER "none" for a machine nobody read (issues #962, #1036, #1073): an unread registry, one read in part and one kept from an
 * earlier read each say so where a list of machines stands.
 *
 * THE PAGE (issue #1714, the WorkVenuesCalm card): `p-wvc-list`, where a job can run and the five things a person asks of a place;
 * `p-wvc-floors`, what each machine asks for; `p-wvc-gate`, where each OpenShell gateway is. What its links open, on this page and only
 * while the address names it: the venues as a table, all promises compared, one venue in full with what it can do, both in full, and what each agent can do
 * (`agents.mjs`).
 */
import { OBSERVATION_FIX } from "@edgehero/pi-dispatch/backends";
import { GATEWAY_TEXT, venuesView } from "../../read-model.mjs";
import { VENUE_LABEL, listed } from "../../words.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { AGENTS_HREF, AGENTS_WORDS } from "./agents.mjs";
import { props, wfCard } from "./automation-page.mjs";
import { hostsAsLastRead, hostsUnread, plural, registryPartText, registryReadInPart, unreadHostsOf } from "./common.mjs";
import { hostHref, linkHost, list, note, operatorOf, tableOf, venueHref } from "./fleet-parts.mjs";
import { LEFT_OUT_TEXT, notSaid } from "./machine-parts.mjs";
import { REGISTRY_UNREAD_TEXT } from "./overview.mjs";
import { awayRows } from "../away-rows.mjs";

/** Why no machine is on the page: each is away, or there is none. */
const noneText = (view) => (awayRows(view.data?.snapshot).length > 0 ? "No machine answers." : "No machine is registered.");
/** The page's own words, for the ledger and the tests. */
export const VENUES_WORDS = Object.freeze({
  short: "Where a job can run",
  shortFloors: "What a machine asks for",
  shortGate: "OpenShell",
  list: "The venues, as a table",
  about: "A venue is where a job's container runs. Each machine's worker says when it starts which it allows; nothing here is read from a machine now.",
  compare: "Compared: what each promises",
  one: "each promise, and who makes it true",
  image: "With the image: only a job image that has it, else the job is refused before anything is spent. What a venue can do is no promise, so no machine asks for it.",
  floors: "What a machine asks of a venue",
  floorsNote: "Set on the machine as PI_BACKEND_FLOOR. A venue below it is refused there before anything is spent.",
  gateway: "OpenShell on each machine",
  noGateway: "No machine allows an OpenShell venue, so none runs a gateway.",
  unread: "not known: the machines could not be read",
  unreadNote: "The machines could not be read, so where each venue runs is not known. What each promises is this release's own table.",
  legend: Object.freeze({ enforced: "pi-dispatch builds it and a test proves it.", asserted: "something else provides it, which pi-dispatch cannot check.", absent: "not there." }),
});
const DESCRIBES = Object.freeze({ local: "Docker", podman: "rootless Podman", openshell: "NVIDIA OpenShell", "openshell-bind": "OpenShell, for jobs on a folder" });
const SERVE_LABEL = Object.freeze({ liveTranscript: "Live transcript", steering: "Steering", recovery: "Recovery", sandboxShell: "Sandbox shell" });
const GATEWAY_COMMAND = Object.freeze(["openshell", "gateway", "add", "https://127.0.0.1:17670", "--local"]);

const model = (view) => venuesView(view.data?.snapshot?.hostBudgets ?? []);
/** The venue drawn in full: the one the address names, else the first. */
export const venueShown = (view, m = model(view)) => m.venues.find((v) => v.name === view.query?.name) ?? m.venues[0];
const holderOf = (venue) => (venue.custody === "layer" ? "OpenShell's layer, outside the job" : "the job's container");

const unread = (view) => hostsUnread(view.data?.snapshot);
const lastRead = (view) => hostsAsLastRead(view.data?.snapshot);
/** The machines of a registry read in part this console has no row of (issue #1036): in none of this page's lists. */
const unseen = (view) => unreadHostsOf(view?.data?.snapshot).filter((u) => !u.kept).map((u) => u.name);
/** Whether that read left a machine out without naming it. */
const unnamed = (view) => registryReadInPart(view?.data?.snapshot) && (unreadHostsOf(view.data.snapshot).length === 0 || Number(view.data.snapshot.queue?.unreadHostsMore) > 0);
const linked = (rows) => rows.map((name, i) => html`${i > 0 ? ", " : null}${linkHost(name)}`);
/**
 * A list of machines, `none` only over a registry that said so: with a row not read and no last row to draw, it is the machines that
 * were read, and says which is missing from it, or that one may be.
 */
function names(rows, view, none = "none") {
  if (unread(view)) return rows.length > 0 ? linked(rows) : VENUES_WORDS.unread;
  if (lastRead(view)) return rows.length > 0 ? linked(rows) : `${none} when the machines were last read`;
  const missing = unseen(view);
  const gap = missing.length > 0 ? `not known for ${listed(missing)}, whose ${missing.length === 1 ? "row was" : "rows were"} not read` : unnamed(view) ? "not known for a machine whose row was not read" : null;
  if (gap === null) return rows.length > 0 ? linked(rows) : none;
  return rows.length > 0 ? html`${linked(rows)}; ${gap}` : gap;
}
/** The note under a list of machines that was not read whole, or null. */
const readNote = (view) => (unread(view) ? note(VENUES_WORDS.unreadNote) : registryReadInPart(view.data?.snapshot) ? note(registryPartText(view.data.snapshot)) : lastRead(view) ? note(REGISTRY_UNREAD_TEXT) : null);

const word = (value, said = value) => html`<span class="vn-w vn-w--${value}">${ui.icon(value === "enforced" ? "shield" : value === "asserted" ? "done" : "minus", { size: "sm" })}${said}</span>`;
const promise = (p) => word(["enforced", "asserted"].includes(p?.word) ? p.word : "absent");
const served = (value) => (value === "yes" ? word("enforced", "yes") : value === "image" ? word("asserted", "with the image") : word("absent", "no"));

/** The five things the page asks of every venue, each what it can do (`serves`) or who holds the credentials (`custody`). */
const CAN = Object.freeze([["Follow it live", "liveTranscript"], ["Message pi", "steering"], ["Go on after a crash", "recovery"], ["Open its sandbox", "sandboxShell"], ["Keys stay outside the job", null]]);
const CAN_MARKS = Object.freeze({ yes: ["y", "done", "yes"], image: ["half", "info", "with a newer image"], no: ["n", "minus", "no"] });

/** `p-wvc-list`, Where a job can run: a line a venue with the machines that allow it, and the five marks. */
export function venuesShort(view) {
  const m = model(view);
  const none = m.unpublished.length > 0 ? "none that says so" : "none";
  const can = (v, key) => (key === null ? (v.custody === "layer" ? "yes" : "no") : v.serves.find((x) => x.key === key)?.word ?? "no");
  const cell = ([label, key], v) => { const [cls, icon, words] = CAN_MARKS[can(v, key)] ?? CAN_MARKS.no; return html`<span role="cell"><em>${label}</em><i class="vn-${cls}">${ui.icon(icon, { size: "sm" })}</i><span class="sr">${words}</span></span>`; };
  const row = (v) => html`<div role="row"><span role="rowheader"><a href="${venueHref(v.name)}#p-wvc-one"><b>${v.name}</b></a><small>${DESCRIBES[v.name] ?? v.describe}</small><small>${names(v.blessedOn, view, none)}</small></span>${CAN.map((one) => cell(one, v))}</div>`;
  const hosts = list(view.data?.snapshot?.hostBudgets).length;
  const whole = !unread(view) && !lastRead(view) && !registryReadInPart(view.data?.snapshot);
  return wfCard({
    title: VENUES_WORDS.short, sub: `${plural(m.venues.length, "venue")}${whole && hosts > 0 ? ` on ${plural(hosts, "machine")}` : ""}`,
    end: html`<a class="link" href="#p-wvc-compare">All ${m.venues[0].properties.length} promises</a>`,
    body: html`<div class="vn" role="table" aria-label="What each venue can do"><div role="row" class="vn-h"><span role="columnheader"></span>${CAN.map(([label]) => html`<span role="columnheader">${label}</span>`)}</div>${m.venues.map(row)}</div>${m.others.length > 0 || m.unpublished.length > 0 ? html`<a class="cl-more" href="#p-wvc-all">${m.others.length > 0 ? "Venues this release does not know" : `${listed(m.unpublished)} ${m.unpublished.length === 1 ? "does" : "do"} not say which it allows`}</a>` : null}${readNote(view)}`,
  });
}

/** `p-wvc-floors`: what each machine asks of a venue in a sentence, with the venues that fall below it. */
export function venuesAsks(view) {
  const m = model(view);
  const rows = m.floors.map((f) => {
    const parts = Object.entries(f.floor).map(([property, want]) => {
      const label = m.venues[0].properties.find((p) => p.property === property)?.label ?? property;
      const below = m.venues.filter((v) => v.properties.find((p) => p.property === property)?.flooredOn.find((x) => x.host === f.host)?.meets === false).map((v) => v.name);
      return `${label} has to be ${want}${below.length === 0 ? "" : `, so ${listed(below)} can't run there`}`;
    });
    return { mark: "shield", title: f.host, small: parts.join("; "), href: "#p-wvc-fl" };
  });
  const floored = new Set([...m.floors.map((f) => f.host), ...m.unpublished]);
  const rest = list(view.data?.snapshot?.hostBudgets).map((h) => h?.name).filter((name) => typeof name === "string" && !floored.has(name));
  if (rest.length > 0) rows.push({ mark: "done", title: listed(rest), small: view.role === "agent" ? LEFT_OUT_TEXT : rest.length === 1 ? "asks for nothing" : "ask for nothing", href: "#p-wvc-fl" });
  if (m.unpublished.length > 0) rows.push({ mark: "attention", title: listed(m.unpublished), small: "not published", href: "#p-wvc-fl" });
  return wfCard({ title: VENUES_WORDS.shortFloors, body: html`${rows.length > 0 ? ui.lineList(rows, { say: true }) : note(unread(view) || lastRead(view) || registryReadInPart(view.data?.snapshot) ? "Not known: the machines were not read." : noneText(view))}` });
}

/** `p-wvc-gate`: where the gateway of each machine that allows OpenShell runs; one on another machine is a problem. */
export function venuesGate(view) {
  const byHost = new Map(model(view).venues.flatMap((v) => list(v.openshell)).map((o) => [o.host, o]));
  const rows = [...byHost.values()].map((o) => {
    const words = o.unpublished ? "not published" : view.role === "agent" && !Object.hasOwn(GATEWAY_TEXT, o.gateway ?? "") ? LEFT_OUT_TEXT : `${GATEWAY_TEXT[o.gateway] ?? GATEWAY_TEXT.unknown}`.replaceAll("on this host", `on ${o.host} itself`);
    return { mark: o.gateway === "remote" ? ui.mark("fix") : o.unpublished ? "attention" : "done", title: o.host, small: words, href: `${hostHref(o.host)}#p-whc-venues` };
  });
  const short = unread(view) || lastRead(view) || unseen(view).length > 0 || unnamed(view);
  return wfCard({ title: VENUES_WORDS.shortGate, end: html`<a class="link" href="#p-wvc-gw">Set it up</a>`, body: html`${rows.length > 0 ? ui.lineList(rows, { say: true }) : note(short ? "Which machine allows an OpenShell venue is not known." : VENUES_WORDS.noGateway)}${note("A gateway on another machine is refused.")}` });
}

export function venuesList(view) {
  const m = model(view);
  // A machine whose older worker publishes no venue may allow one of them: "none" over it would be a guess.
  const none = m.unpublished.length > 0 ? "none that says so" : "none";
  const rows = m.venues.map((v) => [html`<b><span class="code">${v.name}</span></b><span class="reason">${DESCRIBES[v.name] ?? v.describe}</span>`, names(v.blessedOn, view, none), names(v.defaultOn, view, none), holderOf(v), html`<a class="link" href="${venueHref(v.name)}#p-wvc-one">In full</a>`]);
  const others = m.others.map((o) => html`${note(html`<span class="code">${o.name}</span> is allowed on ${linked(o.blessedOn)}, and this release does not know it.`)}`);
  return wfCard({ title: VENUES_WORDS.list, sub: String(m.venues.length), body: html`${tableOf(VENUES_WORDS.list, [VENUE_LABEL, "Allowed on", "The default on", "Credentials are held by", { name: "Open it" }], rows)}${others}${m.unpublished.length > 0 ? note(html`${linked(m.unpublished)} ${m.unpublished.length === 1 ? "runs an older worker" : "run older workers"}, so which venues ${m.unpublished.length === 1 ? "it allows" : "they allow"} is not known.`) : null}${readNote(view)}${note(VENUES_WORDS.about)}` });
}

export function venuesCompare(view) {
  const { venues } = model(view);
  const first = venues[0];
  const row = (label, small, cells) => [html`<b>${label}</b>${small === null ? null : html` <small class="muted">${small}</small>`}`, ...cells];
  const rows = [
    ...first.properties.map((p) => row(p.label, p.armedBy ? `while ${p.armedBy} is on` : null, venues.map((v) => promise(v.properties.find((x) => x.property === p.property))))),
    ...first.serves.map((s) => row(SERVE_LABEL[s.key] ?? s.key, "it can do", venues.map((v) => served(v.serves.find((x) => x.key === s.key)?.word)))),
  ];
  return wfCard({
    title: VENUES_WORDS.compare, sub: `${first.properties.length} promises, and ${first.serves.length} things it can do`,
    body: html`${tableOf(VENUES_WORDS.compare, [{ name: "What" }, ...venues.map((v) => v.name)], rows, { cls: "wt--ven" })}<p class="wf-sys__l vn-key">${["enforced", "asserted", "absent"].map((w) => html`<span>${word(w)} ${VENUES_WORDS.legend[w]}</span>`)}</p>${note(html`What works inside the container: <a class="link" href="${AGENTS_HREF}">${AGENTS_WORDS.title}</a>`)}`,
  });
}

export function venuesOne(view) {
  const m = model(view);
  const v = venueShown(view, m);
  const seg = html`<div class="seg vn-seg" role="group" aria-label="${VENUE_LABEL}">${m.venues.map((x) => html`<a href="${venueHref(x.name)}#p-wvc-one"${x.name === v.name ? html` aria-current="page"` : null}>${x.name}</a>`)}</div>`;
  const said = (p) => html`${p.word === "asserted" && p.assertedBy ? html`<small>Asserted by ${p.assertedBy}.</small>` : null}${p.armedBy ? html`<small>Only while ${p.armedBy} is on.</small>` : null}${p.observedText ? html`<small>Holds where ${ui.withCode(p.observedText)}; elsewhere it counts as asserted.</small>${OBSERVATION_FIX[p.observedBy] ? html`<small>Where it does not hold: ${ui.withCode(OBSERVATION_FIX[p.observedBy])}</small>` : null}` : null}${p.flooredOn.map((f) => html`<small${f.meets ? null : html` class="tinted tone-attention"`}>${f.host} asks for ${f.want}: this venue ${f.meets ? "meets it" : `falls below it, so ${f.host} would refuse it`}${f.have !== p.word ? `; there it counts as ${f.have}` : ""}${f.blessed ? "" : `, and ${f.host} does not allow it`}.</small>`)}`;
  return wfCard({
    title: `${v.name} in full`, sub: VENUES_WORDS.one, end: html`<a class="link" href="${venueHref(v.name)}#p-wvc-serves">What it can do</a>`,
    body: html`${seg}<ul class="vn-ps">${v.properties.map((p) => html`<li class="vn-p">${promise(p)}<span><b>${p.label}</b> <span class="code">${p.property}</span><small>${p.question}</small>${said(p)}</span></li>`)}</ul>${note(`Credentials: ${v.custodyText ?? `held by ${holderOf(v)}`}`)}`,
  });
}

export function venuesServes(view) {
  const v = venueShown(view);
  return wfCard({ title: `What ${v.name} can do`, body: html`<ul class="vn-ps">${v.serves.map((s) => html`<li class="vn-p">${served(s.word)}<span><b>${SERVE_LABEL[s.key] ?? s.key}</b><small>${s.text}</small></span></li>`)}</ul>${note(VENUES_WORDS.image)}` });
}

export function venuesFloors(view) {
  const m = model(view);
  const asked = m.floors.map((f) => [linkHost(f.host), html`${Object.entries(f.floor).map(([property, want]) => {
    const how = m.venues.map((v) => ({ name: v.name, ...(v.properties.find((p) => p.property === property)?.flooredOn.find((x) => x.host === f.host) ?? {}) }));
    const part = (ones, one, many) => (ones.length === 0 ? null : `${listed(ones.map((x) => x.name))} ${ones.length === 1 ? one : many}`);
    return html`<p><span class="code">${property}=${want}</span> ${[part(how.filter((x) => x.meets === true), "meets it", "meet it"), part(how.filter((x) => x.meets === false), "falls below it", "fall below it")].filter(Boolean).join(", ")}</p>`;
  })}`]);
  const floored = new Set([...m.floors.map((f) => f.host), ...m.unpublished]);
  const rest = list(view.data?.snapshot?.hostBudgets).map((h) => h?.name).filter((name) => typeof name === "string" && !floored.has(name));
  const rows = [...asked, ...(rest.length > 0 ? [[linked(rest), view.role === "agent" ? LEFT_OUT_TEXT : rest.length === 1 ? "asks for nothing" : "ask for nothing"]] : []), ...(m.unpublished.length > 0 ? [[linked(m.unpublished), "not published"]] : [])];
  return wfCard({ title: VENUES_WORDS.floors, body: html`${rows.length > 0 ? props(rows) : unread(view) || lastRead(view) || registryReadInPart(view.data?.snapshot) ? null : note(noneText(view))}${readNote(view)}${note(VENUES_WORDS.floorsNote)}` });
}

export function venuesGateway(view) {
  const m = model(view);
  // Both OpenShell venues run through the machine's one gateway, so a machine has one row, whichever of them it allows.
  const byHost = new Map(m.venues.flatMap((v) => list(v.openshell)).map((o) => [o.host, o]));
  const rows = [...byHost.values()].map((o) => [linkHost(o.host), o.unpublished ? "not published" : o.engine ?? notSaid(view), o.unpublished ? "not published" : list(o.modes).join(", ") || (view.role === "agent" ? LEFT_OUT_TEXT : "none published"), o.unpublished ? "not published" : view.role === "agent" && !Object.hasOwn(GATEWAY_TEXT, o.gateway ?? "") ? LEFT_OUT_TEXT : `${GATEWAY_TEXT[o.gateway] ?? GATEWAY_TEXT.unknown}`.replaceAll("on this host", `on ${o.host} itself`)]);
  const away = [...byHost.values()].filter((o) => o.gateway === "remote").map((o) => o.host);
  const short = unread(view) || lastRead(view) || unseen(view).length > 0 || unnamed(view);
  return wfCard({
    title: VENUES_WORDS.gateway, sub: "as its worker started",
    body: html`${away.length > 0 ? ui.banner({ status: "attention", sm: true, title: "The gateway is on another machine", body: `${listed(away)} ${away.length === 1 ? "refuses its" : "refuse their"} OpenShell jobs until ${away.length === 1 ? "its" : "each"} gateway runs on ${away.length === 1 ? "it" : "its own machine"}.` }) : null}${rows.length > 0 ? tableOf(VENUES_WORDS.gateway, ["Machine", "Engine", "Modes", "Its gateway"], rows) : note(short ? "Which machine allows an OpenShell venue is not known: not every machine was read." : VENUES_WORDS.noGateway)}${readNote(view)}${note("A gateway on another machine is refused: every OpenShell job there ends as openshell-gateway-not-local. Run the gateway on that machine and register it.")}${operatorOf(view) ? ui.fallback([GATEWAY_COMMAND]) : null}`,
  });
}
