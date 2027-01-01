/**
 * Spend's first screen, drawn calm (issue #1716, the WorkSpendCalm card): what was paid each day, where it went, the limits, what the plans
 * carried, and what the same work would cost on another model. Every number in full stands behind a line, in `spend.mjs`' own parts.
 *
 * Paid and list price are never one sum: a plan's runs stand in a card of their own, and what jobs hold now is a part of today's bar with a
 * colour of its own. What was not read says so, and is no bar and no $0.00.
 */
import { agentLabel } from "@edgehero/pi-dispatch/model-agents";
import { planUsedParts } from "../../run-agent.mjs";
import { spendChange } from "./spend-change.mjs";
import { capitalised, listed } from "../../words.mjs";
import { WINDOW_WORDS } from "../../counter-restore.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { NO_PLAN_SIGNED_IN } from "../../pool-cost-words.mjs";
import { plural } from "./common.mjs";
import { moreLink } from "./fleet-parts.mjs";
import { LEFT_OUT_TEXT } from "./machine-parts.mjs";
import { NOT_KNOWN, acts, atListText, card, dayName, dayOf, dayWords, link, marked, modelParts, noRun, note, numbersOf, offPlans, paidInPart, paidText, payload, ptag, rangeOf, rangeSaid, rangeShort, say, usd, whole } from "./spend-parts.mjs";

/**
 * Dollars in a narrow place: whole ones from a dollar on, cents below it, so a small amount is never drawn as nothing. Its page has it in
 * full. An amount that is at least so much is rounded down: up would say more than is known.
 */
export const roundUsd = (micros, { atLeast = false } = {}) => (!Number.isFinite(micros) || micros < 0 ? NOT_KNOWN : micros === 0 ? "$0" : micros >= (atLeast ? 1_000_000 : 995_000) ? `$${Math[atLeast ? "floor" : "round"](micros / 1e6).toLocaleString("en-US")}` : usd(atLeast && micros >= 10_000 ? Math.floor(micros / 10_000) * 10_000 : micros));
export const roundPaid = (row) => (row.paidMicros === null || row.paidMicros === undefined ? NOT_KNOWN : `${row.estimated ? "~" : ""}${row.atLeast ? "≥" : ""}${roundUsd(row.paidMicros, row)}`);
/** A limit as it was set, with its cents where it has any. */
const limitUsd = (micros) => usd(micros).replace(/\.00$/, "");
const small = (body) => html`<p class="kn-w">${body}</p>`;
const endLink = (label, href) => html`<a class="link" href="${href}">${label}</a>`;

// ---- what was paid each day -----------------------------------------------------------------------------------------------------

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** Up to this many days a bar has room for its amount and what was merged; past it a few of the days are named. */
const DAYS_IN_WORDS = 10;
const BAR = 132;
/** A bar for each day, today's in full colour with what its jobs hold on top, and the limit of a day across them all. */
export function dayBars(days, { capMicros = null } = {}) {
  const held = (d) => (d.today ? d.heldMicros ?? 0 : 0);
  const top = Math.max(1, capMicros ?? 0, ...days.map((d) => (d.paidMicros ?? 0) + held(d)));
  const tall = (micros) => Math.round((micros / top) * (BAR - 3) * 10) / 10;
  const many = days.length > DAYS_IN_WORDS, every = Math.ceil(days.length / 6);
  const cap = capMicros === null ? null : BAR - tall(capMicros);
  return html`<ul class="db${many ? " db--many" : ""}" aria-label="Paid each day">${days.map((d, i) => {
    const paid = tall(d.paidMicros ?? 0), hold = tall(held(d)), low = Math.max(d.paidMicros > 0 ? 2 : 0, paid);
    // Seven days back begin on a part of an eighth, of the weekday today is: that one is named by its date.
    const name = days.length <= 8 && days.length - i <= 7 ? WEEKDAYS[new Date(`${d.date}T00:00:00Z`).getUTCDay()] : dayName(d.date);
    const shown = !many || (days.length - 1 - i) % every === 0;
    const amount = d.paidMicros === null ? NOT_KNOWN : roundPaid({ ...d, paidMicros: d.paidMicros + held(d) });
    return html`<li><a href="#p-wspc-each" aria-label="${dayName(d.date)}: ${dayWords(d)}"><svg width="100%" height="${BAR}" aria-hidden="true">${cap === null ? null : html`<line class="db-c" x1="0" x2="100%" y1="${cap}" y2="${cap}"/>`}${d.paidMicros === null ? html`<text class="sp-gap" x="50%" y="${BAR - 6}" text-anchor="middle">?</text>` : low > 0 ? html`<rect class="db-b${d.today ? " db-b--now" : ""}" x="14%" width="72%" y="${BAR - low}" height="${low}" rx="${many ? 2 : 7}"/>` : null}${hold > 0 ? html`<rect class="db-h" x="14%" width="72%" y="${Math.round((BAR - low - hold) * 10) / 10}" height="${hold}" rx="${many ? 2 : 7}"/>` : null}</svg>${many ? null : html`<b>${amount}</b>`}${shown ? html`<span>${name}</span>` : null}${many || d.merged === null ? null : html`<small>${d.mergedAtLeast ? "≥" : ""}${d.merged} merged</small>`}</a></li>`;
  })}</ul>`;
}

