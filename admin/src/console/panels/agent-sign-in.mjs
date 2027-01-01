/**
 * A machine's sign-in to an agent that is not pi, for its jobs (issue #1870, `REQ-AGENT-SIGN-IN-BY-BUTTON`): who is signed in where, the button to its steps, and the steps. The machine says how it stands itself (`agentJobs` on its row).
 * The steps are on Signing in again, the page a subscription's stand on, since the page's script follows a sign-in by its machine and name. It is another sign-in than that of a person's own program there, and each page says so.
 */
import { agentLabel } from "@edgehero/pi-dispatch/model-agents";
import { HOST_LIMITS } from "@edgehero/pi-dispatch/setup-contract";
import { placeLines, signInCommand } from "../../agent-places.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { wfCard } from "./automation-page.mjs";
import { canAct, clockHtml, deploymentUnread, hostRowOf, upgradeButton, upgradeOfferOf } from "./common.mjs";
import { note } from "./fleet-parts.mjs";
import { authRowState, noSealText } from "./subscription-auth.mjs";

/** The card on Subscriptions that has every machine's. */
export const AGENT_LOGINS_HREF = `${hrefOf("connections-subscriptions")}#p-wlgc-agent`;
const stepsHref = (host, agent) => `${hrefOf("connections-sign-in", { host, agent })}#p-wsia-steps`;
/** How many machines the card shows before it folds. */
const MACHINES = 4;

/** What a machine says of its sign-in: since when, or that nobody did; null where it says nothing of it. */
const jobsOf = (row, agent) => row?.agentJobs?.[agent] ?? null;
const signedIn = (jobs) => Number.isSafeInteger(jobs?.since);
const sinceText = (jobs, now) => (signedIn(jobs) ? html`Signed in since ${clockHtml(jobs.since, now)}` : "Nobody signed in");
/** Why no job runs with it there, whoever signs in: that comes first, so nobody is asked to sign in for nothing. */
const CLOSED = Object.freeze({
  "trial-failed": (host, label) => ({ text: `${label} did not pass its trial on ${host}, so no job runs with it there.`, more: "What its trial saw", href: `${hrefOf("updates")}#p-wupc-xagent` }),
  "address-blocked": (host, label) => ({ text: `A blocklist closes an address that ${label} needs on ${host}, so no job runs with it there.`, more: "Open Network", href: hrefOf("network") }),
});
const signInButton = (host, agent, kind) => ui.btn({ href: stepsHref(host, agent), kind, icon: "plug", label: html`Sign in<span class="sr"> to ${agentLabel(agent)} for the jobs of ${host}</span>` });
const signOutForm = (host, agent) => ui.actForm({ action: "host-agent-logout", hidden: [["host", host], ["agent", agent]], label: html`Sign out<span class="sr"> of ${agentLabel(agent)} on ${host}</span>`, kind: ["sm", "ghost"] });

const LINES = Object.freeze({
  ready: (host) => ["done", `${host} runs jobs with it`],
  "trial-needed": (host) => ["clock", `${host} tries it out before the first job`],
  "signed-out": (host) => ["plug", `Nobody signed in for the jobs of ${host}`, "Needed once you give it a model"],
  "trial-failed": (host) => ["refused", `It did not pass its trial on ${host}`],
  "address-blocked": (host) => ["refused", `A blocklist closes an address it needs on ${host}`],
  "no-venue": (host) => ["minus", `${host} runs no job in Docker or Podman`, "It needs one of them"],
});
/** Each machine that says how it stands with `agent` for jobs, with the button: nothing where none says it. */
export function agentJobLines(view, agent) {
  const rows = (Array.isArray(view.data?.snapshot?.hostBudgets) ? view.data.snapshot.hostBudgets : []).filter((row) => typeof row?.name === "string" && Object.hasOwn(LINES, jobsOf(row, agent)?.state ?? ""));
  const asks = canAct(view) && !deploymentUnread(view);
  const lines = rows.map((row) => {
    const jobs = jobsOf(row, agent), [mark, title, small = null] = LINES[jobs.state](row.name), out = jobs.state === "signed-out";
    return { mark, title, small: small ?? sinceText(jobs, view.now), button: !asks || jobs.state === "no-venue" ? null : signedIn(jobs) ? signOutForm(row.name, agent) : out ? signInButton(row.name, agent, ["sm"]) : null };
  });
  const list = (some) => ui.lineList(some, { say: true, above: true }), more = lines.length - MACHINES;
  return lines.length === 0 ? null : html`${list(more > 1 ? lines.slice(0, MACHINES) : lines)}${more > 1 ? html`<details class="cl-f" data-live-fold><summary class="cl-more">${more} more machines</summary>${list(lines.slice(MACHINES))}</details>` : null}`;
}

/** How each machine stands with it, where it is chosen or compared: nobody signed in has the button, or the way to all of them. */
export function agentPlaceLines(view, agent, stands, { refused = null } = {}) {
  const asks = canAct(view) && !deploymentUnread(view);
  return ui.lineList(placeLines(agent, stands).map(({ state, hosts, ...line }) => ({ ...line,
    ...(refused !== null && line.mark === "refused" ? { href: refused } : {}),
    ...(state === "signed-out" && asks ? { button: hosts.length === 1 ? signInButton(hosts[0], agent, ["sm"]) : ui.btn({ href: AGENT_LOGINS_HREF, kind: ["sm"], icon: "plug", label: "Sign in" }) } : {}) })), { say: true });
}

/** The machine and the agent the address names, or null. `parsePageQuery` refuses pi, and a name that runs no jobs. */
export const agentAsked = (view) => { const { host = null, agent = null } = view?.query ?? {}; return host !== null && agent !== null ? { host, agent } : null; };

