/**
 * A task that waits for its plan to have room, or for somebody to sign in (issues #1734 and #1792, REQ-LOGIN-WAIT-IS-SAID, the WorkTaskCalm card's
 * `p-wkc-plan` and `p-wkc-out`): until when in one sentence, what a person can do, and what waiting costs behind the "?". Its line of steps draws it.
 * The way to go on now is another model that a key pays, for this task alone (`other-model.mjs`). PURE, over the row the worker wrote of the wait and
 * `explainWait`'s words of it.
 *
 * A VIEWER reads the same, with no button.
 */
import { signInStands } from "../../sign-in-view.mjs";
import { subscriptionAuthView } from "../../subscription-auth-view.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import { creditNeedsPerson } from "@edgehero/pi-dispatch/plan-credit";
import * as ui from "../kit.mjs";
import { OTHER_MODEL_ACTION, OTHER_MODEL_WHYS, otherModelsFor } from "../../other-model.mjs";
import { loginMachine, partsHtml } from "../wait-words.mjs";
import { canAct, clockHtml, count } from "./common.mjs";
import { list, operatorOf } from "./fleet-parts.mjs";
import { loginsOf } from "./logins.mjs";
import { creditSaidHtml } from "./plan-credit-parts.mjs";
import { familyFull } from "./plan-use.mjs";

const PLAN_WHYS = Object.freeze(["subscription-quota", "subscription-reserve"]);
/** What every wait costs, the first words behind its "?". */
export const WAIT_COSTS = "It costs nothing, and keeps its place in line.";

const SIGN_IN_DOCS = "docs/subscription-auth.md#signing-in-from-the-browser";

/** Issue #1751: the buttons that help where the plan's credit can't carry this job, from what the wait says a person can do (`creditHelp`, wait-words.mjs). */
const CREDIT_PARTS = Object.freeze(["p-waec-spend", "p-wlgc-credit"]);
const creditHelps = (view, ex) => (operatorOf(view) ? list(ex.levers).filter((l) => l?.kind === "page" && CREDIT_PARTS.includes(l.anchor)) : []);
/** The family of models whose limit alone is full on the row's login, or null: then the login itself is not full. */
function familyOf(view, row) {
  const at = loginMachine(row), login = loginsOf(view).logins.find((l) => l.id === row.connection && (at === null || l.host === null || l.host === at));
  return login === undefined ? null : familyFull(login, view.now);
}

/** How many other jobs wait for the same login, by its id on its machine: `whys` for which of its reasons. */
const othersWait = (view, row, whys = OTHER_MODEL_WHYS) => list(view.data?.snapshot?.waiting?.rows).filter((other) => other?.jobId !== row.jobId && other?.connection === row.connection && other.host === row.host && whys.includes(other.why)).length;

/** Start it on another model, null for who may not and where no model that ran here fits. With more than one, its preview has the list to pick from. */
function otherModel(view, row, kind) {
  if (!canAct(view) || row.payer === "credit") return null;
  const s = view.data?.snapshot;
  const trigger = Number.isSafeInteger(row.trigger) ? list(s?.triggers?.triggers).find((t) => t?.index === row.trigger) ?? null : null;
  const offers = otherModelsFor({ runs: [...list(s?.runsDay?.runs), ...list(s?.runs)], trigger, auth: s?.subscriptionAuth, hosts: s?.queue?.fleetDegraded ? null : s?.hostBudgets });
  if (offers.length === 0) return null;
  return ui.actForm({ action: OTHER_MODEL_ACTION, hidden: [["jobId", row.jobId], ["model", offers[0]], ...(offers.length === 1 ? [] : [["others", offers.join(",")]])], label: "Start it on another model", kind, icon: "play" });
}

/** Since when the row's login is signed out, or null where its machine did not say. */
function outSince(view, row) {
  const login = subscriptionAuthView(view.data?.snapshot?.subscriptionAuth, { now: view.now }).connections.find((c) => c.id === row.connection && (c.ownerHost ?? row.host) === row.host);
  return login === undefined ? null : signInStands(login, view.now)?.since ?? null;
}

const forSignIn = ({ row, ex }) => row.why === "login-signed-out" || ex.needsPerson === "subscription-sign-in";
/** Whether a task's wait is one this panel tells: then the steps under it say it in a line, without its reasons and its button again. */
export function waitsForLogin(wait) {
  const { row, ex } = wait ?? {};
  return row !== null && row !== undefined && ex !== null && ex !== undefined && row.known === true && typeof row.goneHost !== "string" && (forSignIn(wait) || PLAN_WHYS.includes(row.why));
}