/** `p-wspc-days`: today, the range and what it merged, then a bar for each day against the limit of a day. */
export function spendPaidDays(v, { merged }) {
  const n = numbersOf(v), title = "Paid", end = endLink("In numbers", "#p-wspc-each");
  const { today, paid, delivered: d } = n;
  // Without a limit of its own a project is held to the deployment's, whose number today is not the project's.
  const own = n.project === null || today?.ofProject === true, day = n.days?.find((one) => one.today) ?? null;
  const now = own && today !== null ? marked(today.usedMicros, today) : day === null ? NOT_KNOWN : paidText(day);
  const top = html`<p class="sp-n"><span><b>${now}</b> today</span><span><b>${paidText(paid)}</b> ${rangeOf(v) === "mtd" ? "this month" : `in ${rangeShort(v)}`}</span><span><b>${merged}</b> merged</span></p>${rangeOf(v) === "7d" ? spendChange(v) : null}`;
  if (n.days === null) return card(title, html`${top}${say("The run records could not be read, so no day is drawn.")}`, { end });
  const cap = own && today?.capMicros > 0 ? today.capMicros : null;
  const held = n.days.some((one) => one.today && one.heldMicros > 0);
  const short = [n.coverage.short ? "not every machine's runs are here" : null, n.newer > 0 ? `${plural(n.newer, "run")} of a newer pi-dispatch could not be read` : null, paid?.notPriced > 0 ? `${plural(paid.notPriced, "run")} could not be priced` : null, d?.state === "ready" && d.notKnown > 0 ? `whether ${d.notKnown} more ${d.notKnown === 1 ? "was" : "were"} merged is not known` : null].filter(Boolean);
  return card(title, html`${top}${n.days.every((one) => one.paidMicros === 0 && !(one.heldMicros > 0)) ? small(n.gaps ? noRun(n, "paid", rangeSaid(v)) : `Nothing was paid in ${rangeSaid(v)}.`) : null}${dayBars(n.days, { capMicros: cap })}${cap === null && !held ? null : html`<p class="db-k">${cap === null ? null : html`<span><i></i>the limit of a day, ${limitUsd(cap)}</span>`}${held ? html`<span><i class="db-k2"></i>held for jobs that run now</span>` : null}</p>`}${short.length === 0 ? null : html`<p class="kn-w db-w">≥ is at least this much. <a class="link" href="#p-wspc-each">${capitalised(`${short.join(", and ")}.`)}</a></p>`}`, { end });
}

// ---- where it went ---------------------------------------------------------------------------------------------------------------

