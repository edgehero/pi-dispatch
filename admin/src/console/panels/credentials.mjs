/**
 * Settings > What jobs hold (issue #1311, the WorkCredentials card): what a job has in hand while it runs, and when that stops. The model
 * relay on each machine, the forge tokens of the newest runs and how each ended, what the jobs of each automation would hold now, and
 * the tokens that ended in the last day.
 *
 * WHAT WAS HELD comes from run records, in closed words; WHAT WOULD BE from the triggers file and what each live machine publishes. No value
 * and no name of a secret is on this page: a run's own page names them, for an operator.
 */
import { relayOfRecord } from "@edgehero/pi-dispatch/model-relay-record";
import { recordedCredentials } from "@edgehero/pi-dispatch/job-credentials-record";
import { venueCustody } from "../../read-model.mjs";
import { hrefOf } from "../addresses.mjs";
import { forgeTokenEndText, forgeTokenOwnerText } from "../credential-words.mjs";
import { jobsHold } from "../held-by-jobs.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { props, wfCard } from "./automation-page.mjs";
import { count, deploymentUnread, hostsUnread, mirrorUnread, plural, runLink, timeHtml, usdText } from "./common.mjs";
import { automationNamed } from "./network-parts.mjs";
import { WHAT_IT_IS, hostHref, list, note, tableOf } from "./fleet-parts.mjs";
import { says } from "./machine-parts.mjs";

const DAY_MS = 24 * 3_600_000;
const FORGE_ROWS = 12;

export const CREDENTIALS_WORDS = Object.freeze({
  relay: "A job with an API key holds a token of its own for the relay on its machine, good while the job runs. The key stays on the machine.",
  relaySome: "On a machine whose relay is set up, a job with an API key holds a token of its own for it, good while the job runs. The key stays on the machine.",
  relayNone: "The model relay is not used on any machine, so a job with an API key holds the key itself. With the relay it gets a token of its own instead, and that ends with the job.",
  boxed: "Every machine here runs its jobs on OpenShell. A job with an API key holds a placeholder there, which OpenShell swaps for the key outside the sandbox.",
  lease: "the job holds a short-lived access token that the machine renews. The sign-in stays on the machine",
  stays: "the key is in the job, and its run says so",
  forge: "A GitHub App's token is for one repository and an hour at most, and ends with the job.",
  goesOn: "pi-dispatch cannot end a personal token, a gh login, or a GitLab, Forgejo or Azure DevOps token: it goes on.",
  autos: "What a job would hold if it started now. What a job did hold is on its run's page.",
  noRuns: "None of the runs kept here held a forge token, or an earlier release wrote their records.",
  noAutomations: "No automation yet.",
  unread: "The machines could not be read, so what their jobs hold is not known. The next refresh tries again.",
  noMachine: "No machine is running, so none says what its jobs hold.",
  short: "Not every run of this day could be read, so there may be more.",
  runsUnread: "The run history could not be read, so which tokens ended is not known.",
});

const RELAY_STATE = Object.freeze({
  off: "off on this machine", "no-policy": "not used: its network policy is off, or it runs its jobs elsewhere than on Docker or Podman", "not-set-up": "not set up: its jobs hold the key", unasked: "not asked yet",
  down: "does not answer", other: "something else answers on its port",
});
/** What a machine's relay does now, in words. `up` says its release, which stays behind where an upgrade did not restart it. */
export function relayStateText(relay) {
  if (relay === null || relay === undefined) return "not published: its worker is of an earlier release";
  if (relay.state === "up") return `answers${relay.release === null ? "" : `, ${relay.release}`}`;
  // With subscriptions alone, or endpoints that take no key, there is none to hold.
  if (relay.state === "not-set-up" && !Object.values(relay.providers ?? {}).some((how) => !["subscription", "no-key"].includes(how))) return "not set up: it has no key to give a job";
  return `${RELAY_STATE[relay.state]}${["down", "other"].includes(relay.state) ? (relay.due ? ", so jobs wait" : ", so its jobs hold the key") : ""}`;
}
/** Whether it only counts or keeps to the cap too, and how far it is from that. */
export function relayModeText(relay, wanted = 50) {
  if (!relay || ["off", "no-policy", "not-set-up"].includes(relay.state)) return "";
  if (relay.mode === "enforce") return "counts, and keeps each job to its cap";
  return relay.setting === "count" ? "counts only" : `counts; ${relay.runs} of ${wanted} jobs in a row agreed with pi's own count`;
}
const bad = (relay) => ["down", "other"].includes(relay?.state) && relay.due;

