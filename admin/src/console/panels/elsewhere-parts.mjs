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
  // Three lines, each within a card line's 160 characters.
  copyMinority: (self, others) => [
    `This console's machine, ${self}, is the one whose triggers file differs: ${others} ${others.includes(" and ") ? "agree" : "has another"}.`,
    `A copy from here would spread ${self}'s file over theirs, so none is offered.`,
    `Make the file on ${self} agree with theirs, then the schedules install again.`,
  ],
  copyUnknown: "Which machine's file is this console's is not known here, so no copy is offered: this console's own machine publishes no schedules.",
  fireSay: (host) => html`It runs on <b>${host}</b>, so Fire now goes to that machine's worker, and this page says where the request is.`,
  fireLabel: "Preview Fire now",
  fireViewer: "An operator fires it from this page: the request goes to that machine's worker.",
  fireNoHost: "Which machine serves it is not known here, so Fire now cannot be asked of one. Its schedule still fires there.",
  putBackTitle: "A copy of the triggers file",
  putBackSay: (host) => `${host}'s triggers file is a copy a console made, and ${host} keeps its own beside it: Put back writes it back, while ${host}'s file is still that copy.`,
  putBackLabel: (host) => `Put ${host}'s own file back`,
  putBackViewer: "An operator puts a machine's own file back from this page, after a preview.",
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

/** One state of a request, with the card's mark for it: clock sent, play taken, done done, refused refused, hourglass no answer. */
const STATE_ICONS = Object.freeze({ Sent: "clock", Taken: "play", Done: "done", Read: "done", Refused: "refused", "No answer": "hourglass", "Not sent": "hourglass", "Not known": "attention" });
const line = (b, small) => html`<li>${ui.icon(STATE_ICONS[b] ?? "clock", { size: "sm" })}<span><b>${b}</b><small>${small}</small></span></li>`;
/** Where to look when an answer is gone: the machine's own file, its runs, or the log read again. */
const LOOK = Object.freeze({ "triggers-copy": (h) => `look at ${h}'s triggers file, or preview the copy again, which says whether ${h}'s file is this one`, "triggers-restore": (h) => `look at ${h}'s triggers file, or preview Put back again`, "cron-fire": (h) => `look at its runs and at the jobs on ${h}`, "resident-log": () => "read it again" });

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
  const nothing = ask.op === "cron-fire" ? "started" : ask.op === "resident-log" ? "read" : "written";
  if (ask.state === "no-answer") return html`<ul class="wf-next">${line("Sent", html`${at}`)}${line("No answer", `${host} did not take it within 2 minutes; nothing was ${nothing}`)}</ul>`;
  if (ask.state === "withdrawn") return html`<ul class="wf-next">${line("Sent", html`${at}`)}${line("Not sent", `${host}'s worker did not take it in 30 seconds, so it was taken back off its queue; nothing was ${nothing}`)}</ul>`;
  if (ask.state === "refused") return html`<ul class="wf-next">${line("Sent", html`${at}`)}${line("Refused", `with ${host}'s own reason: ${said(ask.reason)}`)}</ul>`;
  if (ask.state === "unknown") {
    const why = ask.reason === "answer-gone" ? `${host}'s worker took it, and its answer is gone: whether it acted is not known. To see, ${(LOOK[ask.op] ?? LOOK["resident-log"])(host)}.` : `${host}'s worker failed while it answered, so whether it acted is not known. To see, ${(LOOK[ask.op] ?? LOOK["resident-log"])(host)}.`;
    return html`<ul class="wf-next">${line("Sent", html`${at}`)}${line("Not known", why)}</ul>`;
  }
  if (ask.op === "cron-fire" && ask.state === "applied") {
    const job = typeof ask.plan?.jobId === "string" ? ask.plan.jobId : null;
    return html`<ul class="wf-next">${line("Sent", html`${at}`)}${line("Taken", html`${host} queued it on ${ask.plan?.queue ?? "its queue"}${job === null ? "" : html` as <a class="link code" href="${hrefOf("run", { id: job })}">${job}</a>`}`)}${done ? line("Done", "its run started, and shows in its last runs") : null}</ul>`;
  }
  if (ask.op === "triggers-copy" && (ask.state === "applied" || ask.state === "unchanged")) return html`<ul class="wf-next">${line("Sent", html`${at}`)}${line("Done", ask.state === "unchanged" ? `${host}'s file was this one already` : `${host}'s worker wrote the file; schedules install again once every machine agrees`)}</ul>`;
  if (ask.op === "triggers-restore" && (ask.state === "applied" || ask.state === "unchanged")) return html`<ul class="wf-next">${line("Sent", html`${at}`)}${line("Done", `${host}'s own file is back; schedules install again once every machine agrees`)}</ul>`;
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
  // This console's machine in the smaller part, on its own clock: its file is the one that differs, and a copy from here would
  // spread it over the others'. No copy is offered then; the file is made to agree here first.
  const sameClock = [self, ...others.filter((h) => !clockOnly.includes(h))];
  const groups = new Map();
  for (const h of sameClock) groups.set(h.fpCron, (groups.get(h.fpCron) ?? 0) + 1);
  const most = Math.max(...[...groups.entries()].filter(([fp]) => fp !== self.fpCron).map(([, n]) => n), 0);
  if (most > groups.get(self.fpCron)) return { unknown: false, minority: true, targets: [], clockOnly: clockOnly.map((h) => h.name), clock, from: self.name, agree: sameClock.filter((h) => h.fpCron !== self.fpCron).map((h) => h.name) };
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
  if (copy.minority) return html`${ELSEWHERE_WORDS.copyMinority(copy.from, listed(copy.agree)).map((line) => html`<p class="wf-sys__l">${line}</p>`)}${clock}`;
  if (copy.targets.length === 0) return html`${clock}<p class="wf-sys__l">${ELSEWHERE_WORDS.copyNone}</p>`;
  if (view?.role !== "operator") return html`${clock}<p class="wf-sys__l">${ELSEWHERE_WORDS.copyViewer}</p>`;
  if (!changesOffered(view)) return clock;
  // Each machine's newest request, a copy or its Put back, said under the buttons.
  const asks = copy.targets.map((host) => {
    const a = elsewhereAskOf(view, "triggers-copy", host, host);
    const b = elsewhereAskOf(view, "triggers-restore", host, host);
    return askLines(a !== null && b !== null ? (a.at >= b.at ? a : b) : a ?? b);
  });
  return html`<div class="tk__acts">${copy.targets.map((host, i) => ui.actForm({ action: "triggers-copy", hidden: [["host", host]], label: ELSEWHERE_WORDS.copyLabel(host), kind: i === 0 ? ["sm", "primary"] : ["sm"], icon: "box" }))}</div>${asks}${clock}<p class="wf-sys__l">${ELSEWHERE_WORDS.copyFrom(copy.from)}</p>`;
}

