/**
 * Residents in the console (issue #1136, `REQ-RESIDENT-SERVICES`, `INT-CONSOLE-STATE-API` "Residents and the lifecycle
 * feed"): the Residents tab of Fleet (`/automation/residents`) and the words one resident's page shares with it (since
 * issue #1359 that page is the WorkResident card's, `resident-page.mjs`; `/automation/residents/<name>`), drawn from
 * the snapshot's `residents` (`residents-view.mjs`), the page's host-local read (`data.residentLocal`), its living page
 * read from Valkey (`data.residentLiving`, issue #1164 and #1166) and its pages (`data.residentPages`, issue #1162).
 *
 * EACH FACT ONCE (issue #1167). The tab says what it is in one summary line; a problem is said in Needs a look and only
 * there (a spent hold among them, which was said six times); each card says what the resident does now, in its page's
 * summary line or one sentence of its state. A resident's page says how it runs in one status line, what it gets one
 * line per kind, and folds its feed, its entry and its audit under More. What a grant that does not hold, a proxy no
 * check could read and a lease held elsewhere mean stays outside the fold.
 *
 * WHO SEES WHAT (ResidentsViewer's rule, the console's role rule): an operator sees every fact, the entry as read-only
 * text, the reason codes behind a state and a segment's end, the audit rows, the living page's words, who answered its
 * questions, and the actions; a viewer sees states (a crash loop and a stored pause's kind among them), hosts, segments,
 * beats, restarts, spend, the living page's state and time and its questions' fixed words, and no credential name,
 * entry, egress host, reason code of a state, audit row, word the resident wrote or action; an agent's page is a
 * viewer's, from the agent projection (`agentResidents`), with its living page as counts. No page writes the
 * `residents` block: only a person changes it, in the triggers file.
 *
 * NOT KNOWN IS NOT NONE: a Valkey that did not answer leaves each row it could not read "Not known", said once, never a
 * resident "not started yet", and a snapshot that could not be read draws no list at all. Where some read did not
 * answer, a fact that read would have given (a lease, a stored pause, the closed segments, the spend, a reservation, its
 * living page) is "not known", never none. A status older than its worker's write cadence allows is what its worker last
 * said, never now.
 */
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { RESIDENT_EGRESS_UNREAD_TEXT, RESIDENT_STATES, residentEgressLostText } from "@edgehero/pi-dispatch/resident-view";
import { RESIDENT_KEEPING_STATES, RESIDENT_NEED_KINDS, agentResidents, killSwitchOver, residentAsks, residentAsksText, residentLastSaid, residentNeedKinds, residentPageState, residentPauseWords, residentsForRole, residentsSwitchNote } from "../../residents-view.mjs";
import { notionalBasisText } from "../../notional-basis.mjs";
import { notOfferedRefs } from "../../held-models.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { NEXT_REFRESH_TEXT, ageText, canAct, clockHtml, timeHtml, unreadText } from "./common.mjs";
import { hrefOf } from "../addresses.mjs";
import { automationTabs, fleetSectionTabs } from "./section-tabs.mjs";
import { chatMoneyText } from "../chat-parts.mjs";

const usd = (micros) => `$${formatMicros(micros)}`;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const gib = (mib) => `${Math.round((mib / 1024) * 100) / 100} GiB`;
const cores = (centi) => `${centi / 100} ${centi === 100 ? "core" : "cores"}`;
const list = (x) => (Array.isArray(x) ? x : []);
const msOfIso = (iso) => typeof iso === "string" ? Date.parse(iso) : Number(iso);
const timeOf = (iso) => timeHtml(msOfIso(iso));
/** The same after "at" or "since" in a sentence, where an age would not read. */
const clockOf = (iso) => clockHtml(msOfIso(iso));
export const residentHref = (name) => hrefOf("resident", { name });

/** Each state as a tone, a glyph and a word: the closed states of `DES-RESIDENT-SUPERVISOR`, and the console's three of its own. */
export const RESIDENT_STATE_WORDS = Object.freeze({
  starting: Object.freeze(["idle", "hourglass", "Starting"]),
  running: Object.freeze(["running", "running", "Running"]),
  restarting: Object.freeze(["attention", "rerun", "Restarting"]),
  paused: Object.freeze(["attention", "pause", "Paused"]),
  "crash-loop": Object.freeze(["failed", "failed", "Crash loop"]),
  stopped: Object.freeze(["idle", "cancel", "Stopped"]),
  refused: Object.freeze(["refused", "refused", "Refused"]),
  elsewhere: Object.freeze(["idle", "fleet", "Runs elsewhere"]),
  "not-started": Object.freeze(["idle", "clock", "Not started yet"]),
  "no-word": Object.freeze(["attention", "clock", "No word in a day"]),
  unknown: Object.freeze(["attention", "attention", "Not known"]),
});

/**
 * What each closed state means, and its one action, for the Every state card. A refused resident's action names what a
 * person does (issue #1167): its worker tries again on its own, and what to fix is its reason's, said on its card.
 */
export const RESIDENT_STATE_MEANING = Object.freeze({
  starting: ["Its lease is held and its hold and network are being made; its container is not up yet.", "Pause"],
  running: ["Its container is up and, where it declares a heartbeat, beating.", "Pause"],
  restarting: ["Between a crash or a missed beat and its next start, inside the backoff.", "Pause"],
  paused: ["Stopped by a person's pause, after an exit 2, or while the fleet's kill switch holds; a pause of its own stays until a person resumes it.", "Resume, or Fleet's resume for the kill switch"],
  "crash-loop": ["Stopped: a failure would have been one restart more than its window allows.", "Resume"],
  stopped: ["Not running for a planned reason: its worker is stopping, or its entry was removed.", "none"],
  refused: ["Its entry or this machine cannot serve it now, for the closed reason it names; its worker tries again on its own.", "Fix what its card says to fix: the next try starts it"],
  elsewhere: ["Its lease is held by a worker other than the one its entry names, or its holder's name is one two workers carry, and that holder has not reported it yet: the holder runs it, and a worker without its lease starts nothing. Once the holder reports, its own state shows, with who holds the lease. Worker names must be unique.", "none"],
});

/**
 * What to fix for each refusal reason (issue #1167, "a refusal names what to fix"), an operator's words beside the code:
 * `docs/residents.md`'s "Before a start" table says the same for each, and a test holds the two and
 * `RESIDENT_REFUSAL_REASONS` to one another, both ways.
 */
