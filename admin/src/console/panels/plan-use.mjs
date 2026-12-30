/**
 * How full a plan is, as one part (issue #1746, the WorkPlanUse card): Subscriptions, Connections, Models, Change models and Spend draw their
 * plans with these functions, so they can't disagree. What may be said is `planUseView`'s (`@edgehero/pi-dispatch/plan-use-view`), which the
 * terminal reads too; here are its bars, its times and its words.
 *
 * A BAR IS A NUMBER THAT THE PROVIDER GAVE. Green under 80%, yellow from there, red at its end and grey once it is old, with the percent and the
 * time beside it, so no colour says anything alone. After its reset a limit has no bar. ChatGPT has none at all, and no percent either: its
 * line says what pi-dispatch did on it, and where a person reads the number.
 */
import { agentUseView, AGENT_NO_JOBS, AGENT_OVERAGE_WORDS, AGENT_SIGNED_OUT, CHATGPT_USAGE_URL, fullestLimit, planHasRoom, planShare, planUseView, planWorthALook } from "@edgehero/pi-dispatch/plan-use-view";
import { SUBSCRIPTION_ROUTE_PROVIDERS, subscriptionRoute } from "@edgehero/pi-dispatch/subscription-routes";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { timeWords } from "../when.mjs";
import { clockHtml, dayText, plural } from "./common.mjs";
import { nextHtml } from "../when.mjs";

export const PLAN_USE_WORDS = Object.freeze({
  title: "How full each plan is",
  usage: "Look at it in ChatGPT",
  neverRead: "not read yet",
  either: "It can be the plan, or the part of it that you gave pi-dispatch in ChatGPT. OpenAI does not say which.",
});
const TONES = Object.freeze({ ok: "ok", high: "attention", full: "failed", old: "old" });
/** Who gives the number: OpenAI, Anthropic, Google. */
export const planCompany = (provider) => (SUBSCRIPTION_ROUTE_PROVIDERS.includes(provider) ? subscriptionRoute(provider).company : "Its provider");
/** A share of a plan as it is written on every page: 61.4 is 61%, and 99.6 is no full plan. */
export const usedText = planShare;

/** What is known of a login's plan now. `away` is a login whose machine is off (`auth.away`). */
export const planUseOf = (login, now) => planUseView(login, now, { away: login.state === "unknown" && login.quota === undefined });

/** One line: a name, its bar, its number and when it starts again. `value` stands for the percent, `of` small behind it; `hold` is the reserve's tick. */
export function planLine({ name, who, usedPercent, level, value = usedText(usedPercent), of = null, resets = null, hold = null, height = 10 }) {
  // Whole dollars as "$100", so the line has room for when it renews.
  if (of !== null) of = of.replace(/\.00$/, "");
  return html`<div class="plu-l"><span class="plu-n">${name}</span>${planBar({ label: `${who}, ${name}: ${value}${of ?? ""} used`, usedPercent, level, hold, height })}<b class="plu-v">${value}${of === null ? null : html`<small>${of}</small>`}</b><small class="plu-r">${resets}</small></div>`;
}
/** The bar alone. */
export function planBar({ label, usedPercent, level, hold = null, height = 10 }) {
  const pct = Math.max(0, Math.min(100, usedPercent)), r = height / 2;
  return html`<svg class="pbar tone-${TONES[level]}" height="${height}" role="meter" aria-valuenow="${Math.round(pct)}" aria-valuemin="0" aria-valuemax="100" aria-label="${label}${level === "old" ? ", an old number" : ""}"><rect class="pbar__bed" width="100%" height="${height}" rx="${r}"/><rect class="pbar__fill" width="${Math.max(2, Math.round(pct * 10) / 10)}%" height="${height}" rx="${r}"/>${hold === null ? null : html`<line class="pbar__hold" x1="${hold}%" x2="${hold}%" y1="-3" y2="${height + 3}"/>`}</svg>`;
}
/** The limits of a plan, a line each; one that began again since, or whose number is missing, has no bar. */
export function planLines(use, now, { who, hold = null } = {}) {
  return use.limits.map((row) => (row.gone ? html`<div class="plu-l"><span class="plu-n">${row.name}</span><small class="plu-g">not known since ${clockHtml(row.resetAt, now)}</small></div>`
    : row.usedPercent === null ? html`<div class="plu-l"><span class="plu-n">${row.name}</span><small class="plu-g">${row.level !== "full" ? "not known" : row.resetAt === null ? "full" : html`full until ${clockHtml(row.resetAt, now)}`}</small></div>`
    : planLine({ name: row.name, who, usedPercent: row.usedPercent, level: row.level, hold, resets: row.readAt !== null ? html`read ${clockHtml(row.readAt, now)}` : row.resetAt === null ? null : html`resets ${nextHtml(row.resetAt, now)}` })));
}