/** The live machines, this console's own aside, whose triggers file is a copy a console made with their own kept: `{ name, before, copy }`. */
export function putBackHostsOf(view) {
  const hosts = view?.data?.snapshot?.hostBudgets;
  const self = view?.data?.snapshot?.doctorSelf ?? null;
  return (Array.isArray(hosts) ? hosts : []).filter((h) => typeof h?.name === "string" && h.name !== self && h.putBack && /^[a-f0-9]{64}$/.test(h.putBack.before ?? "") && /^[a-f0-9]{64}$/.test(h.putBack.copy ?? "")).map((h) => ({ name: h.name, before: h.putBack.before, copy: h.putBack.copy }));
}

/**
 * Put back where a person looks later (issue #1359 row 11), not only on the banner after a copy: each machine whose file is still
 * a copy a console made, with its own file kept (its registry row's `putBack`), says so with Put back (`triggers-put-back`, its
 * preview and Confirm), an operator's on a console that takes changes, and where its last request is. Null where none is.
 */
export function putBackActs(view, hosts = putBackHostsOf(view)) {
  if (hosts.length === 0) return null;
  const may = view?.role === "operator" && changesOffered(view);
  return html`${hosts.map((h) => html`<p class="wf-sys__l">${ELSEWHERE_WORDS.putBackSay(h.name)}</p>${may ? html`<div class="tk__acts">${ui.actForm({ action: "triggers-put-back", hidden: [["host", h.name], ["before", h.before], ["copy", h.copy]], label: ELSEWHERE_WORDS.putBackLabel(h.name), kind: ["sm"], icon: "rerun" })}</div>${askLines(elsewhereAskOf(view, "triggers-restore", h.name, h.name))}` : null}`)}${may ? null : view?.role === "operator" ? null : html`<p class="wf-sys__l">${ELSEWHERE_WORDS.putBackViewer}</p>`}`;
}
