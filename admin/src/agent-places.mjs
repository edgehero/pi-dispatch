/**
 * WHERE AN AGENT THAT IS NOT PI CAN RUN A JOB NOW (issue #1843, `REQ-AGENT-OF-A-MODEL`), by what each machine says of itself (`agentJobs` on its row, `agent-runtime.mjs` `standing`). Every page and preview takes it from here.
 *
 * NOWHERE IS SAID ONLY WHERE EVERY MACHINE SAID SO. One that says nothing, an older worker or one that was just started, may be able to, and then no page claims that nothing starts. Where no machine can, a
 * pickup leaves its models out of a pool and refuses a job that has no other, so a page says the same of it as of an agent that takes no jobs.
 */
import { DEFAULT_AGENT, GUARANTEES, agentNeedsOf, agentOpen, agentShortfall } from "@edgehero/pi-dispatch/agents";
import { agentLabel } from "@edgehero/pi-dispatch/model-agents";
import { isNoLimit } from "@edgehero/pi-dispatch/no-limit";
import { listed } from "./words.mjs";

/** The states no wait ends: a person has to do something. */
const STUCK = Object.freeze(["signed-out", "trial-failed", "address-blocked", "no-venue"]);
/** What does the same at a terminal, for a machine that takes no sign-in from the console. */
export const signInCommand = (agent) => `pi-dispatch agent sign-in ${agent}`;

/** `hosts` are the machines' rows, or null where they were not read. */
export function agentPlaces(hosts) {
  const rows = Array.isArray(hosts) ? hosts.filter((host) => typeof host?.name === "string") : null;
  /** How each machine stands with it, `[{ host, state }]`, `state` null for one that does not say; null where no machine was read. */
  const stands = (agent) => (rows === null ? null : rows.map((host) => ({ host: host.name, state: host.agentJobs?.[agent]?.state ?? null })));
  const nowhere = (agent) => agent !== DEFAULT_AGENT && rows !== null && rows.length > 0 && stands(agent).every((one) => STUCK.includes(one.state));
  return { stands, nowhere, allowed: (agent = DEFAULT_AGENT) => agentOpen(agent) && !nowhere(agent) };
}

/** The machines' rows of a page's snapshot, or null where they were not all read: then nobody can say that none of them can. */
export const placesOf = (snapshot) => agentPlaces(Array.isArray(snapshot?.hostBudgets) && !snapshot.queue?.fleetDegraded ? snapshot.hostBudgets : null);
/** The same of `readHosts`' answer, for a preview. A read that fails or comes late says nothing of any machine. */
export async function placesRead(read, ms) {
  let timer;
  try {
    const late = new Promise((resolve) => { timer = setTimeout(resolve, ms, null); }), got = await Promise.race([Promise.resolve().then(read), late]);
    return agentPlaces(Array.isArray(got?.hosts) && !got.unreachable && !got.incomplete ? got.hosts : null);
  } catch { return agentPlaces(null); } finally { clearTimeout(timer); }
}

/** What `run` asks of `agent` that it can't do, as a pickup finds it (`agent-needs.mjs`), by its promises' names. `facts` is `{ capped, packages }`: a limit in dollars the deployment sets, and pi packages staged. */
export const lacksOf = (agent, run, facts = {}) => (agentShortfall(agent, agentNeedsOf(run, facts)) ?? []).map((need) => need.guarantee);
/** Which agents may take a job of `run`: one that some machine may start, and that can do all of what it asks. A pickup leaves the lines of any other out of a pool. */
export const allowedFor = (places, run, facts = {}) => (agent = DEFAULT_AGENT) => places.allowed(agent) && (agent === DEFAULT_AGENT || lacksOf(agent, run, facts).length === 0);
/** The worker's own reason why no job of `run` starts with `agent`, or null where one may. */
export function refusalOf(places, agent, run, facts = {}) {
  if (agent === DEFAULT_AGENT) return null;
  if (!agentOpen(agent)) return "agent-not-allowed";
  if (places.nowhere(agent)) return { "signed-out": "agent-signed-out", "trial-failed": "agent-trial-failed", "address-blocked": "agent-address-blocked", "no-venue": "agent-venue-unsupported" }[STUCK.find((state) => places.stands(agent).some((one) => one.state === state))];
  return lacksOf(agent, run, facts).length > 0 ? "agent-guarantee-missing" : null;
}
/** What a preview asks of the machines and of the deployment before it says who can start: `{ places, capped, packages }`. `cap` is the deployment's limit in dollars for a job. */
export async function agentFactsOf({ readHosts, packagesStaged, cap, ms }) {
  return { places: await placesRead(readHosts, ms), capped: cap !== undefined && cap !== null && cap !== "" && !isNoLimit(cap), packages: packagesStaged() === true };
}
/** A review's own run, for what it asks: it says its verdict with a tool, under its own limit, and takes nothing else of its automation. */
export const reviewAsks = (run, cap) => ({ flow: "review", mergeReview: true, ...(cap === undefined ? {} : { maxCostUsd: cap }), ...(run?.maxTurns === undefined ? {} : { maxTurns: run.maxTurns }), ...(run?.packages === undefined ? {} : { packages: run.packages }) });
/** What an agent can't do, as the words a person knows. */
export const lackedWords = (names) => listed(names.map((name) => GUARANTEES[name].can));

