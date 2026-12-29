/**
 * Runs > Sandboxes (issue #771; calm since issue #1713: the WorkSandboxesCalm card), `/runs/sandboxes`, an operator's page: private facts and
 * confirmed control requests, never a browser shell. In sight:
 *   - `p-wsbc-one`, the workspace its row opened (`?id=&host=`): whose it is, its image and network, what is in the shell,
 *     Pin, the command and Publish a port; and what became of a preparation (`?request=`). Empty until one is opened;
 *   - `p-wsbc-open`, a line a shell that is open now, with Attach, the browser's route and End;
 *   - `p-wsbc-kept`, a line a workspace that is kept, with Open in Terminal or Pin it;
 *   - `p-wsbc-wait`, a line a sandbox that waits for a person's answer (#1567), which opens its task;
 *   - `p-wsbc-fresh`, a clone prepared without a run: its settings, what they come to, and Prepare it;
 *   - `p-wsbc-rest`, the ways on.
 * And what their lines open:
 *   - `p-wsbc-now`, the shells open now with who drives and watches each and the command to copy, and what a cleanup left;
 *   - `p-wsbc-all`, every workspace the hosts published, and what stands in the way of a whole list, by host;
 *   - `p-wsbc-paused`, every sandbox that waits, over all hosts, in the words its question has on its task's page, with Keep a day longer
 *     and Free it now. Nobody can open a shell in one, so none is a kept workspace;
 *   - `p-wsbc-how`, the opener and its install, how each host is reached, and the gateway.
 *
 * TWO HOSTS CAN KEEP A WORKSPACE OF ONE ID (a retry that moved). Every link, form and refusal here is of an id AND its host;
 * an address that names only the id opens neither and says who keeps one.
 *
 * NOTHING HERE OPENS A SHELL. A link hands the opener on the reader's own computer a verb, an id, a host and at most one
 * checked port, and the opener shows the whole command and waits for Enter. The port's preview is a plain address
 * (`?publish=`), so another page can link to it: it draws a link and does nothing.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { isForgeKind } from "@edgehero/pi-dispatch/forges";
import { hrefOf } from "../addresses.mjs";
import { quoteSandboxArg } from "@edgehero/pi-dispatch/sandbox-hosts";
import { openerInstallFold, sandboxBrowserLink, sandboxCopy, sandboxDriverText, sandboxNativeLink } from "../sandbox-links.mjs";
import { SHELLS_SHOWN, ageText, exactTimeHtml, plural, hostLoadsOf, noticesShort, shellsShort, targetLink } from "./common.mjs";
import { LOADED_WORDS, hostLoadsRow, hostPiFor, sandboxPreparedLine, sandboxRunLine } from "../../loaded-words.mjs";
import { wordsHtml } from "./loaded-parts.mjs";
import { sandboxFreshRows } from "../../trigger-gets-view.mjs";
import { sandboxPort } from "../../sandbox-port.mjs";
import { foldHtml } from "../needs-you.mjs";
import { PAUSE_WORDS, pauseLineHtml, pauseStandsAs } from "../pause-part.mjs";
import { jobTitle, moreLink } from "./fleet-parts.mjs";
import { shortRef } from "../../words.mjs";
import { workItemOfRun } from "../../work-view.mjs";
import { wfCard } from "./frame.mjs";
import { hrefTo } from "./overview.mjs";

export const SANDBOX_WORDS = Object.freeze({
  sub: "A shell on what a run left behind, or on a fresh clone: a job’s image and isolation, no credentials and no agent.",
  subChoose: "Choose an already-open shell on the workspace host. No sandbox starts here.",
  unavailable: "Sandbox information could not be read. Reload to try again; an unread host is not an empty host.",
  empty: "No kept workspace was published. A worker publishes its retained workspaces while it is running.",
  rows: "A name opens what is in it, its command to copy, its pin and Publish a port.",
  noShells: "No live sandbox shell was registered.",
  noShellsWhy: "A shell whose terminal stopped answering leaves this list when its short lease expires. That is no proof its container stopped: inspect its host.",
  noneReadable: "No readable shell is in this bounded view. The incomplete registrations above prevent an exact empty count.",
  shellsUnread: "Open shells could not be read. Reload to try again.",
  venue: "Its venue has no sandbox shell, so it cannot be reopened here.",
  oneShell: "One shell per workspace at a time. End asks its terminal to close that shell and keeps the workspace. pi-dispatch keeps no record of what you type.",
  terminal: "Your terminal opens with the command typed in and waits for Enter. The link carries no command and no secret. On a phone, copy the command.",
  gateway: "For a shell that is already open, on an enrolled host. Each opening needs your current operator token again; one driver, who can turn on Let operators watch for up to 3 others. In a window wider than 760 pixels.",
  // Issue #1293 (PR 6c, section D): why no switch here. Enabling the gateway needs its own HTTPS address and certificate
  // on the host, and its enrollment names the origins this console takes a sign-in from, so no browser may switch it on
  // (REQ-SANDBOX-BROWSER-GATEWAY).
  browser: "It is off by default and enabled by hand per host. Enabling it needs its own HTTPS address and certificate on that host, and changes the addresses this console takes a sign-in from, so no browser can switch it on.",
  browserStart: "The browser never starts a container: first open a kept or prepared workspace in your own terminal. Only one browser window drives a shell at a time. Closing it keeps the sandbox. pi-dispatch keeps no record of what you type there.",
  paused: "Waiting for an answer",
  pausedWhy: "A run that asked a person waits here in its own sandbox. Nobody can open a shell in one that waits, so it is no kept workspace: answer it on its task.",
  pausedNone: "No sandbox waits for an answer.",
  pausedUnread: "Which sandboxes wait for an answer could not be read. The next refresh tries again.",
  pausedPart: "The list may lack one that waits.",
  port: "To reach a server you start in the shell.",
  noScript: "Preparing, pinning, ending a shell and saving terminal targets require JavaScript for Preview and Confirm. Commands remain selectable and the settings form works without JavaScript.",
});

const report = (v) => v.data?.sandboxes;
const allowed = (v) => v.role === "operator";
const acts = (v) => allowed(v) && !v.readOnly;
const hostsOf = (v) => report(v)?.hosts ?? [];
const rowId = (r) => r.id ?? r.jobId;
const rows = (v) => hostsOf(v).flatMap((h) => (h.rows ?? []).map((r) => ({ ...r, host: h.name })));
const venueOf = (r) => r.v ?? r.backend;
const canOpen = (r) => !String(rowId(r)).startsWith("sha256:") && r.canOpen !== false && ["local", "podman"].includes(venueOf(r));
const past = (r, now) => Number.isFinite(r.until) && r.until <= now;
const selected = (v) => report(v)?.selected ?? {};
const line = (body, status = false) => html`<p class="wf-sys__l"${status ? html` role="status"` : null}>${body}</p>`;
const attention = (body) => html`<p class="wf-sys" role="status"><span class="dot tone-attention"></span><span class="wf-say">${body}</span></p>`;
const refused = (body) => html`<p class="wf-say tone-attention" role="status">${ui.mark("fix", { beside: true })} <span>${body}</span></p>`;
const props = (pairs) => html`<dl class="wf-props">${pairs.map(([k, value]) => html`<div><dt>${k}</dt><dd><span>${value}</span></dd></div>`)}</dl>`;
const lines = (items) => html`<ul class="wf-lines">${items.map(([k, value]) => html`<li><b>${k}</b>: ${value}</li>`)}</ul>`;
const oneHref = (r, extra = {}) => `${hrefOf("sandboxes")}?${new URLSearchParams({ id: rowId(r), host: r.host, ...extra })}`;
/** Where a machine's terminal target is set (issue #1361): its own Settings. */
const targetHref = (name) => `${hrefOf("host-settings", { name })}#p-whs-terminal`;
/** The terminal targets for a command, or that they could not be read, which is never drawn as none being set. */
const targetsUnread = (v) => v.data?.sandboxHostsUnread === true;
const targetsOf = (v) => ({ config: v.data?.sandboxHosts, unread: targetsUnread(v) });
const hostHref = (name) => `/fleet/host?${new URLSearchParams({ name })}`;
const runHref = (id) => `/run?${new URLSearchParams({ id })}`;

