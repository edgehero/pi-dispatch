/**
 * Settings > Connections > Subscriptions (issue #1717, the WorkLoginsCalm card): which login has room, and which work is on it? A card for
 * each login with its limits and who uses it, then the way from work to a login, and what waits. Everything a person can change on a login
 * is behind "Each in full" (`logins.mjs`). Each card's foot says until when its login is signed in, with the button to the steps (#1756).
 */
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { connectionRowFields } from "@edgehero/pi-dispatch/auth-policy";
import { renderEnvValue } from "@edgehero/pi-dispatch/env-file";
import { SUBSCRIPTION_ROUTE_PROVIDERS } from "@edgehero/pi-dispatch/subscription-routes";
import { extraUsageOf } from "../../login-reach.mjs";
import { choiceHead, machineChangesLogins } from "../../logins-view.mjs";
import { listed } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { agentJobLines } from "./agent-sign-in.mjs";
import { wfCard } from "./automation-page.mjs";
import { canAct, clockHtml, dayText, deploymentUnread, hostRowOf, waitingFloor, waitingOf, plural } from "./common.mjs";
import { jobTitle, moreLink, note, tableOf } from "./fleet-parts.mjs";
import { addLoginForm, nextLogins } from "./login-forms.mjs";
import { groupsShown } from "./login-groups.mjs";
import { LOGIN_WORDS, askable, connectionsSubscriptionAuth, frontLogins, goOnWithNext, heldProject, loginName, loginsOf, signedOutFirst, stateOf, usedParts, waitsText, whichWorkLogins } from "./logins.mjs";
import { says } from "./machine-parts.mjs";
import { agentItem, familyFull, fullEnds, planElsewhere, planHasRoom, planLine, planLines, planRead, planSaid, planUseOf, strangeFull } from "./plan-use.mjs";
import { creditCantSee, creditForEach } from "./plan-credit.mjs";
import { creditLine, creditShut, creditStatus, spentText } from "./plan-credit-parts.mjs";
import { orderOf, paysRow } from "./pays-next.mjs";
import { planMore } from "./plan-more.mjs";
import { signInFoot } from "./sign-in-lines.mjs";
import { AUTH_ACTION_OF, familyHeld, heldByReserve, readsUsage, subscriptionEmpty, subscriptionPartial } from "./subscription-auth.mjs";

const fullPart = (words) => html`<a class="link" href="#p-wlgc-all">${words}</a>`;
const code = (words) => html`<span class="code">${words}</span>`;
const lower = (words) => (typeof words === "string" ? words.charAt(0).toLowerCase() + words.slice(1) : words);

/**
 * Whether a login has room, as `[tone, glyph, words]`. "Has room" is said of the provider's own number, never of one that is missing or old. A
 * provider that gives apps none says when it was last full in that place, without a mark or a colour.
 */
export function loginRoom(m, login) {
  const [status, words, icon] = stateOf(m, login), { quota } = login, use = planUseOf(login, m.now);
  if (status !== "ok") return ["wait", icon === "hourglass" ? "clock" : icon ?? "attention", quota?.state === "exhausted" && quota.until !== null && icon === "hourglass" ? html`<span>${familyFull(login, m.now) ?? ""} full until ${clockHtml(fullEnds(login, m.now).until, m.now)}</span>` : lower(words)];
  if (heldByReserve(login, m.now)) return ["wait", "clock", familyHeld(login, m.now) === null ? "at its reserve" : `${familyHeld(login, m.now)} at its reserve`];
  if (use.gives === false) return ["say", null, planRead(use, m.now) ?? "signed in"];
  return ["ok", "done", !m.agent && planHasRoom(use) ? "has room" : "signed in"];
}

/** The credit its plan includes, in dollars, as one bar more. */
function credit(login, now) {
  const has = login.credit;
  if (has === null) return null;
  if (has.left === null) return html`<div class="plu-l"><span class="plu-n">Its credit</span><small class="plu-g">not known of ${spentText(has.amount)}</small></div>`;
  return planLine({ name: "Its credit", who: login.title, usedPercent: Math.min(100, (100 * has.spent) / Math.max(1, has.amount)), level: creditStatus(has) === "attention" ? "high" : "ok", value: spentText(has.spent), of: ` of ${spentText(has.amount)}`, resets: has.end === null ? null : `renews ${dayText(has.end, now)}` });
}

