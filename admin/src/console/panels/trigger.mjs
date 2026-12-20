import { TRIGGER_RECIPES } from "../../trigger-recipes.mjs";
/** Trigger pages keep prompt text private and use the same add/edit contracts as the tools (#750). */
import { triggerWhoMayFire } from "../../trigger-policy.mjs";
import { TRIGGER_GETS_WORDS } from "../../trigger-gets-view.mjs";
import { CARD_FIELDS } from "../../trigger-edit-core.mjs";
import { triggerGetsDrawn, triggerGetsHolds } from "./trigger-gets.mjs";
import { outcomeWord, reasonWords, recordReason, refusalLine, refusedJobWords } from "../../words.mjs";
import { planTriggerAdd } from "../../write-plans.mjs";
import { triggerBundleOf } from "../../read-model.mjs";
import { MERGE_FLOOR_LINES } from "../../merge-gate-view.mjs";
import { BACKENDS } from "@edgehero/pi-dispatch/backends";
import { triggerSandboxHosts } from "../trigger-sandbox.mjs";
import { reserveText } from "../actions.mjs";
import { PR_ACTIONS } from "@edgehero/pi-dispatch/triggers";
import { AUTOMATION_NAME_MAX } from "@edgehero/pi-dispatch/automation-name";
import { scheduleOffInstalledText } from "../../trigger-list.mjs";
import { fileRefused, fileTrouble } from "./config.mjs";
import { html as escapedHtml } from "../html.mjs";
// Keep indented source readable without emitting whitespace-only lines when an optional fragment is absent.
const html = (strings, ...values) => escapedHtml(strings.map(s => s.replace(/[ \t]*\n[ \t]*/g, "\n")), ...values);
import * as ui from "../kit.mjs";
import { noChangeText, canAct, changesOffered, shownPath, runLink, moneyHtml, exactTimeHtml, schedulesShort, waitingFloor } from "./common.mjs";
import { actForm, field, area, table, facts, editor } from "./config-ui.mjs";
import { TRIGGER_RUN_PERSON_KEYS } from "../../file-form-fields.mjs";
const card = (title, body) => ui.card({ title, body });
const detail = (v) => v.data?.triggerDetail ?? {};
/**
 * Why this trigger's jobs in line are a floor, in the waiting read's own words (issue #1037: a list not read, a set of
 * queues that may be short, a bound), or nothing over a read that is whole. The page said "none in view" and a bare
 * count of jobs that would be refused over each of them.
 */
const queuedFloorText = (v, d) => {
  if (d?.queuedIncomplete !== true) return "";
  const floor = waitingFloor(v.data?.snapshot?.waiting);
  return floor === null ? "" : ` ${floor.text}`;
};
// The row at this place in the file, as the snapshot's detail found it by the index each row carries, or with Valkey down the row the card read from the
// file itself, since nothing about that row needs Valkey. REJECTED: the display list's place, which skips an entry it cannot use: with one above it, this
// page drew the next row's facts and its Delete under this row's number, while the action refused this row.
const trigger = (v) => detail(v).trigger ?? v.data?.triggerGets?.trigger;
// What failed, when the snapshot did: not the file, which the card has just read.
const othersUnread = (v) => !v.data?.snapshot && Boolean(v.data?.triggerGets);
const defaults = (v) =>
  v.data?.triggerEditor?.defaults ??
  v.data?.snapshot?.triggerEditor?.defaults ??
  {};
const opts = (v) =>
  v.data?.triggerEditor ?? v.data?.snapshot?.triggerEditor ?? {};
const show = (x) =>
  x === undefined || x === null
    ? "not set"
    : typeof x === "object"
      ? JSON.stringify(x)
      : String(x);
/**
 * What an agent's page says of a field its read does not hold. `agentReadProjection` drops what it cannot vouch for: `on.phrase` and `run.image` are
 * accepted verbatim by the writer, `progress` and `secrets` hold prose and references elsewhere, `forge` is not on its list and the editor's defaults go
 * whole. So for an agent a missing key says nothing of the file. REJECTED: "not set", which is what this page said of `run.image` and `run.progress`
 * where the file sets them, and `[]` of a `run.mcp` naming a server. REJECTED too: widening the projection to fill these rows. It is what a model reads
 * from `dispatch_triggers`, and it goes by a field's name at any depth of any data, so one page's wording is no reason to move it.
 */
const AGENT_UNREAD = "not in an agent’s read";
// The forge field's two hints (issue #879): a forge is offered where its events reach this deployment, which for GitHub
// is a webhook or the poller (`githubTriggerTransports`), so "configured webhooks" alone was no longer true.
export const FORGE_OFFER_HINT = "Only forges whose events reach this deployment are offered: by a configured webhook, or GitHub by polling.";
// Issue #962: what this says comes from the keys in the deployment's `.env` (`readTriggerEditor`), not from what a
// receiver observed, so it says that. REJECTED: "No forge's events reach this deployment yet", a statement about
// deliveries, which Connections may be unable to read at the same moment.
export const FORGE_NONE_HINT = "No forge is configured here. Configure a forge connection, or choose cron.";
/** Where the editor's own read failed, so which forges are configured is not known: never "none". */
export const FORGE_UNREAD_HINT = "Which forges are configured here could not be read. Reload to try again, or choose cron.";
/** A schedule's health and stall cap with no snapshot (issue #962): what the queue publishes was not read, which is not "not published". */
export const SCHEDULE_UNREAD = "not known (the schedule could not be read)";
/** The stall cap where neither a snapshot nor the file views hold it. */
export const STALL_CAP_UNREAD = "a cap that could not be read";
/**
 * A schedule's stall cap: the detail's own, else from whichever of the snapshot and the file views was read (it is a
 * deployment setting, `schedulerStallMax`, which the Triggers page counts the same way), else not read.
 */