export const RESIDENT_REFUSAL_FIX = Object.freeze({
  "credentials-not-built": "A worker of an earlier release refused credentials it does not run: run this release on the entry's worker",
  "console-not-local": "The Assistant runs on the console's machine: name that machine's worker in its entry",
  "egress-host-not-allowed": "Add the host to egress-allowlist.conf, or remove it from egress",
  "egress-provider-host": "A writer may not reach a model provider's host: remove that host from egress",
  "private-endpoint-unknown": "Declare the endpoint in private-endpoints.json",
  "day-hold-above-cap": "Lower dayHoldUsd, wait for the window, or check Valkey",
  "size-above-max": "Lower memory or cpus, or raise PI_RESIDENT_MAX_MEMORY or PI_RESIDENT_MAX_CPUS",
  "project-unknown": "Add the project to the projects file",
  "folder-overlap": "Keep its folder and exchange directories apart from the deployment's folders, the stores no local job may use (the subscription store, the kept sandboxes, the envelope's folder), the artifacts store, the settings file's folder, every trigger's folder and skills folder, and every other resident's",
  "folder-unreadable": "Keep its folder and exchange directories apart from the deployment's folders, the stores no local job may use (the subscription store, the kept sandboxes, the envelope's folder), the artifacts store, the settings file's folder, every trigger's folder and skills folder, and every other resident's",
  "host-budget": "Free room on this machine: one job of the default size must still fit beside it",
  "egress-not-ready": "Run pi-dispatch up, then pi-dispatch egress render and the reload it prints",
  "egress-off": "Residents need the egress policy: turn it on from the machine's page",
  "image-capability": "Build the image from this release's job image, on this machine, and pin its digest",
  "image-missing": "Build the image from this release's job image, on this machine, and pin its digest",
  "venue-unsupported": "Add the venue to PI_BACKENDS",
  "runtime-unavailable": "Valkey or the runtime did not answer; it tries again",
  "history-unwritable": "Let the worker write its logs folder and PI_RESIDENTS_DIR",
  "residents-dir-unwritable": "Let the worker write its logs folder and PI_RESIDENTS_DIR",
  "pause-unreadable": "Valkey or the runtime did not answer; it tries again",
  "lease-unreadable": "Valkey or the runtime did not answer; it tries again",
  "run-args-refused": "The worker would not build its container on that venue (on Podman, no job user to map): check the venue's job-user lines in doctor",
  "model-unknown": "List models the catalog or your overlay knows and the runner's bound prices",
  "model-unpriced": "List models the catalog or your overlay knows and the runner's bound prices",
  "model-fallback-unlisted": "List models the catalog or your overlay knows and the runner's bound prices",
  "model-overlay-unreadable": "List models the catalog or your overlay knows and the runner's bound prices",
  "secret-profile-unknown": "Fix the keys or file secrets the entry declares, as for a trigger's run.secrets",
  "secret-profile-ambiguous": "Fix the keys or file secrets the entry declares, as for a trigger's run.secrets",
  "secret-name-reserved": "Fix the keys or file secrets the entry declares, as for a trigger's run.secrets",
  "secret-unresolved": "Fix the keys or file secrets the entry declares, as for a trigger's run.secrets",
  "secret-resolver-unreachable": "Fix the keys or file secrets the entry declares, as for a trigger's run.secrets",
  "provider-unconfigured": "Declare the provider's API key in secrets, or set it for the worker",
  "dollar-cap": "Lower dayHoldUsd, wait for the window, or check Valkey",
  "budget-unreadable": "Lower dayHoldUsd, wait for the window, or check Valkey",
  "dollar-windows-too-many": "A defect: a resident's dollar windows always fit its hold's record. Report it with the resident_reserve_too_wide log line",
  "forge-profile-unknown": "Declare forge.profile in PI_RENEWABLE_PROFILES and run its resolver by hand with the resident's name",
  "forge-resolver-unreachable": "Declare forge.profile in PI_RENEWABLE_PROFILES and run its resolver by hand with the resident's name",
  "forge-token-refused": "Declare forge.profile in PI_RENEWABLE_PROFILES and run its resolver by hand with the resident's name",
  "credential-expired": "The writer's token could not be renewed in time: run its resolver by hand",
  "model-endpoint-undeclared": "A listed model's server (its overlay baseUrl) is on a port other than 443: declare it in model-endpoints.json, then pi-dispatch egress render and the reload it prints",
  "egress-grant-too-long": "Its hosts, private endpoints and model endpoints come to more than 14: list fewer",
  "starter-missing": "Its starter is not applied on this machine: apply it on Starters, or delete the desk",
  "auth-reauth-required": "Its subscription sign-in needs signing in again: sign in on its owner machine (Connections, or pi-dispatch auth login)",
  "auth-connection-missing": "The login it uses is not in its machine's connections file: add it there and sign it in, or let the entry use one that is there",
  "auth-refresh-uncertain": "Its subscription sign-in needs signing in again: sign in on its owner machine (Connections, or pi-dispatch auth login)",
  "auth-snapshot-too-short": "Its subscription sign-in needs signing in again: sign in on its owner machine (Connections, or pi-dispatch auth login)",
  "auth-binding-changed": "Its subscription sign-in needs signing in again: sign in on its owner machine (Connections, or pi-dispatch auth login)",
  "subscription-stale-binding": "Its subscription sign-in needs signing in again: sign in on its owner machine (Connections, or pi-dispatch auth login)",
  "auth-owner-host": "Its subscription connection belongs to another machine: run it on that machine's worker",
  "auth-adapter-unavailable": "Its Claude sign-in's reviewed adapter is not staged as its connection names it: run pi-dispatch import-pi --with-packages",
  "auth-adapter-conflicting": "Its Claude sign-in's reviewed adapter is not staged as its connection names it: run pi-dispatch import-pi --with-packages",
  "auth-adapter-unapproved": "Its Claude sign-in's reviewed adapter is not staged as its connection names it: run pi-dispatch import-pi --with-packages",
  "auth-adapter-unsupported": "Its Claude sign-in's reviewed adapter is not staged as its connection names it: run pi-dispatch import-pi --with-packages",
  "auth-adapter-disabled": "Its Claude sign-in's reviewed adapter is not staged as its connection names it: run pi-dispatch import-pi --with-packages",
  "auth-store-unavailable": "The subscription's store or usage could not be read; it tries again",
  "auth-usage-unavailable": "The subscription's store or usage could not be read; it tries again",
  "subscription-observation-required": "The subscription's store or usage could not be read; it tries again",
  "auth-policy-invalid": "Its models and its subscription connection do not fit together: check the connection policy and the entry's models",
  "auth-policy-google-client": "The connections file has a Google AI Ultra row without a valid client, which stops every subscription on its machine: fix the row's client",
  "auth-policy-next-terms": "The connections file has a list of next logins without the word that a person read the plans' terms, which stops every subscription on its machine: say so or remove the list",
  "auth-policy-credit": "The connections file has a login whose included credit is not one, which stops every subscription on its machine: correct it or take it out",
  "auth-policy-unpaid-terms": "The connections file has a Google AI Ultra row that does not accept Google's Unpaid Services terms, which stops every subscription on its machine: fix or remove the row",
  "auth-model-unverified": "Its models and its subscription connection do not fit together: check the connection policy and the entry's models",
  "auth-capability-unsupported": "Its models and its subscription connection do not fit together: check the connection policy and the entry's models",
  "auth-endpoint-unsupported": "Its models and its subscription connection do not fit together: check the connection policy and the entry's models",
  "auth-model-not-offered": "It names a model its ChatGPT or Google AI Ultra sign-in does not offer: change its entry's models to ones the sign-in offers (doctor lists them)",
  "auth-venue-unsupported": "Its models and its subscription connection do not fit together: check the connection policy and the entry's models",
  "auth-route-unbounded": "Its models and its subscription connection do not fit together: check the connection policy and the entry's models",
  "auth-mixed-billing": "Its models and its subscription connection do not fit together: check the connection policy and the entry's models",
  "auth-credit-cap-required": "Its connection has paid extra usage: lower dayHoldUsd to its credit, or turn extra usage off",
  "subscription-extra-usage": "Its connection has paid extra usage: lower dayHoldUsd to its credit, or turn extra usage off",
  "messages-not-built": "Its worker does not deliver messages yet: take messages out of its entry, or run it on a worker that does",
  "forge-read-not-built": "Its worker does not read items for it yet: take forgeRead out of its entry, or run it on a worker that does",
});

/** A refused resident's sentence for a viewer, who reads no reason code: what holds it, and that its worker tries again. */
export const REFUSED_VIEWER_TEXT = "Refused: its entry or its machine cannot serve it now, and its worker tries again on its own. What to fix is for operators.";

/** What its worker last said, as a sentence's tail, where its status is only that (`residentLastSaid`). */
const LAST_SAID_TEXT = "No beat or uptime is read from a status this old.";
/** A model side on a spent day, said once on each page: in Needs a look, and on its own page's status line. */
export const HOLD_SPENT_TEXT = "it runs without its model key until 00:00 UTC";
/** A name with closed segments and no status in the last day. */
export const NO_WORD_TEXT = "No word from its worker in the last day";

/** The residents as `view`'s role reads them (`residentsForRole`, or an agent's `agentResidents`), or null with no snapshot. */
export function residentsOf(view) {
  const r = view?.data?.snapshot?.residents;
  if (r === null || r === undefined || typeof r !== "object") return null;
  if (view.role === "operator") return residentsForRole(r, "operator");
  if (view.role === "agent") return agentResidents(r);
  return residentsForRole(r, "viewer");
}