/** What a login's bars do not say, a line each. */
function told(view, m, login) {
  const lines = [], use = planUseOf(login, m.now);
  // An agent's read names no provider's way of reporting, so nothing is said of it.
  if (m.agent) return null;
  if (["disconnected", "reauth-required"].includes(login.state)) lines.push(html`${waitsText(view, login)}Its jobs wait for the sign-in, 7 days at most.`);
  else if (login.state === "connected") {
    if (use.gives === true && use.at === null) lines.push(use.failedAt === null ? "How much is used was not read yet." : html`How much is used could not be read at ${clockHtml(use.failedAt, m.now)}.${login.provider === "anthropic" ? " New runs on it wait, and it is tried again by itself." : null}`);
    // One that nobody here knows holds every model (issue #1751). What a known one leaves is said where the page says what pays then.
    if (strangeFull(login, m.now)) lines.push("A limit nobody here knows is full, so everything on it waits.");
  }
  if (login.credit !== null && creditShut(login.credit) !== null) lines.push(html`Its credit: ${creditLine(login.credit, m.now, { whole: false })}.`);
  return html`${login.state === "connected" ? planSaid(login, use, m.now, { cls: "lgc-q" }) : null}${lines.map((line) => html`<p class="lgc-q">${line}</p>`)}`;
}

function loginTile(view, m, login) {
  const [tone, glyph, words] = loginRoom(m, login), use = planUseOf(login, m.now), read = m.agent || use.gives !== true ? null : planRead(use, m.now), several = m.providers.find((p) => p.provider === login.provider)?.logins.length > 1;
  // Issue #1746: beside a number that is old, was never read or could not be: one read costs nothing. Opening the page asks for it too.
  const reread = login.state === "connected" && use.gives === true && (use.old || use.at === null || use.failedAt !== null || use.limits.some((row) => row.gone)) && readsUsage(login) && askable(view, m, login);
  const buttons = [
    several && login.active !== true && login.state === "connected" && askable(view, m, login) && machineChangesLogins(hostRowOf(view, login.host)) !== false ? ui.actForm({ action: "host-auth-default", hidden: [["host", login.host], ["connection", login.id]], label: html`Make it the default<span class="sr">: ${login.title}</span>`, kind: ["sm"] }) : null,
    reread ? ui.actForm({ action: AUTH_ACTION_OF.usage, hidden: [["host", login.host], ["connection", login.id]], label: html`Read again<span class="sr">: ${login.title}</span>`, kind: ["sm", "ghost"], icon: "rerun" }) : null,
    m.agent || view.role !== "operator" ? null : planElsewhere(login, use, { btn: ["ghost", "sm"], icon: "globe" }),
  ].filter((button) => button !== null);
  return html`<li data-slot-here><div class="lgc-h"><h3><a href="#p-wlgc-all">${loginName(login)}</a>${login.active === true || login.defaultOn.length > 0 ? html`<small>default</small>` : null}</h3><span class="lgc-s lgc-s--${tone}">${glyph === null ? null : ui.icon(glyph, { size: "sm" })}${words}</span></div><p class="lgc-p">${login.plan ?? login.label}${m.agent ? null : login.host === null ? ", its machine is not published" : `, kept on ${login.host}`}${read === null ? null : html`, <span class="plu-t">${read}</span>`}</p>${m.agent ? null : planLines(use, m.now, { who: login.title, hold: login.reservePercent })}${credit(login, m.now)}${told(view, m, login)}${m.agent || login.state === "unknown" ? null : planMore(login, use, m.now, login.title)}${buttons.length === 0 ? null : html`<div class="tk__acts">${buttons}</div>`}${signInFoot(view, login)}</li>`;
}