const stallCapOf = (v, d) => {
  if (Number.isFinite(d.cron?.stallLimit)) return d.cron.stallLimit;
  const held = v.data?.snapshot ?? v.data?.files ?? null;
  return held === null ? STALL_CAP_UNREAD : (Number.isSafeInteger(held.schedulerStallMax) ? held.schedulerStallMax : 2) + 1;
};
/** The trigger's bundle where neither the snapshot nor the files could say: never "no declared project bundle". */
export const BUNDLE_UNREAD = "not known: the project bundles could not be read";
// Issue #879: said beside the offer where a GitHub trigger added now would be the one that makes the receiver serve
// GitHub, which it does only from its next start (`githubRestart`, read-model.mjs).
export const FORGE_RESTART_NOTE = "A first GitHub trigger takes GitHub webhooks only after a restart: restart the receiver once it is added, since the receiver arms GitHub when it starts.";
const isAgent = (v) => v.role === "agent";
/** One row of what the file says of `run.<k>`, beside the deployment's default where this view can read that. */
function fieldRow(v, t, k) {
  const value = isAgent(v) && t[k] === undefined
    ? AGENT_UNREAD
    // The display holds these lists only where the file names something, so an empty one is names the read dropped: no server's name reaches an agent.
    : isAgent(v) && Array.isArray(t[k]) && t[k].length === 0
      ? `set, and its names are ${AGENT_UNREAD}`
    : ["instructions", "task"].includes(k)
      ? (t[k] ? "set (operator only)" : "not set")
      : ["folder", "skillsDir"].includes(k)
        ? show(shownPath(t[k]))
        : show(k === "kind" ? t.runKind ?? t.forge ?? "local" : t[k]);
  if (k === "locks" && t.lockByRepository) return ["run.repositoryLock", `One lock by repository from ${value}`];
  return [`run.${k}`, isAgent(v) ? value : `${value}; deployment default: ${show(defaults(v)[k])}`];
}
const gateText = triggerWhoMayFire;
/** Who may fire it, where this view can say. Its forge decides that for all but a schedule, and with none to read the rule would read as GitHub's. */
const whoMayFire = (v, t) => (isAgent(v) && t.type !== "cron" ? null : gateText(t));
export function triggerTitle(v) {
  const t = trigger(v);
  // Its own name is the title (issue #1359), with its row, which every other page links it by.
  if (typeof t?.name === "string") return `${t.name} · row ${v.query.index + 1}`;
  return t
    ? `${t.type} ${t.phrase ?? t.id ?? t.action?.join(", ") ?? ""} → ${t.flow ?? t.command ?? (isAgent(v) ? AGENT_UNREAD : "deployment default")}${t.forge ? ` · ${t.forge}` : ""} · row ${v.query.index + 1}`
    : "Trigger unavailable";
}
/** What an automation that is off does and does not (issue #1359), on its own page. */
export const SWITCHED_OFF_TEXT = "Nothing starts this automation until it is switched on. Jobs it queued before go on, and so do their questions, approvals and follow-ups.";
/** A forge's comment automation that is off: a comment goes on with what was begun (the receiver's off-comment.mjs). */
export const COMMENTS_OFF_TEXT = "A comment still reaches a run that takes comments and still answers what pi asked. It starts nothing.";
/** The same of a schedule that is off and installed all the same, which fires on: why is said where its next fire is. */
export const SCHEDULE_STILL_TEXT = "Its schedule is still installed, so a machine whose file has it on can still start a run: see Other kinds. Jobs it queued before go on, and so do their questions, approvals and follow-ups.";

/**
 * An automation's switch and its name (issue #1359), an operator's: off applies at once with its Undo, since it only stops
 * starts, and on and a name are previewed. Held to the entry this page drew (`pageDigest`), as Arm again is.
 */
function switchAndName(v, t) {
  if (!changesOffered(v) || typeof v.data?.triggerGets?.pageDigest !== "string" || !Number.isSafeInteger(v.query?.index)) return null;
  const hidden = [["index", v.query.index, "int"], ["pageDigest", v.data.triggerGets.pageDigest]];
  return html`${t.off === true ? ui.actForm({ action: "trigger-on", hidden, label: "Switch on" }) : ui.actForm({ action: "trigger-off", hidden, label: "Switch off", atOnce: true })}${actForm("trigger-name", {
    hidden,
    fields: field("name", "Name", { value: t.name ?? "", max: 2 * AUTOMATION_NAME_MAX, hint: `What every page and message calls it, at most ${AUTOMATION_NAME_MAX} characters. Empty takes the name away.` }),
    label: "Preview the name",
  })}`;
}

export function triggerOn(v) {
  const t = trigger(v);
  if (!t)
    return card(
      "What starts it",
      html`<p>
        ${fileTrouble(v.data?.snapshot?.triggers, "triggers file", v.data?.snapshot) ?? (v.query?.index < v.data?.snapshot?.triggers?.count ? "The file’s entry at this row is not a usable trigger, so this page has nothing to show or change. Return to Automations." : "This row does not exist. Return to Automations.")}
      </p>`,
    );
  return card(
    "What starts it",
    html`${t.off === true ? html`<p role="status"><b>Switched off.</b> ${t.type === "cron" && detail(v).cron?.next != null ? SCHEDULE_STILL_TEXT : SWITCHED_OFF_TEXT}</p>` : null}${facts([
      ["Kind", t.type],
      ["Phrase or schedule", t.phrase ?? t.pattern ?? (isAgent(v) && t.action === undefined ? AGENT_UNREAD : show(t.action))],
      ["Forge", isAgent(v) ? AGENT_UNREAD : t.forge ?? "local"],
      ["Repository", t.repository ?? "any allowed repository"],
      ...(t.runKind === "local" ? [
        ["Trigger ID", t.id],
        ["Debounce", `${t.debounceSeconds}s quiet; at most one pending follow-up`],
        ...(t.type === "issue" || t.action?.includes("closed")
          ? [["Extra close actors", isAgent(v) ? AGENT_UNREAD : t.closeActors?.join(", ") ?? "none"]]
          : [["Extra review authors", isAgent(v) ? AGENT_UNREAD : t.reviewAuthors?.join(", ") ?? "none"]]),
        ["Command input", "No event text is passed; the command reads the state it needs itself."],
      ] : []),
      [
        "Who may fire it",
        whoMayFire(v, t) ?? AGENT_UNREAD,
      ],
    ])}${t.type === "comment" && t.runKind !== "local" ? t.off === true ? html`<p>${COMMENTS_OFF_TEXT}</p>` : html`<p>Write ${t.phrase ? html`<code>${`${t.phrase} <flow>`}</code>` : "its phrase and a flow"} to choose another flow named by a trigger in this file. Otherwise this trigger's default flow runs.</p>` : null}${switchAndName(v, t)}`,
  );
}
function tLocalEventState(v, d) {
  const t = trigger(v);
  if (t?.runKind !== "local") return null;
  if (d.localEvent?.unreadable || d.localEvent === undefined) return html`<p>Local command state is unavailable; no idle state is inferred.</p>`;
  const state = d.localEvent.status;
  if (!state) return html`<p>No local command generation is pending or active.</p>`;
  return html`${facts([
    ["Current generation", state.current ? html`${runLink(state.current.jobId)}: ${isAgent(v) ? AGENT_UNREAD : state.current.blocked === "queue-job-missing" ? "Queue job missing; reconcile runtime before clearing signal state" : state.current.cancelled ? "cancelled" : state.current.phase}, ${state.current.count} matching events; due ${exactTimeHtml(state.current.dueAt)}` : "none"],
    ["Pending follow-up", state.next ? html`${runLink(state.next.jobId)}: ${state.next.count} matching events; due ${exactTimeHtml(state.next.dueAt)}` : "none"],
  ])}`;
}

