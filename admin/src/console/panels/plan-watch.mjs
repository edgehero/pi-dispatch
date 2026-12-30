/**
 * The plans that ask for a look (issue #1746), for Home, System and Models: one that is full, one from 80% used, and one its provider may stop on a
 * day that is near. A plan with room says nothing, an old number is no reason, and a login that is signed out is a request of its own
 * (`subscription-sign-in`), so it is named here only where no job waits on it. No row is a problem somebody must fix: they are not in the sidebar's number.
 */
import { pilotsEnding } from "@edgehero/pi-dispatch/plan-use-view";
import { subscriptionRoute } from "@edgehero/pi-dispatch/subscription-routes";
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { planProviderName } from "../../logins-view.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import { clockHtml, dayText, plural } from "./common.mjs";
import { loginsDrawn, loginsOf } from "./logins.mjs";
import { familyEnd, familyFull, fullEnds, fullestText, othersSay, planCompany, planTone, planUseOf } from "./plan-use.mjs";
import { planTitle } from "./plans-part.mjs";

const providerOf = (ref) => String(ref).split("/")[0];
/** Each automation that can run on a provider, and whether it has a model of another: `[{ name, only }]`; null where the triggers were not read. */
function usersOf(view, provider) {
  const rows = view.data?.snapshot?.triggers?.triggers ?? view.data?.triggers?.triggers;
  if (!Array.isArray(rows)) return null;
  return rows.flatMap((row) => {
    const refs = Array.isArray(row?.modelSelection?.candidates) ? row.modelSelection.candidates.map(providerOf) : typeof row?.provider === "string" ? [row.provider] : [];
    return refs.includes(provider) ? [{ name: automationName(row, row.index), only: refs.every((one) => one === provider) }] : [];
  });
}
const NAMED = 3;
const names = (rows) => (rows.length > NAMED ? `${rows.slice(0, NAMED).map((row) => row.name).join(", ")} and ${rows.length - NAMED} more` : rows.map((row) => row.name).join(", "));
function usedWords(users) {
  if (users === null) return "What runs on it could not be read.";
  if (users.length === 0) return "No automation names a model of it.";
  const alone = users.filter((row) => row.only);
  return `${plural(users.length, "automation")} can run on it. ${alone.length === 0 ? "Each has another model too." : `${names(alone)} ${alone.length === 1 ? "has" : "have"} no other model, so ${alone.length === 1 ? "its" : "their"} jobs would wait.`}`;
}

/** `[{ kind, title, small, href }]`, what is full first, and a login that is signed out in none of them (`signInProblems` says that); empty for an agent, whose pages leave a person's plans out. */
export function planWatch(view) {
  const m = loginsOf(view), now = m.now, href = hrefOf("connections-subscriptions");
  if (m.agent || m.unread) return [];
  const drawn = loginsDrawn(m), rows = [];
  for (const login of drawn) {
    const tone = planTone(login, now), name = planTitle(m, login), { quota } = login, use = planUseOf(login, now);
    if (tone === "full") {
      const refused = quota?.state === "exhausted", family = refused ? familyFull(login, now) : null, what = family === null ? name : `${family} on ${name}`, at = use.limits.find((row) => row.level === "full");
      rows.push({ kind: "plan-full", title: refused && Number.isSafeInteger(quota.until) ? html`${what} is full until ${clockHtml(fullEnds(login, now).until, now)}${familyEnd(fullEnds(login, now), now)}` : refused || at === undefined ? html`${what} is full${Number.isSafeInteger(use.full?.from) ? html` since ${clockHtml(use.full.from, now)}` : null}` : html`${name}: ${at.name} is full${at.resetAt === null ? null : html` until ${clockHtml(at.resetAt, now)}`}`,
        small: refused && quota.until === null ? html`${planCompany(login.provider)} did not say until when.${Number.isSafeInteger(quota.retestAt) ? html` The next try is ${clockHtml(quota.retestAt, now)}.` : null}` : subscriptionRoute(login.provider).quota.shown !== null && !refused ? `By its number alone: no job waits for it until ${planCompany(login.provider)} refuses one.` : family !== null ? `Its jobs on ${family} go on with the plan's credit or another model of their pool, or wait. The other models ${othersSay(login, now)}.` : "Its jobs wait, or go on with another model of their pool.", href });
    } else if (tone === "high") rows.push({ kind: "plan-high", title: `${name} is at ${fullestText(login, now)}`, small: html`Read ${clockHtml(use.at, now)}.`, href });
  }
  for (const pilot of pilotsEnding(now, { providers: [...new Set(drawn.map((login) => login.provider))] })) {
    const over = pilot.days < 0, day = dayText(pilot.until, now);
    rows.push({ kind: "plan-ends", title: over ? `${planProviderName(pilot.provider)} was a pilot until ${day}` : `${planProviderName(pilot.provider)} may stop after ${day}`, small: `${planCompany(pilot.provider)} calls it a pilot, and has not said that it goes on. ${usedWords(usersOf(view, pilot.provider))}`, href });
  }
  const order = ["plan-full", "plan-ends", "plan-high"];
  return rows.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
}
/** Home's lines of them, two at most and the rest a number. */
export function planWatchLines(view, max = 2) {
  const rows = planWatch(view), more = rows.length - max;
  if (rows.length === 0) return null;
  return html`${rows.slice(0, max).map((row) => html`<p class="fl__h tone-attention"><span class="dot"></span><span><a class="link" href="${row.href}">${row.title}</a></span></p>`)}${more > 0 ? html`<p class="fl__h"><span class="dot"></span><span><a class="link" href="${hrefOf("models")}#p-wpls-plans">${more} more ${more === 1 ? "plan" : "plans"}</a></span></p>` : null}`;
}