/** Issue #1292: whether a row is the fleet chat, the entry with `console: true` (`residentsForRole`'s `fleetChat`). */
export const isFleetChat = (r) => r?.fleetChat === true;

/**
 * The residents the lists draw (issue #1292, the owner's decision of 7 Dec): `residentsOf(view)` without the fleet chat,
 * which is the console's own helper reached from the chat button, not a service doing a project's work, and its row
 * beside them as `fleetChat` (null where there is none). Every list and count of residents reads this (the Overview's
 * Residents card, Automation's Residents tab and its summary, Automation's All), so none filters on its own; a resident's
 * own page, the host page and the kill switch read `residentsOf`, which keeps it. A block whose only entry is the fleet
 * chat lists none: its state is `none`, with `fleetChat` set, so each list says it holds no resident but the chat.
 */
export function listedResidentsOf(view) {
  const rs = residentsOf(view);
  if (rs === null) return null;
  const fleetChat = rs.rows.find(isFleetChat) ?? null;
  if (fleetChat === null) return { ...rs, fleetChat: null };
  const rows = rs.rows.filter((r) => !isFleetChat(r));
  return { ...rs, rows, fleetChat, state: rs.state === "read" && rows.length === 0 ? "none" : rs.state };
}

/** A resident's state as a badge; a status that is only what was last said is drawn as such. */
export function stateBadge(state, { lastSaid = false } = {}) {
  const [tone, glyph, word] = RESIDENT_STATE_WORDS[state] ?? RESIDENT_STATE_WORDS.unknown;
  return lastSaid ? ui.badge("attention", `Last said: ${word}`, { icon: "clock" }) : ui.badge(tone, word, { icon: glyph });
}

/**
 * Issue #1259: the residents are a tab of Automation (#1257), so their pages draw Automation's row: Residents current
 * on the list, none on one resident's page (`section-tabs.mjs`). Fleet's own row is its hosts and venues.
 */
export const fleetTabs = (view) => fleetSectionTabs(view);

/**
 * Today's spend of a model side: `{ settled, held, hold, left, spent }` in micros, or null where the amounts are not
 * known or there is no hold. `left` is the hold less what is settled and what is held; `spent` is the worker's word
 * (`residentsForRole`'s `spent`), never this arithmetic: a segment that holds its key holds the whole rest of the hold,
 * and a spent day may have money left over.
 */
function spendNow(r) {
  const s = r.spend;
  if (!s || s.unknown || !Number.isSafeInteger(s.holdMicros) || !Number.isSafeInteger(s.settledMicros) || !Number.isSafeInteger(s.heldMicros)) return null;
  return { settled: s.settledMicros, held: s.heldMicros, hold: s.holdMicros, left: Math.max(0, s.holdMicros - s.settledMicros - s.heldMicros), spent: s.spent === true };
}
/** Whether the worker says today's hold is spent: the day ledger's mark, or its status. */
const holdSpent = (r) => r.side === "model" && r.spend?.spent === true;

/**
 * The page's residents and the one fact a page needs beside a row (issue #1136): `unsure`, whether a read Valkey did
 * not answer may have left this row's lease, pause or segments out, so a null there is "not known", never none.
 */
const unsureOf = (rs, r) => Boolean(rs?.unknown) || r?.state === "unknown";

/** A resident's one action: Resume over a stored pause, Fleet while the kill switch holds it, else Pause; none for a viewer. */
export function residentAction(r, view, { small = true, head = false } = {}) {
  if (!canAct(view) || r.state === "unknown") return null;
  const kind = small ? ["sm"] : [];
  const kill = killSwitchOver(view?.data?.snapshot, r.host);
  if ((kill.held?.length ?? 0) > 0 || (!r.paused && r.state === "paused" && r.reason === "kill-switch")) return ui.btn({ kind: [...kind, "ghost"], label: "Open Fleet", href: "/fleet", icon: "fleet" });
  if (r.paused) return ui.actForm({ action: "resident-resume", hidden: [["name", r.name]], label: "Resume", kind: [...kind, "paid"], icon: "play" });
  // Issue #1359: at its own page's head Pause is a plain button beside Message it and Restart (the WorkResident card).
  // Issue #1359: a pause applies at once with its Undo (`atOnce`); the server's preview says so, and the script confirms it.
  return ui.actForm({ action: "resident-pause", hidden: [["name", r.name]], label: "Pause", kind: head ? kind : [...kind, "ghost"], icon: "pause", atOnce: true });
}

/** The states a person's restart acts on (issue #1191): one its worker runs, is starting, or waits to start after a crash. */
const RESTARTABLE_STATES = new Set(["running", "starting", "restarting"]);

/**
 * A resident's second action on its own page (issue #1191): Restart, beside Pause, while its worker runs it or is starting
 * it, with no stored pause and no kill switch over it; none for a viewer. Its preview judges the same again from Valkey
 * and refuses what changed since the page was drawn.
 */
export function residentRestart(r, view) {
  if (!canAct(view) || r.paused || !RESTARTABLE_STATES.has(r.state) || r.elsewhere) return null;
  // A state that is only what its worker last said (stale, or kept with no lease behind it) has nobody to take the ask.
  if (residentLastSaid(r, { now: view.now })) return null;
  if ((killSwitchOver(view?.data?.snapshot, r.host).held?.length ?? 0) > 0) return null;
  return ui.actForm({ action: "resident-restart", hidden: [["name", r.name]], label: "Restart", kind: ["sm", "ghost"], icon: "rerun" });
}

/**
 * Where a resident runs elsewhere (issue #1153, the row's `elsewhere`, the worker's rule over its lease), in words: held
 * by another worker name, or under its own by one of two workers carrying that name. Null where it does not.
 */
export const TWIN_TEXT = (host) => `Two workers carry the name ${host}: the one holding its lease runs it, and the other starts nothing. Give each machine its own PI_WORKER_NAME.`;
const elsewhereText = (r) => (r.elsewhere?.why === "twin" ? TWIN_TEXT(r.elsewhere.host) : `Held by ${r.elsewhere.host}${r.host ? `, not ${r.host}, the worker its entry names` : ""}: ${r.elsewhere.host} keeps it while its own triggers file names it there.`);

/** A viewer's and an agent's words for a grant that does not hold: what the resident reaches meanwhile, not why. */
export const EGRESS_OFF_TEXT = "its proxy is off its network, so it reaches no host until a check writes its grant again; its container keeps running";
export const EGRESS_STAYED_TEXT = "its proxy stayed on its network without its grant, so it may reach more than its own hosts until a check writes the grant again; its container keeps running";

/**
 * The crash loop's sentence (issue #1167): after how many failures (one more than its window allows) in how long, then
 * what holds it. Over a stored pause, when it stopped (its crash-loop pause's time) and what Resume, its one action
 * there (`residentAction`), does. With none stored, Pause is its action, as Needs a look and Needs you offer Resume
 * only over a stored pause: its worker keeps it stopped while it stores its pause, asked again at each tick, and starts
 * it at its next tick where a person has just resumed it. Never its status's time, which moves with each write.
 */
export function crashLoopText(r, { unsure = false } = {}) {
  const failures = Number.isSafeInteger(r.restartsMax) ? plural(r.restartsMax + 1, "failure") : "more failures than its restart window allows";
  const window = Number.isSafeInteger(r.restartsWithinMinutes) ? ` in ${plural(r.restartsWithinMinutes, "minute")}` : "";
  if (!r.paused) {
    if (unsure) return html`Stopped after ${failures}${window}; whether a pause of its own is stored is not known.`;
    return html`Stopped after ${failures}${window}, and no pause of its own is stored now: its worker keeps it stopped while it stores one, or starts it at its next tick where a person has just resumed it.`;
  }
  const at = r.paused.kind === "crash-loop" ? r.paused.at : null;
  const when = typeof at === "string" && Number.isFinite(Date.parse(at)) ? html` at ${clockOf(at)}` : null;
  return html`Stopped${when} after ${failures}${window}. Resume starts it from its entry.`;
}