/** `p-wlgc-each`: each login and whether it has room. Who uses it is said once, in the part beside it. */
export function loginsEach(view) {
  const m = loginsOf(view), front = frontLogins(m), shown = m.agent ? front : signedOutFirst(view, front);
  const said = html`${subscriptionPartial(m.auth)}${m.namesUnread ? note(LOGIN_WORDS.namesUnread) : null}`;
  if (shown.length === 0) return wfCard({ title: "Each login", end: html`<a class="link" href="#wlgc-how">How each provider signs in</a>`, body: html`${said}${subscriptionEmpty(m.auth)}` });
  const reserve = shown.some((login) => login.state === "connected" && login.reservePercent !== null && planUseOf(login, m.now).limits.length > 0);
  return wfCard({ title: "Each login", end: fullPart("Each in full"), body: html`${said}<ul class="lgc">${shown.map((login) => loginTile(view, m, login))}</ul>${moreLink(m.logins.length - shown.length, "#p-wlgc-all")}${reserve ? html`<p class="lgc-k"><i></i>from here only work you marked for the reserve starts</p>` : null}` });
}

/**
 * `p-wlgc-agent` (issue #1778): Google's own agent on each machine that has it, with its own limits, and who signed in where for its jobs, with the button (issue #1870). A person's: it says who is signed in where.
 * The two are apart: a machine's own program answers for its own sign-in, and that of the jobs, which needs no such program, is asked by itself (issue #1896).
 */
export function loginsAgent(view) {
  const m = loginsOf(view), agents = m.agent ? [] : m.auth.agents ?? [], off = m.agent ? [] : (m.auth.agentsOff ?? []).filter((at) => !agents.some((other) => other.forJobs === true && other.host === at.host));
  const jobs = m.agent ? null : agentJobLines(view, "antigravity"), limits = agents.length + off.length > 0;
  if (!limits && jobs === null) return html``;
  const about = [agents.length > 0 ? LOGIN_AGENT_WORDS.limits : null, jobs === null ? null : LOGIN_AGENT_WORDS.jobs].filter((words) => words !== null).join(" ");
  return wfCard({ title: "Antigravity", help: about === "" ? null : { what: "Antigravity", body: about, docs: jobs === null ? "docs/agents.md#how-full-antigravity-is" : "docs/agents.md#run-jobs-with-antigravity" }, sub: "Google's own agent, on limits of its own", body: html`${limits ? html`<ul class="plu">${agents.map((at) => agentItem(at, m.now, { mends: agentMends(view, at), jobs: jobs === null }))}${off.map((at) => agentOff(view, at))}</ul>` : null}${jobs}` });
}
/** Where the program is on its machine, as that machine said it: an operator's alone (`readSubscriptionStatus`, `text`), and null for anybody else or where it was not read. */
const agentPath = (view, at, field = "path") => (view.role === "operator" ? view.data?.loginText?.agentUse?.[at.host]?.[at.agent]?.[field] ?? null : null);
/** The line that turns it on, or null where no line can hold that path. */
function agentLine(path) {
  try { return path === null ? null : ui.fileLine(`PI_ANTIGRAVITY_BIN=${renderEnvValue(path, { platform: "linux" })}`); } catch { return null; }
}
/** The one place on a page that holds a path of a machine for this, so the check of every page can hold it to an operator's Subscriptions. */
const pathPart = (what) => html`<aside data-agent-path>${what}</aside>`;
/** Where the sign-in of its jobs will show the limits, which needs no file (issue #1896): that it is asked now, or that a person signs in first. Null where that machine can have none. */
function jobsSignIn(view, at) {
  const jobs = hostRowOf(view, at.host)?.agentJobs?.[at.agent] ?? null;
  if (!["ready", "trial-needed", "signed-out"].includes(jobs?.state)) return null;
  if (jobs.state !== "signed-out") return "Its limits are being asked now. Reload in a moment.";
  return view.role === "operator" ? "Sign in for its jobs, and its limits are shown here." : "Its limits are shown once an operator signs in for its jobs.";
}
/** One that is on a machine, and whose limits nobody asked for yet (issue #1841). */
function agentOff(view, at) {
  const head = html`<div class="plu-h"><b>Antigravity is on ${at.host}</b></div>`, way = jobsSignIn(view, at);
  if (way !== null) return html`<li>${head}<p class="plu-q">${way}</p></li>`;
  const line = agentLine(agentPath(view, at));
  const how = view.role !== "operator" ? "An operator can turn that on." : line === null ? html`Set ${code("PI_ANTIGRAVITY_BIN")} in the ${code(".env")} of ${at.host} to where it is, and start its worker again.` : html`Put this line in the ${code(".env")} of ${at.host} and start its worker again.`;
  return html`<li>${head}<p class="plu-q">Its limits are not shown yet. ${how}</p>${line === null ? null : pathPart(line)}${line === null ? null : html`<p class="plu-q">The worker then asks it how full it is, while a page like this one is open.</p>`}</li>`;
}
/** What an operator can do about one that gave no answer: the line with the right path, or the question to ask it by hand. */
function agentMends(view, at) {
  const path = agentPath(view, at);
  // Of a machine that is off there is nothing to do now.
  if (at.why === undefined || path === null || at.away) return null;
  if (at.why === "no-answer") return html`<p class="plu-q">Ask it yourself on ${at.host}, as the account that runs its worker:</p>${pathPart(ui.cmd([path, "login", "--status"]))}`;
  const line = agentLine(agentPath(view, at, "found"));
  return pathPart(html`<p class="plu-q">${at.host} has ${code(path)} in its ${code(".env")}. ${line === null ? html`Correct ${code("PI_ANTIGRAVITY_BIN")} there, or take the line out, and start its worker again.` : "This one is there. Put it in its place, and start the worker again."}</p>${line}`);
}

