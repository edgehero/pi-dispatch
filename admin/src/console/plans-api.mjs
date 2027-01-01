/**
 * `GET /api/plans` (issue #1746): how full each plan is, as text, for `pi-dispatch chat`'s `/plans`. The numbers and times are the pages' own
 * (`planUseOf`), so a terminal and a page never disagree. A person's alone: which login a run is on, and when, is no agent's.
 */
import { AGENT_FAILED_WORDS, AGENT_JOBS_USE_WORDS, AGENT_OVERAGE_WORDS, AGENT_SIGNED_OUT, agentJobsWords, planUseText } from "@edgehero/pi-dispatch/plan-use-view";
import { planProviderName } from "../logins-view.mjs";
import { loginsDrawn, loginsOf } from "./panels/logins.mjs";
import { agentAgain, agentAsking, agentJobsSaid, agentTitle, agentUseOf, planCompany, planUseOf } from "./panels/plan-use.mjs";
import { planTitle } from "./panels/plans-part.mjs";

/** An agent with limits of its own (issue #1778), a line for what it does past them. */
function agentText(at, now) {
  const use = agentUseOf(at, now), { read, lines } = planUseText(use, now, { company: "Google" });
  if (at.forJobs === true) {
    const said = agentJobsSaid(at, use), asking = agentAsking(at, use);
    return { name: agentTitle(at), provider: "google", agent: true, read: asking ? AGENT_JOBS_USE_WORDS.asking : agentAgain(at, use) ? `${read}, ${AGENT_JOBS_USE_WORDS.again}` : read, lines: [...(asking || at.state === "signed-out" || at.state === "not-tried" && use.at === null ? [] : lines), ...(said === null ? [] : [said]), ...(at.away && read === null ? ["its machine is off"] : []), AGENT_JOBS_USE_WORDS.about] };
  }
  return { name: agentTitle(at), provider: "google", agent: true, read, lines: [...(at.state === "signed-out" ? [AGENT_SIGNED_OUT] : lines), ...(at.why === undefined ? [] : [AGENT_FAILED_WORDS[at.why]]), ...(at.away && read === null ? ["its machine is off"] : []), `${AGENT_OVERAGE_WORDS[at.overage]} ${agentJobsWords(at.jobs)}`] };
}

/** `{ version, plans: [{ name, provider, read, lines }], partial }`, or null where no login could be read. */
export function plansApi(view) {
  const m = loginsOf(view), { auth, now } = m;
  if (m.agent || auth.unread === true || auth.state !== "ready") return null;
  const text = (login, name) => ({ name, provider: login.provider, ...planUseText(planUseOf(login, now), now, { company: planCompany(login.provider) }) });
  return { version: 1, plans: [...loginsDrawn(m).map((login) => text(login, planTitle(m, login))), ...(auth.away ?? []).map((login) => text(login, `${planProviderName(login.provider)}, ${login.id} on ${login.ownerHost}`)), ...(auth.agents ?? []).map((at) => agentText(at, now))], partial: auth.partial === true };
}