export function credentialsRelay(view) {
  const hosts = list(view.data?.snapshot?.hostBudgets).filter((h) => typeof h?.name === "string");
  const stays = [...new Set(hosts.flatMap((h) => Object.entries(h.modelRelay?.providers ?? {}).filter(([, how]) => !["relay", "subscription"].includes(how)).map(([name]) => name)))].sort();
  const rows = hosts.map((h) => [bad(h.modelRelay) ? ui.mark("fix") : ui.mark(), html`<a class="link" href="${hostHref(h.name)}">${h.name}</a>`, relayStateText(h.modelRelay), relayModeText(h.modelRelay), h.modelRelay ? count(h.modelRelay.jobs) : ""]);
  // Set up is a relay that answers, or one its jobs wait for: on any other machine the key is in the job.
  const used = hosts.filter(({ modelRelay: r }) => r && (r.state === "up" || (["down", "other", "unasked"].includes(r.state) && r.due))).length;
  // On OpenShell alone no job holds a key, with a relay or without.
  const open = hosts.filter(({ backends }) => !(list(backends?.blessed).length > 0 && backends.blessed.every((venue) => venueCustody(venue) === "layer")));
  const none = open.length > 0 && used === 0, boxed = hosts.length > 0 && open.length === 0;
  return wfCard({
    title: none ? "Model keys are in the jobs" : "Model keys stay on the machines",
    body: html`<p class="wf-say">${boxed ? CREDENTIALS_WORDS.boxed : none ? CREDENTIALS_WORDS.relayNone : used === hosts.length && used > 0 ? CREDENTIALS_WORDS.relay : CREDENTIALS_WORDS.relaySome}</p>${props([["A subscription", CREDENTIALS_WORDS.lease], ...(boxed ? [] : [[stays.length === 0 ? "A provider the relay does not serve" : stays.join(", "), CREDENTIALS_WORDS.stays]])])}${deploymentUnread(view) || hostsUnread(view.data?.snapshot ?? null)
      ? says("attention", ui.mark("fix"), CREDENTIALS_WORDS.unread)
      : hosts.length === 0 ? note(CREDENTIALS_WORDS.noMachine) : tableOf("The model relay on each machine", [{ name: WHAT_IT_IS }, "Machine", "Relay", "What it does", { words: "Jobs using it", num: true }], rows, { stack: true })}`,
  });
}

/**
 * The records this page reads, newest first, with what each held; null where the history was not read. `short`: runs of the last day may
 * be missing, since another machine's were not read or the records reach less far back, so a count of them is a floor.
 */
function recordsOf(view) {
  const s = view.data?.snapshot;
  const all = s?.recordDetails instanceof Map ? [...s.recordDetails.values()] : Array.isArray(s?.runs) ? s.runs : null;
  const missing = mirrorUnread(s?.runMirror) || !(s?.recordDetails instanceof Map);
  if (all === null || (missing && all.length === 0)) return null;
  const at = (r) => Date.parse(r.endedAt ?? r.startedAt ?? "") || 0;
  const records = all.map((r) => ({ r, held: recordedCredentials(r?.credentials), relay: relayOfRecord(r?.relay), at: at(r) })).sort((a, b) => b.at - a.at);
  return Object.assign(records, { short: missing || (s.recordsWhole !== true && view.now - (records.at(-1)?.at ?? view.now) < DAY_MS) });
}

