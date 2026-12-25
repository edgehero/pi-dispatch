/** The ConnectionsScreen card, from page-specific, already projected deployment facts (#751). */
import { RECEIVER_FORGES, RECEIVER_OUTCOMES, receiverForgeFacts } from "@edgehero/pi-dispatch/receiver-status";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { table } from "./config-ui.mjs";
import { WEBHOOK_SECRET_KEYS, ageText, hostAskOf, hostOperation, hostSecretForm, hostSettingForm, settingHosts, timeHtml, triggerNameAt, utcText, webhookSecretForm, exactTimeHtml } from "./common.mjs";
import { envKeyOf } from "@edgehero/pi-dispatch/env-registry";
import { docsHref } from "../../words.mjs";
import { hookRunsView } from "@edgehero/pi-dispatch/hook-runs";
import { hrefOf } from "../addresses.mjs";
import { mcpSignInFix, mcpSignInList } from "./mcp-sign-ins.mjs";
import { PROBES_KEY, probesText } from "../probe-change.mjs";

const data = (view) => view.data?.connections ?? null;
const operator = (view) => view.role === "operator" && !view.readOnly;
const triggerLink = (view, i) => html`<a href="${hrefOf("trigger", { index: i })}">${triggerNameAt(view, i, `trigger ${i + 1}`)}</a>`;
const triggers = (view, rows) => rows.length ? html`${rows.map((i, n) => html`${n ? ", " : null}${triggerLink(view, i)}`)}` : "no trigger";
const unknown = (view) => view.role === "agent" ? html`<p>${state("not published in this agent view", "idle", "info")}</p>` : html`<p>${state("connection facts unavailable", "attention", "info")} Reload to try again.</p>`;
const card = (view, title, body, sub = null) => ui.card({ title, sub, body: data(view) ? body(data(view)) : unknown(view) });
const hostLink = (name) => html`<a href="${`/fleet/host?name=${encodeURIComponent(name)}`}">${name}</a>`;
const state = (word, tone = "idle", glyph = tone === "ok" ? "done" : tone === "failed" ? "failed" : tone === "attention" ? "attention" : "minus") => html`<span class="cn-state tone-${tone}">${ui.icon(glyph, { size: "sm" })}<span>${word}</span></span>`;
const cell = (first, second = null) => html`<span class="cn-cell"><span>${first}</span>${second === null ? null : html`<small>${second}</small>`}</span>`;
const docs = (path, label) => ui.outLink({ href: docsHref(path), label });
const detailTable = (label, heads, rows, empty) => ui.tbl({ label, heads, rows, empty, stack: true });

/**
 * The pollers' line under GitHub's polling (issue #970), from their heartbeats, or null when the view carries none (it
 * was read without them). A reporting poller names its host and beat age, whatever the deployment says; one that keeps
 * an older triggers file says so in the attention tone, with the command for an operator who may act and a sentence for
 * anyone else. With none reporting, a complete read says "no poller reported" and an incomplete one "poller not known",
 * only where the deployment runs a poller by `pollerExpected` (the view's `expected`, the rule `pi-dispatch status`
 * asks): an App deployment that takes webhooks shows its installation's repositories as polling on and runs no poller.
 */
function pollerLine(pollers, canAct) {
  if (!pollers || typeof pollers !== "object") return null;
  const hosts = Array.isArray(pollers.hosts) ? pollers.hosts : [];
  if (hosts.length) return html`${hosts.map((h, n) => html`${n ? "; " : null}${h.unreadable ? html`poller on ${hostLink(h.name)}: ${state("heartbeat unreadable", "attention", "info")}` : h.triggers === "kept" ? html`poller on ${hostLink(h.name)}, beat ${ageText(h.ageMs)} ago: ${state("on an older triggers file", "attention")} ${canAct ? html`Run <span class="code">pi-dispatch triggers check</span> on that host.` : "An operator can check the triggers file on that host."}` : html`poller running on ${hostLink(h.name)}, beat ${ageText(h.ageMs)} ago`}`)}`;
  if (pollers.expected !== true) return null;
  return pollers.complete === true ? state("no poller reported", "attention", "info") : state("poller not known", "attention", "info");
}

function polling(poll, pollers = null, canAct = false) {
  if (!poll) return state("not offered");
  const line = pollerLine(pollers, canAct);
  if (poll.state === "off") return line === null ? state("off") : cell(state("off"), line);
  if (poll.state !== "on") return line === null ? state("unknown", "attention", "info") : cell(state("unknown", "attention", "info"), line);
  const first = html`${state("on", "ok")} · ${poll.seconds} s`;
  const repos = html`${poll.source === "app-installation" ? "App installation repositories" : "POLL_REPOS"}${poll.repos.length ? html` · ${poll.repos.join(", ")}` : null}`;
  return line === null ? cell(first, repos) : html`<span class="cn-cell"><span>${first}</span><small>${repos}</small><small>${line}</small></span>`;
}