const LOGIN_AGENT_WORDS = Object.freeze({
  limits: "Its limits are apart from the month that pi draws from.",
  jobs: "Jobs have a sign-in of their own on each machine, and an agy that you use there yourself keeps its own. On the same account both use the same limits. Jobs never use Google AI credits.",
});

const ROWS = 4;
const pill = (tone, name, small = null) => html`<span class="${tone === "s" ? "fm-n" : `fm-n fm-n--${tone}`}"><b>${name}</b>${small === null ? null : html`<small>${small}</small>`}</span>`;
/** Where a choice was made: its name, what kind it is, and its page. */
const CHOICE = Object.freeze({
  project: (c) => [c.name ?? c.id, "set on the project", hrefOf("project", { id: c.id })],
  automation: (c) => [automationName(c.row, c.index), "set on the automation", hrefOf("trigger", { index: c.index })],
  resident: (c) => [c.name, "set on the automation", hrefOf("resident", { name: c.name })],
});
/** `p-wlgc-who`: from everything to one automation, the login each runs on. */
export function loginsWho(view) {
  const m = loginsOf(view);
  if (m.agent || m.unread || m.logins.length === 0) return html``;
  const apart = m.providers.filter((p) => p.logins.length > 1 || m.choices.some((c) => c.provider === p.provider)), first = apart.length === 0 ? m.providers : apart;
  const rows = [
    ...first.map((p) => ["Everything", first.length === 1 ? "the default" : `the default of ${p.label}`, "#p-wlgc-rules", p.defaults.length === 0 ? (m.partial ? pill("off", "not known", "not every machine's logins were read") : pill("off", "no login", "the API key pays")) : pill("k", listed(p.defaults.map((login) => login.title)))]),
    ...m.choices.map((c) => { const [name, kind, href] = CHOICE[c.level](c); return [name, kind, href, c.leftOutBy.length > 0 ? pill("bad", choiceHead(c), `${listed(c.leftOutBy)} ${c.leftOutBy.length === 1 ? "leaves" : "leave"} it out`) : c.missing ? pill("bad", choiceHead(c), c.unknown ? "there is no such group" : c.group === null ? "no machine has it now" : `no machine has ${c.login} now`) : pill("k", choiceHead(c), c.unread ? "its logins could not be read" : null)]; }),
  ];
  const ruled = whichWorkLogins(view) !== null, shown = rows.slice(0, ROWS), choose = canAct(view) && apart.some((p) => p.logins.length > 1);
  const groups = groupsShown(m) ? ui.btn({ kind: "sm", icon: "layers", label: "Groups of logins", href: "#p-wlgc-groups" }) : null;
  const button = choose || groups !== null ? html`<div class="tk__acts">${choose ? ui.btn({ kind: "sm", icon: "edit", label: "Choose a login", href: "#p-wlgc-set" }) : null}${groups}</div>` : null;
  const body = html`<ul class="lgu">${shown.map(([name, small, href, to]) => html`<li><a${href.startsWith("#") && !ruled ? null : html` href="${href}"`}>${pill("s", name, small)}${to}</a></li>`)}</ul>${ruled ? moreLink(rows.length - shown.length, "#p-wlgc-rules") : null}${m.unreadFiles.length === 0 ? null : note(`The ${listed(m.unreadFiles)} could not be read, so what they chose is not here.`)}${m.choices.length === 0 ? null : note(`The lowest line that fits wins.${m.choices.some(heldProject) ? ` ${LOGIN_WORDS.heldNote}` : ""}`)}${button}`;
  return wfCard({ title: "Which work uses which", body });
}