export function triggerRuns(v) {
  // Runs are matched by what the row says, so with no row in the snapshot neither "no runs" nor "the queue could not be read" is known, whatever the
  // history and the queue hold: the file failed, or the row is not there. REJECTED: drawing the card's zeroes, which denied a run that exists. A file
  // that does not load still gives the page its row, so that one says it. Valkey down is `othersUnread`, and those words are the card's own below.
  if (!v.data?.triggerDetail && !othersUnread(v)) return trigger(v) ? card("Runs it started", html`<p>This page could not match runs to this row, so it says nothing of them.</p>`) : null;
  const d = detail(v);
  const rows = d.lastRuns ?? [];
  return card(
    "Runs it started",
    html`<p>
        <b
          >${d.historyIncomplete ? "at least " : ""}${d.count24h ??
          "unknown"}</b
        >
        ${d.count24h === 1 ? "run" : "runs"} in the last 24 hours · ${d.historyIncomplete ? "at least " : ""}${moneyHtml(d.cost24hMicros)} metered
        spend${d.costIncomplete
          ? " (metered portion only; some runs have no cost)"
          : ""}.
      </p>${tLocalEventState(v, d)}
      ${table(
        "Last five trigger runs",
        ["Run", "Project", "Outcome", "Reason"],
        rows.map(
          (r) =>
            html`<tr>
              <td>${runLink(r.jobId)}</td>
              <td>${r.project ?? r.target ?? "-"}</td>
              <td>${outcomeWord(r.outcome, recordReason(r)).word ?? r.outcome ?? "-"}</td>
              <td>${recordReason(r) ? reasonWords(recordReason(r)).sentence ?? `No explanation is available for ${recordReason(r)}.` : "No reason was recorded."}</td>
            </tr>`,
        ),
        // A mirror that did not answer (`historyUnread`, issue #988) is a history not read, as with Valkey down: never "no runs".
        (Array.isArray(d.history) || !othersUnread(v)) && d.historyUnread !== true ? "No runs were found in the available history." : TRIGGER_GETS_WORDS.historyUnread,
      )}
      ${trigger(v)?.runKind === "local" ? null : html`<p>
        Jobs in line now:
        ${(d.queued ?? []).map((j) => runLink(j.jobId ?? j.id))}${d.queued
          ?.length
          ? d.queuedIncomplete ? " and there may be more" : null
          : d.queued == null ? "unavailable; the queue could not be read" : d.queuedIncomplete ? "none found, and a job may be missing" : "none in view"}.${queuedFloorText(v, d)}
      </p>`}`,
  );
}
/**
 * The fields of a trigger's `run`, in three groups, and each key has one editor: `CARD_FIELDS` on What its jobs get (`p-trigger-gets`),
 * `EDIT_FIELDS` on the Edit form (`p-trigger-edit`), and `HAND_FIELDS` under Set by a person here (issue #1293: it said "By hand", which
 * sent a person to the file, then "Read only here"; PR 7 gave each but `kind` a person's form, `trigger-run-set`). A new trigger has no card yet, so the add form
 * keeps its flow and its model (`ADD_FIELDS`). `trigger-edit` still takes those keys: `dispatch_trigger_edit` keeps its scope, and only
 * this page's form narrows. REJECTED: leaving them on both forms, where two previews of one key can each pass with the other's words stale.
 */
export const EDIT_FIELDS = Object.freeze([
  "backend",
  "maxTurns",
  "progress",
  "statusComment",
  "steer",
  "recover",
]);
const ADD_FIELDS = Object.freeze(["flow", "backend", "provider", "model", "maxTurns", "progress", "statusComment", "steer", "recover"]);
export const HAND_FIELDS = Object.freeze([
  "secrets",
  "secretFiles",
  "secretBundle",
  "resume",
  "awaitInput",
  "image",
  "waitFor",
  "replicas",
  "skillsDir",
  "instructions",
  "mayMerge",
  // Issue #834: a merge grant, by hand in the reviewed file only, like the merge permission.
  "mergeGrant",
  // Issue #1309 part 3: the follow-ups its runs' pull requests get, by hand in the reviewed file until its own card is drawn.
  "followUp",
  "task",
  "kind",
  "folder",
  "repository",
  "command",
  "portfolio",
  "roadmap", "roadmapDrive",
  "github",
  "secretsProfile",
  "gates",
  "gateTimeout",
  "gateBudgetRaiseUsd",
  // Issue #888: the limits a trigger's jobs run under. By hand, like the job cap: a limit is operator policy.
  "idleTimeoutMinutes",
  "stallTimeoutMinutes",
  "maxMinutes",
  "worker",
  // Issue #918: a grant to reach a device no other job may reach, by hand in the reviewed file only, like the merge permission.
  "privateEndpoints",
  // Auxiliary billing is a reviewed file grant, separate from the card's root-model controls.
  "auxiliaryModels",
  // Issue #1394: the named locks its jobs hold one at a time.
  "locks",
  // Issue #1409: the thinking level its jobs ask pi for; each model runs at the nearest level it has.
  "thinkingLevel",
]);
/** The keys of Set by a person here that the page's own two forms do not hold: the third form's choices. */
const OTHER_PERSON_KEYS = Object.freeze(TRIGGER_RUN_PERSON_KEYS.filter((k) => k !== "image" && k !== "skillsDir"));
/** Why `run.kind` has no form, in words. */
export const KIND_STAYS_TEXT = "Its kind (run.kind) stays as it is: it follows what starts this trigger, and a trigger of another kind is a new trigger. Add that one, then delete this one.";
/**
 * The person's forms for Set by a person here (issue #1293, PR 7, `trigger-run-set`): the job image and the skills folder
 * each in a box of its own, and every other key in one form, its value as JSON. Each carries the digest of the entry the
 * page drew (`pageDigest`, as the merge grant's switch does), so a file changed since is refused at the preview. Drawn for
 * an operator on a console that takes changes, on a row the page read whole; a viewer, an agent and a read-only console
 * see the rows above and no form. Secret references are written here and never drawn back into a box.
 */