function forgeRow(view, f, pollers = null, canAct = false) {
  // Issue #879: GitHub polled on purpose is not an unconfigured forge. Its auth, polling and who may fire still apply
  // (the poller runs the same gate), so the row keeps them and says only that the webhook route is not served.
  if (f.enabled === false && f.name === "github" && f.ingest === "poll") {
    const auth = f.auth.split("; ");
    return { cells: [html`<b>${f.name}</b>`, cell(state("polled", f.polling?.state === "on" ? "ok" : "attention"), "by the poller, as How GitHub events arrive says below"), { html: cell(auth[0], auth.length > 1 ? auth.slice(1).join("; ") : null), wide: true }, { html: html`<span class="muted">No webhook: <span class="code">serve</span> mounts no GitHub route, so path <span class="code">${f.path}</span> answers 404</span>`, wide: true }, { html: polling(f.polling, pollers, canAct), wide: true }, { html: f.access, wide: true }] };
  }
  if (f.enabled === false) return { cells: [html`<b>${f.name}</b>`, state("not configured"), { html: html`<span class="muted">No activation setting${f.name === "github" ? " or active GitHub trigger" : ""} names it.</span>`, wide: true }, { html: html`<span class="muted">path <span class="code">${f.path}</span> answers 404</span>`, wide: true }, { html: null, hidePhone: true }, { html: null, hidePhone: true }] };
  const auth = f.auth.split("; ");
  const enabled = f.enabled === null ? state("configuration unknown", "attention", "info") : state(html`armed by ${f.triggers.length ? html`${f.triggers.length === 1 ? "trigger" : "triggers"} ${f.triggers.map((index, n) => html`${n ? ", " : null}<a href="${hrefOf("trigger", { index: index })}" aria-label="${triggerNameAt(view, index, `Trigger ${index + 1}`)}">${triggerNameAt(view, index, String(index + 1))}</a>`)}` : "settings"}`, "ok");
  const secret = f.secret.set === null ? state("unknown", "attention", "info") : f.secret.set ? state("set", "ok") : state("not set", "attention", "failed");
  return { cells: [html`<b>${f.name}</b>`, cell(enabled, f.triggers.length || !f.activationKeys.length ? null : html`<span class="code">${f.activationKeys.join(", ")}</span>`), { html: cell(auth[0], auth.length > 1 ? auth.slice(1).join("; ") : null), wide: true }, { html: cell(html`${f.verification}, <span class="code">${f.secret.key}</span> ${secret}`, html`path <span class="code">${f.path}</span> · duplicates by <span class="code">${f.deliveryId.replace(/ GUID$/, "")}</span>`), wide: true }, { html: polling(f.polling, pollers, canAct), wide: true }, { html: f.access, wide: true }] };
}

function proxyState(host) {
  if (host.unreadable) return state("unavailable", "attention", "info");
  if (!host.proxy) return state("not published");
  if (host.proxy.level === "ok") return state("running", "ok");
  if (host.proxy.level === "fail") return state("missing", "failed");
  return state("check warning", "attention");
}

function slotPicture(used, slots) {
  if (!Number.isInteger(used) || !Number.isInteger(slots) || slots > 8) return null;
  const count = Math.min(slots, 8);
  return html`<svg class="cn-slots" viewBox="${`0 0 ${count * 12} 12`}" width="${count * 12}" height="12" aria-hidden="true">${Array.from({ length: count }, (_, i) => html`<circle class="${i < used ? "cn-slot-used" : "cn-slot-free"}" cx="${i * 12 + 6}" cy="6" r="4"/>`)}</svg>`;
}

function endpointSlots(endpoint) {
  let fleet;
  if (endpoint.counting === "fleet" && Number.isInteger(endpoint.used) && endpoint.used >= 0) {
    fleet = html`<span>Fleet leases: ${slotPicture(endpoint.used, endpoint.slots)} ${endpoint.used}${Number.isInteger(endpoint.slots) ? html` of ${endpoint.slots}` : " in use"}${endpoint.used > endpoint.slots && Number.isInteger(endpoint.slots) ? " (leases exceed the current declaration)" : ""}</span>`;
  } else if (endpoint.counting === "fleet") fleet = html`<span>Fleet leases: ${state("unknown", "attention", "info")}${Number.isInteger(endpoint.slots) ? html` · ${endpoint.slots} declared here` : null}</span>`;
  else {
    const why = endpoint.counting === "per-machine" ? "per-machine endpoint, no fleet bound" : endpoint.counting === "worker-name-absent" ? "PI_WORKER_NAME not declared in .env, no fleet bound" : endpoint.counting === "host-only" ? "no fleet bound" : "fleet counting unavailable";
    fleet = html`<span>Fleet leases: ${state(["per-machine", "worker-name-absent", "host-only"].includes(endpoint.counting) ? "not counted" : "unknown", ["per-machine", "worker-name-absent", "host-only"].includes(endpoint.counting) ? "idle" : "attention", ["per-machine", "worker-name-absent", "host-only"].includes(endpoint.counting) ? "minus" : "info")} · ${Number.isInteger(endpoint.slots) ? `${endpoint.slots} declared · ` : ""}${why}</span>`;
  }
  return { html: html`<div class="cn-cell">${fleet}${Number.isInteger(endpoint.declaredSlots) ? html`<small>Declared here: ${endpoint.declaredSlots} slots.</small>` : null}${(endpoint.hostCounts ?? []).length ? html`<ul class="cn-endpoint-hosts" aria-label="${`${endpoint.id} host slot counts`}">${endpoint.hostCounts.map((h) => html`<li data-host="${h.name}">${hostLink(h.name)}: ${slotPicture(h.used, h.slots)} <b>${h.used} of ${h.slots}</b>${h.used > h.slots ? " (capacity lowered while slots are held)" : null}<small>${h.fleet ? "shared fleet bound" : "host only, no fleet bound"}${h.ageMs === null ? " · beat age unknown" : html` · beat ${ageText(h.ageMs)} ago`}</small></li>`)}</ul>` : html`<small>Host occupancy not reported.</small>`}</div>`, wide: true };
}

export function connectionsDescription() {
  return "Where jobs come from, what they may reach, and who hears about failures. Names and hosts only.";
}