/** Whether a shell stands registered on this workspace: it is attached to then, since a second one is refused. */
const shellOn = (v, r) => (report(v)?.sessions ?? []).some((s) => s.host === r.host && s.id === rowId(r));
/** Open in Terminal, or Attach in Terminal where a shell is open already. */
const goLink = (v, r, kind) => sandboxNativeLink({ icon: "terminal", id: rowId(r), host: r.host, kind, ...(shellOn(v, r) ? { verb: "attach", label: "Attach in Terminal" } : {}) });
/** Until when, and how long that is: a pin said as one, and a window that has passed as what must come first. */
const until = (r, now) => html`${!Number.isFinite(r.until) ? "not published" : html`${exactTimeHtml(r.until)}, ${past(r, now) ? "past its window: pin it to open it" : `${ageText(r.until - now)} left`}`}${r.pin && !past(r, now) ? ", pinned" : null}`;
const pinForm = (v, r, kind = ["sm"], icon = null) => (acts(v) && canOpen(r) ? ui.actForm({ action: "sandbox-pin", hidden: [["host", r.host], ["id", rowId(r)]], label: "Pin it", kind, ...(icon === null ? {} : { icon }) }) : null);
const notReady = (title, sub = null) => wfCard({ title, sub, body: line(SANDBOX_WORDS.unavailable, true) });

// ---- the workspace that was opened -------------------------------------------------------------------------------------

/** What became of a preparation this page was opened for. */
function requestState(v) {
  const s = report(v)?.request;
  if (!s) return null;
  const ready = s.state === "ready";
  const made = ready && s.result ? { id: s.result.id, host: s.result.host ?? s.host } : null;
  const body = html`<span class="code">${s.result?.id ?? s.id}</span> on ${s.host ?? "its host"}. ${s.message ?? s.reason ?? (ready ? "No container has started. Open it from your terminal." : "Reload to read the worker's result.")}`;
  const act = made ? html`${sandboxNativeLink({ ...made, icon: "terminal" })}${ui.btn({ kind: "sm", href: oneHref(made), label: "Show it" })}` : ui.btn({ kind: "sm", href: `${hrefOf("sandboxes")}?${new URLSearchParams({ request: s.id, host: s.host ?? selected(v).host ?? "" })}`, label: "Refresh request" });
  return html`${ui.banner({ status: ready ? "ok" : ["refused", "failed"].includes(s.state) ? "attention" : "running", title: ready ? "Your sandbox is ready" : `Sandbox request ${s.state}`, body, actions: act })}${made ? sandboxCopy({ ...made, ...targetsOf(v), list: true }) : null}`;
}

/** Whose 127.0.0.1 the port is on, and how to reach it from the reader's own computer where that is another one. */
function portPlace(v, host, ports) {
  const hosts = v.data?.sandboxHosts?.hosts;
  const target = hosts && Object.hasOwn(hosts, host) ? hosts[host].target : undefined;
  if (target === null) return html`${host} is this computer, as its terminal target says, so open <span class="code">http://127.0.0.1:${ports.host}</span> here.`;
  const away = html`That is ${host}’s own 127.0.0.1, not this browser’s, unless this browser runs on ${host}.`;
  if (targetsUnread(v)) return html`${away} How to reach it from here is not known: the terminal targets could not be read.`;
  if (typeof target !== "string") return html`${away} ${host} has no terminal target yet, which its links need too. <a class="link" href="${targetHref(host)}">Set it</a>.`;
  const tunnel = ["ssh", "-N", "-L", `${ports.host}:127.0.0.1:${ports.host}`, "--", target].map(quoteSandboxArg).join(" ");
  return html`${away} To reach it from here, also run <span class="code">${tunnel}</span> on this computer and open <span class="code">http://127.0.0.1:${ports.host}</span>.`;
}

/** That a shell may be open on this workspace already, where the list of open shells cannot say: its host then refuses a second one. */
function shellsNote(v, r) {
  const data = report(v);
  if (!data?.sessionsUnavailable && !(data?.sessionsMore > 0) && !(data?.sessionsUnreadable > 0)) return null;
  return html`<li>Whether a shell is open on it already is not known: ${data.sessionsUnavailable ? "the open shells could not be read" : "the list of open shells is not whole"}. If one is, ${r.host} refuses this one.</li>`;
}