const wasFull = (full, now) => (full.to === null
  ? full.until === null ? html`full${full.from === null ? null : html` since ${clockHtml(full.from, now)}`}` : html`full until ${clockHtml(full.until, now)}`
  : `last full ${dayText(full.from, now)}`);
/** When the number was read, in the corner of its plan. ChatGPT has none, so its corner says when it was last full, or else when it last worked. */
export function planRead(use, now) {
  if (use.gives === null) return null;
  if (use.gives === false) return use.full !== null ? html`<span>${wasFull(use.full, now)}</span>` : use.workedAt !== null ? html`<span>last worked ${clockHtml(use.workedAt, now)}</span>` : null;
  if (use.at === null) return use.failedAt === null ? PLAN_USE_WORDS.neverRead : html`<span>could not be read ${clockHtml(use.failedAt, now)}</span>`;
  const read = html`read ${clockHtml(use.at, now)}`;
  return html`<span>${read}${use.signedOut ? ", then signed out" : use.away ? ", its machine is off" : use.failedAt !== null ? ", not since" : null}</span>`;
}

const STOPS = Object.freeze({ "reauth-required": "It needs signing in again.", disconnected: "It is signed out.", "refresh-uncertain": "Its sign-in could not be renewed for certain.", "adapter-unavailable": "Its package is not on its machine." });
/** Why no job starts on a plan now, in a sentence, or null: for a page that has no other word for its state. */
export function planStop(login, use, now) {
  if (Object.hasOwn(STOPS, login.state)) return STOPS[login.state];
  if (use.gives === false || login.quota?.state !== "exhausted") return null;
  return login.quota.until === null ? "It is full, and nobody knows until when." : login.quota.until > now ? html`It is full until ${clockHtml(login.quota.until, now)}.` : null;
}
/** What a plan's lines do not say: ChatGPT's runs, and why there is no number where its provider gives one. A paragraph each, or none. */
export function planSaid(login, use, now, { cls = "plu-q", stops = false } = {}) {
  const stop = stops ? planStop(login, use, now) : null, said = stop === null ? [] : [stop], company = planCompany(login.provider);
  if (use.gives === false) {
    said.push(html`${company} gives apps no number.${use.runs7d === null ? null : use.runs7d === 0 ? " pi-dispatch did nothing on it in 7 days." : html` pi-dispatch did <b>${plural(use.runs7d, "run")}</b> on it in 7 days.`}`);
    if (use.full !== null && use.full.to === null) said.push(html`${use.full.until === null ? html`${company} did not say until when.${Number.isSafeInteger(login.quota?.retestAt) ? html` One run tries it again at ${clockHtml(login.quota.retestAt, now)}.` : null} ` : null}${PLAN_USE_WORDS.either}`);
  } else if (use.gives === true && use.at !== null && use.limits.length === 0) said.push(use.hidden > 0 ? "Its machine's file leaves its limits out (quotaWindows)." : `${company} gave no number, so how much is used is not known.`);
  return said.map((words) => html`<p class="${cls}">${words}</p>`);
}
/** The way to the number where only the provider's own page has it, or null. */
export const planElsewhere = (login, use, { btn = null, icon = null, label = PLAN_USE_WORDS.usage } = {}) => (login.provider === "openai" && use.gives === false ? ui.outLink({ href: CHATGPT_USAGE_URL, label, ...(btn === null ? {} : { btn }), ...(icon === null ? {} : { icon }) }) : null);