function personForms(v, t) {
  const digest = v.data?.triggerGets?.pageDigest;
  if (!changesOffered(v) || typeof digest !== "string" || !Number.isSafeInteger(v.query?.index)) return html`<p class="muted">${KIND_STAYS_TEXT}</p>`;
  const hidden = (key) => [["index", v.query.index, "int"], ["pageDigest", digest], ...(key === null ? [] : [["key", key]])];
  const box = (key, summary, hint) => editor(summary, actForm("trigger-run-set", { hidden: hidden(key), fields: field("value", `run.${key}`, { id: `tr-run-${key}`, value: typeof t[key] === "string" ? t[key] : "", max: 1024, hint }), label: `Preview the ${key === "image" ? "image" : "skills folder"} change` }));
  return html`<p>Each changes after a preview and your Confirm, with an audit row; no tool and no agent can change one. A change that widens what its jobs may do is said on its own line.</p>
      ${box("image", "Change the job image", "What its jobs run, with their credentials inside: a name and tag or a digest. Empty uses each host's own job image.")}
      ${box("skillsDir", "Change the skills folder", "A folder on each host that runs its jobs. Empty uses none.")}
      ${locksBox(v, t, hidden)}
      ${editor("Change another field", actForm("trigger-run-set", { hidden: hidden(null), fields: html`${field("key", "Field", { id: "tr-run-key", options: OTHER_PERSON_KEYS.map((k) => ({ value: k, label: `run.${k}` })) })}${area("value", "Its value, as JSON: a string in quotes, a number, true or false, a list or an object. Empty removes the field.", { type: "json", rows: 3, max: 16384 })}`, label: "Preview the change" }))}
      <p class="muted">${KIND_STAYS_TEXT} A merge grant's mode is switched on its own card. Secret references are written here and never shown back.</p>`;
}
/**
 * Issue #1394: One at a time with, the trigger's named locks (`run.locks`) in a box of their own, names comma or space
 * separated, through `trigger-run-set` like the other keys. Its hint names the locks other triggers of the file already
 * name, so a person picks the same name rather than a near miss. Taking a lock away is said on its own line in the
 * preview: its jobs may then run beside another trigger's.
 */