/** Publish a port: the field, and once a port is given its preview or why it is refused. */
function publishPort(v, r) {
  const raw = v.query?.publish ?? null;
  const host = hostsOf(v).find((h) => h.name === r.host);
  const out = raw === null ? null : sandboxPort({ raw, host, id: rowId(r), sessions: report(v)?.sessions ?? [] });
  const form = html`<form method="get" action="${hrefOf("sandboxes")}" class="wf-cardform" data-live-hold><input type="hidden" name="id" value="${rowId(r)}"><input type="hidden" name="host" value="${r.host}"><div class="wf-fields">${ui.field({ label: "Port", id: "sb-port", control: ui.input({ id: "sb-port", name: "publish", value: raw ?? "", code: true, required: true, placeholder: "3000", maxlength: 11, autocomplete: "off", spellcheck: false }), hint: `3000, or 8080:3000 for port 3000 of the shell on ${r.host}’s 8080.` })}</div><div class="tk__acts">${ui.btn({ type: "submit", label: "Preview the port", kind: "sm" })}</div></form>`;
  let said = null;
  if (out?.refusal) said = refused(out.refusal);
  else if (out) {
    said = html`<div class="confirm"><p class="confirm__h">${ui.icon("globe")}Open ${rowId(r)} with port ${String(out.ports.container)} published</p><ul class="wf-lines"><li>Port ${String(out.ports.container)} of the shell answers on <b>127.0.0.1:${String(out.ports.host)} of ${r.host}</b>, and on none of its other addresses.</li><li>${portPlace(v, r.host, out.ports)}</li><li>Start your server on 0.0.0.0 inside the shell. That is the container’s own address: one on the shell’s own 127.0.0.1 may not be reached.</li><li>If something on ${r.host} already uses ${String(out.ports.host)}, the terminal says so and opens nothing. The host checks its egress policy again too.</li>${shellsNote(v, r)}${r.prepared ? html`<li>It opens with the network it was prepared with: if the egress policy was on then, the host refuses the port.</li>` : null}<li>An opener from an earlier release refuses this link and opens no terminal. Install the opener of this release to use it.</li></ul><div class="tk__acts">${sandboxNativeLink({ icon: "terminal", id: rowId(r), host: r.host, publish: out.port, label: `Open with port ${out.ports.container}`, kind: ["sm", "primary"] })}<a class="link" href="${oneHref(r)}">Without a port</a></div>${sandboxCopy({ id: rowId(r), host: r.host, ...targetsOf(v), publish: out.port, list: true })}</div>`;
  }
  return { drawn: out !== null && !out.refusal, body: html`<h3 class="wf-h3">Publish a port</h3>${line(html`${SANDBOX_WORDS.port} It is bound to 127.0.0.1 of ${r.host} and never to its network, and only where ${r.host}’s egress policy is off.`)}${form}${said}` };
}

/** The network a shell of `r` would open on, from what its host published; a prepared one keeps the network it was prepared with. */
function networkOf(v, r) {
  if (r.prepared) return "as it was prepared, from its host’s egress policy then";
  const h = hostsOf(v).find((x) => x.name === r.host);
  if (!h || h.stale || h.unreadable || typeof h.settings?.egress !== "boolean") return "not known: its host published no current settings";
  return h.settings.egress ? "a job’s allowlist, through the host’s egress proxy" : "open: the host’s egress policy is off";
}

/** Whether a run's record is of an attempt on another host than this workspace's: a run tried again has one record and can leave a workspace on each. */
const otherHost = (record, r) => typeof record?.host === "string" && record.host !== r.host;

/** The task a run was for, from its record, or that it is not known. */
function taskOf(v, r) {
  const record = v.data?.sandboxRun ?? null;
  if (record !== null && otherHost(record, r)) return `not known: the run’s record is of its attempt on ${record.host}`;
  if (record !== null) return html`${targetLink(record, v.env ?? null)}${typeof record.host === "string" ? null : ", from the run’s record, which names no host"}`;
  return v.data?.sandboxRunUnread === true ? "not known: the run’s record could not be read" : "not known: no record of the run is kept";
}

function workspace(v, r) {
  const id = rowId(r), open = canOpen(r), gone = past(r, v.now);
  const clone = r.kind === "local" ? "its original host folder" : isForgeKind(r.kind) ? "its retained clone" : "the workspace recorded in its kept manifest";
  const pi = hostPiFor(hostLoadsRow(hostLoadsOf(v.data), r.host), r.image);
  const loads = r.prepared ? sandboxPreparedLine(pi) : otherHost(v.data?.sandboxRun, r) ? [...sandboxPreparedLine(pi), ` What this workspace’s run loaded is not known: the run’s record is of its attempt on ${v.data.sandboxRun.host}.`]
    : sandboxRunLine(v.data?.sandboxRun ?? null, id, { pi, unread: v.data?.sandboxRunUnread === true }).concat(v.data?.sandboxRun && typeof v.data.sandboxRun.host !== "string" ? [" The run’s record names no host."] : []);
  const port = open && !gone ? publishPort(v, r) : null;
  const facts = [
    r.prepared ? ["Whose", "prepared, without a run"] : ["Attempt", html`<a class="link code" href="${runHref(id)}">${id}</a>`],
    ...(r.prepared ? [] : [["Task", taskOf(v, r)]]),
    ["Host", `${r.host}, ${venueOf(r)}`], ["Kept until", until(r, v.now)],
    ["Image", r.image ? html`<span class="code">${r.image}</span>` : "as recorded in its kept manifest"], ["Network", networkOf(v, r)], ["Credentials", "none, on purpose"],
  ];
  // One solid button: Open in Terminal, or the one that opens with the port while that preview stands.
  const go = open && !gone ? goLink(v, r, port.drawn ? ["sm"] : ["sm", "primary"]) : null;
  const what = foldHtml("What is in the shell", html`${lines([["/workspace", html`${clone}.`], ["/job", "read only, with the retained job inputs."], ["pi and what it loads", wordsHtml(loads, { now: v.now ?? v.data?.now ?? null })], ["Processes", "none until you start them."]])}<p>${LOADED_WORDS.sandboxFoot}</p>`);
  return html`${props(facts)}${open ? html`<div class="tk__acts">${go}${pinForm(v, r, gone ? ["sm", "primary"] : ["sm", "ghost"], "clock")}</div>${gone ? line("Its window has passed, so its host opens it only once it is pinned, and may remove it before that.") : null}` : line(SANDBOX_WORDS.venue)}${what}${open && !gone ? html`${sandboxCopy({ id, host: r.host, verb: shellOn(v, r) ? "attach" : "open", ...targetsOf(v), list: true })}${port.body}` : null}`;
}