const WAITS = Object.freeze({
  "login-signed-out": (name) => html`waits until ${name} is signed in`,
  "subscription-owner": (name) => html`waits for the machine that keeps ${name}`,
  "subscription-auth": (name) => html`waits while the sign-in of ${name} is renewed`,
  "subscription-usage": (name) => html`waits: the use of ${name} could not be read`,
  "subscription-reserve": (name, until) => html`waits, ${name} is at its reserve${until}`,
  "subscription-quota": (name, until) => html`waits for ${name}${until}`,
});
const LINES = 3;
/** What pays for the next job of each login that is full, the row WorkPlanUse draws; a login that none of these is about has none. */
const FULL = 2;
function fullPays(m) {
  const full = m.logins.filter((login) => login.state === "connected" && login.quota.state === "exhausted" && (login.quota.until === null || login.quota.until > m.now));
  return full.length === 0 ? null : html`${full.slice(0, FULL).map((login) => { const said = orderOf(m, login, m.now); return html`${full.length === 1 || said.family === null ? null : html`<h3 class="wf-h3">${login.title}</h3>`}<p class="pg-say"><b>${said.title}</b>${said.more ? html` ${said.more}` : null}</p>${paysRow(said.steps, `What pays for the next job on ${login.title}`)}`; })}${moreLink(full.length - FULL, "#p-wlgc-all")}`;
}
/** `p-wlgc-full`: what waits for a login, what goes on, and the switch that lets new jobs take the next one. */
export function loginsFull(view) {
  const m = loginsOf(view), s = view.data?.snapshot;
  if (m.agent || m.unread || m.logins.length === 0) return html``;
  const read = waitingOf(s), lines = [];
  const of = (r) => m.logins.find((login) => login.id === r.connection && (login.host === (r.owner ?? r.host) || m.logins.filter((other) => other.id === r.connection).length === 1)) ?? null;
  const waits = (read?.rows ?? []).filter((r) => Object.hasOwn(WAITS, r?.why) && typeof r.connection === "string");
  for (const r of waits.slice(0, LINES)) {
    const login = of(r), until = Number.isSafeInteger(r.resetAt) && r.resetAt > m.now ? html` until ${clockHtml(r.resetAt, m.now)}` : null;
    lines.push({ mark: "clock", title: jobTitle(view, r), small: WAITS[r.why](login?.title ?? r.connection, until), href: hrefOf("run", { id: r.jobId }) });
  }
  // A job that waits never moves by itself, so what goes on is the work of another login of the same provider.
  const shut = m.logins.filter((login) => login.state !== "connected" || (login.quota.state === "exhausted" && familyFull(login, m.now) === null));
  const on = m.logins.filter((login) => !shut.includes(login) && login.quota.state !== "exhausted" && shut.some((other) => other.provider === login.provider) && Array.isArray(usedParts(m, login)));
  if (on.length > 0) lines.push({ mark: "play", title: `Work on ${listed(on.map((login) => login.title))}`, small: "goes on" });
  const floor = read === null ? null : waitingFloor(read), unread = read === null || floor?.unread === true;
  const nothing = unread ? says("attention", ui.mark("fix"), "Which jobs wait for a login could not be read. Reload to try again.") : waits.length === 0 ? note(floor === null ? "No job waits for a login now." : "No job waits for a login in the part of the line that could be read.") : null;
  const lists = nextLogins(view, m) !== null, started = m.next.length > 0, words = "Go on with the next login";
  // Where its list cannot be shown: two logins there are is not none, and what was not read is not off.
  const two = m.providers.some((p) => p.logins.length > 1), dark = !started && (m.partial || (!lists && two && Object.keys(m.machines).length === 0));
  const why = dark ? "whether it is on could not be read" : two ? "off. It takes two logins of one provider on one machine" : "needs two logins of one provider";
  const pic = dark ? ui.badge("idle", "not known") : ui.switchHtml({ on: started, label: words });
  const next = html`<ul class="setl"><li class="setr"><span><b>${words}</b><small>${started ? `on for ${listed(m.next.map((n) => `${m.providers.find((p) => p.provider === n.provider)?.label ?? n.provider} on ${n.host}`))}` : lists && !dark ? "for a job that has not started" : why}</small></span><div>${lists ? html`<a href="#p-wlgc-next" title="Open its setting">${pic}</a>` : pic}</div></li></ul>`;
  return wfCard({ title: "When one is full", body: html`${fullPays(m)}${nothing}${ui.lineList(lines, { say: true })}${moreLink(waits.length - LINES, hrefOf("jobs"))}${next}` });
}