export function credentialsForge(view) {
  const records = recordsOf(view);
  const running = list(view.data?.snapshot?.active).filter((j) => typeof j?.jobId === "string" && ["github", "gitlab", "forgejo", "azure"].includes(j.kind));
  const live = running.map((j) => [runLink(j.jobId), j.target ?? "", "", "with the job, which runs"]);
  const ended = (records ?? []).filter(({ held, r }) => held?.forge !== undefined && !running.some((j) => j.jobId === r.jobId))
    .map(({ r, held, at }) => [runLink(r.jobId), r.target ?? "", forgeTokenOwnerText(held.forge), html`${forgeTokenEndText(held.forge, r.forgeTokenEnd)}${at > 0 ? html` <small class="muted">${timeHtml(at, view.now)}</small>` : null}`]);
  const rows = [...live, ...ended].slice(0, FORGE_ROWS);
  return wfCard({
    title: "Forge tokens",
    body: html`${rows.length === 0 ? note(records === null ? CREDENTIALS_WORDS.runsUnread : CREDENTIALS_WORDS.noRuns) : tableOf("Forge tokens of the newest runs", ["Attempt", "For", "Whose", "Ends"], rows, { stack: true })}${note(CREDENTIALS_WORDS.forge)}${note(CREDENTIALS_WORDS.goesOn)}`,
  });
}

export function credentialsAutomations(view) {
  const triggers = view.data?.snapshot?.triggers;
  const all = Array.isArray(triggers?.triggers) && !triggers.unreadable ? triggers.triggers : null;
  if (all === null) return wfCard({ title: "What each automation's jobs hold", body: note("The triggers file could not be read.") });
  const rows = all.map((t, i) => {
    const index = Number.isSafeInteger(t?.index) ? t.index : i;
    const holds = jobsHold({ ...t, index }, view.data.snapshot);
    const unknown = "not known: no live machine would run it";
    return [html`<a class="link" href="${hrefOf("trigger", { index })}">${automationNamed(view, { ...t, index })}</a>${t.off === true ? html` <small class="muted">off</small>` : null}`, holds.model ?? unknown, holds.forge ?? unknown, holds.secrets];
  });
  return wfCard({ title: "What each automation's jobs hold", body: html`${rows.length === 0 ? note(CREDENTIALS_WORDS.noAutomations) : html`${tableOf("What each automation's jobs hold", ["Automation", "Model", "Forge", "Secrets"], rows, { stack: true })}${note(CREDENTIALS_WORDS.autos)}`}` });
}

export function credentialsLog(view) {
  const records = recordsOf(view);
  const title = "Ended in the last 24 hours";
  if (records === null) return wfCard({ title, body: says("attention", ui.mark("fix"), CREDENTIALS_WORDS.runsUnread) });
  const day = records.filter(({ at }) => view.now - at < DAY_MS);
  const of = (word) => day.filter(({ r }) => r.forgeTokenEnd === word);
  const least = (n) => `${records.short ? "at least " : ""}${count(n)}`;
  const line = (icon, head, text) => html`<li>${ui.icon(icon, { size: "sm" })}<span><b>${head}</b>${text === null ? null : html`<small>${text}</small>`}</span></li>`;
  const links = (rows) => html`${rows.slice(0, 5).map(({ r }, i) => html`${i === 0 ? "" : ", "}${runLink(r.jobId)}`)}${rows.length > 5 ? ` and ${count(rows.length - 5)} more` : ""}`;
  const [revoked, rejected, failed, theirs] = ["revoked", "rejected", "revoke-failed", "not-revocable"].map(of);
  const relayed = day.filter(({ relay }) => relay !== null && !relay.lost);
  const sum = (key) => relayed.reduce((total, { relay }) => total + (relay[key] ?? 0), 0);
  const outside = relayed.filter(({ relay }) => relay.outside > 0);
  return wfCard({
    title,
    body: html`<ul class="wf-next">${line("done", `${least(revoked.length)} revoked with their job`, rejected.length === 0 ? null : `${count(rejected.length)} more were over already`)}${line(failed.length > 0 ? "failed" : "done", `${least(failed.length)} could not be revoked`, failed.length === 0 ? null : html`${links(failed)}: each stopped working by itself within the hour`)}${theirs.length === 0 ? null : line("info", `${least(theirs.length)} ${theirs.length === 1 ? "goes" : "go"} on`, "a token of the machine's own, which pi-dispatch cannot end")}${relayed.length === 0 ? null : line("spend", `${records.short ? "at least " : ""}${plural(sum("calls"), "call")} through the model relay`, html`${usdText(sum("costMicros"))} in ${plural(relayed.length, "run")}${outside.length === 0 ? "" : html`. Some came from another program in the job: ${links(outside)}`}`)}</ul>${records.short ? note(CREDENTIALS_WORDS.short) : null}`,
  });
}