const PROJECTS_SHOWN = 6;
/** What a project's work came to in 30 days, in one short line. */
function gotOf(row) {
  if (row === undefined || row.merged === null) return "merged not known";
  if (row.merged === 0) return row.atLeast ? "merged not known" : null;
  const each = row.eachMicros === null ? null : `, ${row.inPart ? "about " : ""}${usd(row.eachMicros)} each`;
  return `${row.atLeast ? "≥" : ""}${row.merged} merged${each ?? ""}`;
}
/** `p-wspc-where`: what each project paid, most first, with what it got for it. */
export function spendWhere(v) {
  const n = numbersOf(v), title = "Where it went";
  const end = endLink("Breakdown", link(v, hrefOf("insights-breakdown"))), sub = `${rangeShort(v)}, merged in 30 days`;
  if (n.byProject === null) return card(title, say("The run records could not be read."), { end });
  const rows = n.byProject.filter((r) => n.project === null || r.project === n.project);
  if (rows.length === 0) return card(title, say(noRun(n, null, rangeSaid(v))), { end });
  const most = Math.max(1, ...rows.map((r) => r.paidMicros ?? 0));
  const wide = (r) => (r.paidMicros > 0 ? Math.max(3, Math.round((1000 * r.paidMicros) / most) / 10) : 0);
  const line = (r) => {
    const got = r.project === null ? null : gotOf(n.mergedByProject?.[r.project]);
    // A run in no project is no filter of this page: its rows are Breakdown's.
    const href = r.project === null ? link(v, hrefOf("insights-breakdown")) : link(v, hrefOf("insights"), { project: r.project });
    return html`<li><a href="${href}"><span class="bz-n">${ptag(v, r.project)}${got === null ? null : html`<small>${got}</small>`}</span><svg height="10" width="100%" aria-hidden="true"><rect class="bz-t" width="100%" height="10" rx="5"/>${wide(r) > 0 ? html`<rect class="bz-f" width="${wide(r)}%" height="10" rx="5"/>` : null}</svg><b>${roundPaid(r)}</b></a></li>`;
  };
  return card(title, html`<ul class="bz bz--p" aria-label="Paid by project">${rows.slice(0, PROJECTS_SHOWN).map(line)}</ul>${moreLink(rows.length - PROJECTS_SHOWN, "#p-wspc-projects")}`, { sub, end });
}

// ---- the limits and the plans ----------------------------------------------------------------------------------------------------

const ROWS_SHOWN = 4;
/** `p-wspc-limits`: a bar for each dollar limit, a picked project's own first, and any other limit that holds work back now. `rows` are `limitRows`'. */
export function spendLimits(v, { rows, trouble }) {
  const title = "Limits", end = endLink(v.role === "operator" ? "Change them" : "Every limit", "#p-wspc-caps");
  if (rows === null) return card(title, say("The settings or the counters could not be read, so nothing is said of any limit."), { end });
  const project = v.query?.project ?? null;
  const rank = (r) => (r.stops ? 0 : project !== null && r.scope === project ? 1 : r.dollars ? 2 : 9);
  const first = rows.map((r, i) => [r, i]).filter(([r]) => rank(r) < 9).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([r]) => r);
  const shown = first.slice(0, ROWS_SHOWN);
  const none = trouble === null ? html`${say(rows.length === 0 ? "No limit is set, so nothing holds a job back." : "No limit in dollars is set.")}` : null;
  return card(title, html`${trouble === null ? null : small(trouble)}${shown.length === 0 ? none : shown.map((r) => r.short)}${moreLink(rows.length - shown.length, "#p-wspc-caps")}`, { end });
}

/** What another agent than pi took of its own plan in these days (issue #1843), one line for each machine: percents of a week, or of 5 hours where no run says of a week, and never dollars. */
const agentUseHtml = (n) => ((n.agentUse ?? []).length === 0 ? null : html`<ul class="rn-p">${n.agentUse.slice(0, 4).map((r) => {
  const [part] = planUsedParts(r.used?.map(({ window, percent }) => ({ window, used: percent })));
  const share = part === undefined ? "what they took of its plan is not known" : part.none ? `nothing of its ${part.limit} is counted yet` : html`<b>${part.said}</b> of a ${part.limit === "week" ? "week" : "5 hours limit"}`;
  return html`<li>${agentLabel(r.agent)}${r.machine === null ? "" : ` on ${r.machine}`}: ${plural(r.runs, "run")}, ${share}${part !== undefined && r.unsaid > 0 ? `, and ${r.unsaid} that did not say` : ""}.</li>`;
})}</ul>`);

