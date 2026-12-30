/**
 * What runs a model inside a job, as this release's own table has it (issue #1320, `REQ-AGENT-GUARANTEES`): what each agent can do on
 * Fleet (`p-wvc-agents`), what an automation needs of one on its Edit tab, and what one could not do on a run it was refused for.
 *
 * pi runs every job, so no page says a word more than it did: each of these stands behind a line. A guarantee is named as the thing a
 * person knows (`GUARANTEES[key].can`), never by its key, and one that nobody tried is "not tried", never "no" and never "yes".
 */
import { AGENTS, AGENT_NAMES, DEFAULT_AGENT, GUARANTEES, GUARANTEE_NAMES, agentFor, agentNeedsOf } from "@edgehero/pi-dispatch/agents";
import { recordedAgentLacks } from "@edgehero/pi-dispatch/run-history";
import { listed } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { wfCard } from "./automation-page.mjs";
import { note, tableOf } from "./fleet-parts.mjs";

/** The page's own words, for the ledger and the tests. */
export const AGENTS_WORDS = Object.freeze({
  title: "What each agent can do",
  about: "An agent is the program that works inside a job's container.",
  self: "Yes, by itself: the agent does it, and pi-dispatch can only see that it does. A limit in dollars takes no such word.",
  sameTitle: "The same for each",
  same: "Its own box for each job, the network list, the token of one repository, and no merge by itself. Those are around the agent, and not in it.",
  needs: "What its agent has to do",
});
/** Where the table stands. */
export const AGENTS_HREF = `${hrefOf("venues")}#p-wvc-agents`;

const upper = (words) => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
const SAID = Object.freeze({ enforced: ["enforced", "shield", "yes"], asserted: ["asserted", "done", "yes, by itself"], absent: ["absent", "minus", "no"] });
/** One promise of an agent in words beside its mark; a word this build does not know, and none, are "not tried". */
export function agentSays(word) {
  const [cls, icon, words] = Object.hasOwn(SAID, word ?? "") ? SAID[word] : ["absent", "minus", "not tried"];
  return html`<span class="vn-w vn-w--${cls}">${ui.icon(icon, { size: "sm" })}${words}</span>`;
}

/** `p-wvc-agents`: every guarantee, and each agent's own word for it. `agents` is this release's table, and another one in a test. */
export function venuesAgents(_view, agents = AGENTS) {
  const names = Object.keys(agents), rows = GUARANTEE_NAMES.map((name) => [html`<b>${upper(GUARANTEES[name].can)}</b>`, ...names.map((agent) => agentSays(agents[agent].declares[name]))]);
  const self = names.some((agent) => Object.values(agents[agent].declares).includes("asserted"));
  return wfCard({
    title: AGENTS_WORDS.title,
    body: html`${note(AGENTS_WORDS.about)}${tableOf(AGENTS_WORDS.title, [{ name: "What" }, ...names], rows)}${self ? note(AGENTS_WORDS.self) : null}<h3 class="wf-h3">${AGENTS_WORDS.sameTitle}</h3>${note(AGENTS_WORDS.same)}`,
  });
}

/**
 * What an automation's jobs need of their agent, as its Edit tab lists it: `run` is its row with what the deployment adds. `unsure` are the guarantees
 * this page can't tell a need of, each with when it is one: said under the list, so the list never looks whole where it is not.
 */
export function agentNeedsHtml(run, added = {}, unsure = {}) {
  const row = agentFor(run?.agent), needs = agentNeedsOf(run, added), maybe = Object.entries(unsure).filter(([name]) => !needs.some((need) => need.guarantee === name));
  return html`<h3 class="wf-h4">${AGENTS_WORDS.needs}</h3><ul class="ny__list">${needs.map(({ guarantee }) => html`<li>${upper(GUARANTEES[guarantee].can)}: ${agentSays(row?.declares[guarantee])}</li>`)}</ul>${maybe.length === 0 ? null : html`${note("Only known when a job starts, and not in this list:")}<ul class="ny__list">${maybe.map(([name, when]) => html`<li>${upper(GUARANTEES[name].can)}, ${when}</li>`)}</ul>`}${note(html`${AGENT_NAMES.length === 1 ? `${DEFAULT_AGENT} runs it. ` : null}<a class="link" href="${AGENTS_HREF}">${AGENTS_WORDS.title}</a>`)}`;
}

/** What an agent could not do for a run that was refused for it, off its record in this table's order; null (no row) for any other run. */
export function agentLacksText(r) {
  const lacks = recordedAgentLacks(r?.agentLacks);
  return lacks === null ? null : listed(lacks.map((name) => GUARANTEES[name].can));
}