/**
 * What a resident does now, in one sentence (issue #1167): `{ tone, icon, text }`, where its card has no page summary to
 * show and on its own page under the status line. A refusal names what to fix for an operator (`RESIDENT_REFUSAL_FIX`)
 * and that its worker tries again for anyone else. Null for a running resident whose status holds now: its numbers say it.
 */
export function stateSentence(r, view, unsure, { running = true } = {}) {
  const operator = view.role === "operator";
  if (residentLastSaid(r, { now: view.now, unknown: unsure })) return { tone: "attention", icon: "clock", text: html`Its worker last said ${RESIDENT_STATE_WORDS[r.state][2]} at ${clockOf(r.at)}. ${LAST_SAID_TEXT}` };
  switch (r.state) {
    case "running": {
      // Issue #1153: its holder's own status where another worker name holds its lease, the fact said beside it.
      if (!running) return r.elsewhere ? { tone: "idle", icon: "fleet", text: elsewhereText(r) } : null;
      const up = r.segment ? html` for ${ageText(view.now - Date.parse(r.segment.startedAt))}` : null;
      const beat = Number.isSafeInteger(r.heartbeatAgeMs) ? `, beat ${ageText(r.heartbeatAgeMs)} ago` : "";
      return { tone: "running", icon: "running", text: html`Running${up} on ${r.elsewhere?.host ?? r.host ?? "its machine"}${beat}.${r.elsewhere ? html` ${elsewhereText(r)}` : null}` };
    }
    case "starting": return { tone: "idle", icon: "hourglass", text: `Starting on ${r.host ?? "its machine"}: its hold and network are being made.` };
    case "restarting": return { tone: "attention", icon: "rerun", text: `Restarting after a crash or a missed beat${Number.isSafeInteger(r.restarts) ? `: ${plural(r.restarts, "restart")}${Number.isSafeInteger(r.restartsWithinMinutes) ? ` in ${r.restartsWithinMinutes} minutes` : ""}${Number.isSafeInteger(r.restartsMax) ? `, stops past ${r.restartsMax}` : ""}` : ""}.` };
    case "crash-loop": return { tone: "failed", icon: "failed", text: crashLoopText(r, { unsure }) };
    case "paused": {
      if (!r.paused && r.reason === "kill-switch") return { tone: "attention", icon: "pause", text: "Held by the fleet's kill switch: Fleet's resume starts it again." };
      if (!r.paused) return { tone: "attention", icon: "pause", text: unsure ? "Paused; whether a pause of its own is stored is not known." : "Paused." };
      if (r.paused.kind === "exit-2") return { tone: "attention", icon: "pause", text: html`Stopped at ${clockOf(r.paused.at)} after it exited 2, a refusal a restart would not change. Resume starts it from its entry.` };
      if (r.paused.kind === "crash-loop") return { tone: "failed", icon: "failed", text: crashLoopText(r) };
      // Issue #1234: who paused it, in words that fit: the fleet chat (for whom, to an operator), or a person.
      return { tone: "attention", icon: "pause", text: html`Paused at ${clockOf(r.paused.at)}: ${residentPauseWords(r.paused, { names: operator })}. Resume starts it from its entry.` };
    }
    case "refused": {
      // Issue #1359: a model its sign-in does not offer is named, so the refusal says which of its models to change.
      const unoffered = operator && r.reason === "auth-model-not-offered" ? notOfferedRefs(list(r.models).map((m) => m?.ref)) : [];
      if (unoffered.length > 0) return { tone: "refused", icon: "refused", text: html`Refused (<span class="code">${r.reason}</span>): its sign-in does not offer ${unoffered.map((ref, i) => html`${i > 0 ? ", " : null}<span class="code">${ref}</span>`)}. Change its entry's models to ones the sign-in offers (doctor lists them). Its worker tries again on its own.` };
      const fix = operator && typeof r.reason === "string" ? RESIDENT_REFUSAL_FIX[r.reason] ?? null : null;
      if (operator && typeof r.reason === "string") return { tone: "refused", icon: "refused", text: html`Refused (<span class="code">${r.reason}</span>). ${fix ?? "A reason this console does not know: doctor on its machine says more"}. Its worker tries again on its own.` };
      return { tone: "refused", icon: "refused", text: REFUSED_VIEWER_TEXT };
    }
    case "stopped": return { tone: "idle", icon: "cancel", text: `Stopped: ${RESIDENT_STATE_MEANING.stopped[0].charAt(0).toLowerCase()}${RESIDENT_STATE_MEANING.stopped[0].slice(1)}` };
    case "elsewhere": return { tone: "idle", icon: "fleet", text: elsewhereText(r) };
    case "not-started": return { tone: "idle", icon: "clock", text: "Not started yet: no worker has reported it in the last day." };
    case "no-word": return { tone: "attention", icon: "clock", text: `${NO_WORD_TEXT}.` };
    default: return { tone: "attention", icon: "attention", text: "Not known: Valkey did not answer the read of its status." };
  }
}

/** A sentence as a line with its tone's glyph (the design's `lp-line`). */
const toneLine = (tone, glyph, text, cls = "lp-line") => html`<span class="${cls} tone-${tone}">${ui.icon(glyph, { size: "sm" })}<span>${text}</span></span>`;

/** Why there is no list to draw, in one sentence, or null where there is one. */
function noListText(rs, view) {
  if (rs === null) return unreadText(view, { lead: "The deployment's Valkey could not be read", then: "so what each resident's worker last said is not known", retry: NEXT_REFRESH_TEXT });
  if (rs.state === "file-unreadable") return "The triggers file could not be read, so which residents it declares is not known.";
  if (rs.state === "file-invalid") return "The triggers file does not load, so which residents it declares is not known here.";
  return null;
}

/** Valkey did not answer every read: each row it could not read is "Not known", said here once. */
export const RESIDENTS_UNKNOWN_TEXT = "Valkey did not answer every read of the residents, so what their workers last said is not known for each one marked Not known, and a lease, a pause or a closed segment may be missing from the others. The next refresh tries again.";
/** No block, or an empty one. */
export const RESIDENTS_NONE_TEXT = "No residents: the triggers file declares none. A person adds one from a starter, or confirms one the Assistant proposes, and changes its entry on its own page.";
/** Issue #1292: a block whose only entry is the fleet chat, which no resident list draws. */
export const RESIDENTS_ONLY_CHAT_TEXT = "No residents but the Assistant, the console's own helper: its state is in the chat's header and under Settings. A person adds a resident from a starter, or confirms one the Assistant proposes, and changes its entry on its own page.";
const noneText = (rs) => (rs?.fleetChat ? RESIDENTS_ONLY_CHAT_TEXT : RESIDENTS_NONE_TEXT);

export const residentsTabs = (view) => automationTabs(view);

/** What the hosts' workers say their residents reserve (the registry row's `residentMemMiB`, `residentCpuCenti`, `residentCount`). */
export function residentReservations(snapshot) {
  const int = (v) => (typeof v === "string" && /^\d{1,9}$/.test(v) ? Number(v) : Number.isSafeInteger(v) && v >= 0 ? v : null);
  return list(snapshot?.hostBudgets).map((h) => ({ host: h.name, memMiB: int(h.residentMemMiB), cpuCenti: int(h.residentCpuCenti), count: int(h.residentCount) })).filter((h) => h.memMiB !== null && h.cpuCenti !== null && h.count !== null);
}

/**
 * What residents reserve, as the summary line's last item: from the hosts' own words, never summed from the entries. A
 * host's words count every resident it runs, the fleet chat among them (issue #1292), so where the fleet chat keeps a
 * container on one of those hosts the item says so rather than pass its share off as the listed residents'.
 */