/** Why the machine takes no sign-in from this page, with what helps; null where it does. */
function cannot(view, { host, agent }) {
  const row = hostRowOf(view, host), label = agentLabel(agent), jobs = jobsOf(row, agent);
  if (deploymentUnread(view)) return html`<p class="ask1__t">The deployment could not be read, so nothing can be asked of ${host} now. Reload to try again.</p>`;
  if (row === null || row.notRead === true) return html`<p class="ask1__t">${host} is not heard from now. It keeps the sign-in, so it has to be on.</p><div class="tk__acts">${ui.btn({ kind: ["sm"], icon: "chev-r", label: `Open ${host}`, href: hrefOf("host", { name: host }) })}</div>`;
  if (jobs?.state === "no-venue") return html`<p class="ask1__t">${host} runs no job in Docker or Podman, and ${label} needs one of them.</p>`;
  const shut = CLOSED[jobs?.state]?.(host, label);
  if (shut !== undefined) return html`<p class="ask1__t">${shut.text}</p><div class="tk__acts">${ui.btn({ kind: ["sm"], icon: "chev-r", label: shut.more, href: shut.href })}</div>`;
  const asked = authRowState(view, host), offer = upgradeOfferOf(view, row);
  if (jobs === null) return html`<p class="ask1__t">${host} did not say how it stands with ${label}. Its worker is older, or has just started. Reload in a minute.</p>${offer === null || asked !== "ok" ? null : upgradeButton(view, host, offer.to, { cls: "lgn__n" })}`;
  if (asked === "ok") return null;
  return html`<p class="ask1__t">${asked === "no-seal" ? noSealText(host) : `${host}'s worker takes no sign-in from the console: that is switched off there.`}</p><p class="ask1__t">On ${host} one command does the same.</p>${ui.fallback([signInCommand(agent).split(" ")], { host: `On ${host}.` })}`;
}

const step = (glyph, title, small, more) => html`<li><i class="st-i">${ui.icon(glyph, { size: "sm" })}</i><span><b>${title}</b>${small === null ? null : html`<small>${small}</small>`}${more}</span></li>`;
const back = () => ui.btn({ kind: ["ghost", "sm"], label: "All logins", href: AGENT_LOGINS_HREF });

/** The steps of one machine's sign-in, in the place of a login's. The script fills them once it started. */
export function agentSteps(view) {
  const { host, agent } = agentAsked(view), label = agentLabel(agent), jobs = jobsOf(hostRowOf(view, host), agent), no = cannot(view, { host, agent });
  const inUse = signedIn(jobs), title = `Sign in to ${label} for the jobs of ${host}`;
  const lead = html`<p class="pg-say">${inUse ? "The sign-in in use goes on while you do this" : `Nobody signed in to it for jobs on ${host}`}</p>`;
  if (no !== null) return wfCard({ title, body: html`${jobs?.state === "signed-out" || inUse ? lead : null}${no}<div class="tk__acts">${back()}</div>` });
  const minutes = Math.round(HOST_LIMITS.agentLoginBoundMs / 60_000);
  const start = ui.actForm({ action: "host-agent-login", hidden: [["host", host], ["agent", agent]], label: "Start", icon: "globe", kind: ["primary"], atOnce: true });
  return wfCard({ title, body: html`${lead}<p class="ask1__t">Take the Google account whose plan these jobs may use. An agy of your own on ${host} has another sign-in, and keeps it.</p><div data-slot-here data-host-login-box data-host="${host}" data-connection="${agent}" data-login-op="agent-login" data-login-name="${label}"${inUse ? html` data-keeps` : null}><ol class="nt-s">${
    step("globe", "Sign in at Google", "in a new tab, as you always do", html`<div data-host-login-start>${start}</div><div class="lgn-in__live" data-host-login-live hidden aria-live="polite"></div>`)}${
    step("key", "Bring back the code it shows", "then choose the plan, if the account has more than one", html`<div class="lgn-in__live" data-host-login-ask></div>`)}${
    step("done", `${host} checks it`, "and keeps it where no job can read it", html`<div class="lgn-in__live" data-host-login-end aria-live="polite"></div>`)}</ol></div>${note(`${inUse ? "Cancel or a wrong code changes nothing." : `It stops after ${minutes} minutes.`} The first time, ${host} makes an image before it asks anything.`)}<div class="tk__acts">${back()}</div>` });
}

/** What a sign-in that worked did. The script shows it. */
export function agentDone(view) {
  const { host, agent } = agentAsked(view), label = agentLabel(agent), jobs = jobsOf(hostRowOf(view, host), agent), first = !signedIn(jobs);
  if (cannot(view, { host, agent }) !== null) return html``;
  return html`<div data-host-login-done hidden>${wfCard({ title: "Once it is done", body: html`<p class="pg-say" tabindex="-1">${host} can run jobs with ${label}</p>${ui.lineList([
    first ? { mark: "clock", title: "If it was not tried out here yet, the first job waits for that", small: "It costs nothing" } : { mark: "done", title: "The new sign-in is in use", small: "A job at work goes on with the one it has" },
    first ? { mark: "rerun", title: "A job it refused for this stays refused", small: "Start it again on its own page" } : null,
  ], { say: true })}<div class="tk__acts">${ui.btn({ kind: ["sm"], icon: "chev-r", label: "Choose which models it runs", href: hrefOf("models") })}${ui.btn({ kind: ["ghost", "sm"], label: "All logins", href: AGENT_LOGINS_HREF })}</div>` })}</div>`;
}
