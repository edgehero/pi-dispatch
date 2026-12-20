/**
 * Work on other machines on the pages (issue #1359 row 11): the parts the automation's Overview and History, an always-on
 * automation's History and Fleet's schedules draw of a request to the machine that holds what they show: where the last one
 * is (`askLines`), and Copy the triggers file to the machines whose file differs (`copyTargetsOf`, `copyActs`). Each request is
 * `elsewhere-actions.mjs`'s; what it says comes from the host request client's memory of it (`data.elsewhereAsks`), read again
 * on each load until it is answered. An operator's alone: no other role's load carries it.
 */
import { listed } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { exactTimeHtml } from "../when.mjs";
import { elsewhereReasonWords } from "../elsewhere-words.mjs";
import { changesOffered } from "./common.mjs";

/** The words the pages say of work on other machines, for the ledgers, the docs and the tests. */
export const ELSEWHERE_WORDS = Object.freeze({
  copyLabel: (host) => `Copy the triggers file to ${host}`,
  copyClock: (hosts, clock) => `A copy does not change a clock: set TZ=${clock} in ${hosts}'s .env, then restart ${hosts.includes(" and ") ? "their workers" : "its worker"}.`,
  copyFrom: (from) => `The copy is ${from}'s file, the one this console edits, written by the other machine's own worker after a preview of the change.`,
  copyViewer: "An operator copies the triggers file to the machine that differs from this page, after a preview of the change.",
  copyNone: "No machine's file differs from this console's: what keeps the schedules apart is a clock, set on the machine.",
  copyUnknown: "Which machine's file is this console's is not known here, so no copy is offered: this console's own machine publishes no schedules.",
  fireSay: (host) => html`It runs on <b>${host}</b>, so Fire now goes to that machine's worker, and this page says where the request is.`,
  fireLabel: "Preview Fire now",
  fireViewer: "An operator fires it from this page: the request goes to that machine's worker.",
  fireNoHost: "Which machine serves it is not known here, so Fire now cannot be asked of one. Its schedule still fires there.",
  logLabel: (host) => `Read its log on ${host}`,
  logAgain: (host) => `Read it again on ${host}`,
});

/** The newest ask this console sent for `op` about `key` (a key, or a test of one), and where given of `host`, or null. */
export function elsewhereAskOf(view, op, key, host = null) {
  const asks = Array.isArray(view?.data?.elsewhereAsks) ? view.data.elsewhereAsks : [];
  const about = typeof key === "function" ? key : (k) => k === key;
  for (let i = asks.length - 1; i >= 0; i -= 1) {
    const a = asks[i];
    if (a?.op === op && typeof a.key === "string" && about(a.key) && (host === null || a.host === host)) return a;
  }
  return null;
}

const line = (b, small) => html`<li><span><b>${b}</b><small>${small}</small></span></li>`;

/**
 * Where a request is, as the card's states say it (WorkAutomationHistory `p-wah-elsewhere`): Sent and waiting, Taken, Done,
 * Refused with the machine's own reason, No answer in its two minutes. `done` is what the page knows of its run since (a run
 * of the queued job), for a Start now.
 */
export function askLines(ask, { done = false } = {}) {
  if (ask === null) return null;
  const host = ask.host;
  const at = exactTimeHtml(ask.at);
  const said = (reason) => elsewhereReasonWords(reason, { host, op: ask.op, id: ask.op === "cron-fire" ? ask.key : null, name: ask.op === "resident-log" ? String(ask.key).split(":")[0] : null });
  if (ask.state === "sent") return html`<ul class="wf-next">${line("Sent", html`${at}, waiting for ${host}'s worker`)}</ul>`;
  if (ask.state === "taken") return html`<ul class="wf-next">${line("Sent", html`${at}`)}${line("Taken", `${host}'s worker is answering it`)}</ul>`;
  if (ask.state === "no-answer") return html`<ul class="wf-next">${line("Sent", html`${at}`)}${line("No answer", `${host} did not take it within 2 minutes; nothing was ${ask.op === "cron-fire" ? "started" : ask.op === "triggers-copy" ? "written" : "read"}`)}</ul>`;
  if (ask.state === "refused") return html`<ul class="wf-next">${line("Sent", html`${at}`)}${line("Refused", `with ${host}'s own reason: ${said(ask.reason)}`)}</ul>`;
  if (ask.state === "unknown") return html`<ul class="wf-next">${line("Sent", html`${at}`)}${line("Not known", `${host}'s worker failed while it answered, so whether it acted is not known. Look on its page.`)}</ul>`;
  if (ask.op === "cron-fire" && ask.state === "applied") {
    const job = typeof ask.plan?.jobId === "string" ? ask.plan.jobId : null;
    return html`<ul class="wf-next">${line("Sent", html`${at}`)}${line("Taken", html`${host} queued it on ${ask.plan?.queue ?? "its queue"}${job === null ? "" : html` as <a class="link code" href="${hrefOf("run", { id: job })}">${job}</a>`}`)}${done ? line("Done", "its run started, and shows in its last runs") : null}</ul>`;
  }
  if (ask.op === "triggers-copy" && (ask.state === "applied" || ask.state === "unchanged")) return html`<ul class="wf-next">${line("Sent", html`${at}`)}${line("Done", ask.state === "unchanged" ? `${host}'s file was this one already` : `${host}'s worker wrote the file; schedules install again once every machine agrees`)}</ul>`;
  if (ask.op === "resident-log" && ask.state === "applied") return html`<ul class="wf-next">${line("Read", html`${at}, from ${host}`)}</ul>`;
  return null;
}