function reservedItem(snapshot, chat = null) {
  if (!Array.isArray(snapshot?.hostBudgets) || snapshot?.queue?.fleetDegraded) return html`<span>${ui.icon("layers", { size: "sm" })}what they reserve <b>not known</b>: the machine registry could not be read whole</span>`;
  const published = residentReservations(snapshot);
  if (published.length === 0) return html`<span>${ui.icon("layers", { size: "sm" })}what they reserve <b>not said</b>: no machine's worker publishes it</span>`;
  const hosts = published.filter((h) => h.count > 0);
  if (hosts.length === 0) return html`<span>${ui.icon("layers", { size: "sm" })}<b>nothing</b> reserved now</span>`;
  const mem = hosts.reduce((n, h) => n + h.memMiB, 0);
  const cpu = hosts.reduce((n, h) => n + h.cpuCenti, 0);
  const withChat = chat !== null && RESIDENT_KEEPING_STATES.includes(chat.state) && hosts.some((h) => h.host === (chat.elsewhere?.host ?? chat.host));
  return html`<span>${ui.icon("layers", { size: "sm" })}<b>${gib(mem)} and ${cores(cpu)}</b> reserved${hosts.length === 1 ? ` on ${hosts[0].host}` : ""} before any job, no job slot${withChat ? ", the Assistant's share included" : ""}</span>`;
}

/** Today's money across the model sides, as the summary line's item: settled (and held) against the day holds. */
function moneyItem(rs) {
  const models = rs.rows.filter((r) => r.side === "model");
  if (models.length === 0) return html`<span>${ui.icon("spend", { size: "sm" })}<b>no model money</b>: none calls a model</span>`;
  const holds = models.reduce((n, r) => n + (Number.isSafeInteger(r.spend?.holdMicros) ? r.spend.holdMicros : 0), 0);
  const known = models.map(spendNow).filter((s) => s !== null);
  if (known.length === 0) return html`<span>${ui.icon("spend", { size: "sm" })}today's money <b>not known</b> of ${usd(holds)} in day holds</span>`;
  const settled = known.reduce((n, s) => n + s.settled, 0);
  const held = known.reduce((n, s) => n + s.held, 0);
  const floor = known.length < models.length ? "at least " : "";
  return html`<span>${ui.icon("spend", { size: "sm" })}<b>${floor}${usd(settled)} of ${usd(holds)}</b> settled today${held > 0 ? `, ${usd(held)} held` : ""}</span>`;
}

/**
 * The Residents tab's one summary line (issue #1167, in place of four number cards): how many and on which hosts, how
 * many run, today's money and what they reserve. A spent hold is not said here: Needs a look says it.
 */
export function residentsSummary(view) {
  const rs = listedResidentsOf(view);
  const why = noListText(rs, view);
  if (why !== null) return html`<div class="lp-strip"><span>${ui.icon("attention", { size: "sm" })}${why}</span></div>`;
  if (rs.state === "none") return html`<div class="lp-strip"><span><b>No residents</b>: ${rs.fleetChat ? "the triggers file declares none but the Assistant" : "the triggers file declares none"}</span></div>`;
  const hosts = [...new Set(rs.rows.map((r) => r.host).filter(Boolean))].sort();
  const live = rs.rows.filter((r) => !residentLastSaid(r, { now: view.now, unknown: rs.unknown }));
  const running = live.filter((r) => r.state === "running").length;
  const unknown = rs.rows.filter((r) => r.state === "unknown").length + (rs.rows.length - live.length);
  return html`<div class="lp-strip"><span>${ui.icon("box", { size: "sm" })}<b>${rs.rows.length}</b> ${rs.rows.length === 1 ? "resident" : "residents"}${hosts.length ? ` on ${hosts.join(", ")}` : ""}</span><span>${ui.icon("running", { size: "sm" })}<b>${unknown > 0 ? `at least ${running}` : running}</b> running${unknown > 0 ? `, ${unknown} not known` : ""}</span>${moneyItem(rs)}${reservedItem(view.data?.snapshot, rs.fleetChat)}</div>`;
}

/** What a viewer is not shown, said once: the operator's facts, and that a feed line's job folder is named by its last part. */
/**
 * Issue #1218: the Model login row's words. Issue #1397: a notional session's are its providers' basis
 * (notional-basis.mjs, `residentNotionalWords`): a Google AI Ultra plan's calls are counted at the Gemini API list price.
 */
export const residentNotionalWords = (providers) => `included in the subscription: each call counted at ${notionalBasisText(providers)} against its day hold, never billed; past the hold it waits for midnight`;
export const RESIDENT_LOGIN_WORDS = Object.freeze({
  notional: residentNotionalWords([]),
  paid: "with paid extra usage on its connection: calls past what the subscription includes are billed, within its day hold",
  none: "no subscription sign-in in this segment",
});

export const RESIDENTS_VIEWER_TEXT = "You see each resident's state, machine, segments, heartbeat, restarts and spend, of its living page its state, its time and its questions' fixed words, and on its page the job lines its feed copy holds, a job's folder by its last part. Its entry and its own folders, the credentials it holds by name, its egress machines, the reason codes behind its state and behind each segment's end, the words its living page holds, its audit rows, Pause, Resume and the answers to its questions are for operators.";

export function residentsViewer(view) {
  return view.role === "operator" ? html`` : html`<p class="collapsed">${ui.icon("eye", { size: "sm" })}<b>Viewer.</b> ${RESIDENTS_VIEWER_TEXT}</p>`;
}

/**
 * Each need's line in Needs a look (`residentNeedKinds`' kinds): its tone, glyph and action, and its sentence after the
 * resident's name, from its row and whether the reader is an operator. `reasoned` where the status's reason code is the
 * need's own, which an operator sees beside it; an egress loss's code is the check's word (`why`), an operator's too.
 */
const NEED_LINES = Object.freeze({
  "crash-loop": () => ({ tone: "failed", icon: "failed", said: "stopped in a crash loop: it failed more often than its restart window allows", act: "resume", reasoned: true }),
  refused: () => ({ tone: "refused", icon: "refused", said: "is refused: its entry or its machine cannot serve it now", act: "open", reasoned: true }),
  "exit-2": () => ({ tone: "attention", icon: "pause", said: "exited 2, a refusal a restart would not change, and stays stopped until a person resumes it", act: "resume", reasoned: true }),
  // Issue #1157: what it reaches meanwhile, as its page says it (an operator also what failed), and since when.
  "egress-lost": (r, operator) => {
    const lost = r.egressLost;
    const words = operator && typeof lost.why === "string" ? residentEgressLostText(lost) : lost.stayed ? EGRESS_STAYED_TEXT : EGRESS_OFF_TEXT;
    return { tone: "attention", icon: "globe", said: html`runs with its egress grant lost since ${clockOf(lost.at)}: ${words}`, act: "open", why: operator && typeof lost.why === "string" ? lost.why : null };
  },
  "egress-unread": (r) => ({ tone: "attention", icon: "globe", said: html`runs with its egress grant unconfirmed since ${clockOf(r.egressUnread.since)}: ${RESIDENT_EGRESS_UNREAD_TEXT}`, act: "open" }),
  twin: (r) => ({ tone: "attention", icon: "fleet", said: `is held under the worker name ${r.elsewhere.host}, which two workers carry, and the one without its lease starts nothing: give each machine its own PI_WORKER_NAME`, act: "open" }),
});

/**
 * What needs a look, in order: crash loops, refusals, exits 2, egress lost, egress unconfirmed and shared worker names
 * (issue #1157, `residentNeedKinds`, the rule Overview's Needs you keeps too: an egress fact only from a status that
 * holds at `now`, an unconfirmed grant only once it lasts), kind by kind; questions it asks on its page (issue #1166,
 * from the parked rows, `residentAsks`); then holds spent, of residents that run or are about to; each with its
 * sentence and its one action. `unknown` is the read's own mark (`residentsForRole`'s), so a lease that was not read is
 * not one that is gone; `operator` whether the reader sees what failed. The one place the tab says a problem (issue
 * #1167): a spent hold is said here and nowhere else on it.
 */
