/**
 * Residents in the console (issue #1136, `REQ-RESIDENT-SERVICES`, `INT-CONSOLE-STATE-API` "Residents and the lifecycle
 * feed"): the Residents tab of Fleet (`/automation/residents`) and one resident's page (`/automation/residents/<name>`), drawn from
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
import { RESIDENT_EGRESS_UNREAD_TEXT, RESIDENT_READS_HOUR_MAX, RESIDENT_STATES, residentEgressLostText } from "@edgehero/pi-dispatch/resident-view";
import { RESIDENT_MESSAGE_TEXT_MAX_BYTES } from "@edgehero/pi-dispatch/resident-messages";
import { RESIDENT_KEEPING_STATES, RESIDENT_NEED_KINDS, agentResidents, killSwitchOver, residentAsks, residentFilesHost, residentItemLinked, residentLastSaid, residentModelRate, residentNeedKinds, residentPageState, residentPagesView, residentPauseWords, residentsForRole, residentsSwitchNote } from "../../residents-view.mjs";
import { forgeLinkOf } from "../../read-model.mjs";
import { notionalBasisText } from "../../notional-basis.mjs";
import { html, quotedLinesOf } from "../html.mjs";
import { pinControl } from "./pins.mjs";
import { pageRequestHtml } from "../needs-you.mjs";
import * as ui from "../kit.mjs";
import { NEXT_REFRESH_TEXT, RESIDENT_WORDS_WHOLE, ageText, canAct, changesOffered, residentQuestionHref, residentWordsOf, residentWordsWhole, clockHtml, exactTimeHtml, timeHtml, unreadText } from "./common.mjs";
import { actForm, area, editor, field } from "./config-ui.mjs";
import { hrefOf } from "../addresses.mjs";
import { automationTabs, fleetSectionTabs, sectionTabs } from "./section-tabs.mjs";
import { chatMoneyText } from "../chat-parts.mjs";

const usd = (micros) => `$${formatMicros(micros)}`;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const gib = (mib) => `${Math.round((mib / 1024) * 100) / 100} GiB`;
const cores = (centi) => `${centi / 100} ${centi === 100 ? "core" : "cores"}`;
const list = (x) => (Array.isArray(x) ? x : []);
const msOfIso = (iso) => typeof iso === "string" ? Date.parse(iso) : Number(iso);
const timeOf = (iso) => timeHtml(msOfIso(iso));
/** The same after "at" or "since" in a sentence, where an age would not read; and whole, for a log's line and a deadline. */
const clockOf = (iso) => clockHtml(msOfIso(iso));
const exactOf = (iso) => exactTimeHtml(msOfIso(iso));
export const residentHref = (name) => hrefOf("resident", { name });
const hostHref = (name) => `/fleet/host?${new URLSearchParams({ name })}`;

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
  refused: ["Its entry or this host cannot serve it now, for the closed reason it names; its worker tries again on its own.", "Fix what its card says to fix: the next try starts it"],
  elsewhere: ["Its lease is held by a worker other than the one its entry names, or its holder's name is one two workers carry, and that holder has not reported it yet: the holder runs it, and a worker without its lease starts nothing. Once the holder reports, its own state shows, with who holds the lease. Worker names must be unique.", "none"],
});

/**
 * What to fix for each refusal reason (issue #1167, "a refusal names what to fix"), an operator's words beside the code:
 * `docs/residents.md`'s "Before a start" table says the same for each, and a test holds the two and
 * `RESIDENT_REFUSAL_REASONS` to one another, both ways.
 */