/** `p-wspc-plans`: what ran on a plan, which nobody was billed for, and how full each plan is. `plans` is `plansPart`'s, each with the credit that came with it. */
export function spendOnPlans(v, { plans }) {
  const n = numbersOf(v), { paid } = n, title = "On plans", end = endLink("Models", hrefOf("models"));
  const ran = paid === null ? say("The run records could not be read, so what ran on a plan is not known.")
    : paid.runs === 0 ? null
      : paid.planRuns === 0 ? html`<p class="rn-p">${capitalised(offPlans(n))}.${paid.paidMicros === null ? " What was paid is not known." : null}</p>`
        : html`<p class="rn-p"><b>${paid.planRuns}</b> of ${plural(paid.runs, "run")}, ${atListText(paid)}. Nothing of it is paid.</p>${agentUseHtml(n)}`;
  if (v.role === "agent") return card(title, html`${ran}${small(`What the plans have left is ${LEFT_OUT_TEXT}.`)}`, { end });
  if (plans === null) return card(title, html`${ran}${say("What the plans and the credit they include have left could not be read.")}`, { end });
  return card(title, html`${ran}${plans.bare ? say(plans.none ?? NO_PLAN_SIGNED_IN) : null}${plans.list}${moreLink(plans.more, "#p-wspc-planall")}${plans.partial ? small("A plan may be missing: not every machine answered.") : null}${plans.bare && v.role === "operator" ? acts(ui.btn({ label: "Sign one in", href: hrefOf("connections"), kind: "sm" })) : null}`, { end });
}

// ---- what if ---------------------------------------------------------------------------------------------------------------------

/** `p-wspc-if`: the last day's paid runs on the cheapest model a role or a pool has here. */
export function spendIf(v) {
  const c = payload(v).cheapest, title = "What if", end = endLink("How it is worked out", "#p-wspc-whatif");
  const other = acts(ui.btn({ label: "Try another model", href: "#p-wspc-whatif", kind: "sm", icon: "chain" }));
  if (c === undefined || c?.unread === true) return card(title, html`${say("The runs or the models in use could not be read, so nothing is compared.")}${other}`, { end });
  if (c === null) return card(title, html`${say(`${noRun(dayOf(v), "paid", "the last 24 hours").slice(0, -1)}, so there is nothing to compare.`)}${other}`, { end });
  if (c.model === null) return card(title, html`${say("No model in a role or a pool has a price to compare with.")}${other}`, { end });
  const { model } = modelParts(c.model), same = c.runs === 1 ? "the same paid run" : `the same ${c.runs} paid runs`;
  const words = c.usd * 1e6 < c.originalUsd * 1e6 - 5_000 ? `On ${model} ${same} would have cost about ${usd(c.usd * 1e6)}, not ${usd(c.originalUsd * 1e6)}.` : `No model you use would have done ${same} for less than ${usd(c.originalUsd * 1e6)}.`;
  return card(title, html`<p class="pg-say">${words}</p>${small(`The last 24 hours, at list prices.${c.runs < c.paidRuns ? ` ${plural(c.paidRuns - c.runs, "run")} could not be compared.` : ""}`)}${other}`, { end });
}

// ---- what stands on top, and the rest --------------------------------------------------------------------------------------------