export function residentNeeds(rows, asks = { read: false, counts: new Map() }, { now = null, unknown = false, operator = false } = {}) {
  const out = [];
  const kinds = new Map(rows.map((r) => [r, residentNeedKinds(r, { unknown }, { now })]));
  for (const kind of RESIDENT_NEED_KINDS) for (const r of rows) if (kinds.get(r).includes(kind)) out.push({ r, kind, ...NEED_LINES[kind](r, operator) });
  for (const r of rows) {
    const n = asks.counts.get(r.name) ?? 0;
    // Issue #1462: a To do is called a To do, reported where a question is answered.
    if (n > 0) out.push({ r, tone: "parked", icon: "parked", said: `asks ${residentAsksText(asks, r.name)} on its page, which a person answers there`, act: "open", question: true });
  }
  // A spent hold is said only of a resident that runs or is about to (`RESIDENT_KEEPING_STATES`: starting, running or
  // restarting), whatever else is named of it: "it runs without its model key until 00:00 UTC" is not true of one whose
  // state is `paused`, `stopped`, `refused`, `crash-loop`, `elsewhere` or `unknown`.
  for (const r of rows) if (holdSpent(r) && RESIDENT_KEEPING_STATES.includes(r.state)) out.push({ r, tone: "attention", icon: "key", said: `spent its ${Number.isSafeInteger(r.spend?.holdMicros) ? `${usd(r.spend.holdMicros)} ` : ""}day hold: ${HOLD_SPENT_TEXT}`, act: "open", reasoned: true });
  return out;
}

/** Needs a look's sub line: its order, kind by kind, as `residentNeeds` keeps it. */
export const NEEDS_ORDER_TEXT = "crash loops first, then refusals, exits 2, egress lost or unconfirmed, shared worker names, questions and holds spent";

export function residentsNeeds(view) {
  const rs = listedResidentsOf(view);
  const asks = residentAsks(view?.data?.snapshot, { now: view.now });
  const needs = rs?.state === "read" ? residentNeeds(rs.rows, asks, { now: view.now, unknown: rs.unknown, operator: view.role === "operator" }) : [];
  const body = needs.length === 0
    ? html`<p class="note">${rs?.state === "read" && !rs.unknown && asks.read ? NEEDS_NONE_TEXT : rs?.state === "read" && !rs.unknown ? NEEDS_NONE_UNASKED_TEXT : rs?.state === "none" ? (rs.fleetChat ? "Nothing: there are no residents but the Assistant." : "Nothing: there are no residents.") : "Not known: what each resident's worker last said could not be read."}</p>`
    : html`<ul class="rs-needs">${needs.map((n) => html`<li class="rs-need${n.question ? " rs-need--q" : ""}"><span class="tile tile--sm tone-${n.tone}">${ui.icon(n.icon, { size: "sm" })}</span><div><p><b class="code">${n.r.name}</b> ${n.said}${view.role === "operator" && n.r.reason && n.reasoned === true ? html` <span class="code">${n.r.reason}</span>` : null}${typeof n.why === "string" ? html` <span class="code">${n.why}</span>` : null}</p></div>${n.act === "resume" && canAct(view) ? residentAction(n.r, view) : ui.btn({ kind: "sm", label: "Open", href: residentHref(n.r.name), icon: "chev-r" })}</li>`)}</ul>`;
  return ui.card({ title: "Needs a look", sub: NEEDS_ORDER_TEXT, body });
}

/** Needs a look with nothing in it, every read made: each need it names, so "nothing" says what was looked for. */
export const NEEDS_NONE_TEXT = "Nothing: no resident is in a crash loop, refused, stopped after an exit 2, running with its egress grant lost or with it unconfirmed for more than a minute, held under a worker name two workers carry, asking a question or running past its hold.";
/** The same where the parked questions could not be read: what was looked for, and that a question is not known. */
export const NEEDS_NONE_UNASKED_TEXT = "No resident is in a crash loop, refused, stopped after an exit 2, running with its egress grant lost or with it unconfirmed for more than a minute, held under a worker name two workers carry or running past its hold; whether one asks a question is not known, since the parked questions could not be read.";

// ---- a resident's living page in words (issue #1164), for its card and its page ------------------------------------

/** Each state of a living page as a tone, a glyph and a word (the ResidentPageStates card). */
export const PAGE_STATE_WORDS = Object.freeze({
  live: Object.freeze(["ok", "done", "Live"]),
  off: Object.freeze(["idle", "info", "Not switched on"]),
  none: Object.freeze(["idle", "clock", "None yet"]),
  refused: Object.freeze(["failed", "failed", "Refused"]),
  stale: Object.freeze(["attention", "clock", "Stale"]),
  stopped: Object.freeze(["attention", "pause", "Stopped"]),
  unknown: Object.freeze(["idle", "info", "Not known"]),
});

/** A page's own tone as its glyph: the glyph a summary line is drawn with. */
const TONE_GLYPH = Object.freeze({ ok: "done", attention: "attention", failed: "failed", idle: "info" });

/** What a viewer reads of a page's tone, in place of its summary: the resident's own tone, never its words. */
export const PAGE_TONE_VIEWER = Object.freeze({ ok: "Its page says all is well.", attention: "Its page asks for a look.", failed: "Its page says something failed.", idle: "Its page says it is idle." });

/** A row's page state at the view's instant (`residentPageState`). */
const pageStateOf = (r, view) => residentPageState(r, { now: view.now });

/**
 * A card's page line (issue #1167): an operator reads the page's summary with its tone (and its state where it is not
 * live), anyone else its state; null where its entry has no `pages`.
 */
function cardPageLine(r, view) {
  if (r.pagesOn !== true && !r.page) return null;
  const st = pageStateOf(r, view);
  if (st.state === "off") return null;
  const [tone, glyph, word] = PAGE_STATE_WORDS[st.state];
  if (view.role === "operator" && typeof st.summary === "string" && ["live", "stale", "stopped", "refused"].includes(st.state)) {
    return toneLine(st.tone ?? "idle", TONE_GLYPH[st.tone] ?? "info", html`${st.summary}${st.state === "live" ? null : html` <small class="faint">(its page: ${word.toLowerCase()})</small>`}`);
  }
  if (["live", "stale", "stopped", "refused"].includes(st.state) && st.tone) return toneLine(st.tone, TONE_GLYPH[st.tone] ?? "info", html`${PAGE_TONE_VIEWER[st.tone]} <small class="faint">${word}, ${typeof st.updatedAt === "string" ? html`updated ${timeOf(st.updatedAt)}` : "its time not known"}</small>`);
  return toneLine(tone, glyph, html`Its page: ${word.toLowerCase()}.`);
}

// ---- the tab's cards: pairs and singles (issue #1167) ----------------------------------------------------------------

/** One resident as a card: its state, purpose, its page's line or a sentence of its state, Open and its action. */
function residentCard(r, view, unsure) {
  const said = residentLastSaid(r, { now: view.now, unknown: unsure });
  const page = cardPageLine(r, view);
  // Its page's line where it has one, else a sentence of its state; a state that holds it (stopped, refused, elsewhere)
  // is said beside a page's line too, since the page cannot say it.
  const sentence = page !== null && r.state === "running" && !said && !r.elsewhere ? null : stateSentence(r, view, unsure);
  return html`<section class="card rs-card" aria-labelledby="rs-${r.name}"><div class="rs-head"><h2 id="rs-${r.name}" class="code">${r.name}</h2>${stateBadge(r.state, { lastSaid: said })}</div>${r.purpose ? html`<p class="rs-purpose">${r.purpose}</p>` : null}${page === null ? null : html`<p class="rc-page">${page}</p>`}${sentence === null ? null : html`<p class="rc-say">${toneLine(sentence.tone, sentence.icon, sentence.text)}</p>`}<div class="rs-act">${ui.btn({ kind: "sm", label: "Open", href: residentHref(r.name), icon: "chev-r" })}${residentAction(r, view)}</div></section>`;
}