export function connectionsProblems(view) {
  const v = data(view);
  if (!v && view.role === "agent") return ui.banner({ status: "idle", icon: "info", title: "Limited Connections view", body: "This agent view publishes typed subscription facts. Other deployment details are not published in this view." });
  if (!v) return ui.banner({ status: "attention", title: "Connection facts unavailable", body: "The console could not read this page's sources. Reload to try again." });
  const hit = v.problems[0];
  // Issue #1293 (PR 5): a receiver's missing webhook secret is generated here, on this console's own host, whose .env said so.
  const own = settingHosts(view)[0] ?? null;
  const generate = hit?.generate && own !== null ? webhookSecretForm(view, { id: "cn-problem-secret", key: hit.generate, host: own, set: false, cls: "cn-problem-act", label: "Generate secret" }) : null;
  // Issue #1264: a sign-in is done in its own card below, or by someone else, never on the host's page.
  const signIn = hit?.kind === "mcp" ? mcpSignInFix(view, hit) : null;
  return html`${hit ? ui.banner({ status: "refused", title: hit.title, body: html`${hit.text} ${signIn === null ? hit.fix : signIn.fix}`, actions: signIn !== null ? signIn.action : hit.host || hit.run || generate ? html`${generate}${hit.host ? ui.btn({ href: `/fleet/host?name=${encodeURIComponent(hit.host)}`, label: `Open ${hit.host}` }) : null}${hit.run ? ui.btn({ href: `/run?id=${encodeURIComponent(hit.run)}`, label: `Open ${hit.run}` }) : null}` : null }) : null}${v.environmentUnknown ? ui.banner({ status: "attention", title: "Deployment metadata could not be read completely", body: "Some settings are unknown. Check the deployment's .env and its permissions; no values from an unreadable declaration are shown." }) : null}${v.snapshotUnreadable ? ui.banner({ status: "attention", title: "Fleet facts unavailable", body: v.filesRead === true ? CONNECTIONS_FROM_FILES_TEXT : "The console could not read the host registry, doctor records or trigger facts. File sections remain readable." }) : null}`;
}

/**
 * Under "Fleet facts unavailable" where the file sections were drawn from the files (issue #1073): the triggers, the
 * overlay's MCP servers and the staged packages are the files' own, and only what Valkey holds is not known. It said
 * the trigger facts could not be read, beside sections that drew "not known" of what the files held.
 */
/** The egress card's hosts where the hosts were not read (issue #1073): not known, never "no result is available". */
export const EGRESS_HOSTS_UNREAD = "Not known: the hosts' doctor results could not be read.";
export const CONNECTIONS_FROM_FILES_TEXT = "The console could not read the host registry or doctor records. The triggers, MCP servers and staged packages are read from the deployment's files.";

/**
 * What each forge does with a delivery the receiver answered 503, and where to send it again (receiver.mjs, WHAT A 503
 * MEANS). Keyed by every `RECEIVER_FORGES` member, which the panel test holds; a forge without an entry would throw.
 */
export const RESEND_ADVICE = Object.freeze({
  github: Object.freeze({ doc: "github.md", resend: "GitHub does not resend a delivery answered 503. Redeliver each from the webhook's Recent Deliveries within 3 days; the receiver's log lines name each delivery id." }),
  gitlab: Object.freeze({ doc: "gitlab.md", resend: "GitLab does not resend a delivery answered 503, and after 4 failures in a row it disables the hook for a while (on self-managed, a project hook only where the auto_disabling_web_hooks flag is on). Resend each from the webhook's Recent events within 2 days." }),
  forgejo: Object.freeze({ doc: "forgejo.md", resend: "Forgejo does not resend a delivery answered 503. Replay each from the webhook's recent deliveries; a replay is a new delivery, so replay only what did not run." }),
  azure: Object.freeze({ doc: "azure-devops.md", resend: "Azure DevOps resends a delivery answered 503 for about 3 minutes, and every resend answered 503 counts here too. One still failing after that puts the subscription on probation: Azure retries it up to 7 more times over about 36 hours and sends no new events meanwhile. Check its history under Service hooks." }),
});

/** Said where live receivers serve other forges but not an armed one (issue #879): they armed what they saw at their start. */
export const RESTART_TO_SERVE = "The forge is armed, and the receivers reporting started before it was: a receiver arms a forge when it starts, and answers its deliveries 404 until then. Restart the receiver service to take its webhooks.";

/**
 * Issue #1293: Restart the receiver on each live receiver's host, where a forge was armed after they started: the host's
 * own worker restarts it through its service manager (the host request `receiver-restart`). A receiver names itself by
 * the worker name rule, so its host is a worker's.
 */
function receiverRestarts(view, hosts) {
  if (view?.role !== "operator") return null;
  return html`<div class="su-act">${hosts.map((h) => hostOperation(view, { action: "receiver-restart", host: h.name, label: `Restart the receiver on ${h.name}`, icon: "rerun", argv: ["pi-dispatch", "service", "restart", "--receiver"], cls: "muted" }))}</div>`;
}