/** That the plans file does not load, and what that does to a sum, or null; with no sum there is nothing to say of it. */
export function plansFault(v) {
  const n = numbersOf(v);
  return n.coverage.plansRead || n.paid === null ? null : ["the plans file", "The plans file does not load", "Until it does, a run on a plan of its own counts as paid here, at its price."];
}
/** What could not be read, first the worst: `[its name, the title, what that changes on this page]`. */
function faultsOf(v) {
  const n = numbersOf(v), p = payload(v);
  return [
    n.paid === null ? ["the run records", "The run records were not read", "Every number that needs them is not known, never $0.00. Reload to try again."] : null,
    p.hostsUnreadable ? ["the machines", "The machines were not read", "What running jobs hold is not known. Reload to try again."] : null,
    p.hostsReadInPart === true || p.spend?.today?.hostsReadInPart === true ? ["some machines", "Not every machine was read", `What their running jobs hold is not known${n.days === null ? "" : ", so today's bar leaves it out"}.`] : null,
    plansFault(v),
    p.projectsUnreadable ? ["the projects file", "The projects file does not load", "Its projects cannot be named or picked. Correct it on Projects."] : null,
  ].filter(Boolean);
}
const lostText = (l) => `Valkey holds ${usd(l.holdsMicros)}. The machines' own runs come to at least ${usd(l.atLeastMicros)}, so the ${WINDOW_WORDS[l.window].cap} cap lets too much start.`;
/** Each of them in full, for the part behind the days: beside a counter that was lost the first screen names them alone. */
export function spendFaults(v, { never = null } = {}) {
  const { lostCounters } = numbersOf(v), faults = faultsOf(v);
  if (lostCounters.length + faults.length === 0) return null;
  return html`${lostCounters.map((l) => note(`${capitalised(WINDOW_WORDS[l.window].its)} spend counter was lost. ${lostText(l)}`))}${lostCounters.length > 0 && never !== null ? html`${note(never.why)}${note(never.way)}` : null}${faults.map(([, title, body]) => note(`${title}. ${body}`))}`;
}
/** `p-wspc-state`: a counter that was lost, with its button, and what could not be read. Nothing where neither is so. */
export function spendState(v, { restore, never }) {
  const lost = numbersOf(v).lostCounters, faults = faultsOf(v), buttons = lost.map((l) => (lost.length === 1 ? restore(l.window) : restore(l.window, `Put ${WINDOW_WORDS[l.window].its} back`))).filter(Boolean);
  const banner = (over) => ui.banner({ status: "failed", icon: "attention", sm: true, ...over });
  const rows = [
    lost.length === 1 ? banner({ title: `${capitalised(WINDOW_WORDS[lost[0].window].its)} spend counter was lost`, body: html`${lostText(lost[0])}${never === null ? null : html` ${never.brief} ${endLink("What to do", "#p-wspc-each")}`}`, actions: buttons[0] ?? null }) : null,
    lost.length > 1 ? banner({ title: `${lost.length} spend counters were lost`, body: html`Valkey holds less than the machines' own runs come to, so their caps let too much start.${never === null ? null : ` ${never.brief}`} ${endLink("In numbers", "#p-wspc-each")}`, actions: buttons.length === 0 ? null : html`${buttons}` }) : null,
    ...(lost.length > 0 && faults.length > 0
      ? [banner({ title: "Not all was read", body: html`${capitalised(listed(faults.map(([name]) => name)))}. ${lost.length > 1 ? null : endLink("In numbers", "#p-wspc-each")}` })]
      : faults.map(([, title, body]) => banner({ title, body }))),
  ].filter(Boolean);
  return rows.length === 0 ? html`` : html`<div class="wf-stack">${rows}</div>`;
}

/** `p-wspc-rest`: a line for each part that is seldom needed, with its value now. */
export function spendRest(v, { restores, credit }) {
  const n = numbersOf(v), s = payload(v).spend;
  const largest = whole(s?.largestRangeMicros), held = whole(s?.today?.heldMicros);
  const top = (rows, name) => { const row = rows?.find((r) => r.paidMicros > 0); return rows === null ? NOT_KNOWN : row === undefined ? (paidInPart(n) ? NOT_KNOWN : "nothing paid") : `most: ${name(row)}`; };
  return card(ui.REST_TITLE, ui.ways([
    { icon: "spend", title: "Job sizes", small: s?.meteredRangeRuns > 0 && largest !== null ? `the largest was ${usd(largest)}` : "paid runs, by cost", href: "#p-wspc-sizes" },
    { icon: "info", title: "How these add up", small: held === null ? "paid, and held" : held === 0 ? "nothing is held now" : `${usd(held)} is held now`, href: "#p-wspc-today" },
    { icon: "folder", title: "By project, in numbers", small: "its share, roadmap and cost", href: "#p-wspc-projects" },
    { icon: "bolt", title: "By skill", small: top(n.bySkill, (r) => r.skill ?? "no skill"), href: "#p-wspc-skill" },
    { icon: "layers", title: "By model", small: top(n.byModel, (r) => modelParts(r.model).model), href: "#p-wspc-model" },
    { icon: "key", title: "Paid and on plans", small: v.role === "agent" ? "by model" : "by model, and when each plan resets", href: "#p-wspc-planrows" },
    credit === null ? null : { icon: "spend", title: "Included credit", small: credit, href: "#p-wspc-credit" },
    { icon: "layers", title: "For your dashboards", small: "JSON and Prometheus", href: "#p-wspc-export" },
    restores ? { icon: "rerun", title: "Check the counters", small: "after a restore", href: "#p-wspc-restore" } : null,
  ]));
}