/**
 * The residents as the tab draws them: each exchange as a pair, in the block's order of its first resident, then each
 * resident with no partner in the list on its own. Two residents are a pair where each names the other as its partner.
 */
export function residentGroups(rows) {
  const byName = new Map(rows.map((r) => [r.name, r]));
  const taken = new Set();
  const out = [];
  for (const r of rows) {
    if (taken.has(r.name)) continue;
    const partner = r.exchange?.with ? byName.get(r.exchange.with) : null;
    if (partner && partner !== r && !taken.has(partner.name) && partner.exchange?.with === r.name) {
      out.push({ pair: [r, partner] });
      taken.add(r.name).add(partner.name);
    } else {
      out.push({ one: r });
      taken.add(r.name);
    }
  }
  return out;
}

/** Two residents of one exchange, side by side with an arrow between (issue #1167). */
function residentPair([a, b], rs, view) {
  const hosts = [...new Set([a.host, b.host].filter(Boolean))];
  return html`<section class="rc-pair" aria-label="${`${a.name} and ${b.name}, one exchange`}"><h2 class="rc-pair__h">${ui.icon("chain", { size: "sm" })}<b class="code">${a.name}</b> and <b class="code">${b.name}</b> share one exchange<span>${hosts.length ? `on ${hosts.join(" and ")}` : "machines not known"}</span></h2><div class="rc-pair__g">${residentCard(a, view, unsureOf(rs, a))}<span class="rc-arrow" aria-hidden="true">${ui.icon("chev-r")}</span>${residentCard(b, view, unsureOf(rs, b))}</div></section>`;
}

export function residentsList(view) {
  const rs = listedResidentsOf(view);
  const why = noListText(rs, view);
  if (why !== null) return html`<p class="note">${why}</p>`;
  if (rs.state === "none") return ui.empty({ status: "idle", icon: "box", title: "No residents", body: noneText(rs) });
  const groups = residentGroups(rs.rows);
  const singles = groups.filter((g) => g.one).map((g) => residentCard(g.one, view, unsureOf(rs, g.one)));
  return html`${rs.unknown ? ui.banner({ status: "attention", title: "Not every read answered", body: RESIDENTS_UNKNOWN_TEXT, sm: true }) : null}${groups.filter((g) => g.pair).map((g) => residentPair(g.pair, rs, view))}${singles.length ? html`<div class="rs-grid">${singles}</div>` : null}`;
}

/** Every state, folded (issue #1167): what each means, and its one action. */
export function residentsStates() {
  const rows = RESIDENT_STATES.map((s) => html`<tr><td data-l="">${stateBadge(s)}</td><td class="wide" data-l="">${RESIDENT_STATE_MEANING[s][0]}</td><td class="act" data-l="">${RESIDENT_STATE_MEANING[s][1]}</td></tr>`);
  return html`<div class="card"><details class="lp-fold lp-fold--card"><summary><b>Every state</b><span>what each means, and its one action</span></summary><div class="lp-fold__b"><div class="tbl-wrap"><table class="tbl tbl--stack rs-st"><caption class="sr">Every state a resident can show</caption><thead><tr><th scope="col">State</th><th scope="col">What it means</th><th scope="col" class="act">Its one action</th></tr></thead><tbody>${rows}</tbody></table></div></div></details></div>`;
}

// ---- Home's Always on chips (issue #1168, Overview's Residents card until #1356 and #1359) ------------------------------

/** The most chips Home's Always on draws; the rest are counted once, "+N in Always on". */
export const OVERVIEW_RESIDENTS_MAX = 6;

/** The card's line where Valkey did not answer every read: the chips it could not read say Not known. */
export const OVERVIEW_RESIDENTS_UNKNOWN_TEXT = "Valkey did not answer every read of the residents, so a resident marked Not known is one whose state is not known.";
/** The card's line where the parked questions were not read: no count is drawn, and none is 0. */
export const OVERVIEW_RESIDENTS_UNASKED_TEXT = "The parked questions could not be read, so which resident waits on a person is not known.";

/**
 * The residents in Overview's order (issue #1168): those that wait on a person first (an open question on its page,
 * counted from the parked rows, `residentAsks`), by name; then those with a problem (`residentNeedKinds` judged at
 * `now`, the one rule Needs you and Needs a look keep), in `RESIDENT_NEED_KINDS`' order of each one's first need, as
 * Needs you lists them, then by name; then the rest, by name. `[{ r, asks, problem }]`, `asks` its open questions, 0
 * where it asks none or where the parked rows were not read (a count is never made up). Takes the rows of
 * `residentsForRole` or `agentResidents`, and `unknown`, the read's own mark.
 */
export function overviewResidentOrder(rows, asks = { read: false, counts: new Map() }, { now = null, unknown = false } = {}) {
  const rank = (c) => (c.asks > 0 ? 0 : c.kinds.length > 0 ? 1 + RESIDENT_NEED_KINDS.indexOf(c.kinds[0]) : 1 + RESIDENT_NEED_KINDS.length);
  const byName = (a, b) => (a.r.name < b.r.name ? -1 : a.r.name > b.r.name ? 1 : 0);
  return list(rows)
    .map((r) => ({ r, asks: asks.read ? asks.counts.get(r.name) ?? 0 : 0, todos: asks.read ? asks.todos?.get(r.name) ?? 0 : 0, kinds: residentNeedKinds(r, { unknown }, { now }) }))
    .sort((a, b) => rank(a) - rank(b) || byName(a, b))
    .map(({ r, asks: n, todos, kinds }) => ({ r, asks: n, todos, problem: kinds.length > 0 }));
}

/**
 * One resident's chip on Overview (issue #1168), in the tab card's own words: `{ name, tone, word, asks, line, host }`,
 * its state as a tone and a word (what its worker last said, where its status is only that), its open questions, its
 * host, and one line: for an operator its living page's summary where the tab's card shows that alone (it runs, its
 * status holds and its page has a summary to show), else its state's sentence (`stateSentence`). A viewer and an agent
 * read the sentence, never the page's words or the purpose.
 */
export function overviewResidentChip({ r, asks, todos = 0 }, view, unsure) {
  const said = residentLastSaid(r, { now: view.now, unknown: unsure });
  const [tone, glyph, word] = RESIDENT_STATE_WORDS[r.state] ?? RESIDENT_STATE_WORDS.unknown;
  const st = view.role === "operator" && r.state === "running" && !said && !r.elsewhere ? pageStateOf(r, view) : null;
  const page = st !== null && typeof st.summary === "string" && ["live", "stale", "refused"].includes(st.state) ? cardPageLine(r, view) : null;
  const sentence = page === null ? stateSentence(r, view, unsure) : null;
  const line = page ?? (sentence === null ? null : toneLine(sentence.tone, sentence.icon, sentence.text));
  // Issue #1356: the same line as words alone, for Home's chip (its page's summary for an operator, else the state's
  // sentence), so the chip says what the line says without its own mark.
  const text = page !== null ? html`${st.summary}${st.state === "live" ? null : ` (its page: ${PAGE_STATE_WORDS[st.state][2].toLowerCase()})`}` : sentence === null ? null : sentence.text;
  return { name: r.name, tone: said ? "attention" : tone, glyph: said ? "clock" : glyph, word: said ? `Last said: ${word}` : word, asks, todos, line, text, host: typeof r.host === "string" ? r.host : null };
}

/**
 * What Overview's Residents card draws (issue #1168), PURE over the view: null where it is not drawn (no snapshot, or
 * a triggers file that declares no resident); `{ known: false, text }` where which residents there are, or what any of
 * them does, is not known (the triggers file not read or not loading, or Valkey answering no read); else `{ known: true,
 * chips, more, total, hosts, unknown, asksRead }`: the first `OVERVIEW_RESIDENTS_MAX` in `overviewResidentOrder`'s
 * order, how many more there are, the hosts their entries name, whether Valkey left some not known, and whether the
 * parked questions were read.
 */