export function sandboxOne(v) {
  if (!allowed(v) || v.query?.gatewaySelect) return null;
  const id = v.query?.id ?? null, asked = requestState(v);
  const close = html`<a class="link" href="${hrefOf("sandboxes")}">Close</a>`;
  if (id === null && asked === null && typeof v.query?.request !== "string") return null;
  if (id === null) return wfCard({ title: "The sandbox you asked for", end: close, body: asked ?? line(report(v) ? "This address does not say on which machine it was asked for. If it is ready, it stands under Kept." : SANDBOX_WORDS.unavailable, true) });
  // This part stands alone on the page it was opened on, so it says itself that nothing could be read.
  if (!report(v)) return wfCard({ title: html`<span class="code">${id}</span>`, end: close, body: line(SANDBOX_WORDS.unavailable, true) });
  const found = rows(v).filter((r) => rowId(r) === id && (!v.query?.host || r.host === v.query.host));
  if (found.length === 1) return wfCard({ title: html`${found[0].prepared ? "A prepared workspace" : id} on ${found[0].host}`, sub: found[0].prepared ? null : "the image, workspace and isolation the run kept", end: close, body: html`${asked}${found[0].prepared ? line(html`<span class="code">${id}</span>`) : null}${workspace(v, found[0])}` });
  const whole = !(report(v).more > 0) && hostsOf(v).every((h) => !h.stale && !h.unreadable && !(h.more > 0));
  const body = found.length > 1
    ? html`${line("More than one host keeps a workspace of this id. They are not the same one: open the one you mean.")}<ul class="wf-lines">${found.map((r) => html`<li><a class="link" href="${oneHref(r)}">On ${r.host}</a>, kept until ${until(r, v.now)}</li>`)}</ul>`
    : line(html`${v.query?.host ? `${v.query.host} published no kept workspace of this id.` : "No host published a kept workspace of this id."} ${whole ? "Its host may have removed it when its time ended, or may not have published it yet." : "What the hosts published is not whole, so it may be missing from it."}`, true);
  return wfCard({ title: html`<span class="code">${id}</span>`, end: close, body: html`${asked}${body}` });
}

// ---- kept workspaces ---------------------------------------------------------------------------------------------------

/** What stands in the way of a whole list, a line for each host. */
function publications(data) {
  return html`${data.more > 0 ? attention(`At least ${data.more} more hosts have inventory beyond this bounded view. Inspect the fleet before treating this list as complete.`) : null}${(data.hosts ?? []).map((h) => {
    if (h.unreadable) return attention(html`<b>${h.name}</b>: publication unreadable. What it keeps is not known.`);
    const more = h.more > 0 ? html`${h.name} has at least ${h.more} more retained workspaces than it published. <span class="code">pi-dispatch sandbox --list</span> there names them all.` : null;
    if (h.stale) return attention(html`<b>${h.name}</b>: publication stale${Number.isFinite(h.ageMs) ? `, ${ageText(h.ageMs)} old` : null}. Its list may be out of date; inspect this host before opening. ${more}`);
    return more === null ? null : attention(more);
  })}`;
}

function keptRow(v, r) {
  const act = !canOpen(r) ? html`<span class="muted">No sandbox shell on its venue.</span>` : past(r, v.now) ? pinForm(v, r) : goLink(v, r, "sm");
  return html`<tr><td>${ui.icon("box", { size: "sm" })}</td><td class="kl-file"><span class="wt__t"><b><a class="sk-name code" href="${oneHref(r)}">${rowId(r)}</a></b><small>${r.prepared ? "prepared, without a run" : "a run’s"}</small></span></td><td class="kl-host"><span class="wt__r">${r.host}<small>${venueOf(r)}</small></span></td><td class="kl-until">${until(r, v.now)}</td><td class="kl-open">${act}</td></tr>`;
}

export function sandboxAll(v) {
  if (!allowed(v) || v.query?.gatewaySelect) return null;
  const data = report(v);
  if (!data) return null;
  const all = rows(v);
  const read = hostsOf(v).filter((h) => !h.unreadable && !h.stale && Number.isFinite(h.ageMs));
  const table = all.length === 0 ? null : html`<div class="wt-wrap"><table class="wt wt--kept" aria-label="Kept workspaces"><thead><tr><th scope="col"><span class="sr">Kind</span></th><th scope="col">Workspace</th><th scope="col">Host</th><th scope="col">Kept until</th><th scope="col"><span class="sr">Open</span></th></tr></thead><tbody>${all.map((r) => keptRow(v, r))}</tbody></table></div>`;
  // Nothing is kept is said only where every host's list was read whole.
  const whole = !(data.more > 0) && hostsOf(v).every((h) => !h.unreadable && !h.stale && !(h.more > 0));
  const none = all.length > 0 ? null : line(whole ? SANDBOX_WORDS.empty : "No kept workspace is in what was read. What the hosts above keep is not known.");
  const ages = read.length === 0 ? null : line(`Published: ${read.map((h) => `${h.name} ${h.ageMs < 60_000 ? "just now" : `${ageText(h.ageMs)} ago`}`).join(", ")}.`);
  return wfCard({ title: "Kept, as a table", sub: "what each machine still keeps", body: html`${publications(data)}${table}${all.length > 0 ? line(SANDBOX_WORDS.rows) : none}${ages}` });
}

// ---- a fresh one -------------------------------------------------------------------------------------------------------

/** What a person calls the trigger picked here (issue #1359), where its entry has a name; null otherwise. */
const calledOf = (v, s) => { const called = (report(v)?.options ?? []).find((o) => o.index === s.index)?.called; return typeof called === "string" && called !== `trigger ${s.index + 1}` ? called : null; };
/** The CLI's preparation of the selected sandbox: folded below Prepare (issue #1293), and below the read-only line where the page offers none (PR 6). */
const prepareArgv = (s) => ["pi-dispatch", "sandbox", "--new", s.repo, "--ref", s.ref, "--as", String(s.index), ...(s.pin ? ["--pin"] : [])];
const asIndexText = (v, s) => `The CLI’s --as takes a zero-based file index: ${calledOf(v, s) ?? `trigger row ${s.index + 1}`} is index ${s.index}.`;