function receiverWarnings(v, view = null) {
  const read = v.receiver;
  const hosts = (read?.hosts ?? []).filter((h) => !h.unreadable);
  const banners = [];
  if (read?.complete === true) {
    for (const forge of v.forges.filter((f) => f.enabled === true)) {
      if (hosts.some((h) => h.forges.includes(forge.name))) continue;
      // Issue #879: live receivers that serve other forges but not this one started before it was armed, since a receiver
      // arms a forge only when it starts (a GitHub rule added to a running receiver is reloaded and answered 404). Their
      // service is up, so "check the receiver service" pointed at the wrong cause; a restart is the fix.
      if (hosts.length > 0) banners.push(html`${ui.banner({ status: "attention", title: `Live receivers do not serve ${forge.name} yet`, body: RESTART_TO_SERVE, sm: true })}${receiverRestarts(view, hosts)}`);
      else banners.push(ui.banner({ status: "attention", title: `No live receiver reported for ${forge.name}`, body: "The forge is armed. Check the receiver service on its host; an absent observation does not prove the service stopped.", sm: true }));
    }
    for (const forge of RECEIVER_FORGES) {
      const counts = Object.fromEntries(RECEIVER_OUTCOMES.map((word) => [word, hosts.reduce((sum, h) => sum + receiverForgeFacts(h, forge, v.now).counts[word], 0)]));
      if (counts.unauthorized > 0 && RECEIVER_OUTCOMES.every((word) => word === "unauthorized" || counts[word] === 0)) banners.push(ui.banner({ status: "attention", title: `${forge}: only unauthorized deliveries in 24 UTC hours`, body: "Check the webhook secret on both sides.", sm: true }));
    }
  }
  for (const forge of RECEIVER_FORGES) if (hosts.some((h) => receiverForgeFacts(h, forge, v.now).counts["not-configured"] > 0)) banners.push(ui.banner({ status: "attention", title: `${forge}: deliveries reached an unconfigured route`, body: "Check that the receiver serves this forge and that its webhook URL names the right route.", sm: true }));
  for (const forge of RECEIVER_FORGES) {
    const sum = (word) => hosts.reduce((n, h) => n + receiverForgeFacts(h, forge, v.now).counts[word], 0);
    const lookup = sum("lookup-failed");
    const enqueue = sum("enqueue-failed");
    const n = lookup + enqueue;
    if (n === 0) continue;
    const advice = RESEND_ADVICE[forge];
    banners.push(ui.banner({ status: "attention", title: `${forge}: answered 503 ${read?.complete === true ? "" : "at least "}${n} ${n === 1 ? "time" : "times"} in 24 UTC hours`, body: html`Lookups or enqueues the receiver could not finish: lookup-failed ${lookup}, enqueue-failed ${enqueue}. ${advice.resend} The count is of answers, so a redelivery that succeeds later does not lower it. ${docs(`docs/${advice.doc}#when-a-delivery-fails`, "When a delivery fails")}`, sm: true }));
  }
  return banners;
}

function receiverDeliveries(host, forge, now) {
  const facts = receiverForgeFacts(host, forge, now);
  const rows = RECEIVER_OUTCOMES.map((word) => [html`<span class="code">${word}</span>`, facts.counts[word]]);
  const end = Math.floor(now / 3_600_000) * 3_600_000;
  const byWord = Object.fromEntries(RECEIVER_OUTCOMES.map((word) => [word, new Map(host.deliveries[forge][word].hours)]));
  const hours = Array.from({ length: 24 }, (_, i) => {
    const at = end - (23 - i) * 3_600_000;
    const unobserved = at + 3_600_000 <= host.startedAt;
    const coverage = unobserved ? "before receiver started" : at < host.startedAt ? `since ${utcText(host.startedAt)}` : "observed";
    return [utcText(at), coverage, ...RECEIVER_OUTCOMES.map((word) => unobserved ? "not observed" : byWord[word].get(at) ?? 0)];
  });
  return html`<h3>${forge}${host.forges.includes(forge) ? null : html` <span class="muted">(not served)</span>`}</h3>${ui.facts([["Last taken", facts.lastTaken === null ? "none recorded" : timeHtml(facts.lastTaken)], ["Last refused", facts.lastRefused === null ? "none recorded" : timeHtml(facts.lastRefused)]], { cols: 2 })}<details class="cn-receiver-detail"><summary>${forge}: outcomes in 24 UTC hours</summary>${detailTable(`${host.name} ${forge} delivery outcomes`, ["Outcome", "Count"], rows, "")}
  <details><summary>Counts per UTC hour</summary><p class="muted">Scroll horizontally to compare outcomes. Hours before this receiver started are not observed.</p><div class="cn-receiver-hours-scroll" role="region" aria-label="${`${host.name} ${forge} delivery hours, scroll horizontally`}" tabindex="0">${ui.tbl({ label: `${host.name} ${forge} delivery counts per UTC hour`, heads: ["UTC hour", "Coverage", ...RECEIVER_OUTCOMES], rows: hours })}</div></details></details>`;
}

export function connectionsForges(view) {
  return card(view, "Forges", (v) => {
    const read = v.receiver;
    const hosts = read?.hosts ?? [];
    return html`${receiverWarnings(v, view)}<div class="cn-receivers">${hosts.map((host) => host.unreadable ? html`<p>${hostLink(host.name)}: ${state("receiver observation unreadable", "attention", "info")}</p>` : html`<section aria-label="${`Receiver on ${host.name}`}"><h3>Receiver on ${hostLink(host.name)}</h3><p>Port ${host.port} · ${host.bind === "all" ? "all interfaces" : host.bind === "loopback" ? "loopback" : "specific address"} · beat ${ageText(host.ageMs)} ago · version ${host.version}. Observed ${timeHtml(host.at)}. Receiver started ${timeHtml(host.startedAt)}; counts since then within 24 UTC hours.</p>${RECEIVER_FORGES.filter((forge) => {
      const facts = receiverForgeFacts(host, forge, v.now);
      // Last-event times outlive the count window, including for a route this process never served.
      return host.forges.includes(forge) || facts.lastTaken !== null || facts.lastRefused !== null || Object.values(facts.counts).some((n) => n > 0);
    }).map((forge) => receiverDeliveries(host, forge, v.now))}</section>`)}</div>${read?.complete !== true ? html`<p>${state("Receiver observations could not be read completely", "attention", "info")}. Counts and receiver absence are unknown.${read?.more ? html` ${read.moreUnknown ? "At least " : null}${read.more} more hosts were not read.` : read?.moreUnknown ? " Other indexed hosts may not have been read." : null}</p>` : hosts.length === 0 ? html`<p>No live receiver reported.</p>` : null}<p class="muted">Configured receiver port: ${read?.unknown ? "unknown" : read?.port ?? "unknown"}; live ports are shown above.</p><div class="cn-forge-config">${detailTable("Forge connections", ["Forge", "State", "Auth", "Webhook", "Polling", "Who may fire"], v.forges.map((f) => forgeRow(view, f, v.pollers, operator(view))), "No forge facts available.")}</div><p class="cn-note">${ui.icon("info", { size: "sm" })}<span>Counts cover the current UTC hour and the preceding 23. Last-event times are retained separately. Taken means queued, deduplicated, held or steered; filter drops are separate. Refused includes malformed requests, authentication, configuration, lookup, enqueue and internal errors. The forge's delivery history remains available for individual deliveries.</span></p>`;
  }, "where jobs come from");
}

export function connectionsEgress(view) {
  return card(view, "Egress", (v) => html`${ui.facts([["Posture", v.egress.on === null ? state(v.egress.problem ?? "unknown", "attention", "info") : v.egress.on ? state("on: local and podman jobs reach out only through the host proxy", "ok") : state("off: jobs reach what their host reaches (PI_EGRESS=0)")]], { cols: 1 })}<p class="cn-doc">${docs("docs/egress.md", "Egress rules and OpenShell policy")}</p><h3>Allowlist <span class="code">egress-allowlist.conf</span></h3>${v.egress.allowlist === null ? html`<p>${state("allowlist unavailable", "attention", "info")}</p>` : v.egress.allowlist.length ? html`<p class="cn-hosts">${v.egress.allowlist.map((h) => html`<span class="code">${h}</span>`)}${v.egress.more ? html`<span class="muted">and ${v.egress.more} more</span>` : null}</p>` : html`<p class="muted">No host is listed.</p>`}${detailTable("Egress per host", ["Host", "Proxy", "Checked"], v.egress.hosts.map((h) => [hostLink(h.name), proxyState(h), { html: html`${h.at === null ? state("not published") : timeHtml(h.at)}${h.stale ? html`<br>${state("stale", "attention")}` : null}`, wide: true }]), v.snapshotUnreadable === true ? EGRESS_HOSTS_UNREAD : "No host doctor results are available.")}<p class="cn-note">${ui.icon("info", { size: "sm" })}<span>No proxy check can mean egress off, OpenShell-only or an older doctor; a check is evidence from that time.</span></p>`, "what jobs may reach");
}

export function connectionsEndpoints(view) {
  return card(view, "Model endpoints", (v) => html`<p class="muted"><span class="code">model-endpoints.json</span>; fleet leases first, then each host's own slots and last beat.</p>${v.endpoints === null ? html`<p>${state("endpoints unavailable", "attention", "info")} Correct model-endpoints.json, then render the deployment's egress rules.</p>` : html`<div class="cn-endpoint-scroll" tabindex="0" role="region" aria-label="Model endpoint slots and host occupancy">${detailTable("Model endpoint slots", ["Endpoint", "Host and port", "Key", "Slots in use"], v.endpoints.map((ep) => [{ html: ep.id, id: true }, { html: ep.host === null ? html`<span class="muted">not declared here</span>` : html`<span class="code">${ep.host}:<span class="cn-endpoint-port">${ep.port}</span></span>`, wide: true }, ep.keyless === null ? "not declared here" : ep.keyless ? "keyless" : "provider key required", endpointSlots(ep)]), "No model endpoint is declared.")}</div>`}${(v.endpoints ?? []).filter((ep) => ep.conflict || ep.mixedScope).map((ep) => ui.banner({ status: "attention", title: `${ep.id}: ${ep.conflict ? "hosts declare different slot bounds" : "hosts declare different counting scopes"}`, body: ep.conflict ? "One server, one id: hosts sharing an endpoint id must declare the same slots. Correct model-endpoints.json on those hosts." : "This id has both a shared fleet bound and host-only declarations. Check that each host uses this id for the intended server.", sm: true }))}${v.endpointStatus?.state !== "reported" ? html`<p>${state("Host occupancy unknown", "attention", "info")} The host publications could not be read.</p>` : null}${(v.endpointStatus?.hosts ?? []).filter((h) => h.state !== "reported").map((h) => html`<p>${hostLink(h.name)}: ${state(h.state === "unsupported" ? "newer occupancy format" : h.state === "unreadable" ? "host occupancy unreadable" : "host occupancy not reported", h.state === "not-reported" ? "idle" : "attention", "info")}.</p>`)}${v.endpointStatus?.partial || v.endpointsMore ? html`<p class="muted">Host occupancy is partial.${v.endpointStatus?.more ? html` ${v.endpointStatus.partial ? "At least " : ""}${v.endpointStatus.more} other ${v.endpointStatus.more === 1 ? "host is" : "hosts are"} not listed.` : null}${v.endpointsMore ? html` ${v.endpointStatus?.partial ? "At least " : ""}${v.endpointsMore} other endpoints are not listed.` : null}${(v.endpointStatus?.hosts ?? []).filter((h) => h.endpointsMore > 0).map((h) => html` ${hostLink(h.name)} publishes ${h.endpointsMore} other endpoints.`)}</p>` : null}${v.egress.hosts.filter((h) => h.endpoints).map((h) => ui.banner({ status: "attention", title: `${h.name} reads its own copy of the endpoints file, and it does not load`, body: html`${h.endpoints.label} ${h.endpoints.fix ? html`Fix: ${h.endpoints.fix}` : null} ${h.ageMs === null ? null : html`Checked ${ageText(h.ageMs)} ago.`}`, actions: ui.btn({ href: `/fleet/host?name=${encodeURIComponent(h.name)}`, label: `Open ${h.name}` }), sm: true }))}<p class="cn-note"><a class="link" href="#p-provider-keys">Manage provider API keys</a> separately from endpoint declarations.</p>`);
}

/**
 * Issue #918: the private endpoints this deployment folder declares, and the triggers granted each one, by position.
 * Each host reads its own copy and none publishes it, so this is this folder's declaration, said as such; an id a trigger
 * names that this folder does not declare reads "not declared here", and a file that does not load reads unavailable.
 */
/** Under "Granted to" where the triggers were not read (issue #962): never "no trigger". */
export const GRANTS_UNREAD = "not known: the triggers could not be read";
/** The same of a triggers file that was read and is refused (issue #988, `triggersRefused`). */
export const GRANTS_REFUSED = "not known: the triggers file does not load";
export function connectionsPrivateEndpoints(view) {
  return card(view, "Private endpoints", (v) => {
    const p = v.privateEndpoints;
    if (!p || p.unread) return html`<p>${state("private endpoints unavailable", "attention", "info")} Correct private-endpoints.json, then render the deployment's egress rules.</p>`;
    return html`${detailTable("Private endpoints", ["Endpoint", "Host and port", "Slots", "Granted to"], p.rows.map((e) => [{ html: e.id, id: true }, { html: e.host === null ? html`<span class="muted">not declared here</span>` : html`<span class="code">${e.host}:${e.port}</span>`, wide: true }, e.host === null ? "unknown" : e.slots === null ? "no bound" : `${e.slots} job${e.slots === 1 ? "" : "s"} at a time`, { html: p.triggersUnread === true ? p.triggersRefused === true ? GRANTS_REFUSED : GRANTS_UNREAD : triggers(view, e.triggers), wide: true }]), "No private endpoint is declared.")}${p.more ? html`<p class="muted">${p.more} more are not listed.</p>` : null}<p class="cn-note">${ui.icon("info", { size: "sm" })}<span>Declared in this deployment folder's <span class="code">private-endpoints.json</span>. Each host reads its own copy, which is not published here. Only the jobs of the triggers named reach a device, through the egress proxy. ${docs("docs/egress.md", "Private endpoints")}</span></p>`;
  }, "devices only the named triggers reach");
}

export function connectionsNotify(view) {
  return card(view, "Notifications", (v) => {
    const history = hookRunsView(v.notify.history);
    const rows = history.hosts.map((host) => {
      const last = host.runs[0];
      const bad = last && (last.code !== null && last.code !== 0 || ["timeout", "unresolvable", "spawn", "argv-unusable"].includes(last.detail) || last.detail.startsWith("signal-"));
      return [{ html: hostLink(host.name), id: true }, { html: host.unreadable ? state("hook history unavailable", "attention", "info") : !last ? "no hook run published" : html`${timeHtml(last.at)}<br>${last.jobId === null ? "run id unavailable" : html`<a class="code" href="${`/run?id=${encodeURIComponent(last.jobId)}`}">${last.jobId}</a>`}<br>${state(`${last.detail}${last.code === null ? "" : ` (exit ${last.code})`}`, bad ? "attention" : "idle")}<br><span class="muted">Run: ${last.outcome ?? "unknown"} · ${last.reason}</span>`, wide: true }, { html: host.counts === null ? "unknown" : Object.keys(host.counts).length ? Object.entries(host.counts).map(([detail, count], index) => html`${index ? html`<br>` : null}${detail}: ${count}`) : "none", wide: true }];
    });
    return html`<ul class="cn-icon-list"><li>${ui.icon("comment")}<span><b>Forge comments:</b> on${v.notify.triggers.length ? html`; ${triggers(view, v.notify.triggers)} also ${v.notify.triggers.length === 1 ? "keeps" : "keep"} a status comment up to date` : v.notify.triggersUnread === true ? `; paid failures and requests for input. Which triggers also keep a status comment is ${v.notify.triggersRefused === true ? GRANTS_REFUSED : GRANTS_UNREAD}` : "; paid failures and requests for input"}.</span></li><li>${ui.icon("bell")}<span><b>Failure hook:</b> ${v.notify.unknown ? state("configuration unknown", "attention", "info") : v.notify.hook ? html`<span class="code">PI_ON_FAILURE</span> → <span class="code">${v.notify.hook}</span>, once per paid failure.` : state("not set on this host")} </span></li></ul>${history.partial ? html`<p class="cn-note">${state("Hook history is incomplete or unavailable", "attention", "info")}</p>` : null}<div class="cn-hook-scroll" tabindex="0" role="region" aria-label="Failure hook history">${detailTable("Failure hook runs", ["Host", "Last hook run", "Retained runs by detail"], rows, history.partial ? "hook history unavailable" : "no hook run published")}</div>${history.more ? html`<p class="muted">${history.moreUnknown ? "At least " : null}${history.more} more indexed hosts were not read.</p>` : null}<p class="cn-note">${ui.icon("info", { size: "sm" })}<span>Up to 20 runs per host, kept until seven days after the last append. An exit code describes the hook, not notification delivery. ${docs("docs/notifications.md", "Hook rules")}</span></p>`;
  });
}

export function connectionsMcp(view) {
  return card(view, "MCP servers", (v) => {
    // Issue #1264: a server that takes a sign-in has its own row, with its state and its buttons.
    const signed = new Set((v.mcpSignIns?.servers ?? []).map((s) => s.server));
    const refs = [...new Set((v.mcp?.servers ?? []).flatMap((s) => s.refs ?? []))];
    return html`${v.mcp === null || v.mcp.unreadable ? html`<p>${state("overlay MCP file unavailable", "attention", "info")}</p>` : !(v.mcp.servers ?? []).length && !(v.mcp.refused ?? []).length ? html`<p class="muted">No overlay MCP server is declared.</p>` : null}${mcpSignInList(view, v.mcpSignIns)}<ul class="rows cn-mcp">${(v.mcp?.servers ?? []).filter((s) => !signed.has(s.name)).map((s) => ui.rowPill({ icon: "plug", items: [html`<b class="code">${s.name}</b>`, html`<span>${s.transport} · <span class="code">${s.where}</span></span>`], end: html`<span class="muted">${s.exposure}</span>${s.enabled ? state("on", "ok") : state("off")}` }))}${(v.mcp?.refused ?? []).map((name) => ui.rowPill({ icon: "failed", status: "failed", items: [html`<b class="code">${name}:</b>`, html`<span class="tinted">refused, ${(v.mcp?.problems ?? []).find((p) => p.name === name)?.problem ?? "the server declaration is not admitted by the worker"}.</span>`] }))}${ui.rowPill({ icon: "git", items: [html`<b class="code">forge</b>`, "GitHub or GitLab, as the job token; merge and approval tools withheld. Version in the job image."] })}</ul><p class="cn-note"><span>${refs.length ? html`References <span class="code">${refs.join(", ")}</span>. ` : null}Rewritten from the host's own pi setup by Import pi packages, under Staged pi packages.</span></p>`;
  });
}

/**
 * Issue #1293 (PR 4, `INT-ENV-REGISTRY`): a key's control in the Deployment environment card. Each key says what it does
 * (the registry's sentence); a person changes one through its host's own worker (`host-env-set`, `host-env-unset`), with
 * the restart it needs; a key the registry keeps from browsers, a secret, and a key only the console's own host may
 * change, on another host, each say why in its place.
 */
function envControl(view, e, { host, own }) {
  const entry = envKeyOf(e.key);
  if (!entry) return html`<span class="muted">A provider key: set it under Provider API keys.</span>`;
  if (entry.class === "never") return html`<span class="muted">Never from a browser; ${entry.reason}.</span>`;
  if (entry.secret) return secretControl(view, e, { host, own, entry });
  if (entry.class === "local" && host !== own) return html`<span class="muted">Only on this console's own host; ${entry.reason}.</span>`;
  if (!operator(view)) return null;
  const slug = `env-${e.key.toLowerCase().replace(/_/g, "-")}`;
  const consoleKey = entry.component.includes("console") && entry.component.every((c) => c === "console" || c === "cli");
  const input = entry.input;
  // Issue #1316: this one value holds every health probe, so its forms say what this page was drawn from, or are not drawn.
  const drawn = e.key !== PROBES_KEY ? null : view.data?.hostProbes?.host === host ? view.data.hostProbes : { state: "unread" };
  if (drawn !== null && drawn.state !== "read") return html`<span class="muted">${drawn.state === "refused" ? `The worker refuses the value it holds now: ${drawn.why}. Change it whole on the machine.` : "It could not be read just now, so it is not changed from here. Reload to try again."}</span>`;
  const extra = drawn === null ? [] : [{ name: "seen", value: probesText(drawn.probes), sendsEmpty: true }];
  const values = input === "switch" ? [{ value: "1", label: "1 (on)" }, { value: "0", label: "0 (off)" }] : input && typeof input === "object" ? input.choices.map((c) => ({ value: c, label: c })) : null;
  const set = hostSettingForm(view, { id: slug, key: e.key, host, values, number: input === "number" ? {} : null, label: `New value of ${e.key}`, consoleKey, extra, cls: "cn-env-form" });
  const unset = ui.actForm({ action: "host-env-unset", hidden: [["host", host], ["key", e.key], ["restart", consoleKey ? "now" : "drained"], ...extra], label: "Unset it", kind: ["sm"] });
  return html`<details class="cn-env-edit"><summary>Change</summary>${set}${unset}${entry.widens ? html`<p class="muted">${ui.icon("attention", { size: "sm" })} A change that widens what jobs may do is previewed on its own line: ${entry.widens.reason}.</p>` : null}</details>`;
}

/**
 * Issue #1293 (PR 5, `INT-HOST-SEAL-KEY`): a secret's row, write-only on any host: a password field with Add or Replace
 * (Replace its own action behind a danger confirm) and the restart; a receiver's webhook secret also Generate one. On this
 * console's own host the row's state says which is likely; elsewhere the host's own plan says, and refuses the other.
 */
function secretControl(view, e, { host, own, entry }) {
  if (!operator(view)) return html`<span class="muted">Write-only: its value is never shown.</span>`;
  const slug = `secret-${e.key.toLowerCase().replace(/_/g, "-")}`;
  const set = host === own ? (e.value === "set" ? true : e.value === "not set" ? false : null) : null;
  const form = hostSecretForm(view, { id: slug, key: e.key, host, set });
  const generate = Object.hasOwn(WEBHOOK_SECRET_KEYS, e.key) ? webhookSecretForm(view, { id: `${slug}-gen`, key: e.key, host, set }) : null;
  return html`<details class="cn-env-edit"><summary>Change</summary><p class="muted">Write-only: its value is never shown. A new one is sealed to ${host}'s own key when you confirm, so Valkey holds only the sealed form.</p>${form}${generate ? html`<p class="muted">Or let the console make one: 32 random bytes, ${WEBHOOK_SECRET_KEYS[e.key] === "GitHub" ? "set in the GitHub App too where that host holds it, else shown once" : "shown once"} to paste into ${WEBHOOK_SECRET_KEYS[e.key]}'s webhook form.</p>${generate}` : null}${entry.widens ? html`<p class="muted">${ui.icon("attention", { size: "sm" })} Setting it widens what jobs may do, previewed on its own line: ${entry.widens.reason}.</p>` : null}</details>`;
}

export function connectionsEnvironment(view) {
  return card(view, "Deployment environment", (v) => {
    const hosts = settingHosts(view);
    const own = hosts[0] ?? null;
    const host = typeof view.query?.host === "string" && view.query.host !== "" ? view.query.host : own;
    const elsewhere = host !== null && host !== own;
    const important = new Set(["PI_MAX_COST_USD", "PI_CONCURRENCY", "PI_BACKENDS", "PI_WORKER_NAME", "VALKEY_URL"]);
    const first = v.environment.filter((e) => important.has(e.key) || e.disagrees || !/^(?:not set|unknown)/.test(e.value));
    const rest = v.environment.filter((e) => !first.includes(e));
    const acts = view.role === "operator";
    // Two columns, as the card had before the forms: the narrow card has no room for four, so what a key does and its
    // Change sit under its declaration.
    const heads = ["Key", "Declaration"];
    // On another host the values are that host's, read by its own worker in the preview: this page reads only its own .env.
    const declared = (e) => (elsewhere ? html`<span class="muted">read on ${host} in the preview</span>` : html`${e.value}${e.disagrees ? html`<br>${state("this shell and the .env differ; the service reads the .env", "attention")}` : null}`);
    const rows = (entries) => entries.map((e) => html`<tr><th scope="row" class="code">${e.key}</th><td>${declared(e)}<p class="muted">${envKeyOf(e.key)?.sentence ?? "The provider key pi reads for this provider."}</p>${acts ? html`<div>${host === null ? html`<span class="muted">No host is known here.</span>` : envControl(view, e, { host, own })}</div>` : null}</td></tr>`);
    const picker = acts && hosts.length > 1 ? html`<p class="cn-env-hosts">Settings of ${hosts.map((name, i) => html`${i > 0 ? " · " : ""}${name === host ? html`<b>${name}</b>` : html`<a class="link" href="${hrefOf("connections", name === own ? null : { host: name })}">${name}</a>`}`)}</p>` : null;
    const shownHost = host ?? "this host";
    return html`${picker}${table(`Deployment environment keys${elsewhere ? ` of ${host}` : ""}`, heads, rows(first), "No deployment metadata is available.")}${rest.length ? html`<details class="cn-env-rest"><summary>${rest.length} other keys, not set or unknown</summary>${table("Other deployment environment keys", heads, rows(rest), "")}</details>` : null}<p class="muted">${elsewhere ? `${host}'s values are read by its own worker when a change is previewed.` : `Read from ${shownHost}'s .env as its services read it.`} A change is planned and written by the host that holds it, and restarts what reads it when you choose; a secret's value is never shown and travels sealed to its host's key, and a key that guards the console or names what a host runs is changed only where its row says.</p>`;
  });
}

/**
 * Issue #1293 (PR 6): Import pi packages, a person's request to this console's own host: its worker copies the
 * credential-free part of its pi setup into the overlay and stages its packages (`host-import-pi`), previewed by name and
 * count first. The command folded below it; an import this console asked and whose staging has not shown yet is said.
 */
function importPiControl(view, v) {
  if (view.role !== "operator") return html`<p class="muted">An operator imports and stages the host's pi packages from this card.</p>`;
  const host = settingHosts(view)[0] ?? null;
  const ask = typeof host === "string" ? hostAskOf(view, host, "import-pi") : null;
  const staged = Date.parse(v.packages?.stagedAt ?? "");
  const waiting = ask && !(Number.isFinite(staged) && staged >= ask.at) ? html`<p class="muted" role="status">${ui.icon("hourglass", { size: "sm" })} An import was asked at ${exactTimeHtml(ask.at)}; what it stages shows here when it finishes.</p>` : null;
  return html`${waiting}<p class="muted">Import copies the host's own pi setup (models, skills, persona, MCP servers and extensions, never its sign-ins) into the overlay every job mounts, and stages its pi packages. Its preview lists each extension and package by name first.</p>${hostOperation(view, { action: "host-import-pi", host, label: "Import pi packages", icon: "layers", argv: ["pi-dispatch", "import-pi", "--with-packages"], cls: "muted" })}`;
}

export function connectionsPackages(view) {
  return card(view, "Staged pi packages", (v) => html`${v.packages === null || v.packages.unreadable ? html`<p>${state("staged-package manifest unavailable", "attention", "info")}</p>` : html`${v.packages.stagedAt ? html`<p class="muted">Staged ${timeHtml(Date.parse(v.packages.stagedAt), view.now)}.</p>` : null}${(v.packages.packages ?? []).length ? html`<ul class="cn-list">${v.packages.packages.map((p) => html`<li class="code">${p}</li>`)}</ul>` : html`<p class="muted">No pi package is staged.</p>`}`}<p class="muted">They load into every job except triggers that set <span class="code">"packages": false</span> (${v.packageOptOuts ?? "unknown count"}). The manifest records when, not who.</p>${importPiControl(view, v)}`);
}