/** The live machines that publish a schedule fingerprint, each `{ name, fpCron, tz }`. */
function scheduleHosts(view) {
  const hosts = view?.data?.snapshot?.hostBudgets;
  return (Array.isArray(hosts) ? hosts : []).filter((h) => typeof h?.name === "string" && typeof h.fpCron === "string" && h.fpCron !== "");
}

/**
 * Where Copy the triggers file goes, from this console's own machine (its file is the one this console edits): every other live
 * machine on the same clock whose schedule fingerprint differs from it, each a target; a machine on another clock is a clock to
 * set, which no copy changes (`clockOnly`, with the clock to set). Null where the machines agree, or this console's own machine
 * publishes no schedules (its file is then not known to be any machine's): `unknown`.
 */
export function copyTargetsOf(view) {
  const hosts = scheduleHosts(view);
  if (new Set(hosts.map((h) => h.fpCron)).size < 2) return null;
  const selfName = view?.data?.snapshot?.doctorSelf ?? null;
  const self = hosts.find((h) => h.name === selfName) ?? null;
  if (self === null) return { unknown: true, targets: [], clockOnly: [], clock: null, from: null };
  const clock = typeof self.tz === "string" && self.tz !== "" ? self.tz : null;
  const others = hosts.filter((h) => h.name !== self.name);
  const clockOnly = others.filter((h) => clock !== null && h.tz !== clock);
  const targets = others.filter((h) => !clockOnly.includes(h) && h.fpCron !== self.fpCron);
  return { unknown: false, targets: targets.map((h) => h.name), clockOnly: clockOnly.map((h) => h.name), clock, from: self.name };
}

/**
 * Copy the triggers file, as the card draws it under the machines' table: a button per machine whose file differs (an
 * operator's, on a console that takes changes), each with where its last copy is; the clock to set where one differs; and for any
 * other role the sentence that says an operator copies it here.
 */
export function copyActs(view, copy = copyTargetsOf(view)) {
  if (copy === null) return null;
  if (copy.unknown) return html`<p class="wf-sys__l">${ELSEWHERE_WORDS.copyUnknown}</p>`;
  const clock = copy.clockOnly.length > 0 && copy.clock !== null ? html`<p class="wf-sys__l">${ELSEWHERE_WORDS.copyClock(listed(copy.clockOnly), copy.clock)}</p>` : null;
  if (copy.targets.length === 0) return html`${clock}<p class="wf-sys__l">${ELSEWHERE_WORDS.copyNone}</p>`;
  if (view?.role !== "operator") return html`${clock}<p class="wf-sys__l">${ELSEWHERE_WORDS.copyViewer}</p>`;
  if (!changesOffered(view)) return clock;
  const asks = copy.targets.map((host) => askLines(elsewhereAskOf(view, "triggers-copy", host, host)));
  return html`<div class="tk__acts">${copy.targets.map((host, i) => ui.actForm({ action: "triggers-copy", hidden: [["host", host]], label: ELSEWHERE_WORDS.copyLabel(host), kind: i === 0 ? ["sm", "primary"] : ["sm"] }))}</div>${asks}${clock}<p class="wf-sys__l">${ELSEWHERE_WORDS.copyFrom(copy.from)}</p>`;
}