function locksBox(v, t, hidden) {
  if (t.lockByRepository) return editor("One at a time with", escapedHtml`<p class="muted">Each job takes one lock based on its repository. Edit run.repositoryLock in the triggers file to change the mapping.</p>`);
  const others = [...new Set((v.data?.snapshot?.triggers?.triggers ?? []).filter((row) => row?.index !== t.index).flatMap((row) => (Array.isArray(row?.locks) ? row.locks : [])))].filter((name) => !(t.locks ?? []).includes(name)).sort();
  const named = others.length > 0 ? ` Named by other triggers: ${others.join(", ")}.` : "";
  return editor("One at a time with", actForm("trigger-run-set", { hidden: hidden("locks"), fields: field("value", "Locks", { id: "tr-run-locks", type: "list", value: Array.isArray(t.locks) ? t.locks.join(", ") : "", max: 200, hint: `Up to four lock names, a to z, 0 to 9 and hyphen, comma or space separated. Every job of every trigger that names the same lock runs one at a time, on any host. Empty removes them.${named}` }), label: "Preview the locks change" }));
}
export function triggerRun(v) {
  const t = trigger(v);
  if (!t) return html``;
  const backend = t.backend ?? defaults(v).backend ?? "local";
  const venue = BACKENDS[backend];
  const hostRows = triggerSandboxHosts(t, v.data?.snapshot ?? {});
  // The snapshot's bundles, or with no snapshot the files' own (issue #962). Neither read is not "none declared".
  const bundlesUnread = !v.data?.snapshot && !v.data?.fileBundles;
  const bundles = v.data?.snapshot ? v.data.snapshot.secretBundles : v.data?.fileBundles;
  const bundle = triggerBundleOf(t, bundles);
  const bundleNames = (bundles?.bundles ?? []).map(b=>`${b.project ?? "project"}: ${b.id}`).join(", ");
  return card(
    "What it runs",
    // Each key has one editor, and a view with no card has none of these in a form: so their rows go where the card's would have been, read-only.
    html`${triggerGetsDrawn(v) ? html`<p>${triggerGetsHolds(v)}</p>` : html`<h3>What its jobs get</h3>${facts(CARD_FIELDS.map((k) => fieldRow(v, t, k)))}`}<h3>Edit here</h3>
      ${facts(
        EDIT_FIELDS.filter(
          (k) => (t.type !== "cron" && t.runKind !== "local") || !["statusComment", "recover"].includes(k),
        ).map((k) => fieldRow(v, t, k)),
      )}
      <h3>Set by a person here</h3>
      ${facts(HAND_FIELDS.filter((k) => (k !== "secretFiles" || t.secretFiles > 0) && (k !== "mayMerge" || t.mayMerge === true) && k !== "mergeGrant" && k !== "followUp" && (k !== "worker" || t.worker) && (k !== "privateEndpoints" || Array.isArray(t.privateEndpoints)) && (k !== "locks" || Array.isArray(t.locks)) && (k !== "thinkingLevel" || typeof t.thinkingLevel === "string") && (k !== "auxiliaryModels" || Array.isArray(t.auxiliaryModels))).map((k) => fieldRow(v, t, k)))}
      ${personForms(v, t)}
      <h3>Its runs' sandbox</h3>${t.retainSandbox === false ? facts([["Sandbox", "not kept after a run"]]) : null}
      ${hostRows.length ? facts(hostRows.map((h) => [h.name, `${h.backend ?? "venue not published"}${h.deploymentDefault ? " (that host's deployment default)" : " (trigger override)"}; ${h.blessed === null ? "blessing not published" : h.blessed ? "blessed" : "not blessed"}${h.capabilityUnknown ? "; required profile capabilities not published" : ""}${h.backend && BACKENDS[h.backend] ? `; ${Object.entries(BACKENDS[h.backend].serves).map(([key, value]) => `${key}: ${value === "image" ? "with the image" : value}`).join(", ")}` : ""}`])) : html`<p>No live host blessing facts are available.</p>`}
      <p>These live host declarations show published venue choices; a host that does not bless the selected venue refuses it before spend. ${t.runKind === "local" ? "Only the worker named by run.worker may run this local command. Its source forge supplies a wake-up, not a cloned workspace." : t.type === "cron" && t.repository ? "The schedule's owning host runs this cron trigger: the only host, or the one its run.worker names on a fleet. Its job clones the repository like any forge job." : t.type === "cron" ? "The schedule's owning host runs a cron trigger's local folder; the registry alone does not prove which host has that folder." : isAgent(v) ? null : "Hosts missing its required secret or wait profile are excluded where their capability list is published."}</p>
      ${isAgent(v) && !t.backend
        ? html`<p>The deployment’s default venue is ${AGENT_UNREAD}.</p>`
        : html`<p>
        ${ui.icon("shield")}
        <a href="${ui.pageHref(v.pages, "venue", { name: backend })}"
          >${backend}</a
        >${t.backend ? " (trigger override)" : " (deployment default)"}.
      </p>
      ${facts(
        Object.entries(venue?.serves ?? {}).map(([k, value]) => [
          k,
          value === "image" ? "with the image" : value,
        ]),
      )}
      <p>
        ${t.retainSandbox === false
          ? "This trigger's runs keep no workspace, on any outcome, so there is none to reopen: run.retainSandbox is false, which a person changes under Set by a person here."
          : html`${venue?.serves?.sandboxShell === "yes"
          ? "Reopen a retained workspace with pi-dispatch sandbox <job id>."
          : "This venue has no sandbox shell for reopening a workspace."}
        Workspaces are kept for ${detail(v).sandbox?.retentionHours ?? 24} hours; 0
        keeps none.`}
      </p>`}
      ${v.role === "operator" && t.runKind !== "local" ? html`<p><a class="link" href="${`/runs/sandboxes?${new URLSearchParams({ index: String(v.query.index) })}`}">Prepare a sandbox as this trigger</a></p>` : null}
      ${backend.startsWith("openshell")
        ? html`<p>
            OpenShell ${backend === "openshell-bind" ? "bind" : "copy"} mode.
            Current egress rule hosts in this deployment: ${opts(v).egressProblem ?? (Array.isArray(opts(v).egressHosts) ? opts(v).egressHosts.join(", ") || "none in these base policy sources" : "not published")}.
            Other hosts read their own deployment's rules; credentials and project-bundle endpoints can further qualify a run's policy.
          </p>`
        : null}
      <p>
        ${t.runKind === "local" ? "Local commands sharing this canonical folder run one at a time, including schedules. A burst while active leaves at most one pending follow-up." : t.once
          ? "A one-shot never races."
          : `${t.replicas ?? 1} independent sandbox(s) race each event, on separate branches and, for development flows, separate pull requests.`}
        ${isAgent(v) ? null : html`Secret profile: ${t.secretsProfile ?? "none"}. Bundle:
        ${t.secretBundle === false
          ? "opted out"
          : bundlesUnread ? BUNDLE_UNREAD : (bundle?.id ?? (bundleNames ? `By event project: ${bundleNames}` : "no declared project bundle"))}.`}
      </p>`,
  );
}
export function editFields(v, t = {}, group = null) {
  return html`${(group === null ? EDIT_FIELDS : ADD_FIELDS).filter(
    (k) => ((t.type !== "cron" && t.runKind !== "local") || !["statusComment", "recover"].includes(k)) && (group === null || (group === "options" ? ["progress","statusComment","steer","recover"].includes(k) : !["progress","statusComment","steer","recover"].includes(k))),
  ).map((k) =>
    field(k, k === "backend" ? "Venue (run.backend)" : ({ progress: "Report phases (run.progress)", statusComment: "Status comment (run.statusComment)", steer: "Take messages (run.steer)", recover: "Recover (run.recover)" }[k] ?? `run.${k}`), {
      value: t[k] ?? "",
      required: k === "flow",
      type:
        k === "maxTurns"
          ? "turns"
          : ["progress", "statusComment", "steer", "recover"].includes(k)
            ? "json"
            : null,
      options: ["progress", "statusComment", "steer", "recover"].includes(k)
        ? [
            {
              value: "",
              label: t.type ? `Keep current (${show(t[k])})` : `Deployment default (${show(defaults(v)[k])})`,
            },
            "true",
            "false",
          ]
        : k === "backend"
          ? [
              {
                value: "",
                label: t.type ? `Keep current (${t.backend ?? "deployment default"})` : `Deployment default (${defaults(v).backend ?? "local"})`,
              },
              ...(opts(v).backends ?? []).map((b) =>
                typeof b === "string" ? b : { value: b.name, label: `${b.name}: live transcript ${b.serves?.liveTranscript ?? "no"}, steering ${b.serves?.steering ?? "no"}, recovery ${b.serves?.recovery ?? "no"}, sandbox shell ${b.serves?.sandboxShell ?? "no"}` },
              ),
            ]
          : null,
      hint: k === "flow" ? "Required: name the skill to run; its location is explained below." : t.type ? `Blank keeps the current value (${show(t[k])}); deployment default: ${show(defaults(v)[k])}.` : `Blank uses ${show(defaults(v)[k])}. ${{ progress: "Needs progress publishing and a capable image.", statusComment: "Needs forge access; unavailable for cron.", steer: "Needs a venue and image that support steering.", recover: "Needs recovery support, a safe workspace and a replayable event; unavailable for cron." }[k] ?? ""}`,
    }),
  )}`;
}
export function triggerEdit(v) {
  const t = trigger(v);
  // A page that could not read the deployment offers no change (issue #988): said here, once, in place of the form.
  if (canAct(v) && !changesOffered(v)) return card("Edit", html`<p class="muted">${noChangeText(v)}</p>`);
  return !t || !canAct(v)
    ? html``
    : card(
        "Edit",
        html`<p class="muted">${TRIGGER_GETS_WORDS.reloadDrops}</p>${actForm("trigger-edit", {
          hidden: [["index", v.query.index, "int"]],
          fields: editFields(v, t),
          label: `Preview edit of row ${v.query.index + 1}`,
        })}`,
      );
}
export function triggerTrust(v) {
  const t = trigger(v);
  if (!t) return null;
  return card(
    "Trust model",
    html`<p>
        ${whoMayFire(v, t)} ${t.runKind === "local" ? "Each authenticated, admitted forge event wakes the reviewed command on its named worker. The command receives no event text or actor identity. Each local listener matches independently; a comment cannot replace its command or arguments. Applicable local quiet hours, image and spend caps still gate execution." : html`Each forge delivery is checked against its configured authentication, bot-loop guard, sender permissions and duplicate protection, then applicable quiet hours, image, repository protection and spend caps. Cron starts from the deployment schedule instead of a webhook. A comment may select another flow; only one
        comment trigger per forge may be declared.`}
      </p>
      <p>
        ${t.runKind === "local" ? "The command runs inside the existing container boundary against its configured local folder." : "Keeping a session continues its retained conversation on the same issue."}
        ${t.mayMerge === true ? "This trigger permits merging through the forge’s checks and approvals when its flow or operator instructions ask for it." : "Nothing merges by itself."}
      </p>
      ${isAgent(v) ? html`<p>Whether it has instructions is ${AGENT_UNREAD}.</p>` : t.instructions
        ? v.role === "operator"
          ? html`<h3>Instructions</h3>
              <blockquote>
                <pre>
${v.data?.snapshot?.triggerInstructions?.[v.query.index] ?? v.data?.fileTexts?.instructions?.[v.query.index] ??
                  "Instructions could not be read. Reload to try again."}</pre
                >
              </blockquote>`
          : html`<p>
              This trigger has instructions. Their text is available to an
              operator only.
            </p>`
        : html`<p>No instructions are set.</p>`}${t.task &&
      v.role === "operator"
        ? html`<h3>Task</h3>
            <pre>
${v.data?.snapshot?.triggerTasks?.[v.query.index] ?? v.data?.fileTexts?.tasks?.[v.query.index] ??
              "Task could not be read."}</pre
            >`
        : null}`,
  );
}
/**
 * The stop every worker reads (issue #1228), on the grant's card: a banner while it holds, with Resume merging for an
 * operator (a person's action; an agent token is refused it), and Stop all merging otherwise, which an operator or an
 * agent may take. A stop Valkey did not answer is said as not known, never as merging.
 */