export function overviewResidentsView(view) {
  const rs = listedResidentsOf(view);
  if (rs === null || rs.state === "none") return null;
  const why = noListText(rs, view);
  if (why !== null) return { known: false, text: why };
  // A block with names reads one row per name; none at all is a read that failed whole (the read model's own catch).
  if (rs.rows.length === 0) return { known: false, text: "Not known: Valkey did not answer the read of the residents." };
  const asks = residentAsks(view?.data?.snapshot, { now: view.now });
  const ordered = overviewResidentOrder(rs.rows, asks, { now: view.now, unknown: rs.unknown });
  const chips = ordered.slice(0, OVERVIEW_RESIDENTS_MAX).map((c) => overviewResidentChip(c, view, unsureOf(rs, c.r)));
  const hosts = [...new Set(rs.rows.map((r) => r.host).filter((h) => typeof h === "string"))].sort();
  return { known: true, chips, more: ordered.length - chips.length, total: ordered.length, hosts, unknown: rs.unknown, asksRead: asks.read };
}

// ---- one resident's page -------------------------------------------------------------------------------------------------

// Issue #1359: an always-on automation's own page is the WorkResident card's, in `resident-page.mjs`; this module keeps the
// list and the words both share.

// ---- the Built pages' additions (issue #1136) ------------------------------------------------------------------------

/** One host row's residents' reservation (`residentReservations`' rule), or null where its worker publishes none. */
function hostReservation(h) {
  return residentReservations({ hostBudgets: [h] })[0] ?? null;
}

/**
 * Issue #1292: the one line under Settings for the fleet chat, which no resident list draws: its name linked to its
 * resident page, its state in the resident page's word, and today's spend against its day hold in the chat header's
 * words (`chatMoneyText`). From the snapshot's residents as the page's role reads them (`residentsOf`), so a viewer
 * reads what the resident page shows a viewer. Null where no fleet chat is declared, or the residents were not read.
 */
export function fleetChatSettingsLine(view) {
  const r = residentsOf(view)?.rows?.find(isFleetChat) ?? null;
  if (r === null) return null;
  const said = residentLastSaid(r, { now: view.now, unknown: unsureOf(residentsOf(view), r) });
  const [tone, , word] = RESIDENT_STATE_WORDS[r.state] ?? RESIDENT_STATE_WORDS.unknown;
  const s = r.spend;
  const today = s && !s.unknown && Number.isSafeInteger(s.settledMicros) && Number.isSafeInteger(s.heldMicros) ? s.settledMicros + s.heldMicros : null;
  const money = chatMoneyText(today, s?.holdMicros, s?.heldMicros);
  const at = said ? `Last said: ${word.toLowerCase()}` : r.state === "running" ? "Ready" : word;
  return html`<ul class="setl" data-fleet-chat-line><li class="setr"><span><b>Assistant</b><small>${ui.dot(said ? "attention" : tone)} ${at}${money === null ? null : ` · ${money}`}. It stands in no list of always-on automations: <a class="link" href="${residentHref(r.name)}">its settings</a>.</small></span>${ui.btn({ kind: ["sm"], label: "Open", href: hrefOf("chat") })}</li></ul>`;
}

/**
 * Issue #1292: the fleet chat where a host lists what runs on it, marked as the fleet chat: its name, a link to its
 * resident page, and whether the host's count holds it now (it reserves room only while it keeps a container). Null
 * where the fleet chat's entry does not run on `host` (its lease's holder, where another holds it), or there is none.
 */
export function hostFleetChatNote(view, host) {
  const r = residentsOf(view)?.rows?.find(isFleetChat) ?? null;
  if (r === null || typeof host !== "string" || (r.elsewhere?.host ?? r.host) !== host) return null;
  const word = (RESIDENT_STATE_WORDS[r.state] ?? RESIDENT_STATE_WORDS.unknown)[2];
  const now = RESIDENT_KEEPING_STATES.includes(r.state) ? "counted among them while it runs" : `reserving nothing now (${word.toLowerCase()})`;
  return html`<a href="${residentHref(r.name)}" class="code">${r.name}</a> on this machine is the Assistant, the console's own helper: ${now}, and in no resident list.`;
}

/**
 * Host detail's Slots and budget fact for the residents: how many reserve what, already off the budget above before any
 * job is admitted, and that they hold no slot; null for a worker that publishes no reservation (an earlier release).
 * With `view`, the fleet chat on this host is marked as such (`hostFleetChatNote`, issue #1292).
 */
export function hostResidentsFact(h, view = null) {
  const r = hostReservation(h);
  if (r === null) return null;
  const chat = view === null ? null : hostFleetChatNote(view, h?.name);
  if (r.count === 0) return chat === null ? "None: no resident reserves anything from this budget now." : html`None: no resident reserves anything from this budget now. ${chat}`;
  return html`<b>${plural(r.count, "resident")}</b> ${r.count === 1 ? "reserves" : "reserve"} ${gib(r.memMiB)} and ${cores(r.cpuCenti)}, taken off this budget before any job is admitted; ${r.count === 1 ? "it holds" : "they hold"} no job slot. <a href="${hrefOf("residents")}">Always on</a>${chat === null ? null : html` ${chat}`}`;
}

/**
 * Fleet's host row line for the residents, only where some reserve something on that host. With `view`, a count that
 * holds the fleet chat says so (issue #1292: the host reports one count, and the fleet chat is in no resident list).
 */
export function hostResidentsLine(h, view = null) {
  const r = hostReservation(h);
  if (r === null || r.count === 0) return null;
  const chat = view === null ? null : (residentsOf(view)?.rows?.find(isFleetChat) ?? null);
  const counted = chat !== null && (chat.elsewhere?.host ?? chat.host) === h?.name && RESIDENT_KEEPING_STATES.includes(chat.state);
  return html`<span>${plural(r.count, "always-on automation")} ${r.count === 1 ? "keeps" : "keep"} ${gib(r.memMiB)} and ${cores(r.cpuCenti)}, outside the slots${counted ? (r.count === 1 ? ": the Assistant" : ", the Assistant among them") : null}</span>`;
}

/**
 * Fleet's bar line where the triggers file declares residents: the kill switch covers them (`DES-RESIDENT-SUPERVISOR`,
 * "Stop paths"), and the line names only those it reaches now (`residentsSwitchNote`): Pause everything stops the ones
 * that run, and Resume starts again the ones it holds that have no pause of their own.
 */
export function fleetResidentsNote(view) {
  const note = residentsSwitchNote(view?.data?.snapshot?.residents);
  if (note === null) return null;
  // Issue #1292: the fleet chat is named as such, since no resident list draws it.
  const chat = residentsOf(view)?.rows?.find(isFleetChat)?.name ?? null;
  const names = (ns) => {
    const others = ns.filter((n) => n !== chat);
    return [...(others.length > 0 ? [`the always-on ${others.length === 1 ? "automation" : "automations"} ${others.join(", ")}`] : []), ...(ns.includes(chat) ? [`the Assistant (${chat})`] : [])].join(" and ");
  };
  const parts = note.unknown
    ? [`Pause everything stops the always-on automations too (${note.unknown.map((n) => (n === chat ? `the Assistant (${n})` : n)).join(", ")}): which of them run now could not be read.`]
    : [...(note.stops.length > 0 ? [`Pause everything also stops ${names(note.stops)}, a forge credential withdrawn first.`] : []), ...(note.held.length > 0 ? [`The pause holds ${names(note.held)}: Resume everything starts ${note.held.length === 1 ? "it" : "them"} again.`] : [])];
  const named = note.unknown ?? [...note.stops, ...note.held];
  const link = chat !== null && named.length > 0 && named.every((n) => n === chat) ? html`<a href="${residentHref(chat)}">The Assistant</a>` : html`<a href="${hrefOf("residents")}">Always on</a>`;
  return html`<p class="muted">${parts.join(" ")} ${link}</p>`;
}