export const RESIDENT_REFUSAL_FIX = Object.freeze({
  "credentials-not-built": "A worker of an earlier release refused credentials it does not run: run this release on the entry's worker",
  "console-not-local": "The fleet chat runs on the console's host: name that host's worker in its entry",
  "egress-host-not-allowed": "Add the host to egress-allowlist.conf, or remove it from egress",
  "egress-provider-host": "A writer may not reach a model provider's host: remove that host from egress",
  "private-endpoint-unknown": "Declare the endpoint in private-endpoints.json",
  "day-hold-above-cap": "Lower dayHoldUsd, wait for the window, or check Valkey",
  "size-above-max": "Lower memory or cpus, or raise PI_RESIDENT_MAX_MEMORY or PI_RESIDENT_MAX_CPUS",
  "project-unknown": "Add the project to the projects file",
  "folder-overlap": "Keep its folder and exchange directories apart from the deployment's folders, the stores no local job may use (the subscription store, the kept sandboxes, the envelope's folder), the artifacts store, the settings file's folder, every trigger's folder and skills folder, and every other resident's",
  "folder-unreadable": "Keep its folder and exchange directories apart from the deployment's folders, the stores no local job may use (the subscription store, the kept sandboxes, the envelope's folder), the artifacts store, the settings file's folder, every trigger's folder and skills folder, and every other resident's",
  "host-budget": "Free room on this host: one job of the default size must still fit beside it",
  "egress-not-ready": "Run pi-dispatch up, then pi-dispatch egress render and the reload it prints",
  "egress-off": "Residents need the egress policy: turn it on from the host's page",
  "image-capability": "Build the image from this release's job image, on this host, and pin its digest",
  "image-missing": "Build the image from this release's job image, on this host, and pin its digest",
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
  "starter-missing": "Its starter is not applied on this host: apply it on Starters, or delete the desk",
  "auth-reauth-required": "Its subscription sign-in needs signing in again: sign in on its owner host (Connections, or pi-dispatch auth login)",
  "auth-refresh-uncertain": "Its subscription sign-in needs signing in again: sign in on its owner host (Connections, or pi-dispatch auth login)",
  "auth-snapshot-too-short": "Its subscription sign-in needs signing in again: sign in on its owner host (Connections, or pi-dispatch auth login)",
  "auth-binding-changed": "Its subscription sign-in needs signing in again: sign in on its owner host (Connections, or pi-dispatch auth login)",
  "subscription-stale-binding": "Its subscription sign-in needs signing in again: sign in on its owner host (Connections, or pi-dispatch auth login)",
  "auth-owner-host": "Its subscription connection belongs to another host: run it on that host's worker",
  "auth-adapter-unavailable": "Its Claude sign-in's reviewed adapter is not staged as its connection names it: run pi-dispatch import-pi --with-packages",
  "auth-adapter-conflicting": "Its Claude sign-in's reviewed adapter is not staged as its connection names it: run pi-dispatch import-pi --with-packages",
  "auth-adapter-unapproved": "Its Claude sign-in's reviewed adapter is not staged as its connection names it: run pi-dispatch import-pi --with-packages",
  "auth-adapter-unsupported": "Its Claude sign-in's reviewed adapter is not staged as its connection names it: run pi-dispatch import-pi --with-packages",
  "auth-adapter-disabled": "Its Claude sign-in's reviewed adapter is not staged as its connection names it: run pi-dispatch import-pi --with-packages",
  "auth-store-unavailable": "The subscription's store or usage could not be read; it tries again",
  "auth-usage-unavailable": "The subscription's store or usage could not be read; it tries again",
  "subscription-observation-required": "The subscription's store or usage could not be read; it tries again",
  "auth-policy-invalid": "Its models and its subscription connection do not fit together: check the connection policy and the entry's models",
  "auth-policy-google-client": "The connections file has a Google AI Ultra row without a valid client, which stops every subscription on its host: fix the row's client",
  "auth-policy-unpaid-terms": "The connections file has a Google AI Ultra row that does not accept Google's Unpaid Services terms, which stops every subscription on its host: fix or remove the row",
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
export const REFUSED_VIEWER_TEXT = "Refused: its entry or its host cannot serve it now, and its worker tries again on its own. What to fix is for operators.";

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
 * Held money in words: for the running segment where its worker says one runs now, else for a segment its worker has
 * not settled yet (one that ended, or one only a status its worker last said names).
 */
const heldText = (r, held, live) => `${usd(held)} held for ${r.segment && live ? "the running segment" : "a segment not settled yet"}`;

/**
 * The page's residents and the one fact a page needs beside a row (issue #1136): `unsure`, whether a read Valkey did
 * not answer may have left this row's lease, pause or segments out, so a null there is "not known", never none.
 */
const unsureOf = (rs, r) => Boolean(rs?.unknown) || r?.state === "unknown";

/** A resident's one action: Resume over a stored pause, Fleet while the kill switch holds it, else Pause; none for a viewer. */
export function residentAction(r, view, { small = true } = {}) {
  if (!canAct(view) || r.state === "unknown") return null;
  const kind = small ? ["sm"] : [];
  const kill = killSwitchOver(view?.data?.snapshot, r.host);
  if ((kill.held?.length ?? 0) > 0 || (!r.paused && r.state === "paused" && r.reason === "kill-switch")) return ui.btn({ kind: [...kind, "ghost"], label: "Open Fleet", href: "/fleet", icon: "fleet" });
  if (r.paused) return ui.actForm({ action: "resident-resume", hidden: [["name", r.name]], label: "Resume", kind: [...kind, "paid"], icon: "play" });
  return ui.actForm({ action: "resident-pause", hidden: [["name", r.name]], label: "Pause", kind: [...kind, "ghost"], icon: "pause" });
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
  return ui.actForm({ action: "resident-restart", hidden: [["name", r.name]], label: "Restart", kind: ["ghost", "paid"], icon: "rerun" });
}

/**
 * Where a resident runs elsewhere (issue #1153, the row's `elsewhere`, the worker's rule over its lease), in words: held
 * by another worker name, or under its own by one of two workers carrying that name. Null where it does not.
 */
export const TWIN_TEXT = (host) => `Two workers carry the name ${host}: the one holding its lease runs it, and the other starts nothing. Give each host its own PI_WORKER_NAME.`;
const elsewhereText = (r) => (r.elsewhere?.why === "twin" ? TWIN_TEXT(r.elsewhere.host) : `Held by ${r.elsewhere.host}${r.host ? `, not ${r.host}, the worker its entry names` : ""}: ${r.elsewhere.host} keeps it while its own triggers file names it there.`);

/** A viewer's and an agent's words for a grant that does not hold: what the resident reaches meanwhile, not why. */
export const EGRESS_OFF_TEXT = "its proxy is off its network, so it reaches no host until a check writes its grant again; its container keeps running";
export const EGRESS_STAYED_TEXT = "its proxy stayed on its network without its grant, so it may reach more than its own hosts until a check writes the grant again; its container keeps running";

/**
 * A running resident whose grant a check found not holding (issue #1152, the row's `egressLost`), in words: since when,
 * and what it reaches meanwhile; an operator's also what failed and its code (`residentEgressLostText`, doctor's and the
 * CLI's sentence). Null for none, and for a status that is only what its worker last said.
 */
function egressLostWords(r, view, unsure) {
  const lost = r.egressLost;
  if (!lost || residentLastSaid(r, { now: view.now, unknown: unsure })) return null;
  const operator = view.role === "operator" && typeof lost.why === "string";
  return html`<span class="rs-v"><b>Not held since ${clockOf(lost.at)}</b><small>${operator ? residentEgressLostText(lost) : lost.stayed ? EGRESS_STAYED_TEXT : EGRESS_OFF_TEXT}.${operator ? html` <span class="code">${lost.why}</span>` : null}</small></span>`;
}

/**
 * A running resident whose egress check could not read the proxy (issue #1158, the row's `egressUnread`), in words:
 * since when, and that no check can confirm or restore its grant meanwhile (`RESIDENT_EGRESS_UNREAD_TEXT`, doctor's and
 * the CLI's sentence), the same for every role: it holds no reason code. Null for none, and for a status that is only
 * what its worker last said.
 */
function egressUnreadWords(r, view, unsure) {
  const unread = r.egressUnread;
  if (!unread || residentLastSaid(r, { now: view.now, unknown: unsure })) return null;
  return html`<span class="rs-v"><b>Unconfirmed since ${clockOf(unread.since)}</b><small>${RESIDENT_EGRESS_UNREAD_TEXT}.</small></span>`;
}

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
function stateSentence(r, view, unsure, { running = true } = {}) {
  const operator = view.role === "operator";
  if (residentLastSaid(r, { now: view.now, unknown: unsure })) return { tone: "attention", icon: "clock", text: html`Its worker last said ${RESIDENT_STATE_WORDS[r.state][2]} at ${clockOf(r.at)}. ${LAST_SAID_TEXT}` };
  switch (r.state) {
    case "running": {
      // Issue #1153: its holder's own status where another worker name holds its lease, the fact said beside it.
      if (!running) return r.elsewhere ? { tone: "idle", icon: "fleet", text: elsewhereText(r) } : null;
      const up = r.segment ? html` for ${ageText(view.now - Date.parse(r.segment.startedAt))}` : null;
      const beat = Number.isSafeInteger(r.heartbeatAgeMs) ? `, beat ${ageText(r.heartbeatAgeMs)} ago` : "";
      return { tone: "running", icon: "running", text: html`Running${up} on ${r.elsewhere?.host ?? r.host ?? "its host"}${beat}.${r.elsewhere ? html` ${elsewhereText(r)}` : null}` };
    }
    case "starting": return { tone: "idle", icon: "hourglass", text: `Starting on ${r.host ?? "its host"}: its hold and network are being made.` };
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
      const fix = operator && typeof r.reason === "string" ? RESIDENT_REFUSAL_FIX[r.reason] ?? null : null;
      if (operator && typeof r.reason === "string") return { tone: "refused", icon: "refused", text: html`Refused (<span class="code">${r.reason}</span>). ${fix ?? "A reason this console does not know: doctor on its host says more"}. Its worker tries again on its own.` };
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
export const RESIDENTS_NONE_TEXT = "No residents: the triggers file declares none. A person adds one from a starter, or confirms one the fleet chat proposes, and changes its entry on its own page.";
/** Issue #1292: a block whose only entry is the fleet chat, which no resident list draws. */
export const RESIDENTS_ONLY_CHAT_TEXT = "No residents but the fleet chat, the console's own helper: its state is in the chat's header and under Settings. A person adds a resident from a starter, or confirms one the fleet chat proposes, and changes its entry on its own page.";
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
  if (!Array.isArray(snapshot?.hostBudgets) || snapshot?.queue?.fleetDegraded) return html`<span>${ui.icon("layers", { size: "sm" })}what they reserve <b>not known</b>: the host registry could not be read whole</span>`;
  const published = residentReservations(snapshot);
  if (published.length === 0) return html`<span>${ui.icon("layers", { size: "sm" })}what they reserve <b>not said</b>: no host's worker publishes it</span>`;
  const hosts = published.filter((h) => h.count > 0);
  if (hosts.length === 0) return html`<span>${ui.icon("layers", { size: "sm" })}<b>nothing</b> reserved now</span>`;
  const mem = hosts.reduce((n, h) => n + h.memMiB, 0);
  const cpu = hosts.reduce((n, h) => n + h.cpuCenti, 0);
  const withChat = chat !== null && RESIDENT_KEEPING_STATES.includes(chat.state) && hosts.some((h) => h.host === (chat.elsewhere?.host ?? chat.host));
  return html`<span>${ui.icon("layers", { size: "sm" })}<b>${gib(mem)} and ${cores(cpu)}</b> reserved${hosts.length === 1 ? ` on ${hosts[0].host}` : ""} before any job, no job slot${withChat ? ", the fleet chat's share included" : ""}</span>`;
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
  if (rs.state === "none") return html`<div class="lp-strip"><span><b>No residents</b>: ${rs.fleetChat ? "the triggers file declares none but the fleet chat" : "the triggers file declares none"}</span></div>`;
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

export const RESIDENTS_VIEWER_TEXT = "You see each resident's state, host, segments, heartbeat, restarts and spend, of its living page its state, its time and its questions' fixed words, and on its page the job lines its feed copy holds, a job's folder by its last part. Its entry and its own folders, the credentials it holds by name, its egress hosts, the reason codes behind its state and behind each segment's end, the words its living page holds, its audit rows, Pause, Resume and the answers to its questions are for operators.";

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
  refused: () => ({ tone: "refused", icon: "refused", said: "is refused: its entry or its host cannot serve it now", act: "open", reasoned: true }),
  "exit-2": () => ({ tone: "attention", icon: "pause", said: "exited 2, a refusal a restart would not change, and stays stopped until a person resumes it", act: "resume", reasoned: true }),
  // Issue #1157: what it reaches meanwhile, as its page says it (an operator also what failed), and since when.
  "egress-lost": (r, operator) => {
    const lost = r.egressLost;
    const words = operator && typeof lost.why === "string" ? residentEgressLostText(lost) : lost.stayed ? EGRESS_STAYED_TEXT : EGRESS_OFF_TEXT;
    return { tone: "attention", icon: "globe", said: html`runs with its egress grant lost since ${clockOf(lost.at)}: ${words}`, act: "open", why: operator && typeof lost.why === "string" ? lost.why : null };
  },
  "egress-unread": (r) => ({ tone: "attention", icon: "globe", said: html`runs with its egress grant unconfirmed since ${clockOf(r.egressUnread.since)}: ${RESIDENT_EGRESS_UNREAD_TEXT}`, act: "open" }),
  twin: (r) => ({ tone: "attention", icon: "fleet", said: `is held under the worker name ${r.elsewhere.host}, which two workers carry, and the one without its lease starts nothing: give each host its own PI_WORKER_NAME`, act: "open" }),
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
    if (n > 0) out.push({ r, tone: "parked", icon: "parked", said: `asks ${n === 1 ? "a question" : `${n} questions`} on its page, which a person answers there`, act: "open", question: true });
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
  const asks = residentAsks(view?.data?.snapshot);
  const needs = rs?.state === "read" ? residentNeeds(rs.rows, asks, { now: view.now, unknown: rs.unknown, operator: view.role === "operator" }) : [];
  const body = needs.length === 0
    ? html`<p class="note">${rs?.state === "read" && !rs.unknown && asks.read ? NEEDS_NONE_TEXT : rs?.state === "read" && !rs.unknown ? NEEDS_NONE_UNASKED_TEXT : rs?.state === "none" ? (rs.fleetChat ? "Nothing: there are no residents but the fleet chat." : "Nothing: there are no residents.") : "Not known: what each resident's worker last said could not be read."}</p>`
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

/** The page says the resident's own words, an operator's to read. */
export const PAGE_WORDS_OPERATORS_TEXT = "Its page holds the resident's own words, so operators read it. You see its state, its time and its questions' fixed words.";

/**
 * A page's state in one sentence (issue #1164), for every role: when it was written and, for a page not live, why it
 * shows what it shows. `st` is `residentPageState`'s answer; `questions` whether its entry asks questions; `away`
 * whether the resident is drawn Runs elsewhere or Not known, which may run on its lease holder, so its page is shown as
 * last published, never "as of the stop". Its worker writes an answer into `/inbox` only while it runs, at each tick,
 * and right before a start, so a stopped resident's answer waits for it and is there when it starts.
 */
function pageStateText(st, view, { questions = false, away = false } = {}) {
  const updated = typeof st.updatedAt === "string" ? html`updated ${timeOf(st.updatedAt)}` : "its time not known";
  switch (st.state) {
    case "live": return html`Live, ${updated}.`;
    case "off": return html`Not switched on: its entry has no <span class="code">pages</span>. A person switches them on from its page, under More, Its entry.`;
    case "none": return "Switched on, and no page yet: its worker reads page.json from its /pages folder each minute.";
    case "refused": return html`A newer page was refused (<span class="code">${st.refusal.reason}</span>${typeof st.refusal.at === "string" ? html` at ${clockOf(st.refusal.at)}` : null}). ${typeof st.updatedAt === "string" ? html`Shown: its last good page, ${updated}.` : "It has no good page before it."}`;
    case "stale": return html`Running, and no new page for ${ageText(view.now - Date.parse(st.readAt))}: shown as of ${clockOf(st.readAt)}.`;
    case "stopped": {
      if (away) return html`Shown as last published, ${updated}.${questions ? " Its questions can still be answered: an answer is in its /inbox at its worker's next tick while it runs, or when it starts." : ""}`;
      return html`Shown as of the stop, ${updated}.${questions ? " Its questions can still be answered: an answer waits for it and is in its /inbox when it starts." : ""}`;
    }
    default: return "Not known: Valkey did not answer, so its page could not be read.";
  }
}

/** A row's page state at the view's instant (`residentPageState`). */
const pageStateOf = (r, view) => residentPageState(r, { now: view.now });
/** Whether its entry asks questions, from the triggers file this console read (`readResidentLocal`'s `entryPages`). */
const asksQuestions = (view) => localOf(view)?.entryPages?.questions === true;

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
  return html`<section class="rc-pair" aria-label="${`${a.name} and ${b.name}, one exchange`}"><h2 class="rc-pair__h">${ui.icon("chain", { size: "sm" })}<b class="code">${a.name}</b> and <b class="code">${b.name}</b> share one exchange<span>${hosts.length ? `on ${hosts.join(" and ")}` : "hosts not known"}</span></h2><div class="rc-pair__g">${residentCard(a, view, unsureOf(rs, a))}<span class="rc-arrow" aria-hidden="true">${ui.icon("chev-r")}</span>${residentCard(b, view, unsureOf(rs, b))}</div></section>`;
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

// ---- Overview's Residents card (issue #1168) ---------------------------------------------------------------------------

/** The most chips Overview's Residents card draws; the rest are counted once, "+N in Residents". */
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
    .map((r) => ({ r, asks: asks.read ? asks.counts.get(r.name) ?? 0 : 0, kinds: residentNeedKinds(r, { unknown }, { now }) }))
    .sort((a, b) => rank(a) - rank(b) || byName(a, b))
    .map(({ r, asks: n, kinds }) => ({ r, asks: n, problem: kinds.length > 0 }));
}

/**
 * One resident's chip on Overview (issue #1168), in the tab card's own words: `{ name, tone, word, asks, line, host }`,
 * its state as a tone and a word (what its worker last said, where its status is only that), its open questions, its
 * host, and one line: for an operator its living page's summary where the tab's card shows that alone (it runs, its
 * status holds and its page has a summary to show), else its state's sentence (`stateSentence`). A viewer and an agent
 * read the sentence, never the page's words or the purpose.
 */
export function overviewResidentChip({ r, asks }, view, unsure) {
  const said = residentLastSaid(r, { now: view.now, unknown: unsure });
  const [tone, glyph, word] = RESIDENT_STATE_WORDS[r.state] ?? RESIDENT_STATE_WORDS.unknown;
  const st = view.role === "operator" && r.state === "running" && !said && !r.elsewhere ? pageStateOf(r, view) : null;
  const page = st !== null && typeof st.summary === "string" && ["live", "stale", "refused"].includes(st.state) ? cardPageLine(r, view) : null;
  const sentence = page === null ? stateSentence(r, view, unsure) : null;
  const line = page ?? (sentence === null ? null : toneLine(sentence.tone, sentence.icon, sentence.text));
  // Issue #1356: the same line as words alone, for Home's chip (its page's summary for an operator, else the state's
  // sentence), so the chip says what the line says without its own mark.
  const text = page !== null ? html`${st.summary}${st.state === "live" ? null : ` (its page: ${PAGE_STATE_WORDS[st.state][2].toLowerCase()})`}` : sentence === null ? null : sentence.text;
  return { name: r.name, tone: said ? "attention" : tone, glyph: said ? "clock" : glyph, word: said ? `Last said: ${word}` : word, asks, line, text, host: typeof r.host === "string" ? r.host : null };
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
  const asks = residentAsks(view?.data?.snapshot);
  const ordered = overviewResidentOrder(rs.rows, asks, { now: view.now, unknown: rs.unknown });
  const chips = ordered.slice(0, OVERVIEW_RESIDENTS_MAX).map((c) => overviewResidentChip(c, view, unsureOf(rs, c.r)));
  const hosts = [...new Set(rs.rows.map((r) => r.host).filter((h) => typeof h === "string"))].sort();
  return { known: true, chips, more: ordered.length - chips.length, total: ordered.length, hosts, unknown: rs.unknown, asksRead: asks.read };
}

// ---- one resident's page -------------------------------------------------------------------------------------------------

/** The page's resident, as the role reads it, or null. */
export function residentOf(view) {
  return residentsOf(view)?.rows?.find((r) => r.name === view.query?.name) ?? null;
}
/** Whether a read that did not answer may have left this page's resident's lease, pause or segments out. */
const pageUnsure = (view, r) => unsureOf(residentsOf(view), r);
const localOf = (view) => view.data?.residentLocal ?? null;
const missing = (view) => html`<p class="note">${residentsOf(view) === null ? unreadText(view, { lead: "The deployment's Valkey could not be read", then: "so what this resident's worker last said is not known", retry: NEXT_REFRESH_TEXT }) : "Not known: Valkey did not answer the read of this resident."}</p>`;

export const residentTabs = (view) => sectionTabs(view, "automation", null);

/** The status line's money: today's settled spend against its day hold, what is held, and a spent day said once. */
function statusMoney(r, view) {
  if (r.side !== "model") return html`<span>${ui.icon("spend", { size: "sm" })}<b>no model money</b>: it calls no model</span>`;
  const s = spendNow(r);
  const spent = holdSpent(r);
  // "It runs without its model key" is true only of one that runs or is about to (Needs a look's rule).
  const spentText = RESIDENT_KEEPING_STATES.includes(r.state) ? `: spent, ${HOLD_SPENT_TEXT}` : ": its day hold is spent";
  if (s === null) return html`<span${spent ? html` class="lp-strip__att"` : null}>${ui.icon("key", { size: "sm" })}today's money <b>not known</b>${Number.isSafeInteger(r.spend?.holdMicros) ? ` of its ${usd(r.spend.holdMicros)} day hold` : ""}${spent ? spentText : ""}</span>`;
  const live = !residentLastSaid(r, { now: view.now, unknown: pageUnsure(view, r) });
  return html`<span${spent ? html` class="lp-strip__att"` : null}>${ui.icon("key", { size: "sm" })}<b>${usd(s.settled)} of ${usd(s.hold)}</b> settled today${s.held > 0 ? `, ${heldText(r, s.held, live)}` : ""}${spent ? spentText : ""}</span>`;
}

/**
 * The resident page's one status line (issue #1167, in place of four number cards): its segment, its beat, its restarts
 * and today's money, then where its state needs one, the sentence that says what holds it (a crash loop, a refusal with
 * what to fix, a pause, a lease held elsewhere).
 */
export function residentStatus(view) {
  const r = residentOf(view);
  if (!r) return missing(view);
  const unsure = pageUnsure(view, r);
  const said = residentLastSaid(r, { now: view.now, unknown: unsure });
  const unknown = r.state === "unknown";
  const segment = unknown ? html`segment <b>not known</b>` : said ? html`segment <b>not known now</b>` : r.segment ? html`<b>${ageText(view.now - Date.parse(r.segment.startedAt))}</b> in segment ${r.segment.number}, since ${clockOf(r.segment.startedAt)}` : r.state === "no-word" ? html`<b>no segment</b> in the last day` : html`<b>no segment</b> running`;
  const missed = Number.isSafeInteger(r.heartbeatS) ? `, missed after ${ageText(r.heartbeatS * 1000)}` : "";
  const running = RESIDENT_KEEPING_STATES.includes(r.state);
  const beat = unknown || said ? html`beat <b>not known now</b>` : r.heartbeatAgeMs !== null && r.heartbeatAgeMs !== undefined ? html`beat <b>${ageText(r.heartbeatAgeMs)}</b> ago${missed}` : !running ? html`<b>no beat</b>: it is not running` : r.heartbeatS === null ? html`<b>no beat</b> declared: only its container's exit is watched` : html`<b>no beat</b> read${missed}`;
  const window = Number.isSafeInteger(r.restartsWithinMinutes) ? ` in ${r.restartsWithinMinutes} minutes` : "";
  const stops = Number.isSafeInteger(r.restartsMax) ? `, stops past ${r.restartsMax}` : "";
  const stopped = r.state === "paused" || r.state === "crash-loop";
  const restarts = stopped ? html`<b>${Number.isSafeInteger(r.restartsMax) ? r.restartsMax : "?"}</b> restarts allowed${window}` : unknown || said || !Number.isSafeInteger(r.restarts) ? html`restarts <b>not known</b>${window}${stops}` : html`<b>${r.restarts}</b> ${r.restarts === 1 ? "restart" : "restarts"}${window}${stops}`;
  const sentence = stateSentence(r, view, unsure, { running: false });
  return html`<div class="lp-strip"><span>${ui.icon("running", { size: "sm" })}${segment}</span><span>${ui.icon("beat", { size: "sm" })}${beat}</span><span>${ui.icon("rerun", { size: "sm" })}${restarts}</span>${statusMoney(r, view)}${sentence === null ? null : html`<span class="lp-strip__say">${toneLine(sentence.tone, sentence.icon, sentence.text)}</span>`}</div>`;
}

/** A model's input rate in words: dollars per million input tokens, or that the catalog does not price it. */
function rateText(m) {
  const rate = residentModelRate(m.ref, m.decision === true);
  if (rate === null) return "its rate not in the catalog";
  return `$${Number(rate.toFixed(4))} per million input tokens`;
}

/** A model's provider, the part of its reference before the first `/`. */
const providerOf = (ref) => (typeof ref === "string" && ref.includes("/") ? ref.slice(0, ref.indexOf("/")) : "its provider");

/**
 * The models in one line (issue #1167): per provider, how many decision models and chat models, as "5 decision models
 * and 1 chat model on openrouter"; each model with its input rate, folded where the entry lists more than two.
 */
export function modelsLine(models) {
  const listed = list(models).filter((m) => typeof m?.ref === "string");
  if (listed.length === 0) return { value: "none listed", more: null };
  const providers = [...new Set(listed.map((m) => providerOf(m.ref)))];
  const counts = providers.map((p) => {
    const of = listed.filter((m) => providerOf(m.ref) === p);
    const d = of.filter((m) => m.decision === true).length;
    const c = of.length - d;
    return `${[d > 0 ? plural(d, "decision model") : null, c > 0 ? plural(c, "chat model") : null].filter(Boolean).join(" and ")} on ${p}`;
  });
  const each = html`<ul class="lp-models">${listed.map((m) => html`<li><span class="code">${m.ref}</span>${m.decision === true ? html` <small class="lp-tag">decisions</small>` : null} <small>${rateText(m)}</small></li>`)}</ul>`;
  if (listed.length > 2) return { value: html`<details class="lp-pool"><summary>${counts.join("; ")}</summary>${each}</details>`, more: null };
  return { value: each, more: counts.join("; ") };
}

/** One line of What it gets: its glyph, its kind, what it is, and a line under it. */
const getsRow = (glyph, kind, value, more = null) => html`<li class="ld-row"><span class="ld-k">${ui.icon(glyph, { size: "sm" })}${kind}</span><span class="ld-v">${value}${more === null ? null : html`<small>${more}</small>`}</span></li>`;

/**
 * What it gets (issue #1167, in place of What it holds and Egress, one line per kind as a run's Loaded card): where it
 * runs and what it reserves (its image and command, an operator's), its lease, its models with their input rates and its
 * keys by name, or its forge credential, what it reaches (with a grant found not holding and a proxy no check could read,
 * outside any fold), what it reads, (issue #1263) the items its worker reads for it, its exchange, and its pages.
 */
export function residentGets(view) {
  const r = residentOf(view);
  if (!r) return ui.card({ title: "What it gets", body: missing(view) });
  const operator = view.role === "operator";
  const local = localOf(view);
  const unsure = pageUnsure(view, r);
  const rows = [];
  const image = operator && local?.image ? html`<span class="code">${local.image}</span>` : null;
  const where = html`on <b>${r.host ?? "a host not known"}</b> ${r.venue ? ui.vtag(r.venue) : null} ${r.project ? ui.ptag(r.project) : null}, ${Number.isSafeInteger(r.memMiB) ? gib(r.memMiB) : "memory not known"} and ${Number.isSafeInteger(r.cpuCenti) ? cores(r.cpuCenti) : "CPU not known"}, no job slot`;
  const lease = r.lease ? `its lease held by ${r.lease.host}, generation ${r.lease.generation}` : unsure ? "its lease not known" : "its lease not held";
  rows.push(getsRow("box", "Image", image ?? where, html`${image ? html`${where}; ` : null}${operator && local?.command ? html`command <span class="code">${local.command}</span>; ` : null}${lease}${r.elsewhere ? html`. <b>${elsewhereText(r)}</b>` : "."}`));
  if (r.side === "model") {
    const m = modelsLine(r.models);
    // Its keys by name, from its entry; an entry that names none (a local model, a subscription, or a key its worker holds
    // for itself) says so rather than "keys by name:" with nothing after it.
    const named = list(r.credentials);
    const keys = operator ? (named.length > 0 ? html`keys by name: ${named.map((c, i) => html`${i ? ", " : null}<span class="code">${c}</span>`)}` : "no key named in its entry") : null;
    rows.push(getsRow("bolt", "Models", m.value, m.more === null && keys === null ? null : html`${m.more}${m.more !== null && keys !== null ? "; " : null}${keys}`));
    // Issue #1218: what its running segment signs in with: a subscription (and whether its calls are billed) or not.
    if (r.segment) rows.push(getsRow("key", "Model login", r.login ? html`${r.login.providers.map((p, i) => html`${i ? ", " : null}<span class="code">${p}</span>`)} subscription` : "an API key or a local model", r.login ? (r.login.notional ? residentNotionalWords(r.login.providers) : RESIDENT_LOGIN_WORDS.paid) : RESIDENT_LOGIN_WORDS.none));
  } else if (r.side === "writer") {
    rows.push(getsRow("key", "Forge", operator && r.forge?.profile ? html`<span class="code">${r.forge.profile}</span> on ${r.forge.host}` : `a write token on ${r.forge?.host ?? "its forge"}`, operator && r.forge?.profile ? "a renewable operator profile, by name" : "no model key"));
  }
  const lost = egressLostWords(r, view, unsure);
  const unread = egressUnreadWords(r, view, unsure);
  const hosts = list(r.egress);
  const reach = operator ? (hosts.length ? html`${hosts.map((h, i) => html`${i ? ", " : null}<span class="code">${h}</span>`)}` : "no outside host") : "its entry's hosts, which are for operators";
  rows.push(getsRow("globe", "Reaches", html`${reach}${lost === null && unread === null ? null : html`<span class="lp-egress">${lost}${unread}</span>`}`, html`port 443 only, through the host's proxy, on <span class="code">pi-resident-${r.name}-net</span>`));
  if (operator && local?.reads) {
    const triggers = list(local.reads.triggers);
    const repos = list(local.reads.repos);
    const folders = list(local.reads.folders);
    const parts = [triggers.length ? `${triggers.length === 1 ? "trigger" : "triggers"} ${triggers.join(", ")}` : null, repos.length ? repos.join(", ") : null, folders.length ? `${plural(folders.length, "folder")}` : null].filter(Boolean);
    rows.push(getsRow("queue", "Reads", parts.length ? parts.join("; ") : "nothing: its feed copy holds no line", "the job lines its feed copy holds, mounted read-only at /feed"));
  }
  // Issue #1263: an item's text its worker reads for it, the repositories its feed reads, and how many this hour; a count
  // that could not be read is not known, never 0.
  if (local?.forgeRead === true) {
    const repos = list(local.reads?.repos);
    const said = view.data?.residentForgeReads;
    const count = Number.isSafeInteger(said?.count) ? `${said.count} of ${RESIDENT_READS_HOUR_MAX} this hour` : "Not known";
    // The repositories as its entry spells them, `<forge>:<path>`, as the Reads row says them.
    const where = operator ? (repos.length ? repos.join(", ") : "its feed's repositories") : "the repositories its feed reads";
    rows.push(getsRow("issue", "Forge read", `${where}, through its worker, marked as from outside · ${count}`, html`an issue's or pull request's text its feed names, read with its worker's own credential, at most ${RESIDENT_READS_HOUR_MAX} an hour; it holds no forge token`));
  }
  if (r.exchange) rows.push(getsRow("chain", "Exchange", html`with <a href="${residentHref(r.exchange.with)}" class="code">${r.exchange.with}</a>`, "one folder each way: it writes its own and reads its partner's"));
  // An agent reads no triggers file, and its row (`agentResidents`) carries no `pagesOn`: its page head is there
  // exactly where its entry has `pages` (a head, none yet, or not known), as Its page judges it.
  const on = typeof r.pagesOn === "boolean" ? r.pagesOn : r.page !== null && r.page !== undefined;
  const pages = local?.block === "read" && local.known ? local.entryPages : on ? {} : null;
  rows.push(getsRow("parked", "Pages", pages ? html`page.json and the pages it keeps in /pages${pages.questions === true ? "; an inbox for answers, read-only at /inbox" : ""}` : "none: its entry has no pages", pages ? html`its entry says <span class="code">pages</span>${pages.questions === true ? html`, with <span class="code">questions</span>` : null}` : null));
  return ui.card({ title: "What it gets", sub: "from its entry, as reviewed, and its worker", body: html`<ul class="ld-list">${rows}</ul>` });
}

/**
 * How a segment settled, in plain words. With a verified exit line it settles per call: what its answered calls cost,
 * plus the bound of each call left unanswered or in flight, that bound part capped at its reservation
 * (`max(C, min(R, C + U + I))`, so never below what its calls cost). At its reservation (`basis` `reservation`) it
 * settled without a line, or with one that could not say; the cause is named only where the summary carries one (a
 * crashed segment's, whose holder was gone).
 */
export function settledWords(s) {
  if (s.reservedMicros === null && s.settledMicros === null) return "No model key: it held no dollars";
  if (s.basis === "reservation") return `At its reservation${s.reason === "crashed" ? ": its holder was gone, so no verified exit line" : ""}`;
  if (s.basis === "per-call") return "Per call: its answered calls, plus each unanswered or in-flight call's pre-call bound, that bound part capped at its reservation";
  return "Not settled yet";
}

const SEGMENT_REASON_WORDS = Object.freeze({ "segment-end": "The day ended", "hold-spent": "Hold spent", restart: "Restarted", "restart-asked": "Restart asked", "missed-heartbeat": "No beat in time", "crash-loop": "Crash loop", "exit-2": "Exited 2", paused: "Paused", "kill-switch": "The kill switch", "entry-changed": "Its entry changed", "entry-removed": "Its entry was removed", "worker-stop": "Its worker stopped", crashed: "No verified exit line", "credential-expired": "Its forge token ran out" });

/** The segments card's foot: how a segment settles, said once (issue #1167: never per row). */
export const SEGMENTS_FOOT_TEXT = "With a verified exit line a segment settles at what its answered calls cost, plus the pre-call bound of each call left unanswered or in flight, that bound part capped at its reservation. Without one, or with one that cannot say what its calls cost, it settles at its reservation, as a row marked at its reservation did. From Valkey, so every host shows them.";

/** A segment's settled amount as its cell: the dollars, and a mark where it settled at its reservation or held none. */
function settledCell(s) {
  if (s.reservedMicros === null && s.settledMicros === null) return html`<span class="faint">none</span><small class="rd-how">no model key</small>`;
  if (s.settledMicros === null) return html`<span class="faint">not settled yet</span>`;
  return html`${usd(s.settledMicros)}${s.basis === "reservation" ? html`<small class="rd-how">at its reservation${s.reason === "crashed" ? ": its holder was gone" : ""}</small>` : null}`;
}

export function residentSegments(view) {
  const r = residentOf(view);
  if (!r) return ui.card({ title: "Segments", body: missing(view) });
  const operator = view.role === "operator";
  // Why a segment ended is a reason code, an operator's alone (ResidentsViewer's rule): a viewer's table has no such column.
  const rows = list(r.segments).map((s) => [String(s.segment), timeOf(s.startedAt), ageText(Date.parse(s.endedAt) - Date.parse(s.startedAt)), ...(operator ? [html`<span class="rd-why">${SEGMENT_REASON_WORDS[s.reason] ?? "Ended"}</span><span class="code rd-code">${s.reason ?? "unknown"}</span>`] : []), { html: settledCell(s), num: true }]);
  const heads = ["Segment", "Started", "Lasted", ...(operator ? ["Why it ended"] : []), { label: "Settled", num: true }];
  const none = pageUnsure(view, r) ? "Not known: Valkey did not answer every read, so a closed segment may be missing." : "No segment has closed in the last 35 days.";
  const table = rows.length === 0 ? html`<p class="note pp-pad">${none}</p>` : ui.tbl({ caption: "Segments, newest first", heads, rows, stack: true });
  return ui.card({ title: "Segments", sub: "one container each, newest first; each reserves before it starts", flush: true, body: html`${table}<p class="rd-foot">${SEGMENTS_FOOT_TEXT}</p>` });
}

// ---- its living page (issue #1164, #1166, #1167) -------------------------------------------------------------------------

/** Where the page comes from and where an answer goes, under an operator's page. */
const pageFoot = (name, host, questions) => html`<p class="lp-foot">${ui.icon("info", { size: "sm" })}<span>Written by ${name} in <span class="code">/pages/page.json</span>, checked by ${host ? `${host}'s worker` : "its worker"} and drawn by the console: no script or styling of its own.${questions ? html` An answer goes to ${name}'s read-only /inbox and is audited as <b>question-answer</b>; it starts no run and spends nothing.` : null}</span></p>`;

/**
 * An item (`<forge>:<owner>/<name>#<n>`) as the page draws it: linked to its forge only where `linked` (a repository the
 * entry reads, `residentItemLinked`, the one rule a table's cell and a question's item share) and the deployment's env
 * can build the link, else as text.
 */
function itemHtml(item, view, linked) {
  const [, forge, target] = /^([a-z]+):(.*)$/.exec(item) ?? [];
  const href = linked === true && forge ? forgeLinkOf({ kind: forge, target }, view.data?.env ?? {}) : null;
  return href ? ui.outLink({ href, label: target, code: true }) : html`<span class="code">${target ?? item}</span>`;
}

/** A table cell of the page, drawn by its kind: a number, the resident's text, an item, a run, a time or a status. */
function pageCell(c, view) {
  if (typeof c === "number") return { html: html`<span class="lp-num">${String(c)}</span>`, num: true };
  if (typeof c === "string") return c;
  if (c && typeof c.item === "string") return itemHtml(c.item, view, c.linked);
  if (c && typeof c.job === "string") return c.linked === true ? html`<a class="code" href="${`/run?id=${encodeURIComponent(c.job)}`}">${c.job}</a>` : html`<span class="code">${c.job}</span>`;
  if (c && typeof c.time === "string") return timeOf(c.time);
  if (c && typeof c.status === "string") return html`<span class="lp-st tone-${c.status}"><span class="dot"></span>${c.text ?? c.status}</span>`;
  return "";
}

/** A block of the page as the console draws it (the resident's order), never a question: those are drawn first. */
function pageBlock(b, view) {
  if (b.type === "numbers") return html`<div class="lp-nums">${b.items.map((i) => html`<div class="lp-n tone-${i.tone ?? "idle"}"><b>${String(i.value)}</b><span>${i.label}</span></div>`)}</div>`;
  if (b.type === "table") return html`<h3 class="lp-h">${b.title}</h3>${ui.tbl({ caption: b.title, heads: b.columns.map((c) => ({ label: c })), rows: b.rows.map((row) => row.map((c) => pageCell(c, view))), stack: true })}`;
  if (b.type === "list") return html`<details class="lp-more"><summary>${b.title}</summary><ul class="lp-list">${b.items.map((i) => html`<li>${i}</li>`)}</ul></details>`;
  if (b.type === "text") return html`<p class="lp-text">${b.text.split("\n").map((line, i) => (i === 0 ? html`${line}` : html`<br>${line}`))}</p>`;
  return null;
}

/** An answer as words: the choice's label, approve, decline with its reason, or the text. */
function answerWords(q) {
  const a = q.answer;
  if (!a) return null;
  if (typeof a.choice === "string" && a.choice !== "") return list(q.choices).find((c) => c.key === a.choice)?.label ?? a.choice;
  if (a.decision === "approve") return "Approve";
  if (a.decision === "decline") return a.text ? `Decline: ${a.text}` : "Decline";
  return a.text ?? "";
}

/** Issue #1292: after who answered a resident's question, where they confirmed it on the fleet chat's card. */
export const RESIDENT_ANSWERED_THROUGH_CHAT = "through the fleet chat";

/**
 * One question of the page (issue #1166): its cue's fixed words, what it is about, the question (an operator's), its
 * state, who answered what and when (an operator's), and the answer forms while it is open on a console that takes
 * changes. A viewer reads the cue's words, the state and the times.
 */
function pageQuestion(q, view, i, wholeWords = false) {
  const operator = view.role === "operator";
  const about = operator && typeof q.item === "string" ? html` <span class="lp-about">about ${itemHtml(q.item, view, residentItemLinked(localOf(view)?.reads ?? null, q.item))}</span>` : null;
  const head = html`<p class="lp-q__h">${ui.chip(q.cueWords ?? "Awaiting input", { status: "parked", icon: "parked" })}${about}</p>`;
  // Issue #1166: its words whole while the panel's budget lasts (`wholeWords`) or where the page's query names it
  // (`?question=<id>`), else cut at `RESIDENT_WORDS_SHOWN` with a link to that.
  const name = typeof view.query?.name === "string" ? view.query.name : null;
  const shown = residentWordsOf(q.question, { whole: wholeWords || q.id === view.query?.question });
  // Issue #1495: a request past the share is not drawn, so its question links to itself whole as cut words do.
  const named = wholeWords || q.id === view.query?.question;
  const whole = (shown.cut || (q.request && !named)) && name !== null && /^[a-f0-9]{64}$/.test(q.id ?? "") ? html` <a class="link" href="${residentQuestionHref(name, q.id)}">${RESIDENT_WORDS_WHOLE}</a>` : null;
  // Issue #1495: its lines kept (`.ny__body`, which keeps a line's indent too, where a `text` block's breaks do not), tidied
  // (`quotedLinesOf`): a question written as lines read as one paragraph.
  const text = operator && typeof q.question === "string" ? html`<p class="lp-q__t"><span class="ny__body">${quotedLinesOf(shown.text)}</span>${whole}</p>` : null;
  // Issue #1495: its request beside its words, as a job's is drawn, an operator's alone, within the panel's share as its words
  // are (`residentWordsWhole`, which counts it): past it, the question named by the page's query draws it, as it draws its words
  // whole; and on a console that takes no change, the ask without its choices.
  const request = operator && named ? pageRequestHtml(q.request, { full: canAct(view), labelOf: (key) => list(q.choices).find((c) => c.key === key)?.label ?? (key === "approve" ? "Approve" : key === "decline" ? "Decline" : key) }) : null;
  const said = `${q.stateText.charAt(0).toUpperCase()}${q.stateText.slice(1)}`;
  // Who answered what and when, an operator's; anyone else reads when, beside the state's own words.
  // Issue #1292: an answer a person confirmed on the fleet chat's card says so (`chat:answered:question:<id>`, by them).
  const given = view.data?.residentLiving?.answeredThrough;
  // Only for that answer: by its decision id and the generation it answered, so a question asked again and answered on
  // Needs you, by anyone, draws no such words (issue #1292, the review).
  const mine = given !== null && typeof given === "object" && Object.hasOwn(given, q.id ?? "") ? given[q.id] : null;
  const through = operator && q.answer && mine?.by === q.answer.by && Number.isSafeInteger(mine?.generation) && mine.generation === q.generation && typeof q.answer.decisionId === "string" && Array.isArray(mine.decisions) && mine.decisions.includes(q.answer.decisionId) ? html` ${RESIDENT_ANSWERED_THROUGH_CHAT}` : null;
  const state = operator && q.answer
    ? html`<p class="lp-q__s">${said}: <b>${answerWords(q)}</b>, by ${q.answer.by ?? "a person"}${through}${Number.isFinite(q.answer.at) ? html` at ${clockHtml(q.answer.at)}` : null}.</p>`
    : html`<p class="lp-q__s">${said}${!operator && Number.isFinite(q.answeredAt) ? html`, answered at ${clockHtml(q.answeredAt)}` : null}.</p>`;
  const forms = canAct(view) && q.state === "open" && Number.isSafeInteger(q.generation) ? ui.questionAnswerForms({ questionId: q.id, generation: q.generation, options: q.options, ...(q.options === "choice" ? { choices: list(q.choices).map((c) => ({ key: c.key, label: c.label })) } : {}), id: `lp-question-${i + 1}`, hint: "Nothing is sent until you confirm. The answer starts no run and spends nothing." }) : null;
  const cls = `lp-q${q.state === "open" ? "" : " lp-q--done"}`;
  return /^[a-f0-9]{64}$/.test(q.id ?? "") ? html`<div class="${cls}" id="lp-q-${q.id.slice(0, 12)}">${head}${text}${request}${state}${forms}</div>` : html`<div class="${cls}">${head}${text}${request}${state}${forms}</div>`;
}

/** Its questions, under "Waiting on you" with the count still open. */
function pageQuestions(questions, view) {
  if (questions.length === 0) return null;
  const open = questions.filter((q) => q.state === "open").length;
  // Issue #1495: a question's request counts toward the share with its words, since it is drawn beside them.
  const whole = view.role === "operator" ? residentWordsWhole(questions.map((q) => (typeof q.question === "string" ? `${q.question}${q.request ? JSON.stringify(q.request) : ""}` : null))) : new Set();
  return html`<div class="lp-qs"><h3 class="lp-h">${open > 0 ? "Waiting on you" : "Its questions"} <span class="lp-count">${String(open > 0 ? open : questions.length)}</span></h3>${questions.map((q, i) => pageQuestion(q, view, i, whole.has(i)))}</div>`;
}

/** An agent's page reads the head's counts and times (`agentResidents`' page), never the resident's words. */
function agentPageBody(r, st) {
  const c = st.counts ?? r.page?.counts ?? null;
  const parts = c ? [plural(c.blocks ?? 0, "block"), plural(c.numbers ?? 0, "numbers block"), plural(c.tables ?? 0, "table"), plural(c.rows ?? 0, "row"), plural(c.lists ?? 0, "list"), plural(c.texts ?? 0, "text"), plural(c.questions ?? 0, "question")] : [];
  return html`<p class="lp-sum">${toneLine(PAGE_STATE_WORDS[st.state][0], PAGE_STATE_WORDS[st.state][1], html`${PAGE_STATE_WORDS[st.state][2]}${typeof st.updatedAt === "string" ? html`, updated ${timeOf(st.updatedAt)}` : null}${parts.length ? `: ${parts.join(", ")}` : ""}.`)}</p>`;
}

/**
 * "Its page" (issue #1164, the ResidentPage card's first card): the living page's state, said whenever it is not live,
 * then for an operator its summary with its tone, its numbers, its questions and the rest of its blocks in its own
 * order, each word escaped, an item linked only for a repository its entry reads and a run only where it exists; for a
 * viewer its tone, its time and its questions' fixed words; for an agent its counts. Never blank.
 */
export function residentLivingPage(view) {
  const r = residentOf(view);
  if (!r) return ui.card({ title: "Its page", body: missing(view) });
  const name = r.name;
  const living = view.data?.residentLiving ?? null;
  const st = pageStateOf(r, view);
  const [tone, glyph, word] = PAGE_STATE_WORDS[st.state];
  const note = st.state === "live" ? null : html`<p class="lp-note">${toneLine(tone, glyph, pageStateText(st, view, { questions: asksQuestions(view), away: r.state === "elsewhere" || r.state === "unknown" }))}</p>`;
  const sub = typeof st.updatedAt === "string" ? html`written by ${name}, updated ${timeOf(st.updatedAt)}` : `written by ${name}`;
  const badge = ui.badge(tone === "idle" ? "idle" : tone, word, { icon: glyph });
  if (["off", "none", "unknown"].includes(st.state)) return ui.card({ title: "Its page", sub, end: badge, body: note });
  if (view.role === "agent") return ui.card({ title: "Its page", sub, end: badge, body: html`${note}${agentPageBody(r, st)}` });
  const questions = Array.isArray(living?.questions) ? living.questions : [];
  if (view.role !== "operator") {
    const open = questions.filter((q) => q.state === "open");
    const cues = [...new Set(open.map((q) => q.cueWords))];
    // Once none is open, the count says so in words (each question's state is drawn under it); a record that could not
    // be read leaves whether one waits not known.
    const waits = open.length > 0
      ? html`<b>${plural(open.length, "question")}</b> ${open.length === 1 ? "waits" : "wait"} on an operator${cues.length ? `: ${cues.join(", ")}` : ""}.`
      : questions.some((q) => q.state === "unknown") ? "Whether one of its questions waits on an operator is not known: their records could not be read." : "None of its questions waits on an operator now; each says its state below.";
    const items = [
      ...(questions.length ? [html`<li>${ui.icon("parked")}<span>${waits}</span></li>`] : []),
      html`<li>${ui.icon("clock")}<span>${typeof st.updatedAt === "string" ? html`Updated ${timeOf(st.updatedAt)}.` : "Its time is not known."}</span></li>`,
      html`<li>${ui.icon("eye")}<span>${PAGE_WORDS_OPERATORS_TEXT}</span></li>`,
    ];
    const qs = questions.length ? html`<div class="lp-qs">${questions.map((q, i) => pageQuestion(q, view, i))}</div>` : null;
    return ui.card({ title: "Its page", sub, end: badge, body: html`${note}${st.tone ? html`<p class="lp-sum">${toneLine(st.tone, TONE_GLYPH[st.tone], PAGE_TONE_VIEWER[st.tone])}</p>` : null}<ul class="c2-list">${items}</ul>${qs}` });
  }
  const page = living?.view ?? null;
  if (page === null) return ui.card({ title: "Its page", sub, end: badge, body: html`${note}<p class="lp-note">${toneLine("idle", "info", living?.unreadable ? "Its blocks could not be read from Valkey: the next refresh tries again." : "Its blocks are not read on this load.")}</p>` });
  const summary = typeof page.summary === "string" ? html`<p class="lp-sum">${toneLine(page.tone ?? "idle", TONE_GLYPH[page.tone] ?? "info", page.summary)}</p>` : null;
  const blocks = list(page.blocks);
  const numbers = blocks.filter((b) => b.type === "numbers").map((b) => pageBlock(b, view));
  const rest = blocks.filter((b) => b.type !== "numbers" && b.type !== "question").map((b) => pageBlock(b, view));
  const unread = living?.questionsUnread ? html`<p class="lp-note">${toneLine("attention", "attention", "Its questions' records could not be read: the next refresh tries again.")}</p>` : null;
  const unjudged = living?.unknown ? html`<p class="lp-note">${toneLine("attention", "attention", "Its stored page is one this release cannot read: its blocks are left out.")}</p>` : null;
  return ui.card({ title: "Its page", sub, end: badge, body: html`${note}${unjudged}${summary}${numbers}${unread}${pageQuestions(questions, view)}${rest}${pageFoot(name, r.host, asksQuestions(view) || questions.length > 0)}` });
}

// ---- its messages (issue #1266) ------------------------------------------------------------------------------------------

/** Under the box, the WorkResident card's words: where a message goes, and that it is data. */
export const MESSAGES_GOES_TEXT = "Goes to its read-only inbox through its worker, as data, never an instruction.";
/** Who pays for its answer: a model side from its own day hold, with no new reserve; any other side spends nothing. */
export const MESSAGES_PAYS_MODEL_TEXT = "Its answer spends from its own day hold; a message takes no new reserve.";
export const MESSAGES_PAYS_NONE_TEXT = "It calls no model, so its answer spends nothing.";
/** A viewer reads counts and states (the card's "As a viewer"). */
export const MESSAGES_VIEWER_TEXT = "You see each message's state and time. Their words, who sent them, the box and Withdraw are for operators.";
/** A thread Valkey did not answer: not known, never none. */
export const MESSAGES_UNKNOWN_TEXT = "Not known: Valkey did not answer the read of its messages. The next refresh tries again.";
export const MESSAGES_NONE_TEXT = "No message yet.";
/** An entry whose `messages` do not say `people: true`: no box. */
export const messagesNoPeopleText = (name) => `Takes no messages from people: its entry's messages do not say people, so no person can message ${name}.`;
/** An entry that declares `messages` whose worker's status says nothing of them: an earlier release, which delivers none. */
export const messagesOlderWorkerText = (host) => `${host ?? "Its worker"} runs a worker of an earlier release that cannot deliver messages. Message it waits for the upgrade.`;
/** A resident that does not run now, as a message's wait says it: "<name> is <words>". */
export const MESSAGE_WAIT_WORDS = Object.freeze({ paused: "paused", "crash-loop": "stopped in a crash loop", stopped: "stopped", refused: "refused at its start", "not-started": "not started yet", "no-word": "not heard from in a day" });
/** A paused or stopped resident: what waits, and what Withdraw does (the card's "Paused or stopped"). */
export const messagesWaitText = (name, state) => `${name} is ${MESSAGE_WAIT_WORDS[state] ?? "not running"}: a message waits for its next start, and Withdraw takes it back. After delivery Withdraw removes its file, which it may have read.`;
/**
 * An entry that could not be read (the triggers file unreadable, or not loading here): whether people may message it is
 * not known, so neither the box nor Withdraw is drawn, as both actions read the entry first.
 */
export const messagesFileUnreadText = (name, unread) => `Not known: the triggers file ${unread?.why === "invalid" ? `does not load here${unread.newer ? " (a newer pi-dispatch wrote it)" : ""}` : "could not be read"}, so whether ${name} takes messages from people is not known. Nothing can be sent or withdrawn here until it ${unread?.why === "invalid" ? "loads" : "is read"}.`;
/** The answer each message gets, said once under the thread. */
export const MESSAGES_ONE_ANSWER_TEXT = "Each message gets one answer.";

/**
 * Why a refused message was refused, by its record's word (`RESIDENT_MESSAGE_RECORD_REASONS`, which a test holds this to,
 * both ways): an operator's words; a viewer reads that it was refused. A person's message refused at delivery and a
 * resident's to a pair no longer named are both `not-declared`, said by who sent it.
 */
export const MESSAGE_REFUSED_WORDS = Object.freeze({
  "not-declared": (r) => (r.from?.kind === "person" ? "its entry no longer took messages from people when its worker came to deliver it" : "both entries must name the pair, and they do not"),
  rate: () => "past the hour's sends: 30 a resident, 10 to one partner",
  "text-empty": () => "its text was empty",
  "text-too-long": () => "its text was over 8 KiB",
  "text-invalid": () => "its text was not valid text",
  "outbox-invalid": () => "its outbox entry was not one its worker reads",
  unknown: () => "the message it answers is no longer kept",
  "not-addressed": () => "the message it answers was not to it",
  "not-open": () => "the message it answers was no longer open",
  expired: () => "the message it answers had expired",
  "already-answered": () => "the message it answers already had its one answer",
});

/**
 * The glyph each message state is drawn with, null for the card's blank marker (a withdrawn message: nothing waits and
 * nothing went wrong): colour is never the only cue, and each row says its state in words.
 */
const MESSAGE_GLYPH = Object.freeze({ queued: "clock", delivered: "comment", answered: "done", withdrawn: null, refused: "refused", expired: "hourglass" });
const messageMark = (state) => {
  const glyph = Object.hasOwn(MESSAGE_GLYPH, state) ? MESSAGE_GLYPH[state] : "info";
  return glyph === null ? html`<span aria-hidden="true"></span>` : ui.icon(glyph);
};

/**
 * What the Messages panel may draw (issue #1266): `null` where the panel is not drawn (an agent's page, or an entry that
 * declares no `messages`), else `{ r, entry, unread, delivers, people, act, box }`: `entry` the entry's `messages`
 * (`readResidentLocal`'s `entryMessages`), null where the entry was not read, and `unread` then why (`unreadable`, or
 * `invalid` with `newer`); `delivers` whether its worker says it delivers them (its status's `messages`); `act` whether
 * Withdraw is drawn (an operator on a console that takes changes, the entry read, as its action reads it); and `box`
 * whether the compose box and Message it are: `act`, a known state, an entry with `people` and a worker that delivers.
 */
export function residentMessagesState(view) {
  if (view.role === "agent") return null;
  const r = residentOf(view);
  const local = localOf(view);
  const entry = local?.block === "read" && local.known ? local.entryMessages ?? null : undefined;
  // The entry was not read (a triggers file that could not be read): drawn only where its worker says it carries them.
  if (entry === null || (entry === undefined && !r?.messages)) return null;
  const unread = entry === undefined ? (local?.block === "invalid" ? { why: "invalid", newer: local.newer === true } : { why: "unreadable" }) : null;
  const delivers = Boolean(r?.messages);
  const people = entry === undefined ? r?.messages?.people === true : entry.people === true;
  const act = canAct(view) && unread === null;
  return { r, entry: entry ?? null, unread, delivers, people, act, box: act && r !== null && r.state !== "unknown" && people && delivers };
}

/**
 * A person as a row says them: their session name where the panel draws the words (an operator's view of a load that
 * kept them), "A person" anywhere else. A live tick's load keeps the names for every role's panels, so the render says.
 */
const personName = (p, ctx) => (ctx.words && typeof p?.by === "string" && p.by !== "" ? p.by : "A person");

/** Where a message's words are read whole: its page, with that message drawn in full. */
export const residentMessageHref = (name, id) => `${hrefOf("resident", { name, message: id })}#lp-m-${id}`;

/**
 * A message's state in words, at the page's clock: queued (where it waits, by its recipient's state), delivered, answered,
 * withdrawn (before or after delivery, which it may have read), refused (with why, an operator's), expired.
 */
function messageStateText(m, ctx) {
  const to = typeof m.to === "string" ? m.to : null;
  if (m.state === "queued") {
    const row = to === null ? null : to === ctx.name ? ctx.r : ctx.rows.find((x) => x.name === to) ?? null;
    if (row && RESIDENT_KEEPING_STATES.includes(row.state) && !residentLastSaid(row, { now: ctx.now })) return `Queued: ${to === ctx.name ? "its" : `${to}'s`} worker delivers it within seconds.`;
    if (row && Object.hasOwn(MESSAGE_WAIT_WORDS, row.state)) return `Queued: ${row.name} is ${MESSAGE_WAIT_WORDS[row.state]}. It waits for its next start.`;
    return `Queued: ${to ?? "its recipient"}'s worker delivers it while ${to ?? "it"} runs.`;
  }
  if (m.state === "delivered") {
    const at = Number.isSafeInteger(m.deliveredAt) ? html` ${timeHtml(m.deliveredAt)}` : null;
    if (m.from.kind === "person") return html`Delivered${at}, not answered yet.${ctx.act ? " Withdraw takes the file back out of its inbox; it may have read it." : null}`;
    if (to === null) return html`Its answer, shown here.`;
    return html`Delivered${at} to ${to === ctx.name ? "its" : `${to}'s`} read-only inbox, as data.`;
  }
  if (m.state === "answered") {
    const at = Number.isSafeInteger(m.answeredAt) ? html` ${timeHtml(m.answeredAt)}` : null;
    // Without the words its answer is drawn as no box of its own, so who answered is said here, and that its words are
    // an operator's (a viewer's page) or not in this read (an operator's page read for the fleet chat).
    const a = ctx.words ? null : ctx.answerOf(m);
    return a === null ? html`Answered${at}.` : html`Answered${at} by ${answerWho(a, ctx)}. ${ctx.operator ? "Its words are not in this read." : "Its words are for operators."}`;
  }
  if (m.state === "withdrawn") return Number.isSafeInteger(m.deliveredAt) ? html`Withdrawn after it was delivered at ${clockHtml(m.deliveredAt)}: it may have read it.` : "Withdrawn before it was delivered.";
  if (m.state === "refused") {
    // Why, an operator's: drawn only where the words are, whatever the load kept.
    if (!ctx.words || typeof m.reason !== "string") return "Refused: nothing was delivered.";
    const why = Object.hasOwn(MESSAGE_REFUSED_WORDS, m.reason) ? MESSAGE_REFUSED_WORDS[m.reason](m) : `${m.reason}, no explanation yet`;
    return html`Refused: ${why}. Nothing was delivered (<span class="code">${m.reason}</span>).`;
  }
  if (m.state === "expired") return "Expired: not answered within 7 days, so it no longer waits.";
  return `${m.state}, no explanation yet`;
}

/** Who a row is: a person's session name, "To <name>" or "From <name>", an answer to a person whose message is not shown. */
function messageWho(m, ctx) {
  if (m.from.kind === "person") return personName(m.from, ctx);
  if (m.from.name !== ctx.name) return `From ${m.from.name}`;
  return typeof m.to === "string" ? `To ${m.to}` : `Answer to ${personName(m.to, ctx).replace(/^A person$/, "a person")}`;
}

/** A message's words: whole while the panel's share lasts, or where `?message=` names it, else cut with a link to that. */
function messageWords(m, ctx) {
  if (!ctx.words || typeof m.text !== "string") return null;
  const shown = residentWordsOf(m.text, { whole: ctx.whole.has(m.id) || m.id === ctx.query });
  const link = shown.cut ? html` <a class="link" href="${residentMessageHref(ctx.name, m.id)}">${RESIDENT_WORDS_WHOLE}</a>` : null;
  return html`<p class="lp-q__t">${shown.text}${link}</p>`;
}

/** Who wrote an answer, as its message's row names them. */
const answerWho = (a, ctx) => (a.from.kind === "person" ? personName(a.from, ctx) : a.from.name);

/**
 * An answer under its message: who answered and when, its words (an operator's), and where it is while it is not
 * delivered. Without the words it is no box: its message's Answered line says who and when, and only its state is left.
 */
function messageAnswer(a, ctx) {
  const state = a.state === "delivered" && a.from.kind === "resident" && typeof a.to !== "string" ? null : html`<p class="lp-q__s">${messageStateText(a, ctx)}</p>`;
  if (!ctx.words) return state;
  return html`<div class="lp-q lp-q--done"><p class="lp-q__h"><b>${answerWho(a, ctx)}</b><span>${timeHtml(a.at)}</span></p>${messageWords(a, ctx)}${state}</div>`;
}

/** One row of the thread: who, when, its words (an operator's), its answers under it, its state, and Withdraw. */
function messageRow(m, ctx) {
  const answers = [];
  for (let a = ctx.answerOf(m); a !== null && !answers.includes(a); a = ctx.answerOf(a)) answers.push(a);
  const withdraw = ctx.act && m.from.kind === "person" && m.to === ctx.name && (m.state === "queued" || m.state === "delivered") ? ui.actForm({ action: "resident-message-withdraw", hidden: [["name", ctx.name], ["id", m.id]], label: "Withdraw", kind: ["sm", "ghost"] }) : null;
  const anchor = ctx.words ? html` id="lp-m-${m.id}"` : null;
  // Its answers' boxes sit above its state; without the words, their states follow its Answered line, which names them.
  const below = answers.map((a) => messageAnswer(a, ctx));
  return html`<li${anchor}>${messageMark(m.state)}<div><p><b>${messageWho(m, ctx)}</b> <span class="muted">${timeHtml(m.at)}</span></p>${messageWords(m, ctx)}${ctx.words ? below : null}<p class="lp-q__s">${messageStateText(m, ctx)}</p>${ctx.words ? null : below}${withdraw}</div></li>`;
}

/**
 * "Messages" (issue #1266, WorkResident's `p-wrs2-messages`, drawn on this page until #1359 moves it into the Work
 * layout): the compose box with its Preview (an operator's, where the entry takes messages from people and its worker
 * delivers them), where a message goes and who pays for its answer, the thread newest first (who, when, the words for an
 * operator, the state in words, each answer under its message, and Withdraw on a person's queued or delivered message),
 * then where each kind is audited, one answer per message and the pair the entry declares. A viewer reads counts and
 * states, never a word, a person's name or the box. Not drawn for an agent's page, nor for an entry without `messages`.
 */
export function residentMessages(view) {
  const st = residentMessagesState(view);
  if (st === null) return html``;
  const { r } = st;
  const name = r?.name ?? view.query?.name ?? "";
  const operator = view.role === "operator";
  const thread = view.data?.residentThread ?? null;
  const read = thread?.state === "read";
  const records = read ? list(thread.records) : [];
  // Its words, who sent each and why one was refused: an operator's view of a load that kept them. A live tick's load
  // keeps them for every role's panels, so each is drawn only where `words` says (`ctx.words`).
  const words = operator && read && thread.words === true;
  const byId = new Map(records.map((m) => [m.id, m]));
  const answerOf = (m) => (typeof m.answerId === "string" ? byId.get(m.answerId) ?? null : records.find((x) => x.replyTo === m.id) ?? null);
  // A record drawn under the message it answers is not a row of its own; one whose message is not shown is.
  const under = new Set(records.filter((m) => m.replyTo !== null && byId.has(m.replyTo) && answerOf(byId.get(m.replyTo)) === m).map((m) => m.id));
  const rows = records.filter((m) => !under.has(m.id));
  const texts = [];
  for (const m of rows) {
    texts.push([m.id, m.text]);
    for (let a = answerOf(m), seen = 0; a !== null && seen < records.length; a = answerOf(a), seen++) texts.push([a.id, a.text]);
  }
  const wholeAt = words ? residentWordsWhole(texts.map(([, t]) => (typeof t === "string" ? t : null))) : new Set();
  const whole = new Set(texts.filter((_, i) => wholeAt.has(i)).map(([id]) => id));
  const ctx = { name, r, rows: residentsOf(view)?.rows ?? [], now: view.now, act: st.act, words, operator, whole, answerOf, query: view.query?.message ?? null };
  const waiting = records.filter((m) => m.from.kind === "person" && m.to === name && (m.state === "queued" || m.state === "delivered")).length;
  const sub = !read ? "not known" : waiting === 0 ? "none waits for an answer" : `${waiting} ${waiting === 1 ? "waits" : "wait"} for an answer`;
  // What holds the box, said where it is not drawn for that reason; a viewer's own line says what a viewer reads.
  const notes = [];
  if (st.unread) notes.push(toneLine("attention", "attention", messagesFileUnreadText(name, st.unread)));
  else if (!st.delivers && r !== null && r.state !== "unknown") notes.push(toneLine("attention", "attention", r.at === null ? `${r.host ?? "Its worker"} has said nothing of ${name} in the last day, so whether it delivers messages is not known. Message it waits for its worker.` : messagesOlderWorkerText(r.host)));
  else if (!st.people) notes.push(toneLine("idle", "info", messagesNoPeopleText(name)));
  else if (st.delivers && r !== null && Object.hasOwn(MESSAGE_WAIT_WORDS, r.state)) notes.push(toneLine("idle", RESIDENT_STATE_WORDS[r.state]?.[1] ?? "info", messagesWaitText(name, r.state)));
  if (!operator) notes.push(toneLine("idle", "eye", MESSAGES_VIEWER_TEXT));
  const box = st.box
    ? html`${ui.actForm({ action: "resident-message", hidden: [["name", name]], fields: html`<label class="sr" for="lp-message-text">Message ${name}</label>${ui.textarea({ id: "lp-message-text", name: "text", rows: 3, maxlength: RESIDENT_MESSAGE_TEXT_MAX_BYTES, placeholder: `Write to ${name}`, required: true, describedBy: "lp-message-hint" })}`, label: "Preview", kind: ["sm", "primary"], icon: "steer" })}`
    : null;
  const pays = r?.side === "model" ? MESSAGES_PAYS_MODEL_TEXT : MESSAGES_PAYS_NONE_TEXT;
  const goes = st.people && st.delivers && st.unread === null ? html`<p class="field__hint" id="lp-message-hint">${MESSAGES_GOES_TEXT} ${pays}</p>` : null;
  const unreadable = read && thread.unreadable > 0 ? html`<p class="lp-note">${toneLine("attention", "attention", `${plural(thread.unreadable, "message")} on its thread ${thread.unreadable === 1 ? "is" : "are"} one this release cannot read: left out.`)}</p>` : null;
  const body = !read ? html`<p class="lp-note">${toneLine("attention", "attention", MESSAGES_UNKNOWN_TEXT)}</p>` : rows.length === 0 ? html`<p class="lp-note">${toneLine("idle", "info", MESSAGES_NONE_TEXT)}</p>` : html`<ul class="c2-list">${rows.map((m) => messageRow(m, ctx))}</ul>`;
  const pair = [...new Set([...(st.entry?.to ?? []), ...(st.entry?.from ?? [])])];
  const pairText = pair.length === 0 ? null : ` Both entries name each other, so ${name} and ${pair.join(", ")} may message each other.`;
  const host = r?.host ?? null;
  const foot = html`<p class="lp-foot">${ui.icon("info", { size: "sm" })}<span>${MESSAGES_ONE_ANSWER_TEXT}${pairText}${st.people ? " A person's message and its withdrawal are in the console's audit log;" : ""} ${st.people ? "sends" : "Sends"}, answers and deliveries are in ${host ? `${host}'s` : "its worker's"} resident audit. The audit keeps a sha256, never the words.</span></p>`;
  return ui.card({ title: "Messages", sub, body: html`${notes.map((n) => html`<p class="lp-note">${n}</p>`)}${box}${goes}${unreadable}${body}${foot}` });
}

// ---- its pages (issue #1162) ---------------------------------------------------------------------------------------------

/** Why another host's pages were not read here, in words. */
const PAGES_ELSEWHERE = Object.freeze({
  "not-running": (host) => `${host}'s worker is not running, so its pages could not be asked for.`,
  "no-answer": (host) => `${host} did not answer in time. Reload to ask again.`,
  busy: (host) => `${host} was busy sending other files. Reload to ask again.`,
  earlier: (host) => `${host} runs an earlier release, which keeps no resident's pages a console can ask for.`,
});

/** With `PI_ARTIFACTS_MAX_FILES=0` on the host that keeps them: no file is kept, and its living page still works. */
export const PAGES_NONE_KEPT_TEXT = "None kept: the host that keeps them keeps no file (its kept files per run is 0, on Settings). Its living page and its questions still work.";

/**
 * Pages (issue #1162, the ResidentPage card's): the files it keeps in `/pages`, `page.json` aside, each with its time and
 * size and opened inside the console (`/runs/kept`, issue #1192: an HTML page in its sealed frame, drawn as a page and its
 * scripts run as the console's host allows), those that left with when they go. "None kept" where its host keeps no file. A viewer sees them as a
 * run's artifacts; an agent's page reads none.
 */
export function residentPagesCard(view) {
  const title = "Pages";
  if (view.role === "agent") return ui.card({ title, body: html`<p class="note">An agent's page reads no file a resident kept.</p>` });
  const r = residentOf(view);
  if (!r) return ui.card({ title, body: missing(view) });
  const local = localOf(view);
  const pagesOn = local?.block === "read" && local.known ? local.entryPages !== null : r.pagesOn === true;
  const v = residentPagesView(view.data?.residentPages ?? null, { role: view.role, name: r.name, pagesOn, selfHost: local?.selfHost ?? null });
  const sub = `the files ${r.name} keeps in /pages`;
  if (v.state === "off") return ui.card({ title, sub, body: html`<p class="note">Not switched on: its entry has no <span class="code">pages</span>. A person switches them on below, under More, Its entry.</p>` });
  if (v.state === "files-off") return ui.card({ title, sub, body: html`<p class="note">${PAGES_NONE_KEPT_TEXT}</p>` });
  if (v.state === "none") return ui.card({ title, sub, body: html`<p class="note">None yet: its worker reads /pages each minute and at each segment end.</p>` });
  if (v.state === "unreadable") return ui.card({ title, sub, body: html`<p class="note">Its pages' manifest could not be read.</p>` });
  if (v.state === "unknown") return ui.card({ title, sub, body: html`<p class="note">Not known: its pages were not read on this load.</p>` });
  if (v.state === "elsewhere") return ui.card({ title, sub, body: html`<p class="note">${(PAGES_ELSEWHERE[v.why] ?? PAGES_ELSEWHERE["no-answer"])(v.host ?? "its host")}${v.host ? html` <a href="${hostHref(v.host)}">${v.host}</a>` : null}</p>` });
  // Issue #1192: Pin, or Pinned, beside Open, for a page still in its folder (one that left is not followed any more).
  const rows = v.rows.map((f) => html`<li class="rowpill">${ui.icon("folder", { size: "sm" })}<b class="code">${f.name}</b><span>${f.left ? html`left ${timeOf(f.leftAt)}, kept until ${exactOf(f.keepUntil)}` : timeOf(f.changedAt)}, ${f.sizeText}</span>${f.left || v.host === null ? null : pinControl(view, { kind: "resident", host: v.host, subject: r.name, name: f.name })}<a class="rowpill__act" href="${f.href}">Open</a></li>`);
  const list_ = rows.length ? html`<ul class="rows">${rows}</ul>` : html`<p class="note">It keeps no page now; page.json is drawn above as Its page.</p>`;
  return ui.card({ title, sub, body: html`${list_}<p class="lp-foot">${ui.icon("shield", { size: "sm" })}<span>Opened inside the console in a sealed frame: an HTML page as a page where this console's host opens kept HTML pages as pages (a switch on Settings), its own scripts running only where a kept page's scripts are switched on too, never with your session; otherwise as text. page.json is drawn as Its page, never listed here.${v.host ? ` Kept on ${v.host}.` : ""}</span></p>` });
}

// ---- More: the feed, the entry and the audit, folded (issue #1167) ------------------------------------------------------

/** Where this resident's own files are, when this console is not where they are (`residentFilesHost`). */
function filesElsewhereText(local, where) {
  const link = html`<a href="${hostHref(where.host)}">${where.host}</a>`;
  if (where.host === local.selfHost) return html`Its ${where.why === "lease" ? "lease is held by" : "status was last written by"} this host's worker, ${where.host}, but the triggers file names ${local.host}: it is moving, so this page reads none of its files here until the two agree. ${link}`;
  if (where.why === "lease") return html`Its lease is held by ${where.host}, not by ${local.host}, the host its entry names: its newest files are on ${where.host}. Open this page on the console there. ${link}`;
  if (where.why === "status") return html`Its worker on ${where.host} wrote its status, not ${local.host}, the host its entry names: its newest files are on ${where.host}. Open this page on the console there. ${link}`;
  return html`These are on ${where.host}, the resident's host: open this page on the console there. ${link}`;
}

/** Why a page shows no file of the resident's (a note), or null where it reads them here. */
function filesOf(view, what) {
  if (view.role === "agent") return html`<p class="note">An agent's page reads no file of a resident's: ${what} is on its own host, for a person's page there.</p>`;
  const local = localOf(view);
  if (local?.block === "unreadable") return html`<p class="note">Not known: the triggers file could not be read.</p>`;
  if (local?.block === "invalid") return html`<p class="note">Not known: the triggers file does not load here.</p>`;
  if (!local || local.block !== "read" || !local.known) return html`<p class="note">Not known: this host's files of the resident could not be read.</p>`;
  const where = residentFilesHost(residentOf(view), local);
  if (!where.here) return html`<p class="note">${filesElsewhereText(local, where)}</p>`;
  return null;
}

/** A feed line's fields as a person reads them: ids and closed codes only, a folder by its last part. */
function feedFields(line) {
  const parts = [];
  if (line.trigger !== null && line.trigger !== undefined) parts.push(`trigger ${line.trigger}`);
  const t = line.target;
  if (t?.repo) parts.push(`target ${t.repo}#${t.number}`);
  else if (t?.folder) parts.push(`folder ${t.folder.split("/").filter(Boolean).at(-1) ?? "/"}`);
  for (const key of ["venue", "attempt", "outcome", "reason", "why", "costMicros", "budgetReservedMicros"]) if (line[key] !== null && line[key] !== undefined) parts.push(`${key} ${line[key]}`);
  return parts.join(", ");
}

/** The lifecycle feed's fold: its copy's lines, newest first, or why there are none here. */
export function residentFeed(view) {
  const none = filesOf(view, "its feed copy");
  if (none !== null) return { sub: "on its own host", body: none };
  const feed = localOf(view).feed;
  if (!feed || feed.lines === null) return { sub: "not read", body: html`<p class="note">Its feed copy on this host could not be read (${feed?.unreadable ?? "unknown"}).</p>` };
  if (feed.absent) return { sub: "not found here", body: html`<p class="note">Its feed copy was not found on this host: its worker has not made it here.</p>` };
  const rows = feed.lines.map((line) => [line.ts ? exactOf(line.ts) : "unknown", html`<span class="code">${line.event}</span>`, line.jobId ? { html: html`<a href="${`/run?id=${encodeURIComponent(line.jobId)}`}">${line.jobId}</a>`, id: true } : line.survivingJobId ?? "none", html`<span class="rd-fields">${feedFields(line)}</span>`]);
  const table = rows.length === 0 ? html`<p class="note">Its copy holds no line yet: it reads nothing, or nothing it reads has happened.</p>` : html`<div class="rd-feed">${ui.tbl({ caption: "Lifecycle lines in its copy, newest first", heads: ["At", "Event", "Job", "Fields"], rows, stack: true })}</div>`;
  return { sub: `${plural(rows.length, "line")}, newest first`, body: html`${table}<p class="lp-foot">${ui.icon("info", { size: "sm" })}<span>Ids and closed codes only. Mounted read-only at /feed. Each host keeps its own feed, so a job another host admitted is in that host's feed, not in this copy.</span></p>` };
}

/**
 * Text whose newlines are kept, for the entry's `<pre>`: `html` scrubs a newline inside a value like any control byte, so
 * each line is its own value and the newline between two is the template's own.
 */
const linesHtml = (text) => text.split("\n").map((line, i) => (i === 0 ? html`${line}` : html`\n${line}`));

/** The entry's fold: as the triggers file holds it, read-only, an operator's alone. */
export function residentEntry(view) {
  const local = localOf(view);
  if (view.role !== "operator") return { sub: "for operators", body: html`<p class="note">The entry as the triggers file holds it is for operators.</p>` };
  const text = typeof local?.entryText === "string" ? local.entryText : null;
  return { sub: "changed here, by a person", body: html`${text === null ? html`<p class="note">The entry could not be read from the triggers file.</p>` : html`<pre class="code rd-entry">${linesHtml(text)}</pre>`}<p class="rd-entry-n">${ui.icon("shield", { size: "sm" })}<span><b>${RESIDENT_ENTRY_PERSON_TEXT}</b> ${RESIDENT_ENTRY_HOW_TEXT}</span></p>${residentEntryForms(view, text)}` };
}

/** Issue #1293 (PR 7): who changes a resident's entry, and where. It said a person changed it in the triggers file. */
export const RESIDENT_ENTRY_PERSON_TEXT = "Only a person changes this, here.";
export const RESIDENT_ENTRY_HOW_TEXT = "Each change is previewed, with a line of its own for one that widens what it may reach or run, then confirmed and audited, and its worker restarts it from the new entry. A fleet chat card may propose a change, never one of its image, egress, secrets, forge, folder, worker or venue.";
/**
 * The fields of its entry a person's form changes (`resident-edit`, issue #1293 PR 7): every field but its name, the fleet
 * chat's own `console` flag (setup's) and the starter's mark.
 */
export const RESIDENT_FORM_FIELDS = Object.freeze(["purpose", "command", "models", "dayHoldUsd", "image", "egress", "secrets", "secretsProfile", "secretFiles", "forge", "forgeRead", "folder", "worker", "venue", "memory", "cpus", "project", "reads", "pages", "heartbeat", "restart", "privateEndpoints", "exchange", "messages"]);
/**
 * A person's forms for its entry: one field at a time, its value as JSON, empty to remove it (`data-structured="entry-field"`,
 * which `script.mjs` reads into `resident-edit`'s own keys), and pages switched on or off with one button. Each carries the
 * digest of the entry the page drew. Drawn for an operator on a console that takes changes, where the entry was read.
 */
function residentEntryForms(view, text) {
  const r = residentOf(view);
  const local = localOf(view);
  if (!r || text === null || !changesOffered(view) || typeof local?.entryDigest !== "string") return null;
  const hidden = [["name", r.name], ["expectedDigest", local.entryDigest]];
  const pagesOn = local.entryPages !== null && local.entryPages !== undefined;
  const pages = pagesOn
    ? actForm("resident-edit", { hidden: [...hidden, ["unset", JSON.stringify(["pages"]), "json"]], label: "Preview switching its pages off" })
    : actForm("resident-edit", { hidden: [...hidden, ["pages", "{}", "json"]], label: "Preview switching its pages on" });
  const fields = html`${field("field", "Field", { id: `rd-entry-field-${r.name}`, options: RESIDENT_FORM_FIELDS })}${area("value", "Its value, as JSON: a string in quotes, a number, true or false, a list or an object. Empty removes the field.", { type: "json", rows: 3 })}`;
  return html`<div class="stack rd-entry-forms">${pages}${editor("Change a field of its entry", actForm("resident-edit", { hidden, structured: "entry-field", fields, label: "Preview the change" }))}</div>`;
}

const AUDIT_ICON = Object.freeze({ start: "play", stop: "cancel", pause: "pause", resume: "play", restart: "rerun", "egress-reattached": "globe", "egress-lost": "globe", renewal: "key", withdrawal: "key" });

/** Whose rows the resident audit file holds: its worker's, and the CLI's; never the console's. */
export const AUDIT_FOOT_TEXT = "its worker's own rows, and the pauses, resumes and restarts asked with pi-dispatch resident on that host. One made in the console is in the console's audit log, not here: a person's pause shows here as its worker's stop, reason paused, and a restart as a stop, reason restart-asked.";

/** The audit's fold: its rows from its host's resident audit file, an operator's alone. */
export function residentAudit(view) {
  if (view.role !== "operator") return { sub: "for operators", body: html`<p class="note">A resident's audit rows are for operators.</p>` };
  const none = filesOf(view, "its audit file");
  if (none !== null) return { sub: "on its own host", body: none };
  const local = localOf(view);
  const audit = local.audit;
  if (!audit || audit.rows === null) return { sub: "not read", body: html`<p class="note">Its audit file on this host could not be read (${audit?.unreadable ?? "unknown"}).</p>` };
  if (audit.absent) return { sub: "not found here", body: html`<p class="note">The resident audit folder was not found on this host: no worker here has written one.</p>` };
  const detail = (a) => [a.segment ? `segment ${a.segment}` : null, a.kind ? `kind ${a.kind}` : null, a.reason ? `reason ${a.reason}` : null, a.by ? `by ${a.by}` : null, a.generation ? `generation ${a.generation}` : null].filter(Boolean).join(", ");
  const rows = audit.rows.map((a) => [exactOf(a.at), html`<span class="rd-act">${ui.icon(AUDIT_ICON[a.event] ?? "info", { size: "sm" })}${a.event}</span>`, detail(a) || "none"]);
  const table = rows.length === 0 ? html`<p class="note">No row this month or last.</p>` : html`<div class="rd-audit">${ui.tbl({ caption: "Its audit rows, newest first", heads: ["At", "What", "Detail"], rows, stack: true })}</div>`;
  return { sub: `${plural(rows.length, "row")}: starts, stops, pauses and resumes, newest first`, body: html`${table}<p class="lp-foot">From ${local.host}'s resident audit file: ${AUDIT_FOOT_TEXT}</p>` };
}

/** More (issue #1167): the lifecycle feed, its entry and its audit, each folded until a person opens it. */
export function residentMore(view) {
  const parts = [["Lifecycle feed", residentFeed(view)], ["Its entry", residentEntry(view)], ["Audit", residentAudit(view)]];
  return ui.card({ title: "More", sub: "folded until you need it", body: html`${parts.map(([t, p]) => html`<details class="lp-fold"><summary><b>${t}</b><span>${p.sub}</span></summary><div class="lp-fold__b">${p.body}</div></details>`)}` });
}

/**
 * The resident page's title end: its state and its one action, then (issue #1266) Message it, a link to the Messages
 * panel's box, as the run page's Steer this run links its Chat panel: an operator's, and only where the box is drawn.
 */
export function residentTitleEnd(view) {
  const r = residentOf(view);
  const message = residentMessagesState(view)?.box === true ? ui.btn({ href: "#p-lp-messages", label: "Message it", kind: "ghost", icon: "steer" }) : null;
  return r ? html`${stateBadge(r.state, { lastSaid: residentLastSaid(r, { now: view.now, unknown: pageUnsure(view, r) }) })}${residentAction(r, view, { small: false })}${residentRestart(r, view)}${message}` : null;
}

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
  const money = chatMoneyText(today, s?.holdMicros);
  return html`<p class="note" data-fleet-chat-line>${ui.dot(said ? "attention" : tone)} The fleet chat, <a class="code" href="${residentHref(r.name)}">${r.name}</a>: ${said ? `last said ${word.toLowerCase()}` : word.toLowerCase()}${money === null ? null : `, ${money}`}. It is the console's own helper, opened with the chat button on an operator's pages, so no resident list draws it.</p>`;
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
  return html`<a href="${residentHref(r.name)}" class="code">${r.name}</a> on this host is the fleet chat, the console's own helper: ${now}, and in no resident list.`;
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
  return html`<b>${plural(r.count, "resident")}</b> ${r.count === 1 ? "reserves" : "reserve"} ${gib(r.memMiB)} and ${cores(r.cpuCenti)}, taken off this budget before any job is admitted; ${r.count === 1 ? "it holds" : "they hold"} no job slot. <a href="${hrefOf("residents")}">Residents</a>${chat === null ? null : html` ${chat}`}`;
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
  return html`<span>Residents: ${r.count} ${r.count === 1 ? "reserves" : "reserve"} ${gib(r.memMiB)} and ${cores(r.cpuCenti)}, outside the slots${counted ? (r.count === 1 ? ": the fleet chat" : ", the fleet chat among them") : null}</span>`;
}

/**
 * Fleet's bar line where the triggers file declares residents: the kill switch covers them (`DES-RESIDENT-SUPERVISOR`,
 * "Stop paths"), and the line names only those it reaches now (`residentsSwitchNote`): Pause the fleet stops the ones
 * that run, and Resume starts again the ones it holds that have no pause of their own.
 */
export function fleetResidentsNote(view) {
  const note = residentsSwitchNote(view?.data?.snapshot?.residents);
  if (note === null) return null;
  // Issue #1292: the fleet chat is named as such, since no resident list draws it.
  const chat = residentsOf(view)?.rows?.find(isFleetChat)?.name ?? null;
  const names = (ns) => {
    const others = ns.filter((n) => n !== chat);
    return [...(others.length > 0 ? [`${others.length === 1 ? "resident" : "residents"} ${others.join(", ")}`] : []), ...(ns.includes(chat) ? [`the fleet chat (${chat})`] : [])].join(" and ");
  };
  const parts = note.unknown
    ? [`The kill switch covers residents too (${note.unknown.map((n) => (n === chat ? `the fleet chat (${n})` : n)).join(", ")}): which of them run now could not be read.`]
    : [...(note.stops.length > 0 ? [`The kill switch covers residents too: Pause the fleet stops ${names(note.stops)}, a forge credential withdrawn first.`] : []), ...(note.held.length > 0 ? [`The kill switch holds ${names(note.held)}: Resume starts ${note.held.length === 1 ? "it" : "them"} again.`] : [])];
  const named = note.unknown ?? [...note.stops, ...note.held];
  const link = chat !== null && named.length > 0 && named.every((n) => n === chat) ? html`<a href="${residentHref(chat)}">The fleet chat</a>` : html`<a href="${hrefOf("residents")}">Residents</a>`;
  return html`<p class="muted">${parts.join(" ")} ${link}</p>`;
}