/** `p-wlgc-rest`: the rest a login has, each with how it is set now. */
export function loginsRest(view) {
  const m = loginsOf(view), some = m.logins.length > 0, own = !m.agent && !m.unread;
  const kept = [...new Set(m.logins.map((login) => login.reservePercent).filter((at) => at !== null))].sort((a, b) => a - b);
  const sells = m.logins.filter((login) => SUBSCRIPTION_ROUTE_PROVIDERS.includes(login.provider) && connectionRowFields(login.provider).includes("extraUsageCreditMicros")), extra = sells.filter((login) => extraUsageOf(login) !== null).length;
  const credits = m.logins.filter((login) => login.credit !== null).length, unsaid = m.logins.filter((login) => login.creditUnsaid !== null).length;
  const twice = m.providers.some((p) => p.logins.length > 1);
  return wfCard({ title: ui.REST_TITLE, body: ui.ways([
    // Its button is beside Choose a login. Where no login is left that part is not drawn, and a group may still be in the file.
    groupsShown(m) && !(own && some) ? { icon: "layers", title: "Groups of logins", small: Object.keys(m.groups).length === 0 ? "none" : plural(Object.keys(m.groups).length, "group"), href: "#p-wlgc-groups" } : null,
    twice && own ? { icon: "layers", title: "One pool, two logins", small: "each automation draws on its own", href: `${hrefOf("models-all")}#p-wlg-pool` } : null,
    some && !m.agent && sells.length > 0 ? { icon: "spend", title: "Paid extra usage", small: extra === 0 ? (m.partial ? "not every login could be read" : "off") : `on for ${extra} of ${m.logins.length}${m.partial ? " that were read" : ""}`, href: "#p-wlgc-all" } : null,
    some && !m.agent ? { icon: "shield", title: "Keep in reserve", small: kept.length === 0 ? (m.partial ? "not every login could be read" : "none") : `from ${kept.length === 1 ? kept[0] : `${kept[0]} or ${kept.at(-1)}`}% used`, href: "#p-wlgc-all" } : null,
    some && !m.agent ? { icon: "eye", title: "Where a login is named", small: "a run, a job, Models, Spend", href: "#p-wlgc-shows" } : null,
    { icon: "info", title: "How each provider signs in", href: "#wlgc-how" },
    own && some && creditForEach(view) !== null ? { icon: "spend", title: "The credit a plan includes", small: `${credits === 0 ? "none has" : `${credits} of ${m.logins.length} have`} one${unsaid === 0 ? "" : `, ${unsaid} not known`}${m.partial ? ", of those that could be read" : ""}`, href: "#p-wlgc-credit" } : null,
  ]) });
}