/** One plan with everything on it, as a list item: its name, when it was read, its limits and what they do not say. `more` is a line of its own unit, as its included credit. */
export function planItem({ login, name, now, link = false, more = null, hold = null }) {
  const use = planUseOf(login, now), page = link ? planElsewhere(login, use) : null;
  return html`<li><div class="plu-h"><b>${name}</b><small>${planRead(use, now)}</small></div>${planLines(use, now, { who: name, hold })}${planSaid(login, use, now, { stops: true })}${page === null ? null : html`<div class="plu-a">${page}</div>`}${more}</li>`;
}
/** An agent with limits of its own (issue #1778): Antigravity on a machine, apart from every login, since Google gives it other limits than apps such as pi. */
export const agentUseOf = (at, now) => agentUseView(at, now, { away: at.away });
export const agentTitle = (at) => `Antigravity on ${at.host}`;
export function agentItem(at, now) {
  const use = agentUseOf(at, now), off = at.away ? ", its machine is off" : "";
  const said = at.state === "signed-out" ? AGENT_SIGNED_OUT : use.at !== null && use.limits.length === 0 || use.at === null && at.state === "signed-in" ? "It gave no number that could be read, so how much is used is not known." : null;
  // Of a machine that is off `planRead` says so beside a number, and this one has none for now.
  const read = at.state === "signed-out" ? html`asked ${clockHtml(at.askedAt, now)}${off}` : use.at === null ? html`${at.askedAt === null ? PLAN_USE_WORDS.neverRead : planRead(use, now)}${off}` : planRead(use, now);
  return html`<li><div class="plu-h"><b>${agentTitle(at)}</b><small>${read}</small></div>${planLines(use, now, { who: agentTitle(at) })}${said === null ? null : html`<p class="plu-q">${said}</p>`}<p class="plu-q">${AGENT_NO_JOBS} ${AGENT_OVERAGE_WORDS[at.overage]}</p></li>`;
}
export const agentHeight = (at, now) => 2 + Math.max(1, agentUseOf(at, now).limits.length);
/** A key with a budget, in dollars and apart from every plan. */
export function keyItem({ name, usedMicros, limitMicros, usd, readAt, old, resetsAt, now }) {
  const usedPercent = Math.min(100, (100 * usedMicros) / limitMicros), gone = Number.isSafeInteger(resetsAt) && resetsAt <= now;
  const level = old ? "old" : usedPercent >= 100 ? "full" : usedPercent >= 80 ? "high" : "ok";
  const line = gone ? html`<div class="plu-l"><span class="plu-n">Budget</span><small class="plu-g">not known since ${clockHtml(resetsAt, now)}</small></div>` : planLine({ name: "Budget", who: name, usedPercent, level, value: usd(usedMicros), of: ` of ${usd(limitMicros)}`, resets: Number.isSafeInteger(resetsAt) ? html`resets ${nextHtml(resetsAt, now)}` : null });
  return html`<li><div class="plu-h"><b>${name}</b><small>${readAt === null ? null : html`read ${clockHtml(readAt, now)}`}</small></div>${line}</li>`;
}
/** Plans under each other, or in two columns where the panel is as wide as the page: the next one goes under the shorter column. `items` are `{ lines, html }`. */
export function planList(items, { wide = false } = {}) {
  if (!wide || items.length < 2) return html`<ul class="plu">${items.map((item) => item.html)}</ul>`;
  const columns = [{ lines: 0, items: [] }, { lines: 0, items: [] }];
  for (const item of items) { const to = columns[1].lines < columns[0].lines ? columns[1] : columns[0]; to.items.push(item.html); to.lines += item.lines; }
  return html`<div class="plu-2">${columns.map((column) => html`<ul class="plu">${column.items}</ul>`)}</div>`;
}
/** How many lines one plan takes, for `planList`. */
export const planHeight = (login, now) => { const use = planUseOf(login, now); return 1 + (use.gives === false ? 2 : Math.max(1, use.limits.length)); };

/** Whether a plan asks for a look now: `signed-out`, `full`, `high`, or null. */
export const planTone = (login, now) => planWorthALook(planUseOf(login, now));
/** A plan that asks for a look, in the few words of one line. */
export function planShort(login, now) {
  const why = planTone(login, now);
  if (why === "signed-out") return "signed out";
  if (why !== "full") return `${fullestText(login, now)} used`;
  const until = login.quota?.until ?? null;
  return login.quota?.state !== "exhausted" ? `${fullestText(login, now)} used` : until === null ? "full" : `full until ${timeWords("clock", until, now, true)}`;
}

/** Whether a login has room by its provider's own word, and the fullest limit it named, for a line of words: "84% of its week, Fable only". */
export { planHasRoom };
export function fullestText(login, now) {
  const top = fullestLimit(planUseOf(login, now));
  return top === null ? null : `${usedText(top.usedPercent)} of its ${top.name.charAt(0).toLowerCase()}${top.name.slice(1)}`;
}