function sourceNote(data) {
  if (!data?.fromRun) return null;
  const at = data.sourceRun?.historicalIndex;
  return line(html`Preparing from <a class="link" href="${runHref(data.fromRun)}">${data.fromRun}</a>. The ref starts at HEAD because the record holds no created pull request. ${at !== null && at !== undefined ? `Its historical trigger row was ${at + 1}; that does not prove the current row's identity.` : "Its original trigger identity is unavailable."} Choose the current trigger explicitly.${String(data.sourceRun?.backend).startsWith("openshell") ? " Its original OpenShell venue cannot prepare a sandbox; deliberately choose a compatible local or podman trigger." : ""}`);
}

export function sandboxNew(v) {
  if (!allowed(v) || v.query?.gatewaySelect) return null;
  const title = "A fresh one", sub = null;
  // Issue #844: with no report the triggers and hosts to choose from are not known, so no form offers an empty choice.
  if (!report(v)) return notReady(title, sub);
  const s = selected(v), data = report(v), options = data.options ?? [];
  const hostOptions = hostsOf(v).filter((h) => !h.unreadable && !h.stale && h.settings && (!data.eligibleHosts || data.eligibleHosts.includes(h.name))).map((h) => ({ value: h.name, label: `${h.name}, ${h.settings.defaultBackend ?? "venue not published"}` }));
  const fields = [
    ui.field({ label: "Repository", id: "sb-repo", control: ui.input({ id: "sb-repo", name: "repo", value: s.repo ?? "", placeholder: "owner/repository", required: true, autocomplete: "off", spellcheck: false }) }),
    ui.field({ label: "As the jobs of", id: "sb-trigger", control: ui.select({ id: "sb-trigger", name: "index", value: s.index === undefined ? "" : String(s.index), options: [{ value: "", label: "Choose an automation" }, ...options.map((o) => ({ value: String(o.index), label: o.label }))] }) }),
    ui.field({ label: "Start from", id: "sb-ref", control: ui.input({ id: "sb-ref", name: "ref", value: s.ref ?? "HEAD", code: true, required: true, autocomplete: "off", spellcheck: false }), hint: "HEAD is the default branch. Or a branch, a tag, a commit, or pr:42." }),
    ui.field({ label: "Machine", id: "sb-host", control: ui.select({ id: "sb-host", name: "host", value: s.host ?? "", options: [{ value: "", label: "Choose a machine" }, ...hostOptions] }) }),
    ui.field({ label: "Keep it", id: "sb-pin", control: ui.select({ id: "sb-pin", name: "pin", value: s.pin ? "1" : "0", options: [{ value: "0", label: "as long as the machine keeps one" }, { value: "1", label: "pinned" }] }) }),
  ];
  const plan = data.plan;
  const end = v.query?.repo || v.query?.fromRun ? html`<a class="link" href="${hrefOf("sandboxes")}">Close</a>` : null;
  const form = html`${sourceNote(data)}<form method="get" action="${hrefOf("sandboxes")}" class="wf-cardform" data-live-hold>${data.fromRun ? html`<input type="hidden" name="fromRun" value="${data.fromRun}">` : null}<div class="ew-f">${fields}</div><div class="tk__acts">${ui.btn({ type: "submit", label: "Review settings", kind: "sm" })}</div></form>`;
  if (!plan) return wfCard({ title, sub, end, body: html`${form}${line(data.refusal ?? "It shows what you get first. Nothing starts yet.", true)}` });
  const facts = props([
    ["Image", html`<span class="code">${plan.image ?? "not published"}</span>`],
    ["Size", plan.size ? `${plan.size.memMiB} MiB, ${plan.size.cpuCenti / 100} CPU` : "not published"],
    ["Network", plan.egress?.armed ? "a job’s allowlist, through the host’s egress proxy" : "open: the egress policy is off"],
    ["Kept", `${plan.pin ? `pinned for ${plan.pinDays} days` : `for ${plan.retentionHours} hours`}, on ${plan.host}`],
  ]);
  // A fresh sandbox has no run to quote: what a job of that trigger would load on that host, or that this is unknown.
  const loads = foldHtml("What pi can load in the shell", html`${lines(sandboxFreshRows({ hostLoads: hostLoadsOf(v.data), host: plan.host, triggerIndex: s.index, called: calledOf(v, s) ?? undefined, flow: data.flow ?? null, flowBasis: data.flowBasis ?? null, mcp: data.mcp ?? [], withholdsPackages: data.withholdsPackages === true, excludes: data.excludes ?? [], image: plan.image }).map(([label, parts]) => [label, wordsHtml(parts)]))}<p>${LOADED_WORDS.freshFoot}</p>`);
  const cli = ui.fallback([prepareArgv(s)], { host: asIndexText(v, s) });
  const costs = html`${line(`The worker clones on ${plan.host} with a credential for this repository, then drops it.`)}${line("No container starts, no model runs, no dollars are spent and no run slot is taken.")}`;
  const act = acts(v)
    ? html`<div class="tk__acts">${ui.actForm({ action: "sandbox-prepare", hidden: [["repo", s.repo], ["index", s.index, "int"], ["ref", s.ref], ["host", s.host], ["pin", Boolean(s.pin), "json"]], label: "Prepare it", kind: ["sm", "primary"], icon: "plus" })}</div>`
    : line("This console is read-only, so it prepares nothing.");
  return wfCard({ title, sub, end, body: html`${form}<h3 class="wf-h3">What you get, as its jobs do</h3>${facts}${loads}${costs}${act}${cli}` });
}

// ---- open now ----------------------------------------------------------------------------------------------------------

/**
 * Why the cleanup notices are not whole (issue #988, `noticesShort`): their read did not answer, or the list is cut at
 * its cap, or a notice in it does not parse. One sentence, "could not be read", said all three.
 */
const NOTICES_NOTE = Object.freeze({
  unread: "Some sandbox cleanup notices could not be read. Inspect the host if a terminal ended unexpectedly.",
  cut: `More cleanup notices are kept than the first ${SHELLS_SHOWN} this list holds. Inspect the host if a terminal ended unexpectedly.`,
  rows: "A cleanup notice does not parse and is left out. Inspect the host if a terminal ended unexpectedly.",
});
const NOTICE_WHY = Object.freeze({
  "network-kept": "The sandbox network was kept because cleanup could not be confirmed. Inspect this host’s runtime and network before removing either.",
  "network-cleanup-failed": "Sandbox network cleanup failed. Inspect this host’s runtime and egress network before retrying cleanup.",
  "runtime-unreadable": "The runtime could not be read. An expired shell registration does not prove the container stopped. Inspect this host before reopening or cleaning it.",
});

const endForm = (v, s, kind = ["sm", "ghost"]) => (acts(v) && !v.query?.gatewaySelect ? ui.actForm({ action: "sandbox-end", hidden: [["host", s.host], ["id", s.id], ["nonce", s.nonce], ["containerId", s.containerId]], label: "End", kind }) : null);

function shellItem(v, s) {
  const driver = sandboxDriverText(v, s);
  const end = endForm(v, s, ["sm", "danger"]);
  return html`<li>${ui.icon("terminal", { size: "sm" })}<span><b><span class="code">${s.id}</span> on ${s.host}</b><small>Opened by ${s.by ?? "the terminal operator"} on ${s.venue}. Open since ${Number.isFinite(s.since) ? exactTimeHtml(s.since) : "not published"}${Number.isFinite(s.since) && s.since <= v.now ? `, ${ageText(v.now - s.since)}` : null}.</small>${driver === null ? null : html`<small>${driver}</small>`}<div class="tk__acts">${sandboxNativeLink({ icon: "terminal", id: s.id, host: s.host, verb: "attach", label: "Attach in Terminal" })}${sandboxBrowserLink(v, s)}${end}</div>${sandboxCopy({ id: s.id, host: s.host, verb: "attach", ...targetsOf(v), list: true })}</span></li>`;
}

export function sandboxNow(v) {
  if (!allowed(v)) return null;
  const data = report(v), choosing = v.query?.gatewaySelect === true;
  // Issue #844: no report is no shell list, so neither "0 shown" nor "no shell was registered" is said of it.
  if (!data) return choosing ? notReady("Open now") : null;
  const back = html`<a class="link" href="${hrefOf("sandboxes")}">Return to Sandboxes</a>`;
  // Issue #1360: an enrollment that could not be read is not a gateway that is off.
  if (choosing && v.data?.browserGateways?.problem) return wfCard({ title: "Open now", body: html`${attention(v.data.browserGateways.problem)}${line(html`Whether the browser gateway is enabled for ${v.query.host} is not known. ${back}.`, true)}` });
  if (choosing && !v.data?.browserGateways?.enabledHosts?.includes(v.query.host)) return wfCard({ title: "Open now", body: line(html`The browser gateway is not enabled for ${v.query.host}, so there is no shell to choose here. ${back}.`, true) });
  const here = (x) => !choosing || x.host === v.query.host;
  const sessions = (data.sessions ?? []).filter(here);
  const short = data.sessionsMore > 0 || data.sessionsUnreadable > 0, unread = Boolean(data.sessionsUnavailable), why = noticesShort(data);
  const notices = (data.notices ?? []).filter(here).map((n) => attention(html`<b>${n.host}, ${n.id}</b>: ${NOTICE_WHY[n.reason] ?? "Sandbox cleanup needs inspection on this host."} <a class="link" href="${hostHref(n.host)}">Inspect host</a>.`));
  const body = html`${choosing ? line(html`Choose an already-open shell on ${v.query.host}. Each browser opening needs your current operator token. ${back}.`) : null}${notices}${why === null ? null : attention(NOTICES_NOTE[why])}${short ? attention(`The registered shell list is incomplete: at least ${data.sessionsMore ?? 0} more and ${data.sessionsUnreadable ?? 0} unreadable registrations.`) : null}${unread ? attention(SANDBOX_WORDS.shellsUnread) : sessions.length ? html`<ul class="wf-next">${sessions.map((s) => shellItem(v, s))}</ul>` : short ? line(SANDBOX_WORDS.noneReadable) : html`${line(SANDBOX_WORDS.noShells)}${line(SANDBOX_WORDS.noShellsWhy)}`}${line(SANDBOX_WORDS.oneShell)}`;
  return wfCard({ title: "Open now", sub: unread ? null : `${sessions.length} ${short || why !== null ? "shown" : "open"}`, body });
}

// ---- the ones that wait for an answer ----------------------------------------------------------------------------------

/** What one keeps of its machine's memory, or that nobody says. */
const keepsText = (m) => (m.asleep ? "keeps no memory" : m.mib ? `keeps ${m.mib % 1024 === 0 ? `${m.mib / 1024} GiB` : `${m.mib} MiB`} of memory` : "how much memory it keeps is not known");

function pausedItem(v, r, held) {
  const item = workItemOfRun(r), task = item === null ? null : hrefTo(v, "task", { item });
  const what = task === null ? html`<a class="link code" href="${runHref(r.jobId)}">${r.jobId}</a>` : html`<a class="link" href="${task}">${shortRef(item)}</a>`;
  // The state's own line, as the task's page has it. That it holds something shared is a state of its own; another lock is said here.
  const lock = r.pause.lock !== null && typeof r.pause.lock === "object" && r.pause.state !== "lock" ? `, holds ${r.pause.lock.name}` : null;
  const line = pauseLineHtml(r.pause, { id: r.pause.id, now: v.now, several: r.several, you: false, acts: acts(v), answered: r.answered, ended: r.ended === true, held, alone: true });
  return html`<div><p class="wf-say"><b>${what}</b> ${r.host === null ? "its host is not known" : html`on ${r.host}`}, ${keepsText(r.memory)}${lock}${task === null ? ", its task is not known" : html`, attempt <a class="link code" href="${runHref(r.jobId)}">${r.jobId}</a>`}</p>${line}</div>`;
}

/** Why the list may lack one, a sentence each: what could not be read, and what a bound left out. */
function pausedGaps(d) {
  return [
    d.questionsUnread ? "The open questions could not be read." : null,
    d.questionsMore ? "More questions are open than are listed here." : null,
    d.hostsUnread ? "The jobs of one host or more could not be read." : null,
    d.unread > 0 ? `Whether ${d.unread === 1 ? "one more sandbox waits" : `${d.unread} more sandboxes wait`} could not be read.` : null,
    d.cut > 0 ? `${d.cut} more open ${d.cut === 1 ? "question was" : "questions were"} not looked at.` : null,
    d.hostsMore > 0 ? `The hosts did not name ${d.hostsMore} of their jobs.` : null,
  ].filter((x) => x !== null);
}

export function sandboxPaused(v) {
  const d = v.data?.pausedSandboxes;
  if (!allowed(v) || v.query?.gatewaySelect || d === undefined) return null;
  if (!Array.isArray(d?.rows)) return wfCard({ title: SANDBOX_WORDS.paused, body: attention(SANDBOX_WORDS.pausedUnread) });
  const gaps = pausedGaps(d), n = d.rows.length;
  const silent = d.silent.map((x) => line(html`${x.host} says that <a class="link code" href="${runHref(x.jobId)}">${x.jobId}</a> waits, and its worker says no more of it yet.`));
  const none = n === 0 && silent.length === 0 && gaps.length === 0;
  const keys = d.rows.some((r) => !["asleep", "waking"].includes(r.pause.state)) ? line(PAUSE_WORDS.keys) : null;
  const body = none ? line(SANDBOX_WORDS.pausedNone) : html`${line(SANDBOX_WORDS.pausedWhy)}${gaps.length === 0 ? null : attention(`${gaps.join(" ")} ${SANDBOX_WORDS.pausedPart}`)}${n === 0 ? null : html`<div class="wf-stack">${d.rows.map((r) => pausedItem(v, r, d.held))}</div>`}${silent}${keys}`;
  return wfCard({ title: SANDBOX_WORDS.paused, sub: none || n === 0 ? null : `${n} ${gaps.length > 0 ? "shown" : n === 1 ? "sandbox" : "sandboxes"}`, body });
}

// ---- how one opens -----------------------------------------------------------------------------------------------------

/** How the opener reaches each host the console knows of: its SSH target, this computer, or that none is set. */
function reach(v) {
  const config = v.data?.sandboxHosts?.hosts;
  if (!config) return line(targetsUnread(v) ? "Not known: the terminal targets could not be read." : "Not known: this console handed on no terminal targets.", true);
  const names = [...new Set([...hostsOf(v).map((h) => h.name), ...Object.keys(config)])];
  if (names.length === 0) return line("No host is known here yet. A machine's Settings in Fleet set its SSH target, deployment folder and paths.");
  return html`<ul class="wf-lines">${names.map((name) => {
    const set = Object.hasOwn(config, name) ? config[name] : null;
    return html`<li><b>${name}</b>: ${set === null ? "no terminal target yet, so the opener cannot reach it." : set.target === null ? "this computer, without SSH." : html`<span class="code">${set.target}</span>`} <a class="link" href="${targetHref(name)}">${set === null ? "Set it" : v.readOnly ? "See it" : "Change it"}</a></li>`;
  })}</ul>`;
}

export function sandboxHow(v) {
  if (!allowed(v) || v.query?.gatewaySelect) return null;
  const gateway = v.data?.browserGateways, enrolled = gateway?.enabledHosts ?? [];
  // Nothing was read of the gateway or the inventory: how it stands is not known, and no count is given.
  const unknown = !gateway && !report(v);
  const stands = gateway?.problem ? attention(gateway.problem) : line(enrolled.length ? html`${enrolled.length} ${enrolled.length === 1 ? "host is" : "hosts are"} enrolled: ${enrolled.join(", ")}.<span class="sandbox-opener"> Open in browser stands beside a registered shell in Open now.</span>` : unknown ? "Not known: whether a host is enrolled could not be read." : "No host is enrolled in this console. Ask the host operator to configure the optional gateway.");
  const way = (glyph, title, text) => html`<li>${ui.icon(glyph, { size: "sm" })}<span><b>${title}</b><small>${text}</small></span></li>`;
  const install = html`<p>Once, on your own computer. It trusts its own copy of the hosts’ settings, so download and install again after one changes; a link cannot change them.</p><p><a class="link" href="/api/sandbox-hosts" download="sandbox-hosts.json">Download opener hosts</a></p>${openerInstallFold()}`;
  return wfCard({ title: "How it opens", body: html`<ul class="wf-next">${way("terminal", "In your own terminal", SANDBOX_WORDS.terminal)}${way("globe", "In the browser, through the gateway", SANDBOX_WORDS.gateway)}</ul>${stands}${!gateway?.problem && shellsShort({ browserGateways: gateway }) === "unread" ? attention("Who drives or watches a shell in the browser could not be read.") : null}${v.data?.sandboxHostsProblem ? attention(html`<b>The terminal targets could not be read</b>: ${v.data.sandboxHostsProblem}`) : null}${v.readOnly ? line("This console is read-only, so browser attachment is unavailable.") : null}${foldHtml("Install the opener", install)}${foldHtml("How each host is reached", reach(v))}${foldHtml("The gateway", html`<p>${SANDBOX_WORDS.browser}</p><p>${SANDBOX_WORDS.browserStart}</p>`)}` });
}

// ---- the page itself (issue #1713): a line each -----------------------------------------------------------------------------------

/** The most lines of a list on the page; the rest are in its part. */
export const SANDBOXES_FIRST = 5;
/** The runs whose workspaces and shells the page names, for the one read of their records (`pages.mjs`). */
export const sandboxRunIds = (data) => [...new Set([...(data?.hosts ?? []).flatMap((h) => h.rows ?? []).filter((r) => !r.prepared).map(rowId), ...(data?.sessions ?? []).map((s) => s.id)])].filter((id) => typeof id === "string").slice(0, 24);
/** A workspace by its task where its run's record was read, else by its run, or that a person prepared it. */
const nameOf = (v, id, prepared) => { const record = v.data?.runNames?.[id] ?? null; return prepared ? "One you prepared" : record === null ? html`<span class="code">${id}</span>` : jobTitle(v, record); };
const allLink = (href, words) => html`<a class="link" href="${href}">${words}</a>`;

/**
 * `p-wsbc-open`: a line a shell that is open now. What a cleanup left, or that the list is not whole, stands over them. On the page of one
 * sandbox it is that one's shell alone, under it: Attach, the browser's route and End are nowhere else in sight there. Where it has none
 * and every list was read whole there is no card; where one was not, the card says so and never that there is none.
 */
export function sandboxOpen(v) {
  if (!allowed(v) || v.query?.gatewaySelect) return null;
  const data = report(v), id = v.query?.id ?? null;
  if (!data) return notReady("Open now");
  const here = (x) => id === null || (x.id === id && (!v.query.host || x.host === v.query.host));
  const sessions = (data.sessions ?? []).filter(here), notices = (data.notices ?? []).filter(here);
  const short = data.sessionsMore > 0 || data.sessionsUnreadable > 0, why = noticesShort(data);
  if (id !== null && sessions.length + notices.length === 0 && !data.sessionsUnavailable && !short && why === null) return null;
  const look = notices.length > 0 ? `${plural(notices.length, "sandbox")} did not close cleanly, on ${[...new Set(notices.map((n) => n.host))].join(", ")}.` : why !== null ? "What did not close cleanly is not known in full." : null;
  const published = rows(v);
  const shells = sessions.map((s) => {
    const driver = v.data?.browserGateways?.drivers?.find((d) => d.host === s.host && d.id === s.id && d.nonce === s.nonce) ?? null;
    const since = Number.isFinite(s.since) && s.since <= v.now ? ` ${ageText(v.now - s.since)} ago` : "";
    const row = published.find((r) => rowId(r) === s.id && r.host === s.host);
    return {
      mark: "terminal", href: id === null ? oneHref({ id: s.id, host: s.host }) : "#p-wsbc-now", title: nameOf(v, s.id, row?.prepared === true), small: `on ${s.host}. ${s.by ?? "The terminal's operator"} opened it${since}${driver === null ? "" : `, ${driver.by} drives`}`,
      button: html`<span class="cl-b">${sandboxNativeLink({ icon: "terminal", id: s.id, host: s.host, verb: "attach", label: "Attach" })}${sandboxBrowserLink(v, s)}${endForm(v, s)}</span>`,
    };
  });
  const body = html`${look === null ? null : attention(html`${look} ${allLink("#p-wsbc-now", "Look at it")}`)}${data.sessionsUnavailable ? attention(SANDBOX_WORDS.shellsUnread) : shells.length > 0 ? ui.lineList(shells.slice(0, SANDBOXES_FIRST), { say: true, above: true }) : line(id !== null ? (short ? "Whether a shell is open on it is not known." : "No shell is open on it.") : short ? SANDBOX_WORDS.noneReadable : "No shell is open.")}${short ? line("The list is not whole.") : null}${moreLink(shells.length - SANDBOXES_FIRST, "#p-wsbc-now")}`;
  return wfCard({ title: "Open now", sub: data.sessionsUnavailable || shells.length === 0 ? null : `${short ? "at least " : ""}${shells.length}`, end: allLink("#p-wsbc-now", "In full"), body });
}

/** `p-wsbc-kept`: a line a workspace that is kept, until when, and how it is opened, or why it cannot be. */
export function sandboxKept(v) {
  if (!allowed(v) || v.query?.gatewaySelect) return null;
  const data = report(v);
  if (!data) return notReady("Kept");
  const all = rows(v);
  const open = (r) => canOpen(r) && !past(r, v.now);
  const small = (r) => (!canOpen(r) ? `${r.host}, on ${venueOf(r) ?? "a venue"}, which has no shell` : past(r, v.now) ? `${r.host}, past its time` : html`${r.host}, ${r.pin ? "pinned " : ""}${Number.isFinite(r.until) ? html`until ${exactTimeHtml(r.until)}, ${ageText(r.until - v.now)} left` : "until when is not known"}`);
  const sorted = [...all].sort((a, b) => Number(open(b)) - Number(open(a)));
  const lines_ = sorted.slice(0, SANDBOXES_FIRST).map((r) => ({
    mark: !canOpen(r) ? "minus" : past(r, v.now) ? "hourglass" : "box", href: oneHref(r), title: nameOf(v, rowId(r), r.prepared === true), small: small(r),
    button: !canOpen(r) ? ui.btn({ kind: ["sm", "ghost"], label: "Why", href: oneHref(r) }) : past(r, v.now) ? pinForm(v, r) : goLink(v, r, "sm"),
  }));
  const gaps = [...hostsOf(v).filter((h) => h.unreadable || h.stale || h.more > 0).map((h) => h.name), ...(data.more > 0 ? ["other machines"] : [])];
  const body = html`${lines_.length === 0 ? line(gaps.length === 0 ? "Nothing is kept." : "Nothing that was read is kept.") : ui.lineList(lines_, { say: true, above: true })}${moreLink(all.length - SANDBOXES_FIRST, "#p-wsbc-all")}${gaps.length === 0 ? null : attention(html`What ${gaps.join(", ")} ${gaps.length === 1 && !(data.more > 0) ? "keeps" : "keep"} is not known in full. ${allLink("#p-wsbc-all", "Why")}`)}`;
  return wfCard({ title: "Kept", sub: all.length === 0 ? null : `${gaps.length === 0 ? "" : "at least "}${all.length}`, end: allLink("#p-wsbc-all", "In full"), body });
}

/** What is left of a wait, as its line says it. */
function waitSmall(v, r) {
  const left = Number.isSafeInteger(r.pause.until) && r.pause.until > v.now ? ` for ${ageText(r.pause.until - v.now)}` : "";
  const at = r.host === null ? "" : `on ${r.host}, `;
  const state = pauseStandsAs(r.pause, { answered: r.answered, held: v.data?.pausedSandboxes?.held, ended: r.ended === true });
  return `${at}${{ lock: `holds a lock${left}`, sent: "answered, and it goes on in a moment", waking: "it goes on now", ending: "its question is closed", asleep: `sleeps, and keeps its place${left}` }[state] ?? `keeps its place${left}`}`;
}

/** `p-wsbc-wait`: a line a sandbox that waits for an answer, which opens its task; nothing where none does and all were read. */
export function sandboxWait(v) {
  const d = v.data?.pausedSandboxes;
  if (!allowed(v) || v.query?.gatewaySelect || d === undefined) return null;
  const title = "Waiting for your answer", end = allLink("#p-wsbc-paused", "In full");
  if (!Array.isArray(d?.rows)) return wfCard({ title, body: attention(SANDBOX_WORDS.pausedUnread) });
  const gaps = pausedGaps(d);
  if (d.rows.length === 0 && d.silent.length === 0 && gaps.length === 0) return null;
  const list = d.rows.map((r) => { const item = workItemOfRun(r); return { mark: ui.mark("ask", { you: true }), href: (item === null ? null : hrefTo(v, "task", { item })) ?? runHref(r.jobId), title: jobTitle(v, r), small: waitSmall(v, r) }; });
  return wfCard({ title, sub: list.length === 0 ? null : `${gaps.length > 0 ? "at least " : ""}${list.length}`, end, body: html`${list.length === 0 ? null : ui.lineList(list.slice(0, SANDBOXES_FIRST), { say: true })}${moreLink(list.length - SANDBOXES_FIRST, "#p-wsbc-paused")}${gaps.length + d.silent.length === 0 ? null : line(SANDBOX_WORDS.pausedPart)}` });
}

/** `p-wsbc-rest`: the ways on. */
export function sandboxRest(v) {
  if (!allowed(v) || v.query?.gatewaySelect) return null;
  const gateway = v.data?.browserGateways, enrolled = gateway?.enabledHosts ?? [];
  const config = v.data?.sandboxHosts?.hosts;
  const names = config ? new Set([...hostsOf(v).map((h) => h.name), ...Object.keys(config)]).size : null;
  const how = "#p-wsbc-how";
  // The buttons that need the script stand in several cards; this one is in sight beside each of them.
  return wfCard({ title: ui.REST_TITLE, body: html`${ui.ways([
    { icon: "terminal", title: "Install the opener", small: "once, on your computer", href: how },
    { icon: "globe", title: "Open it in the browser", small: gateway?.problem || !gateway ? "not known" : enrolled.length === 0 ? "off" : `on for ${plural(enrolled.length, "machine")}`, href: how },
    { icon: "plug", title: "How each machine is reached", small: names === null ? "not known" : String(names), href: how },
  ])}<noscript>${line(SANDBOX_WORDS.noScript)}</noscript>` });
}

export const SANDBOX_PANELS = Object.freeze([["p-wsbc-one", sandboxOne], ["p-wsbc-open", sandboxOpen], ["p-wsbc-kept", sandboxKept], ["p-wsbc-wait", sandboxWait], ["p-wsbc-fresh", sandboxNew], ["p-wsbc-rest", sandboxRest], ["p-wsbc-now", sandboxNow], ["p-wsbc-all", sandboxAll], ["p-wsbc-paused", sandboxPaused], ["p-wsbc-how", sandboxHow]]);