// ---- the parts a line opens ---------------------------------------------------------------------------------------------------

export function loginsAll(view) { return connectionsSubscriptionAuth(view); }
export function loginsRules(view) { return whichWorkLogins(view); }
export function loginsNext(view) { return goOnWithNext(view); }
export function loginsCredit(view) { return creditForEach(view); }
export function loginsCreditEnds(view) { return creditCantSee(view); }

const PLACES = 12;
/** `p-wlgc-set`: where a login is chosen, a project or an automation, each with its form. */
export function loginsSet(view) {
  const m = loginsOf(view), s = view.data?.snapshot;
  if (!canAct(view) || m.agent || m.unread || !m.providers.some((p) => p.logins.length > 1)) return html``;
  const at = (level, key) => { const got = m.choices.filter((c) => c.level === level && (level === "project" ? c.id : c.index) === key); return got.length === 0 ? "as everything" : listed(got.map((c) => c.title)); };
  const projects = Array.isArray(s?.projects?.projects) ? s.projects.projects : [], triggers = Array.isArray(s?.triggers?.triggers) ? s.triggers.triggers : [];
  const group = (title, rows, all, words) => html`<div><h3 class="wf-h3">${title}</h3>${rows.length === 0 ? note(words) : ui.lineList(rows.slice(0, PLACES))}${moreLink(rows.length - PLACES, all)}</div>`;
  return wfCard({ title: "Choose a login", sub: "from its next run on", body: html`<div class="wf-cols wf-cols--even">${group("For each run of a project", projects.map((p) => ({ mark: "layers", title: p.name ?? p.id, small: at("project", p.id), href: `${hrefOf("project-money", { id: p.id })}#p-wlg-set` })), hrefOf("projects"), m.unreadFiles.includes("projects") ? "The projects could not be read. Reload to try again." : "No project yet.")}${group("For one automation", triggers.map((row, i) => ({ mark: "bolt", title: automationName(row, row.index ?? i), small: at("automation", row.index ?? i), href: `${hrefOf("trigger-edit", { index: row.index ?? i })}#wae-login` })), hrefOf("triggers"), m.unreadFiles.includes("automations") ? "The automations could not be read. Reload to try again." : "No automation yet.")}</div>` });
}

/** `p-wlgc-add`: a login more, for who may add one. */
export function loginsAdd(view) {
  const form = addLoginForm(view, loginsOf(view));
  return form === null ? html`` : wfCard({ title: "Add a login", body: form });
}

/** `p-wlgc-shows`: where a login's name stands, and what stands there for who may not read it. */
export function loginsShows(view) {
  const m = loginsOf(view), login = m.logins.find((one) => one.name !== null) ?? m.logins[0];
  if (login === undefined || m.agent) return html``;
  const rows = [["A run", html`its model, on ${login.title}`, html`its model, on <span class="code">${login.id}</span>`], ["A job in line", `waits for ${login.title}`, html`waits for <span class="code">${login.id}</span>`], ["Models", "each login with its own limits", "the same, by its id"], ["Spend", "what each login did", "the same, by its id"]];
  return wfCard({ title: "Where a login is named", body: html`${tableOf("Where a login is named", ["Where", view.role === "operator" ? "You read" : "An operator reads", view.role === "operator" ? "A viewer reads" : "You read"], rows.map(([where, ...cells]) => [html`<b>${where}</b>`, ...cells]), { stack: true })}${note("The account's address is on no page.")}` });
}

/** The head's button, for who may add one. */
export function loginsHeadEnd(view) { return canAct(view) && !deploymentUnread(view) && addLoginForm(view, loginsOf(view)) !== null ? html`<div class="wf-head__end"><a class="btn" href="#p-wlgc-add">${ui.icon("plus", { size: "sm" })}Add a login</a></div>` : null; }