/**
 * A waiting task's wait as its steps say it, `{ step, sub, say, text, acts, help }`, or null where it waits for something else. `wait` is `waitLine`'s
 * `{ row, ex }`, `drop` the task's own Take it out of line, or null. `step` is null where it goes on by itself within minutes.
 */
export function loginWaitSaid(view, wait, drop = null) {
  if (!waitsForLogin(wait)) return null;
  const { row, ex } = wait, now = view.now, operator = operatorOf(view);
  const login = ex.login === undefined ? null : partsHtml(ex.login.slice(1));
  const others = othersWait(view, row);
  const ends = Number.isSafeInteger(row.giveUpAt) && row.giveUpAt > now ? html` If nobody puts it right, it ends on ${clockHtml(row.giveUpAt, now)}, and says so.` : null;
  const plans = (label, kind) => ui.btn({ label, icon: "plug", href: hrefOf("connections-subscriptions"), kind });
  if (forSignIn(wait)) {
    // Somebody signed in since the worker wrote it down: it goes on at its next look.
    if (row.why === "login-signed-out" && ex.needsPerson === undefined) return { step: null, sub: "it goes on", say: html`${login ?? "The login it runs on"} is signed in again`, text: "It goes on by itself, within minutes.", acts: [], docs: SIGN_IN_DOCS, help: WAIT_COSTS };
    // The ones that wait for the same: one that waits for this login's room does not go on with a sign-in.
    const same = othersWait(view, row, [row.why, "login-signed-out"]);
    const since = outSince(view, row), all = same === 0 ? null : `this and ${count(same)} other ${same === 1 ? "task" : "tasks"}`;
    return {
      step: "for a sign-in", sub: "it waits for a sign-in",
      say: since === null ? html`${login ?? "The login it runs on"} is signed out` : html`${login ?? "The login it runs on"} has been signed out since ${clockHtml(since, now)}`,
      text: canAct(view) ? `Sign in, and ${all ?? "it"} ${all === null ? "goes" : "go"} on.` : `Once somebody signs in, ${all ?? "it"} ${all === null ? "goes" : "go"} on.`,
      acts: [operator ? plans("Sign in again", ["sm", "primary"]) : null, otherModel(view, row, ["sm"]), drop],
      docs: SIGN_IN_DOCS, help: html`${WAIT_COSTS}${ends}`,
    };
  }
  const frees = [row.resetAt, ex.freeAt].find((at) => Number.isSafeInteger(at) && at > now) ?? null;
  const stuck = ex.needsPerson !== undefined;
  // One that is held to its plan's credit waits for that, whatever room the plan has. Where a person put that credit right since the worker
  // looked, its last word on it is an old one, so that and the day it would end are not said beside it.
  const onCredit = row.payer === "credit", putRight = onCredit && !stuck && creditNeedsPerson(row), then = frees === null || stuck ? "now" : "until then";
  const family = row.why === "subscription-quota" ? familyOf(view, row) : null, helps = putRight ? [] : creditHelps(view, ex);
  // An agent is told that it waits for a login, and not for which part of it: nobody told it who pays, so "its plan is full" could be wrong.
  const agent = view.role === "agent", full = agent ? "It waits for its login." : onCredit ? html`It waits for the included credit of ${login ?? "its plan"}.` : family !== null ? html`On ${login ?? "its plan"} the limit for ${family} is full ${then}.` : html`${login ?? "Its plan"} ${row.why === "subscription-reserve" ? "keeps what is left for other work" : "is full"} ${then}.`;
  return {
    step: stuck ? "for a person" : frees === null ? (agent ? "for its login" : onCredit ? "for its credit" : "for its plan") : html`until ${clockHtml(frees, now)}`, sub: agent ? "it waits for its login" : onCredit ? "it waits for its credit" : "it waits for a plan",
    say: stuck ? "It needs a person to go on" : frees === null ? "Goes on by itself once there is room" : html`Goes on by itself at ${clockHtml(frees, now)}`,
    text: stuck ? html`${full} ${creditSaidHtml(ex.credit ?? null, now) ?? "Its page says what is wrong."}` : full,
    acts: [...helps.map((l) => ui.btn({ label: l.label, href: `${hrefOf(l.page, l.query ?? undefined)}#${l.anchor}`, kind: ["sm"] })), otherModel(view, row, ["sm"]), helps.some((l) => l.page === "connections-subscriptions") ? null : plans("Open Subscriptions", ["sm", "ghost"]), drop],
    docs: "docs/subscription-auth.md#quota-admission", help: html`${WAIT_COSTS}${others === 0 ? null : ` ${count(others)} other ${others === 1 ? "task waits" : "tasks wait"} for the same.`}${stuck || putRight || ex.credit === undefined ? null : html` ${creditSaidHtml(ex.credit, now)}`}${putRight ? null : ends}`,
  };
}
