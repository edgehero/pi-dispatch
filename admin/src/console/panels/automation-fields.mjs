/**
 * Who and what an automation trusts, on its Edit tab (issue #1710): the checks on every delivery before anything is spent, its session and
 * its number; and its instructions and a schedule's task, quoted, an operator's (`quoted`).
 */
import { OWN_START_TYPES } from "@edgehero/pi-dispatch/triggers";
import { FORGE_JOB_RETENTION_DAYS } from "@edgehero/pi-dispatch/retention";
import { triggerWhoMayFire } from "../../trigger-policy.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { foldHtml } from "../needs-you.mjs";
import { count } from "./common.mjs";

/**
 * How long a worker keeps a run's session by default, so a follow-up or the next run on its item can go on in it: the worker's
 * own default (`sessionsTtlDays`, worker/src/config.mjs), held to it by a test.
 */
export const AUTOMATION_SESSION_DAYS = 14;
const SESSION_DAYS = AUTOMATION_SESSION_DAYS;

export const AUTOMATION_FIELDS_WORDS = Object.freeze({
  checks: "The checks on every delivery",
  session: "Its session and its number",
});

/** A quoted text of its entry, an operator's, read once by the page's load. */
export function quoted(view, which) {
  const index = view?.query?.index;
  const from = which === "instructions" ? view?.data?.snapshot?.triggerInstructions ?? view?.data?.fileTexts?.instructions : view?.data?.snapshot?.triggerTasks ?? view?.data?.fileTexts?.tasks;
  const text = from && Object.hasOwn(from, index) ? from[index] : null;
  return typeof text === "string" ? text : null;
}

/** A field of its entry as the file writes it, for its form on an operator's Edit tab; null where the entry holds none or was not read. */
export const entryJson = (view, key) => { const text = view?.data?.triggerEntryJson?.[key]; return typeof text === "string" ? text : null; };

/** One line of a list of checks: its icon, its name and what it means. */
const check = (icon, b, small) => html`<li>${ui.icon(icon, { size: "sm" })}<span><b>${b}</b><small>${small}</small></span></li>`;

/**
 * Who and what it trusts, for its line on the Edit tab: the checks on every delivery, each before
 * anything is spent, and its session and its number. A schedule starts from the deployment's own clock, and a command its forge
 * event wakes receives no event text: each says so in place of a forge's checks.
 */
export function automationTrust(view) {
  const t = view?.data?.triggerDetail?.trigger ?? view?.data?.triggerGets?.trigger ?? null;
  if (t === null) return null;
  const W = AUTOMATION_FIELDS_WORDS;
  const row = Number.isSafeInteger(view?.query?.index) ? view.query.index + 1 : null;
  const who = view.role === "agent" && !OWN_START_TYPES.includes(t.type) ? null : triggerWhoMayFire(t);
  const cron = t.type === "cron";
  const main = t.type === "after_merge";
  const local = t.runKind === "local";
  const checks = main
    ? [
        check("git", "After a merge", "the worker looks at the default branch itself, once a minute, with no event from outside"),
        check("folder", "Of the files it names", "a merge of other files asks for nothing"),
        ...(t.main?.proof === "checks" ? [check("done", "On the repository's own checks", "nothing runs, and it reads what the forge says of the newest commit")] : [
          check("key", "With a token that only reads", "it opens nothing and pushes nothing, and no grant merges for it"),
          check("chain", "Within the caps", "the rows of What applies, money last"),
        ]),
      ]
    : cron
    ? [
        check("clock", "On its schedule", "the deployment's own clock starts it, with no event from outside"),
        check("clock", "In its hours", "a quiet window holds it, and drops nothing"),
        ...(typeof t.repository === "string" ? [check("git", "On a protected branch", "the default branch needs a review and takes no force push, read before any clone")] : []),
        check("chain", "Within the caps", "the rows of What applies, money last"),
      ]
    : [
        check("key", "Signed", "the webhook's signature, over the body it received, or the poller's own read"),
        check("refused", "Not its own echo", "a label or comment by pi's own account starts nothing"),
        check("shield", "From someone who may", who ?? "the forge's own rule, which an agent's read does not hold"),
        check("layers", "Once", `the same delivery again within ${FORGE_JOB_RETENTION_DAYS} days starts nothing`),
        check("clock", "In its hours", "a quiet window holds it, and drops nothing"),
        ...(local ? [check("terminal", "A command, not a session", "its command receives no event text and no actor; it reads what it needs itself")] : [check("git", "On a protected branch", "the default branch needs a review and takes no force push, read before any clone")]),
        check("spend", "Within the caps", "the rows of What applies, money last"),
      ];
  const session = [
    ...(cron || local ? [] : [t.resume === true ? check("comment", "It keeps its session", `the next run on the same issue goes on where the last one stopped, within ${SESSION_DAYS} days by default: each machine keeps a session that long`) : check("comment", "It keeps no session", "each run starts afresh")]),
    check("pr", t.mayMerge === true ? "It may merge" : "Nothing merges by itself", t.mayMerge === true ? "its agent may land its own change through the forge's checks and approvals when its flow or instructions ask for it; a job queued before this was set does not gain it" : "a merge grant or a person merges, on the Merging tab"),
    ...(row === null ? [] : [check("runs", `It is row ${row} of the triggers file`, "a row added above it, or one deleted there, gives it another number and another address")]),
  ];
  const sub = cron ? "its schedule starts it" : main ? "the worker starts it, after a merge" : "only people the forge lets start it";
  return { sub, body: html`${foldHtml(W.checks, html`<ul class="wf-next">${checks}</ul>`, { sub: `${count(checks.length)} checks` })}${foldHtml(W.session, html`<ul class="wf-next">${session}</ul>`, { sub: row === null ? null : `row ${row}` })}` };
}