const at = (stands, state) => (stands ?? []).filter((one) => one.state === state).map((one) => one.host);
/** Why no machine can, as the end of a sentence about the agent; "" where nobody said. */
export function whyNowhere(stands) {
  const [out, failed, blocked, venue] = STUCK.map((state) => at(stands, state));
  return [out.length > 0 ? `nobody signed in to it on ${listed(out)}` : null, failed.length > 0 ? `it did not pass its trial on ${listed(failed)}` : null, blocked.length > 0 ? `a blocklist closes an address it needs on ${listed(blocked)}` : null, venue.length > 0 ? `${listed(venue)} ${venue.length === 1 ? "runs" : "run"} no job in Docker or Podman, which it needs` : null].filter(Boolean).join(", and ");
}
/** What each machine does with a job of it, as sentences for a preview. */
export const placeSentences = (agent, stands) => (stands === null || stands.length === 0 ? ["No machine could be asked just now, so whether one can run it is not known."] : placeLines(agent, stands).map(({ title, small }) => `${title}.${small === null ? "" : ` ${small}.`}`));
/** Why no job of `run` starts with `agent`, as a sentence: no machine can, or it can't do what the job asks. */
export const shutText = (places, agent, run, facts) => (!agentOpen(agent) ? `No job runs with ${agentLabel(agent)} in this release.` : places.nowhere(agent) ? nowhereText(agent, places.stands(agent)) : `${agentLabel(agent)} can't ${lackedWords(lacksOf(agent, run, facts))}, which is asked here.`);
/** The same as a sentence of its own. */
export const nowhereText = (agent, stands) => { const why = whyNowhere(stands); return `No machine can run a job with ${agentLabel(agent)} now${why === "" ? "" : `: ${why}`}.`; };

/** How each machine stands with it, one line a state, for the page where it is chosen: `[{ mark, title, small, state, hosts }]`. */
export function placeLines(agent, stands) {
  const line = (state, mark, title, small = null) => { const hosts = at(stands, state), one = hosts.length === 1; return hosts.length === 0 ? null : { state, hosts, mark, title: title(listed(hosts), one), small: typeof small === "function" ? small(one) : small }; };
  return [
    line("ready", "done", (names, one) => `${names} ${one ? "runs" : "run"} jobs with it`, "A job waits while a limit of its plan is full"),
    line("trial-needed", "clock", (names, one) => `${names} ${one ? "tries" : "try"} it out before the first job`, "It costs nothing, and the job waits for it"),
    line("signed-out", "plug", (names) => `Nobody signed in to it on ${names}`, "Sign in on Subscriptions. Until then a job with it is refused there"),
    line("trial-failed", "refused", (names) => `It did not pass its trial on ${names}`, "A job with it is refused there"),
    line("address-blocked", "refused", (names) => `A blocklist closes an address it needs on ${names}`, "A job with it is refused there. Fleet, Network has the list"),
    line("no-venue", "minus", (names, one) => `${names} ${one ? "runs" : "run"} no job in Docker or Podman`, "It needs one of them, so a job with it is refused there"),
    line(null, "info", (names) => `Whether ${names} can run it is not known`, (one) => `${one ? "Its worker" : "The worker there"} is older, or has just started`),
  ].filter(Boolean);
}