function mergeStopHtml(v) {
  const s = v.data?.mergeGateStop;
  if (s === undefined || s === null) return null;
  const act = canAct(v) && changesOffered(v);
  if (s.unreadable) return html`<p class="muted">Whether merging is stopped is not known: Valkey did not answer. Reload to try again.</p>`;
  if (s.row) {
    return html`${ui.banner({ status: "attention", sm: true, icon: "pause", title: "All merging is stopped, on every worker", body: html`Stopped by ${s.row.by}${Number.isFinite(s.row.at) ? html` at ${exactTimeHtml(s.row.at)}` : ""}. The gate merges nothing and asks for no review until a person resumes it.` })}${act ? ui.actForm({ action: "merge-gate-resume", hidden: [], label: "Resume merging", kind: ["sm"] }) : null}`;
  }
  return act ? ui.actForm({ action: "merge-gate-stop", hidden: [], label: "Stop all merging", kind: ["sm", "ghost"] }) : null;
}

/** The grant's mode as the trigger page says it (issue #834). */
const GRANT_MODE_WORDS = Object.freeze({ shadow: "Shadow: the gate records what it would do, and a person still merges", merge: "Merge: the gate merges with the merge identity once every condition holds" });

/**
 * A trigger's merge grant (issue #834, `REQ-DELEGATED-MERGE`): what it allows, the floor no grant overrides, and the gate's
 * decisions on this trigger's runs with how often a person agreed. Written by hand in the reviewed file; no tool can write
 * it. An operator switches its mode here (`merge-grant-on`, `merge-grant-shadow`, merge-grant-mode.mjs), a person's
 * action a viewer never sees. Nothing at all for a trigger with no grant.
 */
export function triggerMergeGrant(v) {
  const t = trigger(v);
  const g = t?.mergeGrant;
  if (!g) return null;
  const journal = v.data?.mergeGateJournal;
  const c = journal?.counts;
  const decided = c ? c.wouldMerge + (c.merged ?? 0) + c.left : 0;
  return card(
    "Merge grant",
    html`${ui.facts([
        ["Mode", GRANT_MODE_WORDS[g.mode] ?? g.mode],
        ["Runs it covers", g.from.join(", ")],
        ["Paths", g.paths.join(", ")],
        ["Limits", `${g.maxFiles} files, ${g.maxLines} lines`],
        ["Manifests and lockfiles", g.allowManifests ? "Allowed by this grant" : "On the floor"],
        ["Merge method", g.method ?? "The repository's default"],
        ["Waits for checks", `Up to ${g.checksWaitMinutes} minutes`],
        ["A second agent's review", g.review ? `Flow ${g.review.flow}, read only, on the head commit${g.review.maxCostUsd ? `, up to $${g.review.maxCostUsd}` : ""}` : "None in this grant"],
      ], { cols: 1 })}
      <h3>Never merged, whatever the paths say</h3>
      <ul class="plain">${MERGE_FLOOR_LINES.map((line) => html`<li>${line}</li>`)}${g.allowManifests ? null : html`<li>Manifests and lockfiles</li>`}</ul>
      <h3>Its decisions</h3>
      ${journal === undefined || journal === null ? html`<p>No run of this trigger has been through the gate yet.</p>`
        : journal.unread ? html`<p>Valkey could not be read, so the gate's decisions are not known. Reload to try again.</p>`
        : decided === 0 && c.waiting === 0 ? html`<p>No run of this trigger has been through the gate yet.</p>`
        : facts([
            ...(g.mode === "merge" || (c.merged ?? 0) > 0 ? [["Merged", String(c.merged ?? 0)]] : []),
            ["Would merge", String(c.wouldMerge)],
            ["Left for a person", String(c.left)],
            ["Waiting for checks", String(c.waiting)],
            ["A person agreed", String(c.agreed)],
            ["A person disagreed", String(c.disagreed)],
            ["No verdict yet", String(c.pending)],
          ])}${mergeStopHtml(v)}${canAct(v) && changesOffered(v) && Number.isSafeInteger(v.query?.index) && typeof v.data?.triggerGets?.pageDigest === "string"
        ? g.mode === "merge"
          ? ui.actForm({ action: "merge-grant-shadow", hidden: [["index", v.query.index, "int"], ["pageDigest", v.data.triggerGets.pageDigest]], label: "Back to shadow", kind: ["sm"] })
          : ui.actForm({ action: "merge-grant-on", hidden: [["index", v.query.index, "int"], ["pageDigest", v.data.triggerGets.pageDigest]], label: "Turn shadow off", kind: ["sm", "danger"] })
        : null}`,
  );
}

/**
 * Whether this cron trigger's schedule is missing from a list that was read in part (issue #986,
 * `schedulersReadInPart`): a host queue's schedules were not read, or a host's own queue was not asked, so a schedule
 * that is not in the list may be registered all the same. Its next fire is then "not known", where the page said the
 * schedule was not published, which nobody read.
 */
const schedulePartUnread = (v, d) => d.cron?.next == null && schedulesShort(v.data?.snapshot);
const SCHEDULE_PART_UNREAD = "not known (not every queue's schedules could be read, so this one may be registered)";
export function triggerKinds(v) {
  const t = trigger(v);
  if (!t) return null;
  const d = detail(v);
  return card(
    "Other kinds",
    html`${t.type === "cron" && t.off === true && d.cron?.next == null
      ? html`<p>Switched off, so Fire now refuses it. Its schedule: ${!v.data?.snapshot ? SCHEDULE_UNREAD : schedulePartUnread(v, d) ? SCHEDULE_PART_UNREAD : "not installed"}.</p>`
      : t.type === "cron"
      ? html`<p>
            ${t.off === true ? `${scheduleOffInstalledText(v.data?.snapshot?.hostBudgets)} ` : null}Next fire: ${schedulePartUnread(v, d) ? "not known" : exactTimeHtml(d.cron?.next ?? t.next)}. Health:
            ${d.cron?.next == null ? (v.data?.snapshot ? (schedulePartUnread(v, d) ? SCHEDULE_PART_UNREAD : "not known (schedule not published)") : SCHEDULE_UNREAD) : d.cron.overdueMs > 0 ? "overdue" : "on time"}; stalls
            ${t.stalls ?? d.cron?.stalls ?? "not known"} of ${stallCapOf(v, d)}.
          </p>
          ${changesOffered(v)
            ? v.data?.triggerFireCheck?.refusal
              ? html`<p>${v.data.triggerFireCheck.refusal}</p>`
              : v.data?.triggerFireCheck?.plan
                ? html`<p>
                      ${v.data.triggerFireCheck.plan.summary ?? "Fire this schedule once."}
                      Paid: ${reserveText(v.data.triggerFireCheck.plan.reserve)}
                    </p>
                    ${actForm("trigger-fire", {
                      hidden: [["index", v.query.index, "int"]],
                      // Issue #1126: optional; left empty, the trigger fires now, as before.
                      fields: field("after", "Run after (optional)", { placeholder: "2026-12-01 or 2026-12-01T08:00Z", max: 64, hint: "Holds this run until then (a bare date is 00:00 UTC). At that moment the worker reads the trigger again. Empty fires now." }),
                      label: "Fire now",
                    })}`
                : html`<p>${v.data?.triggerFireCheck?.unreachable ? "Fire now could not be checked: the deployment's queue did not answer. Reload the page to check again." : "Fire now cannot be checked here."}</p>`
            : null}`
      : html`<p>
          ${t.once
            ? t.disarmed
              ? `Spent by ${t.disarmed.jobId ?? "a run"}: it matches nothing until a person arms it again, and keeps its row.`
              : "One-shot armed."
            : "This trigger is not a schedule or a one-shot."}
        </p>${t.once && t.disarmed && changesOffered(v) && typeof v.data?.triggerGets?.pageDigest === "string" && Number.isSafeInteger(v.query?.index)
          ? actForm("trigger-arm", { hidden: [["index", v.query.index, "int"], ["pageDigest", v.data.triggerGets.pageDigest]], label: "Arm again" })
          : null}`}`,
  );
}
/**
 * How many jobs in line this trigger's change would refuse (issue #1073). Over a queue check that was incomplete and saw
 * none, the count is not known, where it said "At least 0 jobs"; a count agrees with its noun; and why the check was
 * incomplete is said once, under "Jobs in line now", where it was said there and again here.
 */
export const SKEW_UNKNOWN_TEXT = "Whether a job in line would be refused now is not known: the queue check was incomplete.";
function skewText(d) {
  const n = d.skewed?.length ?? 0;
  const jobs = `${n} ${n === 1 ? "job" : "jobs"} in view would be refused now.`;
  if (d.skewIncomplete !== true) return jobs;
  return n === 0 ? SKEW_UNKNOWN_TEXT : `At least ${jobs} The queue check was incomplete.`;
}
/**
 * What a change does to the questions a trigger that asks in fresh mode asked (issue #1140): the question check holds each
 * to the trigger's event type, forge, flow and ask mode, and to what started the run that asked (`askerEntryOf`), at its next check for an open one and at
 * the pickup of the run an answer queued.
 */
export const QUESTION_RECHECK_TEXT = "A question this trigger asked is withdrawn at its next check, and the run its answer queued is refused, once this trigger's event, forge, flow or ask mode changes, or the label or phrase that started the run is taken off it.";
/**
 * What a change does to a gated trigger's approvals (issue #1141): the approval check holds a queued job and a parked
 * request to the trigger's gates, their deadline and raise, and its job cap (`approvalConfigDigest`).
 */
export const APPROVAL_RECHECK_TEXT = "A change to this trigger's gates, their deadline or raise, or its job cap refuses its queued jobs, and cancels each parked approval when it is answered or reaches its deadline.";
export function triggerChange(v) {
  const t = trigger(v);
  return card(
    "Before you change it",
    html`<p>
        ${t?.runKind === "local" ? "Each queued generation is bound to this reviewed trigger definition. Changing or deleting it retires the old generation before another container starts. Running commands finish; later events use the new definition." : t?.mayMerge === true ? "A queued job with merge permission runs only while its reviewed trigger remains unchanged. A job queued without it does not gain permission from a later edit." : html`A job already in line keeps what it was queued with and runs without a
        change here, unless this trigger has gained a narrowing field the job
        lacks, such as a list of models, a cap or a server: then it is refused.`}
        Random jobs recheck this trigger's current pool and allowed-model list before starting.
        A changed pool or a candidate no longer allowed refuses the old queued policy.${t?.awaitInput === true && t?.resume !== true ? ` ${QUESTION_RECHECK_TEXT}` : ""}${Array.isArray(t?.gates) ? ` ${APPROVAL_RECHECK_TEXT}` : ""}
        Adding or deleting a row renumbers the rows after it.
      </p>
      <p>
        ${t?.runKind === "local" ? "Current and pending generation state is shown in Runs it started." : !t || detail(v).skewed == null
          ? (detail(v).skewReason ??
            "Jobs that would be refused cannot be checked here.")
          : skewText(detail(v))}
      </p>
      <p>${othersUnread(v) ? TRIGGER_GETS_WORDS.othersUnread : fileTrouble(v.data?.snapshot?.triggers, "triggers file", v.data?.snapshot) ?? fileRefused(v.data?.snapshot?.triggers, "triggers file", v.data?.snapshot) ?? (t ? "This console loads the triggers file." : null)}</p>
      ${(detail(v).skewed ?? []).map(job => html`<p>${runLink(job.jobId)} ${refusedJobWords(job)}</p>`)}
      ${t && changesOffered(v)
        ? actForm("trigger-delete", {
            hidden: [["index", v.query.index, "int"]],
            label: `Delete row ${v.query.index + 1}`,
          })
        : null}`,
  );
}
export function triggerAdd(v) {
  if (v.readOnly)
    return card(
      "Add a trigger",
      html`<p>Forms are off on this read-only console.</p>`,
    );
  // A page that could not read the deployment offers no change (issue #988): the form's choices (the forges, the
  // projects, the hosts' venues) are the snapshot's.
  if (!changesOffered(v)) return card("Add a trigger", html`<p class="muted">${noChangeText(v)}</p>`);
  const recipe = TRIGGER_RECIPES[v.query?.recipe] ?? null;
  const prefill = recipe?.fields ?? {};
  const forges = opts(v).forges ?? [];
  const missingForge = Boolean(prefill.forge && !forges.includes(prefill.forge));
  const kinds = ["cron", "label", "comment", "pull_request", "issue"];
  const starts = html`${field("kind", "Kind", {
    options: kinds,
    value: prefill.kind ?? "label",
  })}${kinds.map(
    (kind) =>
      html`<fieldset data-trigger-kind="${kind}">
        <legend>${kind}</legend>
        ${kind === "cron"
          ? html`${field("id", "Scheduler id", { value: prefill.id ?? "" })}${field(
              "pattern",
              "Cron pattern (5 or 6 fields)", { value: prefill.pattern ?? "" },
            )}${field("folder", "Local repository folder", { required: prefill.kind === "cron", hint: prefill.kind === "cron" ? "Choose the existing local repository folder. No sample path is saved for you." : null })}${area(
              "task",
              "Task", { required: prefill.kind === "cron", hint: null },
            )}`
          : html`${field("forge", "Forge", {
              options: missingForge ? [{ value: "", label: "Choose a configured forge" }, ...forges] : forges, value: missingForge ? "" : prefill.forge ?? "", required: true, hint: opts(v).forgeProblem ?? (opts(v).forges?.length ? `${FORGE_OFFER_HINT}${opts(v).githubRestart === true ? ` ${FORGE_RESTART_NOTE}` : ""}` : Array.isArray(opts(v).forges) ? FORGE_NONE_HINT : FORGE_UNREAD_HINT),
            })}${["label", "comment"].includes(kind)
              ? field("repository", "Repository (optional)")
              : null}${kind === "comment"
              ? field("phrase", "Comment phrase", { value: prefill.phrase ?? "" })
              : null}${["label", "pull_request"].includes(kind)
              ? field("labels", "Labels (required for labeled)", {
                  type: "list", value: prefill.labels ?? "",
                })
              : null}${["pull_request", "issue"].includes(kind)
              ? html`${field("action", "Actions (forge words)", {
                  type: "list",
                  options: kind === "issue" ? ["closed"] : [...PR_ACTIONS.github],
                  hint: "Submitted reviews fire on every verdict unless reviewState narrows them.",
                })}${kind === "pull_request"
                  ? field("reviewState", "Review states", { type: "list" })
                  : null}${field("number", "Issue or pull request number", {
                  type: "int",
                })}${field("once", "One-shot", {
                  type: "json",
                  options: ["false", "true"],
                })}`
              : null}`}
      </fieldset>`,
  )}`;
  return card(
    "Add a trigger",
    html`${recipe ? html`<p class="su-small">Recipe: <b>${recipe.title}</b>. Change any field before the preview.${missingForge ? " This recipe needs GitHub, by webhook or by polling; configure it in Connections or choose a different configured forge." : null}${prefill.kind === "cron" ? " Add the existing folder; the schedule is 02:00 in the deployment’s configured timezone (UTC by default)." : null}</p>` : null}<p>
        Preview the added lines, then confirm with a person's single-use
        five-minute ticket.
      </p>
      ${actForm("trigger-add", {
        structured: "trigger",
        fields: html`<h3>1. What starts it</h3>
          ${starts}
          <h3>2. What it runs</h3>
          ${editFields(v, { flow: prefill.flow ?? "" }, "run")}
          <p>
            The flow's skill must live in the repository's .pi/skills or
            .agents/skills, or an available deployment skill tier. Suggestions:
            ${(opts(v).flows ?? [])
              .map((f) => (typeof f === "string" ? f : `${f.name} (${f.tier})`))
              .join(", ") || "none found"}.
          </p>
          <h3>Venue capabilities</h3>${facts((opts(v).backends ?? []).map(b => [typeof b === "string" ? b : b.name, Object.entries((typeof b === "string" ? BACKENDS[b]?.serves : b.serves) ?? {}).map(([k,value])=>`${k}: ${value === "image" ? "with the image" : value}`).join("; ")]))}
          <h3>3. Run options</h3><div class="config-options">${editFields(v, {}, "options")}</div>
          <p>
            run.progress reports phases; run.statusComment needs forge access;
            run.steer needs steering support; run.recover needs recovery
            support. Cron cannot set statusComment or recover to true.
          </p>
          <h3>4. Set on its page</h3>
          <p>
            Adding a trigger never sets the job cap, allowed models, MCP servers, session, image, secrets, waits or replicas; new adds opt out of project secret bundles (run.secretBundle: false). Once it exists, a person changes its job cap, allowed models and MCP servers on its page, and the rest, the bundle opt-out included, under Set by a person here on the same page.
          </p>`,
        label: "Preview the add",
      })}
      <details>
        <summary>Or paste the add tool's fields as JSON</summary>
        ${actForm("trigger-add", {
          fields: area("trigger", "Add tool fields (JSON)", {
            type: "json",
            required: true,
          }),
          label: "Preview the JSON add",
        })}
      </details>`,
  );
}
export function triggerKindHelp() { return card(
    "The five kinds",
    html`<p>
      Cron runs a task in a local repository on a schedule. Label starts on an
      issue label, never a pull request. Comment matches a phrase, with one per
      forge. Pull request matches forge actions and reviews. Issue matches
      closing; a one-shot also names its number.
    </p>`,
  );
}

export function triggerForgeWords() { return card(
    "Pull request words per forge",
    facts(
      Object.entries(PR_ACTIONS).map(([forge, words]) => [
        forge,
        [...words].join(", "),
      ]),
    ),
  );
}

export function triggerRefusalExamples() {
  const shared = { paths: { triggersPath: "triggers.json" }, env: { PI_BACKENDS: "local" }, tool: "this form", surface: "console" };
  return [
    { field: "maxTurns", params: { kind: "label", flow: "triage", labels: ["pi"], maxTurns: 0 } },
    { field: "statusComment", params: { kind: "cron", id: "nightly", pattern: "0 3 * * *", folder: "repository", task: "Review", flow: "triage", statusComment: true } },
    { field: "backend", params: { kind: "label", flow: "triage", labels: ["pi"], backend: "openshell" } },
    { field: "maxCostUsd", params: { kind: "label", flow: "triage", labels: ["pi"], maxCostUsd: "1" } },
  ].map(({field,params}) => ({field, sentence: planTriggerAdd({ ...shared, params }).refusal}));
}
export function triggerRefusals() {
  return card("Refusals",html`<p>Each field below shows the shared planner's own refusal.</p>${triggerRefusalExamples().map(({field,sentence}) => html`<p><b>${field}</b>: ${refusalLine(sentence)}</p>`)}`);
}
